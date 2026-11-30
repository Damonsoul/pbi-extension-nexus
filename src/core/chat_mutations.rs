//! 智能对话后端纯逻辑（从旧版 dax-cli 移植）。
//!
//! 覆盖四块能力：
//! - 消息编辑 fork：把原分支存进 `siblings[str(turn_idx)]`（version 0 原样保留），
//!   生成「保留 fork 点前缀 + 替换内容/附件 + 丢弃后续」的新分支，并重建 `ui`；
//! - 分支导航：在 siblings 版本间 `prev` / `next` 切换；
//! - 自动压缩：阈值判定 + 「固定前缀 / 待摘要 / 最近」三段切分 + 插入 pinned 摘要轮；
//! - 文件链接解析：从文本中识别 Windows / Unix 绝对路径，输出可 linkify 的 UTF-8 字节区间。
//!
//! 本模块只依赖 `serde_json`，不访问网络、文件系统或 Tauri，可被独立单测。
//! 接线与 `mod.rs` 注册由主 agent 负责；本文件不修改任何其它模块。

use serde_json::{json, Map, Value};

/// 永久保留的对话开头轮数（首个诉求 + 首个结论）。
pub const KEEP_FIRST: usize = 2;
/// 上下文太小时不触发自动压缩（tokens）。
pub const MIN_TOKENS: usize = 8000;
/// 至少保留的最近轮数，保证对话连续性。
pub const MIN_KEEP: usize = 4;
/// 最多保留的最近轮数。
pub const MAX_KEEP: usize = 16;
/// 摘要文本软上限（按 Unicode 字符计）。
pub const SUMMARY_SOFT_CAP: usize = 6000;
/// 阈值计算时给输出与工具定义预留的 tokens。
pub const RESERVE_TOKENS: usize = 4000;
/// 默认自动压缩比例。
pub const DEFAULT_COMPACT_RATIO: f64 = 0.80;
/// pinned 摘要轮的标记。
pub const SUMMARY_MARKER: &str = "【NEXUS_COMPACT_SUMMARY】";
/// 摘要轮之后紧跟的确认轮文本（保持 user/assistant 交替）。
pub const SUMMARY_ACK: &str = "（已阅读上文对话摘要，继续。）";

/// 一条可点击的本地文件路径。
///
/// `start` / `end` 是 **UTF-8 字节区间**（`start` 含、`end` 不含），
/// 保证 `&text[link.start..link.end] == link.path`，可直接切片做 linkify。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileLink {
    pub start: usize,
    pub end: usize,
    pub path: String,
}

/// 前端渲染「版本导航徽章」所需的数据。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SiblingsBadge {
    /// fork 点在 `turns` 中的下标（对应 `siblings` 的 key）。
    pub index: usize,
    /// 当前激活的版本下标（0-based）。
    pub active: usize,
    /// 该 fork 点的版本总数。
    pub total: usize,
}

// ---------------------------------------------------------------------------
// 内部工具
// ---------------------------------------------------------------------------

fn get_array<'a>(record: &'a Value, key: &str) -> &'a [Value] {
    record
        .get("root")
        .and_then(|r| r.get(key))
        .and_then(Value::as_array)
        .map(|a| a.as_slice())
        .unwrap_or(&[])
}

fn ensure_root_object(record: &mut Value) -> &mut Map<String, Value> {
    if !record.is_object() {
        *record = json!({});
    }
    let m = record.as_object_mut().expect("record must be an object");
    if !m.get("root").map(|v| v.is_object()).unwrap_or(false) {
        m.insert("root".to_string(), json!({}));
    }
    m.get_mut("root")
        .unwrap()
        .as_object_mut()
        .expect("root must be an object")
}

fn set_in_object_map(parent: &mut Map<String, Value>, obj_key: &str, field: &str, value: Value) {
    if !parent.get(obj_key).map(|v| v.is_object()).unwrap_or(false) {
        parent.insert(obj_key.to_string(), json!({}));
    }
    parent
        .get_mut(obj_key)
        .unwrap()
        .as_object_mut()
        .expect("target must be an object")
        .insert(field.to_string(), value);
}

fn turn_role(turn: &Value) -> &str {
    turn.get("role").and_then(Value::as_str).unwrap_or("")
}

fn turn_text(turn: &Value) -> String {
    match turn.get("content") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(parts)) => parts
            .iter()
            .filter_map(|p| {
                if let Some(s) = p.as_str() {
                    return Some(s.to_string());
                }
                p.get("text").and_then(Value::as_str).map(|s| s.to_string())
            })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

fn is_summary_turn(turn: &Value) -> bool {
    turn_role(turn) == "system" || turn_text(turn).trim_start().starts_with(SUMMARY_MARKER)
}

fn is_ack_turn(turn: &Value) -> bool {
    turn_text(turn).trim() == SUMMARY_ACK
}

/// 前端消息下标（含 system 卡片）→ turns 下标；system 条目不计入。
fn ui_index_to_turn_index(ui: &[Value], index: usize) -> Option<usize> {
    let mut cnt = 0usize;
    for k in 0..=index {
        if let Some(msg) = ui.get(k) {
            if turn_role(msg) != "system" {
                cnt += 1;
            }
        }
    }
    cnt.checked_sub(1)
}

/// 用 turns 重建 ui：保留原 ui 里的 system 卡片（压缩摘要），再拼接 turns。
fn build_ui_from_turns(turns: &[Value], old_ui: &[Value]) -> Vec<Value> {
    let mut ui: Vec<Value> = old_ui
        .iter()
        .filter(|m| m.is_object() && turn_role(m) == "system")
        .cloned()
        .collect();
    ui.extend(turns.iter().cloned());
    ui
}

// ---------------------------------------------------------------------------
// 公开 API 1：消息编辑 fork
// ---------------------------------------------------------------------------

/// 编辑第 `index` 条前端消息（必须是 user 消息），执行 fork 语义。
///
/// 返回完整的新 `record`：
/// - `siblings[str(turn_idx)]`：首次编辑时写入 version 0 = **原始完整分支**；
///   随后把新分支作为额外 version 追加（旧版在流式回复结束后才追加；纯同步版
///   无流式阶段，故在编辑时即刻追加）；
/// - `sibling_active[str(turn_idx)]`：指向刚追加的新版本；
/// - `turns` / `ui`：保留 fork 点（含被编辑 user 消息）前缀，替换 content /
///   attachments，丢弃其后的所有消息，并按 `build_ui_from_turns` 重建。
///
/// `new_attachments` 为 `None` 或 `Value::Null` 时沿用原消息附件；
/// 为数组时按给定值替换（空数组表示显式清空）；其它类型也按替换处理。
///
/// # Errors
/// - `index` 越界：`"index 越界: {index}"`
/// - 目标不是非 system 消息：`"目标非用户消息"`
/// - 目标 turn 不是 user 角色：`"只能编辑用户消息"`
pub fn edit_message(
    record: &Value,
    index: usize,
    new_content: &Value,
    new_attachments: Option<&Value>,
) -> Result<Value, String> {
    let mut out = record.clone();
    let ui = get_array(&out, "ui").to_vec();
    if index >= ui.len() {
        return Err(format!("index 越界: {}", index));
    }
    let turn_idx =
        ui_index_to_turn_index(&ui, index).ok_or_else(|| "目标非用户消息".to_string())?;
    let turns = get_array(&out, "turns").to_vec();
    if turn_idx >= turns.len() {
        return Err("目标非用户消息".to_string());
    }
    if turn_role(&turns[turn_idx]) != "user" {
        return Err("只能编辑用户消息".to_string());
    }

    let key = turn_idx.to_string();
    let mut new_turns: Vec<Value> = turns.iter().take(turn_idx + 1).cloned().collect();
    if !new_turns[turn_idx].is_object() {
        new_turns[turn_idx] = json!({ "role": "user" });
    }
    new_turns[turn_idx]["content"] = new_content.clone();

    let effective_atts = match new_attachments {
        Some(v @ Value::Array(_)) => v.clone(),
        Some(Value::Null) | None => turns[turn_idx]
            .get("attachments")
            .cloned()
            .unwrap_or_else(|| json!([])),
        Some(other) => other.clone(),
    };
    if effective_atts
        .as_array()
        .map(|a| !a.is_empty())
        .unwrap_or(false)
    {
        new_turns[turn_idx]["attachments"] = effective_atts;
    } else if let Some(obj) = new_turns[turn_idx].as_object_mut() {
        obj.remove("attachments");
    }

    let new_ui = build_ui_from_turns(&new_turns, &ui);

    {
        let root = ensure_root_object(&mut out);
        let mut versions: Vec<Value> = root
            .get("siblings")
            .and_then(Value::as_object)
            .and_then(|m| m.get(&key))
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if versions.is_empty() {
            // version 0：原样保留编辑前的完整分支。
            versions.push(json!({ "turns": turns, "ui": ui }));
        }
        let active = versions.len();
        versions.push(json!({ "turns": new_turns.clone(), "ui": new_ui.clone() }));
        set_in_object_map(root, "siblings", &key, json!(versions));
        set_in_object_map(root, "sibling_active", &key, json!(active));
        root.insert("turns".to_string(), json!(new_turns));
        root.insert("ui".to_string(), json!(new_ui));
    }

    Ok(out)
}

// ---------------------------------------------------------------------------
// 公开 API 2：分支导航
// ---------------------------------------------------------------------------

/// 在 `siblings[str(turn_idx)]` 的版本间切换。
///
/// `direction` 只接受 `"prev"` / `"next"`，其它值返回 `Err`。
/// 返回 JSON 对象：
/// ```text
/// { "record": <完整新 record>, "active": usize, "total": usize, "changed": bool }
/// ```
/// `total < 2`（没有可切换分支）时为 no-op：`changed = false`，`record` 原样返回。
/// 在边界（prev 已在 0 / next 已在末尾）时同样 `changed = false`，但仍返回成功。
pub fn navigate_message(record: &Value, index: usize, direction: &str) -> Result<Value, String> {
    let mut out = record.clone();
    let ui = get_array(&out, "ui").to_vec();
    if index >= ui.len() {
        return Err(format!("index 越界: {}", index));
    }
    let turn_idx =
        ui_index_to_turn_index(&ui, index).ok_or_else(|| "目标非用户消息".to_string())?;
    let key = turn_idx.to_string();

    let (total, active, changed) = {
        let root = ensure_root_object(&mut out);
        let versions: Vec<Value> = root
            .get("siblings")
            .and_then(Value::as_object)
            .and_then(|m| m.get(&key))
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let total = versions.len();
        let stored = root
            .get("sibling_active")
            .and_then(Value::as_object)
            .and_then(|m| m.get(&key))
            .and_then(Value::as_u64)
            .unwrap_or(0) as usize;

        if total < 2 {
            return Ok(json!({
                "record": out,
                "active": stored.min(total.saturating_sub(1)),
                "total": total,
                "changed": false,
            }));
        }

        let old = stored.min(total - 1);
        let active = match direction {
            "prev" => old.saturating_sub(1),
            "next" => (old + 1).min(total - 1),
            other => return Err(format!("未知方向: {}", other)),
        };
        let changed = active != old;

        if let Some(ver) = versions.get(active) {
            let turns = ver
                .get("turns")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let ver_ui = ver
                .get("ui")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            root.insert("turns".to_string(), json!(turns));
            root.insert("ui".to_string(), json!(ver_ui));
        }
        set_in_object_map(root, "sibling_active", &key, json!(active));
        (total, active, changed)
    };
    Ok(json!({
        "record": out,
        "active": active,
        "total": total,
        "changed": changed,
    }))
}

// ---------------------------------------------------------------------------
// 公开 API 3/4：上下文压缩
// ---------------------------------------------------------------------------

/// 把 `turns` 切成三段：`(prefix, to_summarize, recent)`。
///
/// - `prefix`：开头固定的 `KEEP_FIRST`（2）轮；若原历史首轮已是摘要轮
///   （system 或以 marker 开头的 user 轮），连同其后的 ACK 轮一起作为 pinned 前缀保留；
/// - `recent`：末尾 `keep_recent` 轮，被夹到 `[MIN_KEEP, MAX_KEEP]`，
///   且至少给 `to_summarize` 留 1 轮；
/// - `to_summarize`：中间待摘要区。
///
/// 三段按顺序拼回等于原 `turns`。轮数不足以压缩（`<= MIN_KEEP`）或
/// 无法在保留 `MIN_KEEP` 的同时留出摘要区时，返回 `(原 turns, [], [])`。
pub fn split_for_compact(
    record: &Value,
    keep_recent: usize,
) -> (Vec<Value>, Vec<Value>, Vec<Value>) {
    let turns = get_array(record, "turns").to_vec();
    let n = turns.len();
    if n <= MIN_KEEP {
        return (turns, vec![], vec![]);
    }

    let mut prefix = Vec::new();
    let mut start = 0usize;
    if is_summary_turn(&turns[0]) {
        prefix.push(turns[0].clone());
        start += 1;
        if start < n && is_ack_turn(&turns[start]) {
            prefix.push(turns[start].clone());
            start += 1;
        }
    }

    let remaining = n - start;
    let open_keep = if remaining > KEEP_FIRST + MIN_KEEP {
        KEEP_FIRST
    } else {
        0
    };
    let max_recent = remaining.saturating_sub(open_keep).saturating_sub(1).max(1);
    let keep = keep_recent.clamp(MIN_KEEP, MAX_KEEP).min(max_recent);
    if keep < MIN_KEEP {
        return (turns, vec![], vec![]);
    }

    prefix.extend_from_slice(&turns[start..start + open_keep]);
    let mid_end = n - keep;
    if mid_end < start + open_keep {
        return (turns, vec![], vec![]);
    }
    let to_summarize = turns[start + open_keep..mid_end].to_vec();
    let recent = turns[mid_end..].to_vec();
    (prefix, to_summarize, recent)
}

/// 用外部传入的摘要文本重组 `record`（纯逻辑，不生成摘要）。
///
/// 新 `turns` = `[pinned 摘要 user 轮（带 marker，`summary:true`）, ACK assistant 轮] + prefix + recent`；
/// 新 `ui` = `[system 摘要卡片] + prefix + recent`（与旧版持久化格式一致：
/// 摘要 user 轮与 ACK 只进 `turns` 供模型读取，界面上由 system 卡片呈现摘要）。
/// 摘要超过 `SUMMARY_SOFT_CAP` 字符会被截断；已带 marker 时不会重复添加。
///
/// 若切分结果为 `to_summarize` 为空（无需压缩），原样返回 `record`。
///
/// # Errors
/// 摘要文本为空（trim 后）时返回 `Err("摘要为空")`。
pub fn apply_compact(record: &Value, summary: &str, keep_recent: usize) -> Result<Value, String> {
    let (prefix, to_summarize, recent) = split_for_compact(record, keep_recent);
    if to_summarize.is_empty() {
        return Ok(record.clone());
    }

    let raw = summary.trim();
    if raw.is_empty() {
        return Err("摘要为空".to_string());
    }
    let truncated: String = raw.chars().take(SUMMARY_SOFT_CAP).collect();
    let text = if truncated.starts_with(SUMMARY_MARKER) {
        truncated
    } else {
        format!("{}\n{}", SUMMARY_MARKER, truncated)
    };

    let summary_turn = json!({
        "role": "user",
        "content": text.clone(),
        "summary": true,
    });
    let ack_turn = json!({ "role": "assistant", "content": SUMMARY_ACK });

    let mut new_turns = vec![summary_turn, ack_turn];
    new_turns.extend(prefix.iter().cloned());
    new_turns.extend(recent.iter().cloned());

    let mut new_ui = vec![json!({
        "role": "system",
        "content": text,
        "content_type": "markdown",
    })];
    new_ui.extend(prefix.iter().cloned());
    new_ui.extend(recent.iter().cloned());

    let mut out = record.clone();
    {
        let root = ensure_root_object(&mut out);
        root.insert("turns".to_string(), json!(new_turns));
        root.insert("ui".to_string(), json!(new_ui));
    }
    Ok(out)
}

// ---------------------------------------------------------------------------
// 公开 API 5：自动压缩判定
// ---------------------------------------------------------------------------

/// 纯判定：是否应触发自动压缩。
///
/// - `context_limit == 0` → false；
/// - `ratio` 非法（NaN、`<= 0` 或 `> 1`）时回落 `DEFAULT_COMPACT_RATIO = 0.80`；
/// - 阈值公式（与旧版一致）：
///   `cap = max(limit - max(int(limit*0.05), RESERVE_TOKENS), 1000)`，
///   `floor = min(MIN_TOKENS, cap)`，
///   `threshold = min(max(int(limit*ratio), floor), cap)`；
/// - `est_tokens < threshold` → false；
/// - `turns.len() <= MIN_KEEP` → false；
/// - 否则 true。`est_tokens` 由调用方给出（安全余量已计入）。
pub fn should_auto_compact(
    record: &Value,
    context_limit: usize,
    ratio: f64,
    est_tokens: usize,
) -> bool {
    if context_limit == 0 {
        return false;
    }
    let r = if !ratio.is_finite() || ratio <= 0.0 || ratio > 1.0 {
        DEFAULT_COMPACT_RATIO
    } else {
        ratio
    };
    let reserve = ((context_limit as f64) * 0.05) as usize;
    let cap = context_limit
        .saturating_sub(reserve.max(RESERVE_TOKENS))
        .max(1000);
    let floor = MIN_TOKENS.min(cap);
    let threshold = (((context_limit as f64) * r) as usize).max(floor).min(cap);
    if est_tokens < threshold {
        return false;
    }
    get_array(record, "turns").len() > MIN_KEEP
}

// ---------------------------------------------------------------------------
// 公开 API 6：文件链接解析
// ---------------------------------------------------------------------------

/// 扩展名列表（旧版 JS 正则的常用扩展名，另补本项目相关的 pbix/py 等）。
/// 匹配时长扩展名优先，避免 `markdown` 被 `md` 截断。
const EXTRA_EXTENSIONS: &[&str] = &[
    "markdown", "parquet", "sqlite", "jsonl", "ipynb", "xlsx", "docx", "pptx", "pbix", "pbip",
    "pbit", "html", "jpeg", "yaml", "toml", "json", "htm", "jpg", "xls", "doc", "ppt", "pdf",
    "csv", "txt", "png", "gif", "svg", "zip", "yml", "log", "sql", "xml", "ini", "cfg", "conf",
    "md", "py", "rs", "js", "ts", "sh", "gz", "tar", "7z", "rar", "db",
];

fn match_extension(chars: &[(usize, usize, char)], start: usize, exts: &[&str]) -> Option<usize> {
    if start >= chars.len() {
        return None;
    }
    for ext in exts {
        let ec: Vec<char> = ext.chars().collect();
        if start + ec.len() <= chars.len()
            && chars[start..start + ec.len()]
                .iter()
                .zip(ec.iter())
                .all(|(c, e)| c.2 == *e)
        {
            return Some(start + ec.len());
        }
    }
    None
}

fn is_path_char(c: char, windows: bool) -> bool {
    if c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.' || c == '/' || c == ' ' {
        return true;
    }
    // 旧版 Windows 支允许 CJK 与全/半角括号等；Unix 支也放开 CJK 以支持中文路径。
    if ('\u{4e00}'..='\u{9fa5}').contains(&c) {
        return true;
    }
    windows
        && (c == '\\'
            || c == '（'
            || c == '）'
            || c == '('
            || c == ')'
            || c == '【'
            || c == '】'
            || c == '%'
            || c == '&'
            || c == '+')
}

/// 从 `path_start` 起向后扫描，找到第一个 `.` + 合法扩展名的位置。
/// 返回 `(path_start, end_char_index)`，`end_char_index` 为开区间端点。
fn scan_path(
    chars: &[(usize, usize, char)],
    path_start: usize,
    n: usize,
    exts: &[&str],
    windows: bool,
) -> Option<(usize, usize)> {
    let mut j = path_start;
    while j < n {
        let c = chars[j].2;
        if c == '.' && j > path_start {
            if let Some(after) = match_extension(chars, j + 1, exts) {
                if windows {
                    return Some((path_start, after));
                }
                // Unix 支要求至少有「根目录 / 之后的另一段目录」：即出现 >= 2 个 '/'。
                let slashes = chars[path_start - 1..after]
                    .iter()
                    .filter(|x| x.2 == '/')
                    .count();
                if slashes >= 2 {
                    return Some((path_start, after));
                }
            }
        }
        if !is_path_char(c, windows) {
            break;
        }
        j += 1;
    }
    None
}

/// 从文本中找出绝对路径并返回 **UTF-8 字节区间**（`start` 含、`end` 不含）。
///
/// 支持：
/// - Windows：`C:\Users\x\a.pbix`、`C:/Users/x/a.md`（盘符 + `\` 或 `/`）；
/// - Unix：`/home/x/a.py`（至少一层子目录）。
///
/// 抑制 URL 误匹配：候选路径起始字符的前一个字符若为 `[\w:/.]`
/// （字母、数字、下划线、冒号、斜杠、点）则跳过——对应旧版正则的负向后顾断言。
/// 匹配区间彼此不重叠，且保证 `&text[link.start..link.end] == link.path`。
pub fn find_file_paths(text: &str) -> Vec<FileLink> {
    if text.is_empty() {
        return vec![];
    }
    let chars: Vec<(usize, usize, char)> = text
        .char_indices()
        .map(|(i, c)| (i, i + c.len_utf8(), c))
        .collect();
    let n = chars.len();
    let mut exts: Vec<&str> = EXTRA_EXTENSIONS.to_vec();
    exts.sort_by(|a, b| b.len().cmp(&a.len()));

    let mut out = Vec::new();
    let mut ci = 0usize;
    while ci < n {
        if ci > 0 {
            let prev = chars[ci - 1].2;
            if prev.is_ascii_alphanumeric()
                || prev == '_'
                || prev == ':'
                || prev == '/'
                || prev == '.'
            {
                ci += 1;
                continue;
            }
        }

        let mut matched = None;
        if ci + 2 < n
            && chars[ci].2.is_ascii_alphabetic()
            && chars[ci + 1].2 == ':'
            && (chars[ci + 2].2 == '\\' || chars[ci + 2].2 == '/')
        {
            matched = scan_path(&chars, ci + 3, n, &exts, true);
        }
        if matched.is_none() && chars[ci].2 == '/' {
            matched = scan_path(&chars, ci + 1, n, &exts, false);
        }

        if let Some((_, end)) = matched {
            let start_byte = chars[ci].0;
            let end_byte = chars[end - 1].1;
            out.push(FileLink {
                start: start_byte,
                end: end_byte,
                path: text[start_byte..end_byte].to_string(),
            });
            ci = end;
        } else {
            ci += 1;
        }
    }
    out
}

// ---------------------------------------------------------------------------
// 公开 API 7：版本导航徽章
// ---------------------------------------------------------------------------

/// 汇总 `siblings` 里每个 fork 点的版本导航徽章，按 `index` 升序返回。
/// 版本数为 0 的条目会被忽略；`active` 越界时夹到 `total - 1`。
pub fn siblings_badges(record: &Value) -> Vec<SiblingsBadge> {
    let mut out = Vec::new();
    let Some(siblings) = record
        .get("root")
        .and_then(|r| r.get("siblings"))
        .and_then(Value::as_object)
    else {
        return out;
    };
    let active_map = record
        .get("root")
        .and_then(|r| r.get("sibling_active"))
        .and_then(Value::as_object);

    for (key, versions) in siblings {
        let Ok(index) = key.parse::<usize>() else {
            continue;
        };
        let total = versions.as_array().map(|a| a.len()).unwrap_or(0);
        if total == 0 {
            continue;
        }
        let active = active_map
            .and_then(|m| m.get(key))
            .and_then(Value::as_u64)
            .unwrap_or(0) as usize;
        out.push(SiblingsBadge {
            index,
            active: active.min(total - 1),
            total,
        });
    }
    out.sort_by_key(|b| b.index);
    out
}

// ---------------------------------------------------------------------------
// 单元测试
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Value {
        json!({ "role": "user", "content": s })
    }
    fn a(s: &str) -> Value {
        json!({ "role": "assistant", "content": s })
    }
    fn make_record(turns: Vec<Value>) -> Value {
        let ui = Value::Array(turns.clone());
        json!({
            "meta": {
                "id": "test", "title": "t",
                "created_at": "2026-01-01T00:00:00Z",
                "updated_at": "2026-01-01T00:00:00Z",
                "scope": "default",
            },
            "root": {
                "turns": Value::Array(turns),
                "ui": ui,
                "children": [],
                "token_usage": null,
                "siblings": {},
                "sibling_active": {},
            },
        })
    }
    fn many_turns(n: usize) -> Vec<Value> {
        (0..n)
            .map(|i| {
                if i % 2 == 0 {
                    u(&format!("q{}", i))
                } else {
                    a(&format!("a{}", i))
                }
            })
            .collect()
    }

    // 1. 编辑 fork 保留原版本
    #[test]
    fn edit_fork_preserves_original_version() {
        let rec = make_record(vec![u("q1"), a("a1"), u("q2"), a("a2"), u("q3")]);
        let edited = edit_message(&rec, 2, &json!("q2-new"), None).unwrap();
        let versions = edited["root"]["siblings"]["2"].as_array().unwrap();
        assert_eq!(versions.len(), 2);
        assert_eq!(versions[0]["turns"][2]["content"], json!("q2"));
        assert_eq!(versions[0]["turns"].as_array().unwrap().len(), 5);
        assert_eq!(versions[1]["turns"][2]["content"], json!("q2-new"));
        assert_eq!(edited["root"]["sibling_active"]["2"], json!(1));
    }

    // 2. 编辑后丢弃后续消息
    #[test]
    fn edit_message_drops_subsequent_turns() {
        let rec = make_record(vec![u("q1"), a("a1"), u("q2"), a("a2"), u("q3")]);
        let edited = edit_message(&rec, 2, &json!("q2-new"), None).unwrap();
        let turns = edited["root"]["turns"].as_array().unwrap();
        assert_eq!(turns.len(), 3);
        assert_eq!(turns[2]["content"], json!("q2-new"));
        assert_eq!(edited["root"]["ui"].as_array().unwrap().len(), 3);
    }

    // 3. 编辑替换 content 与 attachments
    #[test]
    fn edit_message_replaces_content_and_attachments() {
        let mut rec = make_record(vec![u("q1"), a("a1"), u("q2")]);
        rec["root"]["turns"][2]["attachments"] = json!([{ "name": "old.pdf" }]);
        let edited = edit_message(
            &rec,
            2,
            &json!([{ "type": "text", "text": "multi-part" }]),
            Some(&json!([{ "name": "new.pdf" }])),
        )
        .unwrap();
        assert_eq!(
            edited["root"]["turns"][2]["content"][0]["text"],
            json!("multi-part")
        );
        assert_eq!(
            edited["root"]["turns"][2]["attachments"][0]["name"],
            json!("new.pdf")
        );
    }

    // 4. 编辑非 user 消息 / 越界报错
    #[test]
    fn edit_message_rejects_non_user_and_out_of_range() {
        let rec = make_record(vec![u("q1"), a("a1")]);
        assert!(edit_message(&rec, 1, &json!("x"), None).is_err());
        assert!(edit_message(&rec, 99, &json!("x"), None).is_err());
    }

    // 5. system 卡片不参与 turns 下标计算
    #[test]
    fn edit_message_handles_system_card_in_ui() {
        let mut rec = make_record(vec![u("q1"), a("a1")]);
        rec["root"]["ui"] = json!([
            { "role": "system", "content": "摘要" },
            { "role": "user", "content": "q1" },
            { "role": "assistant", "content": "a1" },
        ]);
        let edited = edit_message(&rec, 1, &json!("q1-new"), None).unwrap();
        assert_eq!(edited["root"]["turns"].as_array().unwrap().len(), 1);
        assert_eq!(edited["root"]["ui"][0]["role"], json!("system"));
        assert_eq!(edited["root"]["ui"][1]["content"], json!("q1-new"));
    }

    // 6. 导航 prev 切换到更旧版本
    #[test]
    fn navigate_prev_moves_to_older_version() {
        let rec = make_record(vec![u("q1"), a("a1"), u("q2")]);
        let e1 = edit_message(&rec, 2, &json!("v1"), None).unwrap();
        let e2 = edit_message(&e1, 2, &json!("v2"), None).unwrap();
        let nav = navigate_message(&e2, 2, "prev").unwrap();
        assert_eq!(nav["active"], json!(1));
        assert_eq!(nav["total"], json!(3));
        assert_eq!(nav["changed"], json!(true));
        assert_eq!(nav["record"]["root"]["turns"][2]["content"], json!("v1"));
    }

    // 7. 导航 next 边界 no-op
    #[test]
    fn navigate_next_at_boundary_is_noop() {
        let rec = make_record(vec![u("q1"), a("a1"), u("q2")]);
        let e1 = edit_message(&rec, 2, &json!("v1"), None).unwrap();
        let e2 = edit_message(&e1, 2, &json!("v2"), None).unwrap();
        let nav = navigate_message(&e2, 2, "next").unwrap();
        assert_eq!(nav["active"], json!(2));
        assert_eq!(nav["changed"], json!(false));
        assert_eq!(nav["record"]["root"]["turns"][2]["content"], json!("v2"));
    }

    // 8. 无 siblings 时导航 no-op
    #[test]
    fn navigate_without_siblings_is_noop() {
        let rec = make_record(vec![u("q1"), a("a1")]);
        let nav = navigate_message(&rec, 0, "next").unwrap();
        assert_eq!(nav["changed"], json!(false));
        assert_eq!(nav["total"], json!(0));
        assert_eq!(nav["record"]["root"]["turns"], rec["root"]["turns"]);
    }

    // 9. 非法方向报错
    #[test]
    fn navigate_rejects_unknown_direction() {
        let rec = make_record(vec![u("q1"), a("a1"), u("q2")]);
        let edited = edit_message(&rec, 2, &json!("v1"), None).unwrap();
        assert!(navigate_message(&edited, 2, "sideways").is_err());
    }

    // 10. 压缩拆分：前缀 / 待摘要 / 最近
    #[test]
    fn split_for_compact_prefix_middle_recent() {
        let rec = make_record(many_turns(10));
        let (prefix, mid, recent) = split_for_compact(&rec, 4);
        assert_eq!(prefix.len(), 2);
        assert_eq!(mid.len(), 4);
        assert_eq!(recent.len(), 4);
        assert_eq!(prefix[0]["content"], json!("q0"));
        assert_eq!(prefix[1]["content"], json!("a1"));
        assert_eq!(recent[3]["content"], json!("a9"));
        assert_eq!(prefix.len() + mid.len() + recent.len(), 10);
    }

    // 11. 轮数太少不拆分
    #[test]
    fn split_for_compact_short_conversation_noop() {
        let rec = make_record(many_turns(4));
        let (prefix, mid, recent) = split_for_compact(&rec, 4);
        assert_eq!(prefix.len(), 4);
        assert!(mid.is_empty());
        assert!(recent.is_empty());
    }

    // 12. 应用压缩后 marker / ACK / system 卡片存在
    #[test]
    fn apply_compact_inserts_marker_ack_and_system_card() {
        let rec = make_record(many_turns(10));
        let out = apply_compact(&rec, "早期对话摘要内容", 4).unwrap();
        let turns = out["root"]["turns"].as_array().unwrap();
        assert_eq!(turns.len(), 8); // 2 摘要轮 + 2 前缀 + 4 最近
        assert!(turns[0]["content"]
            .as_str()
            .unwrap()
            .starts_with(SUMMARY_MARKER));
        assert_eq!(turns[0]["summary"], json!(true));
        assert_eq!(turns[1]["content"], json!(SUMMARY_ACK));
        assert_eq!(out["root"]["ui"][0]["role"], json!("system"));
        assert!(out["root"]["ui"][0]["content"]
            .as_str()
            .unwrap()
            .contains("早期对话摘要内容"));
    }

    // 13. 已带 marker 的摘要不重复添加
    #[test]
    fn apply_compact_does_not_duplicate_marker() {
        let rec = make_record(many_turns(10));
        let text = format!("{}\n已有标记", SUMMARY_MARKER);
        let out = apply_compact(&rec, &text, 4).unwrap();
        let content = out["root"]["turns"][0]["content"].as_str().unwrap();
        assert_eq!(content.matches(SUMMARY_MARKER).count(), 1);
    }

    // 14. 空摘要报错
    #[test]
    fn apply_compact_empty_summary_errors() {
        let rec = make_record(many_turns(10));
        assert!(apply_compact(&rec, "   ", 4).is_err());
    }

    // 15. 低于阈值不触发
    #[test]
    fn should_auto_compact_below_threshold() {
        let rec = make_record(many_turns(10));
        assert!(!should_auto_compact(&rec, 100_000, 0.80, 79_999));
    }

    // 16. 达到阈值触发
    #[test]
    fn should_auto_compact_at_threshold() {
        let rec = make_record(many_turns(10));
        assert!(should_auto_compact(&rec, 100_000, 0.80, 80_000));
    }

    // 17. limit=0 / 轮数过少不触发
    #[test]
    fn should_auto_compact_limit_zero_and_few_turns() {
        let rec = make_record(many_turns(10));
        assert!(!should_auto_compact(&rec, 0, 0.80, 999_999));
        let short = make_record(many_turns(4));
        assert!(!should_auto_compact(&short, 100_000, 0.80, 999_999));
    }

    // 18. 非法 ratio 回落 0.80
    #[test]
    fn should_auto_compact_invalid_ratio_falls_back() {
        let rec = make_record(many_turns(10));
        // 若 ratio=0.0 未回落，阈值会是 8000，9000 会触发；回落 0.80 后阈值 80000，不触发。
        assert!(!should_auto_compact(&rec, 100_000, 0.0, 9_000));
        assert!(!should_auto_compact(&rec, 100_000, f64::NAN, 9_000));
        assert!(!should_auto_compact(&rec, 100_000, 1.5, 9_000));
    }

    // 19. Windows 绝对路径（含 pbix）
    #[test]
    fn find_windows_absolute_path() {
        let text = "请打开 C:\\Users\\x\\a.pbix 文件";
        let links = find_file_paths(text);
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].path, "C:\\Users\\x\\a.pbix");
        assert_eq!(&text[links[0].start..links[0].end], links[0].path);
    }

    // 20. Unix 绝对路径
    #[test]
    fn find_unix_absolute_path() {
        let text = "see /home/x/a.py now";
        let links = find_file_paths(text);
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].path, "/home/x/a.py");
        assert_eq!(&text[links[0].start..links[0].end], links[0].path);
    }

    // 21. 中文路径
    #[test]
    fn find_chinese_paths() {
        let text = "打开 C:\\用户\\报告.pdf 和 /home/用户/数据.md";
        let links = find_file_paths(text);
        assert_eq!(links.len(), 2);
        assert_eq!(links[0].path, "C:\\用户\\报告.pdf");
        assert_eq!(links[1].path, "/home/用户/数据.md");
        for link in &links {
            assert_eq!(&text[link.start..link.end], link.path);
        }
    }

    // 22. URL 不误匹配
    #[test]
    fn find_file_paths_ignores_urls() {
        let links = find_file_paths("访问 https://example.com/a.html 或 http://x.org/b.pdf");
        assert!(links.is_empty());
    }

    // 23. 相对路径 / 无目录的 Unix 路径不匹配
    #[test]
    fn find_file_paths_ignores_relative_paths() {
        let links = find_file_paths("a.txt ./b.md report.pdf C:foo.txt /a.py");
        assert!(links.is_empty());
    }

    // 24. 多个路径不重叠
    #[test]
    fn find_multiple_paths_without_overlap() {
        let text = "/tmp/a.txt and C:\\Data\\b.md";
        let links = find_file_paths(text);
        assert_eq!(links.len(), 2);
        assert!(links[0].end < links[1].start);
    }

    // 25. 版本导航徽章
    #[test]
    fn siblings_badges_reports_index_active_total() {
        let rec = make_record(vec![u("q1"), a("a1"), u("q2")]);
        let e1 = edit_message(&rec, 2, &json!("v1"), None).unwrap();
        let e2 = edit_message(&e1, 0, &json!("q1-new"), None).unwrap();
        let badges = siblings_badges(&e2);
        assert_eq!(badges.len(), 2);
        assert_eq!(badges[0].index, 0);
        assert_eq!(badges[0].total, 2);
        assert_eq!(badges[0].active, 1);
        assert_eq!(badges[1].index, 2);
        assert_eq!(badges[1].total, 2);
        assert_eq!(badges[1].active, 1);
    }
}
