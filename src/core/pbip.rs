//! PBIP 项目读写：TMDL 语义模型、PBIR 报表页面与主题应用（原 Python pbip.py 的纯 Rust 子集）。
//! 所有写操作使用原子写，并由前端显式调用。

use regex::Regex;
use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

/// 旧式 TMDL 关系端点写法（`from 'Table'[Column]`），保留作兼容回退。
static RE_REL_FROM: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)from\s+\['([^']+)'\]\s*\[([^\]]+)\]").unwrap());
static RE_REL_TO: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)to\s+\['([^']+)'\]\s*\[([^\]]+)\]").unwrap());

/// 解析 TMDL 关系端点引用：支持 TMDL 2.x 的 `表.列`（如 `fromColumn: Sales.Date`、
/// `'My Table'.'My Column'`）以及旧式 `'表'[列]` / `表[列]`。
pub fn parse_rel_col(raw: &str) -> Option<(String, String)> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    if let Some(open) = s.find('[') {
        if s.ends_with(']') && open + 1 < s.len() {
            let table = s[..open].trim().trim_matches('\'').trim().to_string();
            let col = s[open + 1..s.len() - 1]
                .trim()
                .trim_matches('\'')
                .trim()
                .to_string();
            if !table.is_empty() && !col.is_empty() {
                return Some((table, col));
            }
        }
    }
    // 点号分隔：取最后一个不在引号内的 '.'
    let mut in_quote = false;
    let mut split_at = None;
    for (idx, ch) in s.char_indices() {
        if ch == '\'' {
            in_quote = !in_quote;
        } else if ch == '.' && !in_quote {
            split_at = Some(idx);
        }
    }
    let pos = split_at?;
    let table = s[..pos].trim().trim_matches('\'').trim().to_string();
    let col = s[pos + 1..].trim().trim_matches('\'').trim().to_string();
    if table.is_empty() || col.is_empty() {
        return None;
    }
    Some((table, col))
}

/// 从 relationship 文本块中提取 (from, to) 两端。
fn parse_relationship_endpoints(txt: &str) -> Option<((String, String), (String, String))> {
    let mut from = None;
    let mut to = None;
    for line in txt.lines() {
        let t = line.trim();
        let low = t.to_ascii_lowercase();
        if low.starts_with("fromcolumn") {
            if let Some((_, v)) = t.split_once(':') {
                from = parse_rel_col(v);
            }
        } else if low.starts_with("tocolumn") {
            if let Some((_, v)) = t.split_once(':') {
                to = parse_rel_col(v);
            }
        }
    }
    if let (Some(f), Some(t)) = (from, to) {
        return Some((f, t));
    }
    let re = &*RE_REL_FROM;
    let to_re = &*RE_REL_TO;
    let f = re.captures(txt)?;
    let t = to_re.captures(txt)?;
    Some((
        (f[1].to_string(), f[2].to_string()),
        (t[1].to_string(), t[2].to_string()),
    ))
}
static RE_HIER_LEVEL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^Level\s+(\d+)\s*[:=]\s*(.*)$").unwrap());
/// 官方 TMDL 层级级别声明：`level 名称`（名称可带引号，不含 `:`/`=`）。
static RE_HIER_LEVEL_NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^level\s+([^:=]+)$").unwrap());
static RE_HIER_COLUMN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^(?:column|level)\s*[:=]\s*(.+)$").unwrap());

fn read_text(path: &Path) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    if let Ok(s) = String::from_utf8(bytes.clone()) {
        return Some(s.trim_start_matches('\u{feff}').to_string());
    }
    if bytes.len() >= 2 {
        let units: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        if let Ok(s) = String::from_utf16(&units) {
            return Some(s.trim_start_matches('\u{feff}').to_string());
        }
    }
    None
}

fn indent_of(line: &str) -> usize {
    let expanded = line.replace('\t', "    ");
    expanded.len() - expanded.trim_start_matches(' ').len()
}

fn truthy(v: &str) -> bool {
    matches!(v.trim().to_ascii_lowercase().as_str(), "true" | "1" | "yes")
}

fn unquote(v: &str) -> String {
    v.trim().trim_matches(|c| c == '"' || c == '\'').to_string()
}

fn parse_header(keyword: &str, header: &str) -> (String, Option<String>, Map<String, Value>) {
    let re = Regex::new(&format!(r"(?i)^{}\s+(.*)$", regex::escape(keyword))).unwrap();
    let rest = re
        .captures(header)
        .map(|c| c.get(1).unwrap().as_str().trim().to_string())
        .unwrap_or_else(|| header[keyword.len()..].trim().to_string());
    let name_re = Regex::new(r#"^(#\"[^\"]*\"|'[^']*'|\"[^\"]*\"|[^\s=]+)"#).unwrap();
    let (name, after) = if let Some(c) = name_re.captures(&rest) {
        let raw = c.get(1).unwrap().as_str();
        (
            unquote(raw.trim_start_matches('#')),
            rest[c.get(1).unwrap().end()..].trim().to_string(),
        )
    } else {
        (String::new(), String::new())
    };
    let mut props = Map::new();
    let after = after.trim();
    let mut inline = None;
    if let Some(expr) = after.strip_prefix('=') {
        inline = Some(expr.trim().to_string());
    } else {
        let prop_re = Regex::new(r"^([A-Za-z_]\w*)\s*[:=]\s*(.*)$").unwrap();
        if let Some(c) = prop_re.captures(after) {
            props.insert(
                c.get(1).unwrap().as_str().to_ascii_lowercase(),
                Value::String(unquote(c.get(2).unwrap().as_str())),
            );
        }
    }
    (name, inline, props)
}

fn prop(text: &str) -> Option<(String, String)> {
    let re = Regex::new(r"^([A-Za-z_]\w*)\s*[:=]\s*(.*)$").unwrap();
    re.captures(text.trim()).map(|c| {
        (
            c.get(1).unwrap().as_str().to_ascii_lowercase(),
            unquote(c.get(2).unwrap().as_str()),
        )
    })
}

/// TMDL 中值为 true 的布尔属性只写属性名（如 `isHidden`、`isKey`、`isNameInferred`），
/// 这里识别这种无值标记行并返回小写属性名；表达式里的 DAX 关键字（RETURN 等）由调用方
/// 只按白名单属性名取用，不会被误当成属性。
fn bare_ident(text: &str) -> Option<String> {
    let t = text.trim();
    if t.is_empty() {
        return None;
    }
    let mut chars = t.chars();
    let first = chars.next().unwrap();
    if !(first.is_ascii_alphabetic() || first == '_')
        || !chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
    {
        return None;
    }
    Some(t.to_ascii_lowercase())
}

/// 对象块内紧跟声明的多行表达式行：官方 TMDL 规定多行表达式比属性再深一级缩进，
/// 且位于属性之前。属性、注解与裸布尔标记都在属性缩进层，不会被混入表达式。
fn leading_expression_lines(sub: &[(usize, String)], object_indent: usize) -> Vec<String> {
    let prop_indent = object_indent + 4;
    let mut out = Vec::new();
    for (ind, text) in sub {
        if *ind <= prop_indent {
            break;
        }
        out.push(text.clone());
    }
    out
}

/// 合并内联表达式（`measure X = ...`）与其后更深缩进的多行表达式（含 ``` 围栏写法）。
fn combine_expression(
    inline: Option<String>,
    sub: &[(usize, String)],
    object_indent: usize,
) -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(e) = inline {
        let t = e.trim();
        if !t.is_empty() {
            parts.push(t.to_string());
        }
    }
    parts.extend(leading_expression_lines(sub, object_indent));
    parts.join("\n").trim().to_string()
}

/// 对象块的属性行：只取属性缩进层（对象 +1 级）上的 `key: value` 与裸布尔标记，
/// 并只保留 `keys` 白名单中的属性。
fn collect_block_props(
    sub: &[(usize, String)],
    object_indent: usize,
    keys: &[&str],
    props: &mut Map<String, Value>,
) {
    let prop_indent = object_indent + 4;
    for (ind, text) in sub {
        if *ind > prop_indent {
            continue;
        }
        if let Some((k, v)) = prop(text) {
            if keys.contains(&k.as_str()) {
                props.insert(k, Value::String(v));
            }
        } else if let Some(k) = bare_ident(text) {
            if keys.contains(&k.as_str()) {
                props.insert(k, Value::String("true".to_string()));
            }
        }
    }
}

fn collect_subtree(
    lines: &[String],
    start: usize,
    object_indent: usize,
) -> (Vec<(usize, String)>, usize) {
    let obj_re = Regex::new(r"(?i)^(table|model|relationship|culture|perspective|role|dataSource|annotation|calculationGroup|measure|column|partition|hierarchy|displayFolder)\b").unwrap();
    let mut sub = Vec::new();
    let mut i = start + 1;
    while i < lines.len() {
        let line = &lines[i];
        let trimmed = line.trim();
        if trimmed.is_empty() {
            i += 1;
            continue;
        }
        let ind = indent_of(line);
        if ind < object_indent {
            break;
        }
        if ind == object_indent && obj_re.is_match(trimmed) {
            break;
        }
        sub.push((ind, trimmed.to_string()));
        i += 1;
    }
    (sub, i)
}

fn extract_value_block(sub: &[(usize, String)], marker: &str, marker_indent: usize) -> String {
    let re = Regex::new(&format!(r"(?i)^{}\s*[:=]", regex::escape(marker))).unwrap();
    let inline_re = Regex::new(&format!(r"(?i)^{}\s*[:=]\s*", regex::escape(marker))).unwrap();
    let mut parts = Vec::new();
    let mut started = false;
    for (ind, text) in sub {
        if !started {
            if re.is_match(text) {
                started = true;
                let inline = inline_re.replace(text, "").to_string();
                if !inline.trim().is_empty() {
                    parts.push(inline.trim().to_string());
                }
            }
            continue;
        }
        if *ind <= marker_indent {
            break;
        }
        parts.push(text.clone());
    }
    parts.join("\n").trim().to_string()
}

/// 解析单个 TMDL 文件，字段与原版 parse_tmdl_file 对齐。
pub fn parse_tmdl_file(path: &Path) -> Value {
    let content = match read_text(path) {
        Some(c) => c,
        None => {
            return json!({"file": path.to_string_lossy(), "error": "无法读取文件"});
        }
    };
    let pstr = path.to_string_lossy().to_string();
    let name = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let mut out = json!({
        "file": pstr,
        "name": name,
        "tables": [], "tables_full": [], "measures": [], "columns": [],
        "hierarchies": [], "relationships": [], "annotations": {},
    });
    let lines: Vec<String> = content
        .split('\n')
        .map(|s| s.trim_end_matches('\r').to_string())
        .collect();
    let top_re = Regex::new(r"(?i)^(table|model|relationship|culture|perspective|role|dataSource|annotation|calculationGroup)\b").unwrap();
    let in_re = Regex::new(
        r"(?i)^(measure|column|partition|hierarchy|calculationGroup|annotation|displayFolder)\b",
    )
    .unwrap();
    let measure_props = [
        "formatstring",
        "displayfolder",
        "ishidden",
        "lineagetag",
        "description",
        "annotation",
        "detailrows",
    ];
    let column_props = [
        "datatype",
        "datatypetype",
        "ishidden",
        "formatstring",
        "summarizeby",
        "sourcecolumn",
        "lineagetag",
        "displayfolder",
        "description",
        "datacategory",
        "iskey",
        "expression",
    ];
    let mut current_table: Option<String> = None;
    let mut table_indent: isize = -1;
    let mut i = 0usize;
    while i < lines.len() {
        let raw = &lines[i];
        let stripped = raw.trim();
        if stripped.is_empty() {
            i += 1;
            continue;
        }
        let ind = indent_of(raw) as isize;
        if ind == 0 && top_re.is_match(stripped) {
            let low = stripped.to_ascii_lowercase();
            if low.starts_with("table") {
                let (n, inline, props) = parse_header("table", stripped);
                current_table = Some(n.clone());
                table_indent = ind;
                let mut hidden = props
                    .get("ishidden")
                    .and_then(|v| v.as_str())
                    .map(truthy)
                    .unwrap_or(false);
                let mut data_category = String::new();
                // 表级属性与子对象（column/measure/...）同缩进一级，只读首个属性/子对象前的属性行。
                let mut j = i + 1;
                while j < lines.len() {
                    let t2 = lines[j].trim();
                    if t2.is_empty() {
                        j += 1;
                        continue;
                    }
                    if indent_of(&lines[j]) as isize != ind + 4 || in_re.is_match(t2) {
                        break;
                    }
                    if let Some((k, v)) = prop(t2) {
                        if k == "ishidden" {
                            hidden = truthy(&v);
                        } else if k == "datacategory" {
                            data_category = v;
                        }
                    } else if let Some(k) = bare_ident(t2) {
                        if k == "ishidden" {
                            hidden = true;
                        }
                    }
                    j += 1;
                }
                let mut tbl = json!({
                    "name": n,
                    "isHidden": hidden,
                    "dataCategory": data_category,
                    "source": "",
                });
                if let Some(expr) = inline {
                    tbl["source"] = Value::String(expr);
                }
                out["tables"].as_array_mut().unwrap().push(Value::String(n));
                out["tables_full"].as_array_mut().unwrap().push(tbl);
                i += 1;
                continue;
            } else if low.starts_with("relationship") {
                let (sub, end) = collect_subtree(&lines, i, ind as usize);
                let txt = format!(
                    "{}\n{}",
                    stripped,
                    sub.iter()
                        .map(|(_, s)| s.as_str())
                        .collect::<Vec<_>>()
                        .join("\n")
                );
                let (rel_name, _, _) = parse_header("relationship", &stripped);
                if let Some(((ft, fc), (tt, tc))) = parse_relationship_endpoints(&txt) {
                    // 交叉筛选方向 / 基数 / 是否激活：TMDL 省略时取 TOM 默认值
                    // （单向、多对一、激活）。
                    let mut cross = String::new();
                    let mut from_card = String::new();
                    let mut to_card = String::new();
                    let mut active: Option<bool> = None;
                    for line in txt.lines() {
                        if let Some((k, v)) = prop(line) {
                            match k.as_str() {
                                "crossfilteringbehavior" => cross = v,
                                "fromcardinality" => from_card = v,
                                "tocardinality" => to_card = v,
                                "isactive" => active = Some(truthy(&v)),
                                _ => {}
                            }
                        }
                    }
                    out["relationships"].as_array_mut().unwrap().push(json!({
                        "name": rel_name,
                        "fromTable": ft,
                        "fromColumn": fc,
                        "toTable": tt,
                        "toColumn": tc,
                        "crossFilteringBehavior": if cross.is_empty() { "oneDirection".to_string() } else { cross },
                        "fromCardinality": if from_card.is_empty() { "many".to_string() } else { from_card },
                        "toCardinality": if to_card.is_empty() { "one".to_string() } else { to_card },
                        "isActive": active.unwrap_or(true),
                    }));
                }
                i = end;
                continue;
            } else {
                let (sub, end) = collect_subtree(&lines, i, ind as usize);
                for (_, text) in sub {
                    if let Some((k, v)) = prop(&text) {
                        if k == "annotation" {
                            if let Some((key, val)) = v.split_once('=') {
                                out["annotations"][key.trim()] = Value::String(unquote(val));
                            }
                        }
                    }
                }
                i = end;
                continue;
            }
        }
        if let Some(ref table) = current_table {
            if ind > table_indent && in_re.is_match(stripped) {
                let low = stripped.to_ascii_lowercase();
                let object_indent = ind as usize;
                if low.starts_with("measure") {
                    let (n, inline, mut props) = parse_header("measure", stripped);
                    let (sub, end) = collect_subtree(&lines, i, object_indent);
                    collect_block_props(&sub, object_indent, &measure_props, &mut props);
                    let mut expr = combine_expression(inline, &sub, object_indent);
                    if expr.is_empty() {
                        let block = extract_value_block(&sub, "expression", object_indent + 4);
                        if !block.is_empty() {
                            expr = block;
                        }
                    }
                    let get = |k: &str| {
                        props
                            .get(k)
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string()
                    };
                    let mut description = get("description");
                    if description.is_empty() {
                        description = description_before(&lines, i);
                    }
                    out["measures"].as_array_mut().unwrap().push(json!({
                        "name": n, "table": table, "expression": expr,
                        "isHidden": truthy(&get("ishidden")),
                        "formatString": get("formatstring"),
                        "displayFolder": get("displayfolder"),
                        "lineageTag": get("lineagetag"),
                        "description": description,
                        "file": "",
                    }));
                    i = end;
                    continue;
                } else if low.starts_with("column") {
                    let (n, inline, mut props) = parse_header("column", stripped);
                    let (sub, end) = collect_subtree(&lines, i, object_indent);
                    collect_block_props(&sub, object_indent, &column_props, &mut props);
                    let mut expr = combine_expression(inline, &sub, object_indent);
                    if expr.is_empty() {
                        let block = extract_value_block(&sub, "expression", object_indent + 4);
                        if !block.is_empty() {
                            expr = block;
                        }
                    }
                    let get = |k: &str| {
                        props
                            .get(k)
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string()
                    };
                    let dt = if get("datatypetype").is_empty() {
                        get("datatype")
                    } else {
                        get("datatypetype")
                    };
                    out["columns"].as_array_mut().unwrap().push(json!({
                        "name": n, "table": table, "type": dt,
                        "isHidden": truthy(&get("ishidden")),
                        "formatString": get("formatstring"),
                        "summarizeBy": get("summarizeby"),
                        "sourceColumn": get("sourcecolumn"),
                        "description": get("description"),
                        "dataCategory": get("datacategory"),
                        "isKey": truthy(&get("iskey")),
                        "expression": expr,
                        "displayFolder": get("displayfolder"), "file": "",
                    }));
                    i = end;
                    continue;
                } else if low.starts_with("hierarchy") {
                    let (n, _, _) = parse_header("hierarchy", stripped);
                    let (sub, end) = collect_subtree(&lines, i, object_indent);
                    let lvl_re = &*RE_HIER_LEVEL;
                    let lvl_named_re = &*RE_HIER_LEVEL_NAME;
                    let col_re = &*RE_HIER_COLUMN;
                    let mut levels: Vec<Value> = Vec::new();
                    for (_, text) in &sub {
                        if let Some(c) = lvl_re.captures(text) {
                            // 旧式 `Level 1: 列名`
                            levels.push(json!({
                                "ordinal": c.get(1).unwrap().as_str().parse::<i64>().unwrap_or(0),
                                "name": "",
                                "column": unquote(c.get(2).unwrap().as_str()),
                            }));
                        } else if let Some(c) = lvl_named_re.captures(text) {
                            // 官方 TMDL：`level 名称` 声明，其下 `column: 列名`
                            levels.push(json!({
                                "ordinal": levels.len() + 1,
                                "name": unquote(c.get(1).unwrap().as_str()),
                                "column": "",
                            }));
                        } else if let Some(c) = col_re.captures(text) {
                            let col = unquote(c.get(1).unwrap().as_str());
                            if let Some(last) = levels.last_mut() {
                                if last["column"].as_str().unwrap_or("").is_empty() {
                                    last["column"] = Value::String(col);
                                }
                            } else {
                                levels.push(
                                    json!({"ordinal": levels.len() + 1, "name": "", "column": col}),
                                );
                            }
                        }
                    }
                    if !n.is_empty() {
                        out["hierarchies"]
                            .as_array_mut()
                            .unwrap()
                            .push(json!({"name": n, "table": table, "levels": levels}));
                    }
                    i = end;
                    continue;
                } else if low.starts_with("partition") {
                    let (sub, end) = collect_subtree(&lines, i, object_indent);
                    let src = extract_value_block(&sub, "source", object_indent + 1);
                    if !src.is_empty() {
                        if let Some(tbl) =
                            out["tables_full"].as_array_mut().and_then(|a| a.last_mut())
                        {
                            tbl["source"] = Value::String(src);
                        }
                    }
                    i = end;
                    continue;
                } else {
                    let (_, end) = collect_subtree(&lines, i, object_indent);
                    i = end;
                    continue;
                }
            }
        }
        i += 1;
    }
    out
}

pub fn is_valid_pbip_path(path_str: &str) -> bool {
    if path_str.is_empty() {
        return false;
    }
    let p = Path::new(path_str);
    if !p.is_dir() {
        return false;
    }
    let entries = match fs::read_dir(p) {
        Ok(e) => e,
        Err(_) => return false,
    };
    let mut has_pbip = false;
    let mut has_sm = false;
    let mut has_report = false;
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if e.path().is_file() && name.ends_with(".pbip") {
            has_pbip = true;
        }
        if e.path().is_dir() && name.ends_with(".SemanticModel") {
            has_sm = true;
        }
        if e.path().is_dir() && name.ends_with(".Report") {
            has_report = true;
        }
    }
    has_pbip || has_sm || has_report
}

pub fn find_subdir_suffix(root: &Path, suffix: &str) -> Option<PathBuf> {
    fs::read_dir(root).ok()?.flatten().find_map(|e| {
        let p = e.path();
        if p.is_dir() && e.file_name().to_string_lossy().ends_with(suffix) {
            Some(p)
        } else {
            None
        }
    })
}

fn collect_with_suffix(dir: &Path, suffix: &str, out: &mut Vec<PathBuf>) {
    if let Ok(entries) = fs::read_dir(dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                collect_with_suffix(&p, suffix, out);
            } else if p.to_string_lossy().to_ascii_lowercase().ends_with(suffix) {
                out.push(p);
            }
        }
    }
}

fn rel_string(base: &Path, p: &Path) -> String {
    p.strip_prefix(base)
        .unwrap_or(p)
        .to_string_lossy()
        .replace('\\', "/")
}

pub fn scan_pbip_project(path_str: &str) -> Value {
    if path_str.is_empty() {
        return json!({"success": false, "error": "未配置 PBIP 路径"});
    }
    let root = Path::new(path_str);
    if !root.is_dir() {
        return json!({"success": false, "error": format!("路径不存在或不是目录: {}", path_str)});
    }
    let sm_dir = match find_subdir_suffix(root, ".SemanticModel") {
        Some(d) => d,
        None => return json!({"success": false, "error": "未找到 .SemanticModel 文件夹"}),
    };
    let def_dir = sm_dir.join("definition");
    if !def_dir.is_dir() {
        return json!({"success": false, "error": "未找到 definition/ 目录（TMDL 格式）"});
    }
    let mut files = Vec::new();
    collect_with_suffix(&def_dir, ".tmdl", &mut files);
    files.sort();
    let mut tree_children = Vec::new();
    let mut tables = Vec::new();
    let mut measures = Vec::new();
    let mut columns = Vec::new();
    let mut hierarchies = Vec::new();
    let mut relationships = Vec::new();
    let mut tables_full = Vec::new();
    for f in &files {
        let parsed = parse_tmdl_file(f);
        let fstr = f.to_string_lossy().to_string();
        let mut children = Vec::new();
        if let Some(arr) = parsed["tables_full"].as_array() {
            for t in arr {
                let mut node = json!({
                    "name": t["name"].clone(), "type": "table", "path": fstr,
                    "isHidden": t["isHidden"].clone(),
                });
                if !t["source"].as_str().unwrap_or("").is_empty() {
                    node["source"] = t["source"].clone();
                }
                children.push(node);
                tables.push(t["name"].clone());
            }
        }
        if let Some(arr) = parsed["measures"].as_array() {
            for m in arr {
                let mut node = json!({
                    "name": m["name"].clone(), "type": "measure", "path": fstr,
                    "expression": m["expression"].clone(), "table": m["table"].clone(),
                    "isHidden": m["isHidden"].clone(),
                });
                if !m["formatString"].as_str().unwrap_or("").is_empty() {
                    node["formatString"] = m["formatString"].clone();
                }
                if !m["displayFolder"].as_str().unwrap_or("").is_empty() {
                    node["displayFolder"] = m["displayFolder"].clone();
                }
                children.push(node);
                measures.push(m.clone());
            }
        }
        if let Some(arr) = parsed["columns"].as_array() {
            for c in arr {
                let mut node = json!({
                    "name": c["name"].clone(), "type": "column", "path": fstr,
                    "table": c["table"].clone(), "isHidden": c["isHidden"].clone(),
                });
                if !c["type"].as_str().unwrap_or("").is_empty() {
                    node["dataType"] = c["type"].clone();
                }
                if !c["formatString"].as_str().unwrap_or("").is_empty() {
                    node["formatString"] = c["formatString"].clone();
                }
                if !c["expression"].as_str().unwrap_or("").is_empty() {
                    node["expression"] = c["expression"].clone();
                }
                children.push(node);
                columns.push(c.clone());
            }
        }
        if let Some(arr) = parsed["hierarchies"].as_array() {
            for h in arr {
                children.push(json!({
                    "name": h["name"].clone(), "type": "hierarchy", "path": fstr,
                    "table": h["table"].clone(), "levels": h["levels"].clone(),
                }));
                hierarchies.push(h.clone());
            }
        }
        if let Some(arr) = parsed["relationships"].as_array() {
            relationships.extend(arr.iter().cloned());
        }
        if let Some(arr) = parsed["tables_full"].as_array() {
            tables_full.extend(arr.iter().cloned());
        }
        tree_children.push(json!({
            "name": f.file_name().unwrap_or_default().to_string_lossy(),
            "type": "tmdl", "path": fstr, "children": children,
        }));
    }
    let summary = format!(
        "扫描完成：{} 张表，{} 个度量值，{} 个列，{} 个层级，{} 个关系，{} 个 TMDL 文件",
        tables.len(),
        measures.len(),
        columns.len(),
        hierarchies.len(),
        relationships.len(),
        files.len()
    );
    json!({
        "success": true,
        "tree": {"name": root.file_name().unwrap_or_default().to_string_lossy(), "type": "folder", "path": root.to_string_lossy(), "children": tree_children},
        "summary": summary, "tables": tables, "measures": measures, "columns": columns,
        "hierarchies": hierarchies, "relationships": relationships, "tables_full": tables_full,
    })
}

/// 面向 AI 的紧凑项目概览：只含表/列/度量值名称、关系、报表页面与文件清单，
/// 不返回度量值表达式（示例项目完整 scan 约 510KB，紧凑概览约几 KB）。
pub fn scan_pbip_summary(path_str: &str) -> Value {
    if path_str.is_empty() {
        return json!({"success": false, "error": "未配置 PBIP 路径"});
    }
    let root = Path::new(path_str);
    if !root.is_dir() {
        return json!({"success": false, "error": format!("路径不存在或不是目录: {}", path_str)});
    }
    let sm_dir = match find_subdir_suffix(root, ".SemanticModel") {
        Some(d) => d,
        None => return json!({"success": false, "error": "未找到 .SemanticModel 文件夹"}),
    };
    let def_dir = sm_dir.join("definition");
    if !def_dir.is_dir() {
        return json!({"success": false, "error": "未找到 definition/ 目录（TMDL 格式）"});
    }
    let mut files = Vec::new();
    collect_with_suffix(&def_dir, ".tmdl", &mut files);
    files.sort();
    let mut table_map: std::collections::BTreeMap<String, Value> =
        std::collections::BTreeMap::new();
    let mut relationships: Vec<Value> = Vec::new();
    let mut tmdl_files: Vec<String> = Vec::new();
    for f in &files {
        let rel = rel_string(&def_dir, f);
        tmdl_files.push(rel.clone());
        let parsed = parse_tmdl_file(f);
        if let Some(arr) = parsed["tables_full"].as_array() {
            for t in arr {
                let name = t["name"].as_str().unwrap_or("").to_string();
                if name.is_empty() {
                    continue;
                }
                table_map.entry(name.clone()).or_insert_with(
                    || json!({"name": name, "file": rel, "columns": [], "measures": []}),
                );
            }
        }
        if let Some(arr) = parsed["columns"].as_array() {
            for c in arr {
                let tname = c["table"].as_str().unwrap_or("");
                let cname = c["name"].as_str().unwrap_or("");
                if cname.is_empty() {
                    continue;
                }
                if let Some(entry) = table_map.get_mut(tname) {
                    if let Some(cols) = entry["columns"].as_array_mut() {
                        if !cols.iter().any(|x| x.as_str() == Some(cname)) {
                            cols.push(json!(cname));
                        }
                    }
                }
            }
        }
        if let Some(arr) = parsed["measures"].as_array() {
            for m in arr {
                let tname = m["table"].as_str().unwrap_or("");
                let mname = m["name"].as_str().unwrap_or("");
                if mname.is_empty() {
                    continue;
                }
                if let Some(entry) = table_map.get_mut(tname) {
                    if let Some(ms) = entry["measures"].as_array_mut() {
                        if !ms.iter().any(|x| x.as_str() == Some(mname)) {
                            ms.push(json!(mname));
                        }
                    }
                }
            }
        }
        if let Some(arr) = parsed["relationships"].as_array() {
            relationships.extend(arr.iter().cloned());
        }
    }
    let tables: Vec<Value> = table_map
        .into_values()
        .map(|mut t| {
            let cc = t["columns"].as_array().map(|a| a.len()).unwrap_or(0);
            let mc = t["measures"].as_array().map(|a| a.len()).unwrap_or(0);
            t["columnCount"] = json!(cc);
            t["measureCount"] = json!(mc);
            t
        })
        .collect();
    let columns_total: usize = tables
        .iter()
        .map(|t| t["columnCount"].as_u64().unwrap_or(0) as usize)
        .sum();
    let measures_total: usize = tables
        .iter()
        .map(|t| t["measureCount"].as_u64().unwrap_or(0) as usize)
        .sum();
    let pages_raw = list_report_pages(path_str);
    let pages: Vec<Value> = pages_raw["pages"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .map(|p| {
            json!({
                "name": p["name"],
                "displayName": p["displayName"],
                "width": p["width"],
                "height": p["height"],
                "visualCount": p["visual_count"],
                "hidden": p["is_hidden"],
                "pageType": p["page_type"],
            })
        })
        .collect();
    let name = root
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();
    let summary = format!(
        "PBIP 项目「{}」：{} 张表，{} 个度量值，{} 个列，{} 个关系，{} 个报表页面，{} 个 TMDL 文件",
        name,
        tables.len(),
        measures_total,
        columns_total,
        relationships.len(),
        pages.len(),
        tmdl_files.len()
    );
    json!({
        "success": true,
        "root": root.to_string_lossy(),
        "name": name,
        "summary": summary,
        "tables": tables,
        "relationships": relationships,
        "pages": pages,
        "tmdlFiles": tmdl_files,
        "hint": "度量值表达式请用 pbip_read_measure；TMDL 原文用 pbip_read_tmdl；页面视觉对象用 pbip_get_page_layout。",
    })
}

pub fn list_tmdl_files(path_str: &str) -> Value {
    let root = Path::new(path_str);
    let sm = match find_subdir_suffix(root, ".SemanticModel") {
        Some(d) => d,
        None => {
            return json!({"success": false, "error": "未找到 .SemanticModel 文件夹", "files": []})
        }
    };
    let def = sm.join("definition");
    let mut files = Vec::new();
    collect_with_suffix(&def, ".tmdl", &mut files);
    files.sort();
    let list: Vec<Value> = files.iter().map(|p| json!({"path": rel_string(&def, p), "name": p.file_name().unwrap_or_default().to_string_lossy()})).collect();
    json!({"success": true, "files": list})
}

pub fn read_tmdl_file(path_str: &str, relative: &str) -> Value {
    let root = Path::new(path_str);
    let sm = match find_subdir_suffix(root, ".SemanticModel") {
        Some(d) => d,
        None => return json!({"success": false, "error": "未找到 .SemanticModel 文件夹"}),
    };
    let p = sm.join("definition").join(relative);
    match read_text(&p) {
        Some(content) => json!({"success": true, "path": relative, "content": content}),
        None => json!({"success": false, "error": "无法读取 TMDL 文件"}),
    }
}

/// 校验 TMDL 相对路径：只允许 definition/ 下的 .tmdl 文件，禁止路径穿越。
fn validate_tmdl_relative(relative: &str) -> Result<(), String> {
    let r = relative.trim().replace('\\', "/");
    if r.is_empty() {
        return Err("relative 不能为空".to_string());
    }
    if r.starts_with('/') || r.contains(':') || r.split('/').any(|seg| seg == "..") {
        return Err(format!("非法 TMDL 相对路径：{relative}"));
    }
    if !r.to_ascii_lowercase().ends_with(".tmdl") {
        return Err(format!("只能写入 .tmdl 文件：{relative}"));
    }
    Ok(())
}

/// 按官方 TMDL 语法检查会直接导致 Power BI 无法打开的高频错误，返回第一条问题。
/// 规则来源：TMDL 用制表符缩进表示层级关系；顶层对象声明顶格，属性缩进一级，
/// 多行表达式再深一级；描述用对象声明上方的 `///` 行，`//` 不是 TMDL 注释。
pub fn validate_tmdl(relative: &str, content: &str) -> Option<String> {
    let rel = relative.trim().replace('\\', "/").to_ascii_lowercase();
    let is_database = rel == "database.tmdl" || rel.ends_with("/database.tmdl");
    let mut first_seen = false;
    for (idx, line) in content.lines().enumerate() {
        let line_no = idx + 1;
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let indent_end = line.len() - line.trim_start_matches([' ', '\t']).len();
        let indent = &line[..indent_end];
        let tabs = indent.chars().filter(|c| *c == '\t').count();
        let preview: String = trimmed.chars().take(60).collect();
        if indent.starts_with(' ') {
            return Some(format!(
                "第 {line_no} 行用空格缩进：TMDL 必须用制表符 Tab 缩进（多行表达式可在 Tab 之后再用空格对齐）：{preview}"
            ));
        }
        if !first_seen {
            first_seen = true;
            if tabs > 0 {
                return Some(format!(
                    "第 {line_no} 行是文件首个非空行，TMDL 顶层对象声明不能缩进：{preview}"
                ));
            }
        } else if is_database && tabs == 0 {
            return Some(format!(
                "database.tmdl 第 {line_no} 行未缩进：除首行 `database` 外，所有属性必须缩进一个 Tab：{preview}"
            ));
        }
        if trimmed.starts_with("//") && !trimmed.starts_with("///") && tabs <= 1 {
            return Some(format!(
                "第 {line_no} 行是 `//` 注释：TMDL 没有结构层 `//` 注释（Power BI 会报 Invalid indentation）。对象说明请改用与对象同缩进的 `///` 行，或删除该行：{preview}"
            ));
        }
    }
    if !first_seen {
        return Some("TMDL 内容为空".to_string());
    }
    None
}

/// 删除 definition/ 下的单个 TMDL 文件（字段参数表最后一个参数被删除时使用）。
pub fn delete_tmdl_file(path_str: &str, relative: &str) -> Value {
    let root = Path::new(path_str);
    let sm = match find_subdir_suffix(root, ".SemanticModel") {
        Some(d) => d,
        None => return json!({"success": false, "error": "未找到 .SemanticModel 文件夹"}),
    };
    if let Err(e) = validate_tmdl_relative(relative) {
        return json!({"success": false, "error": e});
    }
    let p = sm.join("definition").join(relative);
    match fs::remove_file(&p) {
        Ok(()) => json!({"success": true, "path": relative}),
        Err(e) => json!({"success": false, "error": format!("删除失败: {}", e)}),
    }
}

pub fn write_tmdl_file(path_str: &str, relative: &str, content: &str) -> Value {
    let root = Path::new(path_str);
    let sm = match find_subdir_suffix(root, ".SemanticModel") {
        Some(d) => d,
        None => return json!({"success": false, "error": "未找到 .SemanticModel 文件夹"}),
    };
    if let Err(e) = validate_tmdl_relative(relative) {
        return json!({"success": false, "error": e});
    }
    if let Some(problem) = validate_tmdl(relative, content) {
        return json!({
            "success": false,
            "error": format!("TMDL 校验未通过，未写入文件：{problem}"),
            "validation": problem,
        });
    }
    let p = sm.join("definition").join(relative);
    // TMDL 是纯文本而非 JSON，需原子写入原始内容（不能经过 write_json_atomic）。
    let tmp = p.with_extension(format!(
        "tmp.{}.{}",
        std::process::id(),
        uuid::Uuid::new_v4()
    ));
    match fs::write(&tmp, content) {
        Ok(()) => match fs::rename(&tmp, &p) {
            Ok(()) => json!({"success": true, "path": relative}),
            Err(e) => {
                let _ = fs::remove_file(&tmp);
                json!({"success": false, "error": format!("写入失败: {}", e)})
            }
        },
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            json!({"success": false, "error": format!("写入失败: {}", e)})
        }
    }
}

// ---------------------------------------------------------------------------
// 离线度量值管理（TMDL 静态编辑，不依赖 TOM 实时连接）
// ---------------------------------------------------------------------------

use std::collections::HashSet;

fn quote_dax_name(name: &str) -> String {
    let needs_hash =
        name.trim() != name || name.chars().any(|c| matches!(c, '\'' | '\n' | '\r' | '\t'));
    if needs_hash {
        format!("#\"{}\"", name.replace('"', "\\\""))
    } else {
        format!("'{}'", name.replace('\'', "''"))
    }
}

fn tmdl_value(v: &str) -> String {
    if matches!(v.trim(), "true" | "false") {
        v.trim().to_ascii_lowercase()
    } else {
        format!("\"{}\"", v.replace('\\', "\\\\").replace('"', "\\\""))
    }
}

/// 返回已有度量值声明的 Tab 缩进层数（TMDL 对象层级用制表符表示）。
fn tmdl_measure_indent(lines: &[String]) -> usize {
    for line in lines {
        let t = line.trim();
        if t.to_ascii_lowercase().starts_with("measure ") {
            let tabs = line.chars().take_while(|c| *c == '\t').count();
            if tabs > 0 {
                return tabs;
            }
            // 兼容用空格缩进的旧文件
            return (indent_of(line) / 4).max(1);
        }
    }
    1
}

/// 读取对象声明上方连续的 `///` 描述行（官方 TMDL 描述语法）。
fn description_before(lines: &[String], start: usize) -> String {
    let mut collected: Vec<String> = Vec::new();
    let mut i = start;
    while i > 0 {
        let prev = lines[i - 1].trim();
        if let Some(rest) = prev.strip_prefix("///") {
            collected.push(rest.strip_prefix(' ').unwrap_or(rest).to_string());
            i -= 1;
        } else {
            break;
        }
    }
    collected.reverse();
    collected.join("\n").trim().to_string()
}

/// 度量值块（含上方 `///` 描述行）的起始行，替换/删除时一并处理描述行。
fn measure_block_start(lines: &[String], start: usize) -> usize {
    let mut s = start;
    while s > 0 && lines[s - 1].trim().starts_with("///") {
        s -= 1;
    }
    s
}

fn find_table_file(root: &Path, table: &str) -> Option<PathBuf> {
    let sm = find_subdir_suffix(root, ".SemanticModel")?;
    let def = sm.join("definition");
    let mut files = Vec::new();
    collect_with_suffix(&def, ".tmdl", &mut files);
    for p in files {
        if let Some(text) = read_text(&p) {
            for line in text.lines() {
                if indent_of(line) != 0 {
                    continue;
                }
                let t = line.trim();
                if t.to_ascii_lowercase().starts_with("table ") {
                    let (n, _, _) = parse_header("table", t);
                    if n.eq_ignore_ascii_case(table) {
                        return Some(p);
                    }
                    break;
                }
            }
        }
    }
    None
}

fn find_measure_range(lines: &[String], name: &str) -> Option<(usize, usize)> {
    for i in 0..lines.len() {
        let t = lines[i].trim();
        if t.is_empty() || !t.to_ascii_lowercase().starts_with("measure ") {
            continue;
        }
        let (n, _, _) = parse_header("measure", t);
        if !n.eq_ignore_ascii_case(name) {
            continue;
        }
        let ind = indent_of(&lines[i]);
        let mut end = i + 1;
        while end < lines.len() {
            let s = &lines[end];
            if s.trim().is_empty() {
                end += 1;
                continue;
            }
            if indent_of(s) <= ind {
                break;
            }
            end += 1;
        }
        return Some((i, end));
    }
    None
}

fn measure_parts(
    lines: &[String],
    start: usize,
    end: usize,
) -> (String, String, Map<String, Value>) {
    let (name, inline, mut props) = parse_header("measure", lines[start].trim());
    let object_indent = indent_of(&lines[start]);
    let sub: Vec<(usize, String)> = (start + 1..end)
        .filter(|i| !lines[*i].trim().is_empty())
        .map(|i| (indent_of(&lines[i]), lines[i].trim().to_string()))
        .collect();
    let keys = [
        "formatstring",
        "displayfolder",
        "ishidden",
        "description",
        "lineagetag",
        "detailrows",
    ];
    collect_block_props(&sub, object_indent, &keys, &mut props);
    // 官方 TMDL 把描述写成对象声明上方的 `///` 行，优先于旧式 description 属性。
    let desc = description_before(lines, start);
    if !desc.is_empty() {
        props.insert("description".into(), Value::String(desc));
    }
    let mut expr = combine_expression(inline, &sub, object_indent);
    if expr.is_empty() {
        let block = extract_value_block(&sub, "expression", object_indent + 4);
        if !block.is_empty() {
            expr = block;
        }
    }
    (name, expr, props)
}

fn build_measure_block(
    name: &str,
    expr: &str,
    props: &Map<String, Value>,
    indent_tabs: usize,
) -> Vec<String> {
    let pad = "\t".repeat(indent_tabs);
    let prop_pad = format!("{pad}\t");
    let mut out = Vec::new();
    // 描述写成对象声明上方的 `///` 行（官方 TMDL 语法，description 不是属性）。
    if let Some(desc) = props.get("description").and_then(|v| v.as_str()) {
        for line in desc.lines() {
            let line = line.trim();
            if line.is_empty() {
                out.push(format!("{pad}///"));
            } else {
                out.push(format!("{pad}/// {line}"));
            }
        }
    }
    if expr.contains('\n') {
        // 多行表达式比属性再深一级（对象 -> 属性 -> 表达式），统一用 Tab 缩进。
        out.push(format!("{pad}measure {} =", quote_dax_name(name)));
        for line in expr.lines() {
            let line = line.trim();
            if line.is_empty() {
                out.push(String::new());
            } else {
                out.push(format!("{pad}\t\t{line}"));
            }
        }
    } else {
        out.push(format!(
            "{pad}measure {} = {}",
            quote_dax_name(name),
            expr.trim()
        ));
    }
    // 属性键统一使用小写（与 measure_parts / get_measure 一致），输出时映射回 TMDL 属性名。
    for (key, tmdl_key) in [
        ("formatstring", "formatString"),
        ("displayfolder", "displayFolder"),
        ("ishidden", "isHidden"),
        ("lineagetag", "lineageTag"),
        ("detailrows", "detailRows"),
    ] {
        if let Some(v) = props.get(key).and_then(|v| v.as_str()) {
            if !v.is_empty() {
                if key == "ishidden" && v.eq_ignore_ascii_case("true") {
                    out.push(format!("{prop_pad}{tmdl_key}"));
                } else {
                    out.push(format!("{prop_pad}{tmdl_key}: {}", tmdl_value(v)));
                }
            }
        }
    }
    out
}

fn apply_measure_overrides(
    props: &mut Map<String, Value>,
    desc: Option<&str>,
    display_folder: Option<&str>,
    format_string: Option<&str>,
    is_hidden: Option<bool>,
) {
    for (key, val) in [
        ("description", desc),
        ("displayfolder", display_folder),
        ("formatstring", format_string),
    ] {
        match val {
            Some(v) if !v.is_empty() => {
                props.insert(key.into(), Value::String(v.to_string()));
            }
            Some(_) => {
                props.remove(key);
            }
            None => {}
        }
    }
    if let Some(v) = is_hidden {
        props.insert("ishidden".into(), Value::String(v.to_string()));
    }
}

fn split_lines(content: &str) -> Vec<String> {
    content
        .split('\n')
        .map(|s| s.trim_end_matches('\r').to_string())
        .collect()
}

fn join_lines(lines: &[String]) -> String {
    let mut s = lines.join("\n");
    if !s.ends_with('\n') {
        s.push('\n');
    }
    s
}

fn tmdl_file_for(root: &Path, table: &str) -> Result<(PathBuf, String, Vec<String>), Value> {
    let p = find_table_file(root, table)
        .ok_or_else(|| json!({"success": false, "error": format!("未找到表 {}", table)}))?;
    let sm = find_subdir_suffix(root, ".SemanticModel").unwrap();
    let rel = rel_string(&sm.join("definition"), &p);
    let text =
        read_text(&p).ok_or_else(|| json!({"success": false, "error": "无法读取 TMDL 文件"}))?;
    let lines = split_lines(&text);
    Ok((p, rel, lines))
}

fn save_tmdl_lines(root: &Path, rel: &str, lines: &[String]) -> Result<(), Value> {
    let r = write_tmdl_file(root.to_str().unwrap_or(""), rel, &join_lines(lines));
    if r.get("success").and_then(|v| v.as_bool()) == Some(true) {
        Ok(())
    } else {
        Err(r)
    }
}

pub fn add_measure(
    path_str: &str,
    table: &str,
    name: &str,
    expr: &str,
    desc: Option<&str>,
    display_folder: Option<&str>,
    format_string: Option<&str>,
    is_hidden: Option<bool>,
    force_update: bool,
) -> Value {
    let root = Path::new(path_str);
    let (_, rel, mut lines) = match tmdl_file_for(root, table) {
        Ok(v) => v,
        Err(e) => return e,
    };
    let existing = find_measure_range(&lines, name);
    if existing.is_some() && !force_update {
        return json!({"success": false, "msg": format!("度量值 {} 已存在", name)});
    }
    let indent = tmdl_measure_indent(&lines);
    let mut props = Map::new();
    let final_expr;
    if let Some((s, e)) = existing {
        let (_, old_expr, old_props) = measure_parts(&lines, s, e);
        props = old_props;
        final_expr = if expr.trim().is_empty() {
            old_expr
        } else {
            expr.to_string()
        };
        let block = build_measure_block(name, &final_expr, &props, indent);
        let bs = measure_block_start(&lines, s);
        lines.splice(bs..e, block);
    } else {
        final_expr = expr.to_string();
    }
    apply_measure_overrides(&mut props, desc, display_folder, format_string, is_hidden);
    if existing.is_none() {
        while lines.last().map(|s| s.trim().is_empty()).unwrap_or(false) {
            lines.pop();
        }
        lines.extend(build_measure_block(name, &final_expr, &props, indent));
    } else {
        let (s, e) = find_measure_range(&lines, name).unwrap();
        let block = build_measure_block(name, &final_expr, &props, indent);
        let bs = measure_block_start(&lines, s);
        lines.splice(bs..e, block);
    }
    if let Err(e) = save_tmdl_lines(root, &rel, &lines) {
        return e;
    }
    json!({"success": true, "msg": format!("已保存度量值 {}", name), "table": table, "file": rel})
}

pub fn delete_measure(path_str: &str, table: &str, name: &str) -> Value {
    let root = Path::new(path_str);
    let (_, rel, mut lines) = match tmdl_file_for(root, table) {
        Ok(v) => v,
        Err(e) => return e,
    };
    match find_measure_range(&lines, name) {
        Some((s, e)) => {
            let bs = measure_block_start(&lines, s);
            lines.drain(bs..e);
            if let Err(e) = save_tmdl_lines(root, &rel, &lines) {
                return e;
            }
            json!({"success": true, "msg": format!("已删除度量值 {}", name)})
        }
        None => json!({"success": false, "msg": format!("未找到度量值 {}", name)}),
    }
}

pub fn batch_delete_measures(path_str: &str, measures: &[Value]) -> Value {
    let root = Path::new(path_str);
    let mut deleted = 0usize;
    let mut failed = 0usize;
    let mut by_table: std::collections::BTreeMap<String, Vec<String>> =
        std::collections::BTreeMap::new();
    for m in measures {
        let table = m.get("table").and_then(|v| v.as_str()).unwrap_or("");
        let name = m.get("name").and_then(|v| v.as_str()).unwrap_or("");
        if table.is_empty() || name.is_empty() {
            failed += 1;
            continue;
        }
        by_table
            .entry(table.to_string())
            .or_default()
            .push(name.to_string());
    }
    for (table, names) in by_table {
        let (_, rel, mut lines) = match tmdl_file_for(root, &table) {
            Ok(v) => v,
            Err(_) => {
                failed += names.len();
                continue;
            }
        };
        for name in names {
            if let Some((s, e)) = find_measure_range(&lines, &name) {
                let bs = measure_block_start(&lines, s);
                lines.drain(bs..e);
                deleted += 1;
            } else {
                failed += 1;
            }
        }
        if let Err(e) = save_tmdl_lines(root, &rel, &lines) {
            return e;
        }
    }
    json!({"success": failed == 0, "deleted": deleted, "failed": failed,
           "msg": format!("已删除 {} 个度量值，失败 {} 个", deleted, failed)})
}

pub fn set_measures_folder(
    path_str: &str,
    measures: &[Value],
    target_table: &str,
    target_folder: &str,
) -> Value {
    let root = Path::new(path_str);
    let mut changed = 0usize;
    let mut by_table: std::collections::BTreeMap<String, Vec<String>> =
        std::collections::BTreeMap::new();
    for m in measures {
        let table = m.get("table").and_then(|v| v.as_str()).unwrap_or("");
        let name = m.get("name").and_then(|v| v.as_str()).unwrap_or("");
        if table.is_empty() || name.is_empty() || !table.eq_ignore_ascii_case(target_table) {
            continue;
        }
        by_table
            .entry(table.to_string())
            .or_default()
            .push(name.to_string());
    }
    for (table, names) in by_table {
        let (_, rel, mut lines) = match tmdl_file_for(root, &table) {
            Ok(v) => v,
            Err(e) => return e,
        };
        let indent = tmdl_measure_indent(&lines);
        for name in names {
            if let Some((s, e)) = find_measure_range(&lines, &name) {
                let (_, expr, mut props) = measure_parts(&lines, s, e);
                props.insert(
                    "displayfolder".into(),
                    Value::String(target_folder.to_string()),
                );
                let block = build_measure_block(&name, &expr, &props, indent);
                let bs = measure_block_start(&lines, s);
                lines.splice(bs..e, block);
                changed += 1;
            }
        }
        if let Err(e) = save_tmdl_lines(root, &rel, &lines) {
            return e;
        }
    }
    json!({"success": true, "changed": changed, "msg": format!("已移动 {} 个度量值", changed)})
}

pub fn update_measure(
    path_str: &str,
    table: &str,
    item_type: &str,
    old_name: &str,
    new_name: &str,
    expr: &str,
    desc: Option<&str>,
    format_string: Option<&str>,
    display_folder: Option<&str>,
) -> Value {
    if !item_type.eq_ignore_ascii_case("measure") {
        return json!({"success": false, "msg": "离线模式仅支持编辑度量值"});
    }
    let root = Path::new(path_str);
    let (_, rel, mut lines) = match tmdl_file_for(root, table) {
        Ok(v) => v,
        Err(e) => return e,
    };
    let (s, e) = match find_measure_range(&lines, old_name) {
        Some(v) => v,
        None => return json!({"success": false, "msg": format!("未找到度量值 {}", old_name)}),
    };
    let (_, old_expr, mut props) = measure_parts(&lines, s, e);
    let final_name = if new_name.trim().is_empty() {
        old_name.to_string()
    } else {
        new_name.to_string()
    };
    let final_expr = if expr.trim().is_empty() {
        old_expr
    } else {
        expr.to_string()
    };
    apply_measure_overrides(&mut props, desc, display_folder, format_string, None);
    let indent = tmdl_measure_indent(&lines);
    let block = build_measure_block(&final_name, &final_expr, &props, indent);
    let bs = measure_block_start(&lines, s);
    lines.splice(bs..e, block);
    if let Err(e) = save_tmdl_lines(root, &rel, &lines) {
        return e;
    }
    json!({"success": true, "msg": format!("已更新度量值 {}", final_name)})
}

/// 读取单个度量值的完整定义（表达式 + 属性），供 AI 精确查看而不必读整份 TMDL。
pub fn get_measure(path_str: &str, table: &str, name: &str) -> Value {
    let root = Path::new(path_str);
    let (_, rel, lines) = match tmdl_file_for(root, table) {
        Ok(v) => v,
        Err(e) => return e,
    };
    let (s, e) = match find_measure_range(&lines, name) {
        Some(v) => v,
        None => {
            return json!({"success": false, "error": format!("未找到度量值 {}（表 {}）", name, table)})
        }
    };
    let (n, expr, props) = measure_parts(&lines, s, e);
    let get = |k: &str| {
        props
            .get(k)
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_default()
    };
    json!({
        "success": true,
        "table": table,
        "name": n,
        "expression": expr,
        "expressionChars": expr.chars().count(),
        "formatString": get("formatstring"),
        "displayFolder": get("displayfolder"),
        "description": get("description"),
        "isHidden": truthy(&get("ishidden")),
        "file": rel,
    })
}

fn all_measures(root: &Path) -> Vec<(String, String, String)> {
    let mut out = Vec::new();
    let sm = match find_subdir_suffix(root, ".SemanticModel") {
        Some(d) => d,
        None => return out,
    };
    let def = sm.join("definition");
    let mut files = Vec::new();
    collect_with_suffix(&def, ".tmdl", &mut files);
    for p in files {
        let text = match read_text(&p) {
            Some(t) => t,
            None => continue,
        };
        let lines = split_lines(&text);
        let mut table = String::new();
        for (i, line) in lines.iter().enumerate() {
            let t = line.trim();
            if indent_of(line) == 0 && t.to_ascii_lowercase().starts_with("table ") {
                table = parse_header("table", t).0;
            }
            if t.to_ascii_lowercase().starts_with("measure ") {
                let name = parse_header("measure", t).0;
                let mut end = i + 1;
                while end < lines.len() {
                    let s = &lines[end];
                    if s.trim().is_empty() {
                        end += 1;
                        continue;
                    }
                    if indent_of(s) <= indent_of(line) {
                        break;
                    }
                    end += 1;
                }
                let (_, e, _) = measure_parts(&lines, i, end);
                out.push((table.clone(), name, e));
            }
        }
    }
    out
}

/// 去掉 DAX 字符串字面量（"..."，"" 为转义）与注释（--、//、/* */），
/// 避免把字面量里的 [..] 片段误判成列引用。
fn strip_dax_literals(expr: &str) -> String {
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

/// 当前表 TMDL 中声明的列名（小写），用于解析无限定符的 [列] 引用。
fn table_column_names(lines: &[String]) -> HashSet<String> {
    let mut set = HashSet::new();
    for line in lines {
        let t = line.trim_start();
        if let Some(rest) = t.strip_prefix("column ") {
            let name_part = rest.split('=').next().unwrap_or(rest).trim();
            let name = name_part.trim_matches('\'').trim();
            if !name.is_empty() {
                set.insert(name.to_ascii_lowercase());
            }
        }
    }
    set
}

pub fn get_measure_lineage(
    path_str: &str,
    table: &str,
    measure: &str,
    include_columns: bool,
) -> Value {
    let root = Path::new(path_str);
    let (_, _, lines) = match tmdl_file_for(root, table) {
        Ok(v) => v,
        Err(e) => return e,
    };
    let (s, e) = match find_measure_range(&lines, measure) {
        Some(v) => v,
        None => return json!({"success": false, "msg": format!("未找到度量值 {}", measure)}),
    };
    let (_, expr, _) = measure_parts(&lines, s, e);
    let cleaned = strip_dax_literals(&expr);
    let own_cols = table_column_names(&lines);
    let all = all_measures(root);
    let known: HashSet<String> = all.iter().map(|(_, n, _)| n.to_ascii_lowercase()).collect();
    let re = Regex::new(r"(?:'([^']+)'|([A-Za-z_][\w \u{4e00}-\u{9fff}]*))?\[([^\]]+)\]").unwrap();
    let mut depends_measures = Vec::new();
    let mut depends_columns = Vec::new();
    let mut unresolved = Vec::new();
    let mut seen_m = HashSet::new();
    let mut seen_c = HashSet::new();
    let mut seen_u = HashSet::new();
    for cap in re.captures_iter(&cleaned) {
        let ref_table = cap
            .get(1)
            .or_else(|| cap.get(2))
            .map(|m| m.as_str().trim())
            .unwrap_or("");
        let token = cap.get(3).unwrap().as_str().trim();
        if token.is_empty() {
            continue;
        }
        let lower = token.to_ascii_lowercase();
        if known.contains(&lower) {
            if seen_m.insert(lower) {
                depends_measures.push(token.to_string());
            }
        } else if ref_table.is_empty() && own_cols.contains(&lower) {
            // 无限定符且是当前表的列
            if include_columns && seen_c.insert(format!("{}.{}", table, token).to_lowercase()) {
                depends_columns.push(json!({"table": table, "column": token}));
            }
        } else if !ref_table.is_empty() {
            if include_columns && seen_c.insert(format!("{}.{}", ref_table, token).to_lowercase()) {
                depends_columns.push(json!({"table": ref_table, "column": token}));
            }
        } else if seen_u.insert(lower) {
            // 既不是已知度量值，也不是当前表的列：离线模型中可能已缺失/被改名
            unresolved.push(token.to_string());
        }
    }
    let mut used_by = Vec::new();
    let target = measure.to_ascii_lowercase();
    for (t, n, e) in &all {
        if n.eq_ignore_ascii_case(measure) {
            continue;
        }
        let other = strip_dax_literals(e);
        if re.captures_iter(&other).any(|c| {
            c.get(3)
                .unwrap()
                .as_str()
                .trim()
                .eq_ignore_ascii_case(&target)
        }) {
            used_by.push(json!({"table": t, "measure": n}));
        }
    }
    json!({"success": true, "table": table, "measure": measure,
           "dependsOnMeasures": depends_measures, "dependsOnColumns": depends_columns,
           "unresolvedRefs": unresolved,
           "usedBy": used_by,
           "note": "基于 TMDL 静态引用扫描，非 TOM 实时血缘；unresolvedRefs 为未匹配到度量值或当前表列的引用（如 ADDCOLUMNS 扩展列 @y 或已缺失对象）"})
}

fn report_definition(root: &Path) -> Option<PathBuf> {
    let report = find_subdir_suffix(root, ".Report")?;
    let def = report.join("definition");
    if def.is_dir() {
        Some(def)
    } else {
        None
    }
}

pub fn list_report_pages(path_str: &str) -> Value {
    let root = Path::new(path_str);
    let def = match report_definition(root) {
        Some(d) => d,
        None => {
            return json!({"success": false, "error": "未找到 .Report 文件夹或 definition/ 目录", "pages": []})
        }
    };
    let pages_dir = def.join("pages");
    let mut pages = Vec::new();
    let mut order = Vec::new();
    if let Some(s) = read_text(&pages_dir.join("pages.json")) {
        if let Ok(v) = serde_json::from_str::<Value>(&s) {
            order = v
                .get("pageOrder")
                .and_then(|x| x.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default();
        }
    }
    if let Ok(entries) = fs::read_dir(&pages_dir) {
        for e in entries.flatten() {
            let p = e.path();
            if !p.is_dir() {
                continue;
            }
            let page_json = p.join("page.json");
            let data: Value = read_text(&page_json)
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or(json!({}));
            let display_name = data
                .get("displayName")
                .and_then(|v| v.as_str())
                .unwrap_or_else(|| p.file_name().unwrap_or_default().to_str().unwrap_or(""))
                .to_string();
            let visibility = data
                .get("visibility")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let mut visual_count = 0usize;
            if let Ok(vs) = fs::read_dir(p.join("visuals")) {
                for v in vs.flatten() {
                    let vp = v.path();
                    if (vp.is_dir() && vp.join("visual.json").is_file())
                        || (vp.is_file() && vp.extension().map(|x| x == "json").unwrap_or(false))
                    {
                        visual_count += 1;
                    }
                }
            }
            pages.push(json!({
                "name": data.get("name").and_then(|v| v.as_str()).unwrap_or_else(|| p.file_name().unwrap_or_default().to_str().unwrap_or("")),
                "displayName": display_name,
                "path": if page_json.exists() { rel_string(&def, &page_json) } else { String::new() },
                "ordinal": data.get("ordinal").and_then(|v| v.as_i64()).unwrap_or(0),
                "width": data.get("width").and_then(|v| v.as_i64()).unwrap_or(1280),
                "height": data.get("height").and_then(|v| v.as_i64()).unwrap_or(720),
                "displayOption": data.get("displayOption").and_then(|v| v.as_str()).unwrap_or("FitToPage"),
                "visibility": visibility,
                "is_hidden": visibility == "HiddenInViewMode",
                "page_type": data.get("type").and_then(|v| v.as_str()).unwrap_or("Default"),
                "visual_count": visual_count,
            }));
        }
    }
    if !order.is_empty() {
        pages.sort_by_key(|p| {
            order
                .iter()
                .position(|n| n == p["name"].as_str().unwrap_or(""))
                .unwrap_or(9999)
        });
    } else {
        pages.sort_by(|a, b| {
            a["ordinal"]
                .as_i64()
                .unwrap_or(0)
                .cmp(&b["ordinal"].as_i64().unwrap_or(0))
                .then_with(|| {
                    a["name"]
                        .as_str()
                        .unwrap_or("")
                        .cmp(b["name"].as_str().unwrap_or(""))
                })
        });
    }
    json!({"success": true, "pages": pages})
}

pub fn list_page_visuals(path_str: &str, page_name: &str) -> Value {
    let root = Path::new(path_str);
    let def = match report_definition(root) {
        Some(d) => d,
        None => {
            return json!({"success": false, "error": "未找到 .Report 文件夹或 definition/ 目录", "visuals": []})
        }
    };
    let visuals_dir = def.join("pages").join(page_name).join("visuals");
    let mut visuals = Vec::new();
    if let Ok(entries) = fs::read_dir(&visuals_dir) {
        for e in entries.flatten() {
            let p = e.path();
            let (vj_path, vid) =
                if p.is_file() && p.extension().map(|x| x == "json").unwrap_or(false) {
                    (
                        Some(p.clone()),
                        p.file_stem()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .to_string(),
                    )
                } else if p.is_dir() && p.join("visual.json").is_file() {
                    (
                        Some(p.join("visual.json")),
                        p.file_name()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .to_string(),
                    )
                } else {
                    (None, String::new())
                };
            let vj_path = match vj_path {
                Some(v) => v,
                None => continue,
            };
            let vj: Value = read_text(&vj_path)
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or(json!({}));
            let is_group = vj.get("visualGroup").is_some() && vj.get("visual").is_none();
            let visual = vj.get("visual");
            let v_type = if is_group {
                "group".to_string()
            } else {
                visual
                    .and_then(|v| v.get("visualType"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string()
            };
            let title = visual
                .and_then(|v| v.get("title"))
                .and_then(|t| t.get("text"))
                .and_then(|t| t.as_str())
                .unwrap_or("")
                .to_string();
            let empty_pos = json!({});
            let pos = vj.get("position").unwrap_or(&empty_pos);
            let mut node = json!({
                "name": vid, "type": v_type, "path": rel_string(&def, &vj_path),
                "x": pos.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0),
                "y": pos.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0),
                "width": pos.get("width").and_then(|v| v.as_f64()).unwrap_or(0.0),
                "height": pos.get("height").and_then(|v| v.as_f64()).unwrap_or(0.0),
            });
            if !title.is_empty() {
                node["title"] = Value::String(title);
            }
            if is_group {
                node["isGroup"] = Value::Bool(true);
            }
            visuals.push(node);
        }
    }
    visuals.sort_by(|a, b| {
        a["name"]
            .as_str()
            .unwrap_or("")
            .cmp(b["name"].as_str().unwrap_or(""))
    });
    json!({"success": true, "visuals": visuals})
}

/// 把页面 id 或显示名（如「第 1 页」）解析为页面 id。
pub fn resolve_page_name(path_str: &str, page: &str) -> Option<String> {
    let key = page.trim();
    if key.is_empty() {
        return None;
    }
    let pages = list_report_pages(path_str);
    let arr = pages["pages"].as_array()?;
    for p in arr {
        if p["name"].as_str() == Some(key) {
            return Some(key.to_string());
        }
    }
    for p in arr {
        if p["displayName"]
            .as_str()
            .map(|d| d.eq_ignore_ascii_case(key))
            .unwrap_or(false)
        {
            return p["name"].as_str().map(|s| s.to_string());
        }
    }
    None
}

fn visual_field_ref(field: &Value) -> Option<Value> {
    if let Some(col) = field.get("Column") {
        let table = col
            .pointer("/Expression/SourceRef/Entity")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let prop = col.get("Property").and_then(|v| v.as_str()).unwrap_or("");
        if !prop.is_empty() {
            return Some(json!({
                "kind": "column", "table": table, "name": prop,
                "ref": format!("{}[{}]", table, prop),
            }));
        }
    }
    if let Some(m) = field.get("Measure") {
        let table = m
            .pointer("/Expression/SourceRef/Entity")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let prop = m.get("Property").and_then(|v| v.as_str()).unwrap_or("");
        if !prop.is_empty() {
            return Some(json!({
                "kind": "measure", "table": table, "name": prop,
                "ref": format!("{}[{}]", table, prop),
            }));
        }
    }
    if let Some(agg) = field.get("Aggregation") {
        if let Some(inner) = agg.get("Expression") {
            if let Some(mut r) = visual_field_ref(inner) {
                r["kind"] = json!("aggregation");
                return Some(r);
            }
        }
    }
    if let Some(h) = field.get("HierarchyLevel") {
        let table = h
            .pointer("/Expression/Hierarchy/Expression/SourceRef/Entity")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let hname = h
            .pointer("/Expression/Hierarchy/Property")
            .or_else(|| h.pointer("/Expression/Hierarchy/Hierarchy"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let level = h.get("Level").and_then(|v| v.as_str()).unwrap_or("");
        if !hname.is_empty() {
            return Some(json!({
                "kind": "hierarchyLevel", "table": table, "name": hname, "level": level,
                "ref": format!("{}[{}].[{}]", table, hname, level),
            }));
        }
    }
    None
}

/// 读取某个视觉对象在 visual.json 里绑定的字段（按数据角色分组）。
pub fn get_visual_bindings(path_str: &str, page: &str, visual: &str) -> Value {
    let root = Path::new(path_str);
    let def = match report_definition(root) {
        Some(d) => d,
        None => {
            return json!({"success": false, "error": "未找到 .Report 文件夹或 definition/ 目录"})
        }
    };
    let page_name = resolve_page_name(path_str, page).unwrap_or_else(|| page.trim().to_string());
    let vdir = def.join("pages").join(&page_name).join("visuals");
    let candidates = [
        vdir.join(visual).join("visual.json"),
        vdir.join(format!("{visual}.json")),
        vdir.join(visual),
    ];
    let vp = match candidates.iter().find(|p| p.is_file()).cloned() {
        Some(p) => p,
        None => {
            return json!({"success": false, "error": format!("未找到视觉对象 {}（页面 {}）", visual, page_name)})
        }
    };
    let vj: Value = match read_text(&vp).and_then(|s| serde_json::from_str(&s).ok()) {
        Some(v) => v,
        None => return json!({"success": false, "error": "无法解析 visual.json"}),
    };
    let visual_type = vj
        .pointer("/visual/visualType")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let title = vj
        .pointer("/visual/title/text")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let mut bindings = Vec::new();
    if let Some(qs) = vj
        .pointer("/visual/query/queryState")
        .and_then(|v| v.as_object())
    {
        let mut roles: Vec<&String> = qs.keys().collect();
        roles.sort();
        for role in roles {
            let projs = qs[role]
                .get("projections")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let mut fields = Vec::new();
            for p in projs {
                if let Some(mut f) = p.get("field").and_then(visual_field_ref) {
                    if let Some(qr) = p.get("queryRef").and_then(|v| v.as_str()) {
                        f["queryRef"] = json!(qr);
                    }
                    fields.push(f);
                }
            }
            if !fields.is_empty() {
                bindings.push(json!({"role": role, "fields": fields}));
            }
        }
    }
    json!({
        "success": true,
        "page": page_name,
        "visual": visual,
        "visualType": visual_type,
        "title": title,
        "bindings": bindings,
        "path": rel_string(&def, &vp),
    })
}

pub fn report_info(path_str: &str) -> Value {
    let root = Path::new(path_str);
    let report = find_subdir_suffix(root, ".Report");
    let sm = find_subdir_suffix(root, ".SemanticModel");
    let pbip = fs::read_dir(root).ok().and_then(|mut e| {
        e.find_map(|x| {
            let p = x.ok()?.path();
            if p.is_file() && p.extension().map(|s| s == "pbip").unwrap_or(false) {
                Some(p)
            } else {
                None
            }
        })
    });
    json!({
        "success": true,
        "root": root.to_string_lossy(),
        "name": root.file_name().unwrap_or_default().to_string_lossy(),
        "pbipFile": pbip.map(|p| p.to_string_lossy().to_string()),
        "semanticModel": sm.map(|p| p.to_string_lossy().to_string()),
        "report": report.map(|p| p.to_string_lossy().to_string()),
    })
}

// ---------------------------------------------------------------------------
// 报表主题（对应 Python pbip.apply_report_theme）
// ---------------------------------------------------------------------------

const BUILTIN_THEME_SAAS_IRIS: &str = include_str!("../../assets/themes/saas_iris.json");
const BUILTIN_BASE_THEME_CY24SU10: &str = include_str!("../../assets/themes/cy24su10.json");
const REPORT_VERSION: &str = r#"{"visual":"2.1.0","report":"2.1.0","page":"2.0.0"}"#;

fn version_value() -> Value {
    serde_json::from_str(REPORT_VERSION).unwrap_or(json!({}))
}

fn register_resource(data: &mut Value, package: &str, item: &Value) {
    let packages = data
        .as_object_mut()
        .unwrap()
        .entry("resourcePackages")
        .or_insert_with(|| json!([]));
    if !packages.is_array() {
        *packages = json!([]);
    }
    let arr = packages.as_array_mut().unwrap();
    let pkg = arr
        .iter_mut()
        .find(|p| p.get("name").and_then(|v| v.as_str()) == Some(package));
    let pkg = match pkg {
        Some(p) => p,
        None => {
            arr.push(json!({"name": package, "type": package, "items": []}));
            arr.last_mut().unwrap()
        }
    };
    let items = pkg
        .as_object_mut()
        .unwrap()
        .entry("items")
        .or_insert_with(|| json!([]));
    if !items.is_array() {
        *items = json!([]);
    }
    let items = items.as_array_mut().unwrap();
    let name = item.get("name").and_then(|v| v.as_str()).unwrap_or("");
    if !items
        .iter()
        .any(|i| i.get("name").and_then(|v| v.as_str()) == Some(name))
    {
        items.push(item.clone());
    }
}

fn write_report_json(path: &Path, data: &Value) -> Result<(), String> {
    crate::core::config::write_json_atomic(path, data)
        .map_err(|e| format!("写入 report.json 失败: {e}"))
}

/// 应用 Power BI 主题到 PBIP 报表。theme_json 只允许覆盖合法颜色属性，
/// visualStyles 始终使用内置 SaaS Iris 模板以确保报表可打开。
pub fn apply_report_theme(
    path_str: &str,
    theme_json: Option<&str>,
    theme_name: Option<&str>,
    file_name: Option<&str>,
    base_theme_json: Option<&str>,
    apply_report_settings: bool,
) -> Value {
    let root = Path::new(path_str);
    let report = match find_subdir_suffix(root, ".Report") {
        Some(p) => p,
        None => return json!({"success": false, "error": "未找到 .Report 文件夹"}),
    };
    let def = match report_definition(root) {
        Some(d) => d,
        None => return json!({"success": false, "error": "未找到 report definition/ 目录"}),
    };
    let report_json_path = def.join("report.json");
    if !report_json_path.is_file() {
        return json!({"success": false, "error": "report.json 不存在（请先创建报告页面）"});
    }

    let mut theme: Value = serde_json::from_str(BUILTIN_THEME_SAAS_IRIS).unwrap_or(json!({}));
    if let Some(tj) = theme_json.filter(|s| !s.trim().is_empty()) {
        let custom: Value = match serde_json::from_str(tj) {
            Ok(v) => v,
            Err(e) => {
                return json!({"success": false, "error": format!("theme_json 不是合法 JSON: {e}")})
            }
        };
        if !custom.is_object() {
            return json!({"success": false, "error": "theme_json 必须是 JSON 对象"});
        }
        // 归一化常见错误属性名（AI 生成主题时常见）
        let mut norm = custom.clone();
        let map = {
            let m = norm.as_object_mut().unwrap();
            [
                ("colors", "dataColors"),
                ("backgroundColor", "background"),
                ("textColor", "foreground"),
                ("accentColor", "tableAccent"),
            ]
            .iter()
            .filter_map(|(a, b)| m.remove(*a).map(|v| (b.to_string(), v)))
            .collect::<Vec<_>>()
        };
        for (k, v) in map {
            norm[k] = v;
        }
        if let Some(dst) = theme.as_object_mut() {
            for k in [
                "name",
                "dataColors",
                "background",
                "foreground",
                "tableAccent",
            ] {
                if let Some(v) = norm.get(k) {
                    dst.insert(k.to_string(), v.clone());
                }
            }
        }
    }
    let name = theme_name
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            theme
                .get("name")
                .and_then(|v| v.as_str())
                .map(str::to_string)
        })
        .unwrap_or_else(|| "SaaS Iris Theme".to_string());
    theme["name"] = json!(name);

    let safe: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
        .collect();
    let safe = if safe.is_empty() {
        "CustomTheme".to_string()
    } else {
        safe
    };
    let digits: String = uuid::Uuid::new_v4()
        .simple()
        .to_string()
        .chars()
        .map(|c| if c.is_ascii_digit() { c } else { '0' })
        .take(16)
        .collect();
    let mut file_name = file_name
        .filter(|s| !s.is_empty())
        .map(|s| s.trim().to_owned())
        .unwrap_or_else(|| format!("{safe}{digits}.json"));
    // 主题文件名会直接拼到 RegisteredResources 下并写入 report.json，禁止路径穿越与分隔符。
    if file_name.is_empty()
        || file_name.starts_with('/')
        || file_name.contains(['\\', '/', ':'])
        || file_name.split('/').any(|seg| seg == "..")
        || file_name.split('\\').any(|seg| seg == "..")
    {
        return json!({"success": false, "error": format!("非法主题文件名：{file_name}")});
    }
    if !file_name.to_lowercase().ends_with(".json") {
        file_name.push_str(".json");
    }

    let registered_dir = report.join("StaticResources").join("RegisteredResources");
    if let Err(e) = fs::create_dir_all(&registered_dir) {
        return json!({"success": false, "error": format!("创建主题目录失败: {e}")});
    }
    let theme_path = registered_dir.join(&file_name);
    if let Err(e) = crate::core::config::write_json_atomic(&theme_path, &theme) {
        return json!({"success": false, "error": format!("写入主题文件失败: {e}")});
    }

    let mut data: Value = read_text(&report_json_path)
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(json!({}));
    register_resource(
        &mut data,
        "RegisteredResources",
        &json!({
            "name": file_name, "path": file_name, "type": "CustomTheme"
        }),
    );
    if let Err(e) = write_report_json(&report_json_path, &data) {
        return json!({"success": false, "error": e});
    }

    let existing_tc = data.get("themeCollection").cloned().unwrap_or(json!({}));
    let base_theme: Value = if let Some(bt) = base_theme_json.filter(|s| !s.trim().is_empty()) {
        match serde_json::from_str::<Value>(bt) {
            Ok(mut v) => {
                if v.get("reportVersionAtImport").is_none() {
                    v["reportVersionAtImport"] = version_value();
                }
                v
            }
            Err(e) => {
                return json!({"success": false, "error": format!("base_theme_json 不是合法 JSON: {e}")})
            }
        }
    } else if let Some(bt) = existing_tc.get("baseTheme").filter(|v| v.is_object()) {
        let mut bt = bt.clone();
        if bt.get("reportVersionAtImport").is_none() {
            bt["reportVersionAtImport"] = version_value();
        }
        bt
    } else {
        let mut bt: Value = serde_json::from_str(BUILTIN_BASE_THEME_CY24SU10).unwrap_or(json!({}));
        bt["reportVersionAtImport"] = version_value();
        let base_dir = report
            .join("StaticResources")
            .join("SharedResources")
            .join("BaseThemes");
        let _ = fs::create_dir_all(&base_dir);
        let base_path = base_dir.join("CY24SU10.json");
        if !base_path.exists() {
            let _ = crate::core::config::write_json_atomic(
                &base_path,
                &serde_json::from_str::<Value>(BUILTIN_BASE_THEME_CY24SU10).unwrap_or(json!({})),
            );
        }
        register_resource(
            &mut data,
            "SharedResources",
            &json!({
                "name": "CY24SU10", "path": "BaseThemes/CY24SU10.json", "type": "BaseTheme"
            }),
        );
        if let Err(e) = write_report_json(&report_json_path, &data) {
            return json!({"success": false, "error": e});
        }
        json!({"name": "CY24SU10", "type": "SharedResources", "reportVersionAtImport": version_value()})
    };

    let mut tc = existing_tc.clone();
    if !tc.is_object() {
        tc = json!({});
    }
    tc["baseTheme"] = base_theme.clone();
    tc["customTheme"] = json!({"name": file_name, "type": "RegisteredResources", "reportVersionAtImport": version_value()});
    data["themeCollection"] = tc;
    if apply_report_settings {
        // 只在缺失时补默认报告设置，不覆盖报告原有配置。
        if !data.get("settings").map(|v| v.is_object()).unwrap_or(false) {
            data["settings"] = json!({
                "useStylableVisualContainerHeader": true,
                "exportDataMode": "AllowSummarized",
                "defaultDrillFilterOtherVisuals": true,
                "allowChangeFilterTypes": true,
                "useEnhancedTooltips": true,
                "useDefaultAggregateDisplayName": true,
            });
        }
        if !data.get("objects").map(|v| v.is_object()).unwrap_or(false) {
            data["objects"] = json!({
                "section": [{"properties": {"verticalAlignment": {"expr": {"Literal": {"Value": "'Top'"}}}}}],
                "outspacePane": [{"properties": {"expanded": {"expr": {"Literal": {"Value": "false"}}}}}],
            });
        }
    }
    if let Err(e) = write_report_json(&report_json_path, &data) {
        return json!({"success": false, "error": e});
    }

    json!({
        "success": true,
        "theme_name": name,
        "theme_file": file_name,
        "theme_path": theme_path.to_string_lossy().to_string(),
        "customTheme": data["themeCollection"]["customTheme"].clone(),
        "baseTheme": data["themeCollection"]["baseTheme"].clone(),
        "report_settings_applied": apply_report_settings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_tmdl_handles_malformed_input_without_panic() {
        let dir = std::env::temp_dir().join(format!(
            "nexus-pbip-malformed-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&dir).unwrap();
        let cases = [
            "",
            "not a tmdl file",
            "measure\n===\n",
            "table 'Sales'\n  measure ' = SUM(\n  relationship from ['A']\n",
            "hierarchy H\n  Level 1: \n  column \n",
        ];
        for (i, text) in cases.iter().enumerate() {
            let p = dir.join(format!("bad{i}.tmdl"));
            fs::write(&p, text).unwrap();
            let v = parse_tmdl_file(&p);
            assert!(v.is_object(), "case {i} did not return an object");
        }
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn parse_header_quoted_name() {
        let (n, expr, props) =
            parse_header("measure", "measure 'Total Sales' = SUM(Sales[Amount])");
        assert_eq!(n, "Total Sales");
        assert_eq!(expr.as_deref(), Some("SUM(Sales[Amount])"));
        assert!(props.is_empty());
    }

    #[test]
    fn apply_theme_updates_report() {
        let root = std::env::temp_dir().join(format!(
            "nexus-theme-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let def = root.join("Demo.Report").join("definition");
        fs::create_dir_all(&def).unwrap();
        fs::write(def.join("report.json"), "{}").unwrap();
        let r = apply_report_theme(
            root.to_str().unwrap(),
            None,
            Some("Test Theme"),
            Some("TestTheme.json"),
            None,
            true,
        );
        assert_eq!(r["success"], true, "unexpected: {r}");
        assert!(def
            .parent()
            .unwrap()
            .join("StaticResources/RegisteredResources/TestTheme.json")
            .is_file());
        let data: Value =
            serde_json::from_str(&fs::read_to_string(def.join("report.json")).unwrap()).unwrap();
        assert_eq!(
            data["themeCollection"]["customTheme"]["name"],
            "TestTheme.json"
        );
        assert!(data["settings"]["useEnhancedTooltips"].as_bool().unwrap());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn apply_theme_rejects_path_traversal_file_name() {
        let root = std::env::temp_dir().join(format!(
            "nexus-theme-traversal-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let def = root.join("Demo.Report").join("definition");
        fs::create_dir_all(&def).unwrap();
        fs::write(def.join("report.json"), "{}").unwrap();
        for bad in [
            "../escape.json",
            "sub/escape.json",
            "..\\escape.json",
            "C:evil.json",
        ] {
            let r = apply_report_theme(
                root.to_str().unwrap(),
                None,
                Some("Test Theme"),
                Some(bad),
                None,
                false,
            );
            assert_eq!(r["success"], false, "should reject {bad}");
            assert!(r["error"].as_str().unwrap().contains("非法主题文件名"));
        }
        assert!(!root.join("escape.json").exists());
        assert_eq!(fs::read_to_string(def.join("report.json")).unwrap(), "{}");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn measure_update_and_force_add_preserve_existing_properties() {
        let root = std::env::temp_dir().join(format!(
            "nexus-measure-props-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let def = root.join("Model.SemanticModel").join("definition");
        fs::create_dir_all(&def).unwrap();
        let orig = concat!(
            "table 'Sales'\n",
            "\t/// 核心说明\n",
            "\tmeasure 'Total' = SUM(Sales[Amount])\n",
            "\t\tformatString: \"0.00\"\n",
            "\t\tdisplayFolder: \"KPI\"\n",
            "\t\tisHidden\n",
            "\t\tlineageTag: abc-123\n",
            "\t\tdetailRows: \"[Total]\"\n",
        );
        fs::write(def.join("Sales.tmdl"), orig).unwrap();
        let p = root.to_str().unwrap();

        let r = update_measure(
            p,
            "Sales",
            "measure",
            "Total",
            "",
            "SUM(Sales[Qty])",
            None,
            None,
            None,
        );
        assert_eq!(r["success"], true, "unexpected: {r}");
        let after = fs::read_to_string(def.join("Sales.tmdl")).unwrap();
        assert!(validate_tmdl("tables/Sales.tmdl", &after).is_none());
        for expected in [
            "/// 核心说明",
            "formatString: \"0.00\"",
            "displayFolder: \"KPI\"",
            "isHidden",
            "lineageTag: \"abc-123\"",
            "detailRows: \"[Total]\"",
            "SUM(Sales[Qty])",
        ] {
            assert!(after.contains(expected), "missing {expected} in:\n{after}");
        }
        assert_eq!(after.matches("measure 'Total'").count(), 1);

        let r = add_measure(
            p,
            "Sales",
            "Total",
            "SUM(Sales[Qty]) * 2",
            None,
            None,
            Some("0.000"),
            None,
            true,
        );
        assert_eq!(r["success"], true, "unexpected: {r}");
        let after = fs::read_to_string(def.join("Sales.tmdl")).unwrap();
        assert!(after.contains("formatString: \"0.000\""));
        assert!(after.contains("displayFolder: \"KPI\""));
        assert!(after.contains("/// 核心说明"));
        assert!(after.contains("isHidden"));
        assert!(after.contains("lineageTag: \"abc-123\""));
        assert_eq!(after.matches("measure 'Total'").count(), 1);

        let r = set_measures_folder(
            p,
            &[json!({"table": "Sales", "name": "Total"})],
            "Sales",
            "新分组",
        );
        assert_eq!(r["success"], true, "unexpected: {r}");
        let after = fs::read_to_string(def.join("Sales.tmdl")).unwrap();
        assert!(after.contains("displayFolder: \"新分组\""));
        assert!(after.contains("formatString: \"0.000\""));
        assert!(after.contains("lineageTag: \"abc-123\""));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn parse_tmdl_extracts_measure_and_column() {
        let dir = std::env::temp_dir().join(format!("nexus-pbip-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let p = dir.join("Sales.tmdl");
        fs::write(&p, "table 'Sales'\n    measure Total = SUM(Sales[Amount])\n        formatString: \"0.00\"\n    column Amount\n        dataType: Double\n").unwrap();
        let v = parse_tmdl_file(&p);
        assert_eq!(v["tables"][0], "Sales");
        assert_eq!(v["measures"][0]["name"], "Total");
        assert_eq!(v["measures"][0]["formatString"], "0.00");
        assert_eq!(v["columns"][0]["type"], "Double");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn offline_measure_crud() {
        let root = std::env::temp_dir().join(format!(
            "nexus-measure-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let def = root.join("Model.SemanticModel").join("definition");
        fs::create_dir_all(&def).unwrap();
        fs::write(
            def.join("Sales.tmdl"),
            "table 'Sales'\n\tcolumn Amount\n\t\tdataType: Double\n",
        )
        .unwrap();
        let p = root.to_str().unwrap();
        let r = add_measure(
            p,
            "Sales",
            "Total",
            "SUM ( 'Sales'[Amount] )",
            Some("总销售额"),
            Some("核心指标"),
            Some("0.00"),
            None,
            false,
        );
        assert_eq!(r["success"], true, "unexpected: {r}");
        let v = parse_tmdl_file(&def.join("Sales.tmdl"));
        assert_eq!(v["measures"][0]["name"], "Total");
        assert_eq!(v["measures"][0]["formatString"], "0.00");

        let r = update_measure(
            p,
            "Sales",
            "measure",
            "Total",
            "Total Sales",
            "SUM ( 'Sales'[Amount] ) * 1.1",
            None,
            None,
            None,
        );
        assert_eq!(r["success"], true, "unexpected: {r}");
        let v = parse_tmdl_file(&def.join("Sales.tmdl"));
        assert_eq!(v["measures"][0]["name"], "Total Sales");

        let r = add_measure(
            p,
            "Sales",
            "Margin",
            "DIVIDE ( [Total Sales], [Amount] )",
            None,
            None,
            None,
            None,
            false,
        );
        assert_eq!(r["success"], true, "unexpected: {r}");
        let line = get_measure_lineage(p, "Sales", "Margin", true);
        assert_eq!(line["success"], true, "unexpected: {line}");
        assert!(line["dependsOnMeasures"]
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m == "Total Sales"));

        let r = batch_delete_measures(
            p,
            &[
                json!({"table": "Sales", "name": "Total Sales"}),
                json!({"table": "Sales", "name": "Margin"}),
            ],
        );
        assert_eq!(r["deleted"], 2, "unexpected: {r}");
        let v = parse_tmdl_file(&def.join("Sales.tmdl"));
        assert_eq!(v["measures"].as_array().unwrap().len(), 0);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn lineage_ignores_string_literals_and_reports_unresolved() {
        let cleaned = strip_dax_literals(
            "VAR x = \"a [Fake] \"\"b\"\" [AlsoFake]\" -- [DashComment]\n// [Comment]\n& /* [Block] */ [Real]",
        );
        assert!(!cleaned.contains("Fake"));
        assert!(!cleaned.contains("Comment"));
        assert!(!cleaned.contains("DashComment"));
        assert!(!cleaned.contains("Block"));
        assert!(cleaned.contains("[Real]"));

        let root = std::env::temp_dir().join(format!(
            "nexus-lineage-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let def = root.join("Model.SemanticModel").join("definition");
        fs::create_dir_all(&def).unwrap();
        fs::write(
            def.join("Sales.tmdl"),
            "table 'Sales'\n    column Amount\n        dataType: Double\n    measure Total = SUM ( 'Sales'[Amount] )\n    measure Html = \"[\" & [Total] & \"[Ghost]\" & [Missing]\n",
        )
        .unwrap();
        let p = root.to_str().unwrap();
        let line = get_measure_lineage(p, "Sales", "Html", true);
        assert_eq!(line["success"], true, "unexpected: {line}");
        assert_eq!(line["dependsOnMeasures"], json!(["Total"]));
        assert_eq!(line["dependsOnColumns"], json!([]));
        assert_eq!(line["unresolvedRefs"], json!(["Missing"]));

        // -- 行注释里的 [Total] / 'Sales'[Amount] 不是真实依赖（2026-12-26 补）。
        let root2 = std::env::temp_dir().join(format!(
            "nexus-lineage-dash-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let def2 = root2.join("Model.SemanticModel").join("definition");
        fs::create_dir_all(&def2).unwrap();
        fs::write(
            def2.join("Sales.tmdl"),
            "table 'Sales'\n    measure Total = SUM ( 'Sales'[Amount] )\n    measure DashOnly =\n            -- 旧公式 [Total] 已废弃，注意 'Sales'[Amount]\n            42\n",
        )
        .unwrap();
        let p2 = root2.to_str().unwrap();
        let line2 = get_measure_lineage(p2, "Sales", "Total", true);
        assert_eq!(
            line2["usedBy"],
            json!([]),
            "-- 注释里的引用不算 usedBy: {}",
            line2["usedBy"]
        );
        let line3 = get_measure_lineage(p2, "Sales", "DashOnly", true);
        assert_eq!(
            line3["dependsOnMeasures"],
            json!([]),
            "-- 注释里的引用不算 dependsOnMeasures"
        );
        assert_eq!(line3["unresolvedRefs"], json!([]));
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&root2);
    }

    #[test]
    fn relationship_parsing_supports_tmdl_dot_syntax() {
        assert_eq!(
            parse_rel_col("Sales.Date"),
            Some(("Sales".to_string(), "Date".to_string()))
        );
        assert_eq!(
            parse_rel_col("'My Table'.'My Column'"),
            Some(("My Table".to_string(), "My Column".to_string()))
        );
        assert_eq!(
            parse_rel_col("'Sales'[Date]"),
            Some(("Sales".to_string(), "Date".to_string()))
        );
        let dir =
            std::env::temp_dir().join(format!("nexus-pbip-rel-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();
        let p = dir.join("relationships.tmdl");
        fs::write(
            &p,
            "relationship Relationship\n\tfromColumn: Sales.Date\n\ttoColumn: DateTable.Date\n",
        )
        .unwrap();
        let v = parse_tmdl_file(&p);
        let rels = v["relationships"].as_array().unwrap();
        assert_eq!(rels.len(), 1, "unexpected: {v}");
        assert_eq!(rels[0]["fromTable"], "Sales");
        assert_eq!(rels[0]["fromColumn"], "Date");
        assert_eq!(rels[0]["toTable"], "DateTable");
        assert_eq!(rels[0]["toColumn"], "Date");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn scan_summary_is_compact_and_lists_pages() {
        let root = std::env::temp_dir().join(format!(
            "nexus-pbip-summary-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let def = root.join("Demo.SemanticModel").join("definition");
        fs::create_dir_all(def.join("tables")).unwrap();
        fs::write(
            def.join("tables").join("Sales.tmdl"),
            "table 'Sales'\n    measure Total = SUM(Sales[Amount])\n        formatString: \"0.00\"\n    column Amount\n        dataType: Double\n",
        )
        .unwrap();
        fs::write(
            def.join("relationships.tmdl"),
            "relationship Relationship\n\tfromColumn: Sales.Date\n\ttoColumn: DateTable.Date\n",
        )
        .unwrap();
        let rdef = root.join("Demo.Report").join("definition");
        fs::create_dir_all(rdef.join("pages").join("p1")).unwrap();
        fs::write(rdef.join("report.json"), "{}").unwrap();
        fs::write(
            rdef.join("pages").join("pages.json"),
            r#"{"pageOrder":["p1"],"activePageName":"p1"}"#,
        )
        .unwrap();
        fs::write(
            rdef.join("pages").join("p1").join("page.json"),
            r#"{"name":"p1","displayName":"首页","width":1920,"height":1080}"#,
        )
        .unwrap();
        let p = root.to_str().unwrap();
        let s = scan_pbip_summary(p);
        assert_eq!(s["success"], true, "unexpected: {s}");
        assert_eq!(s["tables"][0]["name"], "Sales");
        assert_eq!(s["tables"][0]["columnCount"], 1);
        assert_eq!(s["tables"][0]["measureCount"], 1);
        assert_eq!(s["tables"][0]["measures"][0], "Total");
        assert_eq!(s["tables"][0]["columns"][0], "Amount");
        assert_eq!(s["relationships"].as_array().unwrap().len(), 1);
        assert_eq!(s["pages"][0]["displayName"], "首页");
        assert_eq!(s["tmdlFiles"].as_array().unwrap().len(), 2);
        assert!(!serde_json::to_string(&s).unwrap().contains("SUM(Sales"));
        let m = get_measure(p, "Sales", "Total");
        assert_eq!(m["success"], true, "unexpected: {m}");
        assert_eq!(m["expression"], "SUM(Sales[Amount])");
        assert_eq!(m["formatString"], "0.00");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn visual_bindings_and_page_resolution() {
        let root =
            std::env::temp_dir().join(format!("nexus-pbip-bind-{}", uuid::Uuid::new_v4().simple()));
        let rdef = root.join("Demo.Report").join("definition");
        let vdir = rdef.join("pages").join("p1").join("visuals").join("v1");
        fs::create_dir_all(&vdir).unwrap();
        fs::write(rdef.join("report.json"), "{}").unwrap();
        fs::write(
            rdef.join("pages").join("pages.json"),
            r#"{"pageOrder":["p1"],"activePageName":"p1"}"#,
        )
        .unwrap();
        fs::write(
            rdef.join("pages").join("p1").join("page.json"),
            r#"{"name":"p1","displayName":"首页","width":1920,"height":1080}"#,
        )
        .unwrap();
        fs::write(
            vdir.join("visual.json"),
            r#"{"name":"v1","visual":{"visualType":"tableEx","query":{"queryState":{"Values":{"projections":[{"field":{"Column":{"Expression":{"SourceRef":{"Entity":"Sales"}},"Property":"Region"}},"queryRef":"Sales.Region"}]}}}}}"#,
        )
        .unwrap();
        let p = root.to_str().unwrap();
        assert_eq!(resolve_page_name(p, "首页").as_deref(), Some("p1"));
        assert_eq!(resolve_page_name(p, "p1").as_deref(), Some("p1"));
        let b = get_visual_bindings(p, "首页", "v1");
        assert_eq!(b["success"], true, "unexpected: {b}");
        assert_eq!(b["visualType"], "tableEx");
        assert_eq!(b["bindings"][0]["role"], "Values");
        assert_eq!(b["bindings"][0]["fields"][0]["ref"], "Sales[Region]");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn parse_tmdl_multiline_expression_and_flags() {
        let root = std::env::temp_dir().join(format!(
            "nexus-pbip-tmdl-flags-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let def = root.join("Demo.SemanticModel").join("definition");
        let tables = def.join("tables");
        fs::create_dir_all(&tables).unwrap();
        let content = [
            "table 'Sales'",
            "\tmeasure 'Total Sales' =",
            "\t\t\tVAR x = SUM(Sales[Amount])",
            "\t\t\tRETURN x",
            "\t\tformatString: #,0",
            "\t\tisHidden",
            "",
            "\tmeasure Fenced = ```",
            "\t\t\tVAR a = 1",
            "\t\t\tRETURN a",
            "\t\t\t```",
            "\t\tdisplayFolder: F",
            "",
            "\tcolumn Amount",
            "\t\tdataType: Double",
            "\t\tisHidden",
            "\t\tisNameInferred",
            "\t\tsourceColumn: Amount",
            "\t\tannotation SummarizationSetBy = Automatic",
            "",
            "\tcolumn 'Calc Col' =",
            "\t\t\t[Amount] * 2",
            "\t\tdataType: Double",
            "",
            "\tcolumn Label",
            "\t\trelatedColumnDetails",
            "\t\t\tgroupByColumn: Amount",
            "\t\tannotation SummarizationSetBy = Automatic",
        ]
        .join("\n");
        let file = tables.join("Sales.tmdl");
        fs::write(&file, &content).unwrap();
        let v = parse_tmdl_file(&file);
        let ms = v["measures"].as_array().unwrap();
        assert_eq!(ms.len(), 2);
        assert_eq!(ms[0]["name"], "Total Sales");
        assert_eq!(ms[0]["expression"], "VAR x = SUM(Sales[Amount])\nRETURN x");
        assert_eq!(ms[0]["formatString"], "#,0");
        assert_eq!(ms[0]["isHidden"], true);
        assert_eq!(ms[1]["name"], "Fenced");
        let fenced = ms[1]["expression"].as_str().unwrap();
        assert!(
            fenced.starts_with("```") && fenced.ends_with("```"),
            "{fenced:?}"
        );
        assert!(fenced.contains("VAR a = 1"), "{fenced:?}");
        assert!(!fenced.contains("displayFolder"), "{fenced:?}");
        assert_eq!(ms[1]["displayFolder"], "F");
        let cols = v["columns"].as_array().unwrap();
        assert_eq!(cols.len(), 3);
        assert_eq!(cols[0]["name"], "Amount");
        assert_eq!(cols[0]["expression"], "");
        assert_eq!(cols[0]["isHidden"], true);
        assert_eq!(cols[1]["name"], "Calc Col");
        assert_eq!(cols[1]["expression"], "[Amount] * 2");
        assert_eq!(cols[2]["name"], "Label");
        assert_eq!(cols[2]["expression"], "");

        let p = root.to_str().unwrap();
        let m = get_measure(p, "Sales", "Total Sales");
        assert_eq!(m["success"], true, "unexpected: {m}");
        assert_eq!(m["expression"], "VAR x = SUM(Sales[Amount])\nRETURN x");
        assert_eq!(m["isHidden"], true);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn parse_tmdl_hierarchy_levels_and_table_flag() {
        let dir =
            std::env::temp_dir().join(format!("nexus-pbip-hier-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();
        let p = dir.join("Dim.tmdl");
        let content = [
            "table 'DateAutoTemplate'",
            "\tisHidden",
            "\tlineageTag: t1",
            "",
            "\tcolumn Date",
            "\t\tisHidden",
            "\t\tdataType: dateTime",
            "",
            "\thierarchy Calendar",
            "\t\tlineageTag: h1",
            "",
            "\t\tlevel Year",
            "\t\t\tlineageTag: l1",
            "\t\t\tcolumn: Year",
            "",
            "\t\tlevel Month",
            "\t\t\tlineageTag: l2",
            "\t\t\tcolumn: 'Year Month'",
            "",
            "\t\tlevel 'Date Level'",
            "\t\t\tcolumn: Date",
            "",
            "\thierarchy Legacy",
            "\t\tLevel 1: A",
            "\t\tLevel 2: B",
        ]
        .join("\n");
        fs::write(&p, content).unwrap();
        let v = parse_tmdl_file(&p);
        assert_eq!(v["tables_full"][0]["isHidden"], true);
        assert_eq!(v["columns"][0]["isHidden"], true);
        let hs = v["hierarchies"].as_array().unwrap();
        assert_eq!(hs.len(), 2);
        let levels = hs[0]["levels"].as_array().unwrap();
        assert_eq!(levels.len(), 3);
        assert_eq!(levels[0]["ordinal"], 1);
        assert_eq!(levels[0]["name"], "Year");
        assert_eq!(levels[0]["column"], "Year");
        assert_eq!(levels[1]["ordinal"], 2);
        assert_eq!(levels[1]["name"], "Month");
        assert_eq!(levels[1]["column"], "Year Month");
        assert_eq!(levels[2]["name"], "Date Level");
        assert_eq!(levels[2]["column"], "Date");
        let legacy = hs[1]["levels"].as_array().unwrap();
        assert_eq!(legacy.len(), 2);
        assert_eq!(legacy[0]["ordinal"], 1);
        assert_eq!(legacy[0]["column"], "A");
        assert_eq!(legacy[1]["ordinal"], 2);
        assert_eq!(legacy[1]["column"], "B");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn visual_field_ref_reads_hierarchy_level() {
        let field = json!({
            "HierarchyLevel": {
                "Expression": {
                    "Hierarchy": {
                        "Expression": {"SourceRef": {"Entity": "DimCalendar"}},
                        "Hierarchy": "Calendar"
                    }
                },
                "Level": "Month"
            }
        });
        let r = visual_field_ref(&field).expect("应识别层级级别字段");
        assert_eq!(r["kind"], "hierarchyLevel");
        assert_eq!(r["table"], "DimCalendar");
        assert_eq!(r["name"], "Calendar");
        assert_eq!(r["level"], "Month");
        assert_eq!(r["ref"], "DimCalendar[Calendar].[Month]");
        // 兼容旧写法 Property
        let old = json!({"HierarchyLevel": {"Expression": {"Hierarchy": {"Expression": {"SourceRef": {"Entity": "D"}}, "Property": "H"}}, "Level": "L"}});
        assert_eq!(visual_field_ref(&old).unwrap()["name"], "H");
    }

    #[test]
    fn validate_tmdl_rejects_broken_database_comment_and_space_indent() {
        // 用户实测中 AI 写入的 database.tmdl：第 4 行顶格 `//` 注释导致 Power BI 报 Invalid indentation
        let bad = "database\n\tcompatibilityLevel: 1606\n\n// PBIP 工具测试：write_tmdl 写入验证\n";
        let p = validate_tmdl("database.tmdl", bad).expect("应拒绝顶格 // 注释");
        assert!(p.contains("第 4 行") && p.contains("//"), "unexpected: {p}");
        assert!(validate_tmdl("database.tmdl", "database\n\tcompatibilityLevel: 1606\n").is_none());
        // 空格缩进不是合法 TMDL
        assert!(validate_tmdl(
            "tables/Sales.tmdl",
            "table 'Sales'\n    column A\n        dataType: String\n"
        )
        .is_some());
        // 首个非空行不能缩进；内容不能为空
        assert!(validate_tmdl("tables/Sales.tmdl", "\n\ttable 'Sales'\n").is_some());
        assert!(validate_tmdl("tables/Sales.tmdl", "   \n\t\n").is_some());
        // 合法的 Tab 缩进 + `///` 描述可通过
        let good = "table 'Sales'\n\t/// 销售额\n\tmeasure M = SUM ( 'Sales'[A] )\n\t\tformatString: \"0.00\"\n";
        assert!(validate_tmdl("tables/Sales.tmdl", good).is_none());
    }

    #[test]
    fn write_tmdl_file_rejects_invalid_content_and_paths() {
        let root = std::env::temp_dir().join(format!(
            "nexus-write-tmdl-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let def = root.join("Model.SemanticModel").join("definition");
        fs::create_dir_all(&def).unwrap();
        let original = "database\n\tcompatibilityLevel: 1606\n";
        fs::write(def.join("database.tmdl"), original).unwrap();
        let p = root.to_str().unwrap();

        let r = write_tmdl_file(
            p,
            "database.tmdl",
            "database\n\tcompatibilityLevel: 1606\n\n// PBIP 工具测试：write_tmdl 写入验证\n",
        );
        assert_eq!(r["success"], false, "unexpected: {r}");
        assert!(r["error"].as_str().unwrap().contains("TMDL 校验未通过"));
        assert_eq!(
            fs::read_to_string(def.join("database.tmdl")).unwrap(),
            original,
            "校验失败时不能改动原文件"
        );

        assert_eq!(
            write_tmdl_file(p, "../escape.tmdl", "database\n")["success"],
            false
        );
        assert_eq!(write_tmdl_file(p, "database.json", "{}")["success"], false);

        let r = write_tmdl_file(p, "database.tmdl", original);
        assert_eq!(r["success"], true, "unexpected: {r}");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn measure_blocks_use_tabs_and_description_lines() {
        let root = std::env::temp_dir().join(format!(
            "nexus-measure-tabs-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let def = root.join("Model.SemanticModel").join("definition");
        fs::create_dir_all(&def).unwrap();
        let file = def.join("Sales.tmdl");
        fs::write(
            &file,
            "table 'Sales'\n\tcolumn Amount\n\t\tdataType: Double\n",
        )
        .unwrap();
        let p = root.to_str().unwrap();

        let r = add_measure(
            p,
            "Sales",
            "Total",
            "VAR a = SUM ( 'Sales'[Amount] )\nRETURN\n    a * 2",
            Some("总销售额\n第二行"),
            Some("核心指标"),
            Some("#,##0"),
            None,
            false,
        );
        assert_eq!(r["success"], true, "unexpected: {r}");
        let text = fs::read_to_string(&file).unwrap();
        assert!(
            text.contains("\t/// 总销售额\n\t/// 第二行\n\tmeasure 'Total' =\n"),
            "描述应写成对象上方的 /// 行：{text:?}"
        );
        assert!(
            text.contains("\t\t\tVAR a = SUM"),
            "多行表达式应再缩进一级：{text:?}"
        );
        assert!(
            !text.contains("description:"),
            "description 不是 TMDL 属性：{text:?}"
        );
        assert!(
            validate_tmdl("tables/Sales.tmdl", &text).is_none(),
            "{text:?}"
        );

        let v = parse_tmdl_file(&file);
        assert_eq!(v["measures"][0]["description"], "总销售额\n第二行");
        let m = get_measure(p, "Sales", "Total");
        assert_eq!(m["success"], true, "unexpected: {m}");
        assert_eq!(m["description"], "总销售额\n第二行");

        let r = update_measure(
            p,
            "Sales",
            "measure",
            "Total",
            "Total",
            "SUM ( 'Sales'[Amount] )",
            Some("新说明"),
            Some("#,##0"),
            None,
        );
        assert_eq!(r["success"], true, "unexpected: {r}");
        let text = fs::read_to_string(&file).unwrap();
        assert_eq!(text.matches("///").count(), 1, "旧描述行应被替换：{text:?}");
        assert!(
            text.contains("\t/// 新说明\n\tmeasure 'Total' = SUM"),
            "{text:?}"
        );
        assert!(!text.contains("第二行"), "{text:?}");

        let r = delete_measure(p, "Sales", "Total");
        assert_eq!(r["success"], true, "unexpected: {r}");
        let text = fs::read_to_string(&file).unwrap();
        assert!(
            !text.contains("///") && !text.contains("measure"),
            "{text:?}"
        );
        assert!(text.contains("\tcolumn Amount"), "{text:?}");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn apply_theme_preserves_existing_report_settings() {
        let root = std::env::temp_dir().join(format!(
            "nexus-theme-preserve-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let def = root.join("Demo.Report").join("definition");
        fs::create_dir_all(&def).unwrap();
        fs::write(
            def.join("report.json"),
            r#"{"settings":{"useStylableVisualContainerHeader":false},"objects":{"section":[{"properties":{"x":{"expr":{"Literal":{"Value":"1D"}}}}}]}}"#,
        )
        .unwrap();
        let r = apply_report_theme(
            root.to_str().unwrap(),
            None,
            Some("Test Theme"),
            Some("TestTheme.json"),
            None,
            true,
        );
        assert_eq!(r["success"], true, "unexpected: {r}");
        let data: Value =
            serde_json::from_str(&fs::read_to_string(def.join("report.json")).unwrap()).unwrap();
        assert_eq!(data["settings"]["useStylableVisualContainerHeader"], false);
        assert!(data["objects"]["section"].is_array());
        assert_eq!(
            data["themeCollection"]["customTheme"]["name"],
            "TestTheme.json"
        );
        let _ = fs::remove_dir_all(&root);
    }
}

// ---------------------------------------------------------------------------
// 度量值血缘（迁移自 Python pbip.py 的 TMDL 血缘 API）
// 纯逻辑在 core::lineage，本段只负责文件系统读取与 JSON 组装。
// ---------------------------------------------------------------------------

use crate::core::lineage;

/// 收集语义模型 definition 目录下所有 TMDL 文件的 (相对路径, 文本内容)。
pub fn collect_tmdl_contents(path_str: &str) -> Vec<(String, String)> {
    let root = Path::new(path_str);
    let sm = match find_subdir_suffix(root, ".SemanticModel") {
        Some(d) => d,
        None => return Vec::new(),
    };
    let def = sm.join("definition");
    let mut files = Vec::new();
    collect_with_suffix(&def, ".tmdl", &mut files);
    files.sort();
    files
        .iter()
        .filter_map(|p| read_text(p).map(|c| (rel_string(&def, p), c)))
        .collect()
}

/// 以指定度量值为中心的血缘子图（Mermaid + node_details）。
/// `direction`: "down" 依赖 / "up" 被引用 / "both" 双向（默认）。
pub fn measure_lineage_mermaid(
    path_str: &str,
    measure: &str,
    depth: usize,
    direction: &str,
    include_columns: bool,
) -> Value {
    let files = collect_tmdl_contents(path_str);
    if files.is_empty() {
        return json!({"success": false, "msg": "未找到 TMDL 文件（项目无语义模型或结构不完整）"});
    }
    let graph = lineage::build_from_tmdl_with_columns(&files, include_columns);
    if graph.nodes.is_empty() {
        return json!({"success": false, "msg": "TMDL 中未找到度量值"});
    }
    let key = lineage::measure_key(measure);
    if !graph.nodes.iter().any(|n| n.key == key) {
        return json!({"success": false, "msg": format!("未找到指定度量值: {}", measure)});
    }
    let sub = lineage::subgraph(&graph, &key, depth, direction);
    let rendered = lineage::render(&sub);
    json!({
        "success": true,
        "target": key,
        "mermaid": rendered.mermaid,
        "node_details": rendered.node_details,
        "node_count": sub.nodes.len(),
        "edge_count": sub.edges.len(),
        "note": "基于 TMDL 静态引用扫描 + 双向 BFS",
    })
}

/// 全量度量值血缘图（Mermaid + node_details），不设置高亮目标。
pub fn all_measures_lineage_mermaid(path_str: &str, include_columns: bool) -> Value {
    let files = collect_tmdl_contents(path_str);
    if files.is_empty() {
        return json!({"success": false, "msg": "未找到 TMDL 文件（项目无语义模型或结构不完整）"});
    }
    let graph = lineage::build_from_tmdl_with_columns(&files, include_columns);
    if graph.nodes.is_empty() {
        return json!({"success": false, "msg": "TMDL 中未找到度量值"});
    }
    let rendered = lineage::render(&graph);
    json!({
        "success": true,
        "mermaid": rendered.mermaid,
        "node_details": rendered.node_details,
        "node_count": graph.nodes.len(),
        "edge_count": graph.edges.len(),
        "note": "基于 TMDL 静态引用扫描 + 双向 BFS",
    })
}

/// 查询依赖指定度量值的所有度量值（含间接依赖）。
pub fn measure_lineage_dependents(path_str: &str, table: &str, measure: &str) -> Value {
    let files = collect_tmdl_contents(path_str);
    let graph = lineage::build_from_tmdl(&files);
    let key = lineage::measure_key(measure);
    if !graph.nodes.iter().any(|n| n.key == key) {
        return json!({"success": false, "msg": format!("未找到指定度量值: {}", measure)});
    }
    let deps = lineage::measure_dependents_detailed(&graph, table, measure);
    let arr: Vec<Value> = deps
        .iter()
        .map(|(t, n)| json!({"table": t, "name": n}))
        .collect();
    json!({"success": true, "dependents": arr})
}
