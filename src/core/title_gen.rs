//! 会话标题自动生成（移植 Python api.py `_auto_generate_title`）。
//!
//! Python 版在首条消息成功后，用当前激活的模型配置发一次辅助调用生成
//! 简短标题（连接 PBI 时带「[模型名]」前缀），落盘 record.json 并通过
//! `evaluate_js("window._nexus_autoTitle(...)")` 推给前端。Rust 迁移期
//! 丢失了这一环：前端 `_nexus_autoTitle` 回调存在但无人调用，会话列表
//! 一直停留在「新对话」。本模块补齐纯逻辑部分（标题清洗 / PBI 前缀 /
//! 触发条件判定），HTTP 调用由 commands.rs 的命令层完成。

use serde_json::Value;

/// Python `_ensure_pbi_prefix`：标题未含模型名时确定性地拼到开头。
pub fn ensure_pbi_prefix(title: &str, pbi_name: &str) -> String {
    let pbi_name = pbi_name.trim();
    if !pbi_name.is_empty() && !title.contains(pbi_name) {
        format!("[{pbi_name}] {title}")
    } else {
        title.to_string()
    }
}

/// Python `title.strip("\"'''「」【】").split("\n")[0].strip()` + 50 字截断。
/// 这里先取首行再按字符集从两端剥离，比 Python 的顺序更稳（多行带引号
/// 输出也能把尾引号剥掉）。
pub fn clean_title(raw: &str) -> String {
    let mut t = raw.trim().to_string();
    // 只取第一行
    if let Some(pos) = t.find('\n') {
        t = t[..pos].to_string();
    }
    // Python 的字符集 strip：两端任意组合的包裹符号都剥掉
    const STRIP: &[char] = &['"', '\'', '「', '」', '【', '】'];
    t = t.trim_matches(STRIP).trim().to_string();
    if t.chars().count() > 50 {
        t.chars().take(50).collect()
    } else {
        t
    }
}

/// 构造标题生成的 system 提示词（对应 Python `_auto_generate_title`）。
pub fn title_system_prompt(pbi_name: &str) -> String {
    let mut p = "你是一个标题生成助手。请根据用户的消息内容，生成一个简短的对话标题。\
标题不超过 20 个字，不要加引号或标点，直接返回标题文本。"
        .to_string();
    let name = pbi_name.trim();
    if !name.is_empty() {
        p.push_str(&format!(
            "当前对话连接的是 Power BI 模型「{name}」，\
请在标题开头用方括号标注该模型名，例如「[{name}] 销售同比分析」。"
        ));
    }
    p
}

/// 构造用户侧 prompt（用户消息与 AI 回复各截 200 字）。
pub fn title_user_prompt(user_msg: &str, assistant_content: &str) -> String {
    let excerpt = |s: &str| -> String {
        if s.chars().count() > 200 {
            s.chars().take(200).collect()
        } else {
            s.to_string()
        }
    };
    format!(
        "用户消息: {}\nAI回复摘要: {}\n请生成简短标题:",
        excerpt(user_msg),
        excerpt(assistant_content)
    )
}

/// 是否应触发自动生成标题。Python 版在「追加本轮 turn 之前」计数，判
/// `pre_turn_count == 0`（首条消息）；Rust 命令在 bridge.js `_appendStreamTurns`
/// 落盘之后才被调用，此时首条 user turn 已写入，因此等价条件是
/// `user_turn_count <= 1`（本轮就是首条）。另要求非斜杠命令、标题仍为默认值
/// （Python: `title in ("", "新对话")`，这里额外容纳英文默认 "New chat"）。
pub fn should_generate(user_msg: &str, user_turn_count: usize, current_title: &str) -> bool {
    user_turn_count <= 1
        && !user_msg.trim().starts_with('/')
        && matches!(current_title.trim(), "" | "新对话" | "New chat")
}

/// 从模型原始输出得到最终标题；空串表示放弃（调用方保持原标题）。
pub fn finalize_title(raw: &str, pbi_name: &str) -> String {
    let cleaned = clean_title(raw);
    if cleaned.is_empty() {
        return String::new();
    }
    ensure_pbi_prefix(&cleaned, pbi_name)
}

/// 从 state.pbi 快照取友好模型名（未连接返回空串）。
pub fn pbi_name_from_state(pbi: &Value) -> String {
    pbi.get("friendly_name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefix_added_when_missing() {
        assert_eq!(
            ensure_pbi_prefix("销售同比分析", "自驾业务"),
            "[自驾业务] 销售同比分析"
        );
        assert_eq!(
            ensure_pbi_prefix("[自驾业务] 销售", "自驾业务"),
            "[自驾业务] 销售"
        );
        assert_eq!(ensure_pbi_prefix("标题", ""), "标题");
    }

    #[test]
    fn clean_strips_quotes_and_newline() {
        assert_eq!(clean_title("「销量分析」"), "销量分析");
        assert_eq!(clean_title("\"标题\"\n第二行"), "标题");
        assert_eq!(clean_title("【库存】"), "库存");
        // 50 字截断按字符不按字节
        let long = "测".repeat(60);
        assert_eq!(clean_title(&long).chars().count(), 50);
    }

    #[test]
    fn prompt_includes_pbi_hint() {
        assert!(title_system_prompt("自驾业务").contains("自驾业务"));
        assert!(!title_system_prompt("").contains("Power BI 模型"));
    }

    #[test]
    fn trigger_conditions() {
        // Rust 侧在 turn 已落盘后调用：1 = 本轮就是首条
        assert!(should_generate("帮我算销量", 1, "新对话"));
        assert!(should_generate("帮我算销量", 0, ""));
        assert!(!should_generate("/compact", 1, "新对话"));
        assert!(!should_generate("hi", 2, "新对话"));
        assert!(!should_generate("hi", 1, "已有标题"));
        assert!(should_generate("hi", 1, "New chat"));
        assert!(!should_generate("hi", 1, "  新对话  ") == false);
    }

    #[test]
    fn finalize_combines_clean_and_prefix() {
        assert_eq!(
            finalize_title("「销量分析」", "自驾业务"),
            "[自驾业务] 销量分析"
        );
        assert_eq!(finalize_title("   ", "x"), "");
    }

    #[test]
    fn state_pbi_name_extraction() {
        let v: Value = serde_json::json!({"friendly_name": " 自驾业务 "});
        assert_eq!(pbi_name_from_state(&v), "自驾业务");
        assert_eq!(pbi_name_from_state(&serde_json::json!({})), "");
    }
}
