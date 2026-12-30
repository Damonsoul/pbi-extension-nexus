//! 会话历史存储：移植 chat_core/history.py 的 record.json 格式与抢救逻辑。
//! 每个会话一个目录：conversations/<id>/record.json。

use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use super::paths;

fn now_secs() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64()
}

fn new_id() -> String {
    format!(
        "conv_{}",
        uuid::Uuid::new_v4().simple().to_string()[..8].to_string()
    )
}

fn store_dir() -> PathBuf {
    paths::conversations_dir()
}

fn record_path(id: &str) -> PathBuf {
    store_dir().join(id).join("record.json")
}

fn empty_record(id: &str, title: &str) -> Value {
    let t = now_secs();
    json!({
        "meta": {"id": id, "title": title, "created_at": t, "updated_at": t, "scope": "default"},
        "root": {"turns": [], "ui": [], "children": [], "token_usage": null, "siblings": {}, "sibling_active": {}}
    })
}

/// 抢救损坏 JSON：先尝试直接 raw_decode，再折叠重复逗号，最后截取完整元素补齐括号。
fn salvage(text: &str) -> Option<Value> {
    // a) 直接解析（JSONDecoder(strict=false) 容忍裸控制字符，serde_json 较严格；
    //    对常见 Extra data，serde_json::from_str 会因 trailing chars 失败，用自写扫描截取）
    if let Ok(v) = serde_json::from_str::<Value>(text) {
        return Some(v);
    }
    // b) 修补重复逗号 / 多余前导逗号
    let mut fixed = String::with_capacity(text.len());
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == ',' {
            let mut j = i + 1;
            while j < chars.len() && chars[j].is_whitespace() {
                j += 1;
            }
            if j < chars.len() && (chars[j] == ',' || chars[j] == '}' || chars[j] == ']') {
                // 跳过这个逗号
                i += 1;
                continue;
            }
        }
        fixed.push(chars[i]);
        i += 1;
    }
    if let Ok(v) = serde_json::from_str::<Value>(&fixed) {
        return Some(v);
    }
    // c) 扫描安全切点：字符串外遇到 } 或 ] 时记录切点及括号栈
    let mut stack: Vec<char> = Vec::new();
    let mut in_str = false;
    let mut esc = false;
    let mut cuts: Vec<(usize, Vec<char>)> = Vec::new();
    for (idx, ch) in fixed.char_indices() {
        if in_str {
            if esc {
                esc = false;
            } else if ch == '\\' {
                esc = true;
            } else if ch == '"' {
                in_str = false;
            }
            continue;
        }
        match ch {
            '"' => in_str = true,
            '{' | '[' => stack.push(ch),
            '}' | ']' => {
                if !stack.is_empty() {
                    stack.pop();
                }
                cuts.push((idx + ch.len_utf8(), stack.clone()));
            }
            _ => {}
        }
    }
    for (cut, st) in cuts.into_iter().rev() {
        let closers: String = st
            .iter()
            .rev()
            .map(|c| if *c == '{' { '}' } else { ']' })
            .collect();
        let candidate = format!("{}{}", &fixed[..cut], closers);
        if let Ok(v) = serde_json::from_str::<Value>(&candidate) {
            if v.is_object() {
                return Some(v);
            }
        }
    }
    None
}

fn normalize(mut v: Value, path: &Path) -> Value {
    let id = path
        .parent()
        .and_then(|p| p.file_name())
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    if !v.is_object() {
        v = json!({});
    }
    let meta = v
        .get("meta")
        .cloned()
        .filter(|m| m.is_object())
        .unwrap_or_else(|| json!({}));
    let mut meta = meta;
    meta["id"] = json!(id);
    if meta
        .get("title")
        .and_then(|t| t.as_str())
        .unwrap_or("")
        .is_empty()
    {
        meta["title"] = json!("新对话");
    }
    v["meta"] = meta;
    let root = v
        .get("root")
        .cloned()
        .filter(|r| r.is_object())
        .unwrap_or_else(|| json!({}));
    let mut root = root;
    if !root.get("turns").map(|t| t.is_array()).unwrap_or(false) {
        root["turns"] = json!([]);
    }
    if root
        .get("ui")
        .map(|u| !u.as_array().map(|a| !a.is_empty()).unwrap_or(false))
        .unwrap_or(true)
    {
        if let Some(turns) = root.get("turns").and_then(|t| t.as_array()) {
            root["ui"] = json!(turns);
        } else {
            root["ui"] = json!([]);
        }
    }
    v["root"] = root;
    v
}

/// 从损坏文件抢救（先查同目录 .tmp，再抢救主文件），只读。
fn recover(path: &Path) -> Option<Value> {
    if let Some(parent) = path.parent() {
        let mut tmps: Vec<PathBuf> = fs::read_dir(parent)
            .ok()?
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.starts_with("record.json.tmp"))
                    .unwrap_or(false)
            })
            .collect();
        tmps.sort_by_key(|p| fs::metadata(p).and_then(|m| m.modified()).ok());
        for tmp in tmps.into_iter().rev() {
            if let Ok(text) = fs::read_to_string(&tmp) {
                if let Ok(v) = serde_json::from_str::<Value>(&text) {
                    if v.get("meta").map(|m| m.is_object()).unwrap_or(false) {
                        return Some(normalize(v, path));
                    }
                }
            }
        }
    }
    let text = fs::read_to_string(path).ok()?;
    let v = salvage(&text)?;
    if !v.get("meta").map(|m| m.is_object()).unwrap_or(false) {
        return None;
    }
    Some(normalize(v, path))
}

/// 原子写：唯一临时文件名 + 写盘 + replace；Windows 占用时重试，最后手段直接覆盖。
fn write_record(path: &Path, data: &Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let content = serde_json::to_string_pretty(data).map_err(|e| e.to_string())?;
    let tmp = path.with_file_name(format!(
        "record.json.tmp.{}.{}",
        std::process::id(),
        uuid::Uuid::new_v4().simple()
    ));
    fs::write(&tmp, content.as_bytes()).map_err(|e| e.to_string())?;
    let mut replaced = false;
    let mut last_err = None;
    for _ in 0..6 {
        match fs::rename(&tmp, path) {
            Ok(_) => {
                replaced = true;
                break;
            }
            Err(e) => {
                last_err = Some(e);
                std::thread::sleep(std::time::Duration::from_millis(150));
            }
        }
    }
    if !replaced {
        // 最后手段：直接覆盖目标（绕开被占用的 rename 锁）
        if fs::write(path, content.as_bytes()).is_ok() {
            replaced = true;
        }
    }
    let _ = fs::remove_file(&tmp);
    if replaced {
        Ok(())
    } else {
        Err(last_err
            .map(|e| e.to_string())
            .unwrap_or_else(|| "写入失败".into()))
    }
}

fn backup_corrupt(path: &Path) {
    let Some(parent) = path.parent() else {
        return;
    };
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let backup = path.with_file_name(format!("record.json.corrupt-{stamp}"));
    if !backup.exists() {
        let _ = fs::copy(path, &backup);
    }
    let mut olds: Vec<PathBuf> = fs::read_dir(parent)
        .ok()
        .into_iter()
        .flatten()
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.starts_with("record.json.corrupt-"))
                .unwrap_or(false)
        })
        .collect();
    olds.sort();
    while olds.len() > 5 {
        if let Some(p) = olds.first() {
            let _ = fs::remove_file(p);
        }
        olds.remove(0);
    }
}

pub fn list_conversations() -> Vec<Value> {
    let mut metas = Vec::new();
    if let Ok(entries) = fs::read_dir(store_dir()) {
        for e in entries.flatten() {
            let p = e.path().join("record.json");
            if !p.exists() {
                continue;
            }
            let data = match fs::read_to_string(&p)
                .ok()
                .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            {
                Some(v) => v,
                None => match recover(&p) {
                    Some(v) => {
                        backup_corrupt(&p);
                        let _ = write_record(&p, &v);
                        v
                    }
                    None => continue,
                },
            };
            if let Some(m) = data.get("meta").cloned() {
                metas.push(m);
            }
        }
    }
    metas.sort_by(|a, b| {
        b.get("updated_at")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0)
            .partial_cmp(&a.get("updated_at").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    metas
}

pub fn get_conversation(id: &str) -> Result<Option<Value>, String> {
    let p = record_path(id);
    if !p.exists() {
        return Ok(None);
    }
    match fs::read_to_string(&p)
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
    {
        Some(v) => Ok(Some(v)),
        None => match recover(&p) {
            Some(v) => {
                backup_corrupt(&p);
                write_record(&p, &v)?;
                Ok(Some(v))
            }
            None => Err(format!("会话 {} 的记录已损坏且无法恢复", id)),
        },
    }
}

pub fn new_chat(title: &str) -> Result<String, String> {
    let id = new_id();
    let rec = empty_record(&id, title);
    write_record(&record_path(&id), &rec)?;
    Ok(id)
}

pub fn delete_conversation(id: &str) -> Result<(), String> {
    let dir = store_dir().join(id);
    if dir.exists() {
        fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn save_conversation(id: &str, record: Value) -> Result<(), String> {
    let mut rec = record;
    // 目录名是权威 id
    if let Some(meta) = rec.get_mut("meta") {
        meta["id"] = json!(id);
        meta["updated_at"] = json!(now_secs());
    }
    write_record(&record_path(id), &rec)
}

pub fn rename_conversation(id: &str, title: &str) -> Result<(), String> {
    let mut rec = get_conversation(id)?.ok_or_else(|| format!("会话 {} 不存在", id))?;
    if let Some(meta) = rec.get_mut("meta") {
        meta["title"] = json!(title);
        meta["updated_at"] = json!(now_secs());
    }
    write_record(&record_path(id), &rec)
}

pub fn save_turns(id: &str, turns: Value, ui: Value) -> Result<(), String> {
    let mut rec = get_conversation(id)?.unwrap_or_else(|| empty_record(id, "新对话"));
    if let Some(root) = rec.get_mut("root") {
        root["turns"] = turns;
        root["ui"] = ui;
    }
    if let Some(meta) = rec.get_mut("meta") {
        meta["updated_at"] = json!(now_secs());
    }
    write_record(&record_path(id), &rec)
}

/// 整体写回会话记录（用于编辑 / 版本导航 / 流式追加等需保留 siblings/sibling_active 的场景）。
/// 与 save_conversation / save_turns 一致：目录名是权威 id，并刷新 meta.updated_at，
/// 否则 list_conversations 按 updated_at 倒序排列时，第二轮及以后的消息不会把会话顶到前面。
fn normalize_record_for_save(id: &str, record: Value) -> Value {
    let mut rec = if record.is_object() {
        record
    } else {
        json!({})
    };
    let base = empty_record(id, "新对话");
    if rec.get("meta").is_none() {
        rec["meta"] = base["meta"].clone();
    }
    if rec.get("root").is_none() {
        rec["root"] = base["root"].clone();
    }
    if let Some(root) = rec.get_mut("root").and_then(Value::as_object_mut) {
        for (key, default) in [
            ("turns", json!([])),
            ("ui", json!([])),
            ("siblings", json!({})),
            ("sibling_active", json!({})),
        ] {
            if root.get(key).is_none() {
                root.insert(key.into(), default);
            }
        }
    }
    if let Some(meta) = rec.get_mut("meta").and_then(Value::as_object_mut) {
        meta.insert("id".into(), json!(id));
        meta.insert("updated_at".into(), json!(now_secs()));
    }
    rec
}

pub fn save_record(id: &str, record: Value) -> Result<(), String> {
    write_record(&record_path(id), &normalize_record_for_save(id, record))
}

pub fn save_token_usage(id: &str, usage: Value) -> Result<(), String> {
    let mut rec = get_conversation(id)?.ok_or_else(|| format!("会话 {} 不存在", id))?;
    if let Some(root) = rec.get_mut("root") {
        root["token_usage"] = usage;
    }
    write_record(&record_path(id), &rec)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn salvage_handles_extra_data() {
        let good = r#"{"meta":{"id":"x"},"root":{"turns":[]}}"#;
        let corrupt = format!("{good} garbage trailing text");
        let v = salvage(&corrupt).expect("should salvage first object");
        assert_eq!(v["meta"]["id"], "x");
    }

    #[test]
    fn salvage_handles_double_commas() {
        let s = r#"{"meta":{"id":"x",,"title":"t"},"root":{}}"#;
        let v = salvage(s).expect("should salvage");
        assert_eq!(v["meta"]["id"], "x");
    }

    #[test]
    fn save_record_normalizes_meta_and_refreshes_updated_at() {
        let before = now_secs();
        let rec = json!({
            "meta": {"id": "stale-id", "title": "保持标题", "updated_at": 1.0},
            "root": {"turns": [1], "ui": [], "siblings": {"0": []}}
        });
        let out = normalize_record_for_save("conv_right", rec);
        assert_eq!(out["meta"]["id"], "conv_right");
        assert_eq!(out["meta"]["title"], "保持标题");
        assert!(out["meta"]["updated_at"].as_f64().unwrap_or(0.0) >= before);
        assert_eq!(out["root"]["turns"], json!([1]));
        assert_eq!(out["root"]["siblings"], json!({"0": []}));

        // 会话尚未创建（例如默认会话直接发消息）时也要能补出完整 record
        let fresh = normalize_record_for_save("conv_new", json!({"root": {"turns": [1]}}));
        assert_eq!(fresh["meta"]["id"], "conv_new");
        assert_eq!(fresh["meta"]["title"], "新对话");
        assert!(fresh["meta"]["created_at"].as_f64().unwrap_or(0.0) > 0.0);
        assert_eq!(fresh["root"]["ui"], json!([]));
    }
}
