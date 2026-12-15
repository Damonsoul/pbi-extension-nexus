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
    "pbip_read_tmdl",
    "pbip_list_files",
    "pbip_scan",
    "pbip_list_report_files",
    "pbip_read_report",
    "pbip_list_pages",
    "pbip_visual_types",
    "pbip_validate",
    "pbip_backup",
    "pbip_visual_list_roles",
    "pbip_list_backups",
    "pbip_restore",
    "pbip_get_page_layout",
    "pbip_get_visual_bindings",
    "pbip_get_report_field_usage",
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
            "PBIP report operations",
            tools![
                ("pbip_create_page", "在报告中新增可视化页面"),
                ("pbip_add_visual", "在页面中添加视觉对象"),
                ("pbip_add_visual_group", "在页面中添加视觉分组容器"),
                ("pbip_visual_delete", "删除页面中的视觉对象"),
                ("pbip_visual_update", "调整视觉对象的位置/尺寸/可见性"),
                (
                    "pbip_visual_set_container",
                    "调整视觉对象的边框/背景/标题样式"
                ),
                ("pbip_visual_bind", "绑定语义模型字段到视觉对象数据角色"),
                ("pbip_visual_set_slicer_mode", "设置筛选器显示模式"),
                ("pbip_page_delete", "删除页面及其所有视觉对象"),
                ("pbip_page_update", "修改页面属性"),
                ("pbip_page_reorder", "调整页面在标签栏的显示顺序"),
                (
                    "pbip_report_register_image",
                    "在 report.json 中注册图片/主题资源"
                ),
                ("pbip_add_page_navigator", "在页面中添加页导航器"),
                ("pbip_set_report_properties", "设置报告级属性"),
                ("pbip_apply_theme", "应用 Power BI 主题到报告"),
                ("pbip_edit_theme", "编辑已有主题的颜色、名称等属性"),
                ("pbip_write_tmdl", "写入 TMDL 文件"),
                ("pbip_write_report", "写入报告 JSON 文件"),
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

pub fn get_tool_registry(allowed: &[String]) -> Value {
    let hidden = |n: &str| HIDDEN.contains(&n);
    let mut out_groups = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for (gname, items) in groups() {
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
