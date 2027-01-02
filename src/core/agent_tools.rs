//! Agent 工具调度：把已移植的本地能力暴露为 OpenAI function-calling 工具。
//! 前端「工具」页的 allowed_tools 决定本次请求携带哪些工具。

use crate::core::i18n_err::{nx_err, nx_errp};
use crate::core::{
    agnes, config as cfgmod, dax_functions, html_charts, pbip, safe_powershell, web_search,
};
use crate::state::AppState;
use serde_json::{json, Map, Value};

/// 返回全部工具定义（OpenAI tools 数组）。
pub fn definitions() -> Vec<Value> {
    let mut tools = vec![
        tool(
            "web_search",
            "联网搜索，返回标题、链接与摘要",
            json!({
                "type":"object",
                "properties":{"query":{"type":"string","description":"搜索关键词"}},
                "required":["query"]
            }),
        ),
        tool(
            "web_fetch",
            "抓取网页正文",
            json!({
                "type":"object",
                "properties":{"url":{"type":"string"},"offset":{"type":"integer","description":"字符偏移，默认 0"}},
                "required":["url"]
            }),
        ),
        tool(
            "agnes_chat",
            "调用 Agnes AI 文本模型",
            json!({
                "type":"object",
                "properties":{"prompt":{"type":"string"},"system":{"type":"string"}},
                "required":["prompt"]
            }),
        ),
        tool(
            "html_themes",
            "列出可用 HTML 图表主题",
            json!({
                "type":"object",
                "properties":{},
                "required":[]
            }),
        ),
        tool(
            "save_report",
            "把生成的 HTML 分析报告保存到本地文件夹；返回可在聊天中点击打开的文件链接",
            json!({
                "type":"object",
                "properties":{
                    "html":{"type":"string","description":"完整 HTML 报告内容"},
                    "title":{"type":"string","description":"报告标题，用于文件名"},
                    "folder":{"type":"string","description":"Target folder (optional, default %APPDATA%/Nexus/reports)"},
                },
                "required":["html"]
            }),
        ),
        tool(
            "get_model_schema",
            "获取当前实时模型结构：表、列与度量值",
            json!({
                "type":"object","properties":{},"required":[]
            }),
        ),
        tool(
            "find_table",
            "按名称查找表并返回列/度量值概况",
            json!({
                "type":"object",
                "properties":{"name":{"type":"string","description":"表名或表名片段"}},
                "required":["name"]
            }),
        ),
        tool(
            "find_measure",
            "按名称查找度量值及其 DAX、格式与文件夹",
            json!({
                "type":"object",
                "properties":{"name":{"type":"string","description":"度量值名或片段"}},
                "required":["name"]
            }),
        ),
        tool(
            "search_model",
            "按关键词搜索表、列与度量值",
            json!({
                "type":"object",
                "properties":{
                    "query":{"type":"string","description":"搜索关键词"},
                    "kind":{"type":"string","description":"table|column|measure|all，默认 all"}
                },
                "required":["query"]
            }),
        ),
        tool(
            "execute_dax",
            "执行 DAX 查询并返回结果（通常以 EVALUATE 开头）",
            json!({
                "type":"object",
                "properties":{"query":{"type":"string","description":"DAX 查询，如 EVALUATE TOPN(5, 'Sales')"}},
                "required":["query"]
            }),
        ),
        tool(
            "add_measure",
            "在语义模型中新增度量值，可指定文件夹与格式",
            json!({
                "type":"object",
                "properties":{
                    "table":{"type":"string"},
                    "name":{"type":"string"},
                    "expression":{"type":"string","description":"DAX 表达式"},
                    "description":{"type":"string"},
                    "display_folder":{"type":"string"},
                    "format_string":{"type":"string"}
                },
                "required":["table","name","expression"]
            }),
        ),
        tool(
            "delete_measure",
            "删除指定度量值（高危，需用户明确要求）",
            json!({
                "type":"object",
                "properties":{"table_name":{"type":"string"},"measure_name":{"type":"string"}},
                "required":["table_name","measure_name"]
            }),
        ),
        tool(
            "delete_table",
            "删除模型中的表（高危，需用户明确要求）",
            json!({
                "type":"object",
                "properties":{"table_name":{"type":"string"}},
                "required":["table_name"]
            }),
        ),
        tool(
            "create_relationship",
            "创建两表之间的关系（多对一）",
            json!({
                "type":"object",
                "properties":{
                    "from_table":{"type":"string"},"from_col":{"type":"string"},
                    "to_table":{"type":"string"},"to_col":{"type":"string"}
                },
                "required":["from_table","from_col","to_table","to_col"]
            }),
        ),
        tool(
            "delete_relationship",
            "删除两表之间的关系（高危，需用户明确要求）",
            json!({
                "type":"object",
                "properties":{
                    "from_table":{"type":"string"},"from_col":{"type":"string"},
                    "to_table":{"type":"string"},"to_col":{"type":"string"}
                },
                "required":["from_table","from_col","to_table","to_col"]
            }),
        ),
        tool(
            "manage_rls_role",
            "创建或更新行级安全性（RLS）角色",
            json!({
                "type":"object",
                "properties":{
                    "role_name":{"type":"string"},
                    "table_name":{"type":"string"},
                    "dax_filter":{"type":"string"}
                },
                "required":["role_name","table_name","dax_filter"]
            }),
        ),
        tool(
            "add_calculated_table",
            "创建计算表（如日期表）",
            json!({
                "type":"object",
                "properties":{"table_name":{"type":"string"},"expression":{"type":"string"}},
                "required":["table_name","expression"]
            }),
        ),
        tool(
            "format_dax",
            "使用 daxformatter.com 格式化（美化）DAX 代码",
            json!({
                "type":"object",
                "properties":{
                    "expression":{"type":"string"},
                    "short_format":{"type":"boolean","description":"true 时短格式"}
                },
                "required":["expression"]
            }),
        ),
        tool(
            "dax_search_functions",
            "本地检索 DAX 函数语法、示例与文档",
            json!({
                "type":"object",
                "properties":{"query":{"type":"string"},"limit":{"type":"integer"}},
                "required":["query"]
            }),
        ),
        tool(
            "search_library_functions",
            "在函数库（在线库+本地库）中搜索自定义函数",
            json!({
                "type":"object",
                "properties":{
                    "query":{"type":"string"},
                    "scope":{"type":"string","description":"all|online|local，默认 all"},
                    "limit":{"type":"integer","description":"默认 10"}
                },
                "required":["query"]
            }),
        ),
        tool(
            "install_library_package",
            "把函数库包安装进当前模型（写入操作）",
            json!({
                "type":"object",
                "properties":{
                    "package_name":{"type":"string"},
                    "mode":{"type":"string","description":"auto|online|local，默认 auto"},
                    "version":{"type":"string","description":"默认最新"}
                },
                "required":["package_name"]
            }),
        ),
        tool(
            "get_library_package_functions",
            "安装前预览：列出函数包中的全部函数",
            json!({
                "type":"object",
                "properties":{"package_name":{"type":"string"},"mode":{"type":"string"}},
                "required":["package_name"]
            }),
        ),
        tool(
            "get_local_library_function",
            "读取本地库函数的完整 TMDL 定义",
            json!({
                "type":"object",
                "properties":{"package_name":{"type":"string"},"function_name":{"type":"string"}},
                "required":["package_name","function_name"]
            }),
        ),
        tool(
            "create_local_library_function",
            "在本地库新建函数（包不存在时自动创建）",
            json!({
                "type":"object",
                "properties":{
                    "package_name":{"type":"string"},
                    "function_tmdl":{"type":"string","description":"完整 TMDL 函数块"},
                    "description":{"type":"string"},
                    "tags":{"type":"string","description":"逗号分隔，默认 Local"}
                },
                "required":["package_name","function_tmdl"]
            }),
        ),
        tool(
            "update_local_library_function",
            "整体替换本地库函数（可顺带改名）",
            json!({
                "type":"object",
                "properties":{"package_name":{"type":"string"},"function_name":{"type":"string"},"function_tmdl":{"type":"string"}},
                "required":["package_name","function_name","function_tmdl"]
            }),
        ),
        tool(
            "patch_local_library_function",
            "按原文片段局部替换本地库函数",
            json!({
                "type":"object",
                "properties":{
                    "package_name":{"type":"string"},
                    "function_name":{"type":"string"},
                    "old_text":{"type":"string","description":"需与原文逐字一致"},
                    "new_text":{"type":"string"},
                    "replace_all":{"type":"boolean"}
                },
                "required":["package_name","function_name","old_text","new_text"]
            }),
        ),
        tool(
            "delete_local_library_function",
            "从本地库包中删除一个函数",
            json!({
                "type":"object",
                "properties":{"package_name":{"type":"string"},"function_name":{"type":"string"}},
                "required":["package_name","function_name"]
            }),
        ),
        tool(
            "delete_local_library_package",
            "删除整个本地函数库包（不可恢复）",
            json!({
                "type":"object",
                "properties":{"package_name":{"type":"string"}},
                "required":["package_name"]
            }),
        ),
        tool(
            "list_field_parameters",
            "列出模型中的字段参数表",
            json!({
                "type":"object","properties":{},"required":[]
            }),
        ),
        tool(
            "get_field_parameter",
            "读取一张字段参数表的条目",
            json!({
                "type":"object",
                "properties":{"table_name":{"type":"string"}},
                "required":["table_name"]
            }),
        ),
        tool(
            "get_field_parameter_candidates",
            "列出可作为字段参数条目的度量值与列",
            json!({
                "type":"object","properties":{},"required":[]
            }),
        ),
        tool(
            "create_field_parameter",
            "新建 Power BI 字段参数表",
            json!({
                "type":"object",
                "properties":{"table_name":{"type":"string"},"fields":{"type":"string","description":"JSON 数组字符串"}},
                "required":["table_name","fields"]
            }),
        ),
        tool(
            "update_field_parameter",
            "用完整新列表更新字段参数表",
            json!({
                "type":"object",
                "properties":{"table_name":{"type":"string"},"fields":{"type":"string"}},
                "required":["table_name","fields"]
            }),
        ),
        tool(
            "delete_field_parameter",
            "删除字段参数表（需用户明确要求）",
            json!({
                "type":"object",
                "properties":{"table_name":{"type":"string"}},
                "required":["table_name"]
            }),
        ),
    ];
    // HTML 图表可选工具组：默认不注册，权限面板勾选后才暴露给模型。
    // 所有 HTML 工具的目标表与显示文件夹均为显式入参，不再使用固定表/文件夹。
    let html_tool = |name: &str, desc: &str, props: Value, required: &[&str]| {
        let mut props = match props {
            Value::Object(m) => m,
            _ => Map::new(),
        };
        props.insert(
            "table".into(),
            json!({"type":"string","description":"写入度量值的目标表名（必填）"}),
        );
        props.insert(
            "display_folder".into(),
            json!({"type":"string","description":"度量值显示文件夹（可选）"}),
        );
        let mut req: Vec<String> = required.iter().map(|s| s.to_string()).collect();
        if !req.iter().any(|r| r == "table") {
            req.push("table".to_string());
        }
        tool(
            name,
            desc,
            json!({"type":"object","properties":props,"required":req}),
        )
    };
    // 参数名严格对齐 Python 原版 html_charts.py 的 add_html_* 签名：
    // 趋势/占比用 axis，构成类用 dimension，多指标用 measures。
    // 早期 Rust 版把它们统统写成 title+measure，AI 按错误 schema 传参，
    // 生成器拿不到分类列，产出的图表全是错的。
    let s = |d: &str| json!({"type": "string", "description": d});
    let sa = |d: &str| json!({"type": "array", "items": {"type": "string"}, "description": d});
    let theme = || s("预设主题名（iris/…，默认 iris）。见 list_html_themes");
    // theme_measure 必须是模型里已存在的度量值「准确名称」；不要传主题名。
    // 传错会让生成的度量值引用一个不存在的对象、在报表里报错（2026-12-14 事故）。
    let tm = || {
        s("已存在的主题度量值名称，必须与模型中完全一致（可用 find_measure 确认）。留空则使用内联样式；不要填主题名")
    };
    let mut html_tools = vec![
        html_tool(
            "preview_html_measure",
            "生成并试算 HTML 度量值，不写入模型；返回可执行 DAX 与渲染结果",
            json!({"tool": s("要预览的 HTML 工具名，如 add_html_kpi_row"),
                       "args": json!({"type":"object","description":"该 HTML 工具的参数；table/display_folder 可省略"})}),
            &["tool", "args"],
        ),
        html_tool(
            "add_html_theme",
            "添加一个 CSS 主题度量值，供多张图表复用样式",
            json!({"name": s("度量值名称，留空自动按「HTML主题 · <主题名>」命名"),
                       "theme": theme(), "css": s("自定义 CSS，留空则按主题生成完整样式")}),
            &[],
        ),
        html_tool(
            "add_html_trend_chart",
            "添加 HTML 趋势图度量值（单指标折线，自带峰谷标注与同比）",
            json!({"measure": s("要画的度量值，如 [销售额] 或 销售额"),
                       "axis": s("横轴维度列，必须写成 '表'[列]，如 '日期'[年份]"),
                       "title": s("标题，留空自动用「<度量值名> 趋势」"),
                       "subtitle": s("副标题，一句话说清口径"), "badge": s("左上角徽章文字"),
                       "theme": theme(), "order": s("asc（默认）或 desc"),
                       "max_points": json!({"type": "integer", "description": "最多绘制几个点，默认 24"}),
                       "value_format": s("数值格式，如 #,##0 或 0.0%"),
                       "show_area": json!({"type": "boolean"}), "show_yoy": json!({"type": "boolean"}),
                       "show_peak": json!({"type": "boolean"}), "show_values": json!({"type": "boolean"}),
                       "up_is_good": json!({"type": "boolean", "description": "涨用绿色；A股习惯传 false"}),
                       "theme_measure": tm()}),
            &["measure", "axis"],
        ),
        html_tool(
            "add_html_share_ring",
            "添加 HTML 份额环度量值（单指标占比）",
            json!({"measure": s("要画的度量值"), "dimension": s("分类维度列，如 '产品'[名称]"),
                       "title": s("标题"), "theme": theme(), "theme_measure": tm()}),
            &["measure", "dimension"],
        ),
        html_tool(
            "add_html_waffle_board",
            "添加 HTML 点阵轮播板度量值",
            json!({"measure": s("要画的度量值"), "dimension": s("分类维度列"),
                       "title": s("标题"), "theme": theme(), "theme_measure": tm()}),
            &["measure", "dimension"],
        ),
        html_tool(
            "add_html_bar_chart",
            "添加 HTML 横向条形图度量值",
            json!({"measures": sa("要画的度量值列表（可多个）"), "axis": s("分类维度列"),
                       "title": s("标题"), "theme": theme(), "theme_measure": tm()}),
            &["measures", "axis"],
        ),
        html_tool(
            "add_html_stacked_bar",
            "添加 HTML 分段构成条度量值",
            json!({"measures": sa("构成各段的度量值列表"), "axis": s("分类维度列"),
                       "title": s("标题"), "theme": theme(), "theme_measure": tm()}),
            &["measures", "axis"],
        ),
        html_tool(
            "add_html_radar_chart",
            "添加 HTML 雷达图度量值",
            json!({"measures": sa("各轴对应的度量值列表"), "title": s("标题"),
                       "theme": theme(), "theme_measure": tm()}),
            &["measures"],
        ),
        html_tool(
            "add_html_donut_chart",
            "添加 HTML 环形占比度量值",
            json!({"measure": s("要画的度量值"), "axis": s("分类维度列"),
                       "title": s("标题"), "theme": theme(), "theme_measure": tm()}),
            &["measure", "axis"],
        ),
        html_tool(
            "add_html_progress_bar",
            "添加 HTML 进度达成度量值",
            json!({"measure": s("实际值度量值"), "target": s("目标值度量值"),
                       "title": s("标题"), "theme": theme(), "theme_measure": tm()}),
            &["measure", "target"],
        ),
        html_tool(
            "add_html_explorer",
            "添加 HTML 可探索数据表度量值",
            json!({"measures": sa("表格里的度量值列表（最多 5 列）"), "axis": s("分组维度列"),
                       "group_by": s("可选：下钻的子维度列，如 'Sales'[Category]"),
                       "top_n": json!({"type": "integer", "description": "行数上限，默认 20"}),
                       "sort_by": json!({"type": "integer", "description": "按第几列排序，从 1 开始"}),
                       "order": s("排序方向：asc 或 desc（默认 desc）"),
                       "number_format": s("数字格式，如 #,##0.0"),
                       "balance": s("可选：差额列度量值"),
                       "delta": s("可选：同比/环比列度量值"),
                       "title": s("标题"), "theme": theme(), "theme_measure": tm()}),
            &["measures", "axis"],
        ),
        html_tool(
            "add_html_flip_cards",
            "添加 HTML 翻转卡片度量值",
            json!({"measures": sa("卡片对应的度量值列表"), "axis": s("分类维度列"),
                       "title": s("标题"), "theme": theme(), "theme_measure": tm()}),
            &["measures", "axis"],
        ),
        html_tool(
            "add_html_waffle_chart",
            "添加 HTML 点阵占比度量值",
            json!({"measure": s("要画的度量值"), "axis": s("分类维度列"),
                       "title": s("标题"), "theme": theme(), "theme_measure": tm()}),
            &["measure", "axis"],
        ),
        html_tool(
            "add_html_sparkline_cards",
            "添加 HTML 迷你趋势卡度量值",
            json!({"measures": sa("每张卡对应的度量值列表"), "axis": s("时间维度列"),
                       "title": s("标题"), "theme": theme(), "theme_measure": tm()}),
            &["measures", "axis"],
        ),
        html_tool(
            "add_html_kpi_row",
            "添加 HTML KPI 横排度量值（一主多辅）",
            json!({"hero_measure": s("主指标度量值"), "sub_measures": sa("辅助指标度量值列表"),
                       "hero_label": s("主指标标签"), "sub_labels": sa("辅助指标标签列表"),
                       "hero_unit": s("主指标单位"), "title": s("标题"),
                       "theme": theme(), "theme_measure": tm()}),
            &[],
        ),
        html_tool(
            "add_html_kpi_tower",
            "添加 HTML KPI 塔度量值",
            json!({"items": sa("塔上的指标度量值列表"), "title": s("标题"),
                       "theme": theme(), "theme_measure": tm()}),
            &["items"],
        ),
        html_tool(
            "add_html_rank_card",
            "添加 HTML 排名卡度量值",
            json!({"measure": s("用于排名的度量值"), "axis": s("排名维度列"),
                       "title": s("标题"), "theme": theme(), "theme_measure": tm()}),
            &["measure", "axis"],
        ),
        html_tool(
            "add_html_waterfall",
            "添加 HTML 瀑布分解度量值（逐项增减与合计）",
            json!({"measure": s("分解用度量值，正负值表示增减"), "axis": s("分解维度列，如 '产品'[类别]"),
                       "title": s("标题"), "top_n": json!({"type":"integer","description":"最多显示几项，默认 12"}),
                       "order": s("desc（默认）或 asc"), "number_format": s("数字格式，如 #,##0"),
                       "theme": theme(), "theme_measure": tm()}),
            &["measure", "axis"],
        ),
        html_tool(
            "add_html_funnel",
            "添加 HTML 漏斗转化度量值",
            json!({"measure": s("每层规模的度量值"), "axis": s("漏斗阶段维度列"),
                       "title": s("标题"), "top_n": json!({"type":"integer","description":"最多显示几层，默认 12"}),
                       "order": s("desc（默认）或 asc"), "number_format": s("数字格式，如 #,##0"),
                       "theme": theme(), "theme_measure": tm()}),
            &["measure", "axis"],
        ),
        html_tool(
            "add_html_calendar_heatmap",
            "添加 HTML 日历热力图度量值",
            json!({"measure": s("每日聚合度量值"), "date_column": s("日期列，如 '日期'[Date]"),
                       "year": json!({"type":"integer","description":"只看某一年；0 表示全部"}),
                       "title": s("标题"), "number_format": s("数字格式，如 #,##0"),
                       "theme": theme(), "theme_measure": tm()}),
            &["measure", "date_column"],
        ),
        html_tool(
            "add_html_two_series_compare",
            "添加 HTML 双序列对照度量值（当前值与对比值）",
            json!({"measure": s("当前度量值"), "compare_measure": s("对比度量值"),
                       "axis": s("对照维度列"), "title": s("标题"),
                       "top_n": json!({"type":"integer","description":"最多显示几项，默认 12"}),
                       "order": s("desc（默认）或 asc"), "number_format": s("数字格式，如 #,##0"),
                       "theme": theme(), "theme_measure": tm()}),
            &["measure", "compare_measure", "axis"],
        ),
        html_tool(
            "add_html_insight_box",
            "添加 HTML 洞察框度量值（纯文字结论）",
            json!({"title": s("标题"), "body": s("洞察正文"),
                       "theme": theme(), "theme_measure": tm()}),
            &["title", "body"],
        ),
        html_tool(
            "add_html_volume_efficiency",
            "添加 HTML 量效分析度量值",
            json!({"title": s("标题"), "insight_text": s("结论文案"),
                       "volume": s("量指标度量值"), "efficiency": s("效指标度量值"),
                       "theme": theme(), "theme_measure": tm()}),
            &["title", "insight_text"],
        ),
        html_tool(
            "add_html_cover",
            "添加 HTML 封面页度量值",
            json!({"title": s("标题"), "subtitle": s("副标题"),
                       "theme": theme(), "theme_measure": tm()}),
            &["title"],
        ),
        html_tool(
            "add_html_guide",
            "添加 HTML 读图说明度量值",
            json!({"items": sa("说明条目列表"), "title": s("标题"),
                       "theme": theme(), "theme_measure": tm()}),
            &["items"],
        ),
        html_tool(
            "add_html_page",
            "按页面配方一次生成整页 HTML 度量值",
            json!({"recipe": s("页面配方名，见 list_html_themes 或工具说明"),
                       "title": s("页面标题"), "theme": theme(), "theme_measure": tm()}),
            &["recipe"],
        ),
    ];
    tools.append(&mut html_tools);
    tools.append(&mut pbip_tools());
    tools
}

fn tool(name: &str, desc: &str, params: Value) -> Value {
    json!({
        "type": "function",
        "function": {
            "name": name,
            "description": desc,
            "parameters": params,
        }
    })
}

/// PBIP 离线项目工具：配置了 pbip_path 时自动提供给模型，无需在权限面板勾选。
fn pbip_tools() -> Vec<Value> {
    let path_prop =
        json!({"type":"string","description":"PBIP 项目目录（可选，默认使用配置的 PBIP 路径）"});
    let schema = |extra: Value, required: &[&str]| -> Value {
        let mut props = match extra {
            Value::Object(m) => m,
            _ => Map::new(),
        };
        props.insert("path".into(), path_prop.clone());
        let mut obj = Map::new();
        obj.insert("type".into(), json!("object"));
        obj.insert("properties".into(), Value::Object(props));
        obj.insert("required".into(), json!(required));
        Value::Object(obj)
    };
    vec![
        tool(
            "pbip_scan",
            "扫描 PBIP 项目概览：表、列、度量值名称、关系、报表页面、TMDL 文件（不含度量值表达式）",
            schema(json!({}), &[]),
        ),
        tool(
            "pbip_list_files",
            "列出 PBIP 语义模型 definition 下的全部 TMDL 文件（相对路径）",
            schema(json!({}), &[]),
        ),
        tool(
            "pbip_read_tmdl",
            "分段读取 PBIP 的 TMDL 文件原文（按字符分页，默认每次 8000 字符）",
            schema(
                json!({
                    "relative": {"type":"string","description":"相对 definition/ 的 TMDL 路径，如 tables/Sales.tmdl（见 pbip_list_files）"},
                    "offset": {"type":"integer","description":"起始字符偏移，默认 0"},
                    "max_chars": {"type":"integer","description":"本次最多返回字符数，默认 8000"}
                }),
                &["relative"],
            ),
        ),
        tool(
            "pbip_read_measure",
            "读取 PBIP 离线模型中单个度量值的 DAX 表达式与属性",
            schema(
                json!({
                    "table": {"type":"string","description":"表名"},
                    "name": {"type":"string","description":"度量值名称"}
                }),
                &["table", "name"],
            ),
        ),
        tool(
            "pbip_measure_lineage",
            "查看 PBIP 离线模型中度量值的依赖关系（血缘）",
            schema(
                json!({
                    "table": {"type":"string","description":"表名"},
                    "measure": {"type":"string","description":"度量值名称"},
                    "include_columns": {"type":"boolean","description":"是否包含列级依赖，默认 false"},
                    "mermaid": {"type":"boolean","description":"返回 Mermaid 图（默认 false 返回依赖清单）"},
                    "depth": {"type":"integer","description":"mermaid 模式下的深度，默认 2"},
                    "direction": {"type":"string","description":"mermaid 模式方向：down/up/both，默认 both"}
                }),
                &["table", "measure"],
            ),
        ),
        tool(
            "pbip_list_pages",
            "列出 PBIP 报表的页面（页面 id、显示名、尺寸、视觉对象数量）",
            schema(json!({}), &[]),
        ),
        tool(
            "pbip_get_page_layout",
            "查看 PBIP 报表某页的页面信息与全部视觉对象的位置/类型/尺寸",
            schema(
                json!({
                    "page": {"type":"string","description":"页面 id 或显示名（如「第 1 页」）"}
                }),
                &["page"],
            ),
        ),
        tool(
            "pbip_get_visual_bindings",
            "查看 PBIP 报表某视觉对象绑定的字段与数据角色",
            schema(
                json!({
                    "page": {"type":"string","description":"页面 id 或显示名"},
                    "visual": {"type":"string","description":"视觉对象名称/id（见 pbip_get_page_layout）"}
                }),
                &["page", "visual"],
            ),
        ),
        tool(
            "pbip_write_tmdl",
            "整文件写入 PBIP 的 TMDL 文件（覆盖写入，执行前会请求用户审批）。必须提供完整文件内容并遵守 TMDL 语法：用 Tab 缩进（顶层对象声明顶格，属性缩进 1 个 Tab，多行表达式再深 1 个 Tab）；不要写 // 注释，对象说明用与对象同缩进的 /// 行；写前先读取原文件并保留其余内容。只改度量值时优先用 pbip_measure_add / pbip_measure_update。",
            schema(
                json!({
                    "relative": {"type":"string","description":"相对 definition/ 的 TMDL 路径，如 database.tmdl、tables/Sales.tmdl"},
                    "content": {"type":"string","description":"完整的 TMDL 文件内容（Tab 缩进，无 // 注释）"}
                }),
                &["relative", "content"],
            ),
        ),
        tool(
            "pbip_measure_add",
            "在 PBIP 离线模型中新增度量值（写入 TMDL；同名且 force_update=true 时覆盖）",
            schema(
                json!({
                    "table": {"type":"string","description":"写入哪张表"},
                    "name": {"type":"string","description":"度量值名称"},
                    "expression": {"type":"string","description":"DAX 表达式"},
                    "description": {"type":"string","description":"说明（可选）"},
                    "display_folder": {"type":"string","description":"显示文件夹（可选）"},
                    "format_string": {"type":"string","description":"格式字符串（可选）"},
                    "is_hidden": {"type":"boolean","description":"是否隐藏（可选）"},
                    "force_update": {"type":"boolean","description":"同名时是否覆盖，默认 false"}
                }),
                &["table", "name", "expression"],
            ),
        ),
        tool(
            "pbip_measure_update",
            "修改 PBIP 离线模型中已有度量值的表达式/名称/属性（写入 TMDL）",
            schema(
                json!({
                    "table": {"type":"string","description":"度量值所在表"},
                    "name": {"type":"string","description":"原度量值名称"},
                    "new_name": {"type":"string","description":"新名称（可选，留空保持不变）"},
                    "expression": {"type":"string","description":"新 DAX 表达式（可选，留空保持不变）"},
                    "description": {"type":"string","description":"新说明（可选）"},
                    "display_folder": {"type":"string","description":"新显示文件夹（可选）"},
                    "format_string": {"type":"string","description":"新格式字符串（可选）"}
                }),
                &["table", "name"],
            ),
        ),
        tool(
            "pbip_measure_delete",
            "删除 PBIP 离线模型中的度量值（执行前会请求用户审批）",
            schema(
                json!({
                    "table": {"type":"string","description":"度量值所在表"},
                    "name": {"type":"string","description":"度量值名称"}
                }),
                &["table", "name"],
            ),
        ),
        tool(
            "pbip_apply_theme",
            "为 PBIP 报表应用 Power BI 主题（写入 report.json 与主题文件，执行前会请求用户审批）",
            schema(
                json!({
                    "theme_json": {"type":"string","description":"主题 JSON（字符串或对象），包含 name/dataColors 等 Power BI 主题属性"},
                    "theme_name": {"type":"string","description":"主题名称（可选）"},
                    "file_name": {"type":"string","description":"主题文件名（可选，如 MyTheme.json）"},
                    "apply_report_settings": {"type":"boolean","description":"是否同时更新报告设置，默认 true"}
                }),
                &[],
            ),
        ),
    ]
}

/// 读取用户允许的工具名；为空表示不启用工具。
pub fn allowed(cfg: &Map<String, Value>) -> Vec<String> {
    cfg.get("allowed_tools")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

/// 本次请求实际携带的工具定义。
pub fn selected(cfg: &Map<String, Value>) -> Vec<Value> {
    let allowed = allowed(cfg);
    let implicit = [
        "get_model_schema",
        "find_table",
        "find_measure",
        "search_model",
        "save_report",
    ];
    // PBIP 离线项目是实验性功能：开启开关且配置了项目目录时才提供给模型，
    // 即使 allowed_tools 里残留 pbip_* 也不暴露。
    let pbip_on = cfgmod::pbip_experimental_enabled(cfg)
        && !cfgmod::get_str(cfg, "pbip_path").trim().is_empty();
    let picked = |name: &str| {
        if name.starts_with("pbip_") && !pbip_on {
            return false;
        }
        // 隐藏工具（format_dax / dax_search_functions / 字段参数读取等）不在权限面板
        // 展示，用户无法勾选；它们与隐式工具一样始终放行，不能因 allowed_tools 非空被排除。
        crate::core::tool_registry::is_hidden(name)
            || implicit.contains(&name)
            || (pbip_on && name.starts_with("pbip_"))
            || allowed.iter().any(|a| a == name)
    };
    let name_of = |t: &Value| -> String {
        t.get("function")
            .and_then(|f| f.get("name"))
            .and_then(|n| n.as_str())
            .unwrap_or("")
            .to_string()
    };
    if !allowed.is_empty() {
        // 用户在设置中显式选择了工具时，只暴露所选工具；模型读取工具与 PBIP 工具组始终可用。
        return definitions()
            .into_iter()
            .filter(|t| picked(&name_of(t)))
            .collect();
    }
    definitions()
        .into_iter()
        .filter(|t| {
            let name = name_of(t);
            // 可选 HTML 图表组未勾选时完全不注册；其余工具在 empty allowed 时全部可用。
            if name.starts_with("add_html_") || name == "list_html_themes" {
                return false;
            }
            picked(&name)
        })
        .collect()
}

pub fn has_tools(_cfg: &Map<String, Value>) -> bool {
    true
}

async fn model_lookup(
    state: &AppState,
    name: &str,
    args: &Map<String, Value>,
) -> Result<String, String> {
    let pbi = state
        .pbi
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or_else(|| {
            nx_err(
                "AGENT_PBI_NOT_CONNECTED",
                "尚未连接 Power BI 模型，请先在左侧连接实例。",
            )
        })?;
    let port = pbi.get("port").and_then(Value::as_u64).unwrap_or(0) as u16;
    let catalog = pbi.get("catalog").and_then(Value::as_str).unwrap_or("");
    if port == 0 {
        return Err(nx_err(
            "AGENT_PBI_NO_PORT",
            "当前连接缺少端口，请重新连接。",
        ));
    }
    let key = format!("{port}:{catalog}");
    let tree = if let Some(t) = crate::state::cached_model_tree(&key, 60) {
        t
    } else {
        let t = match crate::core::tom_write::model_tree(port, catalog).await {
            Ok(t) => t,
            Err(_) => crate::core::xmla::model_tree_via_adomd(port, catalog).await?,
        };
        crate::state::set_cached_model_tree(key, t.clone());
        t
    };
    let needle = arg_str(args, "name").to_lowercase();
    let query = if needle.is_empty() {
        arg_str(args, "query").to_lowercase()
    } else {
        needle.clone()
    };
    let kind = arg_str(args, "kind");
    let tables = tree
        .get("tables")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if name == "get_model_schema" {
        return Ok(compact(&json!({"success": true, "tables": tables})));
    }
    let mut out = Vec::new();
    for table in tables {
        let tname = table.get("name").and_then(Value::as_str).unwrap_or("");
        let cols = table
            .get("columns")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let meas = table
            .get("measures")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if name == "find_table" && !tname.to_lowercase().contains(&needle) {
            continue;
        }
        if name == "find_measure" || (name == "search_model" && kind != "table") {
            for m in &meas {
                let mn = m.get("name").and_then(Value::as_str).unwrap_or("");
                if mn.to_lowercase().contains(&query) {
                    out.push(json!({"kind":"measure","table":tname,"name":mn,
                        "expression":m.get("expression").and_then(Value::as_str).unwrap_or(""),
                        "description":m.get("description").and_then(Value::as_str).unwrap_or(""),
                        "format_string":m.get("format_string").and_then(Value::as_str).unwrap_or(""),
                        "display_folder":m.get("display_folder").and_then(Value::as_str).unwrap_or("")}));
                }
            }
        }
        if name == "search_model" && kind != "measure" {
            for c in &cols {
                let cn = match c.as_str() {
                    Some(s) => s.to_string(),
                    None => c
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string(),
                };
                if cn.to_lowercase().contains(&query) {
                    out.push(json!({"kind":"column","table":tname,"name":cn}));
                }
            }
        }
        if name == "find_table" || (name == "search_model" && kind != "measure") {
            if query.is_empty() || tname.to_lowercase().contains(&query) {
                out.push(
                    json!({"kind":"table","name":tname,"columns":cols.len(),"measures":meas.len()}),
                );
            }
        }
    }
    Ok(compact(&json!({"success": true, "results": out})))
}

/// 取当前 PBI 连接（端口 + catalog）。
/// Target identity for approval grants: a grant for model A must not
/// auto-allow the same tool/args on model B.
pub fn approval_target(state: &AppState) -> String {
    if let Ok((port, catalog)) = pbi_conn(state) {
        return format!("{port}:{catalog}");
    }
    // 未连接 Power BI 时，PBIP 离线写操作按项目目录区分审批授权（仅实验性开关开启时）。
    let cfg = crate::core::config::load_config();
    let pbip_path = cfgmod::get_str(&cfg, "pbip_path");
    if cfgmod::pbip_experimental_enabled(&cfg) && !pbip_path.trim().is_empty() {
        return format!("pbip:{pbip_path}");
    }
    String::new()
}

fn pbi_conn(state: &AppState) -> Result<(u16, String), String> {
    let pbi = state
        .pbi
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or_else(|| {
            nx_err(
                "AGENT_PBI_NOT_CONNECTED",
                "尚未连接 Power BI 模型，请先在左侧连接实例。",
            )
        })?;
    let port = pbi.get("port").and_then(Value::as_u64).unwrap_or(0) as u16;
    let catalog = pbi
        .get("catalog")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if port == 0 {
        return Err(nx_err(
            "AGENT_PBI_NO_PORT",
            "当前连接缺少端口，请重新连接。",
        ));
    }
    Ok((port, catalog))
}

fn opt(s: &str) -> Option<&str> {
    if s.trim().is_empty() {
        None
    } else {
        Some(s)
    }
}

/// 简化版函数库搜索：本地库按名称/文档匹配，在线库返回市场树提示。
fn search_library_functions(_state: &AppState, query: &str, scope: &str, limit: usize) -> Value {
    let cfg = crate::core::config::load_config();
    let q = query.to_lowercase();
    let mut out = Vec::new();
    if scope != "online" {
        if let Value::Object(pkgs) = crate::core::local_lib::list_packages(&cfg) {
            for (id, meta) in pkgs {
                let code = meta.get("code").and_then(Value::as_str).unwrap_or("");
                for name in crate::core::local_lib::list_function_names(code) {
                    if q.is_empty() || name.to_lowercase().contains(&q) {
                        let doc = crate::core::daxlib_meta::parse_daxlib_functions(code)
                            .into_iter()
                            .find(|f| f.get("name").and_then(Value::as_str) == Some(name.as_str()))
                            .and_then(|f| {
                                f.get("description")
                                    .and_then(Value::as_str)
                                    .map(str::to_string)
                            })
                            .unwrap_or_default();
                        out.push(json!({"name": name, "package": id, "scope": "local", "doc": doc, "installed": true}));
                        if out.len() >= limit {
                            return json!({"success": true, "results": out});
                        }
                    }
                }
            }
        }
    }
    json!({"success": true, "results": out, "note": "在线库请用 install_library_package 前先 get_library_package_functions 预览"})
}

fn arg_str(args: &Map<String, Value>, key: &str) -> String {
    args.get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string()
}

fn arg_bool(args: &Map<String, Value>, key: &str, default: bool) -> bool {
    args.get(key).and_then(|v| v.as_bool()).unwrap_or(default)
}

fn arg_usize(args: &Map<String, Value>, key: &str, default: usize) -> usize {
    args.get(key)
        .and_then(|v| v.as_u64())
        .map(|v| v as usize)
        .unwrap_or(default)
}

/// PBIP 工具的目标目录：显式 path 参数优先，否则取配置中的 pbip_path。
fn pbip_target(cfg: &Map<String, Value>, args: &Map<String, Value>) -> Result<String, String> {
    let p = arg_str(args, "path");
    let target = if p.trim().is_empty() {
        cfgmod::get_str(cfg, "pbip_path")
    } else {
        p
    };
    if target.trim().is_empty() {
        Err(
            "未配置 PBIP 路径：请先在设置中指定 PBIP 项目目录，或在参数 path 中传入项目目录。"
                .to_string(),
        )
    } else {
        Ok(target)
    }
}

/// Python `Repository.get_package_code` 的 Rust 等价：mode=auto 先本地后在线，
/// 显式 local 只读本地库，显式 online/0 只读市场；找不到返回 None。
fn library_package_code(
    config: &crate::core::config::Config,
    id: &str,
    mode: &str,
    version: &str,
) -> (Option<String>, Value, String) {
    let id = id.trim();
    if id.is_empty() {
        return (None, json!({}), String::new());
    }
    let m = mode.trim().to_lowercase();
    let order: &[&str] = match m.as_str() {
        "auto" | "" | "none" => &["local", "online"],
        "online" | "0" => &["online"],
        "local" => &["local"],
        _ => &[],
    };
    for source in order {
        match *source {
            "local" => {
                let pkg = crate::core::local_lib::read_package(config, id);
                if pkg.get("success").and_then(Value::as_bool) != Some(true) {
                    continue;
                }
                let code = pkg.get("code").and_then(Value::as_str).unwrap_or("");
                if code.trim().is_empty() {
                    continue;
                }
                let info = pkg.get("info").cloned().unwrap_or_else(|| json!({}));
                return (Some(code.to_string()), info, "local".to_string());
            }
            "online" => {
                let pkg = crate::core::local_lib::market_package(id, version);
                if pkg.get("success").and_then(Value::as_bool) != Some(true) {
                    continue;
                }
                let code = pkg.get("code").and_then(Value::as_str).unwrap_or("");
                if code.trim().is_empty() {
                    continue;
                }
                let info = pkg.get("info").cloned().unwrap_or_else(|| json!({}));
                return (Some(code.to_string()), info, "online".to_string());
            }
            _ => {}
        }
    }
    (None, json!({}), String::new())
}

/// 按函数名定位并替换/移除一个函数块，保留包级 annotation 与其它函数。
fn replace_function_region(code: &str, name: &str, replacement: &str) -> String {
    let lines: Vec<&str> = code.lines().collect();
    let re = regex::Regex::new(r#"(?i)^\s*function\s+['"]?([^'"\n=]+?)['"]?\s*="#).unwrap();
    let heads: Vec<usize> = lines
        .iter()
        .enumerate()
        .filter_map(|(i, line)| re.captures(line).map(|_| i))
        .collect();
    let target = name.trim().to_lowercase();
    for (idx, &head) in heads.iter().enumerate() {
        let captured = re
            .captures(lines[head])
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().trim().to_lowercase())
            .unwrap_or_default();
        if captured != target {
            continue;
        }
        let mut start = head;
        while start > 0 && lines[start - 1].trim_start().starts_with("///") {
            start -= 1;
        }
        let end = heads.get(idx + 1).copied().unwrap_or(lines.len());
        let mut out: Vec<String> = lines[..start].iter().map(|l| l.to_string()).collect();
        if !replacement.trim().is_empty() {
            out.extend(replacement.lines().map(|l| l.to_string()));
        }
        out.extend(lines[end..].iter().map(|l| l.to_string()));
        return out.join("\n");
    }
    code.to_string()
}

fn compact(v: &Value) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| v.to_string())
}

/// 执行单个工具调用。
pub async fn run(
    state: &AppState,
    cfg: &Map<String, Value>,
    name: &str,
    args: &Map<String, Value>,
) -> Result<String, String> {
    if name.starts_with("pbip_") && !cfgmod::pbip_experimental_enabled(cfg) {
        return Err(
            "PBIP 属于实验性功能，当前未开启。请先在设置中开启 PBIP 实验性功能后再使用。".into(),
        );
    }
    match name {
        "web_search" => {
            let q = arg_str(args, "query");
            Ok(compact(&web_search::search(&state.http, cfg, &q).await))
        }
        "web_fetch" => {
            let url = arg_str(args, "url");
            let offset = args
                .get("offset")
                .and_then(|v| v.as_i64())
                .unwrap_or(0)
                .max(0) as usize;
            Ok(compact(
                &web_search::fetch(&state.http, cfg, &url, offset).await,
            ))
        }
        "pbip_scan" => {
            let target = pbip_target(cfg, args)?;
            Ok(compact(&pbip::scan_pbip_summary(&target)))
        }
        "pbip_list_files" => {
            let target = pbip_target(cfg, args)?;
            Ok(compact(&pbip::list_tmdl_files(&target)))
        }
        "pbip_read_tmdl" => {
            let target = pbip_target(cfg, args)?;
            let relative = arg_str(args, "relative");
            if relative.trim().is_empty() {
                return Ok(compact(
                    &json!({"success": false, "error": "缺少参数 relative，请先调用 pbip_list_files 查看文件列表"}),
                ));
            }
            let r = pbip::read_tmdl_file(&target, &relative);
            if r["success"].as_bool() != Some(true) {
                return Ok(compact(&r));
            }
            let content = r["content"].as_str().unwrap_or("");
            let total = content.chars().count();
            let offset = arg_usize(args, "offset", 0).min(total);
            let max_chars = arg_usize(args, "max_chars", 8000).clamp(500, 40000);
            let slice: String = content.chars().skip(offset).take(max_chars).collect();
            let end = offset + slice.chars().count();
            let truncated = end < total;
            let mut out = json!({
                "success": true,
                "path": relative,
                "content": slice,
                "offset": offset,
                "totalChars": total,
                "truncated": truncated,
                "nextOffset": if truncated { json!(end) } else { Value::Null },
            });
            if truncated {
                out["hint"] = json!(format!(
                    "内容未读完：已返回第 {}-{} 个字符（共 {} 字符），可用 offset={} 继续读取。",
                    offset + 1,
                    end,
                    total,
                    end
                ));
            }
            Ok(compact(&out))
        }
        "pbip_read_measure" => {
            let target = pbip_target(cfg, args)?;
            let table = arg_str(args, "table");
            let name = arg_str(args, "name");
            Ok(compact(&pbip::get_measure(&target, &table, &name)))
        }
        "pbip_measure_lineage" => {
            let target = pbip_target(cfg, args)?;
            let table = arg_str(args, "table");
            let measure = arg_str(args, "measure");
            let include_columns = arg_bool(args, "include_columns", false);
            if arg_bool(args, "mermaid", false) {
                let depth = arg_usize(args, "depth", 2).clamp(1, 6);
                let dir = arg_str(args, "direction");
                let dir = if dir.trim().is_empty() {
                    "both".to_string()
                } else {
                    dir
                };
                Ok(compact(&pbip::measure_lineage_mermaid(
                    &target,
                    &measure,
                    depth,
                    &dir,
                    include_columns,
                )))
            } else {
                Ok(compact(&pbip::get_measure_lineage(
                    &target,
                    &table,
                    &measure,
                    include_columns,
                )))
            }
        }
        "pbip_list_pages" => {
            let target = pbip_target(cfg, args)?;
            Ok(compact(&pbip::list_report_pages(&target)))
        }
        "pbip_get_page_layout" => {
            let target = pbip_target(cfg, args)?;
            let page = arg_str(args, "page");
            if page.trim().is_empty() {
                return Ok(compact(
                    &json!({"success": false, "error": "缺少参数 page，请先调用 pbip_list_pages 查看页面"}),
                ));
            }
            let resolved = match pbip::resolve_page_name(&target, &page) {
                Some(r) => r,
                None => {
                    return Ok(compact(&json!({
                        "success": false,
                        "error": format!("未找到页面 {page}，请用 pbip_list_pages 查看页面 id 与显示名")
                    })))
                }
            };
            let pages = pbip::list_report_pages(&target);
            let info = pages["pages"]
                .as_array()
                .and_then(|a| {
                    a.iter()
                        .find(|p| p["name"].as_str() == Some(resolved.as_str()))
                })
                .cloned()
                .unwrap_or(json!({}));
            let visuals = pbip::list_page_visuals(&target, &resolved);
            if visuals["success"].as_bool() != Some(true) {
                return Ok(compact(&visuals));
            }
            Ok(compact(&json!({
                "success": true,
                "page": info,
                "visuals": visuals["visuals"],
            })))
        }
        "pbip_get_visual_bindings" => {
            let target = pbip_target(cfg, args)?;
            let page = arg_str(args, "page");
            let visual = arg_str(args, "visual");
            Ok(compact(&pbip::get_visual_bindings(&target, &page, &visual)))
        }
        "pbip_write_tmdl" => {
            let target = pbip_target(cfg, args)?;
            let relative = arg_str(args, "relative");
            let content = args.get("content").and_then(|v| v.as_str()).unwrap_or("");
            if relative.trim().is_empty() {
                return Ok(compact(
                    &json!({"success": false, "error": "缺少参数 relative"}),
                ));
            }
            Ok(compact(&pbip::write_tmdl_file(&target, &relative, content)))
        }
        "pbip_measure_add" => {
            let target = pbip_target(cfg, args)?;
            let table = arg_str(args, "table");
            let name = arg_str(args, "name");
            let expr = arg_str(args, "expression");
            let desc = arg_str(args, "description");
            let folder = arg_str(args, "display_folder");
            let fmt = arg_str(args, "format_string");
            let is_hidden = args.get("is_hidden").and_then(|v| v.as_bool());
            let force = arg_bool(args, "force_update", false);
            Ok(compact(&pbip::add_measure(
                &target,
                &table,
                &name,
                &expr,
                opt(&desc),
                opt(&folder),
                opt(&fmt),
                is_hidden,
                force,
            )))
        }
        "pbip_measure_update" => {
            let target = pbip_target(cfg, args)?;
            let table = arg_str(args, "table");
            let name = arg_str(args, "name");
            let new_name = arg_str(args, "new_name");
            let expr = arg_str(args, "expression");
            let desc = arg_str(args, "description");
            let fmt = arg_str(args, "format_string");
            let folder = arg_str(args, "display_folder");
            Ok(compact(&pbip::update_measure(
                &target,
                &table,
                "measure",
                &name,
                &new_name,
                &expr,
                opt(&desc),
                opt(&fmt),
                opt(&folder),
            )))
        }
        "pbip_measure_delete" => {
            let target = pbip_target(cfg, args)?;
            let table = arg_str(args, "table");
            let name = arg_str(args, "name");
            Ok(compact(&pbip::delete_measure(&target, &table, &name)))
        }
        "pbip_apply_theme" => {
            let target = pbip_target(cfg, args)?;
            let theme_json = match args.get("theme_json") {
                Some(Value::String(s)) if !s.trim().is_empty() => Some(s.clone()),
                Some(v @ Value::Object(_)) => Some(v.to_string()),
                _ => None,
            };
            let theme_name = arg_str(args, "theme_name");
            let file_name = arg_str(args, "file_name");
            let apply_settings = arg_bool(args, "apply_report_settings", true);
            Ok(compact(&pbip::apply_report_theme(
                &target,
                theme_json.as_deref(),
                opt(&theme_name),
                opt(&file_name),
                None,
                apply_settings,
            )))
        }
        "agnes_chat" => {
            let prompt = arg_str(args, "prompt");
            let system = args.get("system").and_then(|v| v.as_str());
            let timeout = cfgmod::get_i64(cfg, "http_timeout", 600) as u64;
            agnes::chat_text(&state.http, cfg, &prompt, system, timeout).await
        }
        "html_themes" | "list_html_themes" => Ok(compact(&html_charts::themes_json())),
        "execute_dax" => {
            let q = arg_str(args, "query");
            let (port, catalog) = pbi_conn(state)?;
            Ok(compact(
                &crate::core::xmla::execute(port, &q, &catalog, 100).await?,
            ))
        }
        "add_measure" => {
            let (port, catalog) = pbi_conn(state)?;
            let (desc, folder, fmt) = (
                arg_str(args, "description"),
                arg_str(args, "display_folder"),
                arg_str(args, "format_string"),
            );
            let r = crate::core::tom_write::add_measure(
                port,
                &catalog,
                &arg_str(args, "table"),
                &arg_str(args, "name"),
                &arg_str(args, "expression"),
                opt(&desc),
                opt(&folder),
                opt(&fmt),
                false,
            )
            .await?;
            Ok(compact(&r))
        }
        "delete_measure" => {
            let (port, catalog) = pbi_conn(state)?;
            let r = crate::core::tom_write::delete_measure(
                port,
                &catalog,
                &arg_str(args, "table_name"),
                &arg_str(args, "measure_name"),
            )
            .await?;
            Ok(compact(&r))
        }
        "delete_table" => {
            let (port, catalog) = pbi_conn(state)?;
            let table = arg_str(args, "table_name");
            let script = safe_powershell::build_delete_table_script(port, &catalog, &table).script;
            // TOM writes need Windows PowerShell 5.1; pwsh preloads an
            // incompatible AnalysisServices v14 assembly (see tom_write.rs).
            let r = crate::core::xmla::run_tom_powershell(&script).await?;
            Ok(compact(&json!({"success": true, "result": r})))
        }
        "create_relationship" | "delete_relationship" => {
            let from_t = arg_str(args, "from_table");
            let from_c = arg_str(args, "from_col");
            let to_t = arg_str(args, "to_table");
            let to_c = arg_str(args, "to_col");
            let (port, catalog) = pbi_conn(state)?;
            let script = safe_powershell::build_relationship_script(
                name == "create_relationship",
                port,
                &catalog,
                &from_t,
                &from_c,
                &to_t,
                &to_c,
            )
            .script;
            let r = crate::core::xmla::run_tom_powershell(&script).await?;
            Ok(compact(&json!({"success": true, "result": r})))
        }
        "manage_rls_role" => {
            let (port, catalog) = pbi_conn(state)?;
            let role = arg_str(args, "role_name");
            let table = arg_str(args, "table_name");
            let filter = arg_str(args, "dax_filter");
            let script =
                safe_powershell::build_rls_role_script(port, &catalog, &role, &table, &filter)
                    .script;
            let r = crate::core::xmla::run_tom_powershell(&script).await?;
            Ok(compact(&json!({"success": true, "result": r})))
        }
        "add_calculated_table" => {
            let (port, catalog) = pbi_conn(state)?;
            let table = arg_str(args, "table_name");
            let expr = arg_str(args, "expression");
            if table.is_empty() {
                return Err(nx_errp(
                    "AGENT_CALC_TABLE_NAME_EMPTY",
                    &[],
                    "计算表名称不能为空",
                ));
            }
            if expr.is_empty() {
                return Err(nx_errp(
                    "AGENT_CALC_TABLE_EXPR_EMPTY",
                    &[],
                    "计算表表达式不能为空",
                ));
            }
            // 计算表也走进程内 TOM：此前这条路径用 PowerShell 且把 stderr 包成
            // success:true，实际是 WindowsImpersonationContext 失败却显示成功。
            let payload = json!({
                "op": "tom.apply",
                "action": "createcalculatedtable",
                "port": port,
                "catalog": catalog,
                "table": table,
                "expression": expr,
            });
            if !crate::core::native_dotnet::native_available() {
                return Err(nx_err(
                    "AGENT_CALC_TABLE_NO_CONNECTION",
                    "无法连接本地 Power BI 模型以创建计算表",
                ));
            }
            crate::core::native_dotnet::connect_tom(port)?;
            let r = crate::core::native_dotnet::tom_measure_apply(&payload)?;
            crate::state::clear_model_tree_cache();
            Ok(compact(&r))
        }
        "format_dax" => {
            let expr = arg_str(args, "expression");
            let short = args
                .get("short_format")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let cfg = crate::core::config::load_config();
            let endpoint = crate::core::config::get_str(&cfg, "dax_formatter_endpoint");
            let url = if endpoint.is_empty() {
                "https://api.daxformatter.com/api/daxtextformat".to_string()
            } else {
                endpoint
            };
            // 与 Python 版一致：maxLineLength 0=长行美化，1=短行。
            let body = json!({
                "dax": expr,
                "maxLineLength": if short { 1 } else { 0 },
                "skipSpaceAfterFunctionName": false,
                "listSeparator": ",",
                "decimalSeparator": ".",
                "callerApp": "Nexus",
                "callerVersion": "1.0",
                "serverType": "Offline"
            });
            let resp = match state.http.post(&url).json(&body).send().await {
                Ok(v) => v,
                Err(_) => return Ok(expr),
            };
            let value: Value = match resp.json().await {
                Ok(v) => v,
                Err(_) => return Ok(expr),
            };
            let formatted = value
                .get("formatted")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if formatted.trim().is_empty() {
                return Ok(expr);
            }
            Ok(formatted)
        }
        "dax_search_functions" => {
            let q = arg_str(args, "query");
            let limit = args
                .get("limit")
                .and_then(Value::as_i64)
                .unwrap_or(12)
                .max(1) as usize;
            Ok(dax_functions::search_dax_functions(&q, limit))
        }
        "search_library_functions_old" => {
            let q = arg_str(args, "query");
            let scope = arg_str(args, "scope");
            let limit = args
                .get("limit")
                .and_then(Value::as_i64)
                .unwrap_or(10)
                .max(1) as usize;
            Ok(compact(&search_library_functions(state, &q, &scope, limit)))
        }
        "install_library_package" => {
            let cfg = crate::core::config::load_config();
            let id = arg_str(args, "package_name").trim().to_string();
            let version = arg_str(args, "version").trim().to_string();
            let mode = arg_str(args, "mode").to_lowercase();
            if id.is_empty() {
                return Ok(compact(&json!({"success": false, "msg": "包名不能为空"})));
            }
            let (code, meta, resolved) = library_package_code(&cfg, &id, &mode, &version);
            if code.is_none() {
                return Ok(compact(&json!({
                    "success": false,
                    "msg": format!("未找到函数库包：{id}（可先用 search_library_functions 确认包名）"),
                })));
            }
            let session_path = crate::core::paths::cache_dir().join("mcp-session.json");
            let session: Value = std::fs::read_to_string(&session_path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_else(|| json!({}));
            let port = session.get("port").and_then(Value::as_u64).unwrap_or(0) as u16;
            let catalog = session
                .get("catalog")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if port == 0 || catalog.is_empty() {
                return Ok(compact(&json!({
                    "success": false,
                    "msg": "请先连接 Power BI 模型（connect_to_pbi）",
                })));
            }
            let r = crate::core::tom_write::deploy_tmdl_content(
                port,
                &catalog,
                code.as_deref().unwrap_or(""),
                meta.get("name").and_then(Value::as_str).unwrap_or(&id),
            )
            .await;
            Ok(compact(&match r {
                Ok(mut v) => {
                    if let Some(obj) = v.as_object_mut() {
                        obj.entry("package").or_insert_with(|| {
                            json!(meta.get("name").and_then(Value::as_str).unwrap_or(&id))
                        });
                        obj.entry("version").or_insert_with(|| {
                            json!(meta
                                .get("version")
                                .and_then(Value::as_str)
                                .unwrap_or(&version))
                        });
                        obj.entry("source").or_insert_with(|| json!(&resolved));
                    }
                    v
                }
                Err(e) => {
                    json!({"success": false, "msg": nx_errp("AGENT_INSTALL_FAILED", &[("e", e.clone())], format!("安装失败：{e}"))})
                }
            }))
        }
        "get_library_package_functions" => {
            // 本工具绕过 run 的 cfg 参数，直接用 load_config；测试会在真实配置文件里
            // 写入 local_lib_path，因此这里不能依赖调用方传进来的 cfg 快照。
            let mut cfg = crate::core::config::load_config();
            if let Some(p) = args.get("local_lib_path").and_then(Value::as_str) {
                cfg.insert("local_lib_path".into(), json!(p));
            }
            let id = arg_str(args, "package_name").trim().to_string();
            let mode = arg_str(args, "mode").to_lowercase();
            if id.is_empty() {
                return Ok(compact(&json!({"success": false, "msg": "包名不能为空"})));
            }
            let (code, meta, resolved) = library_package_code(&cfg, &id, &mode, "");
            let Some(code) = code else {
                return Ok(compact(&json!({
                    "success": false,
                    "msg": format!("未找到函数库包：{id}"),
                })));
            };
            let funcs = crate::core::daxlib_meta::parse_daxlib_functions(&code);
            let items: Vec<Value> = funcs
                .iter()
                .map(|f| {
                    let doc = f.get("doc").and_then(Value::as_str).unwrap_or("");
                    let summary = doc
                        .lines()
                        .map(|line| line.trim().trim_start_matches('/').trim())
                        .find(|line| !line.is_empty() && !line.starts_with('@'))
                        .unwrap_or("")
                        .chars()
                        .take(160)
                        .collect::<String>();
                    let signature = f
                        .get("signature")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .chars()
                        .take(300)
                        .collect::<String>();
                    json!({
                        "name": f.get("name").and_then(Value::as_str).unwrap_or(""),
                        "signature": signature,
                        "summary": summary,
                    })
                })
                .collect();
            Ok(compact(&json!({
                "success": true,
                "package": meta.get("name").and_then(Value::as_str).unwrap_or(&id),
                "version": meta.get("version").and_then(Value::as_str).unwrap_or(""),
                "source": resolved,
                "count": items.len(),
                "functions": items,
            })))
        }
        "get_local_library_function" => {
            let mut cfg = crate::core::config::load_config();
            if let Some(p) = args.get("local_lib_path").and_then(Value::as_str) {
                cfg.insert("local_lib_path".into(), json!(p));
            }
            let pkg_id = arg_str(args, "package_name").trim().to_string();
            let fname = arg_str(args, "function_name").trim().to_string();
            if pkg_id.is_empty() {
                return Ok(compact(&json!({"success": false, "msg": "包名不能为空"})));
            }
            let pkg = crate::core::local_lib::read_package(&cfg, &pkg_id);
            if pkg.get("success").and_then(Value::as_bool) != Some(true) {
                return Ok(compact(&json!({
                    "success": false,
                    "msg": format!("本地库中没有包：{pkg_id}"),
                })));
            }
            let canonical = pkg
                .get("info")
                .and_then(|info| info.get("name"))
                .and_then(Value::as_str)
                .unwrap_or(&pkg_id)
                .to_string();
            let code = pkg.get("code").and_then(Value::as_str).unwrap_or("");
            let available = crate::core::local_lib::list_function_names(code);
            match crate::core::local_lib::get_function(code, &fname) {
                Some(tmdl) => Ok(compact(&json!({
                    "success": true,
                    "package": canonical,
                    "function": fname,
                    "tmdl": tmdl,
                }))),
                None => Ok(compact(&json!({
                    "success": false,
                    "msg": format!("包 {canonical} 中没有函数：{fname}"),
                    "available": available,
                }))),
            }
        }
        "create_local_library_function" => {
            let cfg = crate::core::config::load_config();
            let pkg_id = arg_str(args, "package_name").trim().to_string();
            let tmdl = arg_str(args, "function_tmdl");
            let description = arg_str(args, "description");
            let tags = arg_str(args, "tags");
            if pkg_id.is_empty() {
                return Ok(compact(&json!({"success": false, "msg": "包名不能为空"})));
            }
            let names = crate::core::local_lib::list_function_names(&tmdl);
            let name = names.first().cloned().unwrap_or_default();
            if name.is_empty() {
                return Ok(compact(&json!({
                    "success": false,
                    "msg": "函数定义缺少 `function '名称' =` 开头的那一行",
                })));
            }
            let errors = crate::core::daxlib_meta::validate_function_tmdl(&tmdl);
            if !errors.is_empty() {
                return Ok(compact(&json!({
                    "success": false,
                    "msg": format!("函数定义未通过校验：{}", errors.join("；")),
                    "errors": errors,
                    "functions": [],
                    "count": 0,
                })));
            }
            // 与 Python create_local_library_function 一致：已存在的函数不能直接覆盖。
            let existing = crate::core::local_lib::read_package(&cfg, &pkg_id);
            if existing.get("success").and_then(Value::as_bool) == Some(true) {
                let old_names = crate::core::local_lib::list_function_names(
                    existing.get("code").and_then(Value::as_str).unwrap_or(""),
                );
                let dupes: Vec<String> = names
                    .iter()
                    .filter(|n| old_names.iter().any(|o| o.eq_ignore_ascii_case(n)))
                    .cloned()
                    .collect();
                if !dupes.is_empty() {
                    let canonical = existing
                        .get("info")
                        .and_then(|i| i.get("name"))
                        .and_then(Value::as_str)
                        .unwrap_or(&pkg_id);
                    return Ok(compact(&json!({
                        "success": false,
                        "msg": format!(
                            "包 {canonical} 中已存在函数：{}，如需改动请调用 update_local_library_function",
                            dupes.join(", ")
                        ),
                    })));
                }
            }
            let was_existing = existing.get("success").and_then(Value::as_bool) == Some(true);
            let mut r = crate::core::local_lib::save_function_with_meta(
                &cfg,
                &pkg_id,
                &name,
                &tmdl,
                Some(&description),
                Some(&tags),
            );
            if let Some(obj) = r.as_object_mut() {
                obj.insert("action".into(), json!("added"));
                obj.insert("package".into(), json!(&pkg_id));
                obj.insert("package_created".into(), json!(!was_existing));
                obj.insert("count".into(), json!(names.len()));
                let msg = if was_existing {
                    format!(
                        "已在本地库包 {pkg_id} 中新增 {} 个函数：{}",
                        names.len(),
                        names.join(", ")
                    )
                } else {
                    format!(
                        "已创建本地库包 {pkg_id} 并写入 {} 个函数：{}",
                        names.len(),
                        names.join(", ")
                    )
                };
                obj.insert("msg".into(), json!(msg));
            }
            Ok(compact(&r))
        }
        "update_local_library_function" => {
            let cfg = crate::core::config::load_config();
            let pkg_id = arg_str(args, "package_name").trim().to_string();
            let fname = arg_str(args, "function_name").trim().to_string();
            let tmdl = arg_str(args, "function_tmdl");
            if pkg_id.is_empty() {
                return Ok(compact(&json!({"success": false, "msg": "包名不能为空"})));
            }
            let pkg = crate::core::local_lib::read_package(&cfg, &pkg_id);
            if pkg.get("success").and_then(Value::as_bool) != Some(true) {
                return Ok(compact(&json!({
                    "success": false,
                    "msg": format!("本地库中没有包：{pkg_id}"),
                })));
            }
            let canonical = pkg
                .get("info")
                .and_then(|info| info.get("name"))
                .and_then(Value::as_str)
                .unwrap_or(&pkg_id)
                .to_string();
            let code = pkg.get("code").and_then(Value::as_str).unwrap_or("");
            let available = crate::core::local_lib::list_function_names(code);
            let Some(old_tmdl) = crate::core::local_lib::get_function(code, &fname) else {
                return Ok(compact(&json!({
                    "success": false,
                    "msg": format!(
                        "包 {canonical} 中没有函数：{fname}，如需新增请调用 create_local_library_function"
                    ),
                    "available": available,
                })));
            };
            if old_tmdl.trim() == tmdl.trim() {
                return Ok(compact(&json!({
                    "success": true,
                    "action": "unchanged",
                    "function": fname,
                    "package": canonical,
                })));
            }
            let new_name = crate::core::local_lib::list_function_names(&tmdl)
                .first()
                .cloned()
                .unwrap_or_else(|| fname.clone());
            let stripped = replace_function_region(code, &fname, "");
            let r = crate::core::local_lib::save_package_functions(&cfg, &pkg_id, &stripped);
            if r.get("success").and_then(Value::as_bool) != Some(true) {
                return Ok(compact(&r));
            }
            let mut v = crate::core::local_lib::save_function_with_meta(
                &cfg, &pkg_id, &new_name, &tmdl, None, None,
            );
            if let Some(obj) = v.as_object_mut() {
                obj.insert(
                    "action".into(),
                    json!(if new_name.eq_ignore_ascii_case(&fname) {
                        "updated"
                    } else {
                        "renamed"
                    }),
                );
                obj.insert("function".into(), json!(&new_name));
                obj.insert("old_function".into(), json!(&fname));
                obj.insert("package".into(), json!(&canonical));
            }
            Ok(compact(&v))
        }
        "patch_local_library_function" => {
            let cfg = crate::core::config::load_config();
            let pkg_id = arg_str(args, "package_name").trim().to_string();
            let fname = arg_str(args, "function_name").trim().to_string();
            let old_text = arg_str(args, "old_text");
            let new_text = arg_str(args, "new_text");
            let replace_all = args
                .get("replace_all")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if pkg_id.is_empty() {
                return Ok(compact(&json!({"success": false, "msg": "包名不能为空"})));
            }
            if old_text.is_empty() {
                return Ok(compact(
                    &json!({"success": false, "msg": "old_text 不能为空"}),
                ));
            }
            let pkg = crate::core::local_lib::read_package(&cfg, &pkg_id);
            if pkg.get("success").and_then(Value::as_bool) != Some(true) {
                return Ok(compact(&json!({
                    "success": false,
                    "msg": format!("本地库中没有包：{pkg_id}"),
                })));
            }
            let canonical = pkg
                .get("info")
                .and_then(|info| info.get("name"))
                .and_then(Value::as_str)
                .unwrap_or(&pkg_id)
                .to_string();
            let code = pkg.get("code").and_then(Value::as_str).unwrap_or("");
            let available = crate::core::local_lib::list_function_names(code);
            let Some(original) = crate::core::local_lib::get_function(code, &fname) else {
                return Ok(compact(&json!({
                    "success": false,
                    "msg": format!("包 {canonical} 中没有函数：{fname}"),
                    "available": available,
                })));
            };
            let occurrences = original.matches(&old_text).count();
            if occurrences == 0 {
                return Ok(compact(&json!({
                    "success": false,
                    "msg": "在函数中找不到 old_text 片段。请先用 get_local_library_function 读取原文，注意缩进与换行必须完全一致",
                })));
            }
            if occurrences > 1 && !replace_all {
                return Ok(compact(&json!({
                    "success": false,
                    "msg": format!(
                        "该片段在函数中出现 {occurrences} 次；请提供更长的唯一片段，或设置 replace_all=true 全部替换"
                    ),
                    "occurrences": occurrences,
                })));
            }
            let patched = if replace_all {
                original.replace(&old_text, &new_text)
            } else {
                original.replacen(&old_text, &new_text, 1)
            };
            let errors = crate::core::daxlib_meta::validate_function_tmdl(&patched);
            if !errors.is_empty() {
                return Ok(compact(&json!({
                    "success": false,
                    "msg": format!("修改后未通过校验，未写入：{}", errors.join("；")),
                    "errors": errors,
                })));
            }
            let new_name = crate::core::local_lib::list_function_names(&patched)
                .first()
                .cloned()
                .unwrap_or_else(|| fname.clone());
            let stripped = replace_function_region(code, &fname, "");
            let r = crate::core::local_lib::save_package_functions(&cfg, &pkg_id, &stripped);
            if r.get("success").and_then(Value::as_bool) != Some(true) {
                return Ok(compact(&r));
            }
            let mut v = crate::core::local_lib::save_function_with_meta(
                &cfg, &pkg_id, &new_name, &patched, None, None,
            );
            if let Some(obj) = v.as_object_mut() {
                obj.insert("action".into(), json!("patched"));
                obj.insert("function".into(), json!(&new_name));
                obj.insert("package".into(), json!(&canonical));
                obj.insert(
                    "replacements".into(),
                    json!(if replace_all { occurrences } else { 1 }),
                );
            }
            Ok(compact(&v))
        }
        "delete_local_library_function" => {
            let cfg = crate::core::config::load_config();
            let pkg_id = arg_str(args, "package_name").trim().to_string();
            let fname = arg_str(args, "function_name").trim().to_string();
            if pkg_id.is_empty() {
                return Ok(compact(&json!({"success": false, "msg": "包名不能为空"})));
            }
            let pkg = crate::core::local_lib::read_package(&cfg, &pkg_id);
            if pkg.get("success").and_then(Value::as_bool) != Some(true) {
                return Ok(compact(&json!({
                    "success": false,
                    "msg": format!("本地库中没有包：{pkg_id}"),
                })));
            }
            let canonical = pkg
                .get("info")
                .and_then(|info| info.get("name"))
                .and_then(Value::as_str)
                .unwrap_or(&pkg_id)
                .to_string();
            let code = pkg.get("code").and_then(Value::as_str).unwrap_or("");
            let available = crate::core::local_lib::list_function_names(code);
            if crate::core::local_lib::get_function(code, &fname).is_none() {
                return Ok(compact(&json!({
                    "success": false,
                    "msg": format!("包 {canonical} 中没有函数：{fname}"),
                    "available": available,
                })));
            }
            let r = crate::core::local_lib::delete_function(&cfg, &pkg_id, &fname);
            let mut v = r;
            if let Some(obj) = v.as_object_mut() {
                obj.insert(
                    "msg".into(),
                    json!(format!("已从 {canonical} 删除函数 {fname}")),
                );
                obj.insert("package".into(), json!(&canonical));
                obj.insert("function".into(), json!(&fname));
            }
            Ok(compact(&v))
        }
        "delete_local_library_package" => {
            let cfg = crate::core::config::load_config();
            let id = arg_str(args, "package_name").trim().to_string();
            if id.is_empty() {
                return Ok(compact(&json!({"success": false, "msg": "包名不能为空"})));
            }
            let r = crate::core::local_lib::delete_package(&cfg, &id);
            let mut v = r;
            if v.get("success").and_then(Value::as_bool) == Some(true) {
                if let Some(obj) = v.as_object_mut() {
                    obj.insert("msg".into(), json!(format!("已删除本地库包 {id}")));
                }
            }
            Ok(compact(&v))
        }
        "list_field_parameters" => {
            let dir = crate::core::paths::cache_dir().join("field_parameters");
            let mut tables = Vec::new();
            if let Ok(entries) = std::fs::read_dir(&dir) {
                for e in entries.flatten() {
                    if e.path().extension().and_then(|x| x.to_str()) == Some("tmdl") {
                        tables.push(
                            e.file_name()
                                .to_string_lossy()
                                .trim_end_matches(".tmdl")
                                .to_string(),
                        );
                    }
                }
            }
            tables.sort();
            Ok(compact(&json!({"success": true, "tables": tables})))
        }
        "get_field_parameter" => {
            let t = arg_str(args, "table_name");
            let file = crate::core::field_params::parameter_file_name(&t)?;
            let path = crate::core::paths::cache_dir()
                .join("field_parameters")
                .join(file);
            let tmdl = std::fs::read_to_string(&path).map_err(|e| {
                nx_errp(
                    "AGENT_FP_READ_FAILED",
                    &[("table", t.clone()), ("e", e.to_string())],
                    format!("读取字段参数表 {t} 失败: {e}"),
                )
            })?;
            Ok(compact(&json!({"success": true, "table": t, "tmdl": tmdl})))
        }
        "get_field_parameter_candidates" => model_lookup(state, "get_model_schema", args).await,
        "create_field_parameter" | "update_field_parameter" => {
            let table = arg_str(args, "table_name");
            let raw_fields = arg_str(args, "fields");
            let fields: Vec<Value> = serde_json::from_str(&raw_fields).map_err(|e| {
                nx_errp(
                    "AGENT_FP_FIELDS_INVALID",
                    &[("e", e.to_string())],
                    format!("fields 不是合法 JSON 数组: {e}"),
                )
            })?;
            let param = json!({
                "name": table,
                "values": fields,
            });
            let tmdl =
                crate::core::field_params::build_parameter_tmdl(std::slice::from_ref(&param))?;
            let file = crate::core::field_params::parameter_file_name(&table)?;
            let path = crate::core::paths::cache_dir()
                .join("field_parameters")
                .join(file);
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            std::fs::write(&path, tmdl).map_err(|e| e.to_string())?;
            Ok(compact(
                &json!({"success": true, "table": table, "path": path.to_string_lossy()}),
            ))
        }
        "delete_field_parameter" => {
            let table = arg_str(args, "table_name");
            let file = crate::core::field_params::parameter_file_name(&table)?;
            let path = crate::core::paths::cache_dir()
                .join("field_parameters")
                .join(file);
            if path.exists() {
                std::fs::remove_file(&path).map_err(|e| e.to_string())?;
            }
            Ok(compact(
                &json!({"success": true, "table": table, "deleted": true}),
            ))
        }
        "get_model_schema" | "find_table" | "find_measure" | "search_model" => {
            model_lookup(state, name, args).await
        }
        "preview_html_measure" => {
            let tool = arg_str(args, "tool");
            if !tool.starts_with("add_html_") {
                return Err(nx_errp(
                    "AGENT_PREVIEW_HTML_ONLY",
                    &[("tool", tool.clone())],
                    format!("预览只接受 add_html_* 工具：{tool}"),
                ));
            }
            let inner = match args.get("args") {
                Some(Value::Object(m)) => m.clone(),
                _ => Map::new(),
            };
            let expr = crate::core::pyport_dispatch::build_html_measure(
                &tool,
                &Value::Object(inner.clone()),
            )?;
            let (port, catalog) = pbi_conn(state)?;
            let dax = format!("EVALUATE ROW ( \"Html\", {} )", expr);
            let result = crate::core::xmla::execute(port, &dax, &catalog, 1).await?;
            Ok(compact(&json!({
                "success": true,
                "tool": tool,
                "dax": expr,
                "result": result,
            })))
        }
        other if other.starts_with("add_html_") => {
            let (port, catalog) = pbi_conn(state)?;
            let table = {
                let t = arg_str(args, "table");
                if t.is_empty() {
                    arg_str(args, "table_name")
                } else {
                    t
                }
            };
            if table.trim().is_empty() {
                return Err(
                    "HTML 工具缺少目标表 table：请明确指定写入哪张表，不能写入固定表".into(),
                );
            }
            let display_folder = arg_str(args, "display_folder");
            let display_folder = if display_folder.trim().is_empty() {
                None
            } else {
                Some(display_folder.as_str())
            };

            // add_html_theme 写的是 CSS 主题度量值本身，不是图表，单独处理。
            // 对齐 Python add_html_theme：传 css 就用 css，不传就按 theme 生成
            // 覆盖全部 21 个组件的完整 <style>（full_style_html 的 blocks 为空形态），
            // 这样主题度量值与图表内联的 CSS 完全同源。
            if other == "add_html_theme" {
                let name = arg_str(args, "name");
                let theme = {
                    let t = arg_str(args, "theme");
                    if t.is_empty() {
                        crate::core::html_charts::DEFAULT_THEME.to_string()
                    } else {
                        t
                    }
                };
                let expr = {
                    let mut a = args.clone();
                    if !a.contains_key("theme") || arg_str(&a, "theme").trim().is_empty() {
                        a.insert("theme".into(), json!(theme));
                    }
                    crate::core::pyport_dispatch::build_html_measure(
                        "add_html_theme",
                        &Value::Object(a),
                    )?
                };
                let measure_name = if name.trim().is_empty() {
                    // 与原版一致：主题度量值按「HTML主题 · <主题名>」命名。
                    format!(
                        "HTML主题 · {}",
                        crate::core::html_charts::theme_label(&theme)
                    )
                } else {
                    name
                };
                let r = crate::core::tom_write::add_measure(
                    port,
                    &catalog,
                    &table,
                    &measure_name,
                    &expr,
                    None,
                    display_folder,
                    None,
                    true,
                )
                .await?;
                return Ok(compact(&r));
            }

            // 其余 add_html_* 一律走 html_charts_full 的完整模板生成器。
            // Python 版本就是这样：每个工具对应一个 build_*_dax，产出带
            // CSS + SVG 的网页级 HTML 度量值。此前这里只拼了一个 <div>，
            // 模板从未被调用，AI 生成的「图表」其实只是纯文本标签。
            let chart_type = match other {
                "add_html_trend_chart" => "trend",
                "add_html_share_ring" => "share_ring",
                "add_html_waffle_board" => "waffle_board",
                "add_html_bar_chart" => "bar",
                "add_html_stacked_bar" => "stacked_bar",
                "add_html_radar_chart" => "radar",
                "add_html_donut_chart" => "donut",
                "add_html_progress_bar" => "progress",
                "add_html_explorer" => "explorer",
                "add_html_flip_cards" => "flip_cards",
                "add_html_waffle_chart" => "waffle",
                "add_html_sparkline_cards" => "sparkline",
                "add_html_kpi_row" => "kpi_row",
                "add_html_kpi_tower" => "kpi_tower",
                "add_html_rank_card" => "rank_card",
                "add_html_waterfall" => "waterfall",
                "add_html_funnel" => "funnel",
                "add_html_calendar_heatmap" => "calendar_heatmap",
                "add_html_two_series_compare" => "two_series_compare",
                "add_html_insight_box" => "insight_box",
                "add_html_volume_efficiency" => "volume_efficiency",
                "add_html_cover" => "cover",
                "add_html_guide" => "guide",
                // add_html_page 走 add_html_page 生成整页，单独分支。
                _ => "",
            };

            if other == "add_html_page" {
                let expr = crate::core::pyport_dispatch::build_html_measure(
                    "add_html_page",
                    &Value::Object(args.clone()),
                )?;
                let title = {
                    let t = arg_str(args, "title");
                    if t.is_empty() {
                        "HTML 页面".to_string()
                    } else {
                        t
                    }
                };
                let r = crate::core::tom_write::add_measure(
                    port,
                    &catalog,
                    &table,
                    &format!("HTML · {title}"),
                    &expr,
                    None,
                    display_folder,
                    None,
                    true,
                )
                .await?;
                return Ok(compact(&r));
            }

            if chart_type.is_empty() {
                return Err(nx_errp(
                    "AGENT_UNKNOWN_HTML_TOOL",
                    &[("other", other.to_string())],
                    format!("未知的 HTML 工具：{other}"),
                ));
            }

            // 把工具参数映射成模板生成器认识的形状。
            //
            // Python 原版各工具的参数名是 axis / dimension / measures，而
            // html_charts_full 的生成器统一读 category / measure。早期 Rust 版
            // 把工具 schema 也写成了 title+measure，AI 按 schema 传参后生成器
            // 拿不到分类列，产出的图全是错的。这里做一次显式别名映射，
            // 让两边都能工作（生成器不动，避免破坏已验证的模板）。
            let mut chart_args = args.clone();
            let alias = |m: &mut Map<String, Value>, from: &str, to: &str| {
                if m.contains_key(to) {
                    return;
                }
                if let Some(v) = m.get(from).cloned() {
                    // measures 允许是数组：取第一个作为主指标。
                    let v = match &v {
                        Value::Array(a) => a.first().cloned().unwrap_or(Value::Null),
                        other => other.clone(),
                    };
                    if !v.is_null() {
                        m.insert(to.to_string(), v);
                    }
                }
            };
            alias(&mut chart_args, "axis", "category");
            alias(&mut chart_args, "dimension", "category");
            alias(&mut chart_args, "measures", "measure");
            alias(&mut chart_args, "hero_measure", "measure");
            // 各工具 schema 的字段名与生成器不一致，统一映射：
            // kpi_tower 用 items、kpi_row 用 sub_measures、
            // volume_efficiency 用 volume/efficiency、rank_card 用 axis。
            // 之前只映射了 measures，AI 按 schema 传 items/sub_measures 时
            // 生成器报「缺少度量值」，整张图写不出来（2026-12-14 实测）。
            alias(&mut chart_args, "volume", "measure");
            if !chart_args.contains_key("series") {
                // guide/cover 的 items 是文字条目而非度量值，只有 kpi_tower 才是度量值列表。
                for key in if chart_type == "kpi_tower" {
                    vec!["measures", "items", "sub_measures"]
                } else {
                    vec!["measures", "sub_measures"]
                } {
                    if let Some(Value::Array(a)) = args.get(key).cloned() {
                        if a.len() > 1 {
                            chart_args.insert("series".into(), Value::Array(a));
                            break;
                        }
                    }
                }
                // 量效卡：volume + efficiency 两个独立度量值 → series
                if !chart_args.contains_key("series") {
                    let mut ve = Vec::new();
                    for k in ["volume", "efficiency"] {
                        if let Some(v) = args
                            .get(k)
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.trim().is_empty())
                        {
                            ve.push(json!(v));
                        }
                    }
                    if ve.len() > 1 {
                        chart_args.insert("series".into(), Value::Array(ve));
                    }
                }
            }
            chart_args.insert("type".into(), json!(chart_type));
            // theme 是内置调色板键；theme_measure 是模型里已有的 CSS 主题度量值，
            // 生成后要在表达式前拼接它，见下方 prefix。
            if !chart_args.contains_key("theme") {
                chart_args.insert("theme".into(), json!(html_charts::DEFAULT_THEME));
            }
            // 切换到 Python 原版移植的生成器：产出完整 HTML + CSS + 内联脚本，
            // 在 Power BI 视觉对象里能真正渲染（旧 html_charts_full 的 data-v 空壳是空白的）。
            // 生成器自己处理 theme_measure（不内联 CSS，改引用主题度量值）；
            // 这里只做存在性校验，不存在就去掉参数让生成器回退内联样式。
            let theme_measure = arg_str(args, "theme_measure");
            let theme_measure = theme_measure.trim();
            let mut theme_note = None;
            let effective_args: Value = if theme_measure.is_empty() {
                Value::Object(args.clone())
            } else {
                let exists = crate::core::native_dotnet::measure_exists_globally(
                    port,
                    &catalog,
                    theme_measure,
                )
                .unwrap_or(false);
                if exists {
                    Value::Object(args.clone())
                } else {
                    theme_note = Some(format!(
                        "未找到主题度量值 [{theme_measure}]，已改用内联样式（图表可正常显示）。\
                        如需复用主题，请先调用 add_html_theme 创建它，再按模型中的准确名称传入 theme_measure。"
                    ));
                    let mut a = args.clone();
                    a.remove("theme_measure");
                    a.remove("themeMeasure");
                    Value::Object(a)
                }
            };
            let expr = crate::core::pyport_dispatch::build_html_measure(other, &effective_args)?;

            let title = {
                let t = arg_str(args, "title");
                if t.is_empty() {
                    chart_type.to_string()
                } else {
                    t
                }
            };
            let r = crate::core::tom_write::add_measure(
                port,
                &catalog,
                &table,
                &format!("HTML · {title}"),
                &expr,
                None,
                display_folder,
                None,
                true,
            )
            .await?;
            if let Some(note) = theme_note {
                let mut v = r;
                if let Some(obj) = v.as_object_mut() {
                    obj.insert("theme_warning".into(), json!(note));
                }
                return Ok(compact(&v));
            }
            Ok(compact(&r))
        }
        "save_report" => {
            let html = arg_str(args, "html");
            if html.trim().is_empty() {
                return Err(nx_errp(
                    "AGENT_REPORT_HTML_EMPTY",
                    &[],
                    "报告 HTML 内容不能为空",
                ));
            }
            let title = arg_str(args, "title");
            let folder = arg_str(args, "folder");
            let dir = if folder.trim().is_empty() {
                crate::core::paths::cache_dir().join("reports")
            } else {
                std::path::PathBuf::from(folder)
            };
            std::fs::create_dir_all(&dir).map_err(|e| {
                nx_errp(
                    "AGENT_REPORT_DIR_FAILED",
                    &[("e", e.to_string())],
                    format!("创建报告目录失败: {e}"),
                )
            })?;
            let safe_title: String = if title.trim().is_empty() {
                "report".to_string()
            } else {
                title
                    .trim()
                    .chars()
                    .map(|c| {
                        if c.is_alphanumeric() || c == '_' || c == '-' || c == ' ' {
                            c
                        } else {
                            '_'
                        }
                    })
                    .collect::<String>()
                    .trim()
                    .to_string()
            };
            let stamp = chrono::Local::now().format("%Y%m%d_%H%M%S").to_string();
            let path = dir.join(format!("{}_{}.html", safe_title, stamp));
            std::fs::write(&path, html.as_bytes()).map_err(|e| {
                nx_errp(
                    "AGENT_REPORT_SAVE_FAILED",
                    &[("e", e.to_string())],
                    format!("保存报告失败: {e}"),
                )
            })?;
            let full = path.to_string_lossy().to_string();
            Ok(compact(&json!({
                "success": true,
                "path": full,
                "title": title,
                "message": format!("报告已保存：{}", full),
                "open_url": format!("file:///{}", full.replace(char::from(92), "/"))
            })))
        }
        other => Err(nx_errp(
            "AGENT_UNKNOWN_TOOL",
            &[("other", other.to_string())],
            format!("未知工具: {other}"),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selected_respects_allowed_tools() {
        let mut cfg = Map::new();
        let implicit = selected(&cfg);
        // 空 allowed_tools：5 个隐式工具 + 不在权限面板展示的隐藏工具（默认放行）。
        let implicit_names: Vec<String> = implicit
            .iter()
            .map(|t| t["function"]["name"].as_str().unwrap_or("").to_string())
            .collect();
        for must in [
            "get_model_schema",
            "find_table",
            "find_measure",
            "search_model",
            "save_report",
            "format_dax",
            "dax_search_functions",
            "get_field_parameter",
        ] {
            assert!(
                implicit_names.iter().any(|n| n == must),
                "默认应提供 {must}，实际: {implicit_names:?}"
            );
        }
        assert!(!implicit_names.iter().any(|n| n == "delete_measure"));
        assert_eq!(implicit.len(), 11, "5 个隐式工具 + 6 个已定义隐藏工具");
        cfg.insert("allowed_tools".into(), json!(["web_search"]));
        let tools = selected(&cfg);
        assert!(tools.len() >= 4);
        assert!(tools.iter().any(|t| t
            .get("function")
            .and_then(|f| f.get("name"))
            .and_then(|n| n.as_str())
            == Some("web_search")));
        assert!(tools.iter().any(|t| t
            .get("function")
            .and_then(|f| f.get("name"))
            .and_then(|n| n.as_str())
            == Some("get_model_schema")));
        assert_eq!(
            definitions().len(),
            73,
            "应迁移 Python ALL_TOOLS + 可选 HTML 工具 + 原内置工具 + PBIP 离线工具"
        );
    }

    #[test]
    fn selected_exposes_pbip_tools_only_when_path_configured() {
        let names = |cfg: &Map<String, Value>| -> Vec<String> {
            selected(cfg)
                .iter()
                .map(|t| t["function"]["name"].as_str().unwrap_or("").to_string())
                .collect()
        };
        let mut cfg = Map::new();
        cfg.insert("allowed_tools".into(), json!(["web_search"]));
        assert!(!names(&cfg).iter().any(|n| n.starts_with("pbip_")));
        // 仅配置路径但未开启实验性开关时不暴露 PBIP 工具。
        cfg.insert("pbip_path".into(), json!("D:/Project/tmp/html示例"));
        assert!(!names(&cfg).iter().any(|n| n.starts_with("pbip_")));
        // 即使权限面板里残留 pbip_* 勾选，开关关闭时也不暴露。
        cfg.insert("allowed_tools".into(), json!(["web_search", "pbip_scan"]));
        assert!(!names(&cfg).iter().any(|n| n.starts_with("pbip_")));
        cfg.insert("allowed_tools".into(), json!(["web_search"]));
        cfg.insert("pbip_experimental".into(), json!(true));
        let with_path = names(&cfg);
        assert!(with_path.iter().any(|n| n == "pbip_scan"));
        assert!(with_path.iter().any(|n| n == "pbip_get_page_layout"));
        assert!(with_path.iter().any(|n| n == "web_search"));
        assert!(with_path.iter().any(|n| n == "get_model_schema"));
        let pbip_count = with_path.iter().filter(|n| n.starts_with("pbip_")).count();
        assert_eq!(pbip_count, 13);
    }

    #[test]
    fn html_tools_expose_table_and_display_folder_inputs() {
        let defs = definitions();
        let html: Vec<&Value> = defs
            .iter()
            .filter(|d| {
                d["function"]["name"]
                    .as_str()
                    .unwrap_or("")
                    .starts_with("add_html_")
            })
            .collect();
        assert!(html.len() >= 20, "HTML tool group missing: {}", html.len());
        for d in &html {
            let params = &d["function"]["parameters"];
            assert!(
                params["properties"]["table"].is_object(),
                "{} missing table input",
                d["function"]["name"]
            );
            assert!(
                params["properties"]["display_folder"].is_object(),
                "{} missing display_folder input",
                d["function"]["name"]
            );
            let required = params["required"].as_array().unwrap();
            assert!(
                required.iter().any(|r| r == "table"),
                "{} table not required",
                d["function"]["name"]
            );
        }
        assert!(!html
            .iter()
            .any(|d| serde_json::to_string(d).unwrap().contains("__NexusTheme")));
    }

    #[tokio::test]
    async fn html_tool_rejects_missing_table_without_writing_fixed_table() {
        let state = crate::state::AppState::new().unwrap();
        *state.pbi.lock().unwrap() = Some(json!({"port": 62313, "catalog": "Model"}));
        let cfg = crate::core::config::load_config();
        let mut args = Map::new();
        args.insert("title".into(), json!("Demo"));
        args.insert("css".into(), json!("body{}"));
        let result = run(&state, &cfg, "add_html_theme", &args).await;
        let err = result
            .err()
            .unwrap_or_else(|| "unexpected success".to_string());
        assert!(err.contains("缺少目标表"), "err={err}");
    }

    /// 回归：工具参数名必须与 Python 原版 html_charts.py 的 add_html_* 签名一致。
    /// 早期 Rust 版把 axis/dimension/measures 统统写成 title+measure，
    /// AI 按错误 schema 传参，生成器拿不到分类列，产出的图表全是错的。
    #[test]
    fn html_tool_required_params_match_python_signatures() {
        // (工具名, 原版必需参数)
        let expected: &[(&str, &[&str])] = &[
            ("add_html_trend_chart", &["measure", "axis"]),
            ("add_html_share_ring", &["measure", "dimension"]),
            ("add_html_waffle_board", &["measure", "dimension"]),
            ("add_html_bar_chart", &["measures", "axis"]),
            ("add_html_stacked_bar", &["measures", "axis"]),
            ("add_html_radar_chart", &["measures"]),
            ("add_html_donut_chart", &["measure", "axis"]),
            ("add_html_progress_bar", &["measure", "target"]),
            ("add_html_explorer", &["measures", "axis"]),
            ("add_html_flip_cards", &["measures", "axis"]),
            ("add_html_waffle_chart", &["measure", "axis"]),
            ("add_html_sparkline_cards", &["measures", "axis"]),
            ("add_html_kpi_tower", &["items"]),
            ("add_html_rank_card", &["measure", "axis"]),
            ("add_html_waterfall", &["measure", "axis"]),
            ("add_html_funnel", &["measure", "axis"]),
            ("add_html_calendar_heatmap", &["measure", "date_column"]),
            (
                "add_html_two_series_compare",
                &["measure", "compare_measure", "axis"],
            ),
            ("add_html_insight_box", &["title", "body"]),
            ("add_html_volume_efficiency", &["title", "insight_text"]),
            ("add_html_cover", &["title"]),
            ("add_html_guide", &["items"]),
            ("add_html_page", &["recipe"]),
        ];
        let defs = definitions();
        for (tool, params) in expected {
            let d = defs
                .iter()
                .find(|d| d["function"]["name"].as_str() == Some(tool))
                .unwrap_or_else(|| panic!("缺少工具 {tool}"));
            let required: Vec<String> = d["function"]["parameters"]["required"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|v| v.as_str())
                .map(|s| s.to_string())
                .filter(|s| s != "table") // table 是 Rust 版附加的目标表参数
                .collect();
            for p in *params {
                assert!(
                    required.iter().any(|r| r == p),
                    "{tool} 缺少必需参数 {p}（当前：{required:?}）"
                );
            }
        }
    }

    /// 回归：add_html_* 必须调用 html_charts_full 的完整模板生成器，
    /// 而不是像旧实现那样拼一个 <div><strong>标题</strong></div> 的占位符。
    #[test]
    fn html_tools_render_real_chart_templates() {
        use crate::core::html_charts_full;
        let cases: &[(&str, Value)] = &[
            (
                "add_html_trend_chart",
                json!({"title": "趋势", "measure": "Sales", "category": "DimDate[Month]"}),
            ),
            (
                "add_html_kpi_row",
                json!({"title": "KPI", "measure": "Sales"}),
            ),
            (
                "add_html_bar_chart",
                json!({"title": "条形", "measure": "Sales", "category": "Product[Name]"}),
            ),
            (
                "add_html_share_ring",
                json!({"title": "份额", "measure": "Sales", "category": "Product[Name]"}),
            ),
        ];
        for (tool, args) in cases {
            let chart_type = match *tool {
                "add_html_trend_chart" => "trend",
                "add_html_kpi_row" => "kpi_row",
                "add_html_bar_chart" => "bar",
                "add_html_share_ring" => "share_ring",
                _ => unreachable!(),
            };
            let mut chart_args = args.as_object().unwrap().clone();
            // 与 dispatch 相同的别名映射：axis → category。
            if let Some(v) = chart_args.get("axis").cloned() {
                chart_args.insert("category".into(), v);
            }
            chart_args.insert("type".into(), json!(chart_type));
            chart_args.insert("theme".into(), json!("iris"));
            let expr = html_charts_full::build_chart_dax(&Value::Object(chart_args))
                .unwrap_or_else(|e| panic!("{tool} 生成失败: {e}"));
            // 完整模板会带 CSS 变量、SVG 或 HTML 结构，而不是单个 div。
            let looks_like_template = expr.contains("--ink")
                || expr.contains("<svg")
                || expr.contains("<table")
                || expr.contains("<div class=")
                || expr.contains("display:")
                || expr.contains("background:");
            assert!(looks_like_template, "{tool} 未产出完整模板，实际：{expr}");
            assert!(
                expr.len() > 400,
                "{tool} 表达式过短（{} 字节），疑似仍走占位符",
                expr.len()
            );
            assert!(
                !expr.starts_with("\"<div><strong>"),
                "{tool} 仍是旧的占位 div"
            );
        }
    }

    #[tokio::test]
    async fn library_tools_respect_local_mode_and_manifest() {
        let root = std::env::temp_dir().join(format!("nexus-lib-tools-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("ToolTest").join("lib")).unwrap();
        std::fs::write(
            root.join("ToolTest").join("manifest.daxlib"),
            r#"{"id":"ToolTest","version":"1.0.0","description":"local","authors":"User","tags":["Local"]}"#,
        )
        .unwrap();
        let code = "function 'ToolTest.Echo' = (x : STRING = \"ok\") => x & \"!!!\"\n";
        std::fs::write(
            root.join("ToolTest").join("lib").join("functions.tmdl"),
            code,
        )
        .unwrap();

        let state = crate::state::AppState::new().unwrap();
        let mut cfg = crate::core::config::load_config();
        cfg.insert(
            "local_lib_path".into(),
            json!(root.to_string_lossy().to_string()),
        );

        let mut args = Map::new();
        args.insert("package_name".into(), json!("ToolTest"));
        args.insert("mode".into(), json!("local"));
        args.insert(
            "local_lib_path".into(),
            json!(root.to_string_lossy().to_string()),
        );
        let res = run(&state, &cfg, "get_library_package_functions", &args)
            .await
            .unwrap();
        let v: Value = serde_json::from_str(&res).unwrap();
        assert_eq!(v["success"], true, "res={res}");
        assert_eq!(v["source"], "local");
        assert_eq!(v["count"], 1);
        assert_eq!(v["functions"][0]["name"], "ToolTest.Echo");

        let mut args = Map::new();
        args.insert("package_name".into(), json!("ToolTest"));
        args.insert("function_name".into(), json!("Echo"));
        args.insert(
            "local_lib_path".into(),
            json!(root.to_string_lossy().to_string()),
        );
        let res = run(&state, &cfg, "get_local_library_function", &args)
            .await
            .unwrap();
        let v: Value = serde_json::from_str(&res).unwrap();
        assert_eq!(v["success"], false);
        assert_eq!(v["available"][0], "ToolTest.Echo");
        assert!(v["msg"].as_str().unwrap().contains("ToolTest"));

        args.insert("function_name".into(), json!("ToolTest.Echo"));
        args.insert(
            "local_lib_path".into(),
            json!(root.to_string_lossy().to_string()),
        );
        let res = run(&state, &cfg, "get_local_library_function", &args)
            .await
            .unwrap();
        let v: Value = serde_json::from_str(&res).unwrap();
        assert_eq!(v["success"], true, "res={res}");
        assert!(v["tmdl"]
            .as_str()
            .unwrap()
            .contains("function 'ToolTest.Echo'"));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn field_parameter_fields_are_wrapped_as_one_parameter() {
        let state = crate::state::AppState::new().unwrap();
        let cfg = crate::core::config::load_config();
        let mut args = Map::new();
        args.insert("table_name".into(), json!("Metric Selector"));
        let fields = json!([
            {"label": "Revenue", "table": "Sales", "name": "Revenue", "type": "measure"},
            {"label": "Profit", "table": "Sales", "name": "Profit", "type": "measure"}
        ]);
        args.insert("fields".into(), json!(fields.to_string()));
        let res = run(&state, &cfg, "create_field_parameter", &args)
            .await
            .unwrap();
        let v: Value = serde_json::from_str(&res).unwrap();
        assert_eq!(v["success"], true);
        let tmdl = std::fs::read_to_string(v["path"].as_str().unwrap()).unwrap();
        assert_eq!(tmdl.matches("table 'Metric Selector' =").count(), 1);
        assert!(tmdl.contains("NAMEOF('Sales'[Revenue])"));
        assert!(tmdl.contains("NAMEOF('Sales'[Profit])"));
        let _ = std::fs::remove_file(v["path"].as_str().unwrap());
    }

    #[test]
    fn selected_keeps_hidden_tools_when_allowed_tools_non_empty() {
        let mut cfg = Map::new();
        cfg.insert("allowed_tools".into(), json!(["web_search"]));
        let names: Vec<String> = selected(&cfg)
            .iter()
            .map(|t| t["function"]["name"].as_str().unwrap_or("").to_string())
            .collect();
        for hidden in [
            "format_dax",
            "dax_search_functions",
            "list_field_parameters",
            "get_field_parameter",
            "get_field_parameter_candidates",
        ] {
            assert!(
                names.iter().any(|n| n == hidden),
                "隐藏工具 {hidden} 不应因 allowed_tools 非空被排除，实际: {names:?}"
            );
        }
        assert!(names.iter().any(|n| n == "web_search"));
        // 非隐藏、未勾选、非隐式的工具仍不应暴露。
        assert!(!names.iter().any(|n| n == "delete_measure"));
        // 可选 HTML 图表组未勾选时也不应暴露。
        assert!(!names.iter().any(|n| n.starts_with("add_html_")));
    }
}
