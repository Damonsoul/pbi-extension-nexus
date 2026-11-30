//! chat_core 剩余模块的纯 Rust 子集移植。
//!
//! 覆盖 attachments / normalize / segments / html_islands / tool_cards / utils：
//! - 所有结构用 serde_json::Value 表示，保持与 record.json 的 JSON 兼容；
//! - 不依赖 htmltools / pydantic / chatlas，HTML 自行转义；
//! - 工具按用户 2026-11-27 指示暂缓授权，工具卡片只负责展示，不触发审批。

use base64::Engine;
use serde_json::{json, Map, Value};

use crate::core::paths::assets_dir;

const DEFAULT_MAX_ATTACHMENT_SIZE: usize = 30 * 1024 * 1024;
const MAX_ATTACHMENT_SIZE_ENV_VAR: &str = "SHINYCHAT_MAX_ATTACHMENT_SIZE";

/// 预置附件类型；优先读取 assets/attachment-types.json。
pub fn attachment_types() -> Value {
    let path = assets_dir().join("attachment-types.json");
    if let Ok(text) = std::fs::read_to_string(path) {
        if let Ok(v) = serde_json::from_str::<Value>(&text) {
            return v;
        }
    }
    json!({
        "image_types": ["image/png", "image/jpeg", "image/gif", "image/webp"],
        "pdf_type": "application/pdf",
        "text_extensions": {
            ".txt": "text/plain", ".csv": "text/csv", ".json": "application/json",
            ".xml": "text/xml", ".html": "text/html", ".css": "text/css",
            ".js": "application/javascript", ".py": "text/x-python",
            ".md": "text/markdown", ".r": "text/x-rsrc", ".sql": "text/x-sql",
            ".dax": "text/x-dax", ".ts": "text/x-typescript",
            ".java": "text/x-java", ".c": "text/x-c", ".cpp": "text/x-c++",
            ".h": "text/x-c", ".hpp": "text/x-c++", ".go": "text/x-go",
            ".rs": "text/x-rust", ".sh": "text/x-shellscript",
            ".yaml": "text/x-yaml", ".yml": "text/x-yaml", ".toml": "text/x-toml",
            ".ini": "text/x-ini", ".conf": "text/x-conf", ".log": "text/x-log"
        }
    })
}

fn text_types(types: &Value) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(map) = types.get("text_extensions").and_then(Value::as_object) {
        for v in map.values() {
            if let Some(s) = v.as_str() {
                if !out.iter().any(|x| x == s) {
                    out.push(s.to_string());
                }
            }
        }
    }
    out
}

/// 允许的全部 MIME 类型。
pub fn supported_attachment_types() -> Vec<String> {
    let types = attachment_types();
    let mut out = Vec::new();
    if let Some(arr) = types.get("image_types").and_then(Value::as_array) {
        for v in arr {
            if let Some(s) = v.as_str() {
                out.push(s.to_string());
            }
        }
    }
    if let Some(s) = types.get("pdf_type").and_then(Value::as_str) {
        out.push(s.to_string());
    }
    out.extend(text_types(&types));
    out
}

pub fn is_text_type(mime: &str) -> bool {
    text_types(&attachment_types()).iter().any(|x| x == mime)
}

pub fn resolve_max_attachment_size() -> Result<usize, String> {
    match std::env::var(MAX_ATTACHMENT_SIZE_ENV_VAR) {
        Ok(raw) if !raw.trim().is_empty() => {
            let val: i64 = raw
                .trim()
                .parse()
                .map_err(|_| format!("{MAX_ATTACHMENT_SIZE_ENV_VAR}={raw:?} 不是合法字节数"))?;
            if val < 0 {
                return Err(format!(
                    "{MAX_ATTACHMENT_SIZE_ENV_VAR} 必须非负，实际为 {val}"
                ));
            }
            Ok(val as usize)
        }
        _ => Ok(DEFAULT_MAX_ATTACHMENT_SIZE),
    }
}

pub fn decode_data_url(data_url: &str) -> Result<Vec<u8>, String> {
    let comma = data_url
        .find(',')
        .ok_or_else(|| "data URL 格式错误".to_string())?;
    base64::engine::general_purpose::STANDARD
        .decode(data_url[comma + 1..].as_bytes())
        .map_err(|_| "data URL 中的 base64 载荷格式错误".to_string())
}

pub fn data_url_payload_size(data_url: &str) -> Result<usize, String> {
    let comma = data_url
        .find(',')
        .ok_or_else(|| "data URL 格式错误".to_string())?;
    let payload = &data_url[comma + 1..];
    let n = payload.len();
    if n == 0 {
        return Ok(0);
    }
    if n % 4 != 0 {
        return Err("data URL 中的 base64 载荷格式错误".to_string());
    }
    let padding = if payload.ends_with("==") {
        2
    } else if payload.ends_with('=') {
        1
    } else {
        0
    };
    Ok((n / 4) * 3 - padding)
}

fn attachment_payload_size(att: &Map<String, Value>) -> Result<usize, String> {
    let data_url = att
        .get("data_url")
        .and_then(Value::as_str)
        .ok_or_else(|| "附件缺少 data_url".to_string())?;
    if data_url.starts_with("data:") {
        data_url_payload_size(data_url)
    } else {
        let size = att.get("size").and_then(Value::as_i64).unwrap_or(0).max(0);
        Ok(size as usize)
    }
}

/// 校验附件的 MIME 类型与总大小。
pub fn validate_attachments(attachments: &[Value]) -> Result<Value, String> {
    let supported = supported_attachment_types();
    let mut invalid: Vec<String> = attachments
        .iter()
        .filter_map(|a| a.as_object())
        .filter_map(|m| m.get("mime").and_then(Value::as_str))
        .filter(|m| !supported.iter().any(|x| x == *m))
        .map(str::to_string)
        .collect();
    invalid.sort();
    invalid.dedup();
    if !invalid.is_empty() {
        return Err(format!(
            "附件包含不支持的 MIME 类型: {}",
            invalid.join(", ")
        ));
    }
    let limit = resolve_max_attachment_size()?;
    let mut total = 0usize;
    for a in attachments {
        if let Some(m) = a.as_object() {
            total = total.saturating_add(attachment_payload_size(m)?);
        }
    }
    if total > limit {
        return Err(format!("附件总大小 {total} 字节超过上限 {limit} 字节"));
    }
    Ok(json!({"valid": true, "count": attachments.len(), "total_bytes": total}))
}

/// 从本地路径构造 data URL 附件。
pub fn attachment_from_path(
    path: &str,
    mime: Option<&str>,
    name: Option<&str>,
) -> Result<Value, String> {
    let p = std::path::Path::new(path);
    let raw = std::fs::read(p).map_err(|e| format!("读取附件失败: {e}"))?;
    let resolved = mime
        .map(str::to_string)
        .or_else(|| guess_mime_from_name(&p.to_string_lossy()))
        .unwrap_or_else(|| "application/octet-stream".to_string());
    let base = base64::engine::general_purpose::STANDARD.encode(&raw);
    Ok(json!({
        "mime": resolved,
        "name": name.map(str::to_string).unwrap_or_else(|| p.file_name().map(|x| x.to_string_lossy().into_owned()).unwrap_or_default()),
        "size": raw.len(),
        "data_url": format!("data:{resolved};base64,{base}")
    }))
}

fn guess_mime_from_name(name: &str) -> Option<String> {
    let lower = name.to_ascii_lowercase();
    let types = attachment_types();
    if let Some(map) = types.get("text_extensions").and_then(Value::as_object) {
        for (ext, mime) in map {
            if lower.ends_with(ext) {
                return mime.as_str().map(str::to_string);
            }
        }
    }
    let ext = lower.rsplit('.').next().unwrap_or("");
    let known = match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "pdf" => Some("application/pdf"),
        _ => None,
    };
    known.map(str::to_string)
}

pub fn attachment_from_data(data: &[u8], mime: &str, name: Option<&str>) -> Value {
    let base = base64::engine::general_purpose::STANDARD.encode(data);
    json!({
        "mime": mime,
        "name": name.unwrap_or(""),
        "size": data.len(),
        "data_url": format!("data:{mime};base64,{base}")
    })
}

/// 附件转成可发送给 OpenAI 兼容端点的 content 值。
pub fn attachment_to_content(att: &Map<String, Value>) -> Result<Value, String> {
    let mime = att.get("mime").and_then(Value::as_str).unwrap_or("");
    let data_url = att
        .get("data_url")
        .and_then(Value::as_str)
        .ok_or_else(|| "附件缺少 data_url".to_string())?;
    if mime.starts_with("image/") {
        return Ok(json!({"type": "image_url", "image_url": {"url": data_url}}));
    }
    if !data_url.starts_with("data:") {
        return Err(format!("{mime} 附件需要 base64 data URL，不能是远程 URL"));
    }
    let raw = decode_data_url(data_url)?;
    if mime == "application/pdf" {
        let base = base64::engine::general_purpose::STANDARD.encode(&raw);
        return Ok(json!({
            "type": "file",
            "file": {
                "filename": att.get("name").and_then(Value::as_str).unwrap_or("document.pdf"),
                "file_data": format!("data:application/pdf;base64,{base}")
            }
        }));
    }
    if is_text_type(mime) {
        let text = String::from_utf8_lossy(&raw);
        let name = att.get("name").and_then(Value::as_str).unwrap_or("file");
        return Ok(json!({
            "type": "text",
            "text": format!("<file-attachment name=\"{}\" type=\"{}\">\n{}\n</file-attachment>", html_escape(name), html_escape(mime), text)
        }));
    }
    Err(format!("不支持的附件类型: {mime}"))
}

/// 从任意 JSON 消息提取 {role, content, content_type}。
pub fn normalize_message(message: &Value) -> Result<Value, String> {
    match message {
        Value::Null => Ok(json!({"role": "assistant", "content": "", "content_type": "markdown"})),
        Value::String(s) => {
            Ok(json!({"role": "assistant", "content": s, "content_type": "markdown"}))
        }
        Value::Object(m) => {
            let content = m
                .get("content")
                .ok_or_else(|| "消息字典缺少 'content' 键".to_string())?;
            let content = match content {
                Value::String(s) => s.clone(),
                Value::Null => String::new(),
                _ => content.to_string(),
            };
            Ok(json!({
                "role": m.get("role").and_then(Value::as_str).unwrap_or("assistant"),
                "content": content,
                "content_type": m.get("content_type").and_then(Value::as_str).unwrap_or("markdown")
            }))
        }
        _ => Err("无法从该消息类型提取内容".to_string()),
    }
}

pub fn segments_content(segments: &[Value]) -> String {
    segments
        .iter()
        .filter_map(|s| s.get("content").and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join("")
}

pub fn segments_deps(segments: &[Value]) -> Option<Vec<Value>> {
    let mut deps = Vec::new();
    for s in segments {
        if let Some(arr) = s.get("html_deps").and_then(Value::as_array) {
            deps.extend(arr.iter().cloned());
        }
    }
    if deps.is_empty() {
        None
    } else {
        Some(deps)
    }
}

pub fn copy_segments(segments: &[Value]) -> Vec<Value> {
    segments
        .iter()
        .map(|s| {
            let mut m = s.as_object().cloned().unwrap_or_default();
            if let Some(arr) = m.get("html_deps").and_then(Value::as_array) {
                m.insert("html_deps".into(), Value::Array(arr.clone()));
            }
            Value::Object(m)
        })
        .collect()
}

pub fn has_mixed_content_types(segments: &[Value]) -> bool {
    let first = match segments
        .first()
        .and_then(|s| s.get("content_type"))
        .and_then(Value::as_str)
    {
        Some(x) => x,
        None => return false,
    };
    segments
        .iter()
        .skip(1)
        .any(|s| s.get("content_type").and_then(Value::as_str) != Some(first))
}

/// 追加内容段；相同 content_type 合并到末段。
pub fn append_to_segments(
    segments: &mut Vec<Value>,
    content: &str,
    content_type: &str,
    deps: Option<&[Value]>,
) {
    if content.is_empty() && deps.map_or(true, |d| d.is_empty()) {
        return;
    }
    let same_type = segments
        .last()
        .and_then(|s| s.get("content_type"))
        .and_then(Value::as_str)
        == Some(content_type);
    if same_type {
        if let Some(last) = segments.last_mut().and_then(Value::as_object_mut) {
            let joined = format!(
                "{}{}",
                last.get("content").and_then(Value::as_str).unwrap_or(""),
                content
            );
            last.insert("content".into(), Value::String(joined));
            if let Some(d) = deps {
                if !d.is_empty() {
                    let arr = last
                        .entry("html_deps".to_string())
                        .or_insert_with(|| json!([]));
                    if let Some(a) = arr.as_array_mut() {
                        a.extend(d.iter().cloned());
                    }
                }
            }
        }
    } else {
        let mut m = Map::new();
        m.insert("content".into(), Value::String(content.to_string()));
        m.insert(
            "content_type".into(),
            Value::String(content_type.to_string()),
        );
        if let Some(d) = deps {
            if !d.is_empty() {
                m.insert("html_deps".into(), Value::Array(d.to_vec()));
            }
        }
        segments.push(Value::Object(m));
    }
}

pub fn serialize_segments(segments: &[Value]) -> Vec<Value> {
    segments
        .iter()
        .map(|s| {
            let mut m = s.as_object().cloned().unwrap_or_default();
            if let Some(deps) = segments_deps(std::slice::from_ref(s)) {
                m.insert("html_deps".into(), Value::Array(deps));
            } else {
                m.remove("html_deps");
            }
            Value::Object(m)
        })
        .collect()
}

pub fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

/// HTML island 分组：带 data-shinychat-react 的元素原样输出，其余连续元素包一层。
pub fn split_html_islands(children: &[Value]) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut buffer: Vec<Value> = Vec::new();
    let flush = |buf: &mut Vec<Value>, out: &mut Vec<Value>| {
        if !buf.is_empty() {
            out.push(json!({"tag": "shinychat-raw-html", "children": std::mem::take(buf)}));
        }
    };
    for child in children {
        let is_react = child
            .get("attrs")
            .and_then(Value::as_object)
            .map(|m| m.contains_key("data-shinychat-react"))
            .unwrap_or(false);
        if is_react {
            flush(&mut buffer, &mut out);
            out.push(child.clone());
        } else {
            buffer.push(child.clone());
        }
    }
    flush(&mut buffer, &mut out);
    out
}

pub fn tool_request_card(
    request_id: &str,
    tool_name: &str,
    arguments: &str,
    title: Option<&str>,
) -> String {
    format!(
        "<shiny-tool-request data-shinychat-react=\"true\" request-id=\"{}\" tool-name=\"{}\" tool-title=\"{}\" arguments=\"{}\"></shiny-tool-request>",
        html_escape(request_id),
        html_escape(tool_name),
        html_escape(title.unwrap_or(tool_name)),
        html_escape(arguments)
    )
}

pub fn tool_result_card(
    request_id: &str,
    tool_name: &str,
    value: &str,
    status: Option<&str>,
    title: Option<&str>,
) -> String {
    format!(
        "<shiny-tool-result data-shinychat-react=\"true\" request-id=\"{}\" tool-name=\"{}\" tool-title=\"{}\" status=\"{}\">{}</shiny-tool-result>",
        html_escape(request_id),
        html_escape(tool_name),
        html_escape(title.unwrap_or(tool_name)),
        html_escape(status.unwrap_or("success")),
        html_escape(value)
    )
}

pub fn rand_hex(bytes: usize) -> String {
    let id = uuid::Uuid::new_v4();
    let seed = id.as_bytes();
    (0..bytes)
        .map(|i| format!("{:02x}", seed[i % seed.len()]))
        .collect()
}

pub fn private_random_id(prefix: &str, bytes: usize) -> String {
    if prefix.is_empty() {
        rand_hex(bytes)
    } else if prefix.ends_with('_') {
        format!("{}{}", prefix, rand_hex(bytes))
    } else {
        format!("{}_{}", prefix, rand_hex(bytes))
    }
}

pub fn drop_none(map: &Map<String, Value>) -> Map<String, Value> {
    map.iter()
        .filter(|(_, v)| !v.is_null())
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attachment_validation_and_data_url_size() {
        let att = attachment_from_data(b"hello", "text/plain", Some("a.txt"));
        let v = validate_attachments(std::slice::from_ref(&att));
        assert!(v.is_ok(), "{:?}", v);
        let m = att.as_object().unwrap();
        assert_eq!(
            data_url_payload_size(m["data_url"].as_str().unwrap()).unwrap(),
            5
        );
        let bad = json!({"mime": "application/x-evil", "name": "x", "size": 1, "data_url": "data:text/plain;base64,eA=="});
        assert!(validate_attachments(std::slice::from_ref(&bad)).is_err());
    }

    #[test]
    fn message_normalize_and_segments() {
        let msg = json!({"role": "user", "content": "hi"});
        assert_eq!(normalize_message(&msg).unwrap()["content"], "hi");
        let mut segs = vec![json!({"content": "a", "content_type": "markdown"})];
        append_to_segments(&mut segs, "b", "markdown", None);
        assert_eq!(segs.len(), 1);
        assert_eq!(segments_content(&segs), "ab");
        append_to_segments(&mut segs, "<b>x</b>", "html", None);
        assert!(has_mixed_content_types(&segs));
    }

    #[test]
    fn html_islands_and_cards() {
        let children = vec![
            json!({"tag": "p", "attrs": {}, "content": "plain"}),
            json!({"tag": "div", "attrs": {"data-shinychat-react": true}, "content": "widget"}),
            json!({"tag": "p", "attrs": {}, "content": "tail"}),
        ];
        let islands = split_html_islands(&children);
        assert_eq!(islands.len(), 3);
        assert_eq!(islands[0]["tag"], "shinychat-raw-html");
        assert_eq!(islands[1]["tag"], "div");
        let card = tool_request_card("r1", "web_search", "{\"q\":\"dax\"}", None);
        assert!(card.contains("web_search") && card.contains("r1"));
    }

    #[test]
    fn utils_helpers() {
        let id = private_random_id("req", 3);
        assert!(id.starts_with("req_") && id.len() == 10);
        let map = json!({"a": 1, "b": null, "c": "x"})
            .as_object()
            .unwrap()
            .clone();
        let dropped = drop_none(&map);
        assert_eq!(dropped.len(), 2);
        assert!(!dropped.contains_key("b"));
    }
}
