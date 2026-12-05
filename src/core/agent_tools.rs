//! Agent 工具调度：把已移植的本地能力暴露为 OpenAI function-calling 工具。
//! 前端「工具」页的 allowed_tools 决定本次请求携带哪些工具。

use crate::core::{agnes, config as cfgmod, dax_functions, html_charts, pbip, web_search};
use crate::state::AppState;
use serde_json::{json, Map, Value};

/// 返回全部工具定义（OpenAI tools 数组）。
pub fn definitions() -> Vec<Value> {
    vec![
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
            "pbip_scan",
            "扫描 PBIP 项目目录结构",
            json!({
                "type":"object",
                "properties":{"path":{"type":"string","description":"PBIP 项目目录"}},
                "required":["path"]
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
        // HTML 图表可选工具组：默认不注册，权限面板勾选后才暴露给模型。
        tool(
            "add_html_theme",
            "向当前模型写入可复用的 HTML 图表 CSS 主题度量值",
            json!({"type":"object","properties":{"name":{"type":"string"},"css":{"type":"string"}},"required":["name","css"]}),
        ),
        tool(
            "add_html_trend_chart",
            "生成 HTML 趋势图度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"measure":{"type":"string"},"theme_measure":{"type":"string"}},"required":["title","measure"]}),
        ),
        tool(
            "add_html_share_ring",
            "生成 HTML 份额环度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"measure":{"type":"string"},"theme_measure":{"type":"string"}},"required":["title","measure"]}),
        ),
        tool(
            "add_html_waffle_board",
            "生成 HTML 点阵看板度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"measure":{"type":"string"},"theme_measure":{"type":"string"}},"required":["title","measure"]}),
        ),
        tool(
            "add_html_bar_chart",
            "生成 HTML 横向条形图度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"measure":{"type":"string"},"category":{"type":"string"}},"required":["title","measure","category"]}),
        ),
        tool(
            "add_html_stacked_bar",
            "生成 HTML 分段构成条度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"measure":{"type":"string"},"category":{"type":"string"}},"required":["title","measure","category"]}),
        ),
        tool(
            "add_html_radar_chart",
            "生成 HTML 雷达图度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"measures":{"type":"string"}},"required":["title","measures"]}),
        ),
        tool(
            "add_html_donut_chart",
            "生成 HTML 环形占比度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"measure":{"type":"string"},"category":{"type":"string"}},"required":["title","measure","category"]}),
        ),
        tool(
            "add_html_progress_bar",
            "生成 HTML 进度达成度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"measure":{"type":"string"},"target":{"type":"string"}},"required":["title","measure","target"]}),
        ),
        tool(
            "add_html_explorer",
            "生成 HTML 可探索数据表度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"table":{"type":"string"}},"required":["title","table"]}),
        ),
        tool(
            "add_html_flip_cards",
            "生成 HTML 翻转卡片度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"front":{"type":"string"},"back":{"type":"string"}},"required":["title","front","back"]}),
        ),
        tool(
            "add_html_waffle_chart",
            "生成 HTML 点阵占比度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"measure":{"type":"string"}},"required":["title","measure"]}),
        ),
        tool(
            "add_html_sparkline_cards",
            "生成 HTML 迷你趋势卡度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"measure":{"type":"string"}},"required":["title","measure"]}),
        ),
        tool(
            "add_html_kpi_row",
            "生成 HTML KPI 横排度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"measures":{"type":"string"}},"required":["title","measures"]}),
        ),
        tool(
            "add_html_kpi_tower",
            "生成 HTML KPI 塔度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"measures":{"type":"string"}},"required":["title","measures"]}),
        ),
        tool(
            "add_html_rank_card",
            "生成 HTML 排名卡度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"measure":{"type":"string"}},"required":["title","measure"]}),
        ),
        tool(
            "add_html_insight_box",
            "生成 HTML 洞察框度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"text":{"type":"string"}},"required":["title","text"]}),
        ),
        tool(
            "add_html_volume_efficiency",
            "生成 HTML 量效分析度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"volume":{"type":"string"},"efficiency":{"type":"string"}},"required":["title","volume","efficiency"]}),
        ),
        tool(
            "add_html_cover",
            "生成 HTML 封面页度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"subtitle":{"type":"string"}},"required":["title"]}),
        ),
        tool(
            "add_html_guide",
            "生成 HTML 读图说明度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"text":{"type":"string"}},"required":["title","text"]}),
        ),
        tool(
            "add_html_page",
            "按页面配方一次生成整页 HTML 度量值",
            json!({"type":"object","properties":{"title":{"type":"string"},"recipe":{"type":"string"}},"required":["title","recipe"]}),
        ),
    ]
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
    if !allowed.is_empty() {
        // 用户在设置中显式选择了工具时，只暴露所选工具；模型读取工具始终可用。
        return definitions()
            .into_iter()
            .filter(|t| {
                let name = t
                    .get("function")
                    .and_then(|f| f.get("name"))
                    .and_then(|n| n.as_str())
                    .unwrap_or("");
                implicit.contains(&name) || allowed.iter().any(|a| a == name)
            })
            .collect();
    }
    definitions()
        .into_iter()
        .filter(|t| {
            let name = t
                .get("function")
                .and_then(|f| f.get("name"))
                .and_then(|n| n.as_str())
                .unwrap_or("");
            // 可选 HTML 图表组未勾选时完全不注册；其余工具在 empty allowed 时全部可用。
            if name.starts_with("add_html_") || name == "list_html_themes" {
                return false;
            }
            implicit.contains(&name) || allowed.iter().any(|a| a == name)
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
        .ok_or_else(|| "尚未连接 Power BI 模型，请先在左侧连接实例。".to_string())?;
    let port = pbi.get("port").and_then(Value::as_u64).unwrap_or(0) as u16;
    let catalog = pbi.get("catalog").and_then(Value::as_str).unwrap_or("");
    if port == 0 {
        return Err("当前连接缺少端口，请重新连接。".to_string());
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
fn pbi_conn(state: &AppState) -> Result<(u16, String), String> {
    let pbi = state
        .pbi
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or_else(|| "尚未连接 Power BI 模型，请先在左侧连接实例。".to_string())?;
    let port = pbi.get("port").and_then(Value::as_u64).unwrap_or(0) as u16;
    let catalog = pbi
        .get("catalog")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if port == 0 {
        return Err("当前连接缺少端口，请重新连接。".to_string());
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
            let path = arg_str(args, "path");
            let target = if path.is_empty() {
                cfgmod::get_str(cfg, "pbip_path")
            } else {
                path
            };
            Ok(compact(&pbip::scan_pbip_project(&target)))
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
            let script = format!(
                r#"
Add-Type -AssemblyName Microsoft.AnalysisServices.Tabular
$server = New-Object Microsoft.AnalysisServices.Tabular.Server
try {{
  $server.Connect("Provider=MSOLAP;Data Source=localhost:{port};Timeout=60000")
  $db = if ([string]::IsNullOrEmpty("{catalog}")) {{ $server.Databases[0] }} else {{ $server.Databases["{catalog}"] }}
  $t = $db.Model.Tables["{table}"]
  if ($t -eq $null) {{ throw "表不存在: {table}" }}
  $db.Model.Tables.Remove($t) | Out-Null
  $db.Model.SaveChanges()
  Write-Output "OK"
}} catch {{ Write-Error $_.Exception.Message; exit 1 }} finally {{ if ($server.Connected) {{ $server.Disconnect() }} }}
"#
            );
            let r = crate::core::xmla::run_powershell(&script).await?;
            Ok(compact(&json!({"success": true, "result": r})))
        }
        "create_relationship" | "delete_relationship" => {
            let from_t = arg_str(args, "from_table");
            let from_c = arg_str(args, "from_col");
            let to_t = arg_str(args, "to_table");
            let to_c = arg_str(args, "to_col");
            let (port, catalog) = pbi_conn(state)?;
            let op = if name == "create_relationship" {
                format!(
                    r#"
  $col1 = $db.Model.Tables["{from_t}"].Columns["{from_c}"]
  $col2 = $db.Model.Tables["{to_t}"].Columns["{to_c}"]
  if ($col1 -eq $null -or $col2 -eq $null) {{ throw "列未找到" }}
  $rel = New-Object Microsoft.AnalysisServices.Tabular.SingleColumnRelationship
  $rel.FromColumn = $col1; $rel.ToColumn = $col2
  $rel.FromCardinality = [Microsoft.AnalysisServices.Tabular.RelationshipEndCardinality]::Many
  $rel.ToCardinality = [Microsoft.AnalysisServices.Tabular.RelationshipEndCardinality]::One
  $rel.IsActive = $true
  $db.Model.Relationships.Add($rel) | Out-Null
"#
                )
            } else {
                format!(
                    r#"
  $target = $db.Model.Relationships | Where-Object {{ $_.FromTable.Name -eq "{from_t}" -and $_.FromColumn.Name -eq "{from_c}" -and $_.ToTable.Name -eq "{to_t}" -and $_.ToColumn.Name -eq "{to_c}" }} | Select-Object -First 1
  if ($target -eq $null) {{ throw "未找到指定关系" }}
  $db.Model.Relationships.Remove($target) | Out-Null
"#
                )
            };
            let script = format!(
                r#"
Add-Type -AssemblyName Microsoft.AnalysisServices.Tabular
$server = New-Object Microsoft.AnalysisServices.Tabular.Server
try {{
  $server.Connect("Provider=MSOLAP;Data Source=localhost:{port};Timeout=60000")
  $db = if ([string]::IsNullOrEmpty("{catalog}")) {{ $server.Databases[0] }} else {{ $server.Databases["{catalog}"] }}
{op}
  $db.Model.SaveChanges()
  Write-Output "OK"
}} catch {{ Write-Error $_.Exception.Message; exit 1 }} finally {{ if ($server.Connected) {{ $server.Disconnect() }} }}
"#
            );
            let r = crate::core::xmla::run_powershell(&script).await?;
            Ok(compact(&json!({"success": true, "result": r})))
        }
        "manage_rls_role" => {
            let (port, catalog) = pbi_conn(state)?;
            let role = arg_str(args, "role_name");
            let table = arg_str(args, "table_name");
            let filter = arg_str(args, "dax_filter");
            let script = format!(
                r#"
Add-Type -AssemblyName Microsoft.AnalysisServices.Tabular
$server = New-Object Microsoft.AnalysisServices.Tabular.Server
try {{
  $server.Connect("Provider=MSOLAP;Data Source=localhost:{port};Timeout=60000")
  $db = if ([string]::IsNullOrEmpty("{catalog}")) {{ $server.Databases[0] }} else {{ $server.Databases["{catalog}"] }}
  $role = $db.Model.Roles | Where-Object {{ $_.Name -eq "{role}" }} | Select-Object -First 1
  if ($role -eq $null) {{
    $role = New-Object Microsoft.AnalysisServices.Tabular.ModelRole
    $role.Name = "{role}"
    $role.ModelPermission = [Microsoft.AnalysisServices.Tabular.ModelPermission]::Read
    $db.Model.Roles.Add($role) | Out-Null
  }}
  $target = $db.Model.Tables["{table}"]
  if ($target -eq $null) {{ throw "表不存在: {table}" }}
  $perm = $role.TablePermissions | Where-Object {{ $_.Table.Name -eq "{table}" }} | Select-Object -First 1
  if ($perm -eq $null) {{
    $perm = New-Object Microsoft.AnalysisServices.Tabular.TablePermission
    $perm.Table = $target
    $role.TablePermissions.Add($perm) | Out-Null
  }}
  $perm.FilterExpression = "{filter}"
  $db.Model.SaveChanges()
  Write-Output "OK"
}} catch {{ Write-Error $_.Exception.Message; exit 1 }} finally {{ if ($server.Connected) {{ $server.Disconnect() }} }}
"#
            );
            let r = crate::core::xmla::run_powershell(&script).await?;
            Ok(compact(&json!({"success": true, "result": r})))
        }
        "add_calculated_table" => {
            let (port, catalog) = pbi_conn(state)?;
            let table = arg_str(args, "table_name");
            let expr = arg_str(args, "expression");
            if table.is_empty() {
                return Err("计算表名称不能为空".into());
            }
            if expr.is_empty() {
                return Err("计算表表达式不能为空".into());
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
                return Err("无法连接本地 Power BI 模型以创建计算表".into());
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
                Err(e) => json!({"success": false, "msg": format!("安装失败：{e}")}),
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
            let path = crate::core::paths::cache_dir()
                .join("field_parameters")
                .join(format!("{}.tmdl", t));
            let tmdl = std::fs::read_to_string(&path)
                .map_err(|e| format!("读取字段参数表 {t} 失败: {e}"))?;
            Ok(compact(&json!({"success": true, "table": t, "tmdl": tmdl})))
        }
        "get_field_parameter_candidates" => model_lookup(state, "get_model_schema", args).await,
        "create_field_parameter" | "update_field_parameter" => {
            let table = arg_str(args, "table_name");
            let raw_fields = arg_str(args, "fields");
            let fields: Vec<Value> = serde_json::from_str(&raw_fields)
                .map_err(|e| format!("fields 不是合法 JSON 数组: {e}"))?;
            let param = json!({
                "name": table,
                "values": fields,
            });
            let tmdl =
                crate::core::field_params::build_parameter_tmdl(std::slice::from_ref(&param))?;
            let path = crate::core::paths::cache_dir()
                .join("field_parameters")
                .join(format!("{}.tmdl", table));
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
            let path = crate::core::paths::cache_dir()
                .join("field_parameters")
                .join(format!("{}.tmdl", table));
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
        other if other.starts_with("add_html_") => {
            let (port, catalog) = pbi_conn(state)?;
            // 兼容三种模型传参：工具 schema 的 {name,css}、HTML 图表常用的
            // {table_name,expression}、以及 {title,...}。此前只认 title，导致
            // 「HTML 度量值标题不能为空」的假失败。
            let name = arg_str(args, "name");
            let css = arg_str(args, "css");
            let table_name = arg_str(args, "table_name");
            let expression = arg_str(args, "expression");
            let title = {
                let t = arg_str(args, "title");
                if !t.is_empty() {
                    t
                } else if !name.is_empty() && !css.is_empty() {
                    name.clone()
                } else if !expression.is_empty() && !table_name.is_empty() {
                    table_name.clone()
                } else {
                    String::new()
                }
            };
            if title.is_empty() {
                return Err("HTML 度量值标题不能为空（请提供 title 或 name/css）".into());
            }
            let measure = arg_str(args, "measure");
            let table = arg_str(args, "table");
            let table = if table.is_empty() {
                table_name.clone()
            } else {
                table
            };
            let theme = arg_str(args, "theme_measure");
            let expr = if !expression.is_empty() {
                expression
            } else if !css.is_empty() {
                format!("\"{}\"", css.replace('"', "\"\""))
            } else if measure.is_empty() {
                if theme.is_empty() {
                    format!(r#"<div><strong>{}</strong></div>"#, title)
                } else {
                    format!(r#"[{theme}] & "<div><strong>{title}</strong></div>""#)
                }
            } else if theme.is_empty() {
                format!(r#"<div><strong>{}</strong>: [{}]</div>"#, title, measure)
            } else {
                format!(r#"[{theme}] & "<div><strong>{title}</strong>: [{measure}]</div>""#)
            };
            let r = crate::core::tom_write::add_measure(
                port,
                &catalog,
                if table.is_empty() {
                    "__NexusTheme"
                } else {
                    &table
                },
                &format!("HTML · {}", title),
                &expr,
                None,
                Some("HTML 图表"),
                None,
            )
            .await?;
            Ok(compact(&r))
        }
        "save_report" => {
            let html = arg_str(args, "html");
            if html.trim().is_empty() {
                return Err("报告 HTML 内容不能为空".into());
            }
            let title = arg_str(args, "title");
            let folder = arg_str(args, "folder");
            let dir = if folder.trim().is_empty() {
                crate::core::paths::cache_dir().join("reports")
            } else {
                std::path::PathBuf::from(folder)
            };
            std::fs::create_dir_all(&dir).map_err(|e| format!("创建报告目录失败: {e}"))?;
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
            std::fs::write(&path, html.as_bytes()).map_err(|e| format!("保存报告失败: {e}"))?;
            let full = path.to_string_lossy().to_string();
            Ok(compact(&json!({
                "success": true,
                "path": full,
                "title": title,
                "message": format!("报告已保存：{}", full),
                "open_url": format!("file:///{}", full.replace(char::from(92), "/"))
            })))
        }
        other => Err(format!("未知工具: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selected_respects_allowed_tools() {
        let mut cfg = Map::new();
        let implicit = selected(&cfg);
        assert_eq!(implicit.len(), 5, "模型读取与报告保存工具默认始终提供");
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
            56,
            "应迁移 Python ALL_TOOLS + 可选 HTML 工具 + 原内置工具"
        );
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
}
