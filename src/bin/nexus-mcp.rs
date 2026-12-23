//! nexus-mcp — Nexus 的 stdio MCP 服务器（独立二进制，不依赖 Tauri 窗口）。
//!
//! 协议：JSON-RPC 2.0 over stdio（MCP 2024-11-05 基线：
//! initialize / tools/list / tools/call / ping）。
//! 工具集与 powerbi-agent MCP 对齐（连接、查询、模型、度量值管理、本地函数库），
//! 能力直接复用 `core::xmla` / `core::tom_write` / `core::model_ops` / `core::local_lib`。
//!
//! 用法：`nexus-mcp.exe`（stdio）或 `nexus-mcp.exe --health`。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::{json, Value};
use std::io::{BufRead, Write};

/// PBI 连接状态：端口/目录缓存在 %APPDATA%\Nexus\mcp-session.json。
fn session_file() -> std::path::PathBuf {
    nexus_rust::core::paths::cache_dir().join("mcp-session.json")
}

fn load_session() -> (u16, String) {
    match std::fs::read_to_string(session_file()) {
        Ok(s) => {
            let v: Value = serde_json::from_str(&s).unwrap_or(json!({}));
            (
                v.get("port").and_then(Value::as_u64).unwrap_or(0) as u16,
                v.get("catalog")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
            )
        }
        Err(_) => (0, String::new()),
    }
}

fn save_session(port: u16, catalog: &str) {
    let _ = std::fs::create_dir_all(session_file().parent().unwrap());
    let _ = std::fs::write(
        session_file(),
        serde_json::to_string_pretty(&json!({"port": port, "catalog": catalog}))
            .unwrap_or_default(),
    );
}

/// 扫描正在运行的 PBI Desktop 实例，转 JSON 数组（与 commands::scan_ports 一致）。
fn scan_instances_json() -> Value {
    let list: Vec<Value> = nexus_rust::core::pbi_ports::scan_ports()
        .into_iter()
        .map(|p| json!({"port": p.port, "name": p.name, "pid": p.pid}))
        .collect();
    json!(list)
}

/// 自动发现端口：连接未配置时扫描正在运行的 PBI 实例并连第一个。
async fn ensure_conn() -> Result<(u16, String), String> {
    let (mut port, mut catalog) = load_session();
    if port > 0 && !catalog.is_empty() {
        return Ok((port, catalog));
    }
    let instances = scan_instances_json();
    let first = instances
        .as_array()
        .and_then(|a| a.first())
        .ok_or_else(|| "未发现正在运行的 Power BI Desktop 实例".to_string())?;
    port = first.get("port").and_then(Value::as_u64).unwrap_or(0) as u16;
    if port == 0 {
        return Err("扫描到的实例端口无效".to_string());
    }
    // 连接拿 catalog（HTTP XMLA 失败自动降级 PowerShell + ADOMD.NET，
    // 本机 PBI Desktop 通常不开 HTTP XMLA 端点，必须走 ADOMD）
    let db = nexus_rust::core::xmla::resolve_catalog(port).await;
    if !db.is_empty() {
        catalog = db;
    }
    save_session(port, &catalog);
    // catalog 为空时仍允许查询（空 catalog 走默认库）
    Ok((port, catalog))
}

/* ------------------------------------------------------------------ */
/* 工具定义                                                             */
/* ------------------------------------------------------------------ */

fn tool(name: &str, desc: &str, props: Value, required: &[&str]) -> Value {
    let mut req = Vec::new();
    for r in required {
        req.push(json!(r));
    }
    json!({
        "name": name,
        "description": desc,
        "inputSchema": {
            "type": "object",
            "properties": props,
            "required": req,
        }
    })
}

fn tools() -> Vec<Value> {
    vec![
        tool(
            "list_running_pbi_instances",
            "列出正在运行的 Power BI Desktop 实例（端口/窗口名/PID）",
            json!({}),
            &[],
        ),
        tool(
            "connect_to_pbi",
            "连接指定端口的 Power BI 实例；不传端口则自动扫描并连接第一个",
            json!({
                "port": {"type": "integer", "description": "XMLA/MSOLAP 端口，留空自动发现"}
            }),
            &[],
        ),
        tool(
            "execute_dax_query",
            "执行 DAX 查询（EVALUATE）并返回行数据",
            json!({
                "query": {"type": "string", "description": "DAX 查询，如 EVALUATE ROWS(...)"},
                "top_n": {"type": "integer", "description": "最多返回行数，默认 100"}
            }),
            &["query"],
        ),
        tool(
            "get_model_overview",
            "读取模型结构：表/列/度量值概览",
            json!({}),
            &[],
        ),
        tool(
            "preview_table_data",
            "预览表数据（前 N 行）",
            json!({
                "table": {"type": "string"},
                "top_n": {"type": "integer", "description": "默认 20"}
            }),
            &["table"],
        ),
        tool(
            "get_measure_lineage",
            "度量值血缘（Mermaid + 依赖明细）",
            json!({
                "table": {"type": "string", "description": "度量值所在表（可空）"},
                "measure": {"type": "string", "description": "度量值名"}
            }),
            &["measure"],
        ),
        tool(
            "get_all_measures_lineage",
            "全量度量值依赖 Mermaid 图",
            json!({
                "include_columns": {"type": "boolean", "description": "是否包含列引用，默认 false"}
            }),
            &[],
        ),
        tool(
            "preview_html_measure",
            "生成并试算 HTML 度量值（不写入模型），返回 DAX 与渲染结果",
            json!({
                "tool": {"type": "string", "description": "要预览的 add_html_* 工具名"},
                "args": {"type": "object", "description": "该工具的参数对象"}
            }),
            &["tool", "args"],
        ),
        tool(
            "add_measure",
            "新增度量值到实时模型",
            json!({
                "table": {"type": "string"},
                "name": {"type": "string"},
                "expression": {"type": "string", "description": "DAX 表达式"},
                "description": {"type": "string"},
                "display_folder": {"type": "string"},
                "format_string": {"type": "string"}
            }),
            &["table", "name", "expression"],
        ),
        tool(
            "update_measure",
            "更新度量值表达式/描述/文件夹/格式（可选重命名）",
            json!({
                "table": {"type": "string"},
                "name": {"type": "string"},
                "new_name": {"type": "string", "description": "新名称（可选，留空保持不变）"},
                "expression": {"type": "string"},
                "description": {"type": "string"},
                "display_folder": {"type": "string"},
                "format_string": {"type": "string"}
            }),
            &["table", "name", "expression"],
        ),
        tool(
            "delete_measure",
            "删除度量值",
            json!({
                "table": {"type": "string"},
                "name": {"type": "string"}
            }),
            &["table", "name"],
        ),
        tool(
            "batch_delete_measures",
            "批量删除度量值",
            json!({
                "targets": {"type": "array", "items": {"type": "object"}, "description": "[{table,name}] 数组"}
            }),
            &["targets"],
        ),
        tool(
            "get_local_function_code",
            "读取本地 DAX 函数库中某函数源码",
            json!({
                "slug": {"type": "string", "description": "函数 slug 或包名/函数名"}
            }),
            &["slug"],
        ),
        tool(
            "list_local_dax_library",
            "列出本地 DAX 函数库已安装的包与函数",
            json!({}),
            &[],
        ),
        tool(
            "install_library_package",
            "把函数库包安装进当前模型（写入操作）",
            json!({
                "package_name": {"type": "string"},
                "mode": {"type": "string", "description": "auto|online|local，默认 auto"},
                "version": {"type": "string", "description": "默认最新"}
            }),
            &["package_name"],
        ),
        tool(
            "get_library_package_functions",
            "安装前预览：列出函数包中的全部函数（名称、签名、说明）",
            json!({
                "package_name": {"type": "string"},
                "mode": {"type": "string", "description": "auto|online|local，默认 auto"}
            }),
            &["package_name"],
        ),
        tool(
            "get_local_library_function",
            "读取本地库函数的完整 TMDL 定义",
            json!({
                "package_name": {"type": "string"},
                "function_name": {"type": "string"}
            }),
            &["package_name", "function_name"],
        ),
        tool(
            "create_local_library_function",
            "在本地库新建函数（包不存在时自动创建）",
            json!({
                "package_name": {"type": "string"},
                "function_tmdl": {"type": "string", "description": "完整 TMDL 函数块"},
                "description": {"type": "string"},
                "tags": {"type": "string", "description": "逗号分隔，默认 Local"}
            }),
            &["package_name", "function_tmdl"],
        ),
        tool(
            "update_local_library_function",
            "整体替换本地库函数（可顺带改名）",
            json!({
                "package_name": {"type": "string"},
                "function_name": {"type": "string"},
                "function_tmdl": {"type": "string"}
            }),
            &["package_name", "function_name", "function_tmdl"],
        ),
        tool(
            "patch_local_library_function",
            "按原文片段局部替换本地库函数",
            json!({
                "package_name": {"type": "string"},
                "function_name": {"type": "string"},
                "old_text": {"type": "string", "description": "需与原文逐字一致"},
                "new_text": {"type": "string"},
                "replace_all": {"type": "boolean"}
            }),
            &["package_name", "function_name", "old_text", "new_text"],
        ),
        tool(
            "delete_local_library_function",
            "从本地函数库包中删除一个函数",
            json!({
                "package_name": {"type": "string"},
                "function_name": {"type": "string"}
            }),
            &["package_name", "function_name"],
        ),
        tool(
            "delete_local_library_package",
            "删除整个本地函数库包（不可恢复）",
            json!({
                "package_name": {"type": "string"}
            }),
            &["package_name"],
        ),
    ]
}

/* ------------------------------------------------------------------ */
/* 安全策略：MCP 写操作 token 门（SEC-007）                             */
/* ------------------------------------------------------------------ */

/// MCP 可调用的写工具。读工具保持免 token，任意本地进程仍可查询模型。
const MCP_WRITE_TOOLS: &[&str] = &[
    "add_measure",
    "update_measure",
    "delete_measure",
    "batch_delete_measures",
    "install_library_package",
    "create_local_library_function",
    "update_local_library_function",
    "patch_local_library_function",
    "delete_local_library_function",
    "delete_local_library_package",
];

fn is_write_tool(name: &str) -> bool {
    MCP_WRITE_TOOLS.contains(&name)
}

/// constant-time 比较，避免按前缀逐字节泄露 token。长度不等也做一次假比较。
fn token_matches(provided: Option<&str>, expected: &str) -> bool {
    let p = provided.unwrap_or("").as_bytes();
    let e = expected.as_bytes();
    let mut diff = p.len() ^ e.len();
    for i in 0..p.len().max(e.len()) {
        let a = *p.get(i).unwrap_or(&0);
        let b = *e.get(i).unwrap_or(&0);
        diff |= (a ^ b) as usize;
    }
    diff == 0
}

/// 从 params 或 arguments 里取 token；后者兼容把 token 当工具参数的旧客户端。
fn request_token(params: &Value) -> Option<&str> {
    params.get("token").and_then(Value::as_str).or_else(|| {
        params
            .get("arguments")
            .and_then(|a| a.get("token"))
            .and_then(Value::as_str)
    })
}

/// 写操作必须显式配置 NEXUS_MCP_TOKEN 且请求 token 匹配。
/// 未配置 token 时写一律拒绝（fail closed），避免"没配置=全放行"。
fn authorize_write(name: &str, params: &Value) -> Result<(), String> {
    if !is_write_tool(name) {
        return Ok(());
    }
    let expected = std::env::var("NEXUS_MCP_TOKEN").unwrap_or_default();
    if expected.is_empty() {
        return Err(format!(
            "MCP 写工具 {name} 需要 NEXUS_MCP_TOKEN；未配置时所有写操作被拒绝"
        ));
    }
    if !token_matches(request_token(params), &expected) {
        return Err(format!("MCP 写工具 {name} 的 token 无效或缺失"));
    }
    Ok(())
}

/// 只暴露白名单工具给 MCP；token 不进入 inputSchema，避免被日志记录。
fn tools_for_list() -> Vec<Value> {
    tools()
}

/* ------------------------------------------------------------------ */
/* 工具执行                                                             */
/* ------------------------------------------------------------------ */

async fn call_tool(name: &str, args: &Value) -> Result<Value, String> {
    let a = |k: &str| args.get(k).cloned().unwrap_or(Value::Null);
    let s = |k: &str| a(k).as_str().unwrap_or("").to_string();
    let n = |k: &str, d: usize| a(k).as_u64().unwrap_or(d as u64) as usize;
    match name {
        "list_running_pbi_instances" => Ok(scan_instances_json()),
        "connect_to_pbi" => {
            let mut port = a("port").as_u64().unwrap_or(0) as u16;
            if port == 0 {
                let (p, _) = ensure_conn().await?;
                port = p;
            }
            // HTTP XMLA 优先，失败降级 ADOMD.NET（与 GUI 连接逻辑一致）；
            // 两种通道都拿不到库名时返回明确错误，避免 success 但 catalog 为空
            // 导致后续工具全部报"未识别到数据库目录"。
            let catalog = nexus_rust::core::xmla::resolve_catalog(port).await;
            if catalog.is_empty() {
                return Err(format!(
                    "已连接端口 {port}，但无法识别数据库目录（catalog）。HTTP XMLA 与 ADOMD.NET 均未返回库名，可能是空实例或 thin report。"
                ));
            }
            save_session(port, &catalog);
            Ok(json!({"success": true, "port": port, "catalog": catalog, "transport": "auto"}))
        }
        "execute_dax_query" => {
            let (port, catalog) = ensure_conn().await?;
            nexus_rust::core::xmla::execute(port, &s("query"), &catalog, n("top_n", 100)).await
        }
        "get_model_overview" => {
            let (port, catalog) = ensure_conn().await?;
            live_tree(port, &catalog).await
        }
        "preview_table_data" => {
            let (port, catalog) = ensure_conn().await?;
            let table = s("table");
            let q = format!(
                "EVALUATE TOPN({}, '{}')",
                n("top_n", 20),
                table.replace('\'', "''")
            );
            nexus_rust::core::xmla::execute(port, &q, &catalog, n("top_n", 20)).await
        }
        "get_measure_lineage" | "get_all_measures_lineage" => {
            let (port, catalog) = ensure_conn().await?;
            let model = live_tree(port, &catalog).await?;
            if name == "get_all_measures_lineage" {
                let include_cols = a("include_columns").as_bool().unwrap_or(false);
                return Ok(nexus_rust::compat::lineage_from_tree(&model, include_cols));
            }
            // 单度量值：复用 compat 的图构建，取目标下钻
            let include_cols = true;
            let g = nexus_rust::compat::depgraph_for_lineage(&model, include_cols);
            let measure = s("measure");
            let target_key = format!("[{}]", measure);
            let canon = g
                .lookup
                .get(&target_key.to_lowercase())
                .cloned()
                .ok_or_else(|| "未找到指定度量值".to_string())?;
            let mut nodes = std::collections::HashSet::new();
            let mut edges = std::collections::HashSet::new();
            g.collect_down(&canon, &mut nodes, &mut edges);
            g.collect_up(&canon, &mut nodes, &mut edges);
            Ok(nexus_rust::compat::render_lineage_for(
                &g,
                &nodes,
                &edges,
                Some(&canon),
            ))
        }
        "add_measure" => {
            let (port, catalog) = ensure_conn().await?;
            let (desc, folder, fmt) = (s("description"), s("display_folder"), s("format_string"));
            nexus_rust::core::tom_write::add_measure(
                port,
                &catalog,
                &s("table"),
                &s("name"),
                &s("expression"),
                if desc.is_empty() {
                    None
                } else {
                    Some(desc.as_str())
                },
                if folder.is_empty() {
                    None
                } else {
                    Some(folder.as_str())
                },
                if fmt.is_empty() {
                    None
                } else {
                    Some(fmt.as_str())
                },
                // MCP 侧默认强制重名报错（force_update=false），与 Tauri 命令一致。
                false,
            )
            .await
        }
        "update_measure" => {
            let (port, catalog) = ensure_conn().await?;
            let (desc, folder, fmt) = (s("description"), s("display_folder"), s("format_string"));
            let new_name = s("new_name");
            let kind_arg = s("kind");
            nexus_rust::core::tom_write::update_measure(
                port,
                &catalog,
                &s("table"),
                &s("name"),
                if new_name.trim().is_empty() {
                    None
                } else {
                    Some(new_name.as_str())
                },
                &s("expression"),
                if desc.is_empty() {
                    None
                } else {
                    Some(desc.as_str())
                },
                if folder.is_empty() {
                    None
                } else {
                    Some(folder.as_str())
                },
                if fmt.is_empty() {
                    None
                } else {
                    Some(fmt.as_str())
                },
                // kind：可选（measure/column/folder），与 Tauri 命令一致。
                if kind_arg.is_empty() {
                    None
                } else {
                    Some(kind_arg.as_str())
                },
            )
            .await
        }
        "delete_measure" => {
            let (port, catalog) = ensure_conn().await?;
            nexus_rust::core::tom_write::delete_measure(port, &catalog, &s("table"), &s("name"))
                .await
        }
        "batch_delete_measures" => {
            let (port, catalog) = ensure_conn().await?;
            let targets = a("targets").as_array().cloned().unwrap_or_default();
            nexus_rust::core::model_ops::batch_delete_apply(port, &catalog, &targets).await
        }
        "list_local_dax_library" => {
            let cfg = nexus_rust::core::config::load_config();
            Ok(nexus_rust::core::local_lib::list_packages(&cfg))
        }
        name @ ("install_library_package"
        | "get_library_package_functions"
        | "get_local_library_function"
        | "create_local_library_function"
        | "update_local_library_function"
        | "patch_local_library_function"
        | "delete_local_library_function"
        | "delete_local_library_package") => {
            // GUI 对话与 MCP 共用同一套工具实现，避免两边行为漂移。
            let state = nexus_rust::state::AppState::new()
                .map_err(|e| format!("初始化工具状态失败：{e}"))?;
            let cfg = nexus_rust::core::config::load_config();
            let mut arguments = serde_json::Map::new();
            if let Value::Object(map) = args {
                arguments = map.clone();
            }
            let text = nexus_rust::core::agent_tools::run(&state, &cfg, name, &arguments).await?;
            let value: Value = serde_json::from_str(&text).unwrap_or_else(|_| json!({"msg": text}));
            Ok(value)
        }
        "get_local_function_code" => {
            let cfg = nexus_rust::core::config::load_config();
            let pkg = nexus_rust::core::local_lib::read_package(&cfg, &s("slug"));
            if pkg.get("success").and_then(Value::as_bool) != Some(true) {
                return Err(pkg
                    .get("error")
                    .and_then(Value::as_str)
                    .unwrap_or("读取函数包失败")
                    .to_string());
            }
            let wanted = s("slug");
            let code = pkg.get("code").and_then(Value::as_str).unwrap_or("");
            let names = nexus_rust::core::local_lib::list_function_names(code);
            let name = if names.len() == 1 {
                names[0].clone()
            } else {
                names
                    .iter()
                    .find(|n| n.contains(&wanted))
                    .cloned()
                    .unwrap_or_else(|| names.first().cloned().unwrap_or_default())
            };
            if name.is_empty() {
                return Err("函数包内没有可读取的函数".to_string());
            }
            match nexus_rust::core::local_lib::get_function(code, &name) {
                Some(f) => Ok(json!({"success": true, "name": name, "code": f})),
                None => Err(format!("函数 {name} 解析失败")),
            }
        }
        "preview_html_measure" => {
            // 不写模型：只生成 + 试算，返回 DAX 与渲染结果（走 GUI 同一实现）。
            let state = nexus_rust::state::AppState::new()
                .map_err(|e| format!("初始化工具状态失败：{e}"))?;
            {
                let (port, catalog) = ensure_conn().await?;
                *state.pbi.lock().map_err(|e| e.to_string())? =
                    Some(json!({"port": port, "catalog": catalog}));
            }
            let cfg = nexus_rust::core::config::load_config();
            let mut arguments = serde_json::Map::new();
            if let Value::Object(map) = args {
                arguments = map.clone();
            }
            let text = nexus_rust::core::agent_tools::run(
                &state,
                &cfg,
                "preview_html_measure",
                &arguments,
            )
            .await?;
            let value: Value = serde_json::from_str(&text).unwrap_or_else(|_| json!({"msg": text}));
            Ok(value)
        }
        other => Err(format!("未知工具: {other}")),
    }
}

/// 与 compat.rs 同样走 HTTP XMLA → ADOMD 双通道模型树。
async fn live_tree(port: u16, catalog: &str) -> Result<Value, String> {
    if catalog.is_empty() {
        return Err("未识别到数据库目录（catalog），请先 connect_to_pbi".to_string());
    }
    match nexus_rust::core::tom_write::model_tree(port, catalog).await {
        Ok(t) => Ok(t),
        Err(http_err) => nexus_rust::core::xmla::model_tree_via_adomd(port, catalog)
            .await
            .map_err(|adomd_err| {
                format!("XMLA-over-HTTP 失败：{http_err}；ADOMD 降级也失败：{adomd_err}")
            }),
    }
}

fn tool_text_result(v: &Value) -> Value {
    let text = serde_json::to_string_pretty(v).unwrap_or_else(|_| v.to_string());
    json!({
        "content": [{"type": "text", "text": text}],
        "isError": v.get("success") == Some(&json!(false)),
    })
}

/* ------------------------------------------------------------------ */
/* stdio JSON-RPC 主循环                                                */
/* ------------------------------------------------------------------ */

async fn handle_request(id: Value, method: &str, params: &Value) -> Value {
    let result: Result<Value, String> = match method {
        "initialize" => Ok(json!({
            "protocolVersion": "2024-11-05",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "nexus-mcp", "version": env!("CARGO_PKG_VERSION")},
        })),
        "notifications/initialized" | "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({"tools": tools_for_list()})),
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            match authorize_write(name, params) {
                Err(e) => Ok(json!({
                    "content": [{"type": "text", "text": e}],
                    "isError": true,
                })),
                Ok(()) => match call_tool(name, &args).await {
                    Ok(v) => Ok(tool_text_result(&v)),
                    Err(e) => Ok(json!({
                        "content": [{"type": "text", "text": e}],
                        "isError": true,
                    })),
                },
            }
        }
        other => Err(format!("Method not found: {other}")),
    };
    match result {
        Ok(r) => json!({"jsonrpc": "2.0", "id": id, "result": r}),
        Err(e) => json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32601, "message": e}}),
    }
}

#[tokio::main]
async fn main() {
    // --health：不进 stdio 循环，直接输出探测结果（供安装/自检使用）。
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--health") {
        let instances = scan_instances_json();
        println!(
            "{}",
            serde_json::to_string_pretty(&json!({
                "server": "nexus-mcp",
                "version": env!("CARGO_PKG_VERSION"),
                "running_pbi_instances": instances,
            }))
            .unwrap_or_default()
        );
        return;
    }

    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();
    eprintln!("nexus-mcp {} ready (stdio)", env!("CARGO_PKG_VERSION"));
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let v: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(_) => continue,
        };
        let id = v.get("id").cloned().unwrap_or(Value::Null);
        let method = v
            .get("method")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let params = v.get("params").cloned().unwrap_or(json!({}));
        // notifications（无 id）不回包
        if v.get("id").is_none() {
            continue;
        }
        let resp = handle_request(id, &method, &params).await;
        let mut out = serde_json::to_string(&resp).unwrap_or_default();
        out.push('\n');
        let _ = stdout.write_all(out.as_bytes());
        let _ = stdout.flush();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mcp_write_tools_require_token() {
        std::env::remove_var("NEXUS_MCP_TOKEN");
        let params = json!({"name":"delete_measure","arguments":{}});
        assert!(authorize_write("delete_measure", &params).is_err());
        assert!(authorize_write("get_model_overview", &params).is_ok());
    }

    #[test]
    fn mcp_write_tools_accept_matching_token() {
        std::env::set_var("NEXUS_MCP_TOKEN", "test-token-only");
        let params = json!({"name":"delete_measure","token":"test-token-only","arguments":{}});
        assert!(authorize_write("delete_measure", &params).is_ok());
        let bad = json!({"name":"delete_measure","token":"wrong","arguments":{}});
        assert!(authorize_write("delete_measure", &bad).is_err());
        std::env::remove_var("NEXUS_MCP_TOKEN");
    }

    #[test]
    fn mcp_write_tool_list_matches_policy() {
        for t in MCP_WRITE_TOOLS {
            assert!(is_write_tool(t), "{t} must be gated");
        }
        assert!(!is_write_tool("execute_dax_query"));
    }
}
