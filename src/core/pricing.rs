//! 细粒度计价：模型 token 单价、辅助调用单价与用量汇总。
//!
//! 本模块只做纯计算，不读写磁盘、不接触凭据；价格表为公开量级的默认估算值，
//! 第三方网关 / 新模型可用 config 的 model_profiles.price_input / price_output 覆盖。

use serde_json::{json, Value};

use super::token_usage;

/// 模型 token 单价：(模型名, input USD/1M tokens, output USD/1M tokens)。
///
/// 取公开量级，仅用于展示估算；标注「默认估算值」的模型无权威公开报价，
/// 实际结算请以服务商账单为准（可用 config 覆盖）。
pub const MODEL_PRICES: &[(&str, f64, f64)] = &[
    // 默认估算值（对齐 DeepSeek 公开量级），可用 config 覆盖
    ("deepseek-v4-flash", 0.27, 1.10),
    ("deepseek-chat", 0.27, 1.10),
    ("deepseek-reasoner", 0.55, 2.19),
    // 默认估算值（第三方网关），可用 config 覆盖
    ("agnes-2.0-flash", 0.10, 0.30),
    // 以下为公开报价量级
    ("gpt-4o-mini", 0.15, 0.60),
    ("gpt-4o", 2.50, 10.00),
    ("claude-3-5-haiku", 0.80, 4.00),
    ("claude-3-5-sonnet", 3.00, 15.00),
    ("gemini-1.5-flash", 0.075, 0.30),
];

/// 回退价：价格表第一项 deepseek-v4-flash。
fn default_price() -> (f64, f64) {
    let (_, input, output) = MODEL_PRICES[0];
    (input, output)
}

/// 精确匹配 → 大小写不敏感包含匹配（取最长命中项）→ 回退 deepseek 默认。
pub fn model_price(model: &str) -> (f64, f64) {
    if model.is_empty() {
        return default_price();
    }
    for (name, input, output) in MODEL_PRICES {
        if *name == model {
            return (*input, *output);
        }
    }
    let needle = model.trim().to_lowercase();
    if needle.is_empty() {
        return default_price();
    }
    let mut best: Option<(usize, f64, f64)> = None;
    for (name, input, output) in MODEL_PRICES {
        let entry = name.to_lowercase();
        if needle.contains(&entry) || entry.contains(&needle) {
            let len = entry.len();
            if best.map_or(true, |(prev, _, _)| len > prev) {
                best = Some((len, *input, *output));
            }
        }
    }
    best.map(|(_, input, output)| (input, output))
        .unwrap_or_else(default_price)
}

/// 按价格表估算美元成本，保留 6 位小数；负 token 数按 0 处理。
pub fn estimate_cost(model: &str, input_tokens: i64, output_tokens: i64) -> f64 {
    let (input_price, output_price) = model_price(model);
    let input = input_tokens.max(0) as f64;
    let output = output_tokens.max(0) as f64;
    let cost = input * input_price / 1_000_000.0 + output * output_price / 1_000_000.0;
    (cost * 1_000_000.0).round() / 1_000_000.0
}

/// 在 token_usage::info 的结果上补齐 cost / currency / unit，不改动已有字段名。
///
/// info 已带 cost（来自 record.json 的真实累计值）：>0 时原样保留；=0 时按价格表
/// 用 totalInput / totalOutput 估算补齐，避免第三方网关模型费用长期显示 0。
pub fn usage_report(usage: &Value, model: &str, context_window: i64, compact_ratio: f64) -> Value {
    let mut report = token_usage::info(usage, context_window, compact_ratio);
    let model = if model.trim().is_empty() {
        report.get("model").and_then(|v| v.as_str()).unwrap_or("")
    } else {
        model
    };
    let total_input = report
        .get("totalInput")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let total_output = report
        .get("totalOutput")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let estimated = estimate_cost(model, total_input, total_output);
    let recorded = report.get("cost").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let cost = if recorded > 0.0 { recorded } else { estimated };
    report["cost"] = json!(cost);
    report["currency"] = json!("USD");
    report["unit"] = json!("per 1M tokens");
    report
}

/// 辅助调用的单次美元价格（只计价，次数由 add_call 记录）。
///
/// - web_search / web_fetch / agnes_chat / agnes_image：公开量级的默认估算值，
///   可用 config 覆盖；
/// - dax_format / pbip_scan：纯本地计算，0.0（只记录次数，不计费用）；
/// - 其它名称：0.0（未计价但仍由 add_call 记录次数）。
pub fn call_price(name: &str) -> f64 {
    match name {
        "web_search" => 0.002,
        "web_fetch" => 0.001,
        "agnes_chat" => 0.0005,
        "agnes_image" => 0.02,
        "dax_format" | "pbip_scan" => 0.0,
        _ => 0.0,
    }
}

/// 在 ledger.calls\[name\] 累加 count 与 cost，返回更新后的 ledger。
pub fn add_call(ledger: &mut Value, name: &str) -> Value {
    let price = call_price(name);
    if !ledger.is_object() {
        *ledger = json!({});
    }
    if let Some(root) = ledger.as_object_mut() {
        let calls = root.entry("calls").or_insert_with(|| json!({}));
        if !calls.is_object() {
            *calls = json!({});
        }
        if let Some(map) = calls.as_object_mut() {
            let entry = map
                .entry(name.to_string())
                .or_insert_with(|| json!({ "count": 0, "cost": 0.0 }));
            if !entry.is_object() {
                *entry = json!({ "count": 0, "cost": 0.0 });
            }
            if let Some(e) = entry.as_object_mut() {
                let count = e.get("count").and_then(|v| v.as_i64()).unwrap_or(0) + 1;
                let raw = e.get("cost").and_then(|v| v.as_f64()).unwrap_or(0.0) + price;
                let cost = (raw * 1_000_000.0).round() / 1_000_000.0;
                e.insert("count".to_string(), json!(count));
                e.insert("cost".to_string(), json!(cost));
            }
        }
    }
    ledger.clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_lookup_exact_and_case_insensitive() {
        assert_eq!(model_price("gpt-4o-mini"), (0.15, 0.60));
        assert_eq!(model_price("GPT-4O-MINI"), (0.15, 0.60));
        // 最长命中：带日期后缀仍应落在 gpt-4o-mini，而不是被 gpt-4o 抢走
        assert_eq!(model_price("gpt-4o-mini-2024-07-18"), (0.15, 0.60));
        assert_eq!(model_price("deepseek-v4-flash"), (0.27, 1.10));
    }

    #[test]
    fn estimate_cost_uses_price_table() {
        assert_eq!(estimate_cost("gpt-4o-mini", 1_000_000, 1_000_000), 0.75);
        assert_eq!(estimate_cost("claude-3-5-haiku", 1_000_000, 1_000_000), 4.8);
        assert_eq!(estimate_cost("gpt-4o-mini", -5, -10), 0.0);
    }

    #[test]
    fn unknown_model_falls_back_to_deepseek() {
        let (input, output) = model_price("no-such-model-xyz");
        let (_, d_in, d_out) = MODEL_PRICES[0];
        assert_eq!((input, output), (d_in, d_out));
        assert_eq!(estimate_cost("no-such-model-xyz", 1_000_000, 0), 0.27);
        assert_eq!(model_price(""), (d_in, d_out));
    }

    #[test]
    fn usage_report_preserves_info_fields_and_adds_metadata() {
        let mut usage = token_usage::empty();
        token_usage::add_turn(&mut usage, "gpt-4o-mini", 1000, 200);
        let report = usage_report(&usage, "gpt-4o-mini", 1000, 0.8);
        // info 的既有字段原样保留
        assert_eq!(report["success"], json!(true));
        assert_eq!(report["model"], json!("gpt-4o-mini"));
        assert_eq!(report["totalInput"], json!(1000));
        assert_eq!(report["totalOutput"], json!(200));
        assert_eq!(report["contextPercent"], json!(100.0));
        assert_eq!(report["compactThreshold"], json!(800));
        for key in [
            "lastInput",
            "lastOutput",
            "auxInput",
            "auxOutput",
            "contextTokens",
            "contextWindow",
            "perTurn",
        ] {
            assert!(report.get(key).is_some(), "missing field {key}");
        }
        // 新增字段
        assert_eq!(report["currency"], json!("USD"));
        assert_eq!(report["unit"], json!("per 1M tokens"));
        assert_eq!(report["cost"], json!(0.00027));
    }

    #[test]
    fn usage_report_keeps_recorded_cost_when_present() {
        let mut usage = token_usage::empty();
        token_usage::add_turn(&mut usage, "gpt-4o-mini", 1000, 200);
        usage["cost"] = json!(0.012345);
        let report = usage_report(&usage, "gpt-4o-mini", 1000, 0.8);
        assert_eq!(report["cost"], json!(0.012345));
    }

    #[test]
    fn add_call_accumulates_count_and_cost() {
        let mut ledger = json!({});
        add_call(&mut ledger, "web_search");
        let after = add_call(&mut ledger, "web_search");
        assert_eq!(after["calls"]["web_search"]["count"], json!(2));
        assert_eq!(after["calls"]["web_search"]["cost"], json!(0.004));
        add_call(&mut ledger, "dax_format");
        add_call(&mut ledger, "unknown_tool");
        assert_eq!(ledger["calls"]["dax_format"]["count"], json!(1));
        assert_eq!(ledger["calls"]["dax_format"]["cost"], json!(0.0));
        assert_eq!(ledger["calls"]["unknown_tool"]["count"], json!(1));
        assert_eq!(ledger["calls"]["unknown_tool"]["cost"], json!(0.0));
    }

    #[test]
    fn call_price_maps_known_aux_calls() {
        assert_eq!(call_price("web_search"), 0.002);
        assert_eq!(call_price("web_fetch"), 0.001);
        assert_eq!(call_price("agnes_chat"), 0.0005);
        assert_eq!(call_price("agnes_image"), 0.02);
        assert_eq!(call_price("dax_format"), 0.0);
        assert_eq!(call_price("pbip_scan"), 0.0);
        assert_eq!(call_price("anything-else"), 0.0);
    }
}
