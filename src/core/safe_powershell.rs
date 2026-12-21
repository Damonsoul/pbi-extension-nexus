//! Security-hardened PowerShell script builders and the tool-approval gate.
//!
//! RULE-018 (reviewed `wrong`): the legacy approval dialog only stored a
//! decision and never gated execution. This module supplies the real gate used
//! by the chat tool loop. SEC-001: user-controlled values are JSON data in a
//! base64 payload, never interpolated into PowerShell source.

use base64::Engine;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PowerShellScript {
    pub script: String,
    pub payload_json: String,
}

fn script_with_payload(action: &str, payload: &Value) -> PowerShellScript {
    let payload_json = serde_json::to_string(payload).expect("serde_json::Value always serializes");
    let encoded = base64::engine::general_purpose::STANDARD.encode(payload_json.as_bytes());
    let script = format!(
        r#"$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$__nexusPayloadB64 = '{encoded}'
$__nexusPayloadBytes = [Convert]::FromBase64String($__nexusPayloadB64)
$p = [Text.Encoding]::UTF8.GetString($__nexusPayloadBytes) | ConvertFrom-Json
Add-Type -AssemblyName Microsoft.AnalysisServices.Tabular
$server = New-Object Microsoft.AnalysisServices.Tabular.Server
try {{
  $server.Connect("Provider=MSOLAP;Data Source=localhost:$($p.port);Timeout=60000")
  $db = if ([string]::IsNullOrEmpty([string]$p.catalog)) {{ $server.Databases[0] }} else {{ $server.Databases[[string]$p.catalog] }}
  {action}
  $db.Model.SaveChanges()
  Write-Output 'OK'
}} catch {{ Write-Error $_.Exception.Message; exit 1 }} finally {{ if ($server.Connected) {{ $server.Disconnect() }} }}"#
    );
    PowerShellScript {
        script,
        payload_json,
    }
}

/// SEC-001: delete a table without interpolating user input into PowerShell.
pub fn build_delete_table_script(port: u16, catalog: &str, table: &str) -> PowerShellScript {
    let payload = json!({
        "op": "delete_table",
        "port": port,
        "catalog": catalog,
        "table": table,
    });
    script_with_payload(
        r#"$t = $db.Model.Tables[[string]$p.table]
  if ($null -eq $t) { throw "表不存在: $($p.table)" }
  $db.Model.Tables.Remove($t) | Out-Null"#,
        &payload,
    )
}

/// SEC-001: create/delete a relationship without interpolating user input.
pub fn build_relationship_script(
    create: bool,
    port: u16,
    catalog: &str,
    from_table: &str,
    from_col: &str,
    to_table: &str,
    to_col: &str,
) -> PowerShellScript {
    let payload = json!({
        "op": if create { "create_relationship" } else { "delete_relationship" },
        "port": port,
        "catalog": catalog,
        "from_table": from_table,
        "from_col": from_col,
        "to_table": to_table,
        "to_col": to_col,
    });
    let action = if create {
        r#"$col1 = $db.Model.Tables[[string]$p.from_table].Columns[[string]$p.from_col]
  $col2 = $db.Model.Tables[[string]$p.to_table].Columns[[string]$p.to_col]
  if ($null -eq $col1 -or $null -eq $col2) { throw '列未找到' }
  $rel = New-Object Microsoft.AnalysisServices.Tabular.SingleColumnRelationship
  $rel.FromColumn = $col1; $rel.ToColumn = $col2
  $rel.FromCardinality = [Microsoft.AnalysisServices.Tabular.RelationshipEndCardinality]::Many
  $rel.ToCardinality = [Microsoft.AnalysisServices.Tabular.RelationshipEndCardinality]::One
  $rel.IsActive = $true
  $db.Model.Relationships.Add($rel) | Out-Null"#
    } else {
        r#"$target = $db.Model.Relationships | Where-Object { $_.FromTable.Name -eq $p.from_table -and $_.FromColumn.Name -eq $p.from_col -and $_.ToTable.Name -eq $p.to_table -and $_.ToColumn.Name -eq $p.to_col } | Select-Object -First 1
  if ($null -eq $target) { throw '未找到指定关系' }
  $db.Model.Relationships.Remove($target) | Out-Null"#
    };
    script_with_payload(action, &payload)
}

/// SEC-001: manage an RLS role without interpolating the DAX filter.
pub fn build_rls_role_script(
    port: u16,
    catalog: &str,
    role: &str,
    table: &str,
    filter: &str,
) -> PowerShellScript {
    let payload = json!({
        "op": "manage_rls_role",
        "port": port,
        "catalog": catalog,
        "role": role,
        "table": table,
        "filter": filter,
    });
    script_with_payload(
        r#"$role = $db.Model.Roles | Where-Object { $_.Name -eq $p.role } | Select-Object -First 1
  if ($null -eq $role) {
    $role = New-Object Microsoft.AnalysisServices.Tabular.ModelRole
    $role.Name = $p.role
    $role.ModelPermission = [Microsoft.AnalysisServices.Tabular.ModelPermission]::Read
    $db.Model.Roles.Add($role) | Out-Null
  }
  $target = $db.Model.Tables[[string]$p.table]
  if ($null -eq $target) { throw "表不存在: $($p.table)" }
  $perm = $role.TablePermissions | Where-Object { $_.Table.Name -eq $p.table } | Select-Object -First 1
  if ($null -eq $perm) {
    $perm = New-Object Microsoft.AnalysisServices.Tabular.TablePermission
    $perm.Table = $target
    $role.TablePermissions.Add($perm) | Out-Null
  }
  $perm.FilterExpression = $p.filter"#,
        &payload,
    )
}

// ---------------------------------------------------------------------------
// RULE-018 — real tool approval gate
// ---------------------------------------------------------------------------

/// Tools that mutate a live semantic model and require an explicit approval.
pub fn requires_approval(tool_name: &str) -> bool {
    // Destructive or schema-level writes. Measure creation is intentionally
    // left out: it is common, reversible, and would make chat approval-fatigued.
    matches!(
        tool_name,
        "delete_table"
            | "create_relationship"
            | "delete_relationship"
            | "manage_rls_role"
            | "delete_measure"
            | "delete_field_parameter"
            | "create_field_parameter"
            | "update_field_parameter"
            | "delete_local_library_function"
            | "delete_local_library_package"
            | "install_library_package"
            | "add_calculated_table"
            // PBIP 离线写操作：整文件覆盖、删除度量值、改写 report.json 主题。
            | "pbip_write_tmdl"
            | "pbip_measure_delete"
            | "pbip_apply_theme"
    )
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ApprovalKey {
    pub tool_name: String,
    pub args_json: String,
    /// Live-model target (port + catalog). A grant for model A must not
    /// auto-allow the same tool/args on model B.
    pub target: String,
}

impl ApprovalKey {
    pub fn new(tool_name: impl Into<String>, args_json: impl Into<String>) -> Self {
        Self {
            tool_name: tool_name.into(),
            args_json: args_json.into(),
            target: String::new(),
        }
    }

    pub fn with_target(mut self, target: impl Into<String>) -> Self {
        self.target = target.into();
        self
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApprovalDecision {
    Approved,
    Denied,
    Timeout,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ApprovalOutcome {
    Allow,
    Block(&'static str),
}

#[derive(Debug, Clone)]
struct PendingApproval {
    key: ApprovalKey,
    decision: Option<ApprovalDecision>,
    remember: bool,
    created_at: Instant,
}

#[derive(Debug)]
struct GateState {
    pending: HashMap<String, PendingApproval>,
    allowlist: HashMap<ApprovalKey, Instant>,
}

/// Shared approval gate. `request` blocks until the UI responds or times out.
#[derive(Debug, Clone)]
pub struct ToolApprovalGate {
    state: Arc<(Mutex<GateState>, Condvar)>,
    timeout: Duration,
}

impl ToolApprovalGate {
    pub fn new(timeout: Duration) -> Self {
        Self {
            state: Arc::new((
                Mutex::new(GateState {
                    pending: HashMap::new(),
                    allowlist: HashMap::new(),
                }),
                Condvar::new(),
            )),
            timeout,
        }
    }

    /// Start a blocking approval request. Returns Allow only on an explicit
    /// approval or a previous exact `remember=true` grant.
    pub fn request(&self, key: &ApprovalKey, request_id: String) -> ApprovalOutcome {
        let (lock, cvar) = &*self.state;
        let started = Instant::now();
        let mut state = match lock.lock() {
            Ok(s) => s,
            Err(_) => return ApprovalOutcome::Block("approval lock poisoned"),
        };

        if let Some(until) = state.allowlist.get(key) {
            if Instant::now() < *until {
                return ApprovalOutcome::Allow;
            }
            state.allowlist.remove(key);
        }

        state.pending.insert(
            request_id.clone(),
            PendingApproval {
                key: key.clone(),
                decision: None,
                remember: false,
                created_at: started,
            },
        );
        let _ = cvar.notify_all();

        loop {
            let elapsed = started.elapsed();
            if elapsed >= self.timeout {
                if let Some(p) = state.pending.get_mut(&request_id) {
                    p.decision = Some(ApprovalDecision::Timeout);
                }
                state.pending.remove(&request_id);
                return ApprovalOutcome::Block("approval timed out");
            }
            let decision = state.pending.get(&request_id).and_then(|p| p.decision);
            match decision {
                Some(ApprovalDecision::Approved) => {
                    let remember = state
                        .pending
                        .get(&request_id)
                        .map(|p| p.remember)
                        .unwrap_or(false);
                    if remember {
                        state
                            .allowlist
                            .insert(key.clone(), Instant::now() + self.timeout);
                    }
                    state.pending.remove(&request_id);
                    return ApprovalOutcome::Allow;
                }
                Some(_) => {
                    state.pending.remove(&request_id);
                    return ApprovalOutcome::Block("tool execution denied or cancelled");
                }
                None => {
                    let (next, _) = cvar
                        .wait_timeout(state, self.timeout.saturating_sub(elapsed))
                        .unwrap_or_else(|e| e.into_inner());
                    state = next;
                }
            }
        }
    }

    /// UI response handler. `request_id` must match the pending request, so an
    /// old modal response cannot approve a later tool call.
    pub fn respond(
        &self,
        request_id: &str,
        decision: ApprovalDecision,
        remember: bool,
    ) -> Result<(), String> {
        let (lock, cvar) = &*self.state;
        let mut state = lock.lock().map_err(|e| e.to_string())?;
        let pending = state
            .pending
            .get_mut(request_id)
            .ok_or_else(|| format!("unknown or expired approval request: {request_id}"))?;
        if pending.decision.is_some() {
            return Err(format!("approval request already decided: {request_id}"));
        }
        pending.decision = Some(decision);
        pending.remember = remember;
        drop(state);
        let _ = cvar.notify_all();
        Ok(())
    }

    /// Pending request snapshot for the UI event.
    pub fn pending_request(&self, request_id: &str) -> Option<(ApprovalKey, Instant)> {
        let (lock, _) = &*self.state;
        let state = lock.lock().ok()?;
        let p = state.pending.get(request_id)?;
        Some((p.key.clone(), p.created_at))
    }

    /// Cancel all pending approvals when a chat generation is aborted.
    pub fn cancel_all(&self) {
        let (lock, cvar) = &*self.state;
        if let Ok(mut state) = lock.lock() {
            for p in state.pending.values_mut() {
                if p.decision.is_none() {
                    p.decision = Some(ApprovalDecision::Cancelled);
                }
            }
            // A stop invalidates remembered grants for this generation too.
            state.allowlist.clear();
        }
        let _ = cvar.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wait_for_pending(gate: &ToolApprovalGate, request_id: &str) {
        let deadline = Instant::now() + Duration::from_secs(2);
        while Instant::now() < deadline {
            if gate.pending_request(request_id).is_some() {
                return;
            }
            std::thread::yield_now();
        }
        panic!("approval request was not registered: {request_id}");
    }

    #[test]
    fn sec_001_legacy_builder_keeps_user_values_out_of_script() {
        let evil = "Sales\"] ; Write-Output PWNED #";
        let script = build_delete_table_script(62313, "Model", evil);
        assert!(!script.script.contains("PWNED"));
        assert!(script.payload_json.contains("PWNED"));
        assert!(script.script.contains("FromBase64String"));
        assert!(script.script.contains("ConvertFrom-Json"));
    }

    #[test]
    fn sec_001_legacy_relationship_builder_round_trips_payload() {
        let script =
            build_relationship_script(true, 62313, "Model", "O'Reilly", "Id", "Date", "DateKey\n—");
        let parsed: Value = serde_json::from_str(&script.payload_json).unwrap();
        assert_eq!(parsed["from_table"], "O'Reilly");
        assert_eq!(parsed["to_col"], "DateKey\n—");
        assert!(!script.script.contains("O'Reilly"));
        assert!(!script.script.contains("DateKey\n—"));
    }

    #[test]
    fn rule_018_gate_requires_matching_request_id() {
        let gate = ToolApprovalGate::new(Duration::from_secs(5));
        let key = ApprovalKey::new("delete_table", r#"{"table_name":"Sales"}"#);
        let gate_for_thread = gate.clone();
        let key_for_thread = key.clone();
        let handle =
            std::thread::spawn(move || gate_for_thread.request(&key_for_thread, "req-1".into()));
        wait_for_pending(&gate, "req-1");
        assert!(gate
            .respond("wrong-id", ApprovalDecision::Approved, false)
            .is_err());
        gate.respond("req-1", ApprovalDecision::Denied, false)
            .unwrap();
        assert!(matches!(handle.join().unwrap(), ApprovalOutcome::Block(_)));
    }

    #[test]
    fn rule_018_gate_approve_and_remember_exact_key() {
        let gate = ToolApprovalGate::new(Duration::from_secs(5));
        let key = ApprovalKey::new("delete_table", r#"{"table_name":"Sales"}"#);
        let gate_for_thread = gate.clone();
        let key_for_thread = key.clone();
        let handle =
            std::thread::spawn(move || gate_for_thread.request(&key_for_thread, "req-2".into()));
        wait_for_pending(&gate, "req-2");
        gate.respond("req-2", ApprovalDecision::Approved, true)
            .unwrap();
        assert_eq!(handle.join().unwrap(), ApprovalOutcome::Allow);
        assert_eq!(gate.request(&key, "req-3".into()), ApprovalOutcome::Allow);
        let other = ApprovalKey::new("delete_table", r#"{"table_name":"Customers"}"#);
        let gate_for_thread = gate.clone();
        let other_for_thread = other.clone();
        let handle =
            std::thread::spawn(move || gate_for_thread.request(&other_for_thread, "req-4".into()));
        wait_for_pending(&gate, "req-4");
        gate.respond("req-4", ApprovalDecision::Denied, false)
            .unwrap();
        assert!(matches!(handle.join().unwrap(), ApprovalOutcome::Block(_)));
    }

    #[test]
    fn rule_018_gate_timeout_fails_closed() {
        let gate = ToolApprovalGate::new(Duration::from_millis(100));
        let key = ApprovalKey::new("delete_table", r#"{"table_name":"Sales"}"#);
        assert_eq!(
            gate.request(&key, "req-timeout".into()),
            ApprovalOutcome::Block("approval timed out")
        );
    }

    #[test]
    fn sec_001_generated_scripts_have_no_doubled_braces() {
        let scripts = [
            build_delete_table_script(62313, "Model", "Sales"),
            build_relationship_script(true, 62313, "Model", "Sales", "Id", "Date", "DateKey"),
            build_relationship_script(false, 62313, "Model", "Sales", "Id", "Date", "DateKey"),
            build_rls_role_script(62313, "Model", "Reader", "Sales", "[Sales][Amount] > 0"),
        ];
        for s in scripts {
            assert!(
                !s.script.contains("{{"),
                "SEC-001: doubled opening brace makes guards inert"
            );
            assert!(
                !s.script.contains("}}"),
                "SEC-001: doubled closing brace makes guards inert"
            );
            assert!(s.script.contains("Where-Object {") || !s.script.contains("Where-Object"));
        }
    }

    #[test]
    fn rule_018_late_response_cannot_overwrite_terminal_decision() {
        let gate = ToolApprovalGate::new(Duration::from_secs(5));
        let key = ApprovalKey::new("delete_table", r#"{"table_name":"Sales"}"#);
        let gate_for_thread = gate.clone();
        let key_for_thread = key.clone();
        let handle =
            std::thread::spawn(move || gate_for_thread.request(&key_for_thread, "req-late".into()));
        wait_for_pending(&gate, "req-late");
        gate.respond("req-late", ApprovalDecision::Denied, false)
            .unwrap();
        assert!(gate
            .respond("req-late", ApprovalDecision::Approved, false)
            .is_err());
        assert!(matches!(handle.join().unwrap(), ApprovalOutcome::Block(_)));
    }

    #[test]
    fn rule_018_target_is_part_of_grant_scope() {
        let gate = ToolApprovalGate::new(Duration::from_secs(5));
        let key_a = ApprovalKey::new("delete_table", r#"{"table_name":"Sales"}"#)
            .with_target("62313:ModelA");
        let gate_for_thread = gate.clone();
        let key_for_thread = key_a.clone();
        let handle =
            std::thread::spawn(move || gate_for_thread.request(&key_for_thread, "req-a".into()));
        wait_for_pending(&gate, "req-a");
        gate.respond("req-a", ApprovalDecision::Approved, true)
            .unwrap();
        assert_eq!(handle.join().unwrap(), ApprovalOutcome::Allow);
        assert_eq!(
            gate.request(&key_a, "req-a2".into()),
            ApprovalOutcome::Allow
        );
        let key_b = ApprovalKey::new("delete_table", r#"{"table_name":"Sales"}"#)
            .with_target("62313:ModelB");
        let gate_for_thread = gate.clone();
        let key_for_thread = key_b.clone();
        let handle =
            std::thread::spawn(move || gate_for_thread.request(&key_for_thread, "req-b".into()));
        wait_for_pending(&gate, "req-b");
        gate.respond("req-b", ApprovalDecision::Denied, false)
            .unwrap();
        assert!(matches!(handle.join().unwrap(), ApprovalOutcome::Block(_)));
    }

    #[test]
    fn rule_018_cancel_clears_remembered_grants() {
        let gate = ToolApprovalGate::new(Duration::from_secs(5));
        let key = ApprovalKey::new("delete_table", r#"{"table_name":"Sales"}"#);
        let gate_for_thread = gate.clone();
        let key_for_thread = key.clone();
        let handle =
            std::thread::spawn(move || gate_for_thread.request(&key_for_thread, "req-c".into()));
        wait_for_pending(&gate, "req-c");
        gate.respond("req-c", ApprovalDecision::Approved, true)
            .unwrap();
        assert_eq!(handle.join().unwrap(), ApprovalOutcome::Allow);
        assert_eq!(gate.request(&key, "req-c2".into()), ApprovalOutcome::Allow);
        gate.cancel_all();
        let gate_for_thread = gate.clone();
        let key_for_thread = key.clone();
        let handle =
            std::thread::spawn(move || gate_for_thread.request(&key_for_thread, "req-c3".into()));
        wait_for_pending(&gate, "req-c3");
        gate.respond("req-c3", ApprovalDecision::Denied, false)
            .unwrap();
        assert!(matches!(handle.join().unwrap(), ApprovalOutcome::Block(_)));
    }

    #[test]
    fn rule_018_destructive_tools_require_approval() {
        for name in [
            "delete_table",
            "delete_measure",
            "delete_relationship",
            "manage_rls_role",
            "delete_field_parameter",
            "delete_local_library_package",
            "install_library_package",
            "add_calculated_table",
            "pbip_write_tmdl",
            "pbip_measure_delete",
            "pbip_apply_theme",
        ] {
            assert!(requires_approval(name), "{name} must require approval");
        }
        for name in [
            "get_model_schema",
            "execute_dax",
            "add_measure",
            "save_report",
        ] {
            assert!(!requires_approval(name), "{name} should stay one-click");
        }
    }
}
