//! AI 注册的 add_html_* 工具 → Python 版移植生成器的统一分发层。
//!
//! 历史背景：Rust 旧生成器（html_charts_full）只输出 `<div data-v='...'>` 空壳，
//! 在 Power BI 视觉对象里渲染空白。pyport_* 三个模块从 Python 原版逐函数移植，
//! 产出完整 HTML + CSS + 内联脚本的 DAX。本模块负责：
//!   1. 按工具名分发到 21 个生成器；
//!   2. 把工具 schema 的 snake_case 参数同时写成 pyport 模块读取的 camelCase 别名，
//!      避免各模块参数命名差异导致「参数传了但生成器读不到」的静默失败。

use serde_json::{Map, Value};

use crate::core::{pyport_misc, pyport_script, pyport_static};

/// 把规范参数名复制到常见别名，保证 pyport 生成器无论按哪种命名读都能拿到。
fn normalize(args: &Value) -> Value {
    let mut m = args
        .as_object()
        .cloned()
        .unwrap_or_else(|| Map::new());

    // snake_case (AI 工具 schema) → camelCase (Python 原版 / pyport 部分模块)
    let aliases: &[(&str, &str)] = &[
        ("theme_measure", "themeMeasure"),
        ("value_format", "valueFormat"),
        ("value_format", "numberFormat"),
        ("number_format", "numberFormat"),
        ("number_format", "valueFormat"),
        ("max_points", "maxPoints"),
        ("top_n", "topN"),
        ("label_width", "labelWidth"),
        ("ring_size", "ringSize"),
        ("show_pct", "showPct"),
        ("target_format", "targetFormat"),
        ("total_label", "totalLabel"),
        ("hero_measure", "hero"),
        ("hero_measure", "measure"),
        ("sub_measures", "subs"),
        ("hero_label", "label"),
        ("up_is_good", "upIsGood"),
        ("show_area", "showArea"),
        ("show_yoy", "showYoy"),
        ("show_peak", "showPeak"),
        ("show_values", "showValues"),
        ("insight_text", "insightText"),
        ("delta_format", "deltaFormat"),
    ];
    for (from, to) in aliases {
        if m.contains_key(*to) {
            continue;
        }
        if let Some(v) = m.get(*from).cloned() {
            if !v.is_null() {
                m.insert((*to).to_string(), v);
            }
        }
    }

    // measures 数组 → measure（单指标工具的常见写法）
    if !m.contains_key("measure") {
        if let Some(Value::Array(a)) = m.get("measures").cloned() {
            if let Some(first) = a.first() {
                m.insert("measure".into(), first.clone());
            }
        }
    }
    // axis → dimension / category（按工具不同）
    if !m.contains_key("dimension") {
        if let Some(v) = m.get("axis").cloned() {
            m.insert("dimension".into(), v);
        }
    }
    // volume + efficiency → 量效卡的参数（Python 版 variant 模式）
    if !m.contains_key("value") {
        if let Some(v) = m.get("volume").cloned() {
            m.insert("value".into(), v);
        }
    }

    Value::Object(m)
}

/// 按工具名（add_html_xxx 的 xxx 部分）分发到 pyport 生成器。
pub fn build_html_measure(tool: &str, args: &Value) -> Result<String, String> {
    let a = normalize(args);
    match tool {
        // 脚本类
        "add_html_trend_chart" => pyport_script::build_trend_dax(&a),
        "add_html_waffle_board" => pyport_script::build_waffle_board_dax(&a),
        "add_html_explorer" => pyport_script::build_explorer_dax(&a),
        "add_html_flip_cards" => pyport_script::build_flip_cards_dax(&a),
        // 静态类
        "add_html_share_ring" => pyport_static::build_share_ring_dax(&a),
        "add_html_bar_chart" => pyport_static::build_bar_dax(&a),
        "add_html_stacked_bar" => pyport_static::build_stacked_bar_dax(&a),
        "add_html_radar_chart" => pyport_static::build_radar_dax(&a),
        "add_html_donut_chart" => pyport_static::build_donut_dax(&a),
        "add_html_progress_bar" => pyport_static::build_progress_dax(&a),
        "add_html_waffle_chart" => pyport_static::build_waffle_dax(&a),
        "add_html_sparkline_cards" => pyport_static::build_sparkline_cards_dax(&a),
        "add_html_rank_card" => pyport_static::build_rank_card_dax(&a),
        "add_html_waterfall" => pyport_static::build_waterfall_dax(&a),
        "add_html_funnel" => pyport_static::build_funnel_dax(&a),
        "add_html_calendar_heatmap" => pyport_static::build_calendar_heatmap_dax(&a),
        "add_html_two_series_compare" => pyport_static::build_compare_dax(&a),
        // KPI / 展示类
        "add_html_kpi_row" => pyport_misc::build_kpi_row_dax(&a),
        "add_html_kpi_tower" => pyport_misc::build_kpi_tower_dax(&a),
        "add_html_insight_box" => pyport_misc::build_insight_box_dax(&a),
        "add_html_volume_efficiency" => pyport_misc::build_volume_efficiency_dax(&a),
        "add_html_cover" => pyport_misc::build_cover_dax(&a),
        "add_html_guide" => pyport_misc::build_guide_dax(&a),
        "add_html_theme" => pyport_misc::build_theme_dax(&a),
        "add_html_page" => pyport_misc::build_page_dax(&a),
        _ => Err(format!("未知的 HTML 工具：{tool}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn normalize_adds_camel_aliases_without_overwriting() {
        let a = json!({"theme_measure":"[T]","themeMeasure":"[Explicit]","measures":["[M1]","[M2]"]});
        let n = normalize(&a);
        assert_eq!(n["themeMeasure"], "[Explicit]");
        assert_eq!(n["measure"], "[M1]");
    }

    #[test]
    fn dispatch_rejects_unknown_tool() {
        assert!(build_html_measure("add_html_unknown", &json!({})).is_err());
    }
}
