//! 用户可见错误的稳定错误码与本地化标记。
//!
//! 目的：Rust 侧错误文案集中在前端 `frontend/js/i18n_errors.js` 按
//! 「错误码 + 界面语言」生成，不在各处调用点重复维护英文翻译。
//! Rust 侧中文原文保留为回退（中文界面直接展示，或前端缺少该错误码时兜底）。
//!
//! 标记格式（附在错误文案最前面）：
//!   `[[nx:CODE]]中文原文`
//!   `[[nx:CODE|<base64url(JSON 参数)>]]中文原文`
//! 前端解析出 code 与参数对象后按模板渲染英文；中文界面只剥掉标记。

use base64::Engine;
use serde_json::{Map, Value};

/// 错误码标记前缀。
pub const PREFIX: &str = "[[nx:";

fn encode_params(params: &[(&str, String)]) -> String {
    let mut map = Map::new();
    for (k, v) in params {
        map.insert(k.to_string(), Value::String(v.clone()));
    }
    let json = Value::Object(map).to_string();
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(json.as_bytes())
}

/// 给静态中文错误文案附加稳定错误码。
pub fn nx_err(code: &str, zh: impl Into<String>) -> String {
    format!("{PREFIX}{code}]]{}", zh.into())
}

/// 给带参数的中文错误文案附加稳定错误码；`params` 供前端英文模板替换 `{name}`。
pub fn nx_errp(code: &str, params: &[(&str, String)], zh: impl Into<String>) -> String {
    format!("{PREFIX}{code}|{}]]{}", encode_params(params), zh.into())
}

/// 解析带标记的错误文案，返回 `(code, params, fallback)`。
/// 没有标记（或标记不完整）时 `code` 为空，`fallback` 为原文。
pub fn parse(text: &str) -> (String, Value, String) {
    let Some(rest) = text.strip_prefix(PREFIX) else {
        return (String::new(), Value::Null, text.to_string());
    };
    let Some(end) = rest.find("]]") else {
        return (String::new(), Value::Null, text.to_string());
    };
    let head = &rest[..end];
    let body = rest[end + 2..].to_string();
    match head.split_once('|') {
        Some((code, b64)) => {
            let params = base64::engine::general_purpose::URL_SAFE_NO_PAD
                .decode(b64)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
                .unwrap_or(Value::Null);
            (code.to_string(), params, body)
        }
        None => (head.to_string(), Value::Null, body),
    }
}

/// 去掉错误码标记，只保留中文原文（中文界面展示用）。
pub fn strip(text: &str) -> String {
    parse(text).2
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_without_params() {
        let marked = nx_err("CMD_SAVE_CONFIG", "保存配置失败");
        assert_eq!(marked, "[[nx:CMD_SAVE_CONFIG]]保存配置失败");
        let (code, params, fallback) = parse(&marked);
        assert_eq!(code, "CMD_SAVE_CONFIG");
        assert!(params.is_null());
        assert_eq!(fallback, "保存配置失败");
        assert_eq!(strip(&marked), "保存配置失败");
    }

    #[test]
    fn roundtrip_with_params() {
        let marked = nx_errp(
            "CMD_FUNCTION_NOT_FOUND",
            &[("name", "SUMX".to_string())],
            "未找到函数：SUMX",
        );
        let (code, params, fallback) = parse(&marked);
        assert_eq!(code, "CMD_FUNCTION_NOT_FOUND");
        assert_eq!(params["name"], "SUMX");
        assert_eq!(fallback, "未找到函数：SUMX");
    }

    #[test]
    fn plain_text_passes_through() {
        let (code, params, fallback) = parse("普通文本");
        assert!(code.is_empty());
        assert!(params.is_null());
        assert_eq!(fallback, "普通文本");
        assert_eq!(strip("普通文本"), "普通文本");
        // 前缀存在但缺少闭合标记：按原文处理，不吞内容
        let (code, _, fallback) = parse("[[nx:BROKEN");
        assert!(code.is_empty());
        assert_eq!(fallback, "[[nx:BROKEN");
    }
}
