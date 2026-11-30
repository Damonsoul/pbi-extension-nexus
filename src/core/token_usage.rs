//! 会话级 token 用量累计与上下文占比。
//! 以 record.json 的 token_usage 为持久化来源，避免切换会话/重建客户端后计数跳变。

use serde_json::{json, Value};

use super::history;

pub fn estimate_tokens(text: &str) -> i64 {
    let chars = text.chars().count() as i64;
    let cjk = text
        .chars()
        .filter(|c| {
            let u = *c as u32;
            (0x4E00..=0x9FFF).contains(&u)
                || (0x3040..=0x30FF).contains(&u)
                || (0xAC00..=0xD7AF).contains(&u)
        })
        .count() as i64;
    // 中文/日文/韩文约 1 token/字，其余约 4 字符/token。
    (cjk + (chars - cjk + 3) / 4).max(1)
}

pub fn empty() -> Value {
    json!({
        "model": "",
        "input": 0,
        "output": 0,
        "lastInput": 0,
        "lastOutput": 0,
        "auxInput": 0,
        "auxOutput": 0,
        "auxCost": 0.0,
        "cost": 0.0,
        "perTurn": [],
        "counted": 0,
        "calls": {},
    })
}

/// 从磁盘 record.json 恢复累计值，并自愈负数/陈旧 counted。
pub fn load(session_id: &str) -> Value {
    let mut usage = match history::get_conversation(session_id) {
        Ok(Some(rec)) => rec
            .get("root")
            .and_then(|r| r.get("token_usage"))
            .cloned()
            .unwrap_or_else(empty),
        _ => empty(),
    };
    heal(&mut usage);
    usage
}

fn heal(usage: &mut Value) {
    for key in [
        "input",
        "output",
        "lastInput",
        "lastOutput",
        "auxInput",
        "auxOutput",
    ] {
        let v = usage.get(key).and_then(|v| v.as_i64()).unwrap_or(0);
        if v < 0 {
            usage[key] = json!(0);
        }
    }
    let n = usage
        .get("perTurn")
        .and_then(|v| v.as_array())
        .map(|a| a.len())
        .unwrap_or(0);
    usage["counted"] = json!(n);
}

/// 累加一轮对话用量；input/output 为 -1 时按文本估算。
pub fn add_turn(usage: &mut Value, model: &str, input: i64, output: i64) {
    heal(usage);
    usage["model"] = json!(model);
    let input = if input < 0 { 0 } else { input };
    let output = if output < 0 { 0 } else { output };
    usage["input"] = json!(usage["input"].as_i64().unwrap_or(0) + input);
    usage["output"] = json!(usage["output"].as_i64().unwrap_or(0) + output);
    usage["lastInput"] = json!(input);
    usage["lastOutput"] = json!(output);
    let turn = json!({"input": input, "output": output, "tokensTotal": input + output});
    if let Some(arr) = usage["perTurn"].as_array_mut() {
        arr.push(turn);
    } else {
        usage["perTurn"] = json!([turn]);
    }
    heal(usage);
}

/// 前端展示结构：累计 = 主对话 + 辅助调用；上下文占比按 context_window 计算。
pub fn info(usage: &Value, context_window: i64, compact_ratio: f64) -> Value {
    let input = usage.get("input").and_then(|v| v.as_i64()).unwrap_or(0);
    let output = usage.get("output").and_then(|v| v.as_i64()).unwrap_or(0);
    let last_input = usage.get("lastInput").and_then(|v| v.as_i64()).unwrap_or(0);
    let aux_input = usage.get("auxInput").and_then(|v| v.as_i64()).unwrap_or(0);
    let aux_output = usage.get("auxOutput").and_then(|v| v.as_i64()).unwrap_or(0);
    let cost = usage.get("cost").and_then(|v| v.as_f64()).unwrap_or(0.0)
        + usage.get("auxCost").and_then(|v| v.as_f64()).unwrap_or(0.0);
    json!({
        "success": true,
        "model": usage.get("model").and_then(|v| v.as_str()).unwrap_or(""),
        "totalInput": input + aux_input,
        "totalOutput": output + aux_output,
        "lastInput": last_input,
        "lastOutput": usage.get("lastOutput").and_then(|v| v.as_i64()).unwrap_or(0),
        "auxInput": aux_input,
        "auxOutput": aux_output,
        "contextTokens": last_input,
        "contextWindow": context_window,
        "contextPercent": if context_window > 0 { (last_input as f64 / context_window as f64 * 1000.0).round() / 10.0 } else { 0.0 },
        "compactThreshold": if context_window > 0 { (context_window as f64 * compact_ratio).round() as i64 } else { 0 },
        "cost": (cost * 1_000_000.0).round() / 1_000_000.0,
        "perTurn": usage.get("perTurn").cloned().unwrap_or(json!([])),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn estimate_handles_cjk_and_ascii() {
        assert_eq!(estimate_tokens("hello"), 2);
        assert_eq!(estimate_tokens("你好世界"), 4);
    }

    #[test]
    fn add_and_info_accumulate() {
        let mut u = empty();
        add_turn(&mut u, "m", 100, 20);
        add_turn(&mut u, "m", 120, 30);
        assert_eq!(u["input"], json!(220));
        assert_eq!(u["output"], json!(50));
        let i = info(&u, 1000, 0.8);
        assert_eq!(i["totalInput"], json!(220));
        assert_eq!(i["contextPercent"], json!(12.0));
        assert_eq!(i["compactThreshold"], json!(800));
    }
}
