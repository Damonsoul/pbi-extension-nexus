//! Tool result display layer: pure string/HTML rendering, ported from Python tool_display.py.
//! Only affects the UI; the raw tool result the model reads stays unchanged.

use serde_json::Value;

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

pub fn mmd_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\\', "\\\\")
        .replace(['\n', '\r'], " ")
}

fn parse_payload(content: &str) -> Option<Value> {
    if !(content.trim_start().starts_with('{') || content.trim_start().starts_with('[')) {
        return None;
    }
    serde_json::from_str(content).ok()
}

/// Returns (value, value_type, value_preview) for the UI; the model-facing content stays raw.
pub fn display_for_tool(name: &str, content: &str) -> (String, String, String) {
    if let Some(payload) = parse_payload(content) {
        match name {
            "execute_dax" => {
                if let Some(html) = dax_table_html(&payload) {
                    let rows = payload
                        .get("data")
                        .and_then(|v| v.as_array())
                        .map(|v| v.len())
                        .unwrap_or(0);
                    return (html, "html".into(), format!("{} rows", rows));
                }
            }
            "get_model_schema" => {
                if let Some(html) = schema_display_html(&payload) {
                    let meta = payload
                        .get("meta")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| "Model schema".to_string());
                    return (html, "html".into(), meta);
                }
            }
            "find_table" => {
                if let Some(md) = find_table_markdown(&payload) {
                    let preview = md.chars().take(80).collect();
                    return (md, "markdown".into(), preview);
                }
            }
            "find_measure" => {
                if let Some(md) = find_measure_markdown(&payload) {
                    let preview = md.chars().take(80).collect();
                    return (md, "markdown".into(), preview);
                }
            }
            "search_model" => {
                if let Some(md) = search_model_markdown(&payload) {
                    let preview = md.chars().take(80).collect();
                    return (md, "markdown".into(), preview);
                }
            }
            "web_search" | "search_the_web" => {
                if let Some(md) = search_results_markdown(&payload) {
                    let n = payload
                        .get("results")
                        .and_then(|v| v.as_array())
                        .map(|v| v.len())
                        .unwrap_or(0);
                    return (md, "markdown".into(), format!("{} search results", n));
                }
            }
            "save_report" => {
                if payload.get("success").and_then(Value::as_bool) == Some(true) {
                    let path = payload.get("path").and_then(Value::as_str).unwrap_or("");
                    let title = payload
                        .get("title")
                        .and_then(Value::as_str)
                        .unwrap_or("Report");
                    let message = payload
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("Report saved");
                    // file:/// in a webview navigates the whole app to tauri.localhost.
                    // Render a button handled in JS -> tauri_plugin_opener (system browser).
                    let path_json = serde_json::to_string(path).unwrap_or_else(|_| "\"\"".into());
                    let title_json =
                        serde_json::to_string(title).unwrap_or_else(|_| "\"Report\"".into());
                    let md = format!(
                        "{}\n\n<a class=\"nexus-report-open\" href=\"#\" data-report-path={} data-report-title={}>📄 {}</a>",
                        message,
                        path_json,
                        title_json,
                        html_escape(title)
                    );
                    return (md, "markdown".into(), "Report saved".into());
                }
            }
            _ => {}
        }
    }
    if let Some(md) = maybe_dax_markdown(content) {
        return (md, "markdown".into(), "DAX code".into());
    }
    let value_type =
        if content.trim_start().starts_with('{') || content.trim_start().starts_with('[') {
            "code"
        } else {
            "text"
        };
    let preview = content.chars().take(80).collect();
    (content.to_string(), value_type.into(), preview)
}

pub fn dax_table_html(payload: &Value) -> Option<String> {
    if !payload
        .get("success")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
    {
        return None;
    }
    let data = payload.get("data")?.as_array()?;
    if data.is_empty() {
        return None;
    }
    let mut headers: Vec<String> = Vec::new();
    for row in data {
        if let Some(obj) = row.as_object() {
            for k in obj.keys() {
                if !headers.contains(k) {
                    headers.push(k.clone());
                }
            }
        }
    }
    if headers.is_empty() {
        return None;
    }
    let mut parts = vec![
        r#"<div class="dax-table-wrapper"><table class="dax-result-table"><thead><tr>"#.to_string(),
    ];
    for h in &headers {
        parts.push(format!("<th>{}</th>", html_escape(h)));
    }
    parts.push("</tr></thead><tbody>".into());
    for row in data {
        parts.push("<tr>".into());
        if let Some(obj) = row.as_object() {
            for h in &headers {
                let cell = obj
                    .get(h)
                    .map(|v| match v {
                        Value::Null => String::new(),
                        Value::String(s) => s.clone(),
                        _ => v.to_string(),
                    })
                    .unwrap_or_default();
                parts.push(format!("<td>{}</td>", html_escape(&cell)));
            }
        }
        parts.push("</tr>".into());
    }
    parts.push("</tbody></table>".into());
    parts.push(format!(
        "<div class=\"dax-table-count\">{} rows · {} cols</div>",
        data.len(),
        headers.len()
    ));
    parts.push("</div>".into());
    Some(parts.concat())
}

pub fn schema_mermaid(payload: &Value) -> Option<(String, String)> {
    // get_model_schema now returns tables as an array [{name, columns, measures}];
    // also accept the legacy {TableName: {columns, measures}} object map form.
    let arr = payload.get("tables").and_then(|v| v.as_array());
    let map = payload.get("tables").and_then(|v| v.as_object());
    if arr.is_none() && map.is_none() {
        return None;
    }
    let count = arr.map(|a| a.len()).or(map.map(|m| m.len())).unwrap_or(0);
    if count == 0 {
        return None;
    }
    let rels = payload
        .get("relationships")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let mut ids = std::collections::BTreeMap::new();
    let mut lines = vec!["flowchart LR".to_string()];
    let items: Vec<(String, Value)> = if let Some(a) = arr {
        a.iter()
            .filter_map(|t| {
                let name = t.get("name").and_then(Value::as_str)?.to_string();
                Some((name, t.clone()))
            })
            .collect()
    } else {
        map.unwrap()
            .iter()
            .map(|(n, info)| (n.clone(), info.clone()))
            .collect()
    };
    for (i, (name, info)) in items.iter().enumerate() {
        let id = format!("T{}", i);
        ids.insert(name.clone(), id.clone());
        let cols = info
            .get("columns")
            .and_then(|v| v.as_array())
            .map(|v| v.len())
            .unwrap_or(0);
        let measures = info
            .get("measures")
            .and_then(|v| v.as_array())
            .map(|v| v.len())
            .unwrap_or(0);
        let mut bits = Vec::new();
        if cols > 0 {
            bits.push(format!("{} cols", cols));
        }
        if measures > 0 {
            bits.push(format!("{} measures", measures));
        }
        let mut label = mmd_escape(name);
        if !bits.is_empty() {
            label.push_str("\\n");
            label.push_str(&mmd_escape(&bits.join(" · ")));
        }
        lines.push(format!("    {}[\"{}\"]", id, label));
    }
    let mut seen = std::collections::BTreeSet::new();
    for r in &rels {
        let a = r.get("fromTable").and_then(|v| v.as_str()).unwrap_or("");
        let b = r.get("toTable").and_then(|v| v.as_str()).unwrap_or("");
        if a.is_empty() || b.is_empty() {
            continue;
        }
        let (Some(aid), Some(bid)) = (ids.get(a), ids.get(b)) else {
            continue;
        };
        let active = r.get("isActive").and_then(|v| v.as_bool()).unwrap_or(true);
        let card = r.get("cardinality").and_then(|v| v.as_str()).unwrap_or("");
        let key = format!("{}|{}|{}|{}", a, b, active, card);
        if !seen.insert(key) {
            continue;
        }
        let arrow = if active { "-->" } else { "-.->" };
        let label = match card {
            "ManyToOne" => "N:1",
            "OneToMany" => "1:N",
            "OneToOne" => "1:1",
            "ManyToMany" => "N:N",
            _ => "",
        };
        if label.is_empty() {
            lines.push(format!("    {} {} {}", aid, arrow, bid));
        } else {
            lines.push(format!(
                "    {} {}|{}| {}",
                aid,
                arrow,
                mmd_escape(label),
                bid
            ));
        }
    }
    let meta = format!("{} tables · {} relationships", count, rels.len());
    Some((lines.join("\n"), meta))
}

pub fn schema_display_html(payload: &Value) -> Option<String> {
    let (mmd, meta) = schema_mermaid(payload)?;
    Some(format!("<div class=\"nxs-mermaid-wrap\"><pre class=\"mermaid\">{}</pre><div class=\"nxs-mermaid-meta\">{}</div></div>", html_escape(&mmd), html_escape(&meta)))
}

pub fn search_results_markdown(payload: &Value) -> Option<String> {
    let results = payload.get("results")?.as_array()?;
    if results.is_empty() {
        return None;
    }
    let mut lines = Vec::new();
    if let Some(q) = payload
        .get("query")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
    {
        lines.push(format!("**Search**: {}\n", q));
    }
    for (i, r) in results.iter().enumerate() {
        let title = r
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("(untitled)");
        let url = r.get("url").and_then(|v| v.as_str()).unwrap_or("");
        let snippet = r.get("snippet").and_then(|v| v.as_str()).unwrap_or("");
        if url.is_empty() {
            lines.push(format!("{}. {}", i + 1, title));
        } else {
            lines.push(format!("{}. [{}]({})", i + 1, title, url));
        }
        if !snippet.is_empty() {
            lines.push(format!("   {}", snippet));
        }
    }
    Some(lines.join("\n"))
}

pub fn find_table_markdown(payload: &Value) -> Option<String> {
    if payload.get("error").is_some() {
        return None;
    }
    // 现行 model_lookup 返回 {"success":true,"results":[{"kind":"table","name","columns","measures"}]}
    if let Some(results) = payload.get("results").and_then(|v| v.as_array()) {
        let lines: Vec<String> = results
            .iter()
            .filter(|r| r.get("kind").and_then(|v| v.as_str()) == Some("table"))
            .map(|r| {
                let table = r.get("name").and_then(|v| v.as_str()).unwrap_or("");
                let cols = r.get("columns").and_then(|v| v.as_u64()).unwrap_or(0);
                let measures = r.get("measures").and_then(|v| v.as_u64()).unwrap_or(0);
                format!(
                    "✅ **Table {}**: {} cols · {} measures",
                    table, cols, measures
                )
            })
            .collect();
        return if lines.is_empty() {
            None
        } else {
            Some(lines.join("\n"))
        };
    }
    if !payload
        .get("exists")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
    {
        return None;
    }
    let table = payload.get("table").and_then(|v| v.as_str()).unwrap_or("");
    let cols = payload
        .get("column_count")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let measures = payload
        .get("measure_count")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    Some(format!(
        "✅ **Table {}**: {} cols · {} measures",
        table, cols, measures
    ))
}

pub fn find_measure_markdown(payload: &Value) -> Option<String> {
    if payload.get("error").is_some() {
        return None;
    }
    // 现行 model_lookup 返回 {"success":true,"results":[{"kind":"measure","table","name","expression","format_string"}]}
    if let Some(results) = payload.get("results").and_then(|v| v.as_array()) {
        let blocks: Vec<String> = results
            .iter()
            .filter(|r| r.get("kind").and_then(|v| v.as_str()) == Some("measure"))
            .map(|r| {
                let name = r.get("name").and_then(|v| v.as_str()).unwrap_or("");
                let table = r.get("table").and_then(|v| v.as_str()).unwrap_or("");
                let expr = r.get("expression").and_then(|v| v.as_str()).unwrap_or("");
                let mut lines = vec![
                    format!("✅ **Measure {}** (table `{}`)", name, table),
                    "".into(),
                    "```dax".into(),
                    expr.into(),
                    "```".into(),
                ];
                if let Some(fmt) = r
                    .get("format_string")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                {
                    lines.push(format!("Format: `{}`", fmt));
                }
                lines.join("\n")
            })
            .collect();
        return if blocks.is_empty() {
            None
        } else {
            Some(blocks.join("\n\n"))
        };
    }
    if !payload
        .get("exists")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
    {
        return None;
    }
    let name = payload.get("name").and_then(|v| v.as_str()).unwrap_or("");
    let table = payload.get("table").and_then(|v| v.as_str()).unwrap_or("");
    let expr = payload
        .get("expression")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let mut lines = vec![
        format!("✅ **Measure {}** (table `{}`)", name, table),
        "".into(),
        "```dax".into(),
        expr.into(),
        "```".into(),
    ];
    if let Some(fmt) = payload
        .get("format_string")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
    {
        lines.push(format!("Format: `{}`", fmt));
    }
    Some(lines.join("\n"))
}

pub fn search_model_markdown(payload: &Value) -> Option<String> {
    if payload.get("error").is_some() {
        return None;
    }
    // 现行 model_lookup 返回 {"success":true,"results":[{"kind":"table|measure|column","name",...}]}
    if let Some(results) = payload.get("results").and_then(|v| v.as_array()) {
        let mut lines = Vec::new();
        let mut total = 0usize;
        for (kind, label) in [
            ("table", "Tables"),
            ("measure", "Measures"),
            ("column", "Columns"),
        ] {
            let names: Vec<String> = results
                .iter()
                .filter(|r| r.get("kind").and_then(|v| v.as_str()) == Some(kind))
                .map(|r| format!("`{}`", r.get("name").and_then(|v| v.as_str()).unwrap_or("")))
                .collect();
            if names.is_empty() {
                continue;
            }
            total += names.len();
            lines.push(format!("**{}**: {}", label, names.join(", ")));
        }
        return if total == 0 {
            None
        } else {
            Some(lines.join("\n"))
        };
    }
    let mut lines = Vec::new();
    let mut total = 0usize;
    for (key, label) in [
        ("tables", "Tables"),
        ("measures", "Measures"),
        ("columns", "Columns"),
    ] {
        let items = payload
            .get(key)
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        if items.is_empty() {
            continue;
        }
        total += items.len();
        let names: Vec<String> = items
            .iter()
            .map(|v| format!("`{}`", v.as_str().unwrap_or("")))
            .collect();
        lines.push(format!("**{}**: {}", label, names.join(", ")));
    }
    if total == 0 {
        return None;
    }
    if let Some(q) = payload
        .get("query")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
    {
        lines.insert(0, format!("**Search \"{}\"**: {} matches", q, total));
    }
    Some(lines.join("\n"))
}

pub fn maybe_dax_markdown(text: &str) -> Option<String> {
    let t = text.trim();
    if t.len() < 12 || !t.contains('\n') || t.starts_with("```") {
        return None;
    }
    if t.starts_with('{') || t.starts_with('[') {
        return None;
    }
    let upper = t.to_uppercase();
    if ![
        "EVALUATE",
        "CALCULATE",
        "RETURN",
        "SUMMARIZE",
        "MEASURE",
        "DEFINE",
    ]
    .iter()
    .any(|k| upper.contains(k))
    {
        return None;
    }
    Some(format!("```dax\n{}\n```", t))
}

/// Formats the tool-call request so the default visible card is readable
/// instead of an escaped JSON blob. DAX queries are shown as formatted code;
/// paths and other simple string arguments are shown verbatim. Everything
/// else keeps the original indented JSON form.
pub fn tool_request_call(name: &str, arguments: &Value) -> String {
    if matches!(name, "execute_dax" | "execute_dax_query" | "dax_query") {
        if let Some(query) = arguments.get("query").and_then(Value::as_str) {
            let formatted = format_dax(query);
            return format!(
                "<div class=\"nexus-tool-call\"><button type=\"button\" class=\"nexus-tool-call-copy\" onclick=\"nexusCopyToolCall(this)\" title=\"Copy DAX\">Copy</button><pre><code>{}</code></pre></div>",
                html_escape(&formatted)
            );
        }
    }
    if let Some(path) = arguments.get("path").and_then(Value::as_str) {
        if arguments.as_object().map(|m| m.len()).unwrap_or(0) == 1 {
            return format!(
                "<div class=\"nexus-tool-call\"><button type=\"button\" class=\"nexus-tool-call-copy\" onclick=\"nexusCopyToolCall(this)\" title=\"Copy path\">Copy</button><pre><code>{}</code></pre></div>",
                html_escape(path)
            );
        }
    }
    serde_json::to_string_pretty(arguments).unwrap_or_else(|_| "{}".to_string())
}

fn format_dax(query: &str) -> String {
    // Only line-level formatting is needed here: split top-level commas so
    // multi-argument DAX expressions become readable, without touching commas
    // inside strings, column references or nested function calls.
    let mut out = String::new();
    let mut depth: i32 = 0;
    let mut in_string = false;
    let indent: usize = 0;
    for c in query.trim().chars() {
        if c == '"' {
            in_string = !in_string;
            out.push(c);
            continue;
        }
        if in_string {
            out.push(c);
            continue;
        }
        match c {
            '(' | '[' | '{' => {
                depth += 1;
                out.push(c);
            }
            ')' | ']' | '}' => {
                depth -= 1;
                out.push(c);
            }
            ',' if depth == 1 => {
                out.push(',');
                out.push('\n');
                out.push_str(&"    ".repeat(indent.saturating_sub(1)));
            }
            '\n' => {
                out.push('\n');
                out.push_str(&"    ".repeat(indent));
            }
            _ => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn execute_dax_displays_as_html_table() {
        let payload = json!({"success": true, "data": [{"Sales": 12, "Region": "East"}]});
        let (value, kind, preview) = display_for_tool("execute_dax", &payload.to_string());
        assert_eq!(kind, "html");
        assert!(value.contains("dax-result-table"));
        assert_eq!(preview, "1 rows");
    }

    #[test]
    fn schema_array_displays_as_mermaid() {
        // Array form returned by agent_tools::model_lookup
        let payload = json!({"success": true, "tables": [
            {"name": "Sales", "columns": [{"name": "Amount"}], "measures": [{"name": "Total"}]},
            {"name": "Date", "columns": [], "measures": []}
        ]});
        let (value, kind, _) = display_for_tool("get_model_schema", &payload.to_string());
        assert_eq!(kind, "html");
        assert!(value.contains("flowchart LR"));
        assert!(value.contains("Sales"));
        assert!(value.contains("2 tables"));
    }

    #[test]
    fn schema_map_displays_as_mermaid() {
        // Legacy object-map form
        let payload = json!({"tables": {"Sales": {"columns": [{"name": "Amount"}], "measures": [{"name": "Total"}]}}});
        let (value, kind, _) = display_for_tool("get_model_schema", &payload.to_string());
        assert_eq!(kind, "html");
        assert!(value.contains("flowchart LR"));
    }

    #[test]
    fn find_table_results_array_displays_as_markdown() {
        // agent_tools::model_lookup 现行返回 {"success":true,"results":[{"kind":"table",...}]}
        let payload = json!({"success": true, "results": [
            {"kind": "table", "name": "Sales", "columns": 12, "measures": 3}
        ]});
        let (value, kind, _) = display_for_tool("find_table", &payload.to_string());
        assert_eq!(kind, "markdown");
        assert!(value.contains("✅ **Table Sales**: 12 cols · 3 measures"));
    }

    #[test]
    fn find_measure_results_array_displays_dax_block() {
        let payload = json!({"success": true, "results": [
            {"kind": "measure", "table": "Sales", "name": "Total", "expression": "SUM(Sales[Amount])", "format_string": "#,0"}
        ]});
        let (value, kind, _) = display_for_tool("find_measure", &payload.to_string());
        assert_eq!(kind, "markdown");
        assert!(value.contains("✅ **Measure Total** (table `Sales`)"));
        assert!(value.contains("```dax\nSUM(Sales[Amount])\n```"));
        assert!(value.contains("Format: `#,0`"));
    }

    #[test]
    fn search_model_results_array_groups_by_kind() {
        let payload = json!({"success": true, "results": [
            {"kind": "table", "name": "Sales"},
            {"kind": "measure", "name": "Total Sales"},
            {"kind": "column", "name": "Amount"}
        ]});
        let (value, kind, _) = display_for_tool("search_model", &payload.to_string());
        assert_eq!(kind, "markdown");
        assert!(value.contains("**Tables**: `Sales`"));
        assert!(value.contains("**Measures**: `Total Sales`"));
        assert!(value.contains("**Columns**: `Amount`"));
    }

    #[test]
    fn results_array_without_matching_kind_falls_back_to_json() {
        let payload = json!({"success": true, "results": [{"kind": "column", "name": "Amount"}]});
        let (_, kind, _) = display_for_tool("find_table", &payload.to_string());
        assert_ne!(kind, "markdown");
    }

    #[test]
    fn save_report_displays_system_browser_button() {
        let payload = json!({
            "success": true,
            "path": "C:\\Users\\me\\report.html",
            "title": "2024 Sales",
            "message": "Report saved"
        });
        let (value, kind, _) = display_for_tool("save_report", &payload.to_string());
        assert_eq!(kind, "markdown");
        assert!(value.contains("nexus-report-open"));
        assert!(value.contains("data-report-path=\"C:\\\\Users\\\\me\\\\report.html\""));
        assert!(!value.contains("file:///"));
    }

    #[test]
    fn dax_request_call_is_formatted_html() {
        let args = json!({"query": "EVALUATE ROW(\"总违章数\", SUM('违章转移申请'[违章数]), \"记录行数\", COUNTROWS('违章转移申请'))"});
        let out = tool_request_call("execute_dax", &args);
        assert!(out.contains("nexus-tool-call-copy"));
        assert!(out.contains("EVALUATE ROW("));
        assert!(out.contains("\n"));
        assert!(!out.contains("\\\\\\\""));
    }

    #[test]
    fn other_request_calls_keep_json() {
        let args = json!({"table": "Sales", "rows": 5});
        let out = tool_request_call("preview_table_data", &args);
        assert!(out.contains("\"table\""));
        assert!(!out.contains("nexus-tool-call"));
    }
}
