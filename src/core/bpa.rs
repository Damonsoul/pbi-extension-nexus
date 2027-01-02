//! 模型体检（Best Practice Analyzer 风格）。
//!
//! 纯逻辑：从模型元数据（实时 XMLA/ADOMD DMV 行或 PBIP/TMDL 扫描结果）构建
//! [`BpaModel`]，按规则产出 [`Finding`] 列表，并为可安全自动处理的问题生成
//! 幂等的修复描述 [`BpaFix`]。
//!
//! 实时模型通过 `xmla::execute` 查询 `$SYSTEM.TMSCHEMA_*` DMV；PBIP 模型复用
//! `pbip::scan_pbip_project`。写回由 `commands_bpa` 调用 `tom_write` / `pbip`
//! 的既有写入路径完成，本模块不做任何 I/O 写入。

use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};

use super::i18n_err::{nx_err, nx_errp};

// ---------------------------------------------------------------------------
// 数据结构
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Default)]
pub struct BpaModel {
    pub tables: Vec<BpaTable>,
    pub relationships: Vec<BpaRelationship>,
}

#[derive(Debug, Clone, Default)]
pub struct BpaTable {
    pub name: String,
    pub description: String,
    /// `Time` 表示已标记为日期表。
    pub data_category: String,
    pub is_hidden: bool,
    pub columns: Vec<BpaColumn>,
    pub measures: Vec<BpaMeasure>,
}

#[derive(Debug, Clone, Default)]
pub struct BpaColumn {
    pub name: String,
    /// 归一化后的数据类型（见 [`normalize_data_type`]）。
    pub data_type: String,
    pub description: String,
    pub data_category: String,
    pub is_hidden: bool,
    pub is_key: bool,
    pub is_calculated: bool,
    pub expression: String,
    pub format_string: String,
    pub summarize_by: String,
}

#[derive(Debug, Clone, Default)]
pub struct BpaMeasure {
    pub table: String,
    pub name: String,
    pub expression: String,
    pub description: String,
    pub format_string: String,
    pub display_folder: String,
    pub is_hidden: bool,
}

#[derive(Debug, Clone, Default)]
pub struct BpaRelationship {
    pub name: String,
    pub from_table: String,
    pub from_column: String,
    pub to_table: String,
    pub to_column: String,
    /// `many` / `one`
    pub from_cardinality: String,
    /// `many` / `one`
    pub to_cardinality: String,
    /// `oneDirection` / `bothDirections` / `automatic`
    pub cross_filter: String,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct BpaFix {
    /// `set_format_string` / `rewrite_divide`
    pub kind: String,
    pub table: String,
    pub object_type: String,
    pub object: String,
    /// 修复后的目标值（格式字符串或改写后的 DAX 表达式）。
    pub value: String,
    /// 带错误码标记的摘要（`[[nx:CODE|params]]中文原文`），前端按语言渲染。
    pub summary: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Finding {
    pub rule_id: String,
    pub severity: String,
    pub object_type: String,
    pub table: String,
    pub object: String,
    /// 带错误码标记的文案（`[[nx:CODE|params]]中文原文`），前端按语言渲染。
    pub message: String,
    pub fixable: bool,
    pub fix: Option<BpaFix>,
}

// ---------------------------------------------------------------------------
// 字段读取与归一化
// ---------------------------------------------------------------------------

fn value_to_string(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        other => other.to_string(),
    }
}

/// 大小写不敏感地读取一行中的字段（DMV / JSON 两种来源都可能出现大小写差异）。
fn field(row: &Map<String, Value>, names: &[&str]) -> String {
    for n in names {
        if let Some(v) = row.get(*n) {
            let s = value_to_string(v);
            if !s.is_empty() {
                return s;
            }
        }
    }
    for (k, v) in row {
        if names.iter().any(|n| k.eq_ignore_ascii_case(n)) {
            let s = value_to_string(v);
            if !s.is_empty() {
                return s;
            }
        }
    }
    String::new()
}

fn field_bool(row: &Map<String, Value>, names: &[&str], default: bool) -> bool {
    let raw = field(row, names);
    let t = raw.trim().to_ascii_lowercase();
    if t.is_empty() {
        return default;
    }
    matches!(t.as_str(), "true" | "1" | "yes")
}

/// 把 TMDL / DMV / TMSL 各种写法归一到可比较的类型名。
pub fn normalize_data_type(raw: &str) -> String {
    let t = raw.trim().to_ascii_lowercase();
    match t.as_str() {
        "" => String::new(),
        "int64" | "int" | "integer" | "whole number" => "int64".to_string(),
        "string" | "text" | "nvarchar" => "string".to_string(),
        "double" | "float" | "number" => "double".to_string(),
        "decimal" | "currency" | "fixed decimal number" => "decimal".to_string(),
        "datetime" | "date" => "datetime".to_string(),
        "boolean" | "bool" | "true/false" => "boolean".to_string(),
        "binary" => "binary".to_string(),
        other => other.to_string(),
    }
}

fn normalize_cardinality(raw: &str, default: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "" => default.to_owned(),
        "1" | "one" => "one".to_string(),
        "2" | "many" => "many".to_string(),
        other => other.to_string(),
    }
}

fn normalize_cross_filter(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "" | "1" | "onedirection" | "single" => "oneDirection".to_string(),
        "2" | "bothdirections" | "both" => "bothDirections".to_string(),
        "3" | "automatic" | "auto" => "automatic".to_string(),
        other => other.to_string(),
    }
}

// ---------------------------------------------------------------------------
// 模型构建：实时 DMV 行
// ---------------------------------------------------------------------------

/// 从 `$SYSTEM.TMSCHEMA_TABLES / COLUMNS / MEASURES / RELATIONSHIPS` 的查询结果
/// 构建模型。所有行都是 DMV 的字符串化字段（见 `NexusBridge.cs` AdomdQuery）。
pub fn model_from_live_rows(
    table_rows: &[Map<String, Value>],
    column_rows: &[Map<String, Value>],
    measure_rows: &[Map<String, Value>],
    relationship_rows: &[Map<String, Value>],
) -> BpaModel {
    let mut id_to_table: HashMap<String, String> = HashMap::new();
    let mut tables: Vec<BpaTable> = Vec::new();
    let mut table_index: HashMap<String, usize> = HashMap::new();

    for row in table_rows {
        let name = field(row, &["Name", "TABLE_NAME"]).trim().to_owned();
        if name.is_empty() {
            continue;
        }
        let id = field(row, &["ID", "TableID"]).trim().to_owned();
        if !id.is_empty() {
            id_to_table.insert(id, name.clone());
        }
        if !table_index.contains_key(&name) {
            table_index.insert(name.clone(), tables.len());
            tables.push(BpaTable {
                name,
                description: field(row, &["Description"]),
                data_category: field(row, &["DataCategory"]).trim().to_owned(),
                is_hidden: field_bool(row, &["IsHidden"], false),
                columns: Vec::new(),
                measures: Vec::new(),
            });
        }
    }

    let mut col_id_to_name: HashMap<String, String> = HashMap::new();
    for row in column_rows {
        let tid = field(row, &["TableID", "TABLE_ID"]).trim().to_owned();
        let table = match id_to_table.get(&tid) {
            Some(t) => t.clone(),
            None => continue,
        };
        let name = field(
            row,
            &["ExplicitName", "InferredName", "COLUMN_NAME", "Name"],
        )
        .trim()
        .to_owned();
        if name.is_empty() {
            continue;
        }
        let col_type = field(row, &["Type"]).trim().to_owned();
        // 内部 RowNumber 列（Type=3）不参与体检。
        if col_type == "3" || name.to_ascii_lowercase().starts_with("rownumber") {
            continue;
        }
        let cid = field(row, &["ID"]).trim().to_owned();
        if !cid.is_empty() {
            col_id_to_name.insert(cid, name.clone());
        }
        let expr = field(row, &["Expression"]);
        let is_calculated = col_type == "2" || (col_type.is_empty() && !expr.trim().is_empty());
        let idx = match table_index.get(&table) {
            Some(i) => *i,
            None => continue,
        };
        tables[idx].columns.push(BpaColumn {
            name,
            data_type: normalize_data_type(&field(
                row,
                &["ExplicitDataType", "InferredDataType", "DataType"],
            )),
            description: field(row, &["Description"]),
            data_category: field(row, &["DataCategory"]).trim().to_owned(),
            is_hidden: field_bool(row, &["IsHidden"], false),
            is_key: field_bool(row, &["IsKey"], false),
            is_calculated,
            expression: expr,
            format_string: field(row, &["FormatString"]),
            summarize_by: field(row, &["SummarizeBy"]).trim().to_owned(),
        });
    }

    for row in measure_rows {
        let tid = field(row, &["TableID", "TABLE_ID"]).trim().to_owned();
        let table = match id_to_table.get(&tid) {
            Some(t) => t.clone(),
            None => continue,
        };
        let name = field(row, &["Name", "MEASURE_NAME"]).trim().to_owned();
        if name.is_empty() {
            continue;
        }
        let idx = match table_index.get(&table) {
            Some(i) => *i,
            None => continue,
        };
        tables[idx].measures.push(BpaMeasure {
            table,
            name,
            expression: field(row, &["Expression", "EXPRESSION"]),
            description: field(row, &["Description", "DESCRIPTION"]),
            format_string: field(row, &["FormatString", "FORMAT_STRING"]),
            display_folder: field(row, &["DisplayFolder", "DISPLAY_FOLDER"]),
            is_hidden: field_bool(row, &["IsHidden"], false),
        });
    }

    let mut relationships = Vec::new();
    for row in relationship_rows {
        let from_tid = field(row, &["FromTableID"]).trim().to_owned();
        let to_tid = field(row, &["ToTableID"]).trim().to_owned();
        let from_table = id_to_table.get(&from_tid).cloned().unwrap_or_default();
        let to_table = id_to_table.get(&to_tid).cloned().unwrap_or_default();
        if from_table.is_empty() || to_table.is_empty() {
            continue;
        }
        let from_column = col_id_to_name
            .get(field(row, &["FromColumnID"]).trim())
            .cloned()
            .unwrap_or_default();
        let to_column = col_id_to_name
            .get(field(row, &["ToColumnID"]).trim())
            .cloned()
            .unwrap_or_default();
        relationships.push(BpaRelationship {
            name: field(row, &["Name"]).trim().to_owned(),
            from_table,
            from_column,
            to_table,
            to_column,
            from_cardinality: normalize_cardinality(&field(row, &["FromCardinality"]), "many"),
            to_cardinality: normalize_cardinality(&field(row, &["ToCardinality"]), "one"),
            cross_filter: normalize_cross_filter(&field(row, &["CrossFilteringBehavior"])),
            is_active: field_bool(row, &["IsActive"], true),
        });
    }

    BpaModel {
        tables,
        relationships,
    }
}

// ---------------------------------------------------------------------------
// 模型构建：PBIP / TMDL 扫描结果
// ---------------------------------------------------------------------------

/// 从 `pbip::scan_pbip_project` 的 JSON 结果构建模型。
pub fn model_from_pbip_scan(scan: &Value) -> BpaModel {
    let arr = |key: &str| -> Vec<Value> {
        scan.get(key)
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
    };
    let mut tables: Vec<BpaTable> = Vec::new();
    let mut table_index: HashMap<String, usize> = HashMap::new();

    for t in arr("tables_full") {
        let name = t["name"]
            .as_str()
            .unwrap_or("")
            .to_owned()
            .trim()
            .to_owned();
        if name.is_empty() || table_index.contains_key(&name) {
            continue;
        }
        table_index.insert(name.clone(), tables.len());
        tables.push(BpaTable {
            name,
            description: String::new(),
            data_category: t["dataCategory"]
                .as_str()
                .unwrap_or("")
                .to_owned()
                .trim()
                .to_owned(),
            is_hidden: t["isHidden"].as_bool().unwrap_or(false),
            columns: Vec::new(),
            measures: Vec::new(),
        });
    }

    for c in arr("columns") {
        let table = c["table"].as_str().unwrap_or("").to_owned();
        let name = c["name"]
            .as_str()
            .unwrap_or("")
            .to_owned()
            .trim()
            .to_owned();
        if name.is_empty() {
            continue;
        }
        let idx = match table_index.get(&table) {
            Some(i) => *i,
            None => continue,
        };
        let expr = c["expression"].as_str().unwrap_or("").to_owned();
        tables[idx].columns.push(BpaColumn {
            name,
            data_type: normalize_data_type(c["type"].as_str().unwrap_or("")),
            description: c["description"].as_str().unwrap_or("").to_owned(),
            data_category: c["dataCategory"]
                .as_str()
                .unwrap_or("")
                .to_owned()
                .trim()
                .to_owned(),
            is_hidden: c["isHidden"].as_bool().unwrap_or(false),
            is_key: c["isKey"].as_bool().unwrap_or(false),
            is_calculated: !expr.trim().to_owned().is_empty(),
            expression: expr,
            format_string: c["formatString"].as_str().unwrap_or("").to_owned(),
            summarize_by: c["summarizeBy"].as_str().unwrap_or("").to_owned(),
        });
    }

    for m in arr("measures") {
        let table = m["table"].as_str().unwrap_or("").to_owned();
        let name = m["name"]
            .as_str()
            .unwrap_or("")
            .to_owned()
            .trim()
            .to_owned();
        if name.is_empty() {
            continue;
        }
        let idx = match table_index.get(&table) {
            Some(i) => *i,
            None => continue,
        };
        tables[idx].measures.push(BpaMeasure {
            table,
            name,
            expression: m["expression"].as_str().unwrap_or("").to_owned(),
            description: m["description"].as_str().unwrap_or("").to_owned(),
            format_string: m["formatString"].as_str().unwrap_or("").to_owned(),
            display_folder: m["displayFolder"].as_str().unwrap_or("").to_owned(),
            is_hidden: m["isHidden"].as_bool().unwrap_or(false),
        });
    }

    let mut relationships = Vec::new();
    for r in arr("relationships") {
        let from_table = r["fromTable"].as_str().unwrap_or("").to_owned();
        let to_table = r["toTable"].as_str().unwrap_or("").to_owned();
        if from_table.is_empty() || to_table.is_empty() {
            continue;
        }
        relationships.push(BpaRelationship {
            name: r["name"].as_str().unwrap_or("").to_owned(),
            from_table,
            from_column: r["fromColumn"].as_str().unwrap_or("").to_owned(),
            to_table,
            to_column: r["toColumn"].as_str().unwrap_or("").to_owned(),
            from_cardinality: normalize_cardinality(
                r["fromCardinality"].as_str().unwrap_or(""),
                "many",
            ),
            to_cardinality: normalize_cardinality(r["toCardinality"].as_str().unwrap_or(""), "one"),
            cross_filter: normalize_cross_filter(
                r["crossFilteringBehavior"].as_str().unwrap_or(""),
            ),
            is_active: r["isActive"].as_bool().unwrap_or(true),
        });
    }

    BpaModel {
        tables,
        relationships,
    }
}

/// 读取 PBIP 项目并构建模型（不修改任何文件）。
pub fn load_pbip_model(path: &str) -> Result<BpaModel, String> {
    if path.trim().is_empty() {
        return Err(nx_err("BPA_PBIP_NO_PATH", "未配置 PBIP 项目路径"));
    }
    let scan = crate::core::pbip::scan_pbip_project(path.trim());
    if scan.get("success").and_then(Value::as_bool) != Some(true) {
        let err = scan
            .get("error")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .map(str::to_owned)
            .unwrap_or_else(|| nx_err("BPA_PBIP_READ_FAILED", "无法读取 PBIP 项目"));
        return Err(nx_errp(
            "BPA_PBIP_LOAD_FAILED",
            &[("err", err.clone())],
            format!("读取 PBIP 项目失败：{err}"),
        ));
    }
    Ok(model_from_pbip_scan(&scan))
}

// ---------------------------------------------------------------------------
// 实时模型元数据读取（DMV）
// ---------------------------------------------------------------------------

fn rows_of(res: Result<Value, String>, label: &str) -> Result<Vec<Map<String, Value>>, String> {
    let value = res.map_err(|e| {
        nx_errp(
            "BPA_META_READ_FAILED",
            &[("label", label.to_owned()), ("e", e.clone())],
            format!("读取模型元数据 {label} 失败：{e}"),
        )
    })?;
    let data = value
        .get("data")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    Ok(data
        .into_iter()
        .filter_map(|row| match row {
            Value::Object(m) => Some(m),
            _ => None,
        })
        .collect())
}

/// 通过现有 XMLA / ADOMD 通道并行查询四张 TMSCHEMA DMV，构建实时模型。
pub async fn fetch_live_model(port: u16, catalog: &str) -> Result<BpaModel, String> {
    if port == 0 {
        return Err(nx_err("BPA_XMLA_INVALID_PORT", "XMLA 端口号无效"));
    }
    if catalog.trim().is_empty() {
        return Err(nx_err("BPA_CATALOG_EMPTY", "未指定模型（catalog）"));
    }
    const TOP_N: usize = 100_000;
    let (t, c, m, r) = futures_util::future::join4(
        crate::core::xmla::execute(
            port,
            "SELECT * FROM $SYSTEM.TMSCHEMA_TABLES",
            catalog,
            TOP_N,
        ),
        crate::core::xmla::execute(
            port,
            "SELECT * FROM $SYSTEM.TMSCHEMA_COLUMNS",
            catalog,
            TOP_N,
        ),
        crate::core::xmla::execute(
            port,
            "SELECT * FROM $SYSTEM.TMSCHEMA_MEASURES",
            catalog,
            TOP_N,
        ),
        crate::core::xmla::execute(
            port,
            "SELECT * FROM $SYSTEM.TMSCHEMA_RELATIONSHIPS",
            catalog,
            TOP_N,
        ),
    )
    .await;
    let tables = rows_of(t, "TMSCHEMA_TABLES")?;
    let columns = rows_of(c, "TMSCHEMA_COLUMNS")?;
    let measures = rows_of(m, "TMSCHEMA_MEASURES")?;
    let relationships = rows_of(r, "TMSCHEMA_RELATIONSHIPS")?;
    Ok(model_from_live_rows(
        &tables,
        &columns,
        &measures,
        &relationships,
    ))
}

// ---------------------------------------------------------------------------
// DAX 文本工具：字面量掩码、除法识别与改写、归一化、跨表引用
// ---------------------------------------------------------------------------

/// 与 `expr` 字节等长的掩码：`true` 表示该字节位于字符串字面量、引号标识符
/// （`'Table'`）、方括号列名（`[Col]`）或注释内部，不参与运算符/关键字识别。
fn protected_mask(expr: &str) -> Vec<bool> {
    let bytes = expr.as_bytes();
    let n = bytes.len();
    let mut mask = vec![false; n];
    let mut i = 0;
    while i < n {
        let b = bytes[i];
        if b == b'"' || b == b'\'' {
            let start = i;
            i += 1;
            while i < n {
                if bytes[i] == b {
                    if i + 1 < n && bytes[i + 1] == b {
                        i += 2;
                        continue;
                    }
                    i += 1;
                    break;
                }
                i += 1;
            }
            for m in &mut mask[start..i] {
                *m = true;
            }
            continue;
        }
        if b == b'[' {
            let start = i;
            i += 1;
            while i < n {
                if bytes[i] == b']' {
                    if i + 1 < n && bytes[i + 1] == b']' {
                        i += 2;
                        continue;
                    }
                    i += 1;
                    break;
                }
                i += 1;
            }
            let inner_end = if i > start + 1 && bytes[i - 1] == b']' {
                i - 1
            } else {
                i
            };
            for m in &mut mask[start + 1..inner_end] {
                *m = true;
            }
            continue;
        }
        if b == b'/' && i + 1 < n && bytes[i + 1] == b'/' {
            let start = i;
            while i < n && bytes[i] != b'\n' {
                i += 1;
            }
            for m in &mut mask[start..i] {
                *m = true;
            }
            continue;
        }
        if b == b'/' && i + 1 < n && bytes[i + 1] == b'*' {
            let start = i;
            i += 2;
            while i + 1 < n && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(n);
            for m in &mut mask[start..i] {
                *m = true;
            }
            continue;
        }
        i += 1;
    }
    mask
}

/// 把受保护区域替换成空格，只留可执行代码文本（用于关键字/运算符匹配）。
fn code_only(expr: &str, mask: &[bool]) -> String {
    let bytes = expr.as_bytes();
    let mut out = String::with_capacity(expr.len());
    let mut i = 0;
    while i < bytes.len() {
        if mask[i] {
            let ch = expr[i..].chars().next().unwrap();
            for _ in 0..ch.len_utf8() {
                out.push(' ');
            }
            i += ch.len_utf8();
        } else {
            let ch = expr[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

fn is_ident_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn prev_char(expr: &str, pos: usize) -> Option<(usize, char)> {
    if pos == 0 {
        return None;
    }
    expr[..pos].char_indices().next_back()
}

fn next_char(expr: &str, pos: usize) -> Option<(usize, char)> {
    expr[pos..].char_indices().next().map(|(o, c)| (pos + o, c))
}

fn skip_ws_back(expr: &str, mut pos: usize) -> usize {
    while let Some((o, c)) = prev_char(expr, pos) {
        if c.is_whitespace() {
            pos = o;
        } else {
            break;
        }
    }
    pos
}

fn skip_ws_fwd(expr: &str, mut pos: usize) -> usize {
    while let Some((o, c)) = next_char(expr, pos) {
        if c.is_whitespace() {
            pos = o + c.len_utf8();
        } else {
            break;
        }
    }
    pos
}

fn match_paren_back(expr: &str, mask: &[bool], close: usize) -> Option<usize> {
    // 从右括号前一个字符向前扫描，起始深度为 1（右括号本身已在 close 处）。
    let mut depth = 1i32;
    for (o, c) in expr[..close].char_indices().rev() {
        if mask[o] {
            continue;
        }
        match c {
            ')' => depth += 1,
            '(' => {
                depth -= 1;
                if depth == 0 {
                    return Some(o);
                }
            }
            _ => {}
        }
    }
    None
}

fn match_paren_fwd(expr: &str, mask: &[bool], open: usize) -> Option<usize> {
    let mut depth = 0i32;
    for (o, c) in expr[open..].char_indices() {
        let pos = open + o;
        if mask[pos] {
            continue;
        }
        match c {
            '(' => depth += 1,
            ')' => {
                depth -= 1;
                if depth == 0 {
                    return Some(pos);
                }
            }
            _ => {}
        }
    }
    None
}

fn match_bracket_back(expr: &str, mask: &[bool], close: usize) -> Option<usize> {
    for (o, c) in expr[..close].char_indices().rev() {
        if c == '[' && !mask[o] {
            return Some(o);
        }
    }
    None
}

fn match_bracket_fwd(expr: &str, mask: &[bool], open: usize) -> Option<usize> {
    for (o, c) in expr[open..].char_indices() {
        let pos = open + o;
        if c == ']' && !mask[pos] {
            return Some(pos);
        }
    }
    None
}

/// 从 `open_quote`（指向 `'` 或 `"`）向后找到闭合引号之后的位置（支持双写转义）。
fn consume_quoted(expr: &str, open_quote: usize) -> Option<usize> {
    let bytes = expr.as_bytes();
    let q = bytes[open_quote];
    let mut i = open_quote + 1;
    while i < bytes.len() {
        if bytes[i] == q {
            if i + 1 < bytes.len() && bytes[i + 1] == q {
                i += 2;
                continue;
            }
            return Some(i + 1);
        }
        i += 1;
    }
    None
}

/// 从 `end` 向前找 `'` 引号表名的起始位置。
fn quoted_table_start_back(expr: &str, close_quote: usize) -> Option<usize> {
    let mut p = close_quote;
    while let Some((o, c)) = prev_char(expr, p) {
        if c == '\'' {
            // 双写引号属于表名内部，继续向前找真正的起始引号。
            if let Some((po, pc)) = prev_char(expr, o) {
                if pc == '\'' {
                    p = po;
                    continue;
                }
            }
            return Some(o);
        }
        p = o;
    }
    None
}

/// 解析 `/` 左侧操作数的起始字节位置。无法识别时返回 `None`。
fn left_operand(expr: &str, mask: &[bool], op_pos: usize) -> Option<usize> {
    let end = skip_ws_back(expr, op_pos);
    let (o, c) = prev_char(expr, end)?;
    if mask[o] {
        return None;
    }
    let start = match c {
        ')' => {
            let open = match_paren_back(expr, mask, o)?;
            let before = skip_ws_back(expr, open);
            let mut s = open;
            if let Some((bo, bc)) = prev_char(expr, before) {
                if is_ident_char(bc) && !mask[bo] {
                    let mut p = before;
                    while let Some((po, pc)) = prev_char(expr, p) {
                        if is_ident_char(pc) && !mask[po] {
                            p = po;
                        } else {
                            break;
                        }
                    }
                    s = p;
                }
            }
            s
        }
        ']' => {
            let open = match_bracket_back(expr, mask, o)?;
            let before = skip_ws_back(expr, open);
            let mut s = open;
            if let Some((bo, bc)) = prev_char(expr, before) {
                if bc == '\'' {
                    if let Some(q) = quoted_table_start_back(expr, bo) {
                        s = q;
                    }
                } else if is_ident_char(bc) && !mask[bo] {
                    let mut p = before;
                    while let Some((po, pc)) = prev_char(expr, p) {
                        if is_ident_char(pc) && !mask[po] {
                            p = po;
                        } else {
                            break;
                        }
                    }
                    s = p;
                }
            }
            s
        }
        c if is_ident_char(c) => {
            let mut p = o;
            while let Some((po, pc)) = prev_char(expr, p) {
                if is_ident_char(pc) && !mask[po] {
                    p = po;
                } else {
                    break;
                }
            }
            // 小数：`1.5`（点号两侧都是数字）
            let is_digits = expr[p..end].chars().all(|ch| ch.is_ascii_digit());
            if is_digits && p > 0 {
                if let Some((dot, '.')) = prev_char(expr, p) {
                    if let Some((d, dc)) = prev_char(expr, dot) {
                        if dc.is_ascii_digit() {
                            let mut q = d;
                            while let Some((qo, qc)) = prev_char(expr, q) {
                                if qc.is_ascii_digit() {
                                    q = qo;
                                } else {
                                    break;
                                }
                            }
                            p = q;
                        }
                    }
                }
            }
            p
        }
        _ => return None,
    };
    Some(start)
}

/// 解析 `/` 右侧操作数的结束字节位置。无法识别时返回 `None`。
fn right_operand(expr: &str, mask: &[bool], op_end: usize) -> Option<usize> {
    let mut p = skip_ws_fwd(expr, op_end);
    let (o, c) = next_char(expr, p)?;
    if (c == '-' || c == '+') && !mask[o] {
        p = skip_ws_fwd(expr, o + 1);
    }
    let (o, c) = next_char(expr, p)?;
    let end = match c {
        '(' => {
            let close = match_paren_fwd(expr, mask, o)?;
            close + 1
        }
        '[' => {
            let close = match_bracket_fwd(expr, mask, o)?;
            close + 1
        }
        '\'' | '"' => {
            let mut e = consume_quoted(expr, o)?;
            if let Some((bo, '[')) = next_char(expr, e) {
                if !mask[bo] {
                    if let Some(close) = match_bracket_fwd(expr, mask, bo) {
                        e = close + 1;
                    }
                }
            }
            e
        }
        c if is_ident_char(c) => {
            let mut e = o;
            while let Some((co, cc)) = next_char(expr, e) {
                if is_ident_char(cc) && !mask[co] {
                    e = co + cc.len_utf8();
                } else {
                    break;
                }
            }
            // 小数：`1.5`
            let is_digits = expr[o..e].chars().all(|ch| ch.is_ascii_digit());
            if is_digits {
                if let Some((dot, '.')) = next_char(expr, e) {
                    if let Some((_, dc)) = next_char(expr, dot + 1) {
                        if dc.is_ascii_digit() {
                            let mut q = dot + 1;
                            while let Some((co, cc)) = next_char(expr, q) {
                                if cc.is_ascii_digit() {
                                    q = co + cc.len_utf8();
                                } else {
                                    break;
                                }
                            }
                            e = q;
                        }
                    }
                }
            }
            // `Table[Col]`
            if let Some((bo, '[')) = next_char(expr, e) {
                if !mask[bo] {
                    if let Some(close) = match_bracket_fwd(expr, mask, bo) {
                        e = close + 1;
                    }
                }
            }
            // 函数调用 `FN(...)`（允许函数名与括号之间有空白）
            let after_ws = skip_ws_fwd(expr, e);
            if let Some((po, '(')) = next_char(expr, after_ws) {
                if !mask[po] {
                    if let Some(close) = match_paren_fwd(expr, mask, po) {
                        e = close + 1;
                    }
                }
            }
            e
        }
        _ => return None,
    };
    Some(end)
}

enum RewriteStep {
    NoDivision,
    Unrewritable,
    Rewritten(String),
}

/// 改写表达式中**第一个**未被保护的真实除法（`/`，不含 `//`、`/*`、字符串、
/// 引号/方括号标识符）。`*` 左侧的乘法链会一并并入左操作数，保持 `a * b / c`
/// 的原有结合顺序。
fn rewrite_first_division(expr: &str) -> RewriteStep {
    let mask = protected_mask(expr);
    let bytes = expr.as_bytes();
    let slash = match (0..bytes.len()).find(|&i| bytes[i] == b'/' && !mask[i]) {
        Some(p) => p,
        None => return RewriteStep::NoDivision,
    };
    let mut left_start = match left_operand(expr, &mask, slash) {
        Some(v) => v,
        None => return RewriteStep::Unrewritable,
    };
    // 同优先级：把 `a * b / c` 的左操作数扩展到整条乘法链。
    loop {
        let before = skip_ws_back(expr, left_start);
        match prev_char(expr, before) {
            Some((o, '*')) if !mask[o] => match left_operand(expr, &mask, o) {
                Some(prev) => left_start = prev,
                None => return RewriteStep::Unrewritable,
            },
            _ => break,
        }
    }
    let right_end = match right_operand(expr, &mask, slash + 1) {
        Some(v) => v,
        None => return RewriteStep::Unrewritable,
    };
    let left = expr[left_start..slash].trim();
    let right = expr[slash + 1..right_end].trim();
    if left.is_empty() || right.is_empty() {
        return RewriteStep::Unrewritable;
    }
    RewriteStep::Rewritten(format!(
        "{}DIVIDE({}, {}){}",
        &expr[..left_start],
        left,
        right,
        &expr[right_end..]
    ))
}

/// 除法识别与改写结果。
pub struct DivisionRewrite {
    /// 表达式中是否存在真实的 `/` 除法。
    pub found: bool,
    /// 全部除法都能安全改写时为 `Some(改写后的表达式)`；只要有一处无法识别
    /// 操作数边界就整体不改，返回 `None`。
    pub rewritten: Option<String>,
}

/// 把表达式中所有真实除法改写为 `DIVIDE(被除数, 除数)`。幂等：改写结果不再含 `/`。
pub fn rewrite_division(expr: &str) -> DivisionRewrite {
    let mut current = expr.to_string();
    let mut found = false;
    for _ in 0..128 {
        match rewrite_first_division(&current) {
            RewriteStep::NoDivision => {
                return DivisionRewrite {
                    found,
                    rewritten: if found { Some(current) } else { None },
                }
            }
            RewriteStep::Unrewritable => {
                return DivisionRewrite {
                    found: true,
                    rewritten: None,
                }
            }
            RewriteStep::Rewritten(next) => {
                found = true;
                current = next;
            }
        }
    }
    DivisionRewrite {
        found: true,
        rewritten: None,
    }
}

fn has_division(expr: &str) -> bool {
    let mask = protected_mask(expr);
    expr.as_bytes()
        .iter()
        .enumerate()
        .any(|(i, b)| *b == b'/' && !mask[i])
}

/// 重复度量值比较用的归一化：去注释、去空白、代码与标识符转小写，
/// 字符串字面量保持原样（大小写敏感）。
fn normalize_dax(expr: &str) -> String {
    let bytes = expr.as_bytes();
    let n = bytes.len();
    let mut out = String::new();
    let mut i = 0;
    while i < n {
        let b = bytes[i];
        if b == b'/' && i + 1 < n && bytes[i + 1] == b'/' {
            while i < n && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if b == b'/' && i + 1 < n && bytes[i + 1] == b'*' {
            i += 2;
            while i + 1 < n && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(n);
            continue;
        }
        if b == b'"' {
            let start = i;
            i += 1;
            while i < n {
                if bytes[i] == b'"' {
                    if i + 1 < n && bytes[i + 1] == b'"' {
                        i += 2;
                        continue;
                    }
                    i += 1;
                    break;
                }
                i += 1;
            }
            out.push_str(&expr[start..i]);
            continue;
        }
        if b == b'\'' || b == b'[' {
            let close = if b == b'\'' { b'\'' } else { b']' };
            let start = i;
            i += 1;
            let mut closed = false;
            while i < n {
                if bytes[i] == close {
                    if i + 1 < n && bytes[i + 1] == close {
                        i += 2;
                        continue;
                    }
                    i += 1;
                    closed = true;
                    break;
                }
                i += 1;
            }
            let inner_end = if closed { i - 1 } else { i };
            out.push(if b == b'\'' { '\'' } else { '[' });
            for c in expr[start + 1..inner_end].chars() {
                if !c.is_whitespace() {
                    out.extend(c.to_lowercase());
                }
            }
            out.push(if b == b'\'' { '\'' } else { ']' });
            continue;
        }
        let ch = expr[i..].chars().next().unwrap();
        if !ch.is_whitespace() {
            out.extend(ch.to_lowercase());
        }
        i += ch.len_utf8();
    }
    out
}

/// 找出表达式中引用的其他表列（`'Table'[Col]` / `Table[Col]` 形式的表名）。
fn table_qualified_refs(expr: &str) -> Vec<String> {
    let mask = protected_mask(expr);
    let bytes = expr.as_bytes();
    let mut refs = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'[' && !mask[i] {
            let mut table: Option<String> = None;
            if i > 0 {
                if let Some((po, pc)) = prev_char(expr, i) {
                    if pc == '\'' {
                        if let Some(q) = quoted_table_start_back(expr, po) {
                            table = Some(expr[q + 1..po].replace("''", "'"));
                        }
                    } else if is_ident_char(pc) && !mask[po] {
                        let mut p = i;
                        while let Some((qo, qc)) = prev_char(expr, p) {
                            if is_ident_char(qc) && !mask[qo] {
                                p = qo;
                            } else {
                                break;
                            }
                        }
                        table = Some(expr[p..i].to_owned());
                    }
                }
            }
            if let Some(t) = table {
                if !t.trim().is_empty() {
                    refs.push(t);
                }
            }
            if let Some(close) = match_bracket_fwd(expr, &mask, i) {
                i = close + 1;
            } else {
                i += 1;
            }
            continue;
        }
        i += 1;
    }
    refs
}

/// 表达式（代码部分）是否包含 RELATED / RELATEDTABLE 调用。
fn contains_related(expr: &str) -> bool {
    let mask = protected_mask(expr);
    let code = code_only(expr, &mask).to_ascii_lowercase();
    let bytes = code.as_bytes();
    let needle = b"related";
    let mut from = 0;
    while let Some(pos) = code[from..].find("related") {
        let abs = from + pos;
        let before_ok = abs == 0 || !is_ident_char(bytes[abs - 1] as char);
        let after = abs + needle.len();
        let after_ok = after >= bytes.len() || !is_ident_char(bytes[after] as char);
        if before_ok && after_ok {
            return true;
        }
        from = abs + needle.len();
    }
    false
}

// ---------------------------------------------------------------------------
// 规则实现
// ---------------------------------------------------------------------------

fn finding(
    rule_id: &str,
    severity: &str,
    object_type: &str,
    table: &str,
    object: &str,
    message: String,
) -> Finding {
    Finding {
        rule_id: rule_id.to_string(),
        severity: severity.to_string(),
        object_type: object_type.to_string(),
        table: table.to_string(),
        object: object.to_string(),
        message,
        fixable: false,
        fix: None,
    }
}

fn rel_display(r: &BpaRelationship) -> String {
    format!(
        "{}[{}] → {}[{}]",
        r.from_table, r.from_column, r.to_table, r.to_column
    )
}

fn is_marked_date_table(t: &BpaTable) -> bool {
    t.data_category.trim().eq_ignore_ascii_case("time")
}

// i18n-exempt-begin: 中文模型命名启发式关键字表（内部匹配数据，不面向界面展示）
fn name_looks_like_date_table(name: &str) -> bool {
    let l = name.trim().to_lowercase();
    let markers = [
        "date",
        "calendar",
        "日期",
        "日历",
        "时间表",
        "dimdate",
        "dim_date",
        "dim date",
    ];
    markers.iter().any(|k| l.contains(k))
}

fn name_looks_like_date_column(name: &str) -> bool {
    let l = name.trim().to_lowercase();
    if l.contains("日期") {
        return true;
    }
    l.split(|c: char| !c.is_alphanumeric()).any(|w| {
        matches!(
            w,
            "date" | "dates" | "datekey" | "calendardate" | "date_key" | "calendardatekey"
        )
    })
}

/// 判断表是否像日期表（未标记时返回作为依据的日期列名）。
fn date_table_candidate(t: &BpaTable) -> Option<String> {
    if t.is_hidden || is_marked_date_table(t) {
        return None;
    }
    let date_cols: Vec<&BpaColumn> = t
        .columns
        .iter()
        .filter(|c| !c.is_hidden && c.data_type == "datetime")
        .collect();
    if date_cols.is_empty() {
        return None;
    }
    if let Some(c) = date_cols
        .iter()
        .find(|c| name_looks_like_date_column(&c.name))
    {
        return Some(c.name.clone());
    }
    if name_looks_like_date_table(&t.name) {
        return Some(date_cols[0].name.clone());
    }
    let calendar_parts = t
        .columns
        .iter()
        .filter(|c| {
            let l = c.name.trim().to_lowercase();
            matches!(
                l.as_str(),
                "year"
                    | "年"
                    | "年份"
                    | "month"
                    | "月"
                    | "月份"
                    | "quarter"
                    | "季度"
                    | "week"
                    | "周"
                    | "monthnumber"
                    | "month number"
                    | "quarternumber"
                    | "quarter number"
                    | "yearnumber"
                    | "year number"
                    | "monthno"
                    | "monthname"
                    | "month name"
                    | "quarterofyear"
            )
        })
        .count();
    if calendar_parts >= 2 {
        return Some(date_cols[0].name.clone());
    }
    None
}
// i18n-exempt-end

fn has_ascii_alpha(s: &str) -> bool {
    s.chars().any(|c| c.is_ascii_alphabetic())
}

fn has_upper(s: &str) -> bool {
    s.chars().any(|c| c.is_ascii_uppercase())
}

/// 名称分词：按非字母数字切分，同时在 camelCase 边界切分（TotalSales → total / sales）。
fn name_tokens(name: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut prev_lower = false;
    for c in name.chars() {
        if !c.is_alphanumeric() {
            if !cur.is_empty() {
                out.push(cur.to_lowercase());
                cur.clear();
            }
            prev_lower = false;
            continue;
        }
        if c.is_ascii_uppercase() && prev_lower && !cur.is_empty() {
            out.push(cur.to_lowercase());
            cur.clear();
        }
        cur.push(c);
        prev_lower = c.is_ascii_lowercase() || c.is_ascii_digit();
    }
    if !cur.is_empty() {
        out.push(cur.to_lowercase());
    }
    out
}

fn has_marker(text: &str, markers: &[&str]) -> bool {
    let tokens = name_tokens(text);
    let lower = text.to_lowercase();
    markers.iter().any(|k| {
        if k.chars().any(|c| !c.is_ascii()) {
            lower.contains(k)
        } else {
            tokens.iter().any(|t| t == k)
        }
    })
}

/// 为缺少格式字符串的度量值给出建议格式（启发式；用户确认后才会写入）。
// i18n-exempt-begin: 中文度量值命名启发式关键字表（内部匹配数据，不面向界面展示）
pub fn suggest_format_string(m: &BpaMeasure) -> String {
    let name = m.name.to_lowercase();
    let expr = m.expression.to_lowercase();
    let pct_markers = [
        "%",
        "率",
        "占比",
        "比例",
        "百分比",
        "percent",
        "pct",
        "ratio",
        "rate",
        "share",
        "margin",
    ];
    if name.contains('%') || expr.contains('%') || has_marker(&name, &pct_markers) {
        return "0.00%".to_string();
    }
    let money_markers = [
        "金额",
        "销售额",
        "收入",
        "成本",
        "费用",
        "利润",
        "价格",
        "amount",
        "sales",
        "revenue",
        "cost",
        "price",
        "profit",
        "income",
    ];
    if has_marker(&name, &money_markers) {
        return "#,0.00".to_string();
    }
    "#,0".to_string()
}
// i18n-exempt-end

fn rule_relationships(model: &BpaModel, out: &mut Vec<Finding>) {
    for r in &model.relationships {
        let disp = rel_display(r);
        if r.cross_filter == "bothDirections" {
            out.push(finding(
                "BPA-REL-BIDI",
                "warning",
                "relationship",
                &r.from_table,
                &disp,
                nx_errp(
                    "BPA_REL_BIDI",
                    &[("disp", disp.clone())],
                    format!(
                        "关系「{disp}」启用了双向交叉筛选（BothDirections），可能造成筛选传播歧义与性能下降"
                    ),
                ),
            ));
        }
        if r.from_cardinality == "many" && r.to_cardinality == "many" {
            out.push(finding(
                "BPA-REL-MANY-TO-MANY",
                "warning",
                "relationship",
                &r.from_table,
                &disp,
                nx_errp(
                    "BPA_REL_MANY_TO_MANY",
                    &[("disp", disp.clone())],
                    format!(
                        "关系「{disp}」是多对多（Many-to-Many）关系，可能出现聚合歧义与性能下降"
                    ),
                ),
            ));
        }
        // 两端列数据类型一致性
        let from_type = model
            .tables
            .iter()
            .find(|t| t.name == r.from_table)
            .and_then(|t| t.columns.iter().find(|c| c.name == r.from_column))
            .map(|c| c.data_type.clone())
            .unwrap_or_default();
        let to_type = model
            .tables
            .iter()
            .find(|t| t.name == r.to_table)
            .and_then(|t| t.columns.iter().find(|c| c.name == r.to_column))
            .map(|c| c.data_type.clone())
            .unwrap_or_default();
        let comparable = |t: &str| !t.is_empty() && t != "unknown" && t != "variant";
        if comparable(&from_type) && comparable(&to_type) && from_type != to_type {
            out.push(finding(
                "BPA-REL-TYPE-MISMATCH",
                "warning",
                "relationship",
                &r.from_table,
                &disp,
                nx_errp(
                    "BPA_REL_TYPE_MISMATCH",
                    &[
                        ("disp", disp.clone()),
                        ("from_table", r.from_table.clone()),
                        ("from_column", r.from_column.clone()),
                        ("from_type", from_type.clone()),
                        ("to_table", r.to_table.clone()),
                        ("to_column", r.to_column.clone()),
                        ("to_type", to_type.clone()),
                    ],
                    format!(
                        "关系「{disp}」两端列数据类型不一致：{}[{}] 为 {from_type}，{}[{}] 为 {to_type}",
                        r.from_table, r.from_column, r.to_table, r.to_column
                    ),
                ),
            ));
        }
    }
}

fn rule_orphan_tables(model: &BpaModel, out: &mut Vec<Finding>) {
    let related: std::collections::HashSet<&str> = model
        .relationships
        .iter()
        .flat_map(|r| [r.from_table.as_str(), r.to_table.as_str()])
        .collect();
    for t in &model.tables {
        if t.is_hidden || related.contains(t.name.as_str()) {
            continue;
        }
        // 没有任何列的表通常是刻意不放关系的「度量值容器」（如 _Measures），不报。
        if t.columns.is_empty() {
            continue;
        }
        out.push(finding(
            "BPA-TABLE-ORPHAN",
            "info",
            "table",
            &t.name,
            &t.name,
            nx_errp(
                "BPA_TABLE_ORPHAN",
                &[("table", t.name.clone())],
                format!("表「{}」与其他表没有任何关系（孤立表）", t.name),
            ),
        ));
    }
}

fn rule_date_tables(model: &BpaModel, out: &mut Vec<Finding>) {
    for t in &model.tables {
        if t.is_hidden {
            continue;
        }
        if is_marked_date_table(t) {
            let has_marked_key = t
                .columns
                .iter()
                .any(|c| c.is_key || c.data_category.trim().eq_ignore_ascii_case("time"));
            if !has_marked_key {
                out.push(finding(
                    "BPA-DATE-COLUMN-UNMARKED",
                    "warning",
                    "table",
                    &t.name,
                    &t.name,
                    nx_errp(
                        "BPA_DATE_COLUMN_UNMARKED",
                        &[("table", t.name.clone())],
                        format!(
                            "日期表「{}」已标记为日期表，但没有标记日期键列（isKey 或列 dataCategory: Time）",
                            t.name
                        ),
                    ),
                ));
            }
            continue;
        }
        if let Some(col) = date_table_candidate(t) {
            out.push(finding(
                "BPA-DATE-TABLE-UNMARKED",
                "warning",
                "table",
                &t.name,
                &t.name,
                nx_errp(
                    "BPA_DATE_TABLE_UNMARKED",
                    &[("table", t.name.clone()), ("col", col.clone())],
                    format!(
                        "表「{}」疑似日期表（含日期列「{}」），但未标记为日期表（dataCategory: Time）",
                        t.name, col
                    ),
                ),
            ));
        }
    }
}

fn rule_measure_hygiene(model: &BpaModel, out: &mut Vec<Finding>) {
    for t in &model.tables {
        if t.is_hidden {
            continue;
        }
        for m in &t.measures {
            if m.is_hidden {
                continue;
            }
            if m.format_string.trim().is_empty() {
                let suggested = suggest_format_string(m);
                let mut f = finding(
                    "BPA-MEASURE-FORMAT",
                    "suggestion",
                    "measure",
                    &m.table,
                    &m.name,
                    nx_errp(
                        "BPA_MEASURE_FORMAT",
                        &[("name", m.name.clone()), ("suggested", suggested.clone())],
                        format!(
                            "度量值「{}」缺少格式字符串（formatString），建议设置（如 {}）",
                            m.name, suggested
                        ),
                    ),
                );
                f.fixable = true;
                f.fix = Some(BpaFix {
                    kind: "set_format_string".to_string(),
                    table: m.table.clone(),
                    object_type: "measure".to_string(),
                    object: m.name.clone(),
                    value: suggested.clone(),
                    summary: nx_errp(
                        "BPA_FIX_SET_FORMAT_STRING",
                        &[("name", m.name.clone()), ("value", suggested.clone())],
                        format!("将度量值「{}」的格式字符串设为 {}", m.name, suggested),
                    ),
                });
                out.push(f);
            }
            if m.description.trim().is_empty() {
                out.push(finding(
                    "BPA-MEASURE-DESC",
                    "suggestion",
                    "measure",
                    &m.table,
                    &m.name,
                    nx_errp(
                        "BPA_MEASURE_DESC",
                        &[("name", m.name.clone())],
                        format!("度量值「{}」缺少描述（description）", m.name),
                    ),
                ));
            }
        }
        for c in &t.columns {
            if c.is_hidden {
                continue;
            }
            if c.description.trim().is_empty() {
                out.push(finding(
                    "BPA-COLUMN-DESC",
                    "suggestion",
                    "column",
                    &t.name,
                    &c.name,
                    nx_errp(
                        "BPA_COLUMN_DESC",
                        &[("table", t.name.clone()), ("column", c.name.clone())],
                        format!("列「{}[{}]」缺少描述（description）", t.name, c.name),
                    ),
                ));
            }
        }
    }
}

fn rule_measure_naming(model: &BpaModel, out: &mut Vec<Finding>) {
    let measures: Vec<&BpaMeasure> = model
        .tables
        .iter()
        .filter(|t| !t.is_hidden)
        .flat_map(|t| t.measures.iter())
        .filter(|m| !m.is_hidden && !m.name.trim().is_empty())
        .collect();
    let space_count = measures
        .iter()
        .filter(|m| m.name.contains(' ') && !m.name.contains('_'))
        .count();
    let under_count = measures
        .iter()
        .filter(|m| m.name.contains('_') && !m.name.contains(' '))
        .count();
    let sep_mixed = space_count > 0 && under_count > 0;
    let lower_count = measures
        .iter()
        .filter(|m| has_ascii_alpha(&m.name) && !has_upper(&m.name))
        .count();
    let upper_count = measures
        .iter()
        .filter(|m| has_ascii_alpha(&m.name) && has_upper(&m.name))
        .count();
    let case_mixed = lower_count > 0 && upper_count > 0;

    for m in &measures {
        let mut reasons: Vec<String> = Vec::new();
        let has_space = m.name.contains(' ');
        let has_under = m.name.contains('_');
        if has_space && has_under {
            reasons.push(nx_err("BPA_NAMING_MIXED_SEP", "同一名称中混用空格与下划线"));
        } else if sep_mixed && (has_space || has_under) {
            if has_space {
                reasons.push(nx_err(
                    "BPA_NAMING_SPACE_VS_UNDERSCORE",
                    "使用空格分隔，但模型内同时存在下划线分隔的度量值",
                ));
            } else {
                reasons.push(nx_err(
                    "BPA_NAMING_UNDERSCORE_VS_SPACE",
                    "使用下划线分隔，但模型内同时存在空格分隔的度量值",
                ));
            }
        }
        if case_mixed && has_ascii_alpha(&m.name) {
            if lower_count > upper_count && has_upper(&m.name) {
                reasons.push(nx_err(
                    "BPA_NAMING_UPPER_IN_LOWER",
                    "包含大写字母，但模型内多数度量值为全小写",
                ));
            } else if upper_count > lower_count && !has_upper(&m.name) {
                reasons.push(nx_err(
                    "BPA_NAMING_LOWER_IN_UPPER",
                    "全小写，但模型内多数度量值包含大写字母",
                ));
            }
        }
        if reasons.is_empty() {
            continue;
        }
        let reasons_zh: Vec<String> = reasons
            .iter()
            .map(|r| crate::core::i18n_err::strip(r))
            .collect();
        let message = if reasons.len() >= 2 {
            nx_errp(
                "BPA_MEASURE_NAMING",
                &[
                    ("name", m.name.clone()),
                    ("sep", reasons[0].clone()),
                    ("case", reasons[1].clone()),
                ],
                format!(
                    "度量值「{}」命名风格不一致：{}；{}",
                    m.name, reasons_zh[0], reasons_zh[1]
                ),
            )
        } else {
            nx_errp(
                "BPA_MEASURE_NAMING_ONE",
                &[("name", m.name.clone()), ("reason", reasons[0].clone())],
                format!("度量值「{}」命名风格不一致：{}", m.name, reasons_zh[0]),
            )
        };
        out.push(finding(
            "BPA-MEASURE-NAMING",
            "suggestion",
            "measure",
            &m.table,
            &m.name,
            message,
        ));
    }
}

fn rule_divide(model: &BpaModel, out: &mut Vec<Finding>) {
    for t in &model.tables {
        if t.is_hidden {
            continue;
        }
        for m in &t.measures {
            if m.is_hidden || m.expression.trim().is_empty() {
                continue;
            }
            let rw = rewrite_division(&m.expression);
            if !rw.found {
                continue;
            }
            let rewritten = rw.rewritten.filter(|e| e.trim() != m.expression.trim());
            let mut f = finding(
                "BPA-DAX-DIVIDE",
                "suggestion",
                "measure",
                &m.table,
                &m.name,
                nx_errp(
                    "BPA_DAX_DIVIDE",
                    &[("name", m.name.clone())],
                    format!(
                        "度量值「{}」使用 / 直接相除，建议改用 DIVIDE() 以安全处理除零与空值",
                        m.name
                    ),
                ),
            );
            if let Some(new_expr) = rewritten {
                f.fixable = true;
                f.fix = Some(BpaFix {
                    kind: "rewrite_divide".to_string(),
                    table: m.table.clone(),
                    object_type: "measure".to_string(),
                    object: m.name.clone(),
                    value: new_expr,
                    summary: nx_errp(
                        "BPA_FIX_REWRITE_DIVIDE",
                        &[("name", m.name.clone())],
                        format!("将度量值「{}」中的 / 改写为 DIVIDE()", m.name),
                    ),
                });
            }
            out.push(f);
        }
        for c in &t.columns {
            if c.is_hidden || !c.is_calculated || c.expression.trim().is_empty() {
                continue;
            }
            if !has_division(&c.expression) {
                continue;
            }
            out.push(finding(
                "BPA-DAX-DIVIDE",
                "suggestion",
                "column",
                &t.name,
                &c.name,
                nx_errp(
                    "BPA_DAX_DIVIDE_COLUMN",
                    &[("table", t.name.clone()), ("column", c.name.clone())],
                    format!(
                        "计算列「{}[{}]」使用 / 直接相除，建议改用 DIVIDE()（离线 PBIP 模式不支持自动改写计算列）",
                        t.name, c.name
                    ),
                ),
            ));
        }
    }
}

fn rule_duplicates(model: &BpaModel, out: &mut Vec<Finding>) {
    let mut groups: BTreeMap<String, Vec<&BpaMeasure>> = BTreeMap::new();
    for t in &model.tables {
        if t.is_hidden {
            continue;
        }
        for m in &t.measures {
            if m.is_hidden || m.expression.trim().is_empty() {
                continue;
            }
            let norm = normalize_dax(&m.expression);
            if norm.is_empty() {
                continue;
            }
            groups.entry(norm).or_default().push(m);
        }
    }
    for group in groups.values() {
        if group.len() < 2 {
            continue;
        }
        for (idx, m) in group.iter().enumerate() {
            let others: Vec<&BpaMeasure> = group
                .iter()
                .enumerate()
                .filter(|(i, _)| *i != idx)
                .map(|(_, o)| *o)
                .collect();
            let others_list = others
                .iter()
                .map(|o| format!("{}[{}]", o.table, o.name))
                .collect::<Vec<_>>()
                .join(", ");
            out.push(finding(
                "BPA-MEASURE-DUPLICATE",
                "suggestion",
                "measure",
                &m.table,
                &m.name,
                nx_errp(
                    "BPA_MEASURE_DUPLICATE",
                    &[("name", m.name.clone()), ("others", others_list.clone())],
                    format!(
                        "度量值「{}」与表 {others_list} 的 DAX 表达式归一化后完全相同，疑似重复",
                        m.name
                    ),
                ),
            ));
        }
    }
}

fn rule_calc_column_related(model: &BpaModel, out: &mut Vec<Finding>) {
    for t in &model.tables {
        if t.is_hidden {
            continue;
        }
        for c in &t.columns {
            if c.is_hidden || !c.is_calculated || c.expression.trim().is_empty() {
                continue;
            }
            if contains_related(&c.expression) {
                continue;
            }
            let mut others: Vec<String> = Vec::new();
            for r in table_qualified_refs(&c.expression) {
                if !r.eq_ignore_ascii_case(&t.name)
                    && !others.iter().any(|o| o.eq_ignore_ascii_case(&r))
                {
                    others.push(r);
                }
            }
            if others.is_empty() {
                continue;
            }
            let tables_list = others.join(", ");
            out.push(finding(
                "BPA-CALC-COL-RELATED",
                "suggestion",
                "column",
                &t.name,
                &c.name,
                nx_errp(
                    "BPA_CALC_COL_RELATED",
                    &[
                        ("table", t.name.clone()),
                        ("column", c.name.clone()),
                        ("tables", tables_list.clone()),
                    ],
                    format!(
                        "计算列「{}[{}]」引用了其他表 {tables_list} 的列，但表达式未使用 RELATED / RELATEDTABLE",
                        t.name, c.name
                    ),
                ),
            ));
        }
    }
}

fn severity_rank(sev: &str) -> u8 {
    match sev {
        "error" => 0,
        "warning" => 1,
        "suggestion" => 2,
        "info" => 3,
        _ => 9,
    }
}

/// 对模型运行全部规则，返回按「严重级别 → 规则 → 表 → 对象」排序的结果。
pub fn analyze(model: &BpaModel) -> Vec<Finding> {
    let mut out = Vec::new();
    rule_relationships(model, &mut out);
    rule_date_tables(model, &mut out);
    rule_orphan_tables(model, &mut out);
    rule_measure_hygiene(model, &mut out);
    rule_measure_naming(model, &mut out);
    rule_divide(model, &mut out);
    rule_duplicates(model, &mut out);
    rule_calc_column_related(model, &mut out);
    out.sort_by(|a, b| {
        severity_rank(&a.severity)
            .cmp(&severity_rank(&b.severity))
            .then_with(|| a.rule_id.cmp(&b.rule_id))
            .then_with(|| a.table.cmp(&b.table))
            .then_with(|| a.object.cmp(&b.object))
            .then_with(|| a.message.cmp(&b.message))
    });
    out
}

/// 规则目录（供前端展示/图例）。标题与说明带错误码标记，前端按语言渲染。
pub fn rule_catalog() -> Value {
    json!([
        {"id": "BPA-REL-BIDI", "severity": "warning", "fixable": false,
         "title": nx_err("BPA_RULE_REL_BIDI_TITLE", "双向关系"),
         "description": nx_err("BPA_RULE_REL_BIDI_DESC", "关系启用了双向交叉筛选（BothDirections）")},
        {"id": "BPA-REL-MANY-TO-MANY", "severity": "warning", "fixable": false,
         "title": nx_err("BPA_RULE_REL_MANY_TO_MANY_TITLE", "多对多关系"),
         "description": nx_err("BPA_RULE_REL_MANY_TO_MANY_DESC", "关系两端基数均为多（Many-to-Many）")},
        {"id": "BPA-REL-TYPE-MISMATCH", "severity": "warning", "fixable": false,
         "title": nx_err("BPA_RULE_REL_TYPE_MISMATCH_TITLE", "关系两端列数据类型不一致"),
         "description": nx_err("BPA_RULE_REL_TYPE_MISMATCH_DESC", "关系关联的两列数据类型不同")},
        {"id": "BPA-MEASURE-FORMAT", "severity": "suggestion", "fixable": true,
         "title": nx_err("BPA_RULE_MEASURE_FORMAT_TITLE", "度量值缺格式字符串"),
         "description": nx_err("BPA_RULE_MEASURE_FORMAT_DESC", "度量值未设置 formatString；可按建议值一键修复")},
        {"id": "BPA-MEASURE-DESC", "severity": "suggestion", "fixable": false,
         "title": nx_err("BPA_RULE_MEASURE_DESC_TITLE", "度量值缺描述"),
         "description": nx_err("BPA_RULE_MEASURE_DESC_DESC", "度量值未填写 description")},
        {"id": "BPA-COLUMN-DESC", "severity": "suggestion", "fixable": false,
         "title": nx_err("BPA_RULE_COLUMN_DESC_TITLE", "列缺描述"),
         "description": nx_err("BPA_RULE_COLUMN_DESC_DESC", "非隐藏列未填写 description")},
        {"id": "BPA-DATE-TABLE-UNMARKED", "severity": "warning", "fixable": false,
         "title": nx_err("BPA_RULE_DATE_TABLE_UNMARKED_TITLE", "日期表未标记"),
         "description": nx_err("BPA_RULE_DATE_TABLE_UNMARKED_DESC", "疑似日期表但未标记为日期表（dataCategory: Time）")},
        {"id": "BPA-DATE-COLUMN-UNMARKED", "severity": "warning", "fixable": false,
         "title": nx_err("BPA_RULE_DATE_COLUMN_UNMARKED_TITLE", "日期列未标记"),
         "description": nx_err("BPA_RULE_DATE_COLUMN_UNMARKED_DESC", "已标记日期表但没有标记日期键列")},
        {"id": "BPA-TABLE-ORPHAN", "severity": "info", "fixable": false,
         "title": nx_err("BPA_RULE_TABLE_ORPHAN_TITLE", "孤立表"),
         "description": nx_err("BPA_RULE_TABLE_ORPHAN_DESC", "表与其他表没有任何关系")},
        {"id": "BPA-MEASURE-NAMING", "severity": "suggestion", "fixable": false,
         "title": nx_err("BPA_RULE_MEASURE_NAMING_TITLE", "度量值命名风格不一致"),
         "description": nx_err("BPA_RULE_MEASURE_NAMING_DESC", "空格/下划线分隔或大小写风格与模型内多数度量值不一致")},
        {"id": "BPA-DAX-DIVIDE", "severity": "suggestion", "fixable": true,
         "title": nx_err("BPA_RULE_DAX_DIVIDE_TITLE", "使用 / 直接相除"),
         "description": nx_err("BPA_RULE_DAX_DIVIDE_DESC", "DAX 表达式用 / 相除而未使用 DIVIDE()；度量值可一键改写")},
        {"id": "BPA-MEASURE-DUPLICATE", "severity": "suggestion", "fixable": false,
         "title": nx_err("BPA_RULE_MEASURE_DUPLICATE_TITLE", "重复度量值"),
         "description": nx_err("BPA_RULE_MEASURE_DUPLICATE_DESC", "多个度量值的 DAX 表达式归一化后完全相同")},
        {"id": "BPA-CALC-COL-RELATED", "severity": "suggestion", "fixable": false,
         "title": nx_err("BPA_RULE_CALC_COL_RELATED_TITLE", "计算列跨表引用缺少 RELATED"),
         "description": nx_err("BPA_RULE_CALC_COL_RELATED_DESC", "计算列引用其他表的列但未使用 RELATED / RELATEDTABLE")}
    ])
}

/// 组装扫描结果 JSON（含统计、汇总、规则目录与问题列表）。
pub fn scan_result(model: &BpaModel, source: &str, label: &str) -> Value {
    let findings = analyze(model);
    let mut error = 0usize;
    let mut warning = 0usize;
    let mut suggestion = 0usize;
    let mut info = 0usize;
    let mut fixable = 0usize;
    for f in &findings {
        match f.severity.as_str() {
            "error" => error += 1,
            "warning" => warning += 1,
            "suggestion" => suggestion += 1,
            "info" => info += 1,
            _ => {}
        }
        if f.fixable {
            fixable += 1;
        }
    }
    let column_count: usize = model.tables.iter().map(|t| t.columns.len()).sum();
    let measure_count: usize = model.tables.iter().map(|t| t.measures.len()).sum();
    json!({
        "success": true,
        "source": source,
        "source_label": label,
        "stats": {
            "tables": model.tables.len(),
            "columns": column_count,
            "measures": measure_count,
            "relationships": model.relationships.len(),
        },
        "summary": {
            "total": findings.len(),
            "error": error,
            "warning": warning,
            "suggestion": suggestion,
            "info": info,
            "fixable": fixable,
        },
        "findings": serde_json::to_value(&findings).unwrap_or_else(|_| json!([])),
        "rules": rule_catalog(),
    })
}

/// 按表名 + 度量值名查找度量值（修复前校验目标存在）。
pub fn find_measure<'a>(model: &'a BpaModel, table: &str, name: &str) -> Option<&'a BpaMeasure> {
    model
        .tables
        .iter()
        .find(|t| t.name == table)
        .and_then(|t| t.measures.iter().find(|m| m.name == name))
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn map(pairs: &[(&str, &str)]) -> Map<String, Value> {
        let mut m = Map::new();
        for (k, v) in pairs {
            m.insert(k.to_string(), Value::String(v.to_string()));
        }
        m
    }

    fn sample_live() -> BpaModel {
        let tables = vec![
            map(&[("ID", "1"), ("Name", "Sales"), ("IsHidden", "False")]),
            map(&[("ID", "2"), ("Name", "Product"), ("IsHidden", "False")]),
            map(&[("ID", "3"), ("Name", "Date"), ("DataCategory", "Time")]),
            map(&[("ID", "4"), ("Name", "Orphan"), ("IsHidden", "False")]),
            map(&[("ID", "5"), ("Name", "_Measures"), ("IsHidden", "False")]),
        ];
        let columns = vec![
            map(&[
                ("ID", "10"),
                ("TableID", "1"),
                ("ExplicitName", "ProductKey"),
                ("ExplicitDataType", "Int64"),
                ("IsHidden", "False"),
                ("Type", "1"),
            ]),
            map(&[
                ("ID", "11"),
                ("TableID", "1"),
                ("ExplicitName", "Amount"),
                ("ExplicitDataType", "Double"),
                ("Description", "金额"),
                ("IsHidden", "False"),
                ("Type", "1"),
            ]),
            map(&[
                ("ID", "20"),
                ("TableID", "2"),
                ("ExplicitName", "ProductKey"),
                ("ExplicitDataType", "String"),
                ("Description", "产品键"),
                ("IsHidden", "False"),
                ("Type", "1"),
            ]),
            map(&[
                ("ID", "30"),
                ("TableID", "3"),
                ("ExplicitName", "Date"),
                ("ExplicitDataType", "DateTime"),
                ("IsKey", "True"),
                ("IsHidden", "False"),
                ("Type", "1"),
            ]),
            map(&[
                ("ID", "40"),
                ("TableID", "4"),
                ("ExplicitName", "Id"),
                ("ExplicitDataType", "Int64"),
                ("IsHidden", "False"),
                ("Type", "1"),
            ]),
        ];
        let measures = vec![
            map(&[
                ("TableID", "1"),
                ("Name", "Total Sales"),
                ("Expression", "SUM(Sales[Amount])"),
                ("IsHidden", "False"),
            ]),
            map(&[
                ("TableID", "1"),
                ("Name", "Total_Sales"),
                ("Expression", "SUM(Sales[Amount])"),
                ("IsHidden", "False"),
            ]),
            map(&[
                ("TableID", "1"),
                ("Name", "Avg Price"),
                ("Expression", "SUM(Sales[Amount]) / COUNTROWS(Sales)"),
                ("IsHidden", "False"),
            ]),
        ];
        let rels = vec![map(&[
            ("FromTableID", "1"),
            ("FromColumnID", "10"),
            ("ToTableID", "2"),
            ("ToColumnID", "20"),
            ("FromCardinality", "2"),
            ("ToCardinality", "1"),
            ("CrossFilteringBehavior", "2"),
            ("IsActive", "True"),
        ])];
        model_from_live_rows(&tables, &columns, &measures, &rels)
    }

    fn rule_ids(findings: &[Finding], rule: &str) -> Vec<String> {
        findings
            .iter()
            .filter(|f| f.rule_id == rule)
            .map(|f| f.object.clone())
            .collect()
    }

    #[test]
    fn live_rows_build_model() {
        let m = sample_live();
        assert_eq!(m.tables.len(), 5);
        assert_eq!(m.relationships.len(), 1);
        let r = &m.relationships[0];
        assert_eq!(r.from_table, "Sales");
        assert_eq!(r.from_column, "ProductKey");
        assert_eq!(r.to_table, "Product");
        assert_eq!(r.to_column, "ProductKey");
        assert_eq!(r.from_cardinality, "many");
        assert_eq!(r.to_cardinality, "one");
        assert_eq!(r.cross_filter, "bothDirections");
        let date = m.tables.iter().find(|t| t.name == "Date").unwrap();
        assert!(is_marked_date_table(date));
        assert!(date.columns[0].is_key);
        assert_eq!(date.columns[0].data_type, "datetime");
    }

    #[test]
    fn detects_bidi_and_type_mismatch() {
        let m = sample_live();
        let f = analyze(&m);
        assert_eq!(
            rule_ids(&f, "BPA-REL-BIDI"),
            vec!["Sales[ProductKey] → Product[ProductKey]"]
        );
        // Int64 vs String
        assert_eq!(rule_ids(&f, "BPA-REL-TYPE-MISMATCH").len(), 1);
        assert!(rule_ids(&f, "BPA-REL-MANY-TO-MANY").is_empty());
    }

    #[test]
    fn detects_many_to_many() {
        let mut m = sample_live();
        m.relationships[0].from_cardinality = "many".to_string();
        m.relationships[0].to_cardinality = "many".to_string();
        let f = analyze(&m);
        assert_eq!(rule_ids(&f, "BPA-REL-MANY-TO-MANY").len(), 1);
    }

    #[test]
    fn detects_orphan_tables_but_skips_measure_container() {
        let m = sample_live();
        let f = analyze(&m);
        let orphans = rule_ids(&f, "BPA-TABLE-ORPHAN");
        assert!(orphans.contains(&"Orphan".to_string()));
        assert!(orphans.contains(&"Date".to_string()));
        // 只有度量值没有列的表不报孤立
        assert!(!orphans.contains(&"_Measures".to_string()));
    }

    #[test]
    fn detects_missing_format_and_description() {
        let m = sample_live();
        let f = analyze(&m);
        let formats = rule_ids(&f, "BPA-MEASURE-FORMAT");
        assert_eq!(formats.len(), 3);
        let avg = f
            .iter()
            .find(|x| x.rule_id == "BPA-MEASURE-FORMAT" && x.object == "Avg Price")
            .unwrap();
        assert!(avg.fixable);
        assert_eq!(avg.fix.as_ref().unwrap().value, "#,0.00");
        let sales = f
            .iter()
            .find(|x| x.rule_id == "BPA-MEASURE-FORMAT" && x.object == "Total Sales")
            .unwrap();
        assert_eq!(sales.fix.as_ref().unwrap().value, "#,0.00");
        assert_eq!(rule_ids(&f, "BPA-MEASURE-DESC").len(), 3);
        // Amount / ProductKey / Id 有描述或缺少：ProductKey、Id 缺描述；Date 列缺描述
        let cols = rule_ids(&f, "BPA-COLUMN-DESC");
        assert!(cols.contains(&"ProductKey".to_string()));
        assert!(cols.contains(&"Id".to_string()));
        assert!(cols.contains(&"Date".to_string()));
        assert!(!cols.contains(&"Amount".to_string()));
    }

    #[test]
    fn suggest_format_heuristics() {
        let m = |name: &str, expr: &str| BpaMeasure {
            name: name.to_string(),
            expression: expr.to_string(),
            ..Default::default()
        };
        assert_eq!(
            suggest_format_string(&m("Sales Share", "DIVIDE([A],[B])")),
            "0.00%"
        );
        assert_eq!(
            suggest_format_string(&m("毛利率", "DIVIDE([A],[B])")),
            "0.00%"
        );
        assert_eq!(
            suggest_format_string(&m("Total Sales", "SUM(Sales[Amount])")),
            "#,0.00"
        );
        assert_eq!(
            suggest_format_string(&m("Order Count", "COUNTROWS(Sales)")),
            "#,0"
        );
        // "Generate" 不应被 rate 误判
        assert_eq!(suggest_format_string(&m("Generate Flag", "1")), "#,0");
    }

    #[test]
    fn detects_date_table_unmarked_and_column_unmarked() {
        let tables = vec![
            map(&[("ID", "1"), ("Name", "DimCalendar")]),
            map(&[
                ("ID", "2"),
                ("Name", "DateMarked"),
                ("DataCategory", "Time"),
            ]),
        ];
        let columns = vec![
            map(&[
                ("ID", "10"),
                ("TableID", "1"),
                ("ExplicitName", "Date"),
                ("ExplicitDataType", "DateTime"),
                ("IsHidden", "False"),
            ]),
            map(&[
                ("ID", "11"),
                ("TableID", "1"),
                ("ExplicitName", "Year"),
                ("ExplicitDataType", "Int64"),
            ]),
            map(&[
                ("ID", "20"),
                ("TableID", "2"),
                ("ExplicitName", "Date"),
                ("ExplicitDataType", "DateTime"),
            ]),
        ];
        let m = model_from_live_rows(&tables, &columns, &[], &[]);
        let f = analyze(&m);
        let unmarked = rule_ids(&f, "BPA-DATE-TABLE-UNMARKED");
        assert_eq!(unmarked, vec!["DimCalendar".to_string()]);
        let col_unmarked = rule_ids(&f, "BPA-DATE-COLUMN-UNMARKED");
        assert_eq!(col_unmarked, vec!["DateMarked".to_string()]);
    }

    #[test]
    fn detects_naming_inconsistency() {
        let mut model = BpaModel::default();
        model.tables.push(BpaTable {
            name: "T".to_string(),
            measures: vec![
                BpaMeasure {
                    table: "T".into(),
                    name: "Total Sales".into(),
                    format_string: "#,0".into(),
                    description: "d".into(),
                    ..Default::default()
                },
                BpaMeasure {
                    table: "T".into(),
                    name: "Total Cost".into(),
                    format_string: "#,0".into(),
                    description: "d".into(),
                    ..Default::default()
                },
                BpaMeasure {
                    table: "T".into(),
                    name: "Net_Profit".into(),
                    format_string: "#,0".into(),
                    description: "d".into(),
                    ..Default::default()
                },
                BpaMeasure {
                    table: "T".into(),
                    name: "mixed_name here".into(),
                    format_string: "#,0".into(),
                    description: "d".into(),
                    ..Default::default()
                },
            ],
            ..Default::default()
        });
        let f = analyze(&model);
        let names = rule_ids(&f, "BPA-MEASURE-NAMING");
        // 空格组与下划线组混用：空格/下划线度量值都被标记
        assert!(names.contains(&"Total Sales".to_string()));
        assert!(names.contains(&"Net_Profit".to_string()));
        assert!(names.contains(&"mixed_name here".to_string()));
    }

    #[test]
    fn detects_case_style_minority() {
        let mut model = BpaModel::default();
        model.tables.push(BpaTable {
            name: "T".to_string(),
            measures: vec![
                BpaMeasure {
                    table: "T".into(),
                    name: "sales".into(),
                    format_string: "#,0".into(),
                    description: "d".into(),
                    ..Default::default()
                },
                BpaMeasure {
                    table: "T".into(),
                    name: "cost".into(),
                    format_string: "#,0".into(),
                    description: "d".into(),
                    ..Default::default()
                },
                BpaMeasure {
                    table: "T".into(),
                    name: "Profit".into(),
                    format_string: "#,0".into(),
                    description: "d".into(),
                    ..Default::default()
                },
            ],
            ..Default::default()
        });
        let f = analyze(&model);
        let names = rule_ids(&f, "BPA-MEASURE-NAMING");
        assert_eq!(names, vec!["Profit".to_string()]);
    }

    #[test]
    fn division_rewrite_basic_and_idempotent() {
        let r = rewrite_division("SUM(Sales[Amount]) / COUNTROWS(Sales)");
        assert!(r.found);
        assert_eq!(
            r.rewritten.unwrap(),
            "DIVIDE(SUM(Sales[Amount]), COUNTROWS(Sales))"
        );
        // 已改写 → 不再命中
        let again = rewrite_division("DIVIDE(SUM(Sales[Amount]), COUNTROWS(Sales))");
        assert!(!again.found);
        assert!(again.rewritten.is_none());
    }

    #[test]
    fn division_rewrite_chains_and_precedence() {
        assert_eq!(
            rewrite_division("a / b / c").rewritten.unwrap(),
            "DIVIDE(DIVIDE(a, b), c)"
        );
        assert_eq!(
            rewrite_division("a + b / c").rewritten.unwrap(),
            "a + DIVIDE(b, c)"
        );
        assert_eq!(
            rewrite_division("a * b / c").rewritten.unwrap(),
            "DIVIDE(a * b, c)"
        );
        assert_eq!(
            rewrite_division("(a + b) / c").rewritten.unwrap(),
            "DIVIDE((a + b), c)"
        );
        assert_eq!(
            rewrite_division("-[Sales] / 2").rewritten.unwrap(),
            "-DIVIDE([Sales], 2)"
        );
        assert_eq!(
            rewrite_division("'Sales'[Amount] / 1.5").rewritten.unwrap(),
            "DIVIDE('Sales'[Amount], 1.5)"
        );
        assert_eq!(
            rewrite_division("SUM ( 'Sales'[Amount] ) / -2")
                .rewritten
                .unwrap(),
            "DIVIDE(SUM ( 'Sales'[Amount] ), -2)"
        );
    }

    #[test]
    fn division_ignores_strings_comments_and_quoted_names() {
        let expr = "\"a/b\" & [Rate / Unit] // x / y\n/* a / b */";
        let r = rewrite_division(expr);
        assert!(!r.found, "字符串、方括号列名与注释中的 / 不是除法");
        assert!(r.rewritten.is_none());
        assert!(!has_division(expr));
    }

    #[test]
    fn division_unrewritable_returns_no_rewrite() {
        // 右侧是 `b` 之后的 `*` 不属于操作数；但 `a / * b` 非法 DAX，无法识别右操作数
        let r = rewrite_division("a / * b");
        assert!(r.found);
        assert!(r.rewritten.is_none());
    }

    #[test]
    fn detects_divide_rule_with_fix() {
        let mut model = BpaModel::default();
        model.tables.push(BpaTable {
            name: "T".to_string(),
            columns: vec![BpaColumn {
                name: "Calc".into(),
                is_calculated: true,
                expression: "Sales[Amount] / 2".into(),
                ..Default::default()
            }],
            measures: vec![BpaMeasure {
                table: "T".into(),
                name: "Ratio".into(),
                expression: "SUM(T[A]) / SUM(T[B])".into(),
                format_string: "0.00%".into(),
                description: "d".into(),
                ..Default::default()
            }],
            ..Default::default()
        });
        let f = analyze(&model);
        let divide: Vec<&Finding> = f.iter().filter(|x| x.rule_id == "BPA-DAX-DIVIDE").collect();
        assert_eq!(divide.len(), 2);
        let m = divide.iter().find(|x| x.object_type == "measure").unwrap();
        assert!(m.fixable);
        assert_eq!(
            m.fix.as_ref().unwrap().value,
            "DIVIDE(SUM(T[A]), SUM(T[B]))"
        );
        let c = divide.iter().find(|x| x.object_type == "column").unwrap();
        assert!(!c.fixable);
    }

    #[test]
    fn normalize_dax_for_duplicates() {
        assert_eq!(
            normalize_dax("SUM(Sales[Amount]) // comment"),
            normalize_dax("sum( sales[amount] )")
        );
        assert_ne!(
            normalize_dax("IF(x=\"A\",1,2)"),
            normalize_dax("IF(x=\"a\",1,2)")
        );
    }

    #[test]
    fn detects_duplicate_measures() {
        let m = sample_live();
        let f = analyze(&m);
        let dups = rule_ids(&f, "BPA-MEASURE-DUPLICATE");
        assert_eq!(
            dups.len(),
            2,
            "Total Sales 与 Total_Sales 表达式相同，各报一条"
        );
        assert!(dups.contains(&"Total Sales".to_string()));
        assert!(dups.contains(&"Total_Sales".to_string()));
    }

    #[test]
    fn calc_column_related_detection() {
        let mut model = BpaModel::default();
        model.tables.push(BpaTable {
            name: "Sales".to_string(),
            columns: vec![
                BpaColumn {
                    name: "Good".into(),
                    is_calculated: true,
                    expression: "RELATED(Product[Name])".into(),
                    ..Default::default()
                },
                BpaColumn {
                    name: "Bad".into(),
                    is_calculated: true,
                    expression: "Sales[Qty] * Product[UnitPrice]".into(),
                    ..Default::default()
                },
                BpaColumn {
                    name: "Local".into(),
                    is_calculated: true,
                    expression: "Sales[Qty] * 2".into(),
                    ..Default::default()
                },
                BpaColumn {
                    name: "StringOnly".into(),
                    is_calculated: true,
                    expression: "\"Product[X]\" & Sales[Qty]".into(),
                    ..Default::default()
                },
            ],
            ..Default::default()
        });
        model.tables.push(BpaTable {
            name: "Product".to_string(),
            columns: vec![BpaColumn {
                name: "UnitPrice".into(),
                data_type: "double".into(),
                ..Default::default()
            }],
            ..Default::default()
        });
        let f = analyze(&model);
        let hits = rule_ids(&f, "BPA-CALC-COL-RELATED");
        assert_eq!(hits, vec!["Bad".to_string()]);
    }

    #[test]
    fn pbip_scan_json_builds_model_and_rules() {
        let scan = json!({
            "success": true,
            "tables_full": [
                {"name": "Sales", "isHidden": false, "dataCategory": ""},
                {"name": "Calendar", "isHidden": false, "dataCategory": ""}
            ],
            "columns": [
                {"name": "Date", "table": "Calendar", "type": "dateTime", "isHidden": false, "description": "", "dataCategory": "", "isKey": false, "expression": ""},
                {"name": "Year", "table": "Calendar", "type": "int64", "isHidden": false, "description": "", "dataCategory": "", "isKey": false, "expression": ""},
                {"name": "Amount", "table": "Sales", "type": "double", "isHidden": false, "description": "amount", "dataCategory": "", "isKey": false, "expression": ""}
            ],
            "measures": [
                {"name": "Total Sales", "table": "Sales", "expression": "SUM(Sales[Amount]) / 2", "isHidden": false, "formatString": "", "displayFolder": "", "description": ""}
            ],
            "relationships": [
                {"name": "r1", "fromTable": "Sales", "fromColumn": "Amount", "toTable": "Calendar", "toColumn": "Date",
                 "crossFilteringBehavior": "bothDirections", "fromCardinality": "many", "toCardinality": "many", "isActive": true}
            ]
        });
        let m = model_from_pbip_scan(&scan);
        assert_eq!(m.tables.len(), 2);
        assert_eq!(m.relationships[0].cross_filter, "bothDirections");
        assert_eq!(m.relationships[0].to_cardinality, "many");
        let res = scan_result(&m, "pbip", "C:/proj");
        assert_eq!(res["summary"]["total"], analyze(&m).len());
        let findings = res["findings"].as_array().unwrap();
        let ids: Vec<&str> = findings
            .iter()
            .map(|x| x["rule_id"].as_str().unwrap())
            .collect();
        assert!(ids.contains(&"BPA-REL-BIDI"));
        assert!(ids.contains(&"BPA-REL-MANY-TO-MANY"));
        assert!(ids.contains(&"BPA-REL-TYPE-MISMATCH")); // double vs dateTime
        assert!(ids.contains(&"BPA-DATE-TABLE-UNMARKED"));
        assert!(ids.contains(&"BPA-DAX-DIVIDE"));
        assert!(ids.contains(&"BPA-MEASURE-FORMAT"));
        assert!(ids.contains(&"BPA-MEASURE-DESC"));
        assert!(ids.contains(&"BPA-COLUMN-DESC"));
    }

    #[test]
    fn findings_sorted_by_severity() {
        let m = sample_live();
        let f = analyze(&m);
        let ranks: Vec<u8> = f.iter().map(|x| severity_rank(&x.severity)).collect();
        let mut sorted = ranks.clone();
        sorted.sort();
        assert_eq!(ranks, sorted);
    }

    #[test]
    fn finding_serializes_fix_and_bilingual_fields() {
        let m = sample_live();
        let f = analyze(&m);
        let v = serde_json::to_value(&f).unwrap();
        let first = &v[0];
        assert!(first.get("rule_id").is_some());
        assert!(first.get("severity").is_some());
        assert!(first.get("message").is_some());
        assert!(
            first.get("message_en").is_none(),
            "英文文案改由前端字典按错误码渲染"
        );
        let msg = first["message"].as_str().unwrap();
        let (code, _, _) = crate::core::i18n_err::parse(msg);
        assert!(code.starts_with("BPA_"), "got code: {code}");
        assert!(first.get("fixable").is_some());
        let fixable = v
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["fixable"].as_bool() == Some(true))
            .unwrap();
        assert!(fixable["fix"]["kind"].is_string());
    }
}
