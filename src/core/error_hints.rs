//! 对话错误的统一分类与「用户可读」提示。
//!
//! 精确移植自 `src/dax_cli/error_hints.py`：
//!   - 不把底层异常 / 内部路径抛给界面；
//!   - 把底层异常归一成有限几类，前端可据此给出可操作的下一步；
//!   - 前后端共用同一套 code 与中文文案。
//!
//! 仅依赖已有的 `regex` 与 `serde_json`，不引入新依赖。

use regex::Regex;
use serde_json::{json, Value};

/// 机器可读的错误标记：以 HTML 注释形式嵌在正文开头（渲染时不可见）。
pub const ERROR_MARKER_PREFIX: &str = "<!--nx-error:";

/// 把错误码作为隐藏标记拼进用户可见文案（HTML 注释不显示）。
/// code 为空时按 Python `code or 'unknown'` 的语义回退为 `unknown`。
pub fn mark_error_message(code: &str, msg: &str) -> String {
    let code = if code.is_empty() { "unknown" } else { code };
    format!("{ERROR_MARKER_PREFIX}{code}-->\n\n⚠️ {msg}")
}

/// 从正文里读出错误码；不是错误消息则返回空串。
pub fn error_code_of(text: Option<&str>) -> String {
    let Some(text) = text else {
        return String::new();
    };
    let Some(idx) = text.find(ERROR_MARKER_PREFIX) else {
        return String::new();
    };
    let start = idx + ERROR_MARKER_PREFIX.len();
    let Some(end) = text[start..].find("-->") else {
        return "unknown".to_string();
    };
    let code = text[start..start + end].trim();
    if code.is_empty() {
        "unknown".to_string()
    } else {
        code.to_string()
    }
}

pub fn is_error_message(text: Option<&str>) -> bool {
    !error_code_of(text).is_empty()
}

fn classified(code: &str, msg: &str) -> Value {
    json!({"code": code, "msg": msg})
}

fn has_word_digits(raw: &str, pattern: &str) -> bool {
    Regex::new(pattern)
        .map(|re| re.is_match(raw))
        .unwrap_or(false)
}

/// 把底层错误文本归一成 `{"code": str, "msg": str}`。
/// 匹配顺序与原版完全一致：tool_reject → auth → quota → model_missing →
/// context_overflow → timeout → network → unknown。
pub fn classify_error(text: Option<&str>) -> Value {
    let raw = text.unwrap_or("");
    let low = raw.to_lowercase();

    // 工具被用户拒绝 / 中断（文案含「拒绝」「中断」「取消」且提到工具）
    if (raw.contains("拒绝") || raw.contains("中断") || raw.contains("取消"))
        && (raw.contains("工具") || low.contains("tool"))
    {
        return classified(
            "tool_reject",
            "你已取消该工具的执行，本次操作已终止。可以换个说法让我用别的方式完成。",
        );
    }

    if has_word_digits(raw, r"\b(401|403)\b")
        || low.contains("unauthorized")
        || low.contains("invalid api key")
        || low.contains("incorrect api key")
        || low.contains("authentication")
        || low.contains("api key")
        || low.contains("apikey")
    {
        return classified(
            "auth",
            "鉴权失败（401/403）：API Key 可能无效或已过期。请到「系统设置」检查模型与密钥。",
        );
    }

    if has_word_digits(raw, r"\b429\b")
        || low.contains("quota")
        || low.contains("rate limit")
        || low.contains("ratelimit")
        || low.contains("insufficient")
        || raw.contains("余额")
        || raw.contains("额度")
        || raw.contains("欠费")
    {
        return classified(
            "quota",
            "请求被限流或额度不足（429）。请稍后重试，或检查账户余额/配额。",
        );
    }

    if has_word_digits(raw, r"\b404\b")
        || low.contains("model not found")
        || low.contains("does not exist")
        || low.contains("no such model")
        || low.contains("invalid model")
        || raw.contains("模型不存在")
        || low.contains("model_not_found")
    {
        return classified(
            "model_missing",
            "模型不存在（404）：请在「系统设置」确认模型名与端点是否正确。",
        );
    }

    if low.contains("context length")
        || low.contains("maximum context")
        || low.contains("context_length")
        || low.contains("too many tokens")
        || low.contains("token limit")
        || (raw.contains("上下文") && raw.contains("超"))
    {
        return classified(
            "context_overflow",
            "上下文长度超出模型上限。请先点「压缩上下文」（或输入 /compact）再继续，或新建会话。",
        );
    }

    // 网关/上游 5xx：本地网络通常是好的（Nexus 能连上网关），是模型服务商
    // 那一侧断流。笼统报「检查网络或代理」会把用户引到错误的排查方向
    // （2026-12-14：magpie 日志显示 502 ECONNRESET 持续 2 分钟，界面只提示
    // 检查网络）。必须放在 timeout 之前：504 的字面是 “Gateway Timeout”，
    // 若先匹配 timeout 会给出“调大超时”的错误建议。
    if has_word_digits(raw, r"\b(502|503|504)\b")
        || low.contains("bad gateway")
        || low.contains("service unavailable")
        || low.contains("gateway timeout")
        || (low.contains("econnreset")
            && (low.contains("gateway") || low.contains("upstream") || raw.contains("模型返回")))
    {
        return classified(
            "upstream_reset",
            "模型服务端连接被中断（网关 502/503/504 或上游断流）：本机网络与代理一般没有问题，是模型服务商一侧超时或断开。请求可能已消耗额度，请稍后重试；若反复出现，请在「系统设置」换一个更稳定的模型或节点。",
        );
    }

    if low.contains("readtimeout")
        || low.contains("timed out")
        || low.contains("timeout")
        || raw.contains("超时")
    {
        return classified(
            "timeout",
            "请求超时：模型端排队或响应过慢。请稍后重试，或在「系统设置 → 通用」调大 HTTP 超时 / 更换 API 节点。",
        );
    }

    if low.contains("connect")
        || low.contains("connection")
        || low.contains("reset by peer")
        || low.contains("ssl")
        || low.contains("dns")
        || raw.contains("10054")
        || low.contains("network")
        || low.contains("unreachable")
        || raw.contains("网络")
    {
        return classified("network", "网络连接失败：请检查网络或代理设置，稍后重试。");
    }

    classified(
        "unknown",
        "AI 请求失败，请稍后重试。若持续失败，请到「系统设置」检查模型与 API 配置。",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn code_of(v: &Value) -> &str {
        v["code"].as_str().expect("分类结果必须有 code")
    }

    #[test]
    fn mark_and_extract_roundtrip() {
        let marked = mark_error_message("auth", "密钥无效");
        assert!(marked.starts_with(ERROR_MARKER_PREFIX));
        assert!(marked.contains("⚠️ 密钥无效"));
        assert_eq!(error_code_of(Some(&marked)), "auth");
        assert!(is_error_message(Some(&marked)));
    }

    #[test]
    fn mark_falls_back_to_unknown_and_extract_handles_missing_marker() {
        assert_eq!(
            error_code_of(Some(&mark_error_message("", "出错"))),
            "unknown"
        );
        assert_eq!(error_code_of(None), "");
        assert_eq!(error_code_of(Some("普通回答，没有标记")), "");
        assert!(!is_error_message(Some("普通回答，没有标记")));
        assert!(!is_error_message(None));
        // 标记开头但缺少闭合 --> 时按 unknown 处理
        assert_eq!(error_code_of(Some("<!--nx-error:quota")), "unknown");
    }

    #[test]
    fn classify_auth_401_and_api_key_phrases() {
        let v = classify_error(Some("Error 401 Unauthorized"));
        assert_eq!(code_of(&v), "auth");
        assert!(v["msg"].as_str().unwrap().contains("鉴权失败（401/403）"));
        assert_eq!(code_of(&classify_error(Some("invalid api key"))), "auth");
        assert_eq!(
            code_of(&classify_error(Some("error 403 forbidden"))),
            "auth"
        );
    }

    #[test]
    fn classify_quota_429_and_chinese_balance() {
        let v = classify_error(Some("HTTP 429 rate limit exceeded"));
        assert_eq!(code_of(&v), "quota");
        assert!(v["msg"].as_str().unwrap().contains("额度不足（429）"));
        assert_eq!(code_of(&classify_error(Some("账户余额不足"))), "quota");
        assert_eq!(
            code_of(&classify_error(Some("insufficient quota"))),
            "quota"
        );
    }

    #[test]
    fn classify_model_missing_404() {
        let v = classify_error(Some("404 model not found: foo"));
        assert_eq!(code_of(&v), "model_missing");
        assert!(v["msg"].as_str().unwrap().contains("模型不存在（404）"));
        assert_eq!(
            code_of(&classify_error(Some("模型不存在"))),
            "model_missing"
        );
    }

    #[test]
    fn classify_context_overflow() {
        let v = classify_error(Some("This model's maximum context length is exceeded"));
        assert_eq!(code_of(&v), "context_overflow");
        assert!(v["msg"].as_str().unwrap().contains("压缩上下文"));
        assert_eq!(
            code_of(&classify_error(Some("上下文长度超限"))),
            "context_overflow"
        );
        assert_eq!(
            code_of(&classify_error(Some("too many tokens"))),
            "context_overflow"
        );
    }

    #[test]
    fn classify_timeout() {
        let v = classify_error(Some("ReadTimeout: request timed out"));
        assert_eq!(code_of(&v), "timeout");
        assert!(v["msg"].as_str().unwrap().contains("请求超时"));
        assert_eq!(code_of(&classify_error(Some("请求超时"))), "timeout");
    }

    #[test]
    fn classify_network() {
        let v = classify_error(Some("Connection reset by peer (10054)"));
        assert_eq!(code_of(&v), "network");
        assert!(v["msg"].as_str().unwrap().contains("网络连接失败"));
        assert_eq!(code_of(&classify_error(Some("DNS 解析失败"))), "network");
    }

    #[test]
    fn classify_gateway_5xx_is_upstream_not_local_network() {
        // 网关 5xx 归上游断流：提示换模型/节点，而不是让用户查本机网络。
        let v = classify_error(Some("模型返回 502 Bad Gateway: upstream closed"));
        assert_eq!(code_of(&v), "upstream_reset");
        assert!(v["msg"].as_str().unwrap().contains("模型服务端"));
        assert_eq!(
            code_of(&classify_error(Some("504 Gateway Timeout"))),
            "upstream_reset"
        );
        // 纯 TCP 层断开仍按本地网络处理。
        assert_eq!(
            code_of(&classify_error(Some("Connection reset by peer"))),
            "network"
        );
    }

    #[test]
    fn classify_tool_reject_and_unknown() {
        let v = classify_error(Some("用户拒绝执行该工具"));
        assert_eq!(code_of(&v), "tool_reject");
        assert!(v["msg"].as_str().unwrap().contains("取消该工具"));
        let u = classify_error(Some("something odd happened"));
        assert_eq!(code_of(&u), "unknown");
        assert_eq!(code_of(&classify_error(None)), "unknown");
    }

    #[test]
    fn priority_auth_precedes_quota_and_network() {
        // 401 与 429 同时出现时按原版优先级取 auth
        assert_eq!(code_of(&classify_error(Some("401 429 error"))), "auth");
    }
}
