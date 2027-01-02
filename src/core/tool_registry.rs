//! 工具注册表：移植 api.py 的 get_tool_registry 权限面板数据。
//! HIDDEN_TOOLS 默认放行不显示；分组定义逐字对应。

use serde_json::{json, Value};

const HIDDEN: &[&str] = &[
    "format_dax",
    "search_the_web",
    "get_model_schema",
    "save_report",
    "dax_search_functions",
    "search_library_functions",
    "find_table",
    "find_measure",
    "search_model",
    "list_field_parameters",
    "get_field_parameter",
    "get_field_parameter_candidates",
    "agnes_understand_image",
    "agnes_understand_local_image",
    "agnes_generate_image",
];

macro_rules! tools {
    ($(($n:expr,$d:expr)),* $(,)?) => { vec![$(($n,$d)),*] };
}

fn groups() -> Vec<(&'static str, Vec<(&'static str, &'static str)>)> {
    vec![
        (
            "TOM semantic model",
            tools![
                ("execute_dax", "Execute a DAX query and return results"),
                ("add_measure", "Add a measure to the semantic model"),
                ("delete_measure", "Delete a measure from the semantic model"),
                (
                    "create_relationship",
                    "Create a relationship between tables"
                ),
                (
                    "delete_relationship",
                    "Delete a relationship between tables"
                ),
                (
                    "add_calculated_table",
                    "Add a calculated table (DAX expression)"
                ),
                (
                    "create_field_parameter",
                    "Create a Power BI field parameter table (slicer to switch measures/columns)"
                ),
                (
                    "update_field_parameter",
                    "Edit entries of a field parameter table (add/remove fields, rename, reorder)"
                ),
                ("delete_field_parameter", "Delete a field parameter table"),
                ("delete_table", "Delete a table from the semantic model"),
                ("manage_rls_role", "Manage row-level security (RLS) roles"),
            ],
        ),
        (
            "DAX function library",
            tools![
                (
                    "install_library_package",
                    "Install a function library package into the current model"
                ),
                (
                    "get_library_package_functions",
                    "Preview all functions in a package before installing (read-only)"
                ),
                (
                    "get_local_library_function",
                    "Read the full definition of a local library function (read-only)"
                ),
                (
                    "create_local_library_function",
                    "Create a new function in the local library (package is created if missing)"
                ),
                (
                    "update_local_library_function",
                    "Update an existing local library function (can rename)"
                ),
                (
                    "patch_local_library_function",
                    "Patch a text fragment in a local library function (preferred for small edits)"
                ),
                (
                    "delete_local_library_function",
                    "Delete one function from the local library (keep the package and others)"
                ),
                (
                    "delete_local_library_package",
                    "Delete the entire local function library package (irreversible)"
                ),
            ],
        ),
        (
            "PBIP offline project",
            tools![
                (
                    "pbip_scan",
                    "扫描 PBIP 项目概览（表/列/度量值名/关系/页面/文件）"
                ),
                ("pbip_list_files", "列出语义模型 definition 下的 TMDL 文件"),
                (
                    "pbip_read_tmdl",
                    "分段读取 TMDL 原文（offset/max_chars 分页）"
                ),
                ("pbip_read_measure", "读取单个度量值的 DAX 与属性"),
                ("pbip_measure_lineage", "查看度量值依赖关系（可选 Mermaid）"),
                ("pbip_list_pages", "列出报表页面"),
                ("pbip_get_page_layout", "查看页面信息与视觉对象布局"),
                ("pbip_get_visual_bindings", "查看视觉对象绑定的字段"),
                ("pbip_write_tmdl", "整文件写入 TMDL 文件（需审批）"),
                ("pbip_measure_add", "新增度量值"),
                ("pbip_measure_update", "修改已有度量值"),
                ("pbip_measure_delete", "删除度量值（需审批）"),
                ("pbip_apply_theme", "应用 Power BI 主题（需审批）"),
            ],
        ),
        (
            "Agnes AI tools",
            tools![(
                "agnes_save_image",
                "Download images to local disk / PBIP StaticResources"
            ),],
        ),
    ]
}

/// 可选 HTML 图表工具组：与 Python optional_tool_groups() 一致，默认不勾选。
/// 只有勾选后才由 agent_tools::selected() 注册进模型上下文。
pub fn optional_groups() -> Vec<Value> {
    let hint = "未勾选时 AI 完全看不到这组工具，也不会占用上下文 token；勾选后 AI 可直接按预设主题，把 KPI 横排 / KPI 塔 / 洞察框 / 趋势图 / 迷你趋势卡 / 横向条形 / 分段构成条 / 排名卡 / 雷达 / 环形占比 / 份额刻度环 / 点阵占比 / 点阵轮播板 / 进度达成 / 可探索数据表 / 翻转卡片 / 叙事卡 / 封面页 / 读图说明等成品级 HTML 度量值写进模型。";
    let docs = [
        ("list_html_themes", "列出所有可用的 HTML 图表预设主题"),
        ("preview_html_measure", "生成并试算 HTML 度量值，不写入模型"),
        ("add_html_theme", "添加一个 CSS 主题度量值，供多张图表复用"),
        ("add_html_trend_chart", "添加 HTML 趋势图度量值"),
        ("add_html_share_ring", "添加 HTML 份额环度量值"),
        ("add_html_waffle_board", "添加 HTML 点阵轮播板度量值"),
        ("add_html_bar_chart", "添加 HTML 横向条形图度量值"),
        ("add_html_stacked_bar", "添加 HTML 分段构成条度量值"),
        ("add_html_radar_chart", "添加 HTML 雷达图度量值"),
        ("add_html_donut_chart", "添加 HTML 环形占比度量值"),
        ("add_html_progress_bar", "添加 HTML 进度达成度量值"),
        ("add_html_explorer", "添加 HTML 可探索数据表度量值"),
        ("add_html_flip_cards", "添加 HTML 翻转卡片度量值"),
        ("add_html_waffle_chart", "添加 HTML 点阵占比度量值"),
        ("add_html_sparkline_cards", "添加 HTML 迷你趋势卡度量值"),
        ("add_html_kpi_row", "添加 HTML KPI 横排度量值"),
        ("add_html_kpi_tower", "添加 HTML KPI 塔度量值"),
        ("add_html_rank_card", "添加 HTML 排名卡度量值"),
        ("add_html_waterfall", "添加 HTML 瀑布分解度量值"),
        ("add_html_funnel", "添加 HTML 漏斗转化度量值"),
        ("add_html_calendar_heatmap", "添加 HTML 日历热力图度量值"),
        ("add_html_two_series_compare", "添加 HTML 双序列对照度量值"),
        ("add_html_insight_box", "添加 HTML 洞察框度量值"),
        ("add_html_volume_efficiency", "添加 HTML 量效分析度量值"),
        ("add_html_cover", "添加 HTML 封面页度量值"),
        ("add_html_guide", "添加 HTML 读图说明度量值"),
        ("add_html_page", "按页面配方一次生成整页 HTML 度量值"),
    ];
    vec![json!({
        "name": "HTML chart measures",
        "optional": true,
        "default_off": true,
        "hint": hint,
        "tools": docs.iter().map(|(n, d)| json!({"name": n, "doc": d})).collect::<Vec<_>>(),
    })]
}

/// 该工具是否属于「默认放行但不在权限面板展示」的隐藏工具。
pub fn is_hidden(name: &str) -> bool {
    HIDDEN.contains(&name)
}

/// `pbip_enabled` 为 false 时不展示 PBIP 离线项目工具组（实验性功能默认关闭）。
pub fn get_tool_registry(allowed: &[String], pbip_enabled: bool) -> Value {
    let hidden = |n: &str| HIDDEN.contains(&n);
    let mut out_groups = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for (gname, items) in groups() {
        if gname == "PBIP offline project" && !pbip_enabled {
            continue;
        }
        let visible: Vec<Value> = items
            .into_iter()
            .filter(|(n, _)| !hidden(n))
            .map(|(n, d)| {
                seen.insert(n.to_string());
                json!({"name": n, "doc": d})
            })
            .collect();
        if !visible.is_empty() {
            out_groups.push(json!({"name": gname, "tools": visible}));
        }
    }
    // 可选 HTML 图表组单独展示，默认不勾选。
    out_groups.extend(optional_groups());
    json!({
        "success": true,
        "groups": out_groups,
        "allowed": allowed,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn group_names(v: &Value) -> Vec<String> {
        v["groups"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|g| g["name"].as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default()
    }

    #[test]
    fn pbip_group_hidden_until_experimental_enabled() {
        let off = get_tool_registry(&[], false);
        assert!(!group_names(&off)
            .iter()
            .any(|n| n == "PBIP offline project"));
        let on = get_tool_registry(&[], true);
        assert!(group_names(&on).iter().any(|n| n == "PBIP offline project"));
    }
}
