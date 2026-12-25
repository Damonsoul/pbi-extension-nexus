//! 度量值血缘（lineage）纯逻辑实现。
//!
//! 迁移自旧版 Python 后端：
//!   - `src/dax_cli/tom_handler.py` 的 `_build_dependency_graph` / `_lineage_subgraph` /
//!     `_render_lineage_mermaid`（TOM 实时）
//!   - `src/dax_cli/pbip.py` 的 `_build_tmdl_dependency_graph` / `_lineage_subgraph` /
//!     `_render_lineage_mermaid` / `get_measure_dependents`（PBIP 离线）
//!
//! 本模块只做纯计算，不访问文件系统、不依赖 Frontend：输入是 (相对路径, 文本内容) 列表，
//! 输出是依赖图、子图、Mermaid 字符串与节点详情。文件 IO 由调用方（pbip.rs）负责。

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;

/// 血缘节点类型：度量值或表列。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum NodeKind {
    Measure,
    Column,
}

/// 血缘图节点。
///
/// `key` 为规范键：度量值是 `[名称]`，列是 `col::表::列`。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LineageNode {
    pub key: String,
    pub kind: NodeKind,
    pub table: String,
    pub name: String,
    pub expression: String,
    pub description: String,
    /// 度量值显示文件夹；列为空。
    pub display_folder: String,
}

/// 血缘图边：`from` 依赖 `to`（度量值 → 被引用的度量值 / 列）。
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct LineageEdge {
    pub from: String,
    pub to: String,
}

/// 血缘图。`target` 为当前高亮目标（构建子图时自动设置）。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LineageGraph {
    pub nodes: Vec<LineageNode>,
    pub edges: Vec<LineageEdge>,
    pub target: Option<String>,
}

/// 渲染结果：Mermaid 文本 + 供前端 tooltip 使用的 node_details（`n0`..`nN`）。
#[derive(Debug, Clone)]
pub struct LineageRender {
    pub mermaid: String,
    pub node_details: Value,
}

/// 把度量值名规范成图键：裸名自动加方括号。
pub fn measure_key(name: &str) -> String {
    let t = name.trim();
    if t.len() >= 2 && t.starts_with('[') && t.ends_with(']') {
        t.to_string()
    } else {
        format!("[{}]", t)
    }
}

/// 去掉 DAX 字符串字面量（"..."，"" 为转义）与注释（--、//、/* */），
/// 避免把字面量/注释里的 `[..]` 片段误判成度量值或列引用。
/// 只用于引用扫描：表达式原文仍保留给工具提示展示。
pub fn strip_dax_literals(expr: &str) -> String {
    let chars: Vec<char> = expr.chars().collect();
    let mut out = String::with_capacity(expr.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '"' {
            i += 1;
            while i < chars.len() {
                if chars[i] == '"' {
                    if i + 1 < chars.len() && chars[i + 1] == '"' {
                        i += 2;
                        continue;
                    }
                    i += 1;
                    break;
                }
                i += 1;
            }
            out.push(' ');
        } else if c == '-' && i + 1 < chars.len() && chars[i + 1] == '-' {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
            out.push(' ');
        } else if c == '/' && i + 1 < chars.len() && chars[i + 1] == '/' {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
            out.push(' ');
        } else if c == '/' && i + 1 < chars.len() && chars[i + 1] == '*' {
            i += 2;
            while i + 1 < chars.len() && !(chars[i] == '*' && chars[i + 1] == '/') {
                i += 1;
            }
            i = (i + 2).min(chars.len());
            out.push(' ');
        } else {
            out.push(c);
            i += 1;
        }
    }
    out
}

// ---------------------------------------------------------------------------
// TMDL 文本解析（自包含，不依赖 pbip.rs 的私有辅助函数）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct ParsedMeasure {
    name: String,
    table: String,
    expression: String,
    description: String,
    display_folder: String,
}

#[derive(Debug, Clone)]
struct ParsedColumn {
    name: String,
    table: String,
    description: String,
}

fn indent_of(line: &str) -> usize {
    let expanded = line.replace('\t', "    ");
    expanded.len() - expanded.trim_start_matches(' ').len()
}

/// 去掉外层引号 / TMDL 哈希前缀 `#"`。
fn unquote(v: &str) -> String {
    let t = v.trim();
    let t = t.strip_prefix('#').unwrap_or(t);
    t.trim().trim_matches(|c| c == '"' || c == '\'').to_string()
}

/// 解析 `table 'Sales'` / `measure 'Total' = expr` / `column Amount` 这类对象头。
/// 返回 (名称, 同行 `=` 后的内联表达式)。
fn parse_object_header(line: &str, keyword: &str) -> Option<(String, Option<String>)> {
    let re = Regex::new(&format!(r"(?i)^{}\s+(.*)$", regex::escape(keyword))).ok()?;
    let rest = re.captures(line.trim())?.get(1)?.as_str().trim();
    let name_re = Regex::new(r#"^(#\"[^\"]*\"|'[^']*'|\"[^\"]*\"|[^\s=]+)"#).ok()?;
    let m = name_re.captures(rest)?;
    let whole = m.get(1)?;
    let name = unquote(whole.as_str());
    let tail = rest[whole.end()..].trim();
    let inline = tail.strip_prefix('=').map(|s| s.trim().to_string());
    Some((name, inline))
}

/// 解析 `key: value` / `key = value` 形式的属性行。
fn prop_of(text: &str) -> Option<(String, String)> {
    let re = Regex::new(r"^([A-Za-z_]\w*)\s*[:=]\s*(.*)$").ok()?;
    let c = re.captures(text.trim())?;
    Some((
        c.get(1)?.as_str().to_ascii_lowercase(),
        unquote(c.get(2)?.as_str()),
    ))
}

/// 从度量值块的子行中提取 (expression, description, display_folder)。
fn measure_details(
    inline_expr: Option<String>,
    sub: &[(usize, String)],
) -> (String, String, String) {
    let mut expression = inline_expr.unwrap_or_default().trim().to_string();
    let mut description = String::new();
    let mut display_folder = String::new();

    let mut i = 0;
    while i < sub.len() {
        let (ind, text) = &sub[i];
        let low = text.to_ascii_lowercase();
        if low.starts_with("expression:") || low.starts_with("expression=") {
            let rest = text
                .split_once(|c| c == ':' || c == '=')
                .map(|(_, r)| r.trim().to_string())
                .unwrap_or_default();
            let mut parts = Vec::new();
            if !rest.is_empty() {
                parts.push(rest);
            }
            let marker_indent = *ind;
            let mut j = i + 1;
            while j < sub.len() && sub[j].0 > marker_indent {
                let t = sub[j].1.trim();
                if !t.is_empty() {
                    parts.push(t.to_string());
                }
                j += 1;
            }
            expression = parts.join("\n");
            i = j;
            continue;
        }
        if let Some((k, v)) = prop_of(text) {
            match k.as_str() {
                "description" => description = v,
                "displayfolder" => display_folder = v,
                _ => {}
            }
        }
        i += 1;
    }

    // 兼容紧凑写法：`measure X` 下直接写表达式（无 `expression:` 前缀）。
    if expression.is_empty() {
        let fallback: Vec<String> = sub
            .iter()
            .filter(|(_, t)| prop_of(t).is_none())
            .map(|(_, t)| t.clone())
            .collect();
        expression = fallback.join("\n").trim().to_string();
    }

    (expression, description, display_folder)
}

/// 解析单个 TMDL 文件文本。返回 (表名, 度量值列表, 列列表)。
fn parse_tmdl_content(
    relative: &str,
    content: &str,
) -> (String, Vec<ParsedMeasure>, Vec<ParsedColumn>) {
    let lines: Vec<String> = content
        .split('\n')
        .map(|s| s.trim_end_matches('\r').to_string())
        .collect();
    let mut table_name = Path::new(relative)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let mut measures = Vec::new();
    let mut columns = Vec::new();
    let mut current_table: Option<String> = None;
    let mut table_indent: isize = -1;
    let mut i = 0usize;

    while i < lines.len() {
        let raw = &lines[i];
        let t = raw.trim();
        if t.is_empty() {
            i += 1;
            continue;
        }
        let ind = indent_of(raw) as isize;
        let low = t.to_ascii_lowercase();

        if ind == 0 && (low.starts_with("table ") || low == "table") {
            if let Some((n, _)) = parse_object_header(t, "table") {
                current_table = Some(n.clone());
                table_name = n;
                table_indent = ind;
            }
            i += 1;
            continue;
        }

        if let Some(ref tbl) = current_table {
            if ind > table_indent {
                if low.starts_with("measure ") || low == "measure" {
                    if let Some((name, inline)) = parse_object_header(t, "measure") {
                        let obj_indent = ind as usize;
                        let mut end = i + 1;
                        while end < lines.len() {
                            let s = &lines[end];
                            if s.trim().is_empty() {
                                end += 1;
                                continue;
                            }
                            if indent_of(s) <= obj_indent {
                                break;
                            }
                            end += 1;
                        }
                        let sub: Vec<(usize, String)> = lines[i + 1..end]
                            .iter()
                            .filter(|s| !s.trim().is_empty())
                            .map(|s| (indent_of(s), s.trim().to_string()))
                            .collect();
                        let (expression, mut description, display_folder) =
                            measure_details(inline, &sub);
                        // `///` 描述行在对象声明上方（与对象同缩进），属性式 description 为空时生效。
                        if description.is_empty() {
                            description = description_above(&lines, i);
                        }
                        measures.push(ParsedMeasure {
                            name,
                            table: tbl.clone(),
                            expression,
                            description,
                            display_folder,
                        });
                        i = end;
                        continue;
                    }
                } else if low.starts_with("column ") || low == "column" {
                    if let Some((name, _)) = parse_object_header(t, "column") {
                        let obj_indent = ind as usize;
                        let mut end = i + 1;
                        while end < lines.len() {
                            let s = &lines[end];
                            if s.trim().is_empty() {
                                end += 1;
                                continue;
                            }
                            if indent_of(s) <= obj_indent {
                                break;
                            }
                            end += 1;
                        }
                        let mut description = String::new();
                        for s in &lines[i + 1..end] {
                            if let Some((k, v)) = prop_of(s.trim()) {
                                if k == "description" {
                                    description = v;
                                }
                            }
                        }
                        if description.is_empty() {
                            description = description_above(&lines, i);
                        }
                        columns.push(ParsedColumn {
                            name,
                            table: tbl.clone(),
                            description,
                        });
                        i = end;
                        continue;
                    }
                }
            }
        }
        i += 1;
    }

    (table_name, measures, columns)
}

/// 对象声明（measure/column）上方的 `///` 描述行（与对象同缩进，官方 TMDL 写法）。
/// 与 pbip.rs 的 description_before 同语义；lineage.rs 的节点 tooltip 也需要它。
fn description_above(lines: &[String], start: usize) -> String {
    let obj_indent = indent_of(&lines[start]);
    let mut collected: Vec<String> = Vec::new();
    let mut i = start;
    while i > 0 {
        let prev = &lines[i - 1];
        if prev.trim().is_empty() {
            break;
        }
        if indent_of(prev) != obj_indent {
            break;
        }
        match prev.trim().strip_prefix("///") {
            Some(rest) => collected.push(rest.strip_prefix(' ').unwrap_or(rest).to_string()),
            None => break,
        }
        i -= 1;
    }
    collected.reverse();
    collected.join("\n")
}

// ---------------------------------------------------------------------------
// 依赖图构建
// ---------------------------------------------------------------------------

fn ensure_column_node(
    node_map: &mut HashMap<String, LineageNode>,
    tbl: &str,
    col: &str,
    desc: &str,
) -> String {
    let key = format!("col::{}::{}", tbl, col);
    if !node_map.contains_key(&key) {
        node_map.insert(
            key.clone(),
            LineageNode {
                key: key.clone(),
                kind: NodeKind::Column,
                table: tbl.to_string(),
                name: col.to_string(),
                expression: String::new(),
                description: desc.to_string(),
                display_folder: String::new(),
            },
        );
    }
    key
}

/// 从 TMDL 文件列表构建血缘图，`files` 元素为 (相对路径, 文件内容)。
/// 默认包含列节点（等价于 Python `include_columns=True`）。
pub fn build_from_tmdl(files: &[(String, String)]) -> LineageGraph {
    build_from_tmdl_with_columns(files, true)
}

/// 可控制是否把被引用的表列纳入图中的构建入口。
pub fn build_from_tmdl_with_columns(
    files: &[(String, String)],
    include_columns: bool,
) -> LineageGraph {
    let mut measures: Vec<ParsedMeasure> = Vec::new();
    let mut columns: Vec<ParsedColumn> = Vec::new();
    for (rel, content) in files {
        let (_table, mut ms, mut cs) = parse_tmdl_content(rel, content);
        measures.append(&mut ms);
        columns.append(&mut cs);
    }

    // (表.lower, 列.lower) -> (表, 列, 描述)
    let mut columns_lookup: HashMap<(String, String), (String, String, String)> = HashMap::new();
    // 列.lower -> [(表, 列, 描述)]，用于同名列跨表回退
    let mut col_name_to_tables: HashMap<String, Vec<(String, String, String)>> = HashMap::new();
    for c in &columns {
        let key = (c.table.to_ascii_lowercase(), c.name.to_ascii_lowercase());
        columns_lookup.insert(
            key,
            (c.table.clone(), c.name.clone(), c.description.clone()),
        );
        col_name_to_tables
            .entry(c.name.to_ascii_lowercase())
            .or_default()
            .push((c.table.clone(), c.name.clone(), c.description.clone()));
    }

    let measure_key_set: HashSet<String> = measures.iter().map(|m| measure_key(&m.name)).collect();

    let quoted_re = Regex::new(r"'([^']+)'\[([^\]]+)\]").unwrap();
    let bare_re = Regex::new(r"\[([^\]]+)\]").unwrap();

    let resolve_column = |token: &str, current_table: &str| -> Option<(String, String, String)> {
        let key = (
            current_table.to_ascii_lowercase(),
            token.to_ascii_lowercase(),
        );
        if let Some(v) = columns_lookup.get(&key) {
            return Some(v.clone());
        }
        col_name_to_tables
            .get(&token.to_ascii_lowercase())
            .and_then(|v| v.first().cloned())
    };

    let mut node_map: HashMap<String, LineageNode> = HashMap::new();
    let mut edge_set: HashSet<(String, String)> = HashSet::new();

    for m in &measures {
        let key = measure_key(&m.name);
        if !node_map.contains_key(&key) {
            node_map.insert(
                key.clone(),
                LineageNode {
                    key: key.clone(),
                    kind: NodeKind::Measure,
                    table: m.table.clone(),
                    name: m.name.clone(),
                    expression: m.expression.clone(),
                    description: m.description.clone(),
                    display_folder: m.display_folder.clone(),
                },
            );
        }

        let expr = &m.expression;
        if expr.is_empty() {
            continue;
        }

        // 引用扫描前先剥离字符串字面量与注释：`"…[Base]…"`、`-- [Base]`、
        // `// [Base]`、`/* [Base] */` 里的 `[..]` 不是真实依赖（2026-12-26）。
        let expr = &strip_dax_literals(expr);
        if expr.is_empty() {
            continue;
        }

        // 裸引用 [Token]：先剥离 'Table'[Col] 片段，避免被当成度量值。
        let bare_expr = quoted_re.replace_all(expr, " ");
        for cap in bare_re.captures_iter(&bare_expr) {
            let token = cap.get(1).unwrap().as_str().trim();
            if let Some((tbl, col, desc)) = resolve_column(token, &m.table) {
                if include_columns {
                    let ck = ensure_column_node(&mut node_map, &tbl, &col, &desc);
                    edge_set.insert((key.clone(), ck));
                }
                continue;
            }
            let bk = format!("[{}]", token);
            if measure_key_set.contains(&bk) && bk != key {
                edge_set.insert((key.clone(), bk));
            }
        }

        // 带表名的引用 'Table'[Column]
        for cap in quoted_re.captures_iter(expr) {
            let tq = cap.get(1).unwrap().as_str();
            let cq = cap.get(2).unwrap().as_str().trim();
            let tk = (tq.to_ascii_lowercase(), cq.to_ascii_lowercase());
            if let Some((tbl, col, desc)) = columns_lookup.get(&tk) {
                if include_columns {
                    let ck = ensure_column_node(&mut node_map, tbl, col, desc);
                    edge_set.insert((key.clone(), ck));
                }
                continue;
            }
            let bk = format!("[{}]", cq);
            if measure_key_set.contains(&bk) && bk != key {
                edge_set.insert((key.clone(), bk));
            } else if let Some((tbl, col, desc)) = resolve_column(cq, &m.table) {
                if include_columns {
                    let ck = ensure_column_node(&mut node_map, &tbl, &col, &desc);
                    edge_set.insert((key.clone(), ck));
                }
            }
        }
    }

    let mut nodes: Vec<LineageNode> = node_map.into_values().collect();
    nodes.sort_by(|a, b| a.key.cmp(&b.key));
    let mut edges: Vec<LineageEdge> = edge_set
        .into_iter()
        .filter(|(from, to)| {
            nodes.iter().any(|n| n.key == *from) && nodes.iter().any(|n| n.key == *to)
        })
        .map(|(from, to)| LineageEdge { from, to })
        .collect();
    edges.sort_by(|a, b| (&a.from, &a.to).cmp(&(&b.from, &b.to)));

    LineageGraph {
        nodes,
        edges,
        target: None,
    }
}

// ---------------------------------------------------------------------------
// 双向 BFS 子图
// ---------------------------------------------------------------------------

/// 单方向 BFS。`reverse = false` 沿出边（依赖方向，向下）；`true` 沿入边（被引用方向，向上）。
fn bfs(
    graph: &LineageGraph,
    start: &str,
    depth: usize,
    reverse: bool,
) -> (HashSet<String>, HashSet<(String, String)>) {
    let mut reached_nodes: HashSet<String> = HashSet::new();
    let mut reached_edges: HashSet<(String, String)> = HashSet::new();
    let mut frontier: Vec<String> = vec![start.to_string()];
    let mut visited: HashSet<String> = HashSet::new();
    visited.insert(start.to_string());
    reached_nodes.insert(start.to_string());

    for _ in 0..depth {
        if frontier.is_empty() {
            break;
        }
        let mut next: Vec<String> = Vec::new();
        for cur in &frontier {
            for e in &graph.edges {
                let (from, to) = if reverse {
                    (&e.to, &e.from)
                } else {
                    (&e.from, &e.to)
                };
                if from == cur {
                    reached_edges.insert((e.from.clone(), e.to.clone()));
                    if visited.insert(to.clone()) {
                        reached_nodes.insert(to.clone());
                        next.push(to.clone());
                    }
                }
            }
        }
        frontier = next;
    }

    (reached_nodes, reached_edges)
}

/// 取以 `start` 为中心、`depth` 层为半径的子图。
///
/// `direction`：
/// - `"down"` / `"dependencies"` / `"refs"`：只跟随依赖（向下）
/// - `"up"` / `"dependents"` / `"usedby"`：只跟随被引用（向上）
/// - `"both"` / 其它：双向（默认）
pub fn subgraph(graph: &LineageGraph, start: &str, depth: usize, direction: &str) -> LineageGraph {
    let key = measure_key(start);
    let dir = direction.trim().to_ascii_lowercase();
    let (go_down, go_up) = match dir.as_str() {
        "up" | "dependents" | "usedby" | "parents" => (false, true),
        "down" | "dependencies" | "depends" | "refs" | "children" => (true, false),
        _ => (true, true),
    };

    let (mut node_keys, mut edge_keys) = (HashSet::new(), HashSet::new());
    if go_down {
        let (n, e) = bfs(graph, &key, depth, false);
        node_keys.extend(n);
        edge_keys.extend(e);
    }
    if go_up {
        let (n, e) = bfs(graph, &key, depth, true);
        node_keys.extend(n);
        edge_keys.extend(e);
    }

    LineageGraph {
        nodes: graph
            .nodes
            .iter()
            .filter(|n| node_keys.contains(&n.key))
            .cloned()
            .collect(),
        edges: graph
            .edges
            .iter()
            .filter(|e| edge_keys.contains(&(e.from.clone(), e.to.clone())))
            .cloned()
            .collect(),
        target: Some(key),
    }
}

/// 查询所有（直接或间接）依赖指定度量值的度量值。
/// `table` 可传空串表示不限表；`column` 传度量值名。
/// 返回规范键 `[名称]` 列表（已排序去重，不含目标自身）。
pub fn measure_dependents(graph: &LineageGraph, table: &str, column: &str) -> Vec<String> {
    let name = column.trim().trim_start_matches('[').trim_end_matches(']');
    let target = graph
        .nodes
        .iter()
        .find(|n| {
            n.kind == NodeKind::Measure
                && n.name.eq_ignore_ascii_case(name)
                && (table.trim().is_empty() || n.table.eq_ignore_ascii_case(table.trim()))
        })
        .map(|n| n.key.clone())
        .unwrap_or_else(|| measure_key(name));

    let measure_keys: HashSet<&str> = graph
        .nodes
        .iter()
        .filter(|n| n.kind == NodeKind::Measure)
        .map(|n| n.key.as_str())
        .collect();

    let (_nodes, edges) = bfs(graph, &target, usize::MAX, true);
    let mut out: Vec<String> = edges
        .into_iter()
        .filter(|(from, _)| from != &target && measure_keys.contains(from.as_str()))
        .map(|(from, _)| from)
        .collect();
    out.sort();
    out.dedup();
    out
}

/// 与 `measure_dependents` 相同，但返回 (表, 度量值名) 对，便于前端展示。
pub fn measure_dependents_detailed(
    graph: &LineageGraph,
    table: &str,
    measure: &str,
) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = measure_dependents(graph, table, measure)
        .into_iter()
        .filter_map(|key| {
            graph
                .nodes
                .iter()
                .find(|n| n.key == key)
                .map(|n| (n.table.clone(), n.name.clone()))
        })
        .collect();
    out.sort();
    out
}

// ---------------------------------------------------------------------------
// Mermaid 渲染
// ---------------------------------------------------------------------------

fn safe_mermaid_text(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\\', "\\\\")
}

fn node_description(graph: &LineageGraph, key: &str) -> String {
    graph
        .nodes
        .iter()
        .find(|n| n.key == key)
        .map(|n| n.description.clone())
        .unwrap_or_default()
}

fn get_id(key: &str, ids: &mut HashMap<String, String>) -> String {
    if let Some(id) = ids.get(key) {
        return id.clone();
    }
    let id = format!("n{}", ids.len());
    ids.insert(key.to_string(), id.clone());
    id
}

fn node_line(
    key: &str,
    graph: &LineageGraph,
    ids: &mut HashMap<String, String>,
    details: &mut Map<String, Value>,
) -> String {
    if let Some(rest) = key.strip_prefix("col::") {
        let mut parts = rest.splitn(2, "::");
        let tbl = parts.next().unwrap_or("");
        let col = parts.next().unwrap_or("");
        let label = format!("{}\\n[{}]", safe_mermaid_text(tbl), safe_mermaid_text(col));
        let nid = get_id(key, ids);
        details.insert(
            nid.clone(),
            json!({
                "type": "column",
                "table": tbl,
                "name": col,
                "expression": "",
                "description": node_description(graph, key),
            }),
        );
        format!("{}[\"{}\"]:::columnnode", nid, label)
    } else {
        let node = graph.nodes.iter().find(|n| n.key == key);
        let (name, table, expression, description, folder) = match node {
            Some(n) => (
                n.name.as_str(),
                n.table.as_str(),
                n.expression.as_str(),
                n.description.as_str(),
                n.display_folder.as_str(),
            ),
            None => (key, "", "", "", ""),
        };
        let label = format!(
            "{}\\n[{}]",
            safe_mermaid_text(table),
            safe_mermaid_text(name)
        );
        let style = if graph.target.as_deref() == Some(key) {
            ":::target"
        } else {
            ":::normal"
        };
        let nid = get_id(key, ids);
        details.insert(
            nid.clone(),
            json!({
                "type": "measure",
                "table": table,
                "name": name,
                "expression": expression,
                "description": description,
                "folder": folder,
            }),
        );
        format!("{}[\"{}\"]{}", nid, label, style)
    }
}

/// 完整渲染：Mermaid `graph TD` + classDef + 按 display_folder 分 subgraph +
/// `node_details`（键为 `n0`..`nN`）。节点/边顺序与 Python 版保持一致。
pub fn render(graph: &LineageGraph) -> LineageRender {
    let mut lines: Vec<String> = vec![
        "graph TD".to_string(),
        "classDef target fill:#e7f1ff,stroke:#0d6efd,stroke-width:3px,color:#0d6efd,font-weight:bold,rx:6px,ry:6px;".to_string(),
        "classDef normal fill:#ffffff,stroke:#6c757d,stroke-width:1.5px,color:#212529,rx:6px,ry:6px;".to_string(),
        "classDef columnnode fill:#fef9e7,stroke:#caa300,stroke-width:1.5px,color:#7a5c00,rx:6px,ry:6px;".to_string(),
    ];

    let mut ids: HashMap<String, String> = HashMap::new();
    let mut details: Map<String, Value> = Map::new();

    let mut folder_groups: HashMap<String, Vec<String>> = HashMap::new();
    let mut ungrouped: Vec<String> = Vec::new();
    let mut col_nodes: Vec<String> = Vec::new();
    for n in &graph.nodes {
        if n.kind == NodeKind::Column || n.key.starts_with("col::") {
            col_nodes.push(n.key.clone());
        } else if n.display_folder.trim().is_empty() {
            ungrouped.push(n.key.clone());
        } else {
            folder_groups
                .entry(n.display_folder.trim().to_string())
                .or_default()
                .push(n.key.clone());
        }
    }

    if !folder_groups.is_empty() {
        let mut folders: Vec<&String> = folder_groups.keys().collect();
        folders.sort_by_key(|k| k.to_lowercase());
        let mut sg = 0usize;
        for folder in folders {
            let label = safe_mermaid_text(&folder.replace('\\', " / "));
            lines.push(format!("subgraph sg{}[\"{}\"]", sg, label));
            lines.push("direction TB".to_string());
            let mut keys = folder_groups[folder].clone();
            keys.sort();
            for k in keys {
                lines.push(node_line(&k, graph, &mut ids, &mut details));
            }
            lines.push("end".to_string());
            sg += 1;
        }
        if !ungrouped.is_empty() {
            lines.push(format!("subgraph sg{}[\"未分组\"]", sg));
            lines.push("direction TB".to_string());
            ungrouped.sort();
            for k in ungrouped {
                lines.push(node_line(&k, graph, &mut ids, &mut details));
            }
            lines.push("end".to_string());
        }
        col_nodes.sort();
        for k in col_nodes {
            lines.push(node_line(&k, graph, &mut ids, &mut details));
        }
    } else {
        let mut keys: Vec<String> = graph.nodes.iter().map(|n| n.key.clone()).collect();
        keys.sort();
        for k in keys {
            lines.push(node_line(&k, graph, &mut ids, &mut details));
        }
    }

    let mut sorted_edges: Vec<&LineageEdge> = graph.edges.iter().collect();
    sorted_edges.sort_by(|a, b| (&a.from, &a.to).cmp(&(&b.from, &b.to)));
    for e in sorted_edges {
        if let (Some(from), Some(to)) = (ids.get(&e.from), ids.get(&e.to)) {
            lines.push(format!("{} --> {}", from, to));
        }
    }

    LineageRender {
        mermaid: lines.join("\n"),
        node_details: Value::Object(details),
    }
}

/// 只取 Mermaid 字符串（`to_mermaid(graph) == render(graph).mermaid`）。
pub fn to_mermaid(graph: &LineageGraph) -> String {
    render(graph).mermaid
}

// ---------------------------------------------------------------------------
// 单元测试
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_files() -> Vec<(String, String)> {
        vec![
            (
                "tables/Sales.tmdl".to_string(),
                r#"table 'Sales'
    measure 'Total Sales' = SUM ( 'Sales'[Amount] )
        displayFolder: Finance\KPI
        description: 总销售额
    measure Margin = DIVIDE ( [Total Sales] - 'Sales'[Cost], [Total Sales] )
        displayFolder: Finance\KPI
    column Amount
        dataType: Double
        description: 销售额
    column Cost
        dataType: Double
        description: 成本
"#
                .to_string(),
            ),
            (
                "tables/Orders.tmdl".to_string(),
                r#"table 'Orders'
    measure 'Order Count' = COUNTROWS ( 'Orders' )
    measure 'Sales Ratio' = DIVIDE ( [Total Sales], [Order Count] )
    measure 'KPI Score' = [Margin] * 100
"#
                .to_string(),
            ),
        ]
    }

    fn has_edge(graph: &LineageGraph, from: &str, to: &str) -> bool {
        graph.edges.iter().any(|e| e.from == from && e.to == to)
    }

    #[test]
    fn build_graph_extracts_measure_and_column_refs() {
        let graph = build_from_tmdl(&sample_files());
        assert_eq!(
            graph
                .nodes
                .iter()
                .filter(|n| n.kind == NodeKind::Measure)
                .count(),
            5
        );
        assert!(graph
            .nodes
            .iter()
            .any(|n| n.key == "[Total Sales]" && n.display_folder == "Finance\\KPI"));
        assert!(graph
            .nodes
            .iter()
            .any(|n| n.key == "col::Sales::Amount" && n.description == "销售额"));
        assert!(has_edge(&graph, "[Total Sales]", "col::Sales::Amount"));
        assert!(has_edge(&graph, "[Margin]", "[Total Sales]"));
        assert!(has_edge(&graph, "[Margin]", "col::Sales::Cost"));
        assert!(has_edge(&graph, "[Sales Ratio]", "[Order Count]"));
        assert!(has_edge(&graph, "[KPI Score]", "[Margin]"));
    }

    #[test]
    fn build_graph_without_columns_drops_column_nodes() {
        let graph = build_from_tmdl_with_columns(&sample_files(), false);
        assert!(graph.nodes.iter().all(|n| n.kind == NodeKind::Measure));
        assert!(has_edge(&graph, "[Margin]", "[Total Sales]"));
        assert!(!graph.nodes.iter().any(|n| n.key.starts_with("col::")));
    }

    #[test]
    fn subgraph_is_bidirectional_and_depth_limited() {
        let graph = build_from_tmdl(&sample_files());

        let down = subgraph(&graph, "Total Sales", 2, "down");
        assert_eq!(down.nodes.len(), 2);
        assert!(down.nodes.iter().any(|n| n.key == "[Total Sales]"));
        assert!(down.nodes.iter().any(|n| n.key == "col::Sales::Amount"));
        assert_eq!(down.target.as_deref(), Some("[Total Sales]"));

        let up = subgraph(&graph, "Total Sales", 2, "up");
        let up_keys: Vec<&str> = up.nodes.iter().map(|n| n.key.as_str()).collect();
        assert!(up_keys.contains(&"[Total Sales]"));
        assert!(up_keys.contains(&"[Margin]"));
        assert!(up_keys.contains(&"[Sales Ratio]"));
        assert!(up_keys.contains(&"[KPI Score]")); // 经由 [Margin] 第二层

        let both1 = subgraph(&graph, "Total Sales", 1, "both");
        let b1_keys: Vec<&str> = both1.nodes.iter().map(|n| n.key.as_str()).collect();
        assert!(b1_keys.contains(&"col::Sales::Amount"));
        assert!(b1_keys.contains(&"[Margin]"));
        assert!(!b1_keys.contains(&"[KPI Score]"));

        let zero = subgraph(&graph, "Total Sales", 0, "both");
        assert_eq!(zero.nodes.len(), 1);
        assert!(zero.edges.is_empty());
    }

    #[test]
    fn to_mermaid_has_folders_classes_and_node_details() {
        let graph = build_from_tmdl(&sample_files());
        let rendered = render(&graph);
        let m = rendered.mermaid;
        assert!(m.starts_with("graph TD\n"));
        assert!(m.contains("classDef target fill:#e7f1ff"));
        assert!(m.contains("classDef columnnode fill:#fef9e7"));
        assert!(m.contains("subgraph sg0[\"Finance / KPI\"]"));
        assert!(m.contains("subgraph sg1[\"未分组\"]"));
        let total_line = m
            .lines()
            .find(|l| l.contains("Total Sales") && l.contains(":::"))
            .unwrap();
        assert!(total_line.ends_with(":::normal"));
        assert!(m.contains(":::columnnode"));
        assert!(m.contains(" --> "));
        let details = rendered.node_details.as_object().unwrap();
        assert!(!details.is_empty());
        assert!(details.keys().all(|k| k.starts_with('n')));
        assert!(details.values().any(|v| v["type"] == "column"));
        assert!(details.values().any(|v| v["type"] == "measure"));
        assert_eq!(to_mermaid(&graph), m);
    }

    #[test]
    fn target_node_gets_target_style() {
        let graph = build_from_tmdl(&sample_files());
        let sub = subgraph(&graph, "Total Sales", 1, "up");
        let m = to_mermaid(&sub);
        assert!(m.contains(":::target"));
        let total_line = m
            .lines()
            .find(|l| l.contains("Total Sales") && l.contains(":::"))
            .unwrap();
        assert!(total_line.ends_with(":::target"));
    }

    #[test]
    fn measure_dependents_are_transitive() {
        let graph = build_from_tmdl(&sample_files());
        let deps = measure_dependents(&graph, "Sales", "Total Sales");
        assert_eq!(deps, vec!["[KPI Score]", "[Margin]", "[Sales Ratio]"]);
        let detailed = measure_dependents_detailed(&graph, "Sales", "Total Sales");
        assert!(detailed.contains(&("Sales".to_string(), "Margin".to_string())));
        assert!(detailed.contains(&("Orders".to_string(), "KPI Score".to_string())));
    }

    #[test]
    fn special_characters_are_escaped_in_mermaid() {
        let files = vec![(
            "t.tmdl".to_string(),
            "table 'A&B'\n    measure 'X<Y' = 1\n        description: \"a\\\"b\"\n".to_string(),
        )];
        let graph = build_from_tmdl(&files);
        let m = to_mermaid(&graph);
        assert!(m.contains("A&amp;B"));
        assert!(m.contains("X&lt;Y"));
    }

    #[test]
    fn strip_dax_literals_removes_strings_and_comments() {
        let cleaned = strip_dax_literals(
            "VAR x = \"a [Fake] \"\"b\"\" [AlsoFake]\" -- [Dash] [DashCol]\n// [Slash]\n/* [Block] 'T'[Q] */ [Real]",
        );
        assert!(!cleaned.contains("Fake"));
        assert!(!cleaned.contains("Dash"));
        assert!(!cleaned.contains("Slash"));
        assert!(!cleaned.contains("Block"));
        assert!(cleaned.contains("[Real]"));
    }

    #[test]
    fn lineage_ignores_refs_inside_literals_and_comments() {
        // 字符串字面量与三种注释里的 [Base] / 'Sales'[Amount] 都不是真实依赖。
        let files = vec![(
            "t.tmdl".to_string(),
            "table 'Sales'\n    measure 'Base' = SUM ( 'Sales'[Amount] )\n    measure 'Literal' = \"See [Base] and 'Sales'[Amount]\" & [Base]\n    measure 'LineComment' =\n            // uses [Base]\n            [Base] + 1\n    measure 'DashComment' =\n            -- need [Base] here\n            [Base] + 2\n    measure 'BlockComment' =\n            /* [Base] */\n            [Base] + 3\n    column Amount\n".to_string(),
        )];
        let graph = build_from_tmdl(&files);
        let outs: Vec<(String, String)> = graph
            .edges
            .iter()
            .map(|e| (e.from.clone(), e.to.clone()))
            .collect();
        let base_outs: Vec<&String> = outs
            .iter()
            .filter(|(f, _)| f == "[Base]")
            .map(|(_, t)| t)
            .collect();
        assert_eq!(
            base_outs,
            vec!["col::Sales::Amount"],
            "[Base] 只应依赖自己的列，字面量/注释里的引用不算: {outs:?}"
        );
        // 三个"假引用方"与 [Base] 之间的边只应是真实表达式产生的（各自 1 条入边）。
        for who in [
            "[Literal]",
            "[LineComment]",
            "[DashComment]",
            "[BlockComment]",
        ] {
            let ins = outs.iter().filter(|(f, _)| f == who).count();
            assert_eq!(ins, 1, "{who} 应恰有 1 条真实依赖边: {outs:?}");
        }
        assert_eq!(
            measure_dependents(&graph, "Sales", "Base"),
            vec![
                "[BlockComment]",
                "[DashComment]",
                "[LineComment]",
                "[Literal]"
            ]
        );
    }

    #[test]
    fn measure_details_reads_slash_slash_description_above_object() {
        // TMDL 官方写法：`///` 描述行在对象声明上方、与对象同缩进。
        let files = vec![(
            "t.tmdl".to_string(),
            "table 'Sales'\n    /// --- 分组标题 ---\n    /// 指标说明第二行\n    measure 'Total' = SUM ( 'Sales'[Amount] )\n        displayFolder: F1\n    column Amount\n".to_string(),
        )];
        let graph = build_from_tmdl(&files);
        let total = graph.nodes.iter().find(|n| n.key == "[Total]").unwrap();
        assert_eq!(total.description, "--- 分组标题 ---\n指标说明第二行");
        assert_eq!(total.display_folder, "F1");
        // 描述行里的 [引用] 不应产生依赖边。
        assert!(graph
            .edges
            .iter()
            .all(|e| e.from != "[Total]" || e.to == "col::Sales::Amount"));
    }
}
