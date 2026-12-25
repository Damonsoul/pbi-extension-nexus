//! compat.rs — Python 版 API 兼容层（Nexus 迁移专用）
//!
//! 前端已原样迁入 Python 版 GUI（`appBridge.api.*` → bridge.js → 本文件命令）。
//! 这里补齐 Rust 侧缺失的命令，返回形状逐一对照 `api.py` / `tom_handler.py`。
//!
//! 命令清单（注册见 lib.rs）：
//! - `set_current_pbi_name` / `pbi_conn_args`：连接状态（state.pbi）
//! - `model_measure_lineage` / `model_all_measures_lineage` / `model_measures_lineage`：
//!   实时模型血缘 Mermaid（移植 tom_handler `_build_dependency_graph` + `_render_lineage_mermaid`）
//! - `remote_article_status` / `remote_article_mark`：文章已读时间戳
//! - `tool_approval_respond`：工具审批回应（事件桥轮询）
//! - `chat_compact_session`：会话压缩（split + 简单摘要占位）
//! - `chat_message_edit_impl` / `chat_message_navigate_impl`：编辑重发 / 版本导航
//! - `backup_undo_impl` / `backup_auto_config_impl`：备份撤销与自动配置

use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashSet};

use crate::core::chat_mutations;
use crate::state::AppState;
use std::sync::Arc;
use tauri::{Emitter, State};

/* ------------------------------------------------------------------ */
/* 连接状态                                                            */
/* ------------------------------------------------------------------ */

#[tauri::command]
pub fn set_current_pbi_name(state: State<'_, Arc<AppState>>, name: String) -> Value {
    let mut name = name.trim().to_string();
    // Power BI Desktop 的窗口标题常常只剩最后一个 " - " 段（例如「自驾业务」），
    // 不能覆盖从 PBIX 路径解析出的完整报表名（「YDF违章数据 - 自驾业务」）。
    // 若当前已有友好名且新名字只是它的后缀，则保留原来的完整名字。
    if let Ok(pbi) = state.pbi.lock() {
        if let Some(prev) = pbi
            .as_ref()
            .and_then(|v| v.get("friendly_name"))
            .and_then(Value::as_str)
        {
            let prev = prev.trim();
            if !prev.is_empty()
                && prev != name
                && (prev.ends_with(&format!(" - {}", name))
                    || prev.ends_with(&format!("-{}", name)))
            {
                name = prev.to_string();
            }
        }
    }
    if let Ok(mut pbi) = state.pbi.lock() {
        match pbi.as_mut() {
            Some(v) => {
                v["friendly_name"] = json!(name);
            }
            None => {
                *pbi = Some(json!({"friendly_name": name}));
            }
        }
    }
    json!({"success": true})
}

/// bridge.js 调用模型命令前取当前连接参数；未连接时 port=0。
#[tauri::command]
pub fn pbi_conn_args(state: State<'_, Arc<AppState>>) -> Value {
    let pbi = state.pbi.lock().map(|p| p.clone()).unwrap_or(None);
    match pbi {
        Some(v) => json!({
            "port": v.get("port").and_then(Value::as_i64).unwrap_or(0),
            "catalog": v.get("catalog").and_then(Value::as_str).unwrap_or(""),
            "friendly_name": v.get("friendly_name").and_then(Value::as_str).unwrap_or(""),
        }),
        None => json!({"port": 0, "catalog": "", "friendly_name": ""}),
    }
}

/* ------------------------------------------------------------------ */
/* 实时模型血缘（移植 tom_handler.get_measure_lineage 系列）             */
/* ------------------------------------------------------------------ */

/// 取实时模型树：优先 HTTP XMLA（PBI Desktop 开了 XMLA 端点时），
/// 失败降级 MSOLAP + ADOMD.NET 查 TMSCHEMA DMV——与 `xmla_model_tree` 命令
/// 同一路径，保证「连接成功但血缘失败」不再出现。
pub(crate) async fn live_model_tree(port: u16, catalog: &str) -> Result<Value, String> {
    // 60 秒 TTL 缓存：同一会话里反复点血缘/度量值时不再重复 3 路 DMV 查询。
    let key = format!("{port}:{catalog}");
    if let Some(tree) = crate::state::cached_model_tree(&key, 60) {
        return Ok(tree);
    }
    let tree = match crate::core::tom_write::model_tree(port, catalog).await {
        Ok(t) => t,
        Err(http_err) => crate::core::xmla::model_tree_via_adomd(port, catalog)
            .await
            .map_err(|adomd_err| {
                format!("XMLA-over-HTTP 读取模型树失败：{http_err}；ADOMD 降级也失败：{adomd_err}")
            })?,
    };
    crate::state::set_cached_model_tree(key, tree.clone());
    Ok(tree)
}

/// 从 model_tree JSON 构建依赖图。
/// measures_map: key "[Name]"（小写索引）→ {name, table, expression, description, display_folder, refs, col_refs}
pub struct DepGraph {
    /// "[Name]"（原大小写）→ 信息
    measures: BTreeMap<String, MeasureInfo>,
    /// 小写 key → 原始 key
    pub lookup: BTreeMap<String, String>,
    /// "col::Table::Column" → description
    col_desc: BTreeMap<String, String>,
    /// 列 lookup: (table_lower, col_lower) → "col::Table::Column"
    columns: BTreeMap<(String, String), String>,
    /// col_lower → ["col::Table::Column", ...]
    col_by_name: BTreeMap<String, Vec<String>>,
    /// table_lower → 表原始名（用于「以表为中心」的血缘）
    tables: BTreeMap<String, String>,
}

struct MeasureInfo {
    name: String,
    table: String,
    expression: String,
    description: String,
    display_folder: String,
    refs: HashSet<String>,
    col_refs: HashSet<String>,
}

impl DepGraph {
    fn build(model: &Value, include_columns: bool) -> DepGraph {
        let mut g = DepGraph {
            measures: BTreeMap::new(),
            lookup: BTreeMap::new(),
            col_desc: BTreeMap::new(),
            columns: BTreeMap::new(),
            col_by_name: BTreeMap::new(),
            tables: BTreeMap::new(),
        };
        let tables = model
            .get("tables")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        for t in &tables {
            let tname = t
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if tname.is_empty() {
                continue;
            }
            // 表本身也是一级节点：点击模型树的表时，以该表为中心展开血缘。
            g.tables.insert(tname.to_lowercase(), tname.clone());
            if let Some(cols) = t.get("columns").and_then(Value::as_array) {
                for c in cols {
                    let cname = match c {
                        Value::String(s) => s.clone(),
                        Value::Object(o) => o
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string(),
                        _ => continue,
                    };
                    if cname.is_empty() || cname.to_lowercase().starts_with("rownumber") {
                        continue;
                    }
                    let desc = match c {
                        Value::Object(o) => o
                            .get("description")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string(),
                        _ => String::new(),
                    };
                    let key = format!("col::{}::{}", tname, cname);
                    g.columns
                        .insert((tname.to_lowercase(), cname.to_lowercase()), key.clone());
                    g.col_by_name
                        .entry(cname.to_lowercase())
                        .or_default()
                        .push(key.clone());
                    g.col_desc.insert(key, desc);
                }
            }
            if let Some(ms) = t.get("measures").and_then(Value::as_array) {
                for m in ms {
                    let name = m
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    if name.is_empty() {
                        continue;
                    }
                    let key = format!("[{}]", name);
                    g.lookup.insert(key.to_lowercase(), key.clone());
                    g.measures.insert(
                        key,
                        MeasureInfo {
                            name,
                            table: tname.clone(),
                            expression: m
                                .get("expression")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .to_string(),
                            description: m
                                .get("description")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .to_string(),
                            display_folder: m
                                .get("display_folder")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .to_string(),
                            refs: HashSet::new(),
                            col_refs: HashSet::new(),
                        },
                    );
                }
            }
        }
        // 解析表达式引用
        let quoted: regex::Regex = regex::Regex::new(r"'([^']+)'\[([^\]]+)\]").unwrap();
        let bare: regex::Regex = regex::Regex::new(r"\[([^\]]+)\]").unwrap();
        let keys: Vec<String> = g.measures.keys().cloned().collect();
        for key in keys {
            // 引用扫描前先剥离字符串字面量与注释（与 core::lineage 同语义）：
            // `"…[Base]…"`、`-- [Base]`、`// [Base]` 不是真实依赖（2026-12-26）。
            let expr = crate::core::lineage::strip_dax_literals(&g.measures[&key].expression);
            if expr.is_empty() {
                continue;
            }
            let table = g.measures[&key].table.clone();
            let table_lower = table.to_lowercase();
            // 先剔除限定引用整段再扫裸 [Token]
            let bare_expr = quoted.replace_all(&expr, " ").to_string();
            for tok in bare.find_iter(&bare_expr) {
                let m = tok.as_str();
                let token = &m[1..m.len() - 1];
                // 优先同表列 → 任意表列
                let col_key = g
                    .columns
                    .get(&(table_lower.clone(), token.to_lowercase()))
                    .cloned()
                    .or_else(|| {
                        g.col_by_name
                            .get(&token.to_lowercase())
                            .and_then(|v| v.first().cloned())
                    });
                if let Some(ck) = col_key {
                    if include_columns {
                        g.measures.get_mut(&key).unwrap().col_refs.insert(ck);
                    }
                    continue;
                }
                let bk = format!("[{}]", token);
                if let Some(canon) = g.lookup.get(&bk.to_lowercase()) {
                    if *canon != key {
                        g.measures.get_mut(&key).unwrap().refs.insert(canon.clone());
                    }
                }
            }
            if !include_columns {
                continue;
            }
            for cap in quoted.captures_iter(&expr) {
                let tname_q = cap.get(1).map(|m| m.as_str()).unwrap_or("");
                let cname_q = cap.get(2).map(|m| m.as_str()).unwrap_or("");
                let tk = (tname_q.to_lowercase(), cname_q.to_lowercase());
                if let Some(ck) = g.columns.get(&tk) {
                    let ck = ck.clone();
                    g.measures.get_mut(&key).unwrap().col_refs.insert(ck);
                } else {
                    let bk = format!("[{}]", cname_q);
                    let matched = g.lookup.get(&bk.to_lowercase()).cloned();
                    if let Some(canon) = matched {
                        if canon != key {
                            g.measures.get_mut(&key).unwrap().refs.insert(canon);
                        }
                    } else if let Some(ck) = g
                        .col_by_name
                        .get(&cname_q.to_lowercase())
                        .and_then(|v| v.first().cloned())
                    {
                        g.measures.get_mut(&key).unwrap().col_refs.insert(ck);
                    }
                }
            }
        }
        g
    }

    /// 下游 BFS（当前度量值依赖了谁）
    pub fn collect_down(
        &self,
        start: &str,
        nodes: &mut HashSet<String>,
        edges: &mut HashSet<(String, String)>,
    ) {
        let mut visited = HashSet::new();
        let mut queue = std::collections::VecDeque::new();
        queue.push_back(start.to_string());
        while let Some(curr) = queue.pop_front() {
            if !visited.insert(curr.clone()) {
                continue;
            }
            nodes.insert(curr.clone());
            if let Some(info) = self.measures.get(&curr) {
                for r in &info.refs {
                    edges.insert((curr.clone(), r.clone()));
                    if !visited.contains(r) {
                        queue.push_back(r.clone());
                    }
                }
                for cr in &info.col_refs {
                    edges.insert((curr.clone(), cr.clone()));
                    nodes.insert(cr.clone());
                }
            }
        }
    }

    /// 以列为中心：收集直接引用该列的全部度量值，并沿上下游展开。
    ///
    /// 列没有"下游"（列不依赖度量值），所以只做两跳：先找用到它的度量值，
    /// 再对这些度量值分别 collect_down / collect_up，得到完整的影响范围。
    pub fn subgraph_from_column(
        &self,
        table: &str,
        column: &str,
    ) -> (HashSet<String>, HashSet<(String, String)>) {
        let mut nodes: HashSet<String> = HashSet::new();
        let mut edges: HashSet<(String, String)> = HashSet::new();
        let col_key = format!("col::{}::{}", table, column);
        // 规范化：模型树里的表名列名大小写可能与表达式引用不同
        let canon_col = self
            .columns
            .get(&(table.to_lowercase(), column.to_lowercase()))
            .cloned()
            .unwrap_or(col_key);
        nodes.insert(canon_col.clone());
        for (mkey, info) in &self.measures {
            if info.col_refs.contains(&canon_col) {
                edges.insert((mkey.clone(), canon_col.clone()));
                nodes.insert(mkey.clone());
                let mut dn: HashSet<String> = HashSet::new();
                let mut de: HashSet<(String, String)> = HashSet::new();
                self.collect_down(mkey, &mut dn, &mut de);
                self.collect_up(mkey, &mut dn, &mut de);
                nodes.extend(dn);
                edges.extend(de);
            }
        }
        (nodes, edges)
    }

    /// 以表为中心：该表所有列与度量值作为起点，合并各自子图。
    pub fn subgraph_from_table(&self, table: &str) -> (HashSet<String>, HashSet<(String, String)>) {
        let table_lower = table.to_lowercase();
        let mut nodes: HashSet<String> = HashSet::new();
        let mut edges: HashSet<(String, String)> = HashSet::new();
        let mut any = false;
        for (mkey, info) in &self.measures {
            if info.table.to_lowercase() != table_lower {
                continue;
            }
            any = true;
            nodes.insert(mkey.clone());
            let mut dn: HashSet<String> = HashSet::new();
            let mut de: HashSet<(String, String)> = HashSet::new();
            self.collect_down(mkey, &mut dn, &mut de);
            self.collect_up(mkey, &mut dn, &mut de);
            nodes.extend(dn);
            edges.extend(de);
        }
        // 该表被其他表度量值引用的列：把引用方也纳入（表作为数据源的上游）
        for ((tbl_lower, _col_lower), ckey) in &self.columns {
            if *tbl_lower != table_lower {
                continue;
            }
            nodes.insert(ckey.clone());
            for (mkey, info) in &self.measures {
                if info.col_refs.contains(ckey) {
                    any = true;
                    edges.insert((mkey.clone(), ckey.clone()));
                    nodes.insert(mkey.clone());
                }
            }
        }
        if !any {
            // 空表（既无度量值也无被引用列）也给出一个占位节点，避免渲染空图。
            nodes.insert(format!("tbl::{}", table));
        }
        (nodes, edges)
    }

    /// 上游 BFS（谁引用了当前度量值）
    fn used_by_map(&self) -> BTreeMap<String, Vec<String>> {
        let mut m: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for (k, info) in &self.measures {
            for r in &info.refs {
                m.entry(r.clone()).or_default().push(k.clone());
            }
        }
        m
    }

    pub fn collect_up(
        &self,
        start: &str,
        nodes: &mut HashSet<String>,
        edges: &mut HashSet<(String, String)>,
    ) {
        let ub = self.used_by_map();
        let mut visited = HashSet::new();
        let mut queue = std::collections::VecDeque::new();
        queue.push_back(start.to_string());
        while let Some(curr) = queue.pop_front() {
            if !visited.insert(curr.clone()) {
                continue;
            }
            nodes.insert(curr.clone());
            if let Some(parents) = ub.get(&curr) {
                for p in parents.clone() {
                    edges.insert((p.clone(), curr.clone()));
                    if !visited.contains(&p) {
                        queue.push_back(p);
                    }
                }
            }
        }
    }
}

fn safe_mermaid_text(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\\', "\\\\")
}

fn render_lineage_mermaid(
    relevant: &HashSet<String>,
    edges: &HashSet<(String, String)>,
    g: &DepGraph,
    target_key: Option<&str>,
) -> Value {
    let mut lines = vec![
        "graph TD".to_string(),
        "classDef target fill:#e7f1ff,stroke:#0d6efd,stroke-width:3px,color:#0d6efd,font-weight:bold,rx:6px,ry:6px;".to_string(),
        "classDef normal fill:#ffffff,stroke:#6c757d,stroke-width:1.5px,color:#212529,rx:6px,ry:6px;".to_string(),
        "classDef columnnode fill:#fef9e7,stroke:#caa300,stroke-width:1.5px,color:#7a5c00,rx:6px,ry:6px;".to_string(),
        "classDef tablenode fill:#eef7f1,stroke:#2f9e6b,stroke-width:2px,color:#1d6b47,font-weight:bold,rx:6px,ry:6px;".to_string(),
    ];
    let mut node_ids: BTreeMap<String, String> = BTreeMap::new();
    let mut node_details: Map<String, Value> = Map::new();
    let mut next_id = 0usize;
    let get_id =
        |k: &str, node_ids: &mut BTreeMap<String, String>, next_id: &mut usize| -> String {
            if let Some(id) = node_ids.get(k) {
                return id.clone();
            }
            let id = format!("n{}", *next_id);
            *next_id += 1;
            node_ids.insert(k.to_string(), id.clone());
            id
        };

    // 分组
    let mut folder_groups: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut ungrouped: Vec<String> = Vec::new();
    let mut col_nodes: Vec<String> = Vec::new();
    let mut tbl_nodes: Vec<String> = Vec::new();
    for k in relevant {
        if k.starts_with("col::") {
            col_nodes.push(k.clone());
            continue;
        }
        if k.starts_with("tbl::") {
            tbl_nodes.push(k.clone());
            continue;
        }
        if let Some(info) = g.measures.get(k) {
            let f = info.display_folder.trim().to_string();
            if f.is_empty() {
                ungrouped.push(k.clone());
            } else {
                folder_groups.entry(f).or_default().push(k.clone());
            }
        }
    }

    let node_line =
        |k: &str,
         node_ids: &mut BTreeMap<String, String>,
         node_details: &mut Map<String, Value>,
         next_id: &mut usize|
         -> String {
            if let Some(tbl) = k.strip_prefix("tbl::") {
                let tbl_s = safe_mermaid_text(tbl);
                let label_full = format!("{}\\n[表]", tbl_s);
                let nid = get_id(k, node_ids, next_id);
                node_details.insert(
                    nid.clone(),
                    json!({
                        "type": "table", "table": tbl, "name": tbl,
                        "expression": "", "description": "",
                    }),
                );
                format!("{}[\"{}\"]:::tablenode", nid, label_full)
            } else if let Some(rest) = k.strip_prefix("col::") {
                let parts: Vec<&str> = rest.splitn(3, "::").collect();
                let (tbl, col) = (
                    parts.first().copied().unwrap_or(""),
                    parts.get(1).copied().unwrap_or(""),
                );
                let tbl_s = safe_mermaid_text(tbl);
                let col_s = safe_mermaid_text(col);
                let label_full = format!("{}\\n[{}]", tbl_s, col_s);
                let nid = get_id(k, node_ids, next_id);
                node_details.insert(nid.clone(), json!({
                "type": "column", "table": tbl, "name": col,
                "expression": "", "description": g.col_desc.get(k).cloned().unwrap_or_default(),
            }));
                format!("{}[\"{}\"]:::columnnode", nid, label_full)
            } else if let Some(info) = g.measures.get(k) {
                let label_name = safe_mermaid_text(&info.name);
                let table_name = safe_mermaid_text(&info.table);
                let label_full = format!("{}\\n[{}]", table_name, label_name);
                let style = if target_key == Some(k) {
                    ":::target"
                } else {
                    ":::normal"
                };
                let nid = get_id(k, node_ids, next_id);
                node_details.insert(
                    nid.clone(),
                    json!({
                        "type": "measure", "table": info.table, "name": info.name,
                        "expression": info.expression, "description": info.description,
                        "folder": info.display_folder,
                    }),
                );
                format!("{}[\"{}\"]{}", nid, label_full, style)
            } else {
                String::new()
            }
        };

    if !folder_groups.is_empty() {
        let mut sg_idx = 0usize;
        for (raw_folder, keys) in &folder_groups {
            let sid = format!("sg{}", sg_idx);
            sg_idx += 1;
            let label = safe_mermaid_text(&raw_folder.replace('\\', " / "));
            lines.push(format!("subgraph {}[\"{}\"]", sid, label));
            lines.push("direction TB".to_string());
            let mut ks = keys.clone();
            ks.sort();
            for k in ks {
                lines.push(node_line(
                    &k,
                    &mut node_ids,
                    &mut node_details,
                    &mut next_id,
                ));
            }
            lines.push("end".to_string());
        }
        if !ungrouped.is_empty() {
            let sid = format!("sg{}", sg_idx);
            lines.push(format!("subgraph {}[\"未分组\"]", sid));
            lines.push("direction TB".to_string());
            let mut ks = ungrouped.clone();
            ks.sort();
            for k in ks {
                lines.push(node_line(
                    &k,
                    &mut node_ids,
                    &mut node_details,
                    &mut next_id,
                ));
            }
            lines.push("end".to_string());
        }
        // 表节点放在最前，作为整张图的锚点。
        let mut ts = tbl_nodes.clone();
        ts.sort();
        for k in ts {
            lines.push(node_line(
                &k,
                &mut node_ids,
                &mut node_details,
                &mut next_id,
            ));
        }
        let mut cs = col_nodes.clone();
        cs.sort();
        for k in cs {
            lines.push(node_line(
                &k,
                &mut node_ids,
                &mut node_details,
                &mut next_id,
            ));
        }
    } else {
        let mut all: Vec<String> = relevant.iter().cloned().collect();
        all.sort();
        for k in all {
            lines.push(node_line(
                &k,
                &mut node_ids,
                &mut node_details,
                &mut next_id,
            ));
        }
    }

    let mut sorted_edges: Vec<&(String, String)> = edges.iter().collect();
    sorted_edges.sort();
    for (s, d) in sorted_edges {
        if relevant.contains(s) && relevant.contains(d) {
            let a = get_id(s, &mut node_ids, &mut next_id);
            let b = get_id(d, &mut node_ids, &mut next_id);
            lines.push(format!("{} --> {}", a, b));
        }
    }

    json!({
        "success": true,
        "mermaid": lines.join("\n"),
        "node_details": node_details,
    })
}

/// nexus-mcp 复用：单度量值血缘的图构建入口。
pub fn depgraph_for_lineage(model: &Value, include_columns: bool) -> DepGraph {
    DepGraph::build(model, include_columns)
}

/// nexus-mcp 复用：Mermaid 渲染入口。
pub fn render_lineage_for(
    g: &DepGraph,
    nodes: &HashSet<String>,
    edges: &HashSet<(String, String)>,
    target: Option<&str>,
) -> Value {
    render_lineage_mermaid(nodes, edges, g, target)
}

pub fn lineage_from_tree(model: &Value, include_columns: bool) -> Value {
    let g = DepGraph::build(model, include_columns);
    // 全量图
    let mut nodes: HashSet<String> = g.measures.keys().cloned().collect();
    let mut edges: HashSet<(String, String)> = HashSet::new();
    for (k, info) in &g.measures {
        for r in &info.refs {
            edges.insert((k.clone(), r.clone()));
            nodes.insert(r.clone());
        }
        for cr in &info.col_refs {
            edges.insert((k.clone(), cr.clone()));
            nodes.insert(cr.clone());
        }
    }
    render_lineage_mermaid(&nodes, &edges, &g, None)
}

#[tauri::command]
pub async fn model_all_measures_lineage(
    _state: State<'_, Arc<AppState>>,
    port: u16,
    catalog: String,
    include_columns: Option<bool>,
) -> Result<Value, String> {
    if port == 0 {
        return Ok(json!({"success": false, "msg": "未连接"}));
    }
    let model = live_model_tree(port, &catalog).await?;
    let rendered = lineage_from_tree(&model, include_columns.unwrap_or(true));
    Ok(rendered)
}

#[tauri::command]
pub async fn model_measure_lineage(
    _state: State<'_, Arc<AppState>>,
    port: u16,
    catalog: String,
    table: String,
    measure: String,
    include_columns: Option<bool>,
) -> Result<Value, String> {
    if port == 0 {
        return Ok(json!({"success": false, "msg": "未连接"}));
    }
    let model = live_model_tree(port, &catalog).await?;
    let g = DepGraph::build(&model, include_columns.unwrap_or(true));
    let target_key = format!("[{}]", measure);
    let canon = match g.lookup.get(&target_key.to_lowercase()) {
        Some(c) => c.clone(),
        None => return Ok(json!({"success": false, "msg": "未找到指定度量值"})),
    };
    let _ = table; // Python 版亦仅按名定位
    let mut nodes: HashSet<String> = HashSet::new();
    let mut edges: HashSet<(String, String)> = HashSet::new();
    g.collect_down(&canon, &mut nodes, &mut edges);
    g.collect_up(&canon, &mut nodes, &mut edges);
    Ok(render_lineage_mermaid(&nodes, &edges, &g, Some(&canon)))
}

/// 以**列**为中心的血缘：展示用到该列的全部度量值及其上下游。
/// 点击模型树里的列时调用（无 expression 的普通数据列；关系列仍走自身逻辑）。
#[tauri::command]
pub async fn model_column_lineage(
    _state: State<'_, Arc<AppState>>,
    port: u16,
    catalog: String,
    table: String,
    column: String,
    include_columns: Option<bool>,
) -> Result<Value, String> {
    if port == 0 {
        return Ok(json!({"success": false, "msg": "未连接"}));
    }
    let model = live_model_tree(port, &catalog).await?;
    let g = DepGraph::build(&model, include_columns.unwrap_or(true));
    let key = format!("col::{}::{}", table, column);
    if !g.columns.values().any(|k| k.eq_ignore_ascii_case(&key)) {
        return Ok(json!({"success": false, "msg": format!("未找到列：[{}].[{}]", table, column)}));
    }
    let (nodes, edges) = g.subgraph_from_column(&table, &column);
    Ok(render_lineage_mermaid(&nodes, &edges, &g, Some(&key)))
}

/// 以**表**为中心的血缘：该表所有度量值与列作为起点，展示它们与其它表的引用关系。
#[tauri::command]
pub async fn model_table_lineage(
    _state: State<'_, Arc<AppState>>,
    port: u16,
    catalog: String,
    table: String,
    include_columns: Option<bool>,
) -> Result<Value, String> {
    if port == 0 {
        return Ok(json!({"success": false, "msg": "未连接"}));
    }
    let model = live_model_tree(port, &catalog).await?;
    if !g_has_table(&model, &table) {
        return Ok(json!({"success": false, "msg": format!("未找到表：{}", table)}));
    }
    let g = DepGraph::build(&model, include_columns.unwrap_or(true));
    let (nodes, edges) = g.subgraph_from_table(&table);
    Ok(render_lineage_mermaid(&nodes, &edges, &g, None))
}

/// 模型树里是否存在该表（大小写不敏感）。
fn g_has_table(model: &Value, table: &str) -> bool {
    model
        .get("tables")
        .and_then(Value::as_array)
        .map(|ts| {
            ts.iter().any(|t| {
                t.get("name")
                    .and_then(Value::as_str)
                    .map(|n| n.eq_ignore_ascii_case(table))
                    .unwrap_or(false)
            })
        })
        .unwrap_or(false)
}

#[tauri::command]
pub async fn model_measures_lineage(
    _state: State<'_, Arc<AppState>>,
    port: u16,
    catalog: String,
    targets: Vec<Value>,
    include_columns: Option<bool>,
) -> Result<Value, String> {
    if port == 0 {
        return Ok(json!({"success": false, "msg": "未连接"}));
    }
    let model = live_model_tree(port, &catalog).await?;
    let g = DepGraph::build(&model, include_columns.unwrap_or(true));
    let mut nodes: HashSet<String> = HashSet::new();
    let mut edges: HashSet<(String, String)> = HashSet::new();
    let mut hit = false;
    for t in &targets {
        let (tname, mname) = match t {
            Value::Object(o) => (
                o.get("table")
                    .or_else(|| o.get("measure_table"))
                    .and_then(Value::as_str)
                    .unwrap_or(""),
                o.get("name")
                    .or_else(|| o.get("measure"))
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            ),
            Value::Array(a) if a.len() >= 2 => {
                (a[0].as_str().unwrap_or(""), a[1].as_str().unwrap_or(""))
            }
            _ => continue,
        };
        if mname.is_empty() {
            continue;
        }
        let target_key = format!("[{}]", mname);
        let canon = match g.lookup.get(&target_key.to_lowercase()) {
            Some(c) => c.clone(),
            None => continue,
        };
        hit = true;
        g.collect_down(&canon, &mut nodes, &mut edges);
        g.collect_up(&canon, &mut nodes, &mut edges);
        let _ = tname;
    }
    if !hit {
        return Ok(json!({"success": false, "msg": "未找到指定的度量值"}));
    }
    Ok(render_lineage_mermaid(&nodes, &edges, &g, None))
}

#[tauri::command]
pub async fn model_measure_dependents_compat(
    _state: State<'_, Arc<AppState>>,
    port: u16,
    catalog: String,
    table: String,
    measure: String,
) -> Result<Value, String> {
    if port == 0 {
        return Ok(json!({"success": false, "msg": "未连接"}));
    }
    let model = live_model_tree(port, &catalog).await?;
    Ok(crate::core::model_ops::measures_dependents(
        &model, &table, &measure,
    ))
}

/* ------------------------------------------------------------------ */
/* 远程内容：文章已读时间戳                                            */
/* ------------------------------------------------------------------ */

#[tauri::command]
pub fn remote_article_status(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    Ok(json!(cfg
        .get("article_last_read_ts")
        .and_then(Value::as_i64)
        .unwrap_or(0)))
}

#[tauri::command]
pub fn remote_article_mark(state: State<'_, Arc<AppState>>, ts: i64) -> Result<Value, String> {
    let mut cfg = state.config.lock().map_err(|e| e.to_string())?;
    cfg.insert("article_last_read_ts".into(), json!(ts));
    crate::core::config::save_config(&cfg).map_err(|e| format!("保存配置失败: {e}"))?;
    Ok(json!({"success": true}))
}

/* ------------------------------------------------------------------ */
/* 工具审批                                                           */
/* ------------------------------------------------------------------ */

/// Python 版工具审批是阻塞 Event；Rust 版现改为真正的阻塞门：
/// chat 工具循环发出请求事件后等待，本命令按 request_id 回写决定（RULE-018）。
#[tauri::command]
pub fn tool_approval_respond(
    state: State<'_, Arc<AppState>>,
    decision: bool,
    remember: bool,
    tool_name: String,
    request_id: Option<String>,
) -> Value {
    let request_id = request_id.unwrap_or_default();
    let result = state.tool_approval.respond(
        &request_id,
        if decision {
            crate::core::safe_powershell::ApprovalDecision::Approved
        } else {
            crate::core::safe_powershell::ApprovalDecision::Denied
        },
        remember,
    );
    if let Err(e) = result {
        return json!({"success": false, "msg": e});
    }
    let _ = tool_name; // retained for bridge compatibility
    json!({"success": true})
}

/* ------------------------------------------------------------------ */
/* 会话压缩 / 编辑重发 / 版本导航                                       */
/* ------------------------------------------------------------------ */

#[tauri::command]
pub fn chat_compact_session(
    app: tauri::AppHandle,
    _state: State<'_, Arc<AppState>>,
    session_id: String,
    limit: Option<usize>,
) -> Result<Value, String> {
    let rec = crate::core::history::get_conversation(&session_id)?
        .ok_or_else(|| "会话不存在".to_string())?;
    let keep_recent = if limit.unwrap_or(0) > 0 {
        limit.unwrap()
    } else {
        6
    };
    let (prefix, to_summarize, recent) = chat_mutations::split_for_compact(&rec, keep_recent);
    // 摘要：拼接待压缩轮次文本（简单截断摘要；模型摘要可后接）
    let mut summary_parts: Vec<String> = Vec::new();
    for t in &to_summarize {
        let role = t.get("role").and_then(Value::as_str).unwrap_or("");
        let content = t.get("content").and_then(Value::as_str).unwrap_or("");
        let snippet: String = content.chars().take(160).collect();
        summary_parts.push(format!("{}: {}", role, snippet));
    }
    let summary = format!(
        "以下是此前对话的压缩摘要（共 {} 轮）：\n{}",
        to_summarize.len(),
        summary_parts.join("\n")
    );
    let new_rec = chat_mutations::apply_compact(&rec, &summary, keep_recent)?;
    crate::core::history::save_record(&session_id, new_rec.clone())?;

    // Python 版在自动压缩后把「压缩摘要卡 + 保留轮次」作为 payload 返回，前端
    // nexusRenderCompactedHistory(result) 会清屏重铺。这里按同样的形状构造：
    // summary 为 role=user+summary=True 的 marker 文本，前端渲染为 system 摘要卡。
    let summary_text = new_rec
        .get("root")
        .and_then(|r| r.get("turns"))
        .and_then(Value::as_array)
        .and_then(|a| a.first())
        .and_then(|t| t.get("content"))
        .and_then(Value::as_str)
        .unwrap_or(&summary)
        .to_string();
    let mut payload_turns: Vec<Value> = vec![json!({"role": "system", "content": summary_text})];
    if let Some(turns) = new_rec
        .get("root")
        .and_then(|r| r.get("turns"))
        .and_then(Value::as_array)
    {
        let summary_marker = chat_mutations::SUMMARY_MARKER;
        for t in turns.iter().skip(1) {
            let role = t.get("role").and_then(Value::as_str).unwrap_or("");
            let content = t.get("content").and_then(Value::as_str).unwrap_or("");
            if role == "assistant" && content == chat_mutations::SUMMARY_ACK {
                continue;
            }
            if content.starts_with(summary_marker) {
                continue;
            }
            payload_turns.push(json!({"role": role, "content": content}));
        }
    }
    let payload = json!({
        "summary": summary_text,
        "kept_turns": recent.len(),
        "turns": payload_turns,
    });
    let _ = app.emit(
        "chat-compact-progress",
        json!({
            "stage": "done",
            "text": format!("已自动压缩上下文（保留 {} 轮）", recent.len()),
        }),
    );
    Ok(json!({
        "success": true,
        "auto_compact": payload,
        "record": new_rec,
        "compacted_turns": to_summarize.len(),
        "prefix_turns": prefix.len(),
        "recent_turns": recent.len(),
        "kept_turns": recent.len(),
        "summary": summary_text,
    }))
}

#[tauri::command]
pub async fn chat_message_edit_impl(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    index: usize,
    content: String,
    attachments: Option<Value>,
    session_id: String,
    image_understand: Option<String>,
) -> Result<Value, String> {
    let _ = state;
    let _ = image_understand;
    let rec = crate::core::history::get_conversation(&session_id)?;
    let rec = match rec {
        Some(r) => r,
        None => return Ok(json!({"success": false, "msg": "会话不存在"})),
    };
    let new_content = json!(content);
    let result = chat_mutations::edit_message(&rec, index, &new_content, attachments.as_ref())?;
    // edit_message 返回完整新 record（含 siblings 分支快照）
    crate::core::history::save_record(&session_id, result.clone())?;

    // Python 版在编辑后：clearMessages(true) → 重放前缀 → 把被编辑用户消息作为
    // 新一轮交给 stream 继续写。这里发事件让 bridge 重放 UI 前缀，再由前端
    // 用同一条消息触发 chat_stream_v2 续写（避免后端重复生成）。
    let prefix_ui = result
        .get("root")
        .and_then(|r| r.get("ui"))
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .take(index.saturating_sub(1))
                .cloned()
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let _ = app.emit(
        "chat-edit-prefix",
        json!({
            "conv_id": session_id,
            "index": index,
            "ui": prefix_ui,
            "content": content,
            "attachments": attachments,
        }),
    );
    let siblings: Vec<Value> = chat_mutations::siblings_badges(&result)
        .into_iter()
        .map(|b| json!({"index": b.index, "active": b.active, "total": b.total}))
        .collect();
    let _ = app.emit(
        "chat-siblings",
        json!({"conv_id": session_id, "siblings": siblings}),
    );
    Ok(json!({"success": true, "record": result, "siblings": siblings}))
}

#[tauri::command]
pub async fn chat_message_navigate_impl(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    index: usize,
    direction: i64,
    session_id: String,
) -> Result<Value, String> {
    let _ = state;
    let rec = crate::core::history::get_conversation(&session_id)?;
    let rec = match rec {
        Some(r) => r,
        None => return Ok(json!({"success": false, "msg": "会话不存在"})),
    };
    let dir = if direction >= 0 { "next" } else { "prev" };
    let result = chat_mutations::navigate_message(&rec, index, dir)?;
    // navigate_message 返回 {record, active, total, changed}
    let record = result.get("record").cloned().unwrap_or_else(|| json!({}));
    if result
        .get("changed")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        crate::core::history::save_record(&session_id, record.clone())?;
        // Python 版：loadConversation(session_id) + refreshHistoryDrawer()。
        // bridge 收到事件后用同样两个调用重置 shinychat 内部导航锁。
        let _ = app.emit("chat-reload-conversation", json!({"conv_id": session_id}));
    }
    let siblings: Vec<Value> = chat_mutations::siblings_badges(&record)
        .into_iter()
        .map(|b| json!({"index": b.index, "active": b.active, "total": b.total}))
        .collect();
    let _ = app.emit(
        "chat-siblings",
        json!({"conv_id": session_id, "siblings": siblings}),
    );
    Ok(json!({
        "success": true,
        "record": record,
        "active": result.get("active"),
        "total": result.get("total"),
        "changed": result.get("changed"),
        "siblings": siblings,
    }))
}

/* ------------------------------------------------------------------ */
/* 备份撤销 / 自动配置                                                 */
/* ------------------------------------------------------------------ */

#[tauri::command]
pub fn backup_undo_impl(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    // Rust 备份封套兼容；撤销 = 导入最近一次备份前的快照。backup.rs 若有 undo
    // 能力则调用；此处给兼容返回，前端 toast 提示。
    let _ = state;
    Ok(
        json!({"success": false, "msg": "Rust 版暂不支持备份撤销；可用 backup_import 恢复早期备份文件"}),
    )
}

#[tauri::command]
pub fn backup_auto_config_impl(
    state: State<'_, Arc<AppState>>,
    enabled: Option<bool>,
    hours: Option<f64>,
    keep: Option<i64>,
    directory: Option<String>,
) -> Result<Value, String> {
    let mut autobackup =
        match std::fs::read_to_string(crate::core::paths::cache_dir().join("autobackup.json")) {
            Ok(s) => serde_json::from_str::<Value>(&s).unwrap_or_else(|_| json!({})),
            Err(_) => json!({}),
        };
    if let Some(v) = enabled {
        autobackup["enabled"] = json!(v);
    }
    if let Some(v) = hours {
        autobackup["hours"] = json!(v);
    }
    if let Some(v) = keep {
        autobackup["keep"] = json!(v);
    }
    if let Some(v) = directory {
        if !v.is_empty() {
            autobackup["directory"] = json!(v);
        }
    }
    let dir = crate::core::paths::cache_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let tmp = dir.join("autobackup.json.tmp");
    std::fs::write(
        &tmp,
        serde_json::to_string_pretty(&autobackup).unwrap_or_default(),
    )
    .map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join("autobackup.json")).map_err(|e| e.to_string())?;
    let _ = state;
    Ok(json!({"success": true, "config": autobackup}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_model() -> Value {
        json!({
            "tables": [
                {"name": "Sales", "columns": [
                    {"name": "Qty", "description": ""},
                    {"name": "Price", "description": ""}
                ], "measures": [
                    {"name": "Total", "expression": "SUMX(Sales, Sales[Qty] * Sales[Price])", "description": "", "format_string": "", "display_folder": ""},
                    {"name": "TotalV2", "expression": "[Total] + 1", "description": "", "format_string": "", "display_folder": "KPI\\核心"},
                ]},
                {"name": "Other", "columns": [{"name": "Qty", "description": "其他表数量"}], "measures": [
                    {"name": "Ref", "expression": "'Sales'[Total] * 2", "description": "", "format_string": "", "display_folder": ""},
                ]}
            ]
        })
    }

    #[test]
    fn depgraph_resolves_bare_and_quoted() {
        let model = sample_model();
        let g = DepGraph::build(&model, true);
        let total = "[Total]".to_string();
        let info = g.measures.get(&total).unwrap();
        // SUMX(Sales, Sales[Qty]*Sales[Price])：裸 [Qty]/[Price] 同表列命中
        assert_eq!(info.col_refs.len(), 2);
        assert!(info.refs.is_empty());
        // Ref：'Sales'[Total] → 限定引用回退为度量值引用
        let ref_info = g.measures.get("[Ref]").unwrap();
        assert!(ref_info.refs.contains("[Total]"));
    }

    #[test]
    fn depgraph_ignores_refs_inside_literals_and_comments() {
        // 字符串字面量与注释里的 [Base] 不是真实依赖（2026-12-26）。
        let model = json!({
            "tables": [{"name": "T", "columns": [], "measures": [
                {"name": "Base", "expression": "SUM('T'[x])", "description": "", "format_string": "", "display_folder": ""},
                {"name": "LiteralOnly", "expression": "\"[Base]\" & \" see [Base] \"", "description": "", "format_string": "", "display_folder": ""},
                {"name": "Comment", "expression": "-- [Base]\n// [Base]\n/* [Base] */\n[Base] + 1", "description": "", "format_string": "", "display_folder": ""}
            ]}]
        });
        let g = DepGraph::build(&model, true);
        assert!(
            g.measures["[LiteralOnly]"].refs.is_empty(),
            "字面量里的 [Base] 不算依赖"
        );
        assert_eq!(
            g.measures["[Comment]"].refs,
            HashSet::from(["[Base]".to_string()]),
            "注释里的 [Base] 不算，真实表达式算"
        );
        // 全量血缘 Mermaid 中只有 Comment → Base 一条真实边。
        let v = lineage_from_tree(&model, false);
        let m = v["mermaid"].as_str().unwrap();
        let edges: Vec<&str> = m.lines().filter(|l| l.contains(" --> ")).collect();
        assert_eq!(edges.len(), 1, "只有一条真实边: {edges:?}");
    }

    #[test]
    fn lineage_render_has_target_class() {
        let model = sample_model();
        let g = DepGraph::build(&model, true);
        let canon = "[TotalV2]".to_string();
        let mut nodes = HashSet::new();
        let mut edges = HashSet::new();
        g.collect_down(&canon, &mut nodes, &mut edges);
        g.collect_up(&canon, &mut nodes, &mut edges);
        let v = render_lineage_mermaid(&nodes, &edges, &g, Some(&canon));
        let m = v["mermaid"].as_str().unwrap();
        assert!(m.contains("graph TD"));
        assert!(m.contains(":::target"));
        assert!(m.contains("KPI / 核心"));
        assert!(m.contains("-->"));
        assert!(v["node_details"].as_object().unwrap().len() >= 2);
    }

    #[test]
    fn lineage_multi_union() {
        let model = sample_model();
        let g = DepGraph::build(&model, false);
        let mut nodes = HashSet::new();
        let mut edges = HashSet::new();
        g.collect_down("[TotalV2]", &mut nodes, &mut edges);
        g.collect_up("[Total]", &mut nodes, &mut edges);
        let v = render_lineage_mermaid(&nodes, &edges, &g, None);
        assert!(v["success"].as_bool().unwrap());
        let m = v["mermaid"].as_str().unwrap();
        assert!(m.contains("[Total]"));
        assert!(m.contains("[TotalV2]"));
    }

    /* ===== 以列 / 表为中心的血缘（点模型树的列、表） ===== */

    #[test]
    fn table_registry_records_tables() {
        let g = DepGraph::build(&sample_model(), true);
        assert!(g.tables.contains_key("sales"));
        assert!(g.tables.contains_key("other"));
        assert_eq!(g.tables.get("sales").unwrap(), "Sales");
    }

    #[test]
    fn column_center_includes_measures_using_it_and_their_upstream() {
        let model = sample_model();
        let g = DepGraph::build(&model, true);
        let (nodes, edges) = g.subgraph_from_column("Sales", "Qty");
        // Qty 被 [Total] 使用；[TotalV2] 引用 [Total]，[Ref] 又引用 [Total] → 都应出现
        assert!(nodes.contains("col::Sales::Qty"));
        assert!(nodes.contains("[Total]"));
        assert!(nodes.contains("[TotalV2]"));
        assert!(nodes.contains("[Ref]"));
        // 边：Total → Qty 列，TotalV2 → Total
        assert!(edges.contains(&("[Total]".to_string(), "col::Sales::Qty".to_string())));
        assert!(edges.contains(&("[TotalV2]".to_string(), "[Total]".to_string())));

        let v = render_lineage_mermaid(&nodes, &edges, &g, Some("col::Sales::Qty"));
        let m = v["mermaid"].as_str().unwrap();
        assert!(m.contains("columnnode"));
        assert!(m.contains("-->"));
        let details = v["node_details"].as_object().unwrap();
        assert!(details
            .values()
            .any(|d| d["type"] == "column" && d["name"] == "Qty"));
    }

    #[test]
    fn column_center_column_case_insensitive() {
        let g = DepGraph::build(&sample_model(), true);
        // 小写表名/列名也应能定位（模型树与表达式大小写可能不同）
        let (nodes, _) = g.subgraph_from_column("sales", "qty");
        assert!(nodes.contains("col::Sales::Qty"));
        assert!(nodes.contains("[Total]"));
    }

    #[test]
    fn column_center_unrelated_column_yields_only_itself() {
        // Other[Qty] 没有任何表达式引用它（同表无度量值引用），不应把 Sales 的度量值拉进来
        let g = DepGraph::build(&sample_model(), true);
        let (nodes, edges) = g.subgraph_from_column("Other", "Qty");
        assert_eq!(nodes.len(), 1);
        assert!(nodes.contains("col::Other::Qty"));
        assert!(edges.is_empty());
    }

    #[test]
    fn table_center_includes_its_measures_and_external_dependents() {
        let model = sample_model();
        let g = DepGraph::build(&model, true);
        let (nodes, edges) = g.subgraph_from_table("Sales");
        // Sales 自己的度量值
        assert!(nodes.contains("[Total]"));
        assert!(nodes.contains("[TotalV2]"));
        // 其它表引用 Sales[Total] 的度量值 → 作为上游出现
        assert!(nodes.contains("[Ref]"));
        // Sales 的列作为数据源出现
        assert!(nodes.contains("col::Sales::Qty"));
        assert!(nodes.contains("col::Sales::Price"));
        assert!(edges.contains(&("[Ref]".to_string(), "[Total]".to_string())));

        let v = render_lineage_mermaid(&nodes, &edges, &g, None);
        assert!(v["success"].as_bool().unwrap());
        assert!(v["mermaid"].as_str().unwrap().contains("Sales"));
    }

    #[test]
    fn table_center_empty_table_gets_placeholder() {
        let model = json!({"tables": [
            {"name": "Empty", "columns": [], "measures": []}
        ]});
        let g = DepGraph::build(&model, true);
        let (nodes, _) = g.subgraph_from_table("Empty");
        assert!(nodes.contains("tbl::Empty"), "空表应生成占位表节点");
        let v = render_lineage_mermaid(&nodes, &HashSet::new(), &g, None);
        let m = v["mermaid"].as_str().unwrap();
        assert!(m.contains("tablenode"));
        assert!(m.contains("Empty"));
    }
}
