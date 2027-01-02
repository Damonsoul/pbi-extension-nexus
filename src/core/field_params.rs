//! 字段参数（Field Parameters）纯逻辑：TMDL 文本解析 / 生成 / 增删改 / 引用扫描。
//!
//! 移植自 `src/dax_cli/field_params.py` 的 DAX 表构造式解析与列结构约定，
//! 但不依赖 TOM / .NET，可完全离线测试。字段参数的 TOM 本质（与原版一致）：
//!   - 一张计算表，DAX 为 `{ ("显示名", NAMEOF('表'[字段]), 序号), ... }`
//!   - 三列 CalculatedTableColumn，SourceColumn 分别为 [Value1]/[Value2]/[Value3]
//!   - 字段引用列（[Value2]）上必须挂 ParameterMetadata = {"version":3,"kind":2}

use regex::Regex;
use serde_json::{json, Map, Value};

use super::i18n_err::nx_errp;

// ── 与原版对齐的常量 ──────────────────────────────────────────────
/// 字段参数（kind=2）；kind=1 数值范围参数不在本模块支持范围内。
pub const PARAMETER_METADATA_NAME: &str = "ParameterMetadata";
pub const PARAMETER_METADATA_VALUE: &str = r#"{"version":3,"kind":2}"#;
pub const SUMMARIZATION_ANNOTATION: &str = "SummarizationSetBy";

/// Power BI 表构造式自动生成的三列 SourceColumn。
pub const SRC_DISPLAY: &str = "[Value1]";
pub const SRC_FIELD: &str = "[Value2]";
pub const SRC_ORDER: &str = "[Value3]";

// ── 字符串转义 / 还原 ─────────────────────────────────────────────
fn escape_dax_string(text: &str) -> String {
    text.replace('"', "\"\"")
}

fn unescape_dax_string(text: &str) -> String {
    text.replace("\"\"", "\"")
}

fn escape_table_name(text: &str) -> String {
    text.replace('\'', "''")
}

fn unescape_table_name(text: &str) -> String {
    text.replace("''", "'")
}

fn escape_object_name(text: &str) -> String {
    text.replace(']', "]]")
}

fn unescape_object_name(text: &str) -> String {
    text.replace("]]", "]")
}

// ── TMDL 顶层块切分 ───────────────────────────────────────────────
/// 一个顶层的 TMDL 对象块（table/measure/relationship/注释等），保留原始文本。
#[derive(Debug, Clone)]
struct Block {
    text: String,
    table_name: Option<String>,
}

/// 解析顶层的 `table 'Name' =` / `table Name =` 声明行。
fn parse_table_decl(line: &str) -> Option<String> {
    let re = Regex::new(r#"^\s*table\s+(?:'((?:[^']|'')*)'|([^\s=]+))\s*=?\s*$"#).ok()?;
    let caps = re.captures(line.trim_end_matches(['\n', '\r']))?;
    let name = caps
        .get(1)
        .map(|m| unescape_table_name(m.as_str()))
        .or_else(|| caps.get(2).map(|m| m.as_str().to_string()))?;
    if name.is_empty() {
        None
    } else {
        Some(name)
    }
}

/// 按顶层（零缩进）行切分 TMDL。缩进行归入当前块，因此块内包含该对象的完整属性。
fn parse_blocks(tmdl: &str) -> Vec<Block> {
    let text = tmdl.strip_prefix('\u{feff}').unwrap_or(tmdl);
    let mut out: Vec<Block> = Vec::new();
    let mut cur: Option<Block> = None;

    for line in text.split_inclusive('\n') {
        let bare = line.trim_end_matches(['\n', '\r']);
        let is_top = !bare.is_empty() && !bare.starts_with(char::is_whitespace);
        if is_top {
            if let Some(b) = cur.take() {
                out.push(b);
            }
            let table_name = parse_table_decl(bare);
            cur = Some(Block {
                text: line.to_string(),
                table_name,
            });
        } else if let Some(b) = cur.as_mut() {
            b.text.push_str(line);
        } else {
            cur = Some(Block {
                text: line.to_string(),
                table_name: None,
            });
        }
    }
    if let Some(b) = cur.take() {
        out.push(b);
    }
    out
}

/// 收集紧邻在目标块之前的 `///` 文档行（TMDL description）。
fn preceding_doc(blocks: &[Block], idx: usize) -> String {
    let mut lines: Vec<String> = Vec::new();
    let mut j = idx;
    while j > 0 {
        j -= 1;
        let t = blocks[j].text.trim();
        if t.is_empty() {
            continue;
        }
        if !t.lines().all(|l| l.trim_start().starts_with("///")) {
            break;
        }
        for l in t.lines() {
            lines.push(l.trim().trim_start_matches("///").trim_start().to_string());
        }
    }
    lines.reverse();
    lines.join("\n").trim().to_string()
}

/// 读取块内 `    description: ...` 形式的说明。
fn inline_description(block: &str) -> Option<String> {
    let re = Regex::new(r#"(?m)^\s{4}description:\s*(.*)$"#).ok()?;
    re.captures(block)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .filter(|s| !s.is_empty())
}

/// 读取块内第一个 `key: value` 属性（如 dataType / sourceColumn）。
fn first_property(block: &str, key: &str) -> Option<String> {
    let pat = format!(r#"(?m)^\s+{}:\s*(\S.*)$"#, regex::escape(key));
    let re = Regex::new(&pat).ok()?;
    re.captures(block)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .filter(|s| !s.is_empty())
}

/// 在 `expression =` 之后定位 DAX 表构造式 `{ ... }`，返回开/闭花括号字节位置。
/// 从 expression 之后开始找，避免把 extendedProperty 的 JSON 误当作构造式。
fn find_ctor_span(block: &str) -> Option<(usize, usize)> {
    let lower = block.to_ascii_lowercase();
    let expr_pos = lower.find("expression")?;
    let rel = block[expr_pos..].find('{')?;
    let open = expr_pos + rel;
    let bytes = block.as_bytes();
    let mut depth = 0i32;
    let mut in_str = false;
    let mut i = open;
    while i < bytes.len() {
        let c = bytes[i];
        if in_str {
            if c == b'"' {
                // DAX 字符串内的 "" 表示一个字面引号，不是字符串结束。
                if i + 1 < bytes.len() && bytes[i + 1] == b'"' {
                    i += 2;
                    continue;
                }
                in_str = false;
            }
        } else {
            match c {
                b'"' => in_str = true,
                b'{' => depth += 1,
                b'}' => {
                    depth -= 1;
                    if depth == 0 {
                        return Some((open, i));
                    }
                }
                _ => {}
            }
        }
        i += 1;
    }
    None
}

/// 从 DAX 表构造式正文解析字段条目。兼容三元组（Power BI 原生）与二元组。
fn parse_values(ctor: &str) -> Vec<Value> {
    // ("标签", NAMEOF('表'[字段]), 序号)，序号可省略；表名/字段名按 DAX 规则转义。
    let re = Regex::new(
        r#"(?is)\(\s*"(?P<label>(?:[^"]|"")*)"\s*,\s*NAMEOF\s*\(\s*(?:'(?P<table_q>(?:[^']|'')*)'|(?P<table_b>[^\s\[\]()',]+))\s*\[(?P<name>(?:[^\]]|\]\])*)\]\s*\)\s*(?:,\s*(?P<order>\d+)\s*)?\)"#,
    )
    .expect("字段参数元组正则");

    let mut items: Vec<(i64, Value)> = Vec::new();
    if re.is_match(ctor) {
        for caps in re.captures_iter(ctor) {
            let table = caps
                .name("table_q")
                .map(|m| unescape_table_name(m.as_str()))
                .or_else(|| caps.name("table_b").map(|m| m.as_str().to_string()))
                .unwrap_or_default();
            let name = caps
                .name("name")
                .map(|m| unescape_object_name(m.as_str()))
                .unwrap_or_default();
            let label = caps
                .name("label")
                .map(|m| unescape_dax_string(m.as_str()))
                .unwrap_or_default();
            let order = caps
                .name("order")
                .and_then(|m| m.as_str().parse::<i64>().ok())
                .unwrap_or(items.len() as i64);
            items.push((
                order,
                json!({"label": label, "table": table, "name": name, "type": "", "order": order}),
            ));
        }
    } else {
        // 最简单的单值行：("值")
        let plain = Regex::new(r#"(?is)\(\s*"(?P<v>(?:[^"]|"")*)"\s*\)"#).expect("单值行正则");
        for caps in plain.captures_iter(ctor) {
            let v = unescape_dax_string(caps.name("v").map(|m| m.as_str()).unwrap_or(""));
            let i = items.len() as i64;
            items.push((i, json!(v)));
        }
    }

    // 按 Power BI 中的排序号还原顺序，再重新编号（与界面一致）。
    items.sort_by_key(|(order, _)| *order);
    items
        .into_iter()
        .enumerate()
        .map(|(i, (_, mut v))| {
            if let Some(obj) = v.as_object_mut() {
                obj.insert("order".into(), json!(i));
            }
            v
        })
        .collect()
}

// ── 公开 API ──────────────────────────────────────────────────────

/// 从 TMDL 文本中解析字段参数表。
/// 每项输出 `{name, description?, dataType?, sourceColumn?, values:[...]}`；
/// values 中的字段引用项为 `{label, table, name, type, order}`。
pub fn parse_parameters(tmdl: &str) -> Result<Vec<Value>, String> {
    if tmdl.trim().is_empty() {
        return Ok(Vec::new());
    }
    let blocks = parse_blocks(tmdl);
    let meta_re = Regex::new(r#"(?is)ParameterMetadata.*?"kind"\s*:\s*2\b"#).expect("元数据正则");
    let mut out = Vec::new();

    for (idx, b) in blocks.iter().enumerate() {
        let name = match b.table_name.as_ref() {
            Some(n) => n,
            None => continue,
        };
        let has_meta = meta_re.is_match(&b.text);
        let ctor = find_ctor_span(&b.text);
        let has_ctor = ctor.is_some() && b.text.to_ascii_uppercase().contains("NAMEOF");
        if !has_meta && !has_ctor {
            continue;
        }
        if b.text.to_ascii_lowercase().contains("expression") && ctor.is_none() {
            return Err(nx_errp(
                "FP_UNBALANCED_BRACES",
                &[("name", name.clone())],
                format!("表 '{name}' 的 DAX 表构造式花括号不匹配"),
            ));
        }

        let mut obj = Map::new();
        obj.insert("name".into(), json!(name));
        let desc = preceding_doc(&blocks, idx);
        let desc = if desc.is_empty() {
            inline_description(&b.text)
        } else {
            Some(desc)
        };
        if let Some(d) = desc.filter(|s| !s.is_empty()) {
            obj.insert("description".into(), json!(d));
        }
        if let Some(dt) = first_property(&b.text, "dataType") {
            obj.insert("dataType".into(), json!(dt));
        }
        if let Some(sc) = first_property(&b.text, "sourceColumn") {
            obj.insert("sourceColumn".into(), json!(sc));
        }
        let values = match ctor {
            Some((s, e)) => parse_values(&b.text[s + 1..e]),
            None => Vec::new(),
        };
        obj.insert("values".into(), json!(values));
        out.push(Value::Object(obj));
    }
    Ok(out)
}

/// 把字段条目转成生成 TMDL 所需的信息。
/// 支持对象 `{label?, table, name, order?}`、`'表'[字段]` / `表[字段]` 简写字符串，
/// 以及普通标签字符串（生成单值行）。
fn field_from_value(v: &Value, idx: usize) -> Result<(String, String, String, i64), String> {
    if let Some(s) = v.as_str() {
        let t = s.trim();
        let re =
            Regex::new(r#"^\s*(?:'([^']*)'|([^\[\]]+))\s*\[(.+)\]\s*$"#).expect("字段简写正则");
        if let Some(c) = re.captures(t) {
            let table = c
                .get(1)
                .map(|m| m.as_str().to_string())
                .or_else(|| c.get(2).map(|m| m.as_str().trim().to_string()))
                .unwrap_or_default();
            let name = c
                .get(3)
                .map(|m| m.as_str().trim().to_string())
                .unwrap_or_default();
            return Ok((name.clone(), table, name, idx as i64));
        }
        return Ok((t.to_string(), String::new(), String::new(), idx as i64));
    }
    if let Some(o) = v.as_object() {
        let name = o
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let table = o
            .get("table")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let label = o
            .get("label")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| name.clone());
        let order = o.get("order").and_then(Value::as_i64).unwrap_or(idx as i64);
        return Ok((label, table, name, order));
    }
    Err(nx_errp(
        "FP_ENTRY_INVALID",
        &[],
        "字段条目必须是对象或字符串",
    ))
}

/// 校验字段参数表名并生成缓存文件名 `<table>.tmdl`。
///
/// 表名会直接拼进 `cache_dir/field_parameters/` 下的文件名：拒绝空名、过长、
/// 路径分隔符、`..`、控制字符、Windows 文件名非法字符与保留设备名，避免目录穿越。
pub fn parameter_file_name(table: &str) -> Result<String, String> {
    let name = table.trim();
    if name.is_empty() {
        return Err(nx_errp("FP_TABLE_NAME_EMPTY", &[], "表名不能为空"));
    }
    if name.chars().count() > 128 {
        return Err(nx_errp(
            "FP_TABLE_NAME_TOO_LONG",
            &[("name", name.chars().take(40).collect::<String>())],
            format!(
                "表名过长（最多 128 个字符）：{}",
                name.chars().take(40).collect::<String>()
            ),
        ));
    }
    let illegal = |c: char| {
        matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control()
    };
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit());
    if name == "."
        || name == ".."
        || name.contains("..")
        || name.ends_with('.')
        || name.ends_with(' ')
        || name.chars().any(illegal)
        || reserved
    {
        return Err(nx_errp(
            "FP_TABLE_NAME_INVALID",
            &[("name", name.to_string())],
            format!("表名包含非法字符或路径：{name}"),
        ));
    }
    Ok(format!("{name}.tmdl"))
}

/// 由参数对象数组生成字段参数表的 TMDL 文本。
/// 关键：字段引用列上写入 `extendedProperty ParameterMetadata`，Power BI 才会识别为字段参数。
pub fn build_parameter_tmdl(params: &[Value]) -> Result<String, String> {
    let mut blocks = Vec::new();
    for p in params {
        let name = p.get("name").and_then(Value::as_str).unwrap_or("").trim();
        if name.is_empty() {
            return Err(nx_errp("FP_NAME_EMPTY", &[], "参数名称不能为空"));
        }
        let table = escape_table_name(name);
        let field_col = escape_table_name(&format!("{name} Fields"));
        let order_col = escape_table_name(&format!("{name} Order"));
        let description = p.get("description").and_then(Value::as_str).unwrap_or("");
        let data_type = p
            .get("dataType")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or("String");
        let source_column = p
            .get("sourceColumn")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .unwrap_or(SRC_DISPLAY);

        let values = p
            .get("values")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let mut seen: Vec<(String, String)> = Vec::new();
        let mut rows: Vec<String> = Vec::new();
        for (i, v) in values.iter().enumerate() {
            let (label, tname, cname, order) = field_from_value(v, i)?;
            if tname.is_empty() || cname.is_empty() {
                rows.push(format!("(\"{}\")", escape_dax_string(&label)));
                continue;
            }
            if seen.iter().any(|(t, n)| t == &tname && n == &cname) {
                return Err(nx_errp(
                    "FP_DUPLICATE_FIELD",
                    &[("table", tname.clone()), ("column", cname.clone())],
                    format!("字段重复: '{tname}'[{cname}]"),
                ));
            }
            seen.push((tname.clone(), cname.clone()));
            rows.push(format!(
                "(\"{}\", NAMEOF('{}'[{}]), {})",
                escape_dax_string(&label),
                escape_table_name(&tname),
                escape_object_name(&cname),
                order
            ));
        }

        let mut s = String::new();
        for line in description.lines() {
            s.push_str(&format!("/// {line}\n"));
        }
        s.push_str(&format!("table '{table}' =\n"));
        s.push_str(&format!("\tcolumn '{table}' =\n"));
        s.push_str(&format!("\t\tdataType: {data_type}\n"));
        s.push_str(&format!("\t\tsourceColumn: {source_column}\n"));
        s.push_str(&format!("\t\tsortByColumn: '{order_col}'\n"));
        s.push_str("\t\tsummarizeBy: none\n");
        s.push_str("\t\tisHidden: true\n");
        s.push_str(&format!(
            "\t\tannotation {SUMMARIZATION_ANNOTATION}: Automatic\n"
        ));
        s.push_str(&format!("\tcolumn '{field_col}' =\n"));
        s.push_str("\t\tdataType: String\n");
        s.push_str(&format!("\t\tsourceColumn: {SRC_FIELD}\n"));
        s.push_str(&format!("\t\tsortByColumn: '{order_col}'\n"));
        s.push_str("\t\tsummarizeBy: none\n");
        s.push_str("\t\tisHidden: true\n");
        s.push_str(&format!(
            "\t\tannotation {SUMMARIZATION_ANNOTATION}: Automatic\n"
        ));
        s.push_str(&format!(
            "\t\textendedProperty {PARAMETER_METADATA_NAME}: {PARAMETER_METADATA_VALUE}\n"
        ));
        s.push_str(&format!("\tcolumn '{order_col}' =\n"));
        s.push_str("\t\tdataType: Int64\n");
        s.push_str(&format!("\t\tsourceColumn: {SRC_ORDER}\n"));
        s.push_str("\t\tsummarizeBy: none\n");
        s.push_str("\t\tisHidden: true\n");
        s.push_str(&format!(
            "\t\tannotation {SUMMARIZATION_ANNOTATION}: Automatic\n"
        ));
        s.push_str(&format!("\tpartition '{table}' =\n"));
        s.push_str("\t\tmode: import\n");
        s.push_str("\t\tsource =\n");
        s.push_str("\t\t\texpression =\n");
        s.push_str("\t\t\t\t{\n");
        for (i, row) in rows.iter().enumerate() {
            let comma = if i + 1 == rows.len() { "" } else { "," };
            s.push_str(&format!("\t\t\t\t\t{row}{comma}\n"));
        }
        s.push_str("\t\t\t\t}");
        blocks.push(s);
    }
    Ok(blocks.join("\n\n"))
}

/// 新增参数，或按 name（忽略大小写）更新已有参数块；其余 TMDL 原样保留。
pub fn upsert_parameter(tmdl: &str, param: &Value) -> Result<String, String> {
    let name = param
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if name.is_empty() {
        return Err(nx_errp("FP_NAME_EMPTY", &[], "参数名称不能为空"));
    }
    let new_block = build_parameter_tmdl(std::slice::from_ref(param))?;
    let mut out = String::new();
    let mut found = false;
    for b in parse_blocks(tmdl) {
        let is_target = b
            .table_name
            .as_deref()
            .map(|n| n.eq_ignore_ascii_case(name))
            .unwrap_or(false);
        if is_target {
            out.push_str(&new_block);
            found = true;
        } else {
            out.push_str(&b.text);
        }
    }
    if !found {
        if !out.is_empty() && !out.ends_with('\n') {
            out.push('\n');
        }
        if !out.is_empty() {
            out.push('\n');
        }
        out.push_str(&new_block);
    }
    Ok(out)
}

/// 按 name（忽略大小写）删除参数块；不存在时幂等返回原文。
pub fn delete_parameter(tmdl: &str, name: &str) -> Result<String, String> {
    let target = name.trim();
    if target.is_empty() {
        return Err(nx_errp("FP_NAME_EMPTY", &[], "参数名称不能为空"));
    }
    let mut out = String::new();
    for b in parse_blocks(tmdl) {
        let is_target = b
            .table_name
            .as_deref()
            .map(|n| n.eq_ignore_ascii_case(target))
            .unwrap_or(false);
        if !is_target {
            out.push_str(&b.text);
        }
    }
    Ok(out)
}

/// 静态扫描哪些 measure / column 表达式引用了该参数。
/// 返回 `{"usedBy":[{"kind","name","table"?}, ...], "count": n}`。
pub fn parameter_usage(tmdl: &str, name: &str) -> Value {
    let target = name.trim();
    let used: Vec<Value> = Vec::new();
    if target.is_empty() {
        return json!({"usedBy": used, "count": 0});
    }
    let needle_quoted = format!("'{}'", target).to_ascii_lowercase();
    let needle_bare = format!("{}[", target).to_ascii_lowercase();
    // 官方 TMDL 中 column 声明可以没有 `=`（如 `column 'Calc'`），
    // measure 也支持单行内联表达式（`measure X = SELECTEDVALUE(...)`）；
    // 因此 `=` 及其后的内联表达式均为可选，并把内联表达式计入扫描正文。
    let decl_re = Regex::new(
        r#"^(?P<indent>\s*)(?P<kind>measure|column)\s+(?:'(?P<q>(?:[^']|'')*)'|(?P<b>[^\s=\[\r\n]+))(?:\s*=\s*(?P<inline>.*))?$"#,
    )
    .expect("对象声明正则");

    let lines: Vec<&str> = tmdl.lines().collect();
    let mut current_table = String::new();
    let mut used = used;
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        if let Some(t) = parse_table_decl(line) {
            current_table = t;
        }
        if let Some(caps) = decl_re.captures(line) {
            let indent = caps.name("indent").map(|m| m.as_str().len()).unwrap_or(0);
            let kind = caps.name("kind").map(|m| m.as_str()).unwrap_or("");
            let obj_name = caps
                .name("q")
                .map(|m| unescape_table_name(m.as_str()))
                .or_else(|| caps.name("b").map(|m| m.as_str().to_string()))
                .unwrap_or_default();

            // 声明行上的内联表达式 + 缩进更深的行共同组成该对象的表达式正文。
            let mut body = caps
                .name("inline")
                .map(|m| m.as_str().trim())
                .unwrap_or_default()
                .to_string();
            let mut j = i + 1;
            while j < lines.len() {
                let l = lines[j];
                if l.trim().is_empty() {
                    body.push('\n');
                    j += 1;
                    continue;
                }
                if l.len() - l.trim_start().len() <= indent {
                    break;
                }
                body.push_str(l);
                body.push('\n');
                j += 1;
            }
            let low = body.to_ascii_lowercase();
            if low.contains(&needle_quoted) || low.contains(&needle_bare) {
                let mut o = Map::new();
                o.insert("kind".into(), json!(kind));
                o.insert("name".into(), json!(obj_name));
                if !current_table.is_empty() {
                    o.insert("table".into(), json!(current_table));
                }
                used.push(Value::Object(o));
            }
            i = j;
            continue;
        }
        i += 1;
    }
    json!({"usedBy": used, "count": used.len()})
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_param() -> Value {
        json!({
            "name": "Metric Selector",
            "description": "切换指标",
            "values": [
                {"label": "营收", "table": "Sales", "name": "Revenue", "type": "measure"},
                {"label": "利润", "table": "Sales", "name": "Profit", "type": "measure"}
            ]
        })
    }

    #[test]
    fn parse_parameters_extracts_field_items() {
        let tmdl = build_parameter_tmdl(&[sample_param()]).unwrap();
        let params = parse_parameters(&tmdl).unwrap();
        assert_eq!(params.len(), 1);
        let p = &params[0];
        assert_eq!(p["name"], "Metric Selector");
        assert_eq!(p["description"], "切换指标");
        assert_eq!(p["dataType"], "String");
        assert_eq!(p["sourceColumn"], "[Value1]");
        let values = p["values"].as_array().unwrap();
        assert_eq!(values.len(), 2);
        assert_eq!(values[0]["label"], "营收");
        assert_eq!(values[0]["table"], "Sales");
        assert_eq!(values[0]["name"], "Revenue");
        assert_eq!(values[1]["order"], 1);
    }

    #[test]
    fn build_parameter_tmdl_emits_metadata_and_tuples() {
        let tmdl = build_parameter_tmdl(&[sample_param()]).unwrap();
        assert!(tmdl.contains("table 'Metric Selector' ="));
        assert!(tmdl.contains("sourceColumn: [Value2]"));
        assert!(tmdl.contains(PARAMETER_METADATA_NAME));
        assert!(tmdl.contains(PARAMETER_METADATA_VALUE));
        assert!(tmdl.contains("(\"营收\", NAMEOF('Sales'[Revenue]), 0)"));
        assert!(tmdl.contains("(\"利润\", NAMEOF('Sales'[Profit]), 1)"));
        assert!(tmdl.contains("annotation SummarizationSetBy: Automatic"));
    }

    #[test]
    fn upsert_parameter_adds_new_and_updates_existing() {
        let base = "table 'Other' =\n    column 'Other' =\n        dataType: String\n";
        let added = upsert_parameter(base, &sample_param()).unwrap();
        assert!(added.contains("table 'Other' ="));
        assert!(added.contains("table 'Metric Selector' ="));
        assert_eq!(added.matches("table 'Metric Selector' =").count(), 1);

        let updated = json!({
            "name": "Metric Selector",
            "values": [{"label": "订单数", "table": "Sales", "name": "Orders"}]
        });
        let result = upsert_parameter(&added, &updated).unwrap();
        assert_eq!(result.matches("table 'Metric Selector' =").count(), 1);
        assert!(result.contains("NAMEOF('Sales'[Orders])"));
        assert!(!result.contains("NAMEOF('Sales'[Revenue])"));
        assert!(result.contains("table 'Other' ="));
    }

    #[test]
    fn delete_parameter_removes_only_target() {
        let base = build_parameter_tmdl(&[
            sample_param(),
            json!({"name":"Keep Me", "values":[{"label":"A","table":"T","name":"A"}]}),
        ])
        .unwrap();
        let result = delete_parameter(&base, "metric selector").unwrap();
        assert!(!result.contains("table 'Metric Selector' ="));
        assert!(result.contains("table 'Keep Me' ="));
        assert_eq!(delete_parameter(&result, "Not There").unwrap(), result);
    }

    #[test]
    fn parameter_usage_scans_measures_and_columns() {
        let tmdl = r#"table 'Metric Selector' =
    column 'Metric Selector' =
        sourceColumn: [Value1]
    partition 'Metric Selector' =
        source =
            expression = { ("营收", NAMEOF('Sales'[Revenue]), 0) }

table 'Sales' =
    measure 'Selected Metric' =
        expression = SELECTEDVALUE('Metric Selector'[Metric Selector])
    column 'Plain' =
        dataType: String
        expression = "just text"
"#;
        let usage = parameter_usage(tmdl, "Metric Selector");
        assert_eq!(usage["count"], 1);
        let arr = usage["usedBy"].as_array().unwrap();
        assert_eq!(arr[0]["kind"], "measure");
        assert_eq!(arr[0]["name"], "Selected Metric");
        assert_eq!(arr[0]["table"], "Sales");
        assert_eq!(parameter_usage(tmdl, "No Such Param")["count"], 0);
    }

    #[test]
    fn parameter_usage_scans_inline_measures_and_official_columns() {
        let tmdl = concat!(
            "table 'Metric Selector' =\n",
            "\tcolumn 'Metric Selector' =\n",
            "\t\tsourceColumn: [Value1]\n",
            "\tpartition 'Metric Selector' =\n",
            "\t\tsource =\n",
            "\t\t\texpression = { (\"营收\", NAMEOF('Sales'[Revenue]), 0) }\n",
            "\ntable 'Sales' =\n",
            "\tmeasure 'Inline' = SELECTEDVALUE('Metric Selector'[Metric Selector])\n",
            "\tcolumn 'Calc' =\n",
            "\t\tdataType: String\n",
            "\t\texpression = SELECTEDVALUE('Metric Selector'[Metric Selector])\n",
        );
        let usage = parameter_usage(tmdl, "Metric Selector");
        assert_eq!(usage["count"], 2, "unexpected: {usage}");
        let arr = usage["usedBy"].as_array().unwrap();
        assert_eq!(arr[0]["kind"], "measure");
        assert_eq!(arr[0]["name"], "Inline");
        assert_eq!(arr[1]["kind"], "column");
        assert_eq!(arr[1]["name"], "Calc");
    }

    #[test]
    fn roundtrip_parse_build_preserves_values() {
        let original = sample_param();
        let tmdl = build_parameter_tmdl(std::slice::from_ref(&original)).unwrap();
        let parsed = parse_parameters(&tmdl).unwrap();
        let rebuilt = build_parameter_tmdl(&parsed).unwrap();
        let parsed2 = parse_parameters(&rebuilt).unwrap();
        assert_eq!(parsed[0]["values"], parsed2[0]["values"]);
    }

    #[test]
    fn escape_helpers_handle_dax_quoting() {
        assert_eq!(escape_dax_string("a\"b"), "a\"\"b");
        assert_eq!(unescape_dax_string("a\"\"b"), "a\"b");
        assert_eq!(escape_table_name("O'Brien"), "O''Brien");
        assert_eq!(unescape_table_name("O''Brien"), "O'Brien");
        assert_eq!(escape_object_name("a]b"), "a]]b");
        assert_eq!(unescape_object_name("a]]b"), "a]b");
    }

    #[test]
    fn parameter_file_name_accepts_normal_and_chinese_names() {
        assert_eq!(
            parameter_file_name("Metric Selector").unwrap(),
            "Metric Selector.tmdl"
        );
        assert_eq!(
            parameter_file_name(" 指标选择器 ").unwrap(),
            "指标选择器.tmdl"
        );
    }

    #[test]
    fn parameter_file_name_rejects_path_traversal_and_invalid_names() {
        for bad in [
            "",
            "   ",
            "..",
            "../evil",
            "..\\evil",
            "a/b",
            "a\\b",
            "C:evil",
            "NUL",
            "con.tmdl",
            "trailing.",
            "a*b",
            "a?b",
            "a<b",
            "line\nbreak",
        ] {
            assert!(parameter_file_name(bad).is_err(), "应拒绝非法表名: {bad:?}");
        }
        let long = "表".repeat(129);
        assert!(parameter_file_name(&long).is_err());
    }
}
