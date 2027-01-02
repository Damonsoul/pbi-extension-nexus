//! Tauri 命令层：按领域整合后的统一接口（ADR-008）。
//! 所有命令返回 Result<Value, String>，前端统一解包。

use std::sync::Arc;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};

use crate::core::i18n_err::{nx_err, nx_errp};
use crate::core::{
    agent_tools, agnes, backup, chat_core, cloud as cloudmod, config as cfgmod, dax_functions,
    daxlib_meta, error_hints, field_params, history, html_charts, html_charts_full, local_lib,
    logging, model_ops, pbi_ports, pbip, pricing, prompts, providers, remote, safe_powershell,
    skills, sync as syncmod, time_intelligence, title_gen, token_usage, tom_write, tool_display,
    tool_registry, web_search, xmla,
};
use crate::state::AppState;
use tauri_plugin_opener::OpenerExt;

/// 截断发给模型的工具输出：保留前 `limit` 个字符并追加说明。
/// 只作用于回传给模型的 `content`，界面卡片仍展示完整结果。
fn truncate_tool_output(content: &str, limit: usize) -> String {
    let total = content.chars().count();
    if total <= limit {
        return content.to_string();
    }
    let mut out: String = content.chars().take(limit).collect();
    out.push_str(&format!(
        "\n\n[工具输出已截断：原始 {total} 字符，仅保留前 {limit} 字符。请缩小范围、分页读取或改用更精确的工具。]"
    ));
    out
}

fn marked_error(raw: &str) -> String {
    let info = error_hints::classify_error(Some(raw));
    let code = info
        .get("code")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown");
    let msg = info
        .get("msg")
        .and_then(|v| v.as_str())
        .unwrap_or("AI 请求失败，请稍后重试。");
    error_hints::mark_error_message(code, msg)
}

/// 单次回复内模型可连续执行工具的最大轮数（每轮可批量调用多个工具）。
/// 达到上限后不再静默退出，而是输出收尾说明并把已执行工具摘要并入轮次内容，
/// 用户发送「继续」即可接续（2026-12-11 修复：此前 6 轮耗尽时循环自然退出、
/// 照常落盘并发 chat-done，表现为「执行完工具就断了」且无任何提示）。
const MAX_TOOL_ROUNDS: usize = 20;

/// 从 SSE 事件里提取上游/网关下发的带内错误（HTTP 200 但事件体是
/// `{"error": ...}`）。兼容字符串与对象（取 message）两种形状；其余一律
/// 视为非错误，避免 `{"error": null}` / `{}` 之类的字段误报。
fn sse_inband_error(v: &Value) -> Option<String> {
    let err = v.get("error")?;
    if let Some(s) = err.as_str() {
        return if s.is_empty() {
            None
        } else {
            Some(s.to_string())
        };
    }
    let msg = err
        .get("message")
        .and_then(|m| m.as_str())
        .unwrap_or_default();
    if msg.is_empty() {
        None
    } else {
        Some(msg.to_string())
    }
}

/// 在 SSE 缓冲里定位下一个事件分隔符：兼容 "\n\n" 与 "\r\n\r\n"
/// （部分网关用 CRLF）。返回 (分隔符起点, 分隔符字节长度)。
fn find_sse_separator(buffer: &str) -> Option<(usize, usize)> {
    let lf = buffer.find("\n\n").map(|p| (p, 2usize));
    let crlf = buffer.find("\r\n\r\n").map(|p| (p, 4usize));
    match (lf, crlf) {
        (Some(a), Some(b)) => Some(if a.0 <= b.0 { a } else { b }),
        (a, b) => a.or(b),
    }
}

/// 把网络分块追加到 SSE 文本缓冲：按完整 UTF-8 序列解码，跨块的多字节
/// 字符（中文等）留在 raw 中等下一块补齐，避免逐块 from_utf8_lossy 产生乱码。
fn append_utf8_chunk(raw: &mut Vec<u8>, out: &mut String, chunk: &[u8]) {
    raw.extend_from_slice(chunk);
    loop {
        match std::str::from_utf8(raw) {
            Ok(_) => {
                out.push_str(&String::from_utf8_lossy(raw));
                raw.clear();
                break;
            }
            Err(e) => {
                let valid = e.valid_up_to();
                if valid > 0 {
                    out.push_str(&String::from_utf8_lossy(&raw[..valid]));
                    raw.drain(..valid);
                }
                if let Some(bad_len) = e.error_len() {
                    // 真正非法的字节序列：替换一个字符并跳过，避免缓冲永久卡死
                    out.push('\u{FFFD}');
                    raw.drain(..bad_len);
                } else {
                    // 尾部是不完整的多字节序列，等下一块补齐
                    break;
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 配置
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn config_get(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    Ok(Value::Object(state.snapshot_config()))
}

#[tauri::command]
pub fn config_set(state: State<'_, Arc<AppState>>, values: Value) -> Result<Value, String> {
    let obj = values
        .as_object()
        .ok_or_else(|| nx_err("CMD_CONFIG_NOT_OBJECT", "配置必须是对象"))?;
    let mut cfg = state.config.lock().map_err(|e| e.to_string())?;
    cfgmod::merge_config_values(&mut cfg, obj)?;
    cfgmod::save_config(&cfg).map_err(|e| {
        nx_errp(
            "CMD_SAVE_CONFIG",
            &[("e", e.to_string())],
            format!("保存配置失败: {e}"),
        )
    })?;
    // 配置变更后清除聊天客户端缓存，确保下次使用最新配置
    if let Ok(mut clients) = state.chat_clients.lock() {
        clients.clear();
    }
    Ok(json!({"success": true}))
}

#[tauri::command]
pub fn config_reset_profile(
    state: State<'_, Arc<AppState>>,
    profile_id: String,
) -> Result<Value, String> {
    let mut cfg = state.config.lock().map_err(|e| e.to_string())?;
    if let Some(profiles) = cfg.get_mut("model_profiles").and_then(|v| v.as_array_mut()) {
        profiles.retain(|p| p.get("id").and_then(|v| v.as_str()) != Some(profile_id.as_str()));
    }
    if cfg.get("active_profile_id").and_then(|v| v.as_str()) == Some(profile_id.as_str()) {
        cfg.insert("active_profile_id".into(), Value::Null);
    }
    cfgmod::save_config(&cfg).map_err(|e| e.to_string())?;
    Ok(json!({"success": true}))
}

// ---------------------------------------------------------------------------
// DAX 函数 / 格式化 / 时间智能
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn dax_search_functions(query: String, limit: Option<usize>) -> Result<String, String> {
    Ok(dax_functions::search_dax_functions(
        &query,
        limit.unwrap_or(8),
    ))
}

#[tauri::command]
pub fn dax_categories(lang: Option<String>) -> Result<Value, String> {
    Ok(dax_functions::get_categories_for_lang(
        lang.as_deref().unwrap_or(""),
    ))
}

/// DAX 函数速查页：结构化筛选（分组 + 关键词），返回卡片渲染所需的全部字段。
#[tauri::command]
pub fn dax_list_functions(
    group: Option<String>,
    query: Option<String>,
    limit: Option<usize>,
    lang: Option<String>,
) -> Result<Value, String> {
    Ok(dax_functions::list_functions_localized(
        group.as_deref().unwrap_or(""),
        query.as_deref().unwrap_or(""),
        limit.unwrap_or(600),
        lang.as_deref().unwrap_or(""),
    ))
}

/// 按名称精确取一个 DAX 函数（详情/插入编辑器用）。
#[tauri::command]
pub fn dax_get_function(name: String) -> Result<Value, String> {
    match dax_functions::get_function(&name) {
        Some(f) => Ok(json!({"success": true, "function": f})),
        None => Err(nx_errp(
            "CMD_FUNCTION_NOT_FOUND",
            &[("name", name.clone())],
            format!("未找到函数：{name}"),
        )),
    }
}

/// 构造 daxformatter.com 的 daxtextformat 请求体。
/// 与 Python 版 DaxFormatterService 对齐：maxLineLength=0 为长行美化，
/// 1 为短行/紧凑（UI「Compact mode」开关）。
fn dax_format_body(code: &str, short_format: bool) -> Value {
    json!({
        "dax": code,
        "maxLineLength": if short_format { 1 } else { 0 },
        "skipSpaceAfterFunctionName": false,
        "listSeparator": ",",
        "decimalSeparator": ".",
        "callerApp": "Nexus",
        "callerVersion": "1.0",
        "serverType": "Offline"
    })
}

#[tauri::command]
pub async fn dax_format(
    state: State<'_, Arc<AppState>>,
    code: String,
    short_format: Option<bool>,
) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    let base = cfgmod::get_str(&cfg, "dax_formatter_endpoint");
    // 旧实现用的 onlinelinestyle + LINE_MINIFIED 是压缩模式，
    // 会把表达式压成一长段写回模型。
    let endpoint = if base.is_empty() {
        "https://api.daxformatter.com/api/daxtextformat".to_string()
    } else {
        base
    };
    let body = dax_format_body(&code, short_format.unwrap_or(false));
    let resp = state
        .http
        .post(&endpoint)
        .json(&body)
        .send()
        .await
        .map_err(|e| {
            nx_errp(
                "CMD_FORMAT_REQUEST_FAILED",
                &[("e", e.to_string())],
                format!("格式化请求失败: {e}"),
            )
        })?;
    let value: Value = resp.json().await.map_err(|e| {
        nx_errp(
            "CMD_FORMAT_RESPONSE_INVALID",
            &[("e", e.to_string())],
            format!("格式化响应解析失败: {e}"),
        )
    })?;
    if let Some(errors) = value.get("errors").and_then(Value::as_array) {
        if !errors.is_empty() {
            let joined = errors
                .iter()
                .map(|e| {
                    e.get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("未知错误")
                        .to_string()
                })
                .collect::<Vec<_>>()
                .join("; ");
            return Err(nx_errp(
                "CMD_FORMAT_ERROR",
                &[("joined", joined.clone())],
                format!("格式化错误: {joined}"),
            ));
        }
    }
    let formatted = value
        .get("formatted")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if formatted.trim().is_empty() {
        return Err(nx_err("CMD_FORMAT_EMPTY", "格式化服务返回空结果"));
    }
    Ok(json!({"success": true, "formatted": formatted, "data": formatted}))
}

#[tauri::command]
pub fn ti_list_presets() -> Result<Vec<String>, String> {
    Ok(time_intelligence::list_presets())
}

#[tauri::command]
pub fn ti_load_preset(preset: String) -> Result<Value, String> {
    time_intelligence::load_preset(&preset)
}

#[tauri::command]
pub fn ti_build(
    preset: String,
    base_measures: Vec<String>,
    ctx: Value,
    include_single_instance: Option<bool>,
    display_folder_prefix: Option<String>,
) -> Result<String, String> {
    time_intelligence::build_time_intelligence_tmdl(
        &preset,
        &base_measures,
        &ctx,
        include_single_instance.unwrap_or(true),
        display_folder_prefix.as_deref().unwrap_or("时间智能/"),
    )
}

// ---------------------------------------------------------------------------
// 工具权限
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn tool_registry_get(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    let allowed: Vec<String> = cfg
        .get("allowed_tools")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    Ok(tool_registry::get_tool_registry(
        &allowed,
        cfgmod::pbip_experimental_enabled(&cfg),
    ))
}

#[tauri::command]
pub fn tool_registry_save(
    state: State<'_, Arc<AppState>>,
    allowed: Vec<String>,
) -> Result<Value, String> {
    let mut cfg = state.config.lock().map_err(|e| e.to_string())?;
    cfg.insert("allowed_tools".into(), json!(allowed));
    cfgmod::save_config(&cfg).map_err(|e| e.to_string())?;
    if let Ok(mut clients) = state.chat_clients.lock() {
        clients.clear();
    }
    Ok(json!({"success": true}))
}

// ---------------------------------------------------------------------------
// 会话
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn conv_list() -> Result<Vec<Value>, String> {
    Ok(history::list_conversations())
}

#[tauri::command]
pub fn conv_new(title: Option<String>) -> Result<String, String> {
    history::new_chat(title.as_deref().unwrap_or("新对话"))
}

#[tauri::command]
pub fn conv_get(id: String) -> Result<Option<Value>, String> {
    history::get_conversation(&id)
}

#[tauri::command]
pub fn conv_delete(id: String) -> Result<Value, String> {
    history::delete_conversation(&id)?;
    Ok(json!({"success": true}))
}

#[tauri::command]
pub fn conv_rename(id: String, title: String) -> Result<Value, String> {
    history::rename_conversation(&id, &title)?;
    Ok(json!({"success": true}))
}

#[tauri::command]
pub fn conv_save(id: String, turns: Value, ui: Value) -> Result<Value, String> {
    history::save_turns(&id, turns, ui)?;
    Ok(json!({"success": true}))
}

#[tauri::command]
pub fn conv_save_usage(id: String, usage: Value) -> Result<Value, String> {
    history::save_token_usage(&id, usage)?;
    Ok(json!({"success": true}))
}

/// 整体写回会话记录：编辑消息 / 版本导航会改动 root.siblings、root.sibling_active，
/// 这些字段 conv_save（仅写 turns/ui）不会保留，故需此命令。
#[tauri::command]
pub fn conv_save_record(id: String, record: Value) -> Result<Value, String> {
    history::save_record(&id, record)?;
    Ok(json!({"success": true}))
}

/// 首条消息后由 AI 自动生成会话标题（移植 Python `_auto_generate_title`）。
///
/// Python 版在 chat_stream_v2 首轮成功后用激活模型发一次辅助调用生成标题，
/// 落盘并 evaluate_js 推送 `window._nexus_autoTitle(conv_id, title)`。Rust 迁移期
/// 丢失该环节导致会话一直显示「新对话」。这里作为独立命令实现：
/// - 前端（bridge.js chat_stream_v2）在首轮成功后调用，传入用户消息与回复文本；
/// - 后端判定触发条件（首条消息 / 非斜杠命令 / 标题仍是默认值）；
/// - 用激活模型配置发起一次非流式辅助调用（用量计入会话 aux 统计）；
/// - rename 落盘 record.json，并 emit "chat-auto-title" 让前端刷新标题。
///
/// 失败一律静默返回 ok=false（标题生成是锦上添花，不应打断对话主流程）。
#[tauri::command]
pub async fn conv_auto_title(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    conv_id: String,
    user_msg: String,
    assistant_content: String,
) -> Result<Value, String> {
    // 触发条件判定 + 当前标题读取（会话不存在也静默放弃）。
    let (should, current_title) = match history::get_conversation(&conv_id)? {
        Some(rec) => {
            let user_turn_count = rec
                .get("root")
                .and_then(|r| r.get("turns"))
                .and_then(|t| t.as_array())
                .map(|a| {
                    a.iter()
                        .filter(|t| t.get("role").and_then(Value::as_str) == Some("user"))
                        .count()
                })
                .unwrap_or(0);
            let title = rec
                .get("meta")
                .and_then(|m| m.get("title"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            (
                title_gen::should_generate(&user_msg, user_turn_count, &title),
                title,
            )
        }
        None => (false, String::new()),
    };
    if !should {
        return Ok(json!({"success": true, "generated": false}));
    }

    // 激活模型配置：与前端 profileFromCfg 相同的回退顺序。
    let cfg = state.snapshot_config();
    let profiles = cfg
        .get("model_profiles")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let active_id = cfg.get("active_profile_id").and_then(Value::as_str);
    let profile = profiles
        .iter()
        .find(|p| p.get("id").and_then(Value::as_str) == active_id)
        .or_else(|| profiles.first())
        .cloned()
        .or_else(|| {
            // 顶层裸配置兜底（与 profileFromCfg 的无 profile 分支一致）
            Some(json!({
                "provider": cfg.get("provider").unwrap_or(&json!("deepseek")),
                "api_key": cfg.get("api_key").unwrap_or(&json!("")),
                "api_base": cfg.get("api_base").unwrap_or(&json!("")),
                "model_name": cfg.get("model_name").unwrap_or(&json!("deepseek-v4-flash")),
            }))
        })
        .unwrap_or_default();
    let api_base = profile
        .get("api_base")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .trim_end_matches('/')
        .to_string();
    let api_key = profile
        .get("api_key")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let model = profile
        .get("model_name")
        .and_then(Value::as_str)
        .unwrap_or("deepseek-v4-flash")
        .to_string();
    if api_base.is_empty() {
        return Ok(json!({"success": true, "generated": false, "reason": "no_api_base"}));
    }

    let pbi_name = state
        .pbi
        .lock()
        .ok()
        .and_then(|p| p.clone())
        .map(|p| title_gen::pbi_name_from_state(&p))
        .unwrap_or_default();

    // 一次非流式辅助调用（stream=false）：标题只需完整文本。
    let body = json!({
        "model": model,
        "stream": false,
        "temperature": 0.3,
        "messages": [
            {"role": "system", "content": title_gen::title_system_prompt(&pbi_name)},
            {"role": "user", "content": title_gen::title_user_prompt(&user_msg, &assistant_content)},
        ],
    });
    let url = format!("{api_base}/chat/completions");
    let resp = match state
        .http
        .post(&url)
        .header("Authorization", format!("Bearer {api_key}"))
        .json(&body)
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return Ok(
                json!({"success": true, "generated": false, "reason": format!("request: {e}")}),
            )
        }
    };
    if !resp.status().is_success() {
        return Ok(json!({"success": true, "generated": false, "reason": "http_status"}));
    }
    let payload: Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => {
            return Ok(json!({"success": true, "generated": false, "reason": format!("json: {e}")}))
        }
    };
    let raw = payload
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let title = title_gen::finalize_title(raw, &pbi_name);
    if title.is_empty() || title == current_title {
        return Ok(json!({"success": true, "generated": false}));
    }

    // 辅助调用用量计入会话 aux 统计（Python `_account_aux_usage`）。
    let usage_in = payload
        .get("usage")
        .and_then(|u| u.get("prompt_tokens"))
        .and_then(Value::as_i64);
    let usage_out = payload
        .get("usage")
        .and_then(|u| u.get("completion_tokens"))
        .and_then(Value::as_i64);
    if let (Some(i), Some(o)) = (usage_in, usage_out) {
        if let Ok(mut map) = state.token_usage.lock() {
            let usage = map
                .entry(conv_id.clone())
                .or_insert_with(|| token_usage::load(&conv_id));
            let ai = usage.get("auxInput").and_then(Value::as_i64).unwrap_or(0) + i;
            let ao = usage.get("auxOutput").and_then(Value::as_i64).unwrap_or(0) + o;
            usage["auxInput"] = json!(ai);
            usage["auxOutput"] = json!(ao);
            let _ = history::save_token_usage(&conv_id, usage.clone());
        }
    }

    // 落盘 + 推送（前端 window._nexus_autoTitle 由事件桥转发 chat-auto-title）。
    if history::rename_conversation(&conv_id, &title).is_err() {
        return Ok(json!({"success": true, "generated": false, "reason": "rename_failed"}));
    }
    let _ = app.emit(
        "chat-auto-title",
        json!({"conv_id": conv_id, "title": title}),
    );
    Ok(json!({"success": true, "generated": true, "title": title}))
}

// ---------------------------------------------------------------------------
// LLM 流式对话（OpenAI 兼容 SSE）
// ---------------------------------------------------------------------------

/// 把模型输出中的 <thinking>...</thinking> 拆成 thinking 段，
/// 与 Python chatlas 结构化内容一致，shinychat 0.7 会渲染为可折叠思考块。
/// 拆出 <thinking> 标签并逐段推送；同时把每段写进 segments 供历史重放
/// （Python api.py 把 thinking/tool_* 段一并持久化到 turns.ui.segments）。
fn emit_chat_text(
    app: &AppHandle,
    conv_id: &str,
    generation: u64,
    text: &str,
    segments: &mut Vec<Value>,
) {
    let mut rest = text;
    while let Some(start) = rest.find("<thinking>") {
        if start > 0 {
            emit_chat_segment(
                app,
                conv_id,
                generation,
                &rest[..start],
                "markdown",
                segments,
            );
        }
        let after = &rest[start + "<thinking>".len()..];
        if let Some(end) = after.find("</thinking>") {
            emit_chat_segment(
                app,
                conv_id,
                generation,
                &after[..end],
                "thinking",
                segments,
            );
            rest = &after[end + "</thinking>".len()..];
        } else {
            emit_chat_segment(app, conv_id, generation, after, "thinking", segments);
            return;
        }
    }
    if !rest.is_empty() {
        emit_chat_segment(app, conv_id, generation, rest, "markdown", segments);
    }
}

fn emit_chat_segment(
    app: &AppHandle,
    conv_id: &str,
    generation: u64,
    content: &str,
    content_type: &str,
    segments: &mut Vec<Value>,
) {
    if content.is_empty() {
        return;
    }
    segments.push(json!({"content_type": content_type, "content": content}));
    let _ = app.emit(
        "chat-delta",
        json!({
            "conv_id": conv_id, "generation": generation,
            "content": content, "content_type": content_type,
        }),
    );
}

#[tauri::command]
pub async fn chat_stream(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    messages: Vec<Value>,
    profile: Value,
    conv_id: String,
) -> Result<Value, String> {
    let generation = state.next_generation();
    let cfg = state.snapshot_config();
    // 注入统一系统提示词（ADR-008）：前端未显式传 system 时自动补在首位。
    let mut messages = messages;
    if !messages
        .iter()
        .any(|m| m.get("role").and_then(|r| r.as_str()) == Some("system"))
    {
        let mut with_sys = vec![json!({"role": "system", "content": prompts::system_prompt(&cfg)})];
        with_sys.append(&mut messages);
        messages = with_sys;
    }
    let tools = agent_tools::selected(&cfg);
    let use_tools = !tools.is_empty();
    let model = profile
        .get("model_name")
        .and_then(|v| v.as_str())
        .unwrap_or("deepseek-v4-flash")
        .to_string();
    let api_base = profile
        .get("api_base")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let api_key = profile
        .get("api_key")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let url = format!("{}/chat/completions", api_base.trim_end_matches('/'));
    if use_tools {
        return chat_stream_with_tools(
            app, state, generation, messages, profile, conv_id, url, model, tools, cfg,
        )
        .await;
    }
    let mut body = json!({
        "model": model,
        "messages": messages,
        "stream": true,
        "temperature": profile.get("temperature").and_then(|v| v.as_f64()).unwrap_or(0.7),
    });
    // 供应商私有参数透传（推理开关等）：profile.extra_body 浅合并到顶层。
    if let Some(extra) = profile.get("extra_body").and_then(Value::as_object) {
        if let Some(obj) = body.as_object_mut() {
            for (k, v) in extra {
                obj.insert(k.clone(), v.clone());
            }
        }
    }

    let resp = state
        .http
        .post(&url)
        .header("Authorization", format!("Bearer {api_key}"))
        .json(&body)
        .send()
        .await
        .map_err(|e| marked_error(&format!("连接模型失败: {e}")))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let t = resp.text().await.unwrap_or_default();
        return Err(marked_error(&format!(
            "模型返回 {status}: {}",
            t.chars().take(300).collect::<String>()
        )));
    }

    let mut stream = resp.bytes_stream();
    use futures_util::StreamExt;
    let mut buffer = String::new();
    let mut raw_buffer = Vec::<u8>::new();
    let mut full = String::new();
    let mut segments: Vec<Value> = Vec::new();
    let mut usage_in: i64 = -1;
    let mut usage_out: i64 = -1;
    let mut finish_reason: Option<String> = None;
    let mut sse_error: Option<String> = None;
    while let Some(chunk) = stream.next().await {
        // 用户点「停止」后提前结束：丢弃新到 token，保留已生成内容。
        if state
            .abort_generation
            .load(std::sync::atomic::Ordering::SeqCst)
            >= generation
        {
            break;
        }
        // 带内错误后终止整个读取：不再消费后续事件。
        if sse_error.is_some() {
            break;
        }
        let chunk =
            chunk.map_err(|e| marked_error(&format!("连接模型失败: 流式响应中断 ({e})")))?;
        append_utf8_chunk(&mut raw_buffer, &mut buffer, &chunk);
        // SSE 事件分隔符同时兼容 "\n\n" 与 "\r\n\r\n"（部分网关用 CRLF）。
        while let Some((pos, sep_len)) = find_sse_separator(&buffer) {
            let block = buffer[..pos].to_string();
            buffer = buffer[pos + sep_len..].to_string();
            for line in block.lines() {
                let line = line.strip_prefix("data:").unwrap_or(line).trim();
                if line.is_empty() || line == "[DONE]" {
                    continue;
                }
                if let Ok(v) = serde_json::from_str::<Value>(line) {
                    // HTTP 200 也可能收到带内错误（网关把上游 5xx 包进事件流）：
                    // 此前只读 choices/usage，错误被静默丢弃，表现为「聊着聊着断了」。
                    if let Some(err) = sse_inband_error(&v) {
                        sse_error = Some(err);
                        break;
                    }
                    if let Some(u) = v.get("usage") {
                        if let Some(n) = u.get("prompt_tokens").and_then(|n| n.as_i64()) {
                            usage_in = n;
                        }
                        if let Some(n) = u.get("completion_tokens").and_then(|n| n.as_i64()) {
                            usage_out = n;
                        }
                    }
                    if finish_reason.is_none() {
                        finish_reason = v
                            .get("choices")
                            .and_then(|c| c.get(0))
                            .and_then(|c| c.get("finish_reason"))
                            .and_then(|f| f.as_str())
                            .map(|s| s.to_string());
                    }
                    let delta = v
                        .get("choices")
                        .and_then(|c| c.get(0))
                        .and_then(|c| c.get("delta"))
                        .and_then(|d| d.get("content"))
                        .and_then(|c| c.as_str())
                        .unwrap_or("");
                    if !delta.is_empty() {
                        full.push_str(delta);
                        // emit_chat_text 内部会推 segments（含 thinking 拆分），
                        // 此处不再重复裸推，否则历史里每个 delta 存两份。
                        emit_chat_text(&app, &conv_id, generation, delta, &mut segments);
                    }
                }
            }
            if sse_error.is_some() {
                break;
            }
        }
    }
    // 带内错误：走统一错误文案（marked_error 分类给前端提示）。
    // 此前这类失败被当成「正常结束」，用户只看到半截回复。
    if let Some(err) = sse_error {
        return Err(marked_error(&format!("模型返回错误: {err}")));
    }
    // 输出长度截断：明确提示而非让答案戛然而止。
    if finish_reason.as_deref() == Some("length") && !full.is_empty() {
        let note = format!(
            "\n\n> {}",
            nx_err(
                "CHAT_TRUNCATED_NOTE",
                "⚠️ 回复因达到输出长度上限被截断。可发送「继续」接着输出。"
            )
        );
        full.push_str(&note);
        emit_chat_text(&app, &conv_id, generation, &note, &mut segments);
    }
    // 记录 token 用量：优先用服务端 usage；缺失时按文本估算。
    let in_tokens = if usage_in < 0 {
        token_usage::estimate_tokens(&serde_json::to_string(&messages).unwrap_or_default())
    } else {
        usage_in
    };
    let out_tokens = if usage_out < 0 {
        token_usage::estimate_tokens(&full)
    } else {
        usage_out
    };
    {
        let mut map = state.token_usage.lock().map_err(|e| e.to_string())?;
        let usage = map
            .entry(conv_id.clone())
            .or_insert_with(|| token_usage::load(&conv_id));
        token_usage::add_turn(usage, &model, in_tokens, out_tokens);
        let _ = history::save_token_usage(&conv_id, usage.clone());
    }
    let _ = app.emit(
        "chat-done",
        json!({"conv_id": conv_id, "generation": generation}),
    );
    Ok(json!({"generation": generation, "content": full, "conv_id": conv_id, "segments": segments}))
}

/// 启用工具时走 OpenAI function-calling 多轮循环（非流式）；每轮内容仍通过 chat-delta 推送。
#[allow(clippy::too_many_arguments)]
async fn chat_stream_with_tools(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    generation: u64,
    mut messages: Vec<Value>,
    profile: Value,
    conv_id: String,
    url: String,
    model: String,
    tools: Vec<Value>,
    cfg: serde_json::Map<String, Value>,
) -> Result<Value, String> {
    let api_key = profile
        .get("api_key")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let temperature = profile
        .get("temperature")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.7);
    let mut usage_in: i64 = 0;
    let mut usage_out: i64 = 0;
    let mut full = String::new();
    let mut segments: Vec<Value> = Vec::new();
    // 已执行工具的简短台账（名称 + 结果状态）：轮数耗尽时并入收尾说明，
    // 也用于「模型轮空响应」的错误上下文。
    let mut executed_tools: Vec<String> = Vec::new();
    // 工具输出上限：超长结果只把截断后的版本发给模型，避免撑爆上下文或触发网关超时。
    let tool_output_limit = cfgmod::get_i64(&cfg, "tool_output_limit", 10000).max(1000) as usize;

    for round in 0..MAX_TOOL_ROUNDS {
        if state
            .abort_generation
            .load(std::sync::atomic::Ordering::SeqCst)
            >= generation
        {
            break;
        }
        let mut body = json!({
            "model": model,
            "messages": messages,
            "stream": true,
            "tools": tools.clone(),
            "temperature": temperature,
        });
        if let Some(extra) = profile.get("extra_body").and_then(Value::as_object) {
            if let Some(obj) = body.as_object_mut() {
                for (k, v) in extra {
                    obj.insert(k.clone(), v.clone());
                }
            }
        }
        // 连接层失败与 502/503/504 重试一次：网关侧的偶发断流（日志里常见的
        // ECONNRESET）往往第二次就成功，直接报错会让用户以为网络不通。
        let mut attempts = 0u8;
        let resp = loop {
            attempts += 1;
            let sent = state
                .http
                .post(&url)
                .header("Authorization", format!("Bearer {api_key}"))
                .json(&body)
                .send()
                .await;
            match sent {
                Ok(r) => {
                    let status = r.status();
                    let retryable = matches!(status.as_u16(), 502 | 503 | 504);
                    if retryable && attempts < 2 {
                        logging::error_with(
                            "chat",
                            "网关返回可重试状态，正在重试",
                            &[
                                ("status", status.to_string()),
                                ("attempt", attempts.to_string()),
                            ],
                        );
                        continue;
                    }
                    break Ok(r);
                }
                Err(e) => {
                    if attempts < 2 {
                        logging::error_with(
                            "chat",
                            "连接模型失败，正在重试",
                            &[("error", e.to_string()), ("attempt", attempts.to_string())],
                        );
                        continue;
                    }
                    break Err(marked_error(&format!("连接模型失败: {e}")));
                }
            }
        }?;
        if !resp.status().is_success() {
            let status = resp.status();
            let t = resp.text().await.unwrap_or_default();
            return Err(marked_error(&format!(
                "模型返回 {status}: {}",
                t.chars().take(300).collect::<String>()
            )));
        }
        // 与 Python chatlas 一致：每轮用 SSE 流式接收，逐 delta 推送文本与思考，
        // 并把 tool_calls 增量片段按 index 拼回完整调用。
        use futures_util::StreamExt;
        let mut stream = resp.bytes_stream();
        let mut buffer = String::new();
        let mut raw_buffer = Vec::<u8>::new();
        let mut round_text = String::new();
        let mut round_reasoning = String::new();
        let mut tool_frags: Vec<Value> = Vec::new();
        let mut usage_in_round: i64 = -1;
        let mut usage_out_round: i64 = -1;
        let mut round_finish_reason: Option<String> = None;
        let mut sse_error: Option<String> = None;
        while let Some(chunk) = stream.next().await {
            if state
                .abort_generation
                .load(std::sync::atomic::Ordering::SeqCst)
                >= generation
            {
                break;
            }
            // 带内错误后终止整个读取：不再消费后续事件。
            if sse_error.is_some() {
                break;
            }
            let chunk =
                chunk.map_err(|e| marked_error(&format!("连接模型失败: 流式响应中断 ({e})")))?;
            append_utf8_chunk(&mut raw_buffer, &mut buffer, &chunk);
            // SSE 事件分隔符同时兼容 "\n\n" 与 "\r\n\r\n"（部分网关用 CRLF）。
            while let Some((pos, sep_len)) = find_sse_separator(&buffer) {
                let block = buffer[..pos].to_string();
                buffer = buffer[pos + sep_len..].to_string();
                for line in block.lines() {
                    let line = line.strip_prefix("data:").unwrap_or(line).trim();
                    if line.is_empty() || line == "[DONE]" {
                        continue;
                    }
                    let Ok(v) = serde_json::from_str::<Value>(line) else {
                        continue;
                    };
                    // HTTP 200 也可能收到带内错误（网关把上游 5xx 包进事件流）：
                    // 此前只读 choices/usage，错误被静默丢弃，本轮被当成
                    // 「没有工具调用的正常结束」，表现为「执行完工具就断了」。
                    if let Some(err) = sse_inband_error(&v) {
                        sse_error = Some(err);
                        break;
                    }
                    if let Some(u) = v.get("usage") {
                        if let Some(n) = u.get("prompt_tokens").and_then(|n| n.as_i64()) {
                            usage_in_round = n;
                        }
                        if let Some(n) = u.get("completion_tokens").and_then(|n| n.as_i64()) {
                            usage_out_round = n;
                        }
                    }
                    let choice = match v.get("choices").and_then(|c| c.get(0)) {
                        Some(c) => c,
                        None => continue,
                    };
                    if round_finish_reason.is_none() {
                        round_finish_reason = choice
                            .get("finish_reason")
                            .and_then(|f| f.as_str())
                            .map(|s| s.to_string());
                    }
                    let delta = choice.get("delta").cloned().unwrap_or(json!({}));
                    // 推理内容（DeepSeek 风格 reasoning_content）：作为 thinking 段推送
                    if let Some(r) = delta.get("reasoning_content").and_then(|r| r.as_str()) {
                        if !r.is_empty() {
                            round_reasoning.push_str(r);
                            emit_chat_segment(
                                &app,
                                &conv_id,
                                generation,
                                r,
                                "thinking",
                                &mut segments,
                            );
                        }
                    }
                    if let Some(c) = delta.get("content").and_then(|c| c.as_str()) {
                        if !c.is_empty() {
                            round_text.push_str(c);
                            emit_chat_text(&app, &conv_id, generation, c, &mut segments);
                        }
                    }
                    // tool_calls 增量：按 index 合并 id/name/arguments 片段
                    if let Some(calls) = delta.get("tool_calls").and_then(|c| c.as_array()) {
                        for call in calls {
                            let idx =
                                call.get("index").and_then(|i| i.as_u64()).unwrap_or(0) as usize;
                            while tool_frags.len() <= idx {
                                tool_frags.push(json!({}));
                            }
                            let slot = &mut tool_frags[idx];
                            if let Some(tid) = call.get("id").and_then(|x| x.as_str()) {
                                if !tid.is_empty() {
                                    slot["id"] = json!(tid);
                                }
                            }
                            if let Some(fn_obj) = call.get("function") {
                                if let Some(fname) = fn_obj.get("name").and_then(|x| x.as_str()) {
                                    if !fname.is_empty() {
                                        let existing =
                                            slot["function"]["name"].as_str().unwrap_or("");
                                        if existing.is_empty() {
                                            slot["function"]["name"] = json!(fname);
                                        }
                                    }
                                }
                                if let Some(a) = fn_obj.get("arguments").and_then(|x| x.as_str()) {
                                    let prev = slot["function"]["arguments"]
                                        .as_str()
                                        .unwrap_or("")
                                        .to_string();
                                    slot["function"]["arguments"] = json!(format!("{prev}{a}"));
                                }
                            }
                        }
                    }
                }
                if sse_error.is_some() {
                    break;
                }
            }
        }
        // 带内错误：中止整个工具循环并把错误交给前端（此前被吞掉）。
        if let Some(err) = sse_error {
            let raw = format!("模型返回错误: {err}");
            if !executed_tools.is_empty() {
                logging::error_with(
                    "chat",
                    "工具循环中收到模型带内错误",
                    &[("tools", executed_tools.join(",")), ("err", raw.clone())],
                );
            }
            return Err(marked_error(&raw));
        }
        if usage_in_round >= 0 {
            usage_in += usage_in_round;
        }
        if usage_out_round >= 0 {
            usage_out += usage_out_round;
        }
        full.push_str(&round_text);
        // 组装 OpenAI message 形状供下一轮/工具循环使用
        let mut msg = json!({"role": "assistant"});
        if !round_text.is_empty() {
            msg["content"] = json!(round_text);
        }
        let calls: Vec<Value> = tool_frags
            .iter()
            .filter(|f| {
                f.get("function")
                    .and_then(|f| f.get("name"))
                    .and_then(|n| n.as_str())
                    .map(|n| !n.is_empty())
                    .unwrap_or(false)
            })
            .cloned()
            .collect();
        if !calls.is_empty() {
            msg["tool_calls"] = json!(calls);
        }
        if calls.is_empty() {
            // 输出长度截断且无工具调用：明确提示而非让答案戛然而止。
            if round_finish_reason.as_deref() == Some("length") && !round_text.is_empty() {
                let note = format!(
                    "\n\n> {}",
                    nx_err(
                        "CHAT_TRUNCATED_NOTE",
                        "⚠️ 回复因达到输出长度上限被截断。可发送「继续」接着输出。"
                    )
                );
                full.push_str(&note);
                emit_chat_segment(&app, &conv_id, generation, &note, "markdown", &mut segments);
            }
            break;
        }
        messages.push(msg);
        for call in calls {
            let id = call
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let name = call
                .get("function")
                .and_then(|f| f.get("name"))
                .and_then(|n| n.as_str())
                .unwrap_or("")
                .to_string();
            {
                let mut map = state.token_usage.lock().map_err(|e| e.to_string())?;
                let usage = map
                    .entry(conv_id.clone())
                    .or_insert_with(|| token_usage::load(&conv_id));
                let mut ledger = usage.get("calls").cloned().unwrap_or_else(|| json!({}));
                usage["calls"] = pricing::add_call(&mut ledger, &name);
            }
            let raw = call
                .get("function")
                .and_then(|f| f.get("arguments"))
                .cloned()
                .unwrap_or(json!({}));
            let args_map: serde_json::Map<String, Value> = match raw {
                Value::Object(m) => m,
                Value::String(s) => serde_json::from_str(&s).unwrap_or_default(),
                _ => serde_json::Map::new(),
            };
            // Python 版把每次工具调用渲染成 Shinychat 结构化卡片；这里按同样的
            // request_id 成对发出 tool_request / tool_result 事件，bridge 转成
            // ShinyChatBridge.sendToolBlock(...)。
            let request_block = json!({
                "type": "tool_request",
                "version": 1,
                "request_id": id,
                "tool_name": name,
                "arguments": serde_json::to_string_pretty(&args_map).unwrap_or_else(|_| "{}".to_string()),
                "title": name,
                "icon": null,
            });
            segments.push(json!({"content_type":"tool_request",
                "content": serde_json::to_string(&request_block).unwrap_or_default()}));
            let _ = app.emit(
                "chat-tool-block",
                json!({
                    "conv_id": conv_id,
                    "generation": generation,
                    "block": request_block,
                }),
            );
            let gate_outcome = if safe_powershell::requires_approval(&name) {
                let request_id = format!("{}-{}", id, uuid::Uuid::new_v4());
                let args_json = serde_json::to_string(&args_map).unwrap_or_else(|_| "{}".into());
                let key = safe_powershell::ApprovalKey::new(name.clone(), args_json)
                    .with_target(agent_tools::approval_target(&state));
                let b64_args = base64::Engine::encode(
                    &base64::engine::general_purpose::STANDARD,
                    serde_json::to_string_pretty(&args_map)
                        .unwrap_or_else(|_| "{}".into())
                        .as_bytes(),
                );
                let emit_result = app.emit(
                    "chat-tool-approval-required",
                    json!({
                        "request_id": request_id,
                        "conv_id": conv_id,
                        "tool_name": name,
                        "args_b64": b64_args,
                        "args_preview": serde_json::to_string_pretty(&args_map)
                            .unwrap_or_else(|_| "{}".into())
                            .chars().take(4000).collect::<String>(),
                    }),
                );
                if emit_result.is_err() {
                    // Fail closed: without a UI there is nobody to approve.
                    safe_powershell::ApprovalOutcome::Block("approval UI unavailable")
                } else {
                    // The gate blocks a thread on a condvar until the UI
                    // answers or the timeout expires. Run it off the async
                    // worker so a pending modal cannot stall the runtime.
                    let gate = state.tool_approval.clone();
                    match tokio::task::spawn_blocking(move || gate.request(&key, request_id)).await
                    {
                        Ok(outcome) => outcome,
                        Err(_) => safe_powershell::ApprovalOutcome::Block("approval worker failed"),
                    }
                }
            } else {
                safe_powershell::ApprovalOutcome::Allow
            };
            let gate_block = match &gate_outcome {
                safe_powershell::ApprovalOutcome::Block(r) => Some(*r),
                safe_powershell::ApprovalOutcome::Allow => None,
            };
            // A stop can land while the modal is open; never run a write
            // after the generation was aborted, even if approval arrived.
            let aborted = state
                .abort_generation
                .load(std::sync::atomic::Ordering::SeqCst)
                >= generation;
            let denied = gate_block.is_some() || aborted;
            let (content, tool_failed) = if denied {
                let reason = gate_block.unwrap_or("generation was stopped");
                executed_tools.push(format!("{name}(被阻止)"));
                let error_block = json!({
                    "type": "tool_result",
                    "version": 1,
                    "request_id": id,
                    "tool_name": name,
                    "status": "error",
                    "value": format!("工具执行被审批门阻止：{reason}"),
                    "value_type": "text",
                    "title": name,
                    "icon": null,
                    "label": name,
                    "value_preview": String::new(),
                    "show_request": true,
                    "request_call": tool_display::tool_request_call(&name, &json!(args_map)),
                });
                segments.push(json!({"content_type":"tool_result",
                        "content": serde_json::to_string(&error_block).unwrap_or_default()}));
                let _ = app.emit(
                    "chat-tool-block",
                    json!({"conv_id": conv_id, "generation": generation, "block": error_block}),
                );
                (format!("{{\"error\":{}}}", json!(reason)), true)
            } else {
                match agent_tools::run(&state, &cfg, &name, &args_map).await {
                    Ok(s) => {
                        let failed = serde_json::from_str::<Value>(&s)
                            .ok()
                            .map(|v| {
                                v.get("success").and_then(Value::as_bool) == Some(false)
                                    || v.get("error").is_some()
                            })
                            .unwrap_or(false);
                        executed_tools.push(if failed {
                            format!("{name}(失败)")
                        } else {
                            name.clone()
                        });
                        (s, failed)
                    }
                    Err(e) => {
                        executed_tools.push(format!("{name}(失败)"));
                        let error_block = json!({
                            "type": "tool_result",
                            "version": 1,
                            "request_id": id,
                            "tool_name": name,
                            "status": "error",
                            "value": e,
                            "value_type": "text",
                            "title": name,
                            "icon": null,
                            "label": name,
                            "value_preview": String::new(),
                            "show_request": true,
                            "request_call": tool_display::tool_request_call(&name, &json!(args_map)),
                        });
                        segments.push(json!({"content_type":"tool_result",
                                "content": serde_json::to_string(&error_block).unwrap_or_default()}));
                        let _ = app.emit(
                            "chat-tool-block",
                            json!({
                                "conv_id": conv_id,
                                "generation": generation,
                                "block": error_block,
                            }),
                        );
                        (format!("{{\"error\":{}}}", json!(e)), true)
                    }
                }
            };
            if tool_failed {
                let model_content = truncate_tool_output(&content, tool_output_limit);
                messages.push(json!({"role":"tool","tool_call_id":id,"content":model_content}));
                continue;
            }
            let (ui_value, value_type, value_preview) =
                tool_display::display_for_tool(&name, &content);
            // request_call：与 Python 一致的 {"id","name","arguments"} JSON 字符串，
            // 是前端渲染「Tool call 可展开输入」的依据。
            let request_call = tool_display::tool_request_call(&name, &json!(args_map));
            let result_block = json!({
                "type": "tool_result",
                "version": 1,
                "request_id": id,
                "tool_name": name,
                "status": "success",
                "value": ui_value,
                "value_type": value_type,
                "title": name,
                "icon": null,
                "label": name,
                "value_preview": value_preview,
                "show_request": true,
                "request_call": request_call,
            });
            segments.push(json!({"content_type":"tool_result",
                "content": serde_json::to_string(&result_block).unwrap_or_default()}));
            let _ = app.emit(
                "chat-tool-block",
                json!({
                    "conv_id": conv_id,
                    "generation": generation,
                    "block": result_block,
                }),
            );
            let model_content = truncate_tool_output(&content, tool_output_limit);
            messages.push(json!({"role":"tool","tool_call_id":id,"content":model_content}));
        }

        // 轮数耗尽：不再静默退出。向用户输出收尾说明（带已执行工具摘要），
        // 并把模型这一轮的文本并入轮次内容——用户发「继续」即可接着干。
        // 此前的表现：循环自然结束、照常落盘 + chat-done，用户只看到
        // 「执行完工具就断了」且没有任何提示（2026-12-11 修复）。
        // 用户已点停止时不输出该说明（中断由停止逻辑自己收尾）。
        let aborted_now = state
            .abort_generation
            .load(std::sync::atomic::Ordering::SeqCst)
            >= generation;
        if round + 1 == MAX_TOOL_ROUNDS && !aborted_now {
            let summary = if executed_tools.is_empty() {
                String::new()
            } else {
                executed_tools.join("、")
            };
            let note = if summary.is_empty() {
                nx_err("CHAT_TOOL_ROUNDS_LIMIT", "⚠️ 本次回复内已连续执行工具达到上限（20 轮），过程在此暂停。发送「继续」我会接着处理。")
            } else {
                nx_errp(
                    "CHAT_TOOL_ROUNDS_LIMIT_SUMMARY",
                    &[("summary", summary.clone())],
                    format!(
                        "⚠️ 本次回复内已连续执行工具达到上限（20 轮），过程在此暂停。\n\n本轮已执行：{summary}。\n\n发送「继续」我会接着处理。"
                    ),
                )
            };
            full.push_str(&note);
            emit_chat_segment(&app, &conv_id, generation, &note, "markdown", &mut segments);
            logging::error_with(
                "chat",
                "工具循环轮数耗尽，已输出收尾说明",
                &[("rounds", MAX_TOOL_ROUNDS.to_string()), ("tools", summary)],
            );
            break;
        }
    }

    // 工具循环跑完但全程没有任何输出段：上游网关多半已死亡（例如把上游
    // 连接重置包成 HTTP 200 的空流）。此前被当成「正常成功」返回，前端
    // 只看到空白轮次；现在显式报错让用户可重试。用户主动停止不算失败。
    if segments.is_empty()
        && state
            .abort_generation
            .load(std::sync::atomic::Ordering::SeqCst)
            < generation
    {
        return Err(marked_error(
            "模型返回了空响应（连接可能被中断）。请重试，或检查模型网关状态。",
        ));
    }
    // 模型在工具执行完后的某一轮空响应（无文本也无工具调用）：轮次以
    // tool_result 戛然而止，用户看到「执行完工具就断了」。补一条收尾说明，
    // 让「继续」能基于已执行的工具结果接续，而不是无声无息。
    let ends_with_tool_result = segments
        .last()
        .and_then(|s| s.get("content_type").and_then(|t| t.as_str()))
        == Some("tool_result");
    if ends_with_tool_result
        && state
            .abort_generation
            .load(std::sync::atomic::Ordering::SeqCst)
            < generation
    {
        let summary = executed_tools.join("、");
        let note = if summary.is_empty() {
            nx_err(
                "CHAT_EMPTY_AFTER_TOOLS",
                "⚠️ 模型在工具执行后没有继续回复（连接可能中断）。发送「继续」我会接着处理。",
            )
        } else {
            nx_errp(
                "CHAT_EMPTY_AFTER_TOOLS_SUMMARY",
                &[("summary", summary.clone())],
                format!(
                    "⚠️ 模型在工具执行后没有继续回复（连接可能中断）。\n\n已执行：{summary}。\n\n发送「继续」我会基于以上结果接着处理。"
                ),
            )
        };
        full.push_str(&note);
        emit_chat_segment(&app, &conv_id, generation, &note, "markdown", &mut segments);
        logging::error_with(
            "chat",
            "模型在工具结果后空响应，已输出收尾说明",
            &[("tools", summary)],
        );
    }

    let in_tokens = if usage_in == 0 {
        token_usage::estimate_tokens(&serde_json::to_string(&messages).unwrap_or_default())
    } else {
        usage_in
    };
    let out_tokens = if usage_out == 0 {
        token_usage::estimate_tokens(&full)
    } else {
        usage_out
    };
    {
        let mut map = state.token_usage.lock().map_err(|e| e.to_string())?;
        let usage = map
            .entry(conv_id.clone())
            .or_insert_with(|| token_usage::load(&conv_id));
        token_usage::add_turn(usage, &model, in_tokens, out_tokens);
        let _ = history::save_token_usage(&conv_id, usage.clone());
    }
    let _ = app.emit(
        "chat-done",
        json!({"conv_id": conv_id, "generation": generation}),
    );
    Ok(json!({"generation": generation, "content": full, "conv_id": conv_id, "segments": segments}))
}

#[tauri::command]
pub fn chat_stop(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    // 递增代数使旧 delta 失效，并把中止信号置为当前代数（含）：
    // 进行中的 chat_stream / chat_stream_with_tools 在下一次读取时检测并提前结束。
    let gen = state.next_generation();
    state
        .abort_generation
        .store(gen, std::sync::atomic::Ordering::SeqCst);
    state.tool_approval.cancel_all();
    Ok(json!({"success": true, "generation": gen}))
}

// ---------------------------------------------------------------------------
// 云端 Power BI 报表（世纪互联 / 国际版）
// ---------------------------------------------------------------------------

fn cloud_session(state: &State<'_, Arc<AppState>>) -> Result<cloudmod::CloudSession, String> {
    state
        .cloud
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or_else(|| {
            nx_err(
                "CMD_CLOUD_NOT_LOGGED_IN",
                "尚未登录云端 Power BI，请先输入账号密码登录",
            )
        })
}

/// 向 AAD token 端点提交表单并解析令牌。
async fn cloud_post_token(
    http: &reqwest::Client,
    url: &str,
    form: Vec<(String, String)>,
) -> Result<(String, String, i64), String> {
    let resp = http.post(url).form(&form).send().await.map_err(|e| {
        nx_errp(
            "CMD_CLOUD_CONNECT_FAILED",
            &[("e", e.to_string())],
            format!("连接云端登录服务失败: {e}"),
        )
    })?;
    let status = resp.status().as_u16();
    let text = resp.text().await.unwrap_or_default();
    if status >= 400 {
        return Err(cloudmod::map_aad_error(&text));
    }
    let v: Value = serde_json::from_str(&text).map_err(|e| {
        nx_errp(
            "CMD_CLOUD_LOGIN_RESPONSE_INVALID",
            &[("e", e.to_string())],
            format!("解析登录响应失败: {e}"),
        )
    })?;
    cloudmod::parse_token_response(&v, cloudmod::now_secs())
}

/// 会话临期时自动用 refresh_token 续期；失败则清除会话并要求重新登录。
async fn cloud_ensure_token(
    state: &State<'_, Arc<AppState>>,
) -> Result<cloudmod::CloudSession, String> {
    let mut sess = cloud_session(state)?;
    if !sess.is_expired(cloudmod::now_secs()) {
        return Ok(sess);
    }
    if sess.refresh_token.is_empty() {
        *state.cloud.lock().map_err(|e| e.to_string())? = None;
        return Err(nx_err(
            "CMD_CLOUD_LOGIN_EXPIRED",
            "云端登录已过期，请重新输入账号密码登录",
        ));
    }
    let ep = cloudmod::endpoints(&sess.cloud);
    let form = cloudmod::refresh_form(
        &sess.client_id,
        &sess.refresh_token,
        ep.scope,
        &sess.client_secret,
    );
    let url = cloudmod::token_url(&ep, &sess.tenant);
    match cloud_post_token(&state.http, &url, form).await {
        Ok((access, refresh, expires_at)) => {
            sess.access_token = access;
            if !refresh.is_empty() {
                sess.refresh_token = refresh;
            }
            sess.expires_at = expires_at;
            *state.cloud.lock().map_err(|e| e.to_string())? = Some(sess.clone());
            Ok(sess)
        }
        Err(e) => {
            *state.cloud.lock().map_err(|e| e.to_string())? = None;
            Err(nx_errp(
                "CMD_CLOUD_REFRESH_FAILED",
                &[("e", e.to_string())],
                format!("云端登录已过期且自动续期失败，请重新登录：{e}"),
            ))
        }
    }
}

/// Power BI REST GET：401 时尝试续期并重放一次。
async fn cloud_api_get(state: &State<'_, Arc<AppState>>, url: &str) -> Result<Value, String> {
    for attempt in 0..2 {
        let sess = cloud_ensure_token(state).await?;
        let resp = state
            .http
            .get(url)
            .bearer_auth(&sess.access_token)
            .send()
            .await
            .map_err(|e| {
                nx_errp(
                    "CMD_CLOUD_REQUEST_FAILED",
                    &[("e", e.to_string())],
                    format!("请求 Power BI 接口失败: {e}"),
                )
            })?;
        let status = resp.status().as_u16();
        let text = resp.text().await.unwrap_or_default();
        if status == 401 && attempt == 0 {
            // 强制走一次刷新（即使未到过期阈值），再重放
            {
                let mut guard = state.cloud.lock().map_err(|e| e.to_string())?;
                if let Some(s) = guard.as_mut() {
                    s.expires_at = 0;
                }
            }
            continue;
        }
        if status >= 400 {
            return Err(cloudmod::map_http_error(status, &text));
        }
        return serde_json::from_str(&text).map_err(|e| {
            nx_errp(
                "CMD_CLOUD_RESPONSE_INVALID",
                &[("e", e.to_string())],
                format!("解析 Power BI 响应失败: {e}"),
            )
        });
    }
    Err(nx_err("CMD_CLOUD_AUTH_FAILED", "云端认证失败，请重新登录"))
}

/// Power BI REST POST JSON：401 时尝试续期并重放一次；返回 (状态码, 响应文本)。
async fn cloud_api_post(
    state: &State<'_, Arc<AppState>>,
    url: &str,
    body: &Value,
) -> Result<(u16, String), String> {
    for attempt in 0..2 {
        let sess = cloud_ensure_token(state).await?;
        let resp = state
            .http
            .post(url)
            .bearer_auth(&sess.access_token)
            .json(body)
            .send()
            .await
            .map_err(|e| {
                nx_errp(
                    "CMD_CLOUD_REQUEST_FAILED",
                    &[("e", e.to_string())],
                    format!("请求 Power BI 接口失败: {e}"),
                )
            })?;
        let status = resp.status().as_u16();
        let text = resp.text().await.unwrap_or_default();
        if status == 401 && attempt == 0 {
            {
                let mut guard = state.cloud.lock().map_err(|e| e.to_string())?;
                if let Some(s) = guard.as_mut() {
                    s.expires_at = 0;
                }
            }
            continue;
        }
        return Ok((status, text));
    }
    Err(nx_err("CMD_CLOUD_AUTH_FAILED", "云端认证失败，请重新登录"))
}

/// Power BI REST POST JSON（带响应大小上限）：401 时尝试续期并重放一次；返回 (状态码, 响应文本)。
/// Content-Length 或读取后的文本超过 max_bytes 时直接报错，防止超大查询结果占满内存。
async fn cloud_api_post_capped(
    state: &State<'_, Arc<AppState>>,
    url: &str,
    body: &Value,
    max_bytes: usize,
) -> Result<(u16, String), String> {
    let too_large = || {
        nx_err(
            "CMD_CLOUD_DAX_TOO_LARGE",
            "DAX 查询结果过大，请缩小查询范围（如加 TOPN 或筛选条件）",
        )
    };
    for attempt in 0..2 {
        let sess = cloud_ensure_token(state).await?;
        let resp = state
            .http
            .post(url)
            .bearer_auth(&sess.access_token)
            .json(body)
            .send()
            .await
            .map_err(|e| {
                nx_errp(
                    "CMD_CLOUD_REQUEST_FAILED",
                    &[("e", e.to_string())],
                    format!("请求 Power BI 接口失败: {e}"),
                )
            })?;
        let status = resp.status().as_u16();
        if let Some(len) = resp.content_length() {
            if len > max_bytes as u64 {
                return Err(too_large());
            }
        }
        let text = resp.text().await.unwrap_or_default();
        if status == 401 && attempt == 0 {
            {
                let mut guard = state.cloud.lock().map_err(|e| format!("{e}"))?;
                if let Some(s) = guard.as_mut() {
                    s.expires_at = 0;
                }
            }
            continue;
        }
        if text.len() > max_bytes {
            return Err(too_large());
        }
        return Ok((status, text));
    }
    Err(nx_err("CMD_CLOUD_AUTH_FAILED", "云端认证失败，请重新登录"))
}

/// 执行一条 DAX 查询并归一化结果（query_model_dax 与模型结构读取共用）。
async fn cloud_execute_dax_inner(
    state: &State<'_, Arc<AppState>>,
    workspace_id: &str,
    dataset_id: &str,
    dax: &str,
    max_rows: usize,
) -> Result<Value, String> {
    let sess = cloud_session(state)?;
    let ep = cloudmod::endpoints(&sess.cloud);
    let url = cloudmod::build_execute_queries_url(ep.api_base, workspace_id, dataset_id);
    let body = cloudmod::build_execute_queries_body(dax);
    let (status, text) =
        cloud_api_post_capped(state, &url, &body, cloudmod::DAX_MAX_RESPONSE_BYTES).await?;
    if status >= 400 {
        return Err(cloudmod::map_execute_queries_error(status, &text));
    }
    let v: Value = serde_json::from_str(&text).map_err(|e| {
        nx_errp(
            "CMD_CLOUD_DAX_RESPONSE_INVALID",
            &[("e", e.to_string())],
            format!("解析 DAX 查询响应失败: {e}"),
        )
    })?;
    cloudmod::parse_execute_queries_response(&v, max_rows)
}

/// 灵枢第二条取数通道：对指定数据集执行只读 DAX 查询（Power BI REST executeQueries）。
/// 401 由 cloud_api_post_capped 自动续期并重放一次；最多返回 200 行并标注 rowCount / truncated。
#[tauri::command]
pub async fn cloud_query_dax(
    state: State<'_, Arc<AppState>>,
    workspace_id: String,
    dataset_id: String,
    dax: String,
) -> Result<Value, String> {
    let ds = dataset_id.trim();
    if ds.is_empty() {
        return Err(nx_err(
            "CMD_CLOUD_REPORT_NO_DATASET",
            "当前报表未关联数据集",
        ));
    }
    let query = dax.trim();
    if query.is_empty() {
        return Err(nx_err("CMD_CLOUD_DAX_EMPTY", "DAX 查询不能为空"));
    }
    cloud_execute_dax_inner(&state, &workspace_id, ds, query, cloudmod::DAX_MAX_ROWS).await
}

/// 读取语义模型的紧凑结构（表 / 列 / 度量值）：优先 INFO.VIEW.*（自带表名），
/// 旧引擎不支持时回退 INFO.*（用 INFO.TABLES 的 ID 关联 TableID）。
#[tauri::command]
pub async fn cloud_model_schema(
    state: State<'_, Arc<AppState>>,
    workspace_id: String,
    dataset_id: String,
    table: Option<String>,
    lang: Option<String>,
) -> Result<Value, String> {
    let ds = dataset_id.trim();
    if ds.is_empty() {
        return Err(nx_err(
            "CMD_CLOUD_REPORT_NO_DATASET",
            "当前报表未关联数据集",
        ));
    }
    let filter_owned = table.unwrap_or_default();
    let filter = filter_owned.trim();
    let max_rows = cloudmod::MODEL_SCHEMA_MAX_ROWS;
    let (is_view, tables_resp) = match cloud_execute_dax_inner(
        &state,
        &workspace_id,
        ds,
        "EVALUATE INFO.VIEW.TABLES()",
        max_rows,
    )
    .await
    {
        Ok(v) => (true, v),
        Err(_) => (
            false,
            cloud_execute_dax_inner(
                &state,
                &workspace_id,
                ds,
                "EVALUATE INFO.TABLES()",
                max_rows,
            )
            .await?,
        ),
    };
    let columns_resp = cloud_execute_dax_inner(
        &state,
        &workspace_id,
        ds,
        if is_view {
            "EVALUATE INFO.VIEW.COLUMNS()"
        } else {
            "EVALUATE INFO.COLUMNS()"
        },
        max_rows,
    )
    .await?;
    let measures_resp = cloud_execute_dax_inner(
        &state,
        &workspace_id,
        ds,
        if is_view {
            "EVALUATE INFO.VIEW.MEASURES()"
        } else {
            "EVALUATE INFO.MEASURES()"
        },
        max_rows,
    )
    .await?;
    let tables = cloudmod::parse_model_tables(&tables_resp);
    let columns = cloudmod::parse_model_columns(&columns_resp, &tables);
    let measures = cloudmod::parse_model_measures(&measures_resp, &tables);
    let want = filter.to_lowercase();
    if !want.is_empty() && !tables.iter().any(|t| t.name.trim().to_lowercase() == want) {
        let names: Vec<&str> = tables.iter().map(|t| t.name.as_str()).collect();
        let available = cloudmod::truncate_chars(&names.join(", "), 300);
        return Err(nx_errp(
            "CMD_CLOUD_TABLE_NOT_FOUND",
            &[("table", filter.to_string()), ("tables", available.clone())],
            format!("未找到表「{filter}」，可用表：{available}"),
        ));
    }
    let out = cloudmod::format_model_schema(
        &tables,
        &columns,
        &measures,
        filter,
        cloudmod::MODEL_SCHEMA_MAX_CHARS,
        lang.as_deref().unwrap_or(""),
    );
    Ok(json!({
        "schema": out.text,
        "human": out.human,
        "counts": { "tables": out.tables, "columns": out.columns, "measures": out.measures },
        "truncated": out.truncated,
    }))
}

#[tauri::command]
pub async fn cloud_login(
    state: State<'_, Arc<AppState>>,
    cloud: String,
    username: String,
    password: String,
    tenant: String,
    client_id: String,
    client_secret: String,
    remember: Option<bool>,
) -> Result<Value, String> {
    cloudmod::validate_login_input(&username, &password, &tenant, &client_id)?;
    let ep = cloudmod::endpoints(&cloud);
    let tenant = tenant.trim();
    let url = cloudmod::token_url(&ep, tenant);
    let form = cloudmod::token_form(&client_id, &username, &password, ep.scope, &client_secret);
    let (access, refresh, expires_at) = cloud_post_token(&state.http, &url, form).await?;
    let sess = cloudmod::CloudSession {
        cloud: ep.cloud.to_string(),
        username: username.trim().to_string(),
        tenant: tenant.to_string(),
        client_id: client_id.trim().to_string(),
        client_secret: client_secret.trim().to_string(),
        access_token: access,
        refresh_token: refresh,
        expires_at,
    };
    let result = json!({
        "logged_in": true,
        "cloud": sess.cloud,
        "username": sess.username,
        "expires_at": sess.expires_at,
    });
    *state.cloud.lock().map_err(|e| e.to_string())? = Some(sess);
    // 仅持久化非敏感偏好，绝不写入密码或 client_secret
    let mut cfg = state.snapshot_config();
    cfg.insert("cloud_last_cloud".into(), json!(ep.cloud));
    cfg.insert("cloud_last_username".into(), json!(username.trim()));
    cfg.insert("cloud_last_tenant".into(), json!(tenant));
    cfg.insert("cloud_last_client_id".into(), json!(client_id.trim()));
    let _ = cfgmod::save_config(&cfg);
    // 「记住账号、密码和租户 ID」：勾选时用 DPAPI 加密落盘（多账号 upsert，刷新最近使用）；
    // 未勾选时只删除当前账号的已保存记录，不影响其它已保存账号。
    if remember.unwrap_or(false) {
        let rec = cloudmod::RememberedLogin {
            cloud: ep.cloud.to_string(),
            username: username.trim().to_string(),
            password: password.clone(),
            tenant_id: tenant.to_string(),
            client_id: client_id.trim().to_string(),
            client_secret: client_secret.trim().to_string(),
            rls_roles: cfgmod::get_str(&cfg, "cloud_rls_roles").trim().to_string(),
            last_used: cloudmod::now_unix(),
        };
        if let Err(e) = cloudmod::upsert_remembered(&rec) {
            log::warn!("保存记住的登录信息失败: {e}");
        }
    } else if let Err(e) = cloudmod::delete_remembered(&ep.cloud, username.trim()) {
        log::warn!("删除当前账号的记住信息失败: {e}");
    }
    Ok(result)
}

/// 列出已保存的账号元数据（cloud / username / tenant_id / client_id / has_password / last_used），
/// 按最近使用降序，绝不回传密码或 client_secret。
#[tauri::command]
pub fn cloud_list_remembered() -> Result<Value, String> {
    Ok(cloudmod::remembered_list_response(
        &cloudmod::load_remembered_list(),
    ))
}

/// 读取指定已保存账号的完整凭据用于填充登录表单；不存在时返回 remembered=false。
#[tauri::command]
pub fn cloud_use_remembered(cloud: String, username: String) -> Result<Value, String> {
    Ok(cloudmod::remembered_response(
        cloudmod::find_remembered(&cloud, &username).as_ref(),
    ))
}

/// 删除单个已保存账号，返回剩余账号的元数据列表。
#[tauri::command]
pub fn cloud_delete_remembered(cloud: String, username: String) -> Result<Value, String> {
    let list = cloudmod::delete_remembered(&cloud, &username)?;
    Ok(json!({
        "deleted": true,
        "accounts": cloudmod::remembered_meta_list(&list),
    }))
}

/// 读取最近使用的已记住云端凭据（仅返回给前端预填表单；未记住或解密失败返回 remembered=false）。
#[tauri::command]
pub fn cloud_get_remembered() -> Result<Value, String> {
    Ok(cloudmod::remembered_response(
        cloudmod::most_recent_remembered().as_ref(),
    ))
}

/// 清除全部已记住的云端登录凭据。
#[tauri::command]
pub fn cloud_clear_remembered() -> Result<Value, String> {
    cloudmod::clear_remembered()?;
    Ok(json!({"remembered": false}))
}

#[tauri::command]
pub fn cloud_status(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    let guard = state.cloud.lock().map_err(|e| e.to_string())?;
    match guard.as_ref() {
        Some(s) => Ok(json!({
            "logged_in": true,
            "cloud": s.cloud,
            "username": s.username,
            "expires_at": s.expires_at,
        })),
        None => Ok(json!({"logged_in": false, "cloud": "", "username": "", "expires_at": 0})),
    }
}

#[tauri::command]
pub fn cloud_logout(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    *state.cloud.lock().map_err(|e| e.to_string())? = None;
    Ok(json!({"logged_in": false}))
}

#[tauri::command]
pub async fn cloud_list_workspaces(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    let sess = cloud_session(&state)?;
    let ep = cloudmod::endpoints(&sess.cloud);
    let mut url = cloudmod::build_workspaces_url(ep.api_base);
    let mut all = Vec::new();
    for _ in 0..20 {
        let body = cloud_api_get(&state, &url).await?;
        if let Some(items) = body.get("value").and_then(Value::as_array) {
            for it in items {
                let id = it.get("id").and_then(Value::as_str).unwrap_or("");
                if id.is_empty() {
                    continue;
                }
                all.push(json!({
                    "id": id,
                    "name": it.get("name").and_then(Value::as_str).unwrap_or(""),
                    "type": it.get("type").and_then(Value::as_str).unwrap_or(""),
                    "state": it.get("state").and_then(Value::as_str).unwrap_or(""),
                    "isReadOnly": it.get("isReadOnly").and_then(Value::as_bool).unwrap_or(false),
                }));
            }
        }
        match body.get("@odata.nextLink").and_then(Value::as_str) {
            Some(next) if !next.trim().is_empty() && next.starts_with("https://") => {
                url = cloudmod::build_workspaces_url_paged(ep.api_base, Some(next));
            }
            _ => break,
        }
    }
    Ok(json!({"workspaces": cloudmod::parse_workspaces(&json!({"value": all}))}))
}

#[tauri::command]
pub async fn cloud_list_reports(
    state: State<'_, Arc<AppState>>,
    workspace_id: String,
) -> Result<Value, String> {
    let sess = cloud_session(&state)?;
    let ep = cloudmod::endpoints(&sess.cloud);
    let url = cloudmod::build_reports_url(ep.api_base, &workspace_id);
    let body = cloud_api_get(&state, &url).await?;
    Ok(json!({"reports": cloudmod::parse_reports(&body)}))
}

#[tauri::command]
pub async fn cloud_open_report(
    state: State<'_, Arc<AppState>>,
    workspace_id: String,
    report_id: String,
    rls_roles: Option<String>,
) -> Result<Value, String> {
    let sess = cloud_ensure_token(&state).await?;
    let ep = cloudmod::endpoints(&sess.cloud);
    let cloud_name = sess.cloud.clone();
    let login_user = sess.username.clone();
    let wid = workspace_id.trim();
    let rid = report_id.trim();
    if rid.is_empty() {
        return Err(nx_err("CMD_CLOUD_MISSING_REPORT_ID", "缺少报表 ID"));
    }
    let personal = wid.is_empty() || wid.eq_ignore_ascii_case("me");
    let detail_url = if personal {
        format!("{}/reports/{rid}", ep.api_base)
    } else {
        format!("{}/groups/{wid}/reports/{rid}", ep.api_base)
    };
    let detail = cloud_api_get(&state, &detail_url).await?;
    let name = detail
        .get("name")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or("")
        .to_string();
    // 世纪互联返回的 embedUrl 可能仍指向 app.powerbi.com，按云端环境统一改写主机；
    // 缺失时用当前云端端点拼回退地址（世纪互联为 app.powerbi.cn/reportEmbed）。
    let embed_url = detail
        .get("embedUrl")
        .and_then(Value::as_str)
        .map(|s| cloudmod::normalize_embed_url(&cloud_name, s))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| cloudmod::build_embed_url(ep.embed_base, rid, &wid));
    let workspace_name = if personal {
        "我的工作区".to_string()
    } else {
        let group_url = format!("{}/groups/{wid}", ep.api_base);
        cloud_api_get(&state, &group_url)
            .await
            .ok()
            .and_then(|v| v.get("name").and_then(Value::as_str).map(|s| s.to_string()))
            .unwrap_or_else(|| wid.to_string())
    };
    // RLS：配置了角色时走 GenerateToken，按指定用户名 + 角色签发 Embed 令牌；
    // 个人工作区该接口 404 时回退到 Aad 令牌（RLS 按登录用户生效）。
    // datasetId 同时返回给前端，供灵枢的 query_model_dax / get_model_schema 走 REST executeQueries。
    let dataset_id = detail
        .get("datasetId")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let roles = cloudmod::parse_rls_roles(rls_roles.as_deref().unwrap_or(""));
    let mut embed_token: Option<(String, i64)> = None;
    if !roles.is_empty() {
        if dataset_id.is_empty() {
            return Err(nx_err(
                "CMD_CLOUD_NO_DATASET",
                "该报表未绑定数据集，无法按 RLS 角色生成嵌入令牌",
            ));
        }
        let token_url = cloudmod::generate_token_url(ep.api_base, &wid, rid);
        let body = cloudmod::generate_token_body(dataset_id, rid, &login_user, &roles);
        let (status, text) = cloud_api_post(&state, &token_url, &body).await?;
        if status >= 400 {
            if !(personal && status == 404) {
                let detail = cloudmod::map_http_error(status, &text);
                return Err(nx_errp(
                    "CMD_CLOUD_RLS_TOKEN_FAILED",
                    &[("detail", detail.clone())],
                    format!("按 RLS 角色生成嵌入令牌失败：{detail}"),
                ));
            }
        } else {
            let v: Value = serde_json::from_str(&text).map_err(|e| {
                nx_errp(
                    "CMD_CLOUD_EMBED_TOKEN_INVALID",
                    &[("e", e.to_string())],
                    format!("解析嵌入令牌响应失败: {e}"),
                )
            })?;
            embed_token = Some(cloudmod::parse_embed_token(&v, cloudmod::now_secs())?);
        }
    }
    // 上面的 REST 调用可能已触发令牌续期，返回前重读当前会话，避免返回过期 token。
    let sess = cloud_session(&state)?;
    let (access_token, token_type, expires_at) = match embed_token {
        Some((tok, exp)) => (tok, "Embed", exp),
        None => (sess.access_token.to_string(), "Aad", sess.expires_at),
    };
    Ok(json!({
        "embedUrl": embed_url,
        "reportId": rid,
        "reportName": name,
        "workspaceId": wid,
        "workspaceName": workspace_name,
        "datasetId": dataset_id,
        "accessToken": access_token,
        "tokenType": token_type,
        "expiresAt": expires_at,
        "cloud": sess.cloud,
    }))
}

#[tauri::command]
pub async fn cloud_ai_chat(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    messages: Vec<Value>,
    context: String,
    profile_id: Option<String>,
    tool_results: Option<Vec<Value>>,
    stream: Option<bool>,
    request_id: Option<String>,
) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    let profiles = cfg
        .get("model_profiles")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let active_id = cfg.get("active_profile_id").and_then(Value::as_str);
    let wanted = profile_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let profile = if let Some(pid) = wanted {
        profiles
            .iter()
            .find(|p| p.get("id").and_then(Value::as_str) == Some(pid))
            .cloned()
            .ok_or_else(|| {
                nx_errp(
                    "CMD_MODEL_PROFILE_NOT_FOUND",
                    &[("pid", pid.to_string())],
                    format!("未找到所选模型配置（{pid}），请检查模型配置"),
                )
            })?
    } else {
        profiles
            .iter()
            .find(|p| p.get("id").and_then(Value::as_str) == active_id)
            .or_else(|| profiles.first())
            .cloned()
            .unwrap_or_else(|| {
                json!({
                    "api_key": cfg.get("api_key").unwrap_or(&json!("")),
                    "api_base": cfg.get("api_base").unwrap_or(&json!("")),
                    "model_name": cfg.get("model_name").unwrap_or(&json!("")),
                })
            })
    };
    let api_key = profile
        .get("api_key")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let api_base = profile
        .get("api_base")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let model = profile
        .get("model_name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if api_key.is_empty() || api_base.is_empty() || model.is_empty() {
        return Err(nx_err(
            "CMD_MODEL_NOT_CONFIGURED",
            "请先在设置中配置模型服务商与 API Key",
        ));
    }
    let url = format!("{}/chat/completions", api_base.trim_end_matches('/'));
    // 把已配置的消息平台（名称 / 类型 / id，不含密钥）注入系统提示词，供 send_message 工具使用
    let msg_platforms = crate::core::messaging::parse_platforms(&Value::Object(cfg.clone()));
    let full_messages = cloudmod::build_cloud_chat_messages_with_platforms(
        &context,
        &messages,
        tool_results.as_deref(),
        &msg_platforms,
    );
    let streaming = stream.unwrap_or(false);
    let req_id = request_id.unwrap_or_default();
    let mut base_body = cloudmod::build_chat_request(
        model,
        &full_messages,
        profile
            .get("temperature")
            .and_then(Value::as_f64)
            .unwrap_or(0.7),
        profile.get("extra_body"),
    );
    if streaming {
        base_body["stream"] = json!(true);
    }
    let body = cloudmod::with_copilot_tools(base_body.clone(), &cloudmod::cloud_copilot_tools());
    let mut tools_unsupported = false;
    let mut resp = cloud_chat_send(&state, &url, api_key, &body).await?;
    if resp.status().as_u16() == 400 {
        // 部分供应商不支持 function calling（带 tools 直接 400）：去掉工具后重试一次，退回纯上下文模式。
        tools_unsupported = true;
        let retry_body = cloudmod::strip_tools_for_retry(base_body);
        resp = cloud_chat_send(&state, &url, api_key, &retry_body).await?;
    }
    let status = resp.status().as_u16();
    if status >= 400 {
        let text = resp.text().await.unwrap_or_default();
        return Err(truncate_tool_output(
            &format!("模型返回 {status}: {text}"),
            300,
        ));
    }
    if !streaming {
        let text = resp.text().await.unwrap_or_default();
        let v: Value = serde_json::from_str(&text).map_err(|e| {
            nx_errp(
                "CMD_MODEL_RESPONSE_INVALID",
                &[("e", e.to_string())],
                format!("解析模型响应失败: {e}"),
            )
        })?;
        if let Some(err) = sse_inband_error(&v) {
            return Err(nx_errp(
                "CMD_MODEL_RETURNED_ERROR",
                &[("err", err.clone())],
                format!("模型返回错误: {err}"),
            ));
        }
        let (content, tool_calls) = cloudmod::parse_chat_message(&v);
        return Ok(json!({
            "content": content,
            "tool_calls": tool_calls,
            "tools_unsupported": tools_unsupported,
        }));
    }
    // 流式：逐 delta 通过 cloud-ai-delta 事件推给前端，同时按 index 合并 tool_calls 片段。
    use futures_util::StreamExt;
    let mut bytes = resp.bytes_stream();
    let mut acc = cloudmod::ChatStreamAcc::default();
    let mut buf = String::new();
    let mut raw = String::new();
    let mut saw_sse = false;
    let mut sse_error: Option<String> = None;
    while let Some(chunk) = bytes.next().await {
        if sse_error.is_some() {
            break;
        }
        let chunk = chunk.map_err(|e| {
            nx_errp(
                "CMD_MODEL_STREAM_INTERRUPTED",
                &[("e", e.to_string())],
                format!("连接模型失败: 流式响应中断 ({e})"),
            )
        })?;
        let piece = String::from_utf8_lossy(&chunk);
        raw.push_str(&piece);
        buf.push_str(&piece);
        while let Some((pos, sep_len)) = find_sse_separator(&buf) {
            let block = buf[..pos].to_string();
            buf = buf[pos + sep_len..].to_string();
            for line in block.lines() {
                let line = line.strip_prefix("data:").unwrap_or(line).trim();
                if line.is_empty() || line == "[DONE]" {
                    continue;
                }
                if let Ok(v) = serde_json::from_str::<Value>(line) {
                    saw_sse = true;
                    if let Some(err) = sse_inband_error(&v) {
                        sse_error = Some(err);
                        break;
                    }
                    let delta = acc.apply(&v);
                    if !delta.is_empty() && !req_id.is_empty() {
                        let _ = app.emit(
                            "cloud-ai-delta",
                            json!({"request_id": req_id, "delta": delta}),
                        );
                    }
                }
            }
            if sse_error.is_some() {
                break;
            }
        }
    }
    if let Some(err) = sse_error {
        return Err(nx_errp(
            "CMD_MODEL_RETURNED_ERROR",
            &[("err", err.clone())],
            format!("模型返回错误: {err}"),
        ));
    }
    if !saw_sse {
        // 供应商忽略 stream，直接返回完整 JSON：按非流式解析并补发一次 delta。
        if let Ok(v) = serde_json::from_str::<Value>(raw.trim()) {
            if let Some(err) = sse_inband_error(&v) {
                return Err(nx_errp(
                    "CMD_MODEL_RETURNED_ERROR",
                    &[("err", err.clone())],
                    format!("模型返回错误: {err}"),
                ));
            }
            let (content, tool_calls) = cloudmod::parse_chat_message(&v);
            if !content.is_empty() && !req_id.is_empty() {
                let _ = app.emit(
                    "cloud-ai-delta",
                    json!({"request_id": req_id, "delta": content}),
                );
            }
            return Ok(json!({
                "content": content,
                "tool_calls": tool_calls,
                "tools_unsupported": tools_unsupported,
            }));
        }
    }
    let tool_calls = acc.tool_calls();
    Ok(json!({
        "content": acc.content,
        "tool_calls": tool_calls,
        "tools_unsupported": tools_unsupported,
    }))
}

/// 向 OpenAI 兼容的 chat/completions 端点发起一次请求，返回原始响应（流式/非流式由调用方读取）。
async fn cloud_chat_send(
    state: &State<'_, Arc<AppState>>,
    url: &str,
    api_key: &str,
    body: &Value,
) -> Result<reqwest::Response, String> {
    state
        .http
        .post(url)
        .header("Authorization", format!("Bearer {api_key}"))
        .json(body)
        .send()
        .await
        .map_err(|e| {
            nx_errp(
                "CMD_MODEL_CONNECT_FAILED",
                &[("e", e.to_string())],
                format!("连接模型服务失败: {e}"),
            )
        })
}

// ---------------------------------------------------------------------------
// 工具展示 / 系统
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn util_schema_mermaid(payload: Value) -> Result<String, String> {
    Ok(tool_display::schema_mermaid(&payload)
        .map(|(mmd, _)| mmd)
        .unwrap_or_default())
}

#[tauri::command]
pub fn util_search_markdown(payload: Value) -> Result<String, String> {
    Ok(tool_display::search_results_markdown(&payload).unwrap_or_default())
}

#[tauri::command]
pub fn util_open_url(app: AppHandle, url: String) -> Result<Value, String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(&url, None::<&str>)
        .map_err(|e| e.to_string())?;
    Ok(json!({"success": true}))
}

#[tauri::command]
pub fn util_open_file(app: AppHandle, path: String) -> Result<Value, String> {
    use tauri_plugin_opener::OpenerExt;
    let p = std::path::Path::new(&path);
    if !p.exists() {
        return Ok(
            json!({"success": false, "msg": nx_errp("CMD_FILE_NOT_FOUND", &[("path", path.clone())], format!("文件不存在: {}", path))}),
        );
    }
    app.opener()
        .open_path(&path, None::<&str>)
        .map_err(|e| e.to_string())?;
    Ok(json!({"success": true}))
}

#[tauri::command]
pub fn util_save_text(path: String, content: String) -> Result<Value, String> {
    if let Some(parent) = std::path::Path::new(&path).parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, content.as_bytes()).map_err(|e| {
        nx_errp(
            "CMD_SAVE_FILE_FAILED",
            &[("e", e.to_string())],
            format!("保存失败: {e}"),
        )
    })?;
    Ok(json!({"success": true}))
}

/// 应用信息（关于页展示版本号与技术栈）。
///
/// 版本号来自 `core::version_meta`，是全局唯一来源：关于页、状态弹窗、
/// 更新检查都读它，不再各自写死。
#[tauri::command]
pub fn app_info() -> Result<Value, String> {
    Ok(json!({
        "version": crate::core::version_meta::VERSION,
        "version_label": crate::core::version_meta::label(),
        "name": "Nexus",
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "cache_dir": crate::core::paths::cache_dir().to_string_lossy().to_string(),
        "log_dir": crate::core::logging::logs_dir().to_string_lossy().to_string(),
    }))
}

/// 注册/更新 Power BI 外部工具入口（设置页可手动触发，修复 Desktop 未识别的情况）。
#[tauri::command]
pub fn pbitool_register() -> Result<Value, String> {
    match crate::core::pbitool::register() {
        Ok(true) => Ok(json!({"success": true, "updated": true,
            "dir": crate::core::pbitool::external_tools_dir()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default()})),
        Ok(false) => Ok(json!({"success": true, "updated": false,
            "dir": crate::core::pbitool::external_tools_dir()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default()})),
        Err(e) => Err(e),
    }
}

/// 移除 Power BI 外部工具入口。
#[tauri::command]
pub fn pbitool_unregister() -> Result<Value, String> {
    crate::core::pbitool::unregister().map(|removed| json!({"success": true, "removed": removed}))
}

// ---------------------------------------------------------------------------
// 日志与诊断（错误弹窗的复制/导出依赖这些命令）
// ---------------------------------------------------------------------------

/// 读取最近日志尾部若干行，供错误弹窗展示。
#[tauri::command]
pub fn log_tail(lines: Option<usize>) -> Result<Value, String> {
    Ok(logging::diagnostic_bundle(lines.unwrap_or(120)))
}

/// 把最近日志整段导出到用户指定路径（弹窗「导出诊断」）。
#[tauri::command]
pub fn log_export(path: String, lines: Option<usize>) -> Result<Value, String> {
    let bundle = logging::diagnostic_bundle(lines.unwrap_or(2000));
    let header = format!(
        "Nexus 诊断日志\n版本: {}\n导出时间: {}\n日志目录: {}\n{}\n",
        env!("CARGO_PKG_VERSION"),
        chrono::Local::now().format("%Y-%m-%d %H:%M:%S"),
        bundle["log_dir"].as_str().unwrap_or(""),
        "-".repeat(60),
    );
    let body = format!("{header}{}\n", bundle["text"].as_str().unwrap_or(""));
    if let Some(parent) = std::path::Path::new(&path).parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, body.as_bytes()).map_err(|e| {
        nx_errp(
            "CMD_SAVE_FILE_FAILED",
            &[("e", e.to_string())],
            format!("保存失败: {e}"),
        )
    })?;
    logging::info_with("log.export", "诊断日志已导出", &[("path", path.clone())]);
    Ok(json!({"success": true, "path": path}))
}

/// 用系统默认程序打开日志文件（不存在则先创建目录与文件）。
#[tauri::command]
pub fn log_open(app: AppHandle) -> Result<Value, String> {
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let file = logging::log_file_for(&today);
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    if !file.is_file() {
        std::fs::write(&file, b"# Nexus log\n").map_err(|e| e.to_string())?;
    }
    let path = file.to_string_lossy().to_string();
    let _ = app.opener().open_path(&path, None::<&str>);
    Ok(json!({"success": true, "path": path}))
}

/// 写入一条前端日志（前端异常/交互失败也可落到同一文件，便于统一排查）。
#[tauri::command]
pub fn log_write(
    level: String,
    module: String,
    message: String,
    fields: Option<Value>,
) -> Result<Value, String> {
    let mut owned: Vec<(String, String)> = Vec::new();
    if let Some(Value::Object(map)) = fields {
        for (k, v) in map {
            owned.push((
                k,
                match v {
                    Value::String(s) => s,
                    other => other.to_string(),
                },
            ));
        }
    }
    logging::log_event(
        logging::Level::parse(&level),
        &format!("ui.{module}"),
        &message,
        &owned,
    );
    Ok(json!({"success": true}))
}

/// 后端剪贴板兜底：WebView 里 `navigator.clipboard` / `execCommand` 都不可用时，
/// 用 PowerShell `Set-Clipboard` 写入。文本经临时 UTF-8 文件中转，
/// 避免命令行长度限制与引号转义问题（日志可能上万字）。
#[tauri::command]
pub async fn util_copy_text(text: String) -> Result<Value, String> {
    if text.is_empty() {
        return Err(nx_err("CMD_CLIPBOARD_EMPTY", "要复制的内容为空"));
    }
    let tmp = std::env::temp_dir().join(format!("nexus-clip-{}.txt", uuid::Uuid::new_v4()));
    std::fs::write(&tmp, text.as_bytes()).map_err(|e| {
        nx_errp(
            "CMD_TEMP_FILE_WRITE_FAILED",
            &[("e", e.to_string())],
            format!("写临时文件失败: {e}"),
        )
    })?;
    let path = tmp.to_string_lossy().to_string();
    // -STA：剪贴板 API 需要 STA 线程；Windows PowerShell 5.1 默认 STA，pwsh 需显式指定。
    let script = format!(
        "$t = [System.IO.File]::ReadAllText('{}', [System.Text.Encoding]::UTF8)\n\
         Set-Clipboard -Value $t\n\
         [Console]::Out.Write('ok')",
        path.replace('\'', "''")
    );
    let result = xmla::run_powershell(&script).await;
    let _ = std::fs::remove_file(&tmp);
    match result {
        Ok((stdout, stderr)) => {
            if stdout.trim().contains("ok") {
                logging::info_with(
                    "clipboard",
                    "后端剪贴板写入成功",
                    &[("len", text.chars().count().to_string())],
                );
                Ok(json!({"success": true, "transport": "powershell"}))
            } else {
                let msg = nx_errp(
                    "CMD_CLIPBOARD_UNCONFIRMED",
                    &[("stderr", stderr.trim().to_string())],
                    format!("剪贴板写入未确认；stderr: {}", stderr.trim()),
                );
                logging::warn("clipboard", &msg);
                Err(msg)
            }
        }
        Err(e) => {
            logging::error_with("clipboard", "后端剪贴板写入失败", &[("err", e.clone())]);
            Err(e)
        }
    }
}

/// 已安装的 WebView2 Evergreen 运行时版本（取 Application 下带 msedgewebview2.exe 的最高目录）。
fn webview2_version() -> Option<String> {
    let mut roots: Vec<std::path::PathBuf> = Vec::new();
    for key in ["ProgramFiles(x86)", "ProgramFiles"] {
        if let Some(v) = std::env::var_os(key) {
            roots.push(std::path::PathBuf::from(v));
        }
    }
    let mut found: Vec<String> = Vec::new();
    for root in roots {
        let base = root
            .join("Microsoft")
            .join("EdgeWebView")
            .join("Application");
        if let Ok(entries) = std::fs::read_dir(&base) {
            for entry in entries.flatten() {
                if entry.path().join("msedgewebview2.exe").is_file() {
                    found.push(entry.file_name().to_string_lossy().to_string());
                }
            }
        }
    }
    found.sort_by_key(|v| {
        v.split('.')
            .map(|p| p.parse::<u64>().unwrap_or(0))
            .collect::<Vec<_>>()
    });
    found.pop()
}

/// 自检项状态：ok / warn / fail。
fn check_item(key: &str, status: &str, detail: String) -> Value {
    json!({"key": key, "status": status, "detail": detail})
}

#[tauri::command]
pub fn util_self_check(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    let cache_dir = crate::core::paths::cache_dir();
    // 缓存目录可写探测：创建目录 → 写探针文件 → 删除；任一步失败即视为不可写。
    let cache_probe: Result<(), String> = (|| {
        std::fs::create_dir_all(&cache_dir).map_err(|e| e.to_string())?;
        let probe = cache_dir.join(".selfcheck_probe");
        std::fs::write(&probe, b"ok").map_err(|e| e.to_string())?;
        std::fs::remove_file(&probe).map_err(|e| e.to_string())?;
        Ok(())
    })();
    let cache_writable = cache_probe.is_ok();
    let assets_ok = crate::core::paths::assets_dir()
        .join("dax_functions.json")
        .is_file();
    // 与聊天实际取 key 的路径一致：顶层 api_key，或 active_profile_id 对应 profile 的 api_key。
    let model_configured = !cfgmod::get_str(&cfg, "api_key").is_empty()
        || cfg
            .get("model_profiles")
            .and_then(Value::as_array)
            .and_then(|profiles| {
                let active = cfg.get("active_profile_id").and_then(Value::as_str);
                profiles.iter().find(|p| {
                    active
                        .map(|id| p.get("id").and_then(Value::as_str) == Some(id))
                        .unwrap_or(false)
                })
            })
            .and_then(|p| p.get("api_key").and_then(Value::as_str))
            .map(|s| !s.is_empty())
            .unwrap_or(false);
    let asset_count = std::fs::read_dir(crate::core::paths::assets_dir())
        .map(|d| d.count())
        .unwrap_or(0);
    let provider = cfgmod::get_str(&cfg, "provider");
    let provider_label = if provider.is_empty() {
        "未配置模型服务".to_string()
    } else {
        provider.clone()
    };

    // 本地库路径：未配置是「可选未设置」，配置了但目录不存在才是问题。
    let lib_path = cfgmod::get_str(&cfg, "local_lib_path");
    let lib_item = if lib_path.trim().is_empty() {
        check_item(
            "local_lib",
            "warn",
            "未设置本地库路径（可选）；设置 → 通用 → 本地库路径里指定后可用 .daxlib 包。".into(),
        )
    } else if std::path::Path::new(&lib_path).is_dir() {
        check_item("local_lib", "ok", format!("{lib_path}（可访问）"))
    } else {
        check_item(
            "local_lib",
            "fail",
            format!("{lib_path} 不存在或不可访问；在设置里重新选择目录。"),
        )
    };

    // WebView2：应用本身就是 WebView2 渲染，运行到这里说明运行时可用；
    // 仍把版本号读出来，便于反馈问题时核对。
    let wv2_item = match webview2_version() {
        Some(v) => check_item("webview2", "ok", format!("WebView2 运行时 {v}")),
        None => check_item(
            "webview2",
            "warn",
            "未在默认安装目录找到 WebView2 版本（应用仍可运行）；如需重装请下载 Evergreen Runtime。".into(),
        ),
    };

    let items = vec![
        check_item(
            "config",
            if cache_writable { "ok" } else { "fail" },
            match &cache_probe {
                Ok(()) => format!("配置目录可写：{}", cache_dir.to_string_lossy()),
                Err(e) => format!("配置目录不可写（{}）：{e}", cache_dir.to_string_lossy()),
            },
        ),
        wv2_item,
        lib_item,
        check_item(
            "assets",
            if assets_ok { "ok" } else { "fail" },
            if assets_ok {
                format!("界面资源完整（{asset_count} 项）")
            } else {
                format!(
                    "缺少 dax_functions.json（{}）",
                    crate::core::paths::assets_dir().to_string_lossy()
                )
            },
        ),
        check_item(
            "model",
            if model_configured { "ok" } else { "warn" },
            if model_configured {
                format!("模型服务 {provider_label}，密钥已配置")
            } else {
                format!(
                    "模型服务 {provider_label}，尚未填写 API Key；AI 对话与函数市场可用性会受限。"
                )
            },
        ),
        check_item(
            "runtime",
            "ok",
            format!(
                "运行时正常：{} / {}",
                std::env::consts::OS,
                std::env::consts::ARCH
            ),
        ),
    ];
    // 保留 Python 形状的扁平字段（有调用方仍在读），同时给出 items 供前端渲染——
    // 只返回扁平字段时前端归一化得到空数组，表现为「点了没反应」。
    let checks = json!({
        "success": true,
        "items": items,
        "config_loaded": true,
        "cache_dir": cache_dir.to_string_lossy().to_string(),
        "cache_writable": cache_writable,
        "asset_count": asset_count,
        "assets_ok": assets_ok,
        "local_lib_path": lib_path,
        "webview2_version": webview2_version(),
        "model_provider": provider,
        "model_configured": model_configured,
    });
    *state.last_self_check.lock().map_err(|e| e.to_string())? = Some(checks.clone());
    Ok(checks)
}

// ---------------------------------------------------------------------------
// 备份 / 同步（nexus-backup v1 封套兼容）
// ---------------------------------------------------------------------------

fn backup_dir() -> std::path::PathBuf {
    crate::core::paths::cache_dir().join("nexus-backup")
}

#[tauri::command]
pub fn backup_export(
    state: State<'_, Arc<AppState>>,
    path: String,
    passphrase: Option<String>,
    include_secrets: Option<bool>,
    include_conversations: Option<bool>,
) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    let now = chrono::Local::now().timestamp() as f64;
    let bundle = backup::collect_bundle(
        &cfg,
        &crate::core::paths::cache_dir(),
        include_secrets.unwrap_or(false),
        include_conversations.unwrap_or(false),
        now,
    );
    let raw = backup::build_envelope(&bundle, passphrase.as_deref().unwrap_or(""))?;
    if let Some(parent) = std::path::Path::new(&path).parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    crate::core::config::write_json_atomic(
        std::path::Path::new(&path),
        &serde_json::from_slice(&raw).map_err(|e| e.to_string())?,
    )
    .map_err(|e| {
        nx_errp(
            "CMD_BACKUP_WRITE_FAILED",
            &[("e", e.to_string())],
            format!("写入备份失败: {e}"),
        )
    })?;
    Ok(json!({"success": true, "path": path}))
}

#[tauri::command]
pub fn backup_import(
    state: State<'_, Arc<AppState>>,
    path: String,
    passphrase: Option<String>,
    include_secrets: Option<bool>,
) -> Result<Value, String> {
    let raw = std::fs::read(&path).map_err(|e| {
        nx_errp(
            "CMD_BACKUP_READ_FAILED",
            &[("e", e.to_string())],
            format!("读取备份失败: {e}"),
        )
    })?;
    let bundle = backup::read_envelope(&raw, passphrase.as_deref().unwrap_or(""))?;
    let include = include_secrets.unwrap_or(false);
    let mut cfg = state.snapshot_config();
    backup::apply_bundle(&mut cfg, &bundle, include)?;
    cfgmod::save_config(&cfg).map_err(|e| e.to_string())?;
    if let Some(files) = bundle
        .get("parts")
        .and_then(|p| p.get("conversations"))
        .and_then(|c| c.get("data"))
        .and_then(|d| d.get("files"))
    {
        backup::write_conversations(&crate::core::paths::cache_dir(), files)?;
    }
    *state.config.lock().map_err(|e| e.to_string())? = cfg;
    if let Ok(mut clients) = state.chat_clients.lock() {
        clients.clear();
    }
    Ok(json!({"success": true}))
}

fn do_backup_now(state: &AppState, passphrase: Option<&str>) -> Result<Value, String> {
    let dir = backup_dir().join("auto-backups");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let cfg = state.snapshot_config();
    let now = chrono::Local::now();
    let stamp = now.format("%Y%m%d-%H%M%S").to_string();
    let name = format!(
        "nexus-{}-{}-auto.json",
        now.format("%Y%m%d"),
        now.format("%H%M%S")
    );
    let bundle = backup::collect_bundle(
        &cfg,
        &crate::core::paths::cache_dir(),
        false,
        true,
        now.timestamp() as f64,
    );
    let raw = backup::build_envelope(&bundle, passphrase.unwrap_or(""))?;
    let value: Value = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
    crate::core::config::write_json_atomic(&dir.join(name), &value).map_err(|e| {
        nx_errp(
            "CMD_BACKUP_WRITE_FAILED",
            &[("e", e.to_string())],
            format!("写入备份失败: {e}"),
        )
    })?;
    Ok(json!({"success": true, "stamp": stamp}))
}

#[tauri::command]
pub fn backup_now(
    state: State<'_, Arc<AppState>>,
    passphrase: Option<String>,
) -> Result<Value, String> {
    do_backup_now(&state, passphrase.as_deref())
}

#[tauri::command]
pub fn backup_list() -> Result<Vec<Value>, String> {
    let dir = backup_dir().join("auto-backups");
    let mut items = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p.extension().and_then(|x| x.to_str()) != Some("json") {
                continue;
            }
            if let Ok(raw) = std::fs::read(&p) {
                match backup::read_envelope(&raw, "") {
                    Ok(bundle) => items.push(json!({
                        "name": p.file_name().unwrap_or_default().to_string_lossy(),
                        "path": p.to_string_lossy(),
                        "created_at": bundle.get("created_at").cloned().unwrap_or(Value::Null),
                    })),
                    Err(_) => continue,
                }
            }
        }
    }
    items.sort_by(|a, b| {
        b.get("created_at")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0)
            .partial_cmp(&a.get("created_at").and_then(|v| v.as_f64()).unwrap_or(0.0))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    Ok(items)
}

#[tauri::command]
pub fn backup_restore(
    state: State<'_, Arc<AppState>>,
    path: String,
    passphrase: Option<String>,
) -> Result<Value, String> {
    // 恢复前先生成 restore 快照，便于撤销
    let _ = do_backup_now(&state, passphrase.as_deref());
    backup_import(state, path, passphrase, Some(false))
}

// ---------------------------------------------------------------------------
// PBIP 项目（TMDL 语义模型 / PBIR 报表）
// ---------------------------------------------------------------------------

/// PBIP 属于实验性功能：开关未开启时拒绝所有 PBIP 命令。
fn require_pbip_experimental(cfg: &cfgmod::Config) -> Result<(), String> {
    if cfgmod::pbip_experimental_enabled(cfg) {
        Ok(())
    } else {
        Err(nx_err(
            "CMD_PBIP_DISABLED",
            "PBIP 属于实验性功能，请先在设置中开启 PBIP 实验性功能后再使用。",
        ))
    }
}

#[tauri::command]
pub fn pbip_info(state: State<'_, Arc<AppState>>, path: String) -> Result<Value, String> {
    require_pbip_experimental(&state.snapshot_config())?;
    Ok(pbip::report_info(&path))
}

#[tauri::command]
pub fn pbip_scan(state: State<'_, Arc<AppState>>, path: String) -> Result<Value, String> {
    require_pbip_experimental(&state.snapshot_config())?;
    Ok(pbip::scan_pbip_project(&path))
}

#[tauri::command]
pub fn pbip_tmdl_list(state: State<'_, Arc<AppState>>, path: String) -> Result<Value, String> {
    require_pbip_experimental(&state.snapshot_config())?;
    Ok(pbip::list_tmdl_files(&path))
}

#[tauri::command]
pub fn pbip_tmdl_read(
    state: State<'_, Arc<AppState>>,
    path: String,
    relative: String,
) -> Result<Value, String> {
    require_pbip_experimental(&state.snapshot_config())?;
    Ok(pbip::read_tmdl_file(&path, &relative))
}

#[tauri::command]
pub fn pbip_tmdl_write(
    state: State<'_, Arc<AppState>>,
    path: String,
    relative: String,
    content: String,
) -> Result<Value, String> {
    require_pbip_experimental(&state.snapshot_config())?;
    Ok(pbip::write_tmdl_file(&path, &relative, &content))
}

#[tauri::command]
pub fn pbip_pages(state: State<'_, Arc<AppState>>, path: String) -> Result<Value, String> {
    require_pbip_experimental(&state.snapshot_config())?;
    Ok(pbip::list_report_pages(&path))
}

#[tauri::command]
pub fn pbip_visuals(
    state: State<'_, Arc<AppState>>,
    path: String,
    page: String,
) -> Result<Value, String> {
    require_pbip_experimental(&state.snapshot_config())?;
    Ok(pbip::list_page_visuals(&path, &page))
}

#[tauri::command]
pub fn pbip_theme_apply(
    state: State<'_, Arc<AppState>>,
    theme_json: Option<String>,
    theme_name: Option<String>,
    file_name: Option<String>,
    base_theme_json: Option<String>,
    apply_report_settings: Option<bool>,
) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    require_pbip_experimental(&cfg)?;
    let path = cfg.get("pbip_path").and_then(|v| v.as_str()).unwrap_or("");
    if path.is_empty() {
        return Ok(
            json!({"success": false, "error": nx_err("CMD_PBIP_NO_PATH", "未配置 PBIP 路径")}),
        );
    }
    Ok(pbip::apply_report_theme(
        path,
        theme_json.as_deref(),
        theme_name.as_deref(),
        file_name.as_deref(),
        base_theme_json.as_deref(),
        apply_report_settings.unwrap_or(true),
    ))
}

#[tauri::command]
pub fn pbip_measure_add(
    state: State<'_, Arc<AppState>>,
    table: String,
    name: String,
    expr: String,
    desc: Option<String>,
    display_folder: Option<String>,
    format_string: Option<String>,
    is_hidden: Option<bool>,
    force_update: Option<bool>,
) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    require_pbip_experimental(&cfg)?;
    let path = cfg.get("pbip_path").and_then(|v| v.as_str()).unwrap_or("");
    Ok(pbip::add_measure(
        path,
        &table,
        &name,
        &expr,
        desc.as_deref(),
        display_folder.as_deref(),
        format_string.as_deref(),
        is_hidden,
        force_update.unwrap_or(false),
    ))
}

#[tauri::command]
pub fn pbip_measure_update(
    state: State<'_, Arc<AppState>>,
    table: String,
    item_type: String,
    old_name: String,
    new_name: String,
    expr: String,
    desc: Option<String>,
    format_string: Option<String>,
    display_folder: Option<String>,
) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    require_pbip_experimental(&cfg)?;
    let path = cfg.get("pbip_path").and_then(|v| v.as_str()).unwrap_or("");
    Ok(pbip::update_measure(
        path,
        &table,
        &item_type,
        &old_name,
        &new_name,
        &expr,
        desc.as_deref(),
        format_string.as_deref(),
        display_folder.as_deref(),
    ))
}

#[tauri::command]
pub fn pbip_measure_delete(
    state: State<'_, Arc<AppState>>,
    table: String,
    name: String,
) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    require_pbip_experimental(&cfg)?;
    let path = cfg.get("pbip_path").and_then(|v| v.as_str()).unwrap_or("");
    Ok(pbip::delete_measure(path, &table, &name))
}

#[tauri::command]
pub fn pbip_measure_batch_delete(
    state: State<'_, Arc<AppState>>,
    measures: Vec<Value>,
) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    require_pbip_experimental(&cfg)?;
    let path = cfg.get("pbip_path").and_then(|v| v.as_str()).unwrap_or("");
    Ok(pbip::batch_delete_measures(path, &measures))
}

#[tauri::command]
pub fn pbip_measure_folder(
    state: State<'_, Arc<AppState>>,
    measures: Vec<Value>,
    target_table: String,
    target_folder: String,
) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    require_pbip_experimental(&cfg)?;
    let path = cfg.get("pbip_path").and_then(|v| v.as_str()).unwrap_or("");
    Ok(pbip::set_measures_folder(
        path,
        &measures,
        &target_table,
        &target_folder,
    ))
}

#[tauri::command]
pub fn pbip_measure_lineage(
    state: State<'_, Arc<AppState>>,
    table: String,
    measure: String,
    include_columns: Option<bool>,
) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    require_pbip_experimental(&cfg)?;
    let path = cfg.get("pbip_path").and_then(|v| v.as_str()).unwrap_or("");
    Ok(pbip::get_measure_lineage(
        path,
        &table,
        &measure,
        include_columns.unwrap_or(true),
    ))
}

/// 现代血缘：单个度量值的依赖/被引用子图 + Mermaid（双向 BFS）。
#[tauri::command]
pub fn pbip_measure_lineage_mermaid(
    state: State<'_, Arc<AppState>>,
    measure: String,
    depth: Option<usize>,
    direction: Option<String>,
    include_columns: Option<bool>,
) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    require_pbip_experimental(&cfg)?;
    let path = cfg.get("pbip_path").and_then(|v| v.as_str()).unwrap_or("");
    Ok(pbip::measure_lineage_mermaid(
        path,
        &measure,
        depth.unwrap_or(2),
        direction.as_deref().unwrap_or("both"),
        include_columns.unwrap_or(true),
    ))
}

/// 现代血缘：全量度量值依赖图 + Mermaid。
#[tauri::command]
pub fn pbip_all_measures_lineage(
    state: State<'_, Arc<AppState>>,
    include_columns: Option<bool>,
) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    require_pbip_experimental(&cfg)?;
    let path = cfg.get("pbip_path").and_then(|v| v.as_str()).unwrap_or("");
    Ok(pbip::all_measures_lineage_mermaid(
        path,
        include_columns.unwrap_or(true),
    ))
}

/// 现代血缘：查询哪些度量值依赖于某张表的某列/度量值。
#[tauri::command]
pub fn pbip_measure_lineage_dependents(
    state: State<'_, Arc<AppState>>,
    table: String,
    measure: String,
) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    require_pbip_experimental(&cfg)?;
    let path = cfg.get("pbip_path").and_then(|v| v.as_str()).unwrap_or("");
    Ok(pbip::measure_lineage_dependents(path, &table, &measure))
}

// ---------------------------------------------------------------------------
// 技能包（Skills）
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn skill_list(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    Ok(json!({"success": true, "skills": skills::list(&state.snapshot_config())}))
}

#[tauri::command]
pub fn skill_import(state: State<'_, Arc<AppState>>, path: String) -> Result<Value, String> {
    let bytes = std::fs::read(&path).map_err(|e| {
        nx_errp(
            "CMD_SKILL_PACKAGE_READ_FAILED",
            &[("e", e.to_string())],
            format!("读取技能包失败: {e}"),
        )
    })?;
    let mut guard = state.config.lock().map_err(|e| e.to_string())?;
    Ok(skills::import(&bytes, &mut guard))
}

#[tauri::command]
pub fn skill_delete(state: State<'_, Arc<AppState>>, id: String) -> Result<Value, String> {
    let mut guard = state.config.lock().map_err(|e| e.to_string())?;
    Ok(skills::delete(&id, &mut guard))
}

#[tauri::command]
pub fn skill_resolve(state: State<'_, Arc<AppState>>, command: String) -> Result<Value, String> {
    Ok(json!({"skill": skills::resolve(&command, &state.snapshot_config())}))
}

#[tauri::command]
pub fn skill_prompt(id: String) -> Result<Value, String> {
    Ok(json!({"prompt": skills::read_prompt(&id)}))
}

#[tauri::command]
pub fn skill_build_block(ids: Vec<String>) -> Result<Value, String> {
    Ok(json!({"block": skills::build_system_block(&ids)}))
}

// ---------------------------------------------------------------------------
// 本地函数库（.daxlib）
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn lib_packages(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    Ok(local_lib::list_packages(&state.snapshot_config()))
}

#[tauri::command]
pub fn lib_read(state: State<'_, Arc<AppState>>, id: String) -> Result<Value, String> {
    Ok(local_lib::read_package(&state.snapshot_config(), &id))
}

#[tauri::command]
pub fn lib_save_function(
    state: State<'_, Arc<AppState>>,
    id: String,
    name: String,
    code: String,
) -> Result<Value, String> {
    Ok(local_lib::save_function(
        &state.snapshot_config(),
        &id,
        &name,
        &code,
    ))
}

#[tauri::command]
pub fn lib_delete_function(
    state: State<'_, Arc<AppState>>,
    id: String,
    name: String,
) -> Result<Value, String> {
    Ok(local_lib::delete_function(
        &state.snapshot_config(),
        &id,
        &name,
    ))
}

#[tauri::command]
pub fn lib_save_code(
    state: State<'_, Arc<AppState>>,
    id: String,
    code: String,
) -> Result<Value, String> {
    Ok(local_lib::save_package_functions(
        &state.snapshot_config(),
        &id,
        &code,
    ))
}

#[tauri::command]
pub fn lib_market_tree() -> Result<Value, String> {
    Ok(local_lib::market_tree())
}

#[tauri::command]
pub fn lib_market_package(id: String, version: String) -> Result<Value, String> {
    Ok(local_lib::market_package(&id, &version))
}

#[tauri::command]
pub fn lib_install(
    state: State<'_, Arc<AppState>>,
    id: String,
    version: String,
) -> Result<Value, String> {
    Ok(local_lib::install_from_market(
        &state.snapshot_config(),
        &id,
        &version,
    ))
}

#[tauri::command]
pub fn lib_import(
    state: State<'_, Arc<AppState>>,
    path: String,
    overwrite: Option<bool>,
) -> Result<Value, String> {
    let bytes = std::fs::read(&path).map_err(|e| {
        nx_errp(
            "CMD_LIB_PACKAGE_READ_FAILED",
            &[("e", e.to_string())],
            format!("读取函数库包失败: {e}"),
        )
    })?;
    Ok(local_lib::import_daxlib(
        &state.snapshot_config(),
        &bytes,
        overwrite.unwrap_or(false),
    ))
}

#[tauri::command]
pub fn lib_export(
    state: State<'_, Arc<AppState>>,
    id: String,
    out_path: String,
) -> Result<Value, String> {
    Ok(local_lib::export_daxlib(
        &state.snapshot_config(),
        &id,
        &out_path,
    ))
}

// ---------------------------------------------------------------------------
// 联网搜索与网页抓取
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn web_search(state: State<'_, Arc<AppState>>, query: String) -> Result<Value, String> {
    let client = state.http.clone();
    Ok(web_search::search(&client, &state.snapshot_config(), &query).await)
}

#[tauri::command]
pub async fn web_fetch(
    state: State<'_, Arc<AppState>>,
    url: String,
    offset: Option<usize>,
) -> Result<Value, String> {
    let client = state.http.clone();
    Ok(web_search::fetch(&client, &state.snapshot_config(), &url, offset.unwrap_or(0)).await)
}

#[tauri::command]
pub async fn web_test(
    state: State<'_, Arc<AppState>>,
    query: Option<String>,
) -> Result<Value, String> {
    let client = state.http.clone();
    let q = query
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "DAX measure".to_string());
    let result = web_search::search(&client, &state.snapshot_config(), &q).await;
    let count = result
        .get("results")
        .and_then(|v| v.as_array())
        .map(|a| a.len())
        .unwrap_or(0);
    Ok(
        json!({"success": count > 0, "count": count, "note": result.get("note").cloned().unwrap_or(Value::Null)}),
    )
}

// ---------------------------------------------------------------------------
// Agnes AI
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn agnes_test(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    agnes::test(&state.http, &state.snapshot_config()).await
}

#[tauri::command]
pub async fn agnes_chat(
    state: State<'_, Arc<AppState>>,
    prompt: String,
    system: Option<String>,
) -> Result<String, String> {
    agnes::chat_text(
        &state.http,
        &state.snapshot_config(),
        &prompt,
        system.as_deref(),
        120,
    )
    .await
}

#[tauri::command]
pub async fn agnes_image(
    state: State<'_, Arc<AppState>>,
    prompt: String,
    reference: Option<String>,
    size: Option<String>,
) -> Result<String, String> {
    agnes::generate_image(
        &state.http,
        &state.snapshot_config(),
        &prompt,
        reference.as_deref(),
        size.as_deref().unwrap_or("1024x768"),
    )
    .await
}

#[tauri::command]
pub async fn agnes_understand(
    state: State<'_, Arc<AppState>>,
    image_url: String,
    question: Option<String>,
) -> Result<String, String> {
    agnes::understand_image_url(
        &state.http,
        &state.snapshot_config(),
        &image_url,
        question.as_deref().unwrap_or("请详细描述这张图片的内容。"),
        25,
    )
    .await
}

#[tauri::command]
pub async fn agnes_understand_local(
    state: State<'_, Arc<AppState>>,
    path: String,
    question: Option<String>,
) -> Result<String, String> {
    agnes::understand_local_image(
        &state.http,
        &state.snapshot_config(),
        &path,
        question.as_deref().unwrap_or("请详细描述这张图片的内容。"),
    )
    .await
}

// ---------------------------------------------------------------------------
// 远程内容：仪表盘 / 文章 / 关于
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn remote_dashboard(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    let mut url = cfgmod::get_str(&cfg, "dashboard_url");
    if url.is_empty() {
        url = cfgmod::remote_content_url("dashboard.json");
    }
    Ok(remote::fetch_dashboard(&state.http, &url).await)
}

#[tauri::command]
pub async fn remote_articles(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    let mut url = cfgmod::get_str(&cfg, "articles_url");
    if url.is_empty() {
        url = cfgmod::remote_content_url("articles.json");
    }
    Ok(remote::fetch_articles(&state.http, &url).await)
}

#[tauri::command]
pub async fn remote_about(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    let mut url = cfgmod::get_str(&cfg, "about_url");
    if url.is_empty() {
        url = cfgmod::remote_content_url("about.json");
    }
    Ok(remote::fetch_about(&state.http, &url).await)
}

#[tauri::command]
pub fn remote_dashboard_status(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    Ok(state
        .snapshot_config()
        .get("dashboard_status")
        .cloned()
        .unwrap_or_else(|| json!({})))
}

#[tauri::command]
pub fn remote_dashboard_mark(
    state: State<'_, Arc<AppState>>,
    id: String,
    ts: Value,
) -> Result<Value, String> {
    let mut cfg = state.config.lock().map_err(|e| e.to_string())?;
    let status = cfg.entry("dashboard_status").or_insert_with(|| json!({}));
    if let Some(obj) = status.as_object_mut() {
        obj.insert(id, ts);
    }
    cfgmod::save_config(&cfg).map_err(|e| {
        nx_errp(
            "CMD_SAVE_CONFIG",
            &[("e", e.to_string())],
            format!("保存配置失败: {e}"),
        )
    })?;
    Ok(json!({"success": true}))
}

#[tauri::command]
pub fn remote_about_status(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    Ok(json!(state
        .snapshot_config()
        .get("about_last_version")
        .and_then(|v| v.as_i64())
        .unwrap_or(0)))
}

#[tauri::command]
pub fn remote_about_mark(state: State<'_, Arc<AppState>>, version: i64) -> Result<Value, String> {
    let mut cfg = state.config.lock().map_err(|e| e.to_string())?;
    cfg.insert("about_last_version".into(), json!(version));
    cfgmod::save_config(&cfg).map_err(|e| {
        nx_errp(
            "CMD_SAVE_CONFIG",
            &[("e", e.to_string())],
            format!("保存配置失败: {e}"),
        )
    })?;
    Ok(json!({"success": true}))
}

// ---------------------------------------------------------------------------
// HTML 图表主题（离线子集）
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn html_themes() -> Result<Value, String> {
    Ok(json!({"themes": html_charts::themes_json(), "help": html_charts::list_html_themes()}))
}

#[tauri::command]
pub fn html_theme_preview(theme: String) -> Result<Value, String> {
    let key = html_charts::theme_class(&theme);
    Ok(json!({
        "key": html_charts::theme_class(&theme).trim_start_matches("hc-t-"),
        "label": html_charts::theme_label(&theme),
        "mode": html_charts::theme_mode(&theme),
        "css": html_charts::style_html(&theme),
        "dax": html_charts::build_theme_dax(&theme),
        "scope": key,
    }))
}

// ---------------------------------------------------------------------------
// Token 用量
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn token_info(state: State<'_, Arc<AppState>>, session_id: String) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    let ctx = cfgmod::get_i64(&cfg, "context_window", 0);
    let ratio = cfgmod::get_f64(&cfg, "auto_compact_ratio", 0.8);
    let usage = {
        let mut map = state.token_usage.lock().map_err(|e| e.to_string())?;
        if !map.contains_key(&session_id) {
            let loaded = token_usage::load(&session_id);
            map.insert(session_id.clone(), loaded);
        }
        map.get(&session_id)
            .cloned()
            .unwrap_or_else(token_usage::empty)
    };
    let model = usage.get("model").and_then(|v| v.as_str()).unwrap_or("");
    let mut report = pricing::usage_report(&usage, model, ctx, ratio);
    report["calls"] = usage.get("calls").cloned().unwrap_or_else(|| json!({}));
    Ok(report)
}

#[tauri::command]
pub fn token_reset(state: State<'_, Arc<AppState>>, session_id: String) -> Result<Value, String> {
    let mut usage = token_usage::empty();
    usage["calls"] = json!({});
    {
        let mut map = state.token_usage.lock().map_err(|e| e.to_string())?;
        map.insert(session_id.clone(), usage.clone());
    }
    history::save_token_usage(&session_id, usage).map_err(|e| {
        nx_errp(
            "CMD_RESET_USAGE_FAILED",
            &[("e", e.to_string())],
            format!("重置用量失败: {e}"),
        )
    })?;
    Ok(json!({"success": true}))
}

// ---------------------------------------------------------------------------
// 实时模型（XMLA-over-HTTP）
// ---------------------------------------------------------------------------

/// 扫描本地 Power BI Desktop 实例（端口 / 报表名 / PID），供左下角连接区使用。
/// 启动时自检 .NET 8 / hostfxr / 托管桥接是否可用，供前端提示安装运行时。
///
/// 两个命令都可能做重活（CoreCLR 初始化、TRC 缺名称时的 PowerShell/WMI 枚举），
/// 仍必须 `async` + `spawn_blocking`：同步 `#[tauri::command]` 在 Windows 上直接跑在
/// WebView2 的 UI 线程里，会把整个窗口卡死到扫描结束。WMI 已改为按需触发，
/// 但文件系统扫描与降权环境的兜底枚举不能占用 UI 线程。
#[tauri::command]
pub async fn dotnet_status() -> Result<Value, String> {
    tokio::task::spawn_blocking(crate::core::native_dotnet::dotnet_status)
        .await
        .map_err(|e| {
            nx_errp(
                "CMD_DOTNET_STATUS_TASK_FAILED",
                &[("e", e.to_string())],
                format!("dotnet_status 任务异常：{e}"),
            )
        })
}

#[tauri::command]
pub async fn scan_ports() -> Result<Value, String> {
    let list = tokio::task::spawn_blocking(pbi_ports::scan_ports)
        .await
        .map_err(|e| {
            nx_errp(
                "CMD_SCAN_PORTS_TASK_FAILED",
                &[("e", e.to_string())],
                format!("scan_ports 任务异常：{e}"),
            )
        })?;
    Ok(json!({"success": true, "instances": list}))
}

#[tauri::command]
pub async fn xmla_catalogs(port: u16) -> Result<Value, String> {
    xmla::catalogs(port).await
}

#[tauri::command]
pub async fn xmla_connect(state: State<'_, Arc<AppState>>, port: u16) -> Result<Value, String> {
    use crate::core::{logging, pbi_diag};
    const MOD: &str = "pbi.connect";
    let started = std::time::Instant::now();

    if port == 0 {
        let detail = pbi_diag::build_failure("端口号无效（0）", port);
        logging::error_with(MOD, "连接参数无效", &[("port", port.to_string())]);
        return Err(serde_json::to_string(&detail).unwrap_or_else(|_| "端口号无效".into()));
    }
    logging::info_with(MOD, "开始连接", &[("port", port.to_string())]);

    // HTTP XMLA 只服务于云端/远程 AS；本地 PBI Desktop 仅开放 MSOLAP TCP。
    // http_xmla_reachable 是 300ms 空 SOAP 探测且按端口永久缓存（OnceLock），
    // 判定为本地实例后直接走 ADOMD，跳过注定失败的 3s timeout(catalogs()) 空转；
    // 云端/远程 AS 仍完整保留原来的 HTTP XMLA + 3s 超时分支。
    let http_started = std::time::Instant::now();
    let (http_db, http_reason) = if crate::core::tom_write::http_xmla_reachable(port).await {
        let http_probe =
            tokio::time::timeout(std::time::Duration::from_secs(3), xmla::catalogs(port)).await;
        let db = http_probe
            .as_ref()
            .ok()
            .and_then(|res| res.as_ref().ok())
            .and_then(|info| {
                info.get("catalogs")
                    .and_then(|v| v.get(0))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
            });
        let reason = match &http_probe {
            Err(_) => "超时(3s)".to_string(),
            Ok(Err(e)) => e.clone(),
            Ok(Ok(_)) => "(无结果)".to_string(),
        };
        (db, reason)
    } else {
        (None, "本地 MSOLAP TCP 端口，跳过 HTTP 探测".to_string())
    };
    logging::info_with(
        MOD,
        if http_db.is_some() {
            "HTTP XMLA 可用"
        } else {
            "HTTP XMLA 不可用，降级 ADOMD"
        },
        &[
            ("port", port.to_string()),
            ("elapsed_ms", http_started.elapsed().as_millis().to_string()),
            ("reason", http_reason),
        ],
    );

    if let Some(db) = http_db {
        let msg = format!("已连接: {db}");
        logging::info_with(
            MOD,
            "连接成功",
            &[
                ("port", port.to_string()),
                ("transport", "xmla-http".into()),
                ("catalog", db.clone()),
                ("elapsed_ms", started.elapsed().as_millis().to_string()),
            ],
        );
        xmla::remember_catalog(port, &db);
        *state.pbi.lock().map_err(|e| e.to_string())? =
            Some(json!({"port": port, "catalog": db, "transport": "xmla-http"}));
        return Ok(
            json!({"success": true, "port": port, "database": db, "msg": msg,
                         "transport": "xmla-http"}),
        );
    }

    // 降级：进程内 .NET/ADOMD（主），PowerShell 仅作运行时不可用时的兜底。
    // call_native 是阻塞 FFI（首次调用还要加载 ADOMD 程序集并 JIT，可能耗时 1~2 秒），
    // 放进 spawn_blocking，避免占住 tokio worker 让其它异步命令排队。
    let native_payload = json!({
        "op": "adomd.query",
        "port": port,
        "query": "SELECT [CATALOG_NAME] FROM $SYSTEM.DBSCHEMA_CATALOGS",
        "catalog": "",
        "topN": 1,
    });
    let native = match tokio::task::spawn_blocking(move || {
        crate::core::native_dotnet::call_native(&native_payload)
    })
    .await
    {
        Ok(r) => r,
        Err(e) => Err(nx_errp(
            "CMD_ADOMD_QUERY_TASK_FAILED",
            &[("e", e.to_string())],
            format!("ADOMD 查询任务异常：{e}"),
        )),
    };
    let adomd = match native {
        Ok(v) => Ok(v),
        Err(e) => {
            let native_ok =
                tokio::task::spawn_blocking(crate::core::native_dotnet::native_available)
                    .await
                    .unwrap_or(false);
            if native_ok {
                Err(e)
            } else {
                xmla::execute_via_adomd_powershell(
                    port,
                    "SELECT [CATALOG_NAME] FROM $SYSTEM.DBSCHEMA_CATALOGS",
                    "",
                    1,
                )
                .await
            }
        }
    };

    match adomd {
        Ok(result) => {
            let db = result
                .get("data")
                .and_then(Value::as_array)
                .and_then(|rows| rows.first())
                .and_then(|row| {
                    row.get("CATALOG_NAME")
                        .or_else(|| row.get("CatalogName"))
                        .or_else(|| row.get("catalog_name"))
                })
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if db.is_empty() {
                let raw = "已连通 MSOLAP，但未发现任何数据库（可能是空实例或 thin report）";
                let detail = pbi_diag::build_failure(raw, port);
                logging::error_with(
                    MOD,
                    "连接失败：没有可用数据库",
                    &[
                        ("port", port.to_string()),
                        ("elapsed_ms", started.elapsed().as_millis().to_string()),
                    ],
                );
                return Err(serde_json::to_string(&detail).unwrap_or_else(|_| raw.to_string()));
            }
            logging::info_with(
                MOD,
                "连接成功",
                &[
                    ("port", port.to_string()),
                    (
                        "transport",
                        result
                            .get("transport")
                            .and_then(Value::as_str)
                            .unwrap_or("adomd")
                            .to_string(),
                    ),
                    ("catalog", db.clone()),
                    ("elapsed_ms", started.elapsed().as_millis().to_string()),
                ],
            );
            let transport = result
                .get("transport")
                .and_then(Value::as_str)
                .unwrap_or("adomd")
                .to_string();
            xmla::remember_catalog(port, &db);
            *state.pbi.lock().map_err(|e| e.to_string())? =
                Some(json!({"port": port, "catalog": db, "transport": transport}));
            // TOM 预热改为后台运行：连接已经成功，不应被 ~400ms 的 connect_tom
            // 断连/重连阻塞，更不应因预热报错让整个连接失败。ensure_tom 按端口
            // 复用托管连接（同端口直接返回），因此与后续工具调用不产生竞态；
            // 运行时不可用时预热失败被忽略，原有 PowerShell 降级路径仍保留。
            tokio::spawn(async move {
                let _ = tokio::task::spawn_blocking(move || {
                    crate::core::native_dotnet::ensure_tom(port)
                })
                .await;
            });
            Ok(json!({"success": true, "port": port, "database": db,
                      "msg": format!("已连接: {db}"), "transport": transport}))
        }
        Err(raw) => {
            xmla::forget_catalog(port);
            let elapsed = started.elapsed().as_millis();
            let detail = pbi_diag::build_failure(&raw, port);
            logging::error_with(
                MOD,
                "连接失败",
                &[
                    ("port", port.to_string()),
                    ("elapsed_ms", elapsed.to_string()),
                    ("err", raw.clone()),
                    (
                        "integrity",
                        detail["environment"]["process_integrity"]
                            .as_str()
                            .unwrap_or("未知")
                            .to_string(),
                    ),
                    (
                        "exe_dir_integrity",
                        detail["environment"]["exe_dir_integrity"]
                            .as_str()
                            .unwrap_or("未知")
                            .to_string(),
                    ),
                    (
                        "exe",
                        detail["environment"]["exe"]
                            .as_str()
                            .unwrap_or("")
                            .to_string(),
                    ),
                ],
            );
            // 把结构化详情序列化进错误串：Tauri 只传 String，前端解析后弹窗展示。
            Err(serde_json::to_string(&detail).unwrap_or_else(|_| raw))
        }
    }
}

#[tauri::command]
pub async fn xmla_dax(
    port: u16,
    query: String,
    catalog: String,
    top_n: Option<usize>,
) -> Result<Value, String> {
    xmla::execute(port, &query, &catalog, top_n.unwrap_or(100)).await
}

#[tauri::command]
pub async fn xmla_column_values(
    port: u16,
    table: String,
    column: String,
    catalog: String,
    top_n: Option<usize>,
) -> Result<Value, String> {
    xmla::column_values(port, &table, &column, &catalog, top_n.unwrap_or(50)).await
}

// ---------------------------------------------------------------------------
// 远端同步通道
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn sync_status() -> Result<Value, String> {
    Ok(syncmod::status())
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn sync_configure(
    kind: String,
    target: String,
    username: String,
    password: String,
    token: String,
    branch: String,
    path: String,
    passphrase: String,
    include_secrets: bool,
    include_conversations: bool,
    auto_enabled: bool,
    auto_minutes: i64,
    follow_server: bool,
) -> Result<Value, String> {
    syncmod::configure(
        &kind,
        &target,
        &username,
        &password,
        &token,
        &branch,
        &path,
        &passphrase,
        include_secrets,
        include_conversations,
        auto_enabled,
        auto_minutes,
        follow_server,
    )
}

/// 写入 S3 / Gist 专用配置字段（endpoint/bucket/region/keys 或 gist_id/filename），并设为 active。
#[tauri::command]
pub fn sync_configure_fields(kind: String, fields: Value) -> Result<Value, String> {
    syncmod::configure_fields(&kind, &fields)
}

#[tauri::command]
pub async fn sync_now(
    state: State<'_, Arc<AppState>>,
    passphrase: String,
) -> Result<Value, String> {
    syncmod::sync_now(&state, &passphrase).await
}

#[tauri::command]
pub async fn sync_upload(
    state: State<'_, Arc<AppState>>,
    passphrase: String,
) -> Result<Value, String> {
    syncmod::sync_upload(&state, &passphrase).await
}

#[tauri::command]
pub fn sync_reset_state() -> Result<Value, String> {
    syncmod::reset_state()
}

// ---------------------------------------------------------------------------
// 细粒度辅助调用计价
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn token_add_call(
    state: State<'_, Arc<AppState>>,
    session_id: String,
    name: String,
) -> Result<Value, String> {
    let mut map = state.token_usage.lock().map_err(|e| e.to_string())?;
    let usage = map
        .entry(session_id.clone())
        .or_insert_with(|| token_usage::load(&session_id));
    let mut ledger = usage.get("calls").cloned().unwrap_or_else(|| json!({}));
    let updated = pricing::add_call(&mut ledger, &name);
    usage["calls"] = updated.clone();
    history::save_token_usage(&session_id, usage.clone()).map_err(|e| {
        nx_errp(
            "CMD_USAGE_LEDGER_SAVE_FAILED",
            &[("e", e.to_string())],
            format!("保存调用台账失败: {e}"),
        )
    })?;
    Ok(updated)
}

// ---------------------------------------------------------------------------
// DAXLIB 元数据校验
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn lib_meta_parse_manifest(text: String) -> Result<Value, String> {
    daxlib_meta::parse_manifest(&text)
}

#[tauri::command]
pub fn lib_update_meta(
    state: State<'_, Arc<AppState>>,
    id: String,
    description: Option<String>,
    authors: Option<String>,
    tags: Option<String>,
    version: Option<String>,
) -> Result<Value, String> {
    Ok(local_lib::update_package_meta(
        &state.snapshot_config(),
        &id,
        description.as_deref(),
        authors.as_deref(),
        tags.as_deref(),
        version.as_deref(),
    ))
}

#[tauri::command]
pub fn lib_delete_package(state: State<'_, Arc<AppState>>, id: String) -> Result<Value, String> {
    Ok(local_lib::delete_package(&state.snapshot_config(), &id))
}

#[tauri::command]
pub fn lib_meta_validate_dir(path: String) -> Result<Value, String> {
    daxlib_meta::validate_package_dir(std::path::Path::new(&path))
}

#[tauri::command]
pub fn lib_meta_resolve_market(id: String, version: String) -> Result<Value, String> {
    let tree = local_lib::market_tree();
    daxlib_meta::resolve_market_entry(&tree, &id, &version)
}

#[tauri::command]
pub fn lib_meta_validate_zip(path: String) -> Result<Value, String> {
    let file = std::fs::File::open(&path).map_err(|e| {
        nx_errp(
            "CMD_ZIP_OPEN_FAILED",
            &[("e", e.to_string())],
            format!("打开压缩包失败: {e}"),
        )
    })?;
    let archive = zip::ZipArchive::new(file).map_err(|e| {
        nx_errp(
            "CMD_ZIP_READ_FAILED",
            &[("e", e.to_string())],
            format!("读取压缩包失败: {e}"),
        )
    })?;
    let entries: Vec<String> = archive.file_names().map(str::to_string).collect();
    daxlib_meta::validate_zip_entries(&entries)
}

#[tauri::command]
pub fn lib_meta_slug(s: String) -> Result<String, String> {
    Ok(daxlib_meta::safe_slug(&s))
}

#[tauri::command]
pub fn lib_meta_semver(s: String) -> Result<bool, String> {
    Ok(daxlib_meta::semver_ok(&s))
}

// ---------------------------------------------------------------------------
// TOM/XMLA 实时模型写入（无需 .NET）
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn xmla_available(port: u16) -> Result<bool, String> {
    tom_write::is_available(port).await
}

#[tauri::command]
pub async fn xmla_model_tree(port: u16, catalog: String) -> Result<Value, String> {
    // 连接阶段已记住 catalog；调用方未传时复用，避免空 catalog 走一遍无效查询。
    let catalog = if catalog.trim().is_empty() {
        xmla::cached_catalog(port).unwrap_or_default()
    } else {
        catalog
    };
    let key = format!("{port}:{catalog}");
    if let Some(tree) = crate::state::cached_model_tree(&key, 60) {
        return Ok(tree);
    }
    let tree = match tom_write::model_tree(port, &catalog).await {
        Ok(tree) => tree,
        // HTTP XMLA 不可用时，走 MSOLAP + ADOMD.NET 查询 DMV 构造同结构模型树。
        Err(http_err) => xmla::model_tree_via_adomd(port, &catalog)
            .await
            .map_err(|adomd_err| {
                nx_errp(
                    "CMD_MODEL_TREE_FAILED",
                    &[
                        ("http_err", http_err.clone()),
                        ("adomd_err", adomd_err.to_string()),
                    ],
                    format!(
                        "XMLA-over-HTTP 读取模型树失败：{http_err}；ADOMD 降级也失败：{adomd_err}"
                    ),
                )
            })?,
    };
    crate::state::set_cached_model_tree(key, tree.clone());
    Ok(tree)
}

#[tauri::command]
pub async fn xmla_add_measure(
    port: u16,
    catalog: String,
    table: String,
    name: String,
    expr: String,
    desc: Option<String>,
    display_folder: Option<String>,
    format_string: Option<String>,
    force_update: Option<bool>,
) -> Result<Value, String> {
    let result = tom_write::add_measure(
        port,
        &catalog,
        &table,
        &name,
        &expr,
        desc.as_deref(),
        display_folder.as_deref(),
        format_string.as_deref(),
        force_update.unwrap_or(false),
    )
    .await;
    if result.is_ok() {
        crate::state::clear_model_tree_cache();
    }
    result
}

#[tauri::command]
pub async fn xmla_update_measure(
    port: u16,
    catalog: String,
    table: String,
    name: String,
    new_name: Option<String>,
    expr: String,
    desc: Option<String>,
    display_folder: Option<String>,
    format_string: Option<String>,
    kind: Option<String>,
) -> Result<Value, String> {
    let result = tom_write::update_measure(
        port,
        &catalog,
        &table,
        &name,
        new_name.as_deref(),
        &expr,
        desc.as_deref(),
        display_folder.as_deref(),
        format_string.as_deref(),
        kind.as_deref(),
    )
    .await;
    if result.is_ok() {
        crate::state::clear_model_tree_cache();
    }
    result
}

#[tauri::command]
pub async fn xmla_delete_measure(
    port: u16,
    catalog: String,
    table: String,
    name: String,
) -> Result<Value, String> {
    let result = tom_write::delete_measure(port, &catalog, &table, &name).await;
    if result.is_ok() {
        crate::state::clear_model_tree_cache();
    }
    result
}

/* ---------- 模型视图维护操作（core/model_ops，TMSL） ---------- */
#[tauri::command]
pub async fn model_batch_replace(
    port: u16,
    catalog: String,
    items: Vec<Value>,
    rules: Vec<Value>,
    create_new: bool,
    s_name: bool,
    s_expr: bool,
    s_desc: bool,
    s_folder: bool,
) -> Result<Value, String> {
    let result = model_ops::batch_replace_apply(
        port,
        &catalog,
        &items,
        &rules,
        create_new,
        (s_name, s_expr, s_desc, s_folder),
    )
    .await;
    if result.is_ok() {
        crate::state::clear_model_tree_cache();
    }
    result
}

#[tauri::command]
pub async fn model_set_measures_folder(
    port: u16,
    catalog: String,
    measures: Vec<Value>,
    target_table: String,
    target_folder: String,
) -> Result<Value, String> {
    let result = model_ops::set_measures_folder_apply(
        port,
        &catalog,
        &measures,
        &target_table,
        &target_folder,
    )
    .await;
    if result.is_ok() {
        crate::state::clear_model_tree_cache();
    }
    result
}

#[tauri::command]
pub async fn model_batch_delete(
    port: u16,
    catalog: String,
    measures: Vec<Value>,
) -> Result<Value, String> {
    let result = model_ops::batch_delete_apply(port, &catalog, &measures).await;
    if result.is_ok() {
        crate::state::clear_model_tree_cache();
    }
    result
}

#[tauri::command]
pub async fn model_add_last_refresh(port: u16, catalog: String) -> Result<Value, String> {
    let result = model_ops::add_last_refresh_apply(port, &catalog).await;
    if result.is_ok() {
        crate::state::clear_model_tree_cache();
    }
    result
}

#[tauri::command]
pub async fn model_update_holidays(
    port: u16,
    catalog: String,
    start: i32,
    end: i32,
) -> Result<Value, String> {
    let result = model_ops::update_holidays_apply(port, &catalog, start, end).await;
    if result.is_ok() {
        crate::state::clear_model_tree_cache();
    }
    result
}

#[tauri::command]
pub async fn model_create_date_table(
    port: u16,
    catalog: String,
    start_year: i32,
    end_year: i32,
) -> Result<Value, String> {
    let result = model_ops::create_date_table_apply(port, &catalog, start_year, end_year).await;
    if result.is_ok() {
        crate::state::clear_model_tree_cache();
    }
    result
}

#[tauri::command]
pub async fn model_generate_ti(
    port: u16,
    catalog: String,
    base_measures: Vec<Value>,
    date_column: String,
    groups: Vec<String>,
    folder_prefix: String,
    target_table: String,
) -> Result<Value, String> {
    let result = model_ops::generate_time_intelligence_apply(
        port,
        &catalog,
        &base_measures,
        &date_column,
        &groups,
        &folder_prefix,
        &target_table,
    )
    .await;
    if result.is_ok() {
        crate::state::clear_model_tree_cache();
    }
    result
}

#[tauri::command]
pub async fn model_measure_dependents(
    port: u16,
    catalog: String,
    table: String,
    name: String,
) -> Result<Value, String> {
    let model = tom_write::model_tree(port, &catalog).await?;
    Ok(model_ops::measures_dependents(&model, &table, &name))
}

// TOM/CLR PowerShell 降级写入（本机需装 AMO/TOM DLL；HTTP 端点不可用时使用）。
#[tauri::command]
pub async fn tom_add_measure_ps(
    port: u16,
    catalog: String,
    table: String,
    name: String,
    expr: String,
    desc: Option<String>,
    display_folder: Option<String>,
    format_string: Option<String>,
) -> Result<Value, String> {
    let result = tom_write::add_measure_via_powershell(
        port,
        &catalog,
        &table,
        &name,
        &expr,
        desc.as_deref(),
        display_folder.as_deref(),
        format_string.as_deref(),
    )
    .await;
    if result.is_ok() {
        crate::state::clear_model_tree_cache();
    }
    result
}

#[tauri::command]
pub async fn tom_update_measure_ps(
    port: u16,
    catalog: String,
    table: String,
    name: String,
    expr: String,
    desc: Option<String>,
    display_folder: Option<String>,
    format_string: Option<String>,
) -> Result<Value, String> {
    let result = tom_write::update_measure_via_powershell(
        port,
        &catalog,
        &table,
        &name,
        &expr,
        desc.as_deref(),
        display_folder.as_deref(),
        format_string.as_deref(),
    )
    .await;
    if result.is_ok() {
        crate::state::clear_model_tree_cache();
    }
    result
}

#[tauri::command]
pub async fn tom_delete_measure_ps(
    port: u16,
    catalog: String,
    table: String,
    name: String,
) -> Result<Value, String> {
    let result = tom_write::delete_measure_via_powershell(port, &catalog, &table, &name).await;
    if result.is_ok() {
        crate::state::clear_model_tree_cache();
    }
    result
}

#[tauri::command]
pub async fn tom_dotnet_snippet(
    action: String,
    catalog: String,
    table: String,
    name: String,
    expr: Option<String>,
) -> Result<String, String> {
    let act = match action.as_str() {
        "add" | "create" => tom_write::TomMeasureAction::Add,
        "update" => tom_write::TomMeasureAction::Update,
        "delete" => tom_write::TomMeasureAction::Delete,
        other => {
            return Err(nx_errp(
                "CMD_UNKNOWN_TOM_OP",
                &[("other", other.to_string())],
                format!("未知 TOM 操作: {other}"),
            ))
        }
    };
    let req = tom_write::TomMeasureRequest {
        action: act,
        port: 0,
        catalog: &catalog,
        table: &table,
        name: &name,
        new_name: None,
        kind: None,
        old_name: None,
        force_update: false,
        expression: expr.as_deref(),
        description: None,
        display_folder: None,
        format_string: None,
        move_names: Vec::new(),
        assembly_dir: None,
    };
    req.build_dotnet_snippet()
}

// MSOLAP TCP 直连 / ADOMD.NET 查询降级。
#[tauri::command]
pub async fn msolap_tcp_reachable(port: u16, timeout_secs: Option<u64>) -> Result<bool, String> {
    xmla::msolap_tcp_reachable(port, timeout_secs.unwrap_or(3)).await
}

#[tauri::command]
pub async fn msolap_execute_tcp(
    port: u16,
    query: String,
    catalog: String,
    top_n: Option<usize>,
) -> Result<Value, String> {
    xmla::execute_tcp(port, &query, &catalog, top_n.unwrap_or(200)).await
}

#[tauri::command]
pub async fn msolap_execute_adomd(
    port: u16,
    query: String,
    catalog: String,
    top_n: Option<usize>,
) -> Result<Value, String> {
    xmla::execute_via_adomd_powershell(port, &query, &catalog, top_n.unwrap_or(200)).await
}

#[tauri::command]
pub fn msolap_connection_string(
    port: u16,
    timeout_secs: Option<u64>,
    catalog: Option<String>,
) -> Result<String, String> {
    xmla::msolap_connection_string(port, timeout_secs.unwrap_or(60), catalog.as_deref())
}

// ---------------------------------------------------------------------------
// 完整 HTML 图表模板
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn hc_build_trend_dax(args: Value) -> Result<String, String> {
    html_charts_full::build_trend_dax(&args)
}

#[tauri::command]
pub fn hc_build_share_ring_dax(args: Value) -> Result<String, String> {
    html_charts_full::build_share_ring_dax(&args)
}

#[tauri::command]
pub fn hc_build_bar_dax(args: Value) -> Result<String, String> {
    html_charts_full::build_bar_dax(&args)
}

#[tauri::command]
pub fn hc_build_kpi_row_dax(args: Value) -> Result<String, String> {
    html_charts_full::build_kpi_row_dax(&args)
}

#[tauri::command]
pub fn hc_chart_html(args: Value) -> Result<String, String> {
    html_charts_full::chart_html(&args)
}

#[tauri::command]
pub fn hc_add_html_page(args: Value) -> Result<String, String> {
    html_charts_full::add_html_page(&args)
}

#[tauri::command]
pub fn hc_chart_presets() -> Value {
    html_charts_full::chart_presets()
}

/// 统一图表 DAX 分发器：覆盖全部 19 种图表类型（args.type 决定具体 builder）。
#[tauri::command]
pub fn hc_build_chart_dax(args: Value) -> Result<String, String> {
    html_charts_full::build_chart_dax(&args)
}

/// 返回 12 个 CSS 组件块的中文名映射（块名 -> 中文说明）。
#[tauri::command]
pub fn hc_chart_block_names() -> Value {
    html_charts_full::chart_block_names()
}

/// 返回指定配方下逐图的读法说明。
#[tauri::command]
pub fn hc_guide_items_for_recipe(recipe: String) -> Value {
    html_charts_full::guide_items_for_recipe(&recipe)
}

/// 按块名拼装组件 CSS（base 固定置顶、去重、顺序稳定）。
#[tauri::command]
pub fn hc_component_css(blocks: Vec<String>) -> String {
    let refs: Vec<&str> = blocks.iter().map(|s| s.as_str()).collect();
    html_charts_full::component_css(&refs)
}

/// 生成完整样式 HTML（主题变量 + 组件 CSS；blocks 为空时带全部）。
#[tauri::command]
pub fn hc_full_style_html(theme: String, blocks: Vec<String>) -> String {
    let refs: Vec<&str> = blocks.iter().map(|s| s.as_str()).collect();
    html_charts_full::full_style_html(&theme, &refs)
}

// ---------------------------------------------------------------------------
// 供应商元数据与错误提示
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn provider_meta() -> Value {
    providers::provider_meta()
}

#[tauri::command]
pub fn provider_list() -> Value {
    providers::provider_list()
}

#[tauri::command]
pub fn validate_provider(
    provider: String,
    api_key: String,
    api_base: String,
    model: Option<String>,
) -> Result<Value, String> {
    providers::validate_provider(
        &provider,
        &api_key,
        &api_base,
        model.as_deref().unwrap_or(""),
    )
}

#[tauri::command]
pub async fn list_models(
    provider: String,
    api_key: String,
    api_base: String,
) -> Result<Value, String> {
    let client = reqwest::Client::new();
    providers::list_models(&client, &provider, &api_key, &api_base).await
}

#[tauri::command]
pub fn error_classify(text: Option<String>) -> Value {
    error_hints::classify_error(text.as_deref())
}

#[tauri::command]
pub fn error_mark(code: String, msg: String) -> String {
    error_hints::mark_error_message(&code, &msg)
}

// ---------------------------------------------------------------------------
// 字段参数（TMDL 离线编辑，与 pbip_tmdl_read/write 共用同一文件约定）
// ---------------------------------------------------------------------------

fn fp_read_tmdl(path: &str, relative: &str) -> Result<String, String> {
    let r = pbip::read_tmdl_file(path, relative);
    if r.get("success").and_then(|v| v.as_bool()) != Some(true) {
        return Err(r
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("读取 TMDL 失败")
            .to_string());
    }
    Ok(r.get("content")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string())
}

/// relative 为空时扫描整个 PBIP 项目的 definition/ 下所有 TMDL 文件，
/// 返回 (相对路径, 内容)，供前端字段参数面板按项目定位参数表。
fn fp_project_tmdl_files(path: &str) -> Result<Vec<(String, String)>, String> {
    let list = pbip::list_tmdl_files(path);
    if list.get("success").and_then(Value::as_bool) != Some(true) {
        return Err(list
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("无法列出 TMDL 文件")
            .to_string());
    }
    let mut out = Vec::new();
    for f in list
        .get("files")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
    {
        let rel = f.get("path").and_then(Value::as_str).unwrap_or("");
        if let Ok(content) = fp_read_tmdl(path, rel) {
            out.push((rel.to_string(), content));
        }
    }
    Ok(out)
}

fn fp_find_param_file(files: &[(String, String)], name: &str) -> Option<usize> {
    let target = name.trim().to_ascii_lowercase();
    files.iter().position(|(_, tmdl)| {
        field_params::parse_parameters(tmdl)
            .map(|params| {
                params.iter().any(|p| {
                    p.get("name")
                        .and_then(Value::as_str)
                        .map(|n| n.eq_ignore_ascii_case(&target))
                        .unwrap_or(false)
                })
            })
            .unwrap_or(false)
    })
}

fn fp_default_relative(name: &str) -> String {
    let safe: String = name
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == ' ' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    format!(
        "tables/{}.tmdl",
        if safe.is_empty() {
            "FieldParameter"
        } else {
            &safe
        }
    )
}

#[tauri::command]
pub fn fp_parse(path: String, relative: String) -> Result<Value, String> {
    if relative.trim().is_empty() {
        let mut params = Vec::new();
        for (_, tmdl) in fp_project_tmdl_files(&path)? {
            if let Ok(mut found) = field_params::parse_parameters(&tmdl) {
                params.append(&mut found);
            }
        }
        return Ok(json!({"success": true, "params": params}));
    }
    let tmdl = fp_read_tmdl(&path, &relative)?;
    let params = field_params::parse_parameters(&tmdl)?;
    Ok(json!({"success": true, "params": params}))
}

#[tauri::command]
pub fn fp_build(params: Vec<Value>) -> Result<String, String> {
    field_params::build_parameter_tmdl(&params)
}

#[tauri::command]
pub fn fp_upsert(path: String, relative: String, param: Value) -> Result<Value, String> {
    let (rel, tmdl) = if relative.trim().is_empty() {
        let files = fp_project_tmdl_files(&path)?;
        let name = param.get("name").and_then(Value::as_str).unwrap_or("");
        if let Some(idx) = fp_find_param_file(&files, name) {
            files[idx].clone()
        } else {
            (fp_default_relative(name), String::new())
        }
    } else {
        (relative.clone(), fp_read_tmdl(&path, &relative)?)
    };
    let next = field_params::upsert_parameter(&tmdl, &param)?;
    let w = pbip::write_tmdl_file(&path, &rel, &next);
    Ok(json!({
        "success": w.get("success").and_then(|v| v.as_bool()).unwrap_or(false),
        "tmdl": next,
        "detail": w,
    }))
}

#[tauri::command]
pub fn fp_delete(path: String, relative: String, name: String) -> Result<Value, String> {
    let (rel, tmdl) = if relative.trim().is_empty() {
        let files = fp_project_tmdl_files(&path)?;
        match fp_find_param_file(&files, &name) {
            Some(idx) => files[idx].clone(),
            None => return Ok(json!({"success": true, "tmdl": ""})),
        }
    } else {
        (relative.clone(), fp_read_tmdl(&path, &relative)?)
    };
    let next = field_params::delete_parameter(&tmdl, &name)?;
    // 删掉参数表里最后一个参数后内容为空，TMDL 不允许空文件，直接移除该表文件。
    let w = if next.trim().is_empty() {
        pbip::delete_tmdl_file(&path, &rel)
    } else {
        pbip::write_tmdl_file(&path, &rel, &next)
    };
    Ok(json!({
        "success": w.get("success").and_then(|v| v.as_bool()).unwrap_or(false),
        "tmdl": next,
        "detail": w,
    }))
}

#[tauri::command]
pub fn fp_usage(path: String, relative: String, name: String) -> Result<Value, String> {
    if relative.trim().is_empty() {
        let mut used = Vec::new();
        for (_, tmdl) in fp_project_tmdl_files(&path)? {
            let r = field_params::parameter_usage(&tmdl, &name);
            if let Some(items) = r.get("usedBy").and_then(Value::as_array) {
                used.extend(items.iter().cloned());
            }
        }
        return Ok(json!({"usedBy": used, "count": used.len()}));
    }
    let tmdl = fp_read_tmdl(&path, &relative)?;
    Ok(field_params::parameter_usage(&tmdl, &name))
}

// ---------------------------------------------------------------------------
// 系统提示词
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn prompt_system(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    Ok(json!({
        "system": prompts::system_prompt(&cfg),
        "compact": prompts::compact_prompt(),
    }))
}

#[tauri::command]
pub fn prompt_tool_intro(tools: Vec<String>) -> Result<String, String> {
    Ok(prompts::tool_intro(&tools))
}

// ---------------------------------------------------------------------------
// 聊天核心：附件与消息规范化
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn chat_attachment_types() -> Value {
    chat_core::attachment_types()
}

#[tauri::command]
pub fn chat_validate_attachments(attachments: Vec<Value>) -> Result<Value, String> {
    chat_core::validate_attachments(&attachments)
}

#[tauri::command]
pub fn chat_attachment_from_path(
    path: String,
    mime: Option<String>,
    name: Option<String>,
) -> Result<Value, String> {
    chat_core::attachment_from_path(&path, mime.as_deref(), name.as_deref())
}

#[tauri::command]
pub fn chat_attachment_content(attachment: Value) -> Result<Value, String> {
    let m = attachment
        .as_object()
        .ok_or_else(|| nx_err("CMD_ATTACHMENT_NOT_OBJECT", "附件必须是对象"))?;
    chat_core::attachment_to_content(m)
}

#[tauri::command]
pub fn chat_normalize_message(message: Value) -> Result<Value, String> {
    chat_core::normalize_message(&message)
}

/// MCP 服务器可执行文件的绝对路径：与主程序同目录的 nexus-mcp.exe。
/// 设置页用它把配置片段里的占位路径替换成真实安装路径。
#[tauri::command]
pub fn mcp_exe_path() -> Result<String, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let dir = exe
        .parent()
        .ok_or_else(|| nx_err("CMD_EXE_DIR_NOT_FOUND", "无法定位程序目录"))?;
    Ok(dir.join("nexus-mcp.exe").to_string_lossy().to_string())
}

/// 生成 MCP 写操作 token（32 位十六进制，基于 UUID v4 随机源）。
fn new_mcp_token() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

/// 读取 MCP 写操作 token；尚未生成时自动生成并写入配置（config 键 `mcp_token`）。
/// 设置页把该值填进各客户端配置片段的 NEXUS_MCP_TOKEN 环境变量，
/// 与 nexus-mcp.exe 的 authorize_write 校验对应。
#[tauri::command]
pub fn mcp_token_get_or_create(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    let mut cfg = state.config.lock().map_err(|e| e.to_string())?;
    let existing = cfgmod::get_str(&cfg, "mcp_token");
    if !existing.is_empty() {
        return Ok(json!({ "token": existing }));
    }
    let token = new_mcp_token();
    cfg.insert("mcp_token".into(), json!(token));
    cfgmod::save_config(&cfg).map_err(|e| {
        nx_errp(
            "CMD_SAVE_CONFIG",
            &[("e", e.to_string())],
            format!("保存配置失败: {e}"),
        )
    })?;
    Ok(json!({ "token": token }))
}

/// 重新生成 MCP 写操作 token。旧 token 立即失效，已复制的客户端配置需更新。
#[tauri::command]
pub fn mcp_token_regenerate(state: State<'_, Arc<AppState>>) -> Result<Value, String> {
    let mut cfg = state.config.lock().map_err(|e| e.to_string())?;
    let token = new_mcp_token();
    cfg.insert("mcp_token".into(), json!(token));
    cfgmod::save_config(&cfg).map_err(|e| {
        nx_errp(
            "CMD_SAVE_CONFIG",
            &[("e", e.to_string())],
            format!("保存配置失败: {e}"),
        )
    })?;
    Ok(json!({ "token": token }))
}

/* ============================================================
 * 应用内自更新：GitHub Release 检查 / 下载 / 启动安装器
 * 仓库由配置 updater_repo（owner/repo）指定，未配置时只读本地版本。
 * ============================================================ */

#[derive(serde::Deserialize)]
struct GitHubRelease {
    tag_name: String,
    #[serde(default)]
    assets: Vec<GitHubAsset>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    html_url: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
}

/// 单条 Release 的更新说明。客户端据此展示「当前版本 → 最新版本」之间
/// 每个版本的更新内容（按版本从新到旧）。
#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct ReleaseNote {
    /// 去掉 v 前缀的版本号，如 "2.2.22"
    version: String,
    /// 原始 tag / 标题，如 "v2.2.22"
    name: String,
    /// 更新说明正文（Markdown 或 GitHub 渲染后的 HTML）
    notes: String,
    /// 对应 Release 页面地址
    url: String,
}

#[derive(serde::Deserialize)]
struct GitHubAsset {
    name: String,
}

/// 解析 SHA256SUMS.txt（`hash  filename` 每行一条），找到目标资源的校验和。
/// 文件缺失或条目不匹配时拒绝安装，绝不启动未验签的安装包。
fn checksum_for_asset(text: &str, asset_name: &str) -> Option<String> {
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut it = line.split_whitespace();
        let hash = it.next()?;
        let name = it.next()?;
        if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
            continue;
        }
        let normalized = name
            .rsplit('/')
            .next()
            .unwrap_or(name)
            .trim_start_matches('*');
        if normalized == asset_name {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

fn sha256_hex(data: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(data);
    format!("{:x}", h.finalize())
}

fn updater_repo() -> String {
    // 默认指向官方发布仓库，安装后无需任何配置即可检查更新；
    // 用户可在配置里写 updater_repo 覆盖为自己的 fork。
    crate::core::config::load_config()
        .get("updater_repo")
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Damonsoul/pbi-extension-nexus")
        .to_string()
}

/// 拆分语义化版本：去掉 v 前缀与非数字前导，返回 (主版本号数组, 预发布标识)。
/// 构建元数据（+ 之后）不参与比较。
fn split_semver(v: &str) -> (Vec<u64>, Option<&str>) {
    let trimmed = v.trim().trim_start_matches(|c: char| !c.is_ascii_digit());
    let no_build = trimmed.split('+').next().unwrap_or("");
    let (core, pre) = match no_build.find('-') {
        Some(i) => (&no_build[..i], Some(&no_build[i + 1..])),
        None => (no_build, None),
    };
    let nums = core
        .split('.')
        .map(|p| p.parse::<u64>().unwrap_or(0))
        .collect();
    (nums, pre.filter(|p| !p.is_empty()))
}

/// 语义化版本比较：主版本号逐段比较；相同时正式版 > 预发布版，
/// 预发布标识按 semver 规则逐段比较（数字段按数值，数字 < 字母）。
fn cmp_version(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let (core_a, pre_a) = split_semver(a);
    let (core_b, pre_b) = split_semver(b);
    let n = core_a.len().max(core_b.len());
    for i in 0..n {
        let p = *core_a.get(i).unwrap_or(&0);
        let q = *core_b.get(i).unwrap_or(&0);
        if p != q {
            return p.cmp(&q);
        }
    }
    match (pre_a, pre_b) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(x), Some(y)) => {
            let xs: Vec<&str> = x.split('.').collect();
            let ys: Vec<&str> = y.split('.').collect();
            for i in 0..xs.len().max(ys.len()) {
                let (u, v) = match (xs.get(i), ys.get(i)) {
                    (Some(u), Some(v)) => (*u, *v),
                    (Some(_), None) => return Ordering::Greater,
                    (None, _) => return Ordering::Less,
                };
                let ordering = match (u.parse::<u64>(), v.parse::<u64>()) {
                    (Ok(un), Ok(vn)) => un.cmp(&vn),
                    (Ok(_), Err(_)) => Ordering::Less,
                    (Err(_), Ok(_)) => Ordering::Greater,
                    (Err(_), Err(_)) => u.cmp(v),
                };
                if ordering != Ordering::Equal {
                    return ordering;
                }
            }
            Ordering::Equal
        }
    }
}

fn version_newer(latest: &str, current: &str) -> bool {
    cmp_version(latest, current) == std::cmp::Ordering::Greater
}

fn preferred_asset(release: &GitHubRelease) -> Option<&GitHubAsset> {
    release
        .assets
        .iter()
        .find(|a| {
            a.name.to_lowercase().ends_with(".exe") && a.name.to_lowercase().contains("setup")
        })
        .or_else(|| {
            release
                .assets
                .iter()
                .find(|a| a.name.to_lowercase().ends_with(".msi"))
        })
        .or_else(|| {
            release
                .assets
                .iter()
                .find(|a| a.name.to_lowercase().ends_with(".exe"))
        })
}

/* ---------- 静态通道：不消耗 GitHub API 额度 ---------- */

fn unescape_html(text: &str) -> String {
    text.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
}

/// 从 Atom 订阅源提取最新版本 tag（如 "v2.1.20"）。
fn extract_atom_version(text: &str) -> Option<String> {
    let re = regex::Regex::new(r"(?s)<entry>.*?<title>([^<]+)</title>").unwrap();
    let caps = re.captures(text)?;
    let tag = caps.get(1)?.as_str().trim().to_string();
    if tag.chars().any(|c| c.is_ascii_digit()) {
        Some(tag)
    } else {
        None
    }
}

/// 从 Atom 订阅源提取发布说明（HTML 已反转义）。
fn extract_atom_content(text: &str) -> String {
    let re = regex::Regex::new(r"(?s)<entry>.*?<content[^>]*>(.*?)</content>").unwrap();
    re.captures(text)
        .and_then(|caps| caps.get(1).map(|g| g.as_str().to_string()))
        .map(|raw| unescape_html(&raw))
        .unwrap_or_default()
}

/// 从 Atom 订阅源提取发布页链接。
fn extract_atom_link(text: &str, repo: &str) -> String {
    let re = regex::Regex::new(r#"(?s)<entry>.*?<link[^>]*href="([^"]+)""#).unwrap();
    re.captures(text)
        .and_then(|caps| caps.get(1).map(|g| g.as_str().to_string()))
        .unwrap_or_else(|| format!("https://github.com/{repo}/releases/latest"))
}

/// 从 Atom 订阅源解析全部 entry（GitHub releases.atom 每个 entry 即一条 Release）。
fn extract_atom_entries(text: &str, repo: &str) -> Vec<ReleaseNote> {
    let entry_re = regex::Regex::new(r"(?s)<entry>(.*?)</entry>").unwrap();
    let title_re = regex::Regex::new(r"(?s)<title[^>]*>([^<]*)</title>").unwrap();
    let content_re = regex::Regex::new(r"(?s)<content[^>]*>(.*?)</content>").unwrap();
    let link_re = regex::Regex::new(r#"(?s)<link[^>]*href="([^"]+)""#).unwrap();
    let mut out = Vec::new();
    for cap in entry_re.captures_iter(text) {
        let block = match cap.get(1) {
            Some(m) => m.as_str(),
            None => continue,
        };
        let tag = match title_re.captures(block).and_then(|c| c.get(1)) {
            Some(m) => m.as_str().trim().to_string(),
            None => continue,
        };
        if !tag.chars().any(|c| c.is_ascii_digit()) {
            continue;
        }
        let notes = content_re
            .captures(block)
            .and_then(|c| c.get(1))
            .map(|m| unescape_html(m.as_str()).trim().to_string())
            .unwrap_or_default();
        let url = link_re
            .captures(block)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().to_string())
            .unwrap_or_else(|| format!("https://github.com/{repo}/releases/tag/{tag}"));
        out.push(ReleaseNote {
            version: tag.trim_start_matches('v').to_string(),
            name: tag,
            notes,
            url,
        });
    }
    out
}

/// 取 (current, latest] 区间内的版本更新说明，按版本从新到旧排序。
fn notes_in_range(releases: &[ReleaseNote], current: &str, latest: &str) -> Vec<ReleaseNote> {
    let mut list: Vec<ReleaseNote> = releases
        .iter()
        .filter(|r| version_newer(&r.version, current) && !version_newer(&r.version, latest))
        .cloned()
        .collect();
    list.sort_by(|a, b| cmp_version(&b.version, &a.version));
    list.dedup_by(|a, b| cmp_version(&a.version, &b.version) == std::cmp::Ordering::Equal);
    list
}

/// 静态通道：从 Atom 订阅源取最近若干条 Release（按需翻页，最多 3 页），
/// 直到覆盖到当前版本为止。不消耗 GitHub API 额度；Atom 不可用时返回 None。
async fn fetch_atom_releases(
    repo: &str,
    client: &reqwest::Client,
    current: &str,
) -> Option<Vec<ReleaseNote>> {
    let mut all: Vec<ReleaseNote> = Vec::new();
    for page in 1..=3 {
        let url = if page == 1 {
            format!("https://github.com/{repo}/releases.atom")
        } else {
            format!("https://github.com/{repo}/releases.atom?page={page}")
        };
        let resp = match client
            .get(&url)
            .header("User-Agent", "Nexus-Updater")
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => r,
            _ => break,
        };
        let text = match resp.text().await {
            Ok(t) => t,
            Err(_) => break,
        };
        let entries = extract_atom_entries(&text, repo);
        if entries.is_empty() {
            break;
        }
        // 本页已经出现不高于当前版本的条目，说明区间完整。
        let reached_current = entries.iter().any(|e| !version_newer(&e.version, current));
        all.extend(entries);
        if reached_current {
            break;
        }
    }
    if all.is_empty() {
        return None;
    }
    all.sort_by(|a, b| cmp_version(&b.version, &a.version));
    all.dedup_by(|a, b| cmp_version(&a.version, &b.version) == std::cmp::Ordering::Equal);
    Some(all)
}

/// 从 `releases/latest` 重定向后的 URL 提取 tag。
fn extract_tag_from_url(url: &str) -> Option<String> {
    let pos = url.find("/releases/tag/")?;
    let tag = url[pos + 14..].trim();
    if !tag.is_empty() {
        Some(tag.to_string())
    } else {
        None
    }
}

/// 从安装包文件名提取版本号（如 "Nexus_2.1.20_x64-setup-full.exe" → "2.1.20"）。
fn version_from_asset_name(name: &str) -> Option<String> {
    let re = regex::Regex::new(r"(\d+\.\d+\.\d+)").unwrap();
    re.find(name).map(|m| m.as_str().to_string())
}

/// 默认安装包文件名（由版本号直接构造，无需 API）。
fn default_asset_name(version: &str) -> String {
    format!("Nexus_{version}_x64-setup-full.exe")
}

/// 优先从静态通道获取最新版本，不消耗 GitHub API 额度。
/// 依次尝试：releases.atom → releases/latest 重定向。都失败返回 None。
async fn fetch_latest_static(
    repo: &str,
    client: &reqwest::Client,
) -> Option<(String, String, String)> {
    // 1. Atom feed
    let atom_url = format!("https://github.com/{repo}/releases.atom");
    if let Ok(resp) = client
        .get(&atom_url)
        .header("User-Agent", "Nexus-Updater")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(text) = resp.text().await {
                if let Some(tag) = extract_atom_version(&text) {
                    let notes = extract_atom_content(&text);
                    let html_url = extract_atom_link(&text, repo);
                    return Some((tag, notes, html_url));
                }
            }
        }
    }
    // 2. releases/latest redirect
    let latest_url = format!("https://github.com/{repo}/releases/latest");
    if let Ok(resp) = client
        .get(&latest_url)
        .header("User-Agent", "Nexus-Updater")
        .send()
        .await
    {
        if resp.status().is_success() {
            let final_url = resp.url().to_string();
            if let Some(tag) = extract_tag_from_url(&final_url) {
                let html_url = format!("https://github.com/{repo}/releases/tag/{tag}");
                return Some((tag, String::new(), html_url));
            }
        }
    }
    None
}

/* ---------- 本地缓存：避免重复网络请求 ---------- */

const UPDATER_CACHE_TTL_SECS: i64 = 3600; // 1 小时

fn load_updater_cache() -> Option<(String, String, String, i64)> {
    let cfg = crate::core::config::load_config();
    let version = cfg
        .get("updater_latest_version")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())?
        .to_string();
    let notes = cfg
        .get("updater_latest_notes")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let url = cfg
        .get("updater_latest_url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let checked_at = cfg
        .get("updater_latest_checked_at")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    Some((version, notes, url, checked_at))
}

fn save_updater_cache(tag: &str, notes: &str, url: &str, releases: &[ReleaseNote]) {
    let mut cfg = crate::core::config::load_config();
    cfg.insert("updater_latest_version".into(), json!(tag));
    cfg.insert("updater_latest_notes".into(), json!(notes));
    cfg.insert("updater_latest_url".into(), json!(url));
    // 最近若干条 Release 的完整更新说明（JSON 字符串），供多版本更新内容使用。
    cfg.insert(
        "updater_latest_releases".into(),
        json!(serde_json::to_string(releases).unwrap_or_else(|_| "[]".to_string())),
    );
    cfg.insert(
        "updater_latest_checked_at".into(),
        json!(chrono::Utc::now().timestamp()),
    );
    let _ = crate::core::config::save_config(&cfg);
}

fn load_cached_releases() -> Vec<ReleaseNote> {
    crate::core::config::load_config()
        .get("updater_latest_releases")
        .and_then(|v| v.as_str())
        .and_then(|s| serde_json::from_str::<Vec<ReleaseNote>>(s).ok())
        .unwrap_or_default()
}

fn updater_notes_json(list: &[ReleaseNote]) -> serde_json::Value {
    serde_json::to_value(list).unwrap_or_else(|_| json!([]))
}

fn is_cache_fresh(checked_at: i64) -> bool {
    chrono::Utc::now().timestamp() - checked_at < UPDATER_CACHE_TTL_SECS
}

/// 解析最新版本号：优先使用提供的参数，其次从文件名/缓存/静态通道，最后 API。
async fn resolve_updater_version(
    repo: &str,
    client: &reqwest::Client,
    provided: Option<&str>,
    asset_name: Option<&str>,
) -> Result<String, String> {
    if let Some(v) = provided.filter(|s| !s.is_empty()) {
        return Ok(v.to_string());
    }
    if let Some(name) = asset_name.filter(|s| !s.is_empty()) {
        if let Some(v) = version_from_asset_name(name) {
            return Ok(v);
        }
    }
    if let Some((cached, _, _, checked_at)) = load_updater_cache() {
        if is_cache_fresh(checked_at) {
            return Ok(cached);
        }
    }
    if let Some((tag, _, _)) = fetch_latest_static(repo, client).await {
        return Ok(tag);
    }
    // API 兜底
    let url = format!("https://api.github.com/repos/{repo}/releases/latest");
    let resp = client
        .get(&url)
        .header("User-Agent", "Nexus-Updater")
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| {
            nx_errp(
                "CMD_UPDATE_CHECK_FAILED",
                &[("e", e.to_string())],
                format!("检查更新失败：{e}"),
            )
        })?;
    if !resp.status().is_success() {
        return Err(nx_errp(
            "CMD_GITHUB_API_STATUS",
            &[("status", resp.status().to_string())],
            format!("GitHub API 返回 {}", resp.status()),
        ));
    }
    let release: GitHubRelease = resp.json().await.map_err(|e| e.to_string())?;
    Ok(release.tag_name)
}

#[tauri::command]
pub async fn updater_check() -> Result<serde_json::Value, String> {
    let current = crate::core::version_meta::VERSION.to_string();
    let repo = updater_repo();
    if repo.is_empty() {
        return Ok(serde_json::json!({
            "success": true, "current_version": current,
            "update_available": false,
            "message": nx_err("CMD_UPDATER_NOT_CONFIGURED", "未配置更新仓库（updater_repo）"),
        }));
    }
    let client = crate::state::http_client_checked(15).map_err(|e| e.to_string())?;

    // 1. 缓存（1 小时内直接返回，零网络请求）
    if let Some((cached_ver, cached_notes, cached_url, checked_at)) = load_updater_cache() {
        if is_cache_fresh(checked_at) {
            let latest = cached_ver.trim_start_matches('v').to_string();
            let available = version_newer(&latest, &current);
            let mut list = notes_in_range(&load_cached_releases(), &current, &latest);
            if list.is_empty() && available && !cached_notes.is_empty() {
                list.push(ReleaseNote {
                    version: latest.clone(),
                    name: cached_ver.clone(),
                    notes: cached_notes.clone(),
                    url: cached_url.clone(),
                });
            }
            return Ok(serde_json::json!({
                "success": true,
                "current_version": current,
                "latest_version": latest,
                "update_available": available,
                "asset_name": default_asset_name(&latest),
                "release_notes": cached_notes,
                "release_notes_list": updater_notes_json(&list),
                "release_url": cached_url,
                "cached": true,
            }));
        }
    }

    // 2. 静态通道（不消耗 API 额度）：Atom 订阅源含最近若干条 Release 的正文
    if let Some(all) = fetch_atom_releases(&repo, &client, &current).await {
        if let Some(first) = all.first() {
            let tag = first.name.clone();
            let notes = first.notes.clone();
            let html_url = first.url.clone();
            let latest = first.version.clone();
            let available = version_newer(&latest, &current);
            save_updater_cache(&tag, &notes, &html_url, &all);
            let mut list = notes_in_range(&all, &current, &latest);
            if list.is_empty() && available && !notes.is_empty() {
                list.push(first.clone());
            }
            return Ok(serde_json::json!({
                "success": true,
                "current_version": current,
                "latest_version": latest,
                "update_available": available,
                "asset_name": default_asset_name(&latest),
                "release_name": tag,
                "release_notes": notes,
                "release_notes_list": updater_notes_json(&list),
                "release_url": html_url,
            }));
        }
    }

    // 2b. Atom 不可用时退回 releases/latest 重定向拿版本号（通常没有更新说明）
    if let Some((tag, notes, html_url)) = fetch_latest_static(&repo, &client).await {
        let latest = tag.trim_start_matches('v').to_string();
        let available = version_newer(&latest, &current);
        let single = if notes.is_empty() {
            Vec::new()
        } else {
            vec![ReleaseNote {
                version: latest.clone(),
                name: tag.clone(),
                notes: notes.clone(),
                url: html_url.clone(),
            }]
        };
        save_updater_cache(&tag, &notes, &html_url, &single);
        let list = notes_in_range(&single, &current, &latest);
        return Ok(serde_json::json!({
            "success": true,
            "current_version": current,
            "latest_version": latest,
            "update_available": available,
            "asset_name": default_asset_name(&latest),
            "release_name": tag,
            "release_notes": notes,
            "release_notes_list": updater_notes_json(&list),
            "release_url": html_url,
        }));
    }

    // 3. API 兜底：一次拉取最近的 Release 列表（含 body），供多版本更新内容使用
    let url = format!("https://api.github.com/repos/{repo}/releases?per_page=100");
    let response = client
        .get(&url)
        .header("User-Agent", "Nexus-Updater")
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| {
            nx_errp(
                "CMD_UPDATE_CHECK_FAILED",
                &[("e", e.to_string())],
                format!("检查更新失败：{e}"),
            )
        })?;
    if !response.status().is_success() {
        if let Some((cached_ver, cached_notes, cached_url, _)) = load_updater_cache() {
            let latest = cached_ver.trim_start_matches('v').to_string();
            let available = version_newer(&latest, &current);
            let mut list = notes_in_range(&load_cached_releases(), &current, &latest);
            if list.is_empty() && available && !cached_notes.is_empty() {
                list.push(ReleaseNote {
                    version: latest.clone(),
                    name: cached_ver.clone(),
                    notes: cached_notes.clone(),
                    url: cached_url.clone(),
                });
            }
            return Ok(serde_json::json!({
                "success": true,
                "current_version": current,
                "latest_version": latest,
                "update_available": available,
                "asset_name": default_asset_name(&latest),
                "release_notes": cached_notes,
                "release_notes_list": updater_notes_json(&list),
                "release_url": cached_url,
                "cached": true,
                "message": nx_err("CMD_GITHUB_API_UNAVAILABLE_CACHED", "GitHub API 暂时不可用，显示缓存的检查结果"),
            }));
        }
        return Err(nx_errp(
            "CMD_GITHUB_API_STATUS",
            &[("status", response.status().to_string())],
            format!("GitHub API 返回 {}", response.status()),
        ));
    }
    let releases: Vec<GitHubRelease> = response.json().await.map_err(|e| e.to_string())?;
    let published: Vec<&GitHubRelease> = releases
        .iter()
        .filter(|r| !r.draft && !r.prerelease)
        .collect();
    let latest_release = match published.first() {
        Some(r) => *r,
        None => {
            return Err(nx_err(
                "CMD_GITHUB_RELEASES_EMPTY",
                "GitHub API 返回的发布列表为空",
            ))
        }
    };
    let all: Vec<ReleaseNote> = published
        .iter()
        .map(|r| ReleaseNote {
            version: r.tag_name.trim_start_matches('v').to_string(),
            name: r.tag_name.clone(),
            notes: r.body.clone().unwrap_or_default().trim().to_string(),
            url: r.html_url.clone().unwrap_or_else(|| {
                format!("https://github.com/{repo}/releases/tag/{}", r.tag_name)
            }),
        })
        .collect();
    let latest = latest_release.tag_name.trim_start_matches('v').to_string();
    let asset = preferred_asset(latest_release);
    let release_notes = latest_release
        .body
        .clone()
        .unwrap_or_default()
        .trim()
        .to_string();
    let html_url = latest_release
        .html_url
        .clone()
        .unwrap_or_else(|| format!("https://github.com/{repo}/releases/latest"));
    save_updater_cache(&latest_release.tag_name, &release_notes, &html_url, &all);
    let available = version_newer(&latest, &current);
    let mut list = notes_in_range(&all, &current, &latest);
    if list.is_empty() && available && !release_notes.is_empty() {
        list.push(ReleaseNote {
            version: latest.clone(),
            name: latest_release.tag_name.clone(),
            notes: release_notes.clone(),
            url: html_url.clone(),
        });
    }
    Ok(serde_json::json!({
        "success": true,
        "current_version": current,
        "latest_version": latest,
        "update_available": available,
        "asset_name": asset.map(|a| a.name.clone()).unwrap_or_else(|| default_asset_name(&latest)),
        "release_name": latest_release.name.clone().unwrap_or_default(),
        "release_notes": release_notes,
        "release_notes_list": updater_notes_json(&list),
        "release_url": html_url,
    }))
}

/// 向前端推一条更新进度事件；没有窗口（如单元测试直接调用）时静默忽略。
fn emit_update_progress(app: &tauri::AppHandle, stage: &str, downloaded: u64, total: Option<u64>) {
    use tauri::Emitter;
    let _ = app.emit(
        "updater:progress",
        serde_json::json!({
            "stage": stage,
            "downloaded": downloaded,
            "total": total.unwrap_or(0),
        }),
    );
}

/// 把错误及其 `source` 链拼成一行：reqwest 的 `Display` 只有顶层文案
/// （如 "error decoding response body"），断流、超时等真正原因在 source 链里。
fn error_chain(err: &(dyn std::error::Error + 'static)) -> String {
    let mut parts = vec![err.to_string()];
    let mut source = err.source();
    while let Some(s) = source {
        let text = s.to_string();
        if !text.is_empty() && !parts.iter().any(|p| p == &text) {
            parts.push(text);
        }
        source = s.source();
    }
    parts.join("：")
}

/// 解析 `Content-Range: bytes <start>-<end>/<total>` 中的起始偏移与总大小。
/// 总大小未知时写作 `*`，返回 `None`。
fn content_range_start_total(headers: &reqwest::header::HeaderMap) -> Option<(u64, Option<u64>)> {
    let value = headers.get(reqwest::header::CONTENT_RANGE)?.to_str().ok()?;
    let rest = value.trim().strip_prefix("bytes ")?;
    let (range, total) = rest.split_once('/')?;
    let start = range.split_once('-')?.0.trim().parse::<u64>().ok()?;
    let total = total.trim();
    let total = if total == "*" {
        None
    } else {
        Some(total.parse::<u64>().ok()?)
    };
    Some((start, total))
}

/// 流式下载安装包，带进度推送与断线续传。
///
/// GitHub Release 资源支持 `Range` 请求：中途断流（代理抖动、连接重置、
/// 单次读取超时等）时保留已收到的字节，带 `Range: bytes=<已下载>-` 重新
/// 请求同一地址，返回 206 时接着写；若服务器忽略 Range 返回 200，则从头重下。
/// 重试之间短暂等待，次数耗尽后返回带底层原因的错误。
async fn download_asset_resumable(
    client: &reqwest::Client,
    url: &str,
    app: &tauri::AppHandle,
) -> Result<(Vec<u8>, Option<u64>), String> {
    const MAX_ATTEMPTS: u32 = 5;
    // 进度按 256 KB 节流，避免每收到一小块就跨进程推一次事件。
    const PROGRESS_STEP: u64 = 256 * 1024;

    let mut bytes: Vec<u8> = Vec::new();
    let mut total: Option<u64>;
    let mut next_report = PROGRESS_STEP;
    let mut last_error = String::from("下载安装包失败");

    for attempt in 1..=MAX_ATTEMPTS {
        if attempt > 1 {
            tokio::time::sleep(std::time::Duration::from_secs(attempt as u64 - 1)).await;
        }
        let mut req = client.get(url).header("User-Agent", "Nexus-Updater");
        if !bytes.is_empty() {
            req = req.header(reqwest::header::RANGE, format!("bytes={}-", bytes.len()));
        }
        let response = match req.send().await {
            Ok(r) => r,
            Err(e) => {
                last_error = nx_errp(
                    "CMD_DOWNLOAD_FAILED",
                    &[("detail", error_chain(&e))],
                    format!("下载安装包失败：{}", error_chain(&e)),
                );
                continue;
            }
        };
        let status = response.status();
        if !status.is_success() {
            last_error = nx_errp(
                "CMD_DOWNLOAD_HTTP",
                &[("status", status.to_string())],
                format!("下载安装包失败：HTTP {status}"),
            );
            // 4xx（除 408/429）重试无意义，直接返回。
            if status.is_client_error() && status.as_u16() != 408 && status.as_u16() != 429 {
                return Err(last_error);
            }
            continue;
        }
        let content_length = response.content_length();
        if status == reqwest::StatusCode::PARTIAL_CONTENT {
            match content_range_start_total(response.headers()) {
                Some((start, range_total)) if start == bytes.len() as u64 => {
                    total = range_total.or_else(|| content_length.map(|n| n + bytes.len() as u64));
                }
                _ => {
                    // 续传起点与本地数据对不上：丢弃已下载内容，从头重下。
                    bytes.clear();
                    next_report = PROGRESS_STEP;
                    continue;
                }
            }
        } else {
            // 200 OK：服务器忽略 Range（或首次下载），从头开始。
            if !bytes.is_empty() {
                bytes.clear();
                next_report = PROGRESS_STEP;
            }
            total = content_length;
        }
        let mut stream = response;
        let mut interrupted = false;
        loop {
            match stream.chunk().await {
                Ok(Some(chunk)) => {
                    bytes.extend_from_slice(&chunk);
                    let downloaded = bytes.len() as u64;
                    if downloaded >= next_report || total == Some(downloaded) {
                        emit_update_progress(app, "downloading", downloaded, total);
                        next_report = downloaded + PROGRESS_STEP;
                    }
                }
                Ok(None) => break,
                Err(e) => {
                    last_error = nx_errp(
                        "CMD_DOWNLOAD_FAILED",
                        &[("detail", error_chain(&e))],
                        format!("下载安装包失败：{}", error_chain(&e)),
                    );
                    interrupted = true;
                    break;
                }
            }
        }
        let downloaded = bytes.len() as u64;
        // 数据已收齐时，即使连接在收尾阶段报错也视为成功。
        if let Some(expected) = total {
            if downloaded == expected {
                emit_update_progress(app, "downloading", downloaded, total);
                return Ok((bytes, total));
            }
        }
        if !interrupted {
            if total.is_none() {
                emit_update_progress(app, "downloading", downloaded, Some(downloaded));
                return Ok((bytes, Some(downloaded)));
            }
            // 流正常结束但长度与 Content-Length 不符：当作断流续传。
            last_error = nx_errp(
                "CMD_DOWNLOAD_INCOMPLETE",
                &[
                    ("downloaded", downloaded.to_string()),
                    ("total", total.unwrap_or(0).to_string()),
                ],
                format!(
                    "下载安装包不完整（已收到 {downloaded} / {} 字节）",
                    total.unwrap_or(0)
                ),
            );
        }
        // 保留已下载字节，下一轮带 Range 续传。
        emit_update_progress(app, "downloading", downloaded, total);
    }
    Err(nx_errp(
        "CMD_DOWNLOAD_RETRIES_EXHAUSTED",
        &[
            ("detail", last_error.clone()),
            ("attempts", MAX_ATTEMPTS.to_string()),
        ],
        format!("{last_error}（已重试 {MAX_ATTEMPTS} 次）"),
    ))
}

#[tauri::command]
pub async fn updater_install(
    app: tauri::AppHandle,
    asset_name: Option<String>,
) -> Result<serde_json::Value, String> {
    let repo = updater_repo();
    if repo.is_empty() {
        return Err(nx_err(
            "CMD_UPDATER_NOT_CONFIGURED",
            "未配置更新仓库（updater_repo）",
        ));
    }
    emit_update_progress(&app, "resolving", 0, None);
    let client = crate::state::http_client_checked(30).map_err(|e| e.to_string())?;
    // 解析版本号并确定安装包名：不依赖 API。版本优先取用户指定，其次静态通道。
    let version = resolve_updater_version(&repo, &client, None, asset_name.as_deref()).await?;
    let version = version.trim_start_matches('v').to_string();
    let asset_name = asset_name
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default_asset_name(&version));
    let download_url =
        format!("https://github.com/{repo}/releases/download/v{version}/{asset_name}");
    // 流式下载：分块读取并推送进度，断线自动 Range 续传。
    // 不能用上面 30 秒总超时的 client：总时限覆盖整个响应体读取，大安装包必然中途被掐断。
    let download_client = crate::state::http_download_client().map_err(|e| e.to_string())?;
    let manual_hint = format!(
        "\n{}",
        nx_errp(
            "CMD_MANUAL_DOWNLOAD_HINT",
            &[("url", download_url.clone())],
            format!("可手动下载安装包：{download_url}")
        )
    );
    let (bytes, total) = download_asset_resumable(&download_client, &download_url, &app)
        .await
        .map_err(|e| format!("{e}{manual_hint}"))?;
    let downloaded = bytes.len() as u64;
    emit_update_progress(&app, "verifying", downloaded, total);
    // SEC-004: 先下载校验清单，再校验安装包哈希；任何一步失败都不提权启动。
    let sums_url = format!("https://github.com/{repo}/releases/download/v{version}/SHA256SUMS.txt");
    let sums_text = client
        .get(&sums_url)
        .header("User-Agent", "Nexus-Updater")
        .send()
        .await
        .map_err(|e| {
            nx_errp(
                "CMD_CHECKSUM_LIST_DOWNLOAD_FAILED",
                &[("detail", error_chain(&e)), ("hint", manual_hint.clone())],
                format!("下载校验清单失败：{}{manual_hint}", error_chain(&e)),
            )
        })?
        .error_for_status()
        .map_err(|e| {
            nx_errp(
                "CMD_CHECKSUM_LIST_UNAVAILABLE",
                &[("detail", error_chain(&e)), ("hint", manual_hint.clone())],
                format!("校验清单不可用：{}{manual_hint}", error_chain(&e)),
            )
        })?
        .text()
        .await
        .map_err(|e| {
            nx_errp(
                "CMD_CHECKSUM_LIST_DOWNLOAD_FAILED",
                &[("detail", error_chain(&e)), ("hint", manual_hint.clone())],
                format!("下载校验清单失败：{}{manual_hint}", error_chain(&e)),
            )
        })?;
    let expected = checksum_for_asset(&sums_text, &asset_name).ok_or_else(|| {
        nx_errp(
            "CMD_CHECKSUM_ASSET_MISSING",
            &[("asset", asset_name.clone()), ("hint", manual_hint.clone())],
            format!("校验清单中找不到资源 {asset_name} 的 SHA-256{manual_hint}"),
        )
    })?;
    let actual = sha256_hex(&bytes);
    if !actual.eq_ignore_ascii_case(&expected) {
        return Err(nx_errp(
            "CMD_CHECKSUM_MISMATCH",
            &[("expected", expected.clone()), ("actual", actual.clone())],
            format!(
                "安装包 SHA-256 校验失败（期望 {}, 实际 {}），已拒绝启动安装程序",
                expected, actual
            ),
        ));
    }
    let dir = crate::core::paths::cache_dir().join("updates");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // 只用清单里的资源名做文件名，避免 asset_name 带路径分隔符写入缓存外。
    let safe_name = std::path::Path::new(&asset_name)
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty() && *s != "." && *s != "..")
        .ok_or_else(|| nx_err("CMD_INSTALLER_NAME_INVALID", "安装包文件名无效"))?;
    let path = dir.join(safe_name);
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    // 只下载、校验并缓存安装包，不在这里启动安装器：必须等用户在前端明确点
    // 「立即重启并安装」后，由 updater_launch_installer 启动。
    emit_update_progress(&app, "ready", downloaded, total);
    Ok(serde_json::json!({
        "success": true,
        "path": path.to_string_lossy(),
        "asset_name": asset_name,
        "version": version,
        "message": "安装包已下载并通过校验，等待用户确认后安装"
    }))
}

/// 用户确认后启动已下载并通过校验的安装包（UAC 提权）。
///
/// 只允许启动缓存目录 `updates/` 下真实存在的文件，避免前端被利用来提权启动任意程序。
#[tauri::command]
pub fn updater_launch_installer(path: String) -> Result<serde_json::Value, String> {
    let dir = crate::core::paths::cache_dir().join("updates");
    let target = validate_cached_installer(&dir, std::path::Path::new(&path))?;
    launch_installer_elevated(&target)?;
    Ok(
        serde_json::json!({"success": true, "path": target.to_string_lossy(), "message": "安装程序已启动"}),
    )
}

/// 校验待启动的安装包：必须真实存在、是普通文件，且规范化后位于缓存 updates 目录内。
/// 返回调用方传入的原始路径（避免 Windows `\\?\` 前缀影响 ShellExecuteW）。
fn validate_cached_installer(
    dir: &std::path::Path,
    path: &std::path::Path,
) -> Result<std::path::PathBuf, String> {
    let dir_canon = std::fs::canonicalize(dir).map_err(|e| {
        nx_errp(
            "CMD_UPDATE_CACHE_DIR_UNAVAILABLE",
            &[("e", e.to_string())],
            format!("更新缓存目录不可用：{e}"),
        )
    })?;
    let file_canon = std::fs::canonicalize(path).map_err(|_| {
        nx_err(
            "CMD_INSTALLER_MISSING",
            "安装包不存在或已被移除，请重新下载更新",
        )
    })?;
    if !file_canon.starts_with(&dir_canon) {
        return Err(nx_err(
            "CMD_INSTALLER_OUTSIDE_CACHE",
            "拒绝启动更新缓存目录之外的安装包",
        ));
    }
    let meta = std::fs::metadata(&file_canon).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err(nx_err("CMD_INSTALLER_NOT_FILE", "安装包路径不是文件"));
    }
    Ok(path.to_path_buf())
}

/// 以管理员权限启动已校验的安装包。
///
/// 旧实现 spawn `powershell -Command Start-Process -Verb RunAs`：控制台程序即使用
/// CREATE_NO_WINDOW 启动，UAC 提权也会另起一个控制台，用户会看到黑框。改用
/// ShellExecuteW 的 `runas` 谓词，由 Windows 直接弹出 UAC，不再经过任何控制台进程。
#[cfg(windows)]
fn launch_installer_elevated(path: &std::path::Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    fn wide(s: &std::ffi::OsStr) -> Vec<u16> {
        s.encode_wide().chain(std::iter::once(0)).collect()
    }

    let file = wide(path.as_os_str());
    let verb = wide(std::ffi::OsStr::new("runas"));
    let args = wide(std::ffi::OsStr::new("/S"));
    // SAFETY: 所有指针都指向以 NUL 结尾的 UTF-16 缓冲区，且在整个调用期间存活。
    let ret = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            file.as_ptr(),
            args.as_ptr(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    // ShellExecuteW 返回值 <= 32 表示失败（32 及以上才是成功句柄）。
    if ret as isize <= 32 {
        return Err(nx_errp(
            "CMD_INSTALLER_LAUNCH_FAILED_CODE",
            &[("code", (ret as isize).to_string())],
            format!(
                "启动安装程序失败（ShellExecute 返回 {}），请手动运行下载的安装包",
                ret as isize
            ),
        ));
    }
    Ok(())
}

#[cfg(not(windows))]
fn launch_installer_elevated(path: &std::path::Path) -> Result<(), String> {
    std::process::Command::new(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| {
            nx_errp(
                "CMD_INSTALLER_LAUNCH_FAILED",
                &[("e", e.to_string())],
                format!("启动安装程序失败：{e}"),
            )
        })
}

/// 更新完成后退出应用，让安装器替换正在运行的文件。
#[tauri::command]
pub fn app_exit(app: tauri::AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn fp_project_level_parse_upsert_delete_and_usage() {
        let root = std::env::temp_dir().join(format!(
            "nexus-fp-project-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let def = root.join("Demo.SemanticModel").join("definition");
        fs::create_dir_all(def.join("tables")).unwrap();
        fs::write(
            def.join("tables").join("Metric Selector.tmdl"),
            concat!(
                "table 'Metric Selector' =\n",
                "\tcolumn 'Metric Selector' =\n",
                "\t\tsourceColumn: [Value1]\n",
                "\tpartition 'Metric Selector' =\n",
                "\t\tsource =\n",
                "\t\t\texpression = { (\"营收\", NAMEOF('Sales'[Revenue]), 0) }\n",
                "\tannotation ParameterMetadata = \"{\\\"kind\\\":2}\"\n",
            ),
        )
        .unwrap();
        fs::write(
            def.join("tables").join("Sales.tmdl"),
            concat!(
                "table 'Sales' =\n",
                "\tmeasure 'Selected' = SELECTEDVALUE('Metric Selector'[Metric Selector])\n",
                "\tcolumn 'Calc' =\n",
                "\t\tdataType: String\n",
                "\t\texpression = SELECTEDVALUE('Metric Selector'[Metric Selector])\n",
            ),
        )
        .unwrap();
        let p = root.to_str().unwrap().to_owned();

        let parsed = fp_parse(p.clone(), String::new()).unwrap();
        assert_eq!(parsed["success"], true, "unexpected: {parsed}");
        assert_eq!(parsed["params"].as_array().unwrap().len(), 1);

        let usage = fp_usage(p.clone(), String::new(), "Metric Selector".into()).unwrap();
        assert_eq!(usage["count"], 2, "unexpected: {usage}");

        let param = json!({
            "name": "New Param",
            "values": [{"label": "营收", "table": "Sales", "name": "Revenue", "type": "measure"}]
        });
        let up = fp_upsert(p.clone(), String::new(), param).unwrap();
        assert_eq!(up["success"], true, "unexpected: {up}");
        assert!(def.join("tables").join("New Param.tmdl").is_file());

        let parsed = fp_parse(p.clone(), String::new()).unwrap();
        assert_eq!(parsed["params"].as_array().unwrap().len(), 2);

        let del = fp_delete(p.clone(), String::new(), "New Param".into()).unwrap();
        assert_eq!(del["success"], true, "unexpected: {del}");
        let parsed = fp_parse(p, String::new()).unwrap();
        assert_eq!(parsed["params"].as_array().unwrap().len(), 1);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tool_output_truncation_keeps_short_and_marks_long() {
        assert_eq!(truncate_tool_output("abc", 10), "abc");
        assert_eq!(truncate_tool_output(&"数".repeat(10), 10), "数".repeat(10));
        let long = "数".repeat(20);
        let cut = truncate_tool_output(&long, 10);
        assert!(cut.starts_with(&"数".repeat(10)));
        assert!(!cut.starts_with(&"数".repeat(11)));
        assert!(cut.contains("原始 20 字符"));
        assert!(cut.contains("仅保留前 10 字符"));
    }

    #[test]
    fn validate_cached_installer_only_accepts_files_inside_updates_dir() {
        let base =
            std::env::temp_dir().join(format!("nexus-updater-validate-{}", std::process::id()));
        let updates = base.join("updates");
        std::fs::create_dir_all(&updates).unwrap();
        let inside = updates.join("NexusSetup.exe");
        std::fs::write(&inside, b"stub").unwrap();
        let outside = base.join("evil.exe");
        std::fs::write(&outside, b"stub").unwrap();
        let subdir = updates.join("nested");
        std::fs::create_dir_all(&subdir).unwrap();

        // 缓存目录内的普通文件：放行并返回原始路径。
        let ok = validate_cached_installer(&updates, &inside).unwrap();
        assert_eq!(ok, inside);
        // 目录外文件：拒绝（防任意提权启动）。
        assert!(validate_cached_installer(&updates, &outside).is_err());
        // 目录本身：拒绝。
        assert!(validate_cached_installer(&updates, &subdir).is_err());
        // 不存在的文件：拒绝。
        assert!(validate_cached_installer(&updates, &updates.join("missing.exe")).is_err());
        // 用 .. 穿越到目录外：拒绝。
        let sneaky = updates.join("..").join("evil.exe");
        assert!(validate_cached_installer(&updates, &sneaky).is_err());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn checksum_parser_reads_asset_entry() {
        let text = "# sums
abc123  other.exe
0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef  NexusSetup.exe
";
        assert_eq!(
            checksum_for_asset(text, "NexusSetup.exe").unwrap(),
            "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
        );
        assert!(checksum_for_asset(text, "missing.exe").is_none());
    }

    #[test]
    fn atom_feed_parses_latest_version_and_notes() {
        let feed = r#"<?xml version="1.0"?>
<feed><entry>
<link rel="alternate" href="https://github.com/owner/repo/releases/tag/v2.1.20"/>
<title>v2.1.20</title>
<content type="html">&lt;p&gt;Fix &amp; improve&lt;/p&gt;</content>
</entry></feed>"#;
        assert_eq!(extract_atom_version(feed).as_deref(), Some("v2.1.20"));
        assert_eq!(extract_atom_content(feed), "<p>Fix & improve</p>");
        assert_eq!(
            extract_atom_link(feed, "owner/repo"),
            "https://github.com/owner/repo/releases/tag/v2.1.20"
        );
    }

    #[test]
    fn atom_feed_parses_all_entries_and_range_is_sorted_newest_first() {
        let feed = r#"<?xml version="1.0"?>
<feed>
<entry>
<link rel="alternate" href="https://github.com/owner/repo/releases/tag/v2.2.22"/>
<title>v2.2.22</title>
<content type="html">&lt;p&gt;Fix library&lt;/p&gt;</content>
</entry>
<entry>
<link rel="alternate" href="https://github.com/owner/repo/releases/tag/v2.2.21"/>
<title>v2.2.21</title>
<content type="html">&lt;p&gt;Provenance&lt;/p&gt;</content>
</entry>
<entry>
<link rel="alternate" href="https://github.com/owner/repo/releases/tag/v2.2.20"/>
<title>v2.2.20</title>
<content type="html">&lt;p&gt;Msg platforms&lt;/p&gt;</content>
</entry>
<entry>
<link rel="alternate" href="https://github.com/owner/repo/releases/tag/v2.2.19"/>
<title>v2.2.19</title>
<content type="html">&lt;p&gt;Downloads&lt;/p&gt;</content>
</entry>
</feed>"#;
        let entries = extract_atom_entries(feed, "owner/repo");
        assert_eq!(entries.len(), 4);
        assert_eq!(entries[0].version, "2.2.22");
        assert_eq!(entries[0].notes, "<p>Fix library</p>");
        assert_eq!(
            entries[0].url,
            "https://github.com/owner/repo/releases/tag/v2.2.22"
        );
        // 当前 2.2.20 → 最新 2.2.22：只含 2.2.22 与 2.2.21，且新版本在前。
        let range = notes_in_range(&entries, "2.2.20", "2.2.22");
        let versions: Vec<&str> = range.iter().map(|r| r.version.as_str()).collect();
        assert_eq!(versions, vec!["2.2.22", "2.2.21"]);
        // 当前 2.2.19 → 最新 2.2.22：含 2.2.22 / 2.2.21 / 2.2.20（不含当前版本）。
        let range = notes_in_range(&entries, "2.2.19", "2.2.22");
        let versions: Vec<&str> = range.iter().map(|r| r.version.as_str()).collect();
        assert_eq!(versions, vec!["2.2.22", "2.2.21", "2.2.20"]);
        // 已是最新：区间为空。
        assert!(notes_in_range(&entries, "2.2.22", "2.2.22").is_empty());
    }

    #[test]
    fn version_compare_handles_v_prefix_and_semver_suffix() {
        assert!(version_newer("v2.2.22", "2.2.21"));
        assert!(version_newer("2.2.22", "v2.2.21"));
        assert!(!version_newer("2.2.21", "2.2.21"));
        assert!(version_newer("2.2.22", "2.2.22-beta.1"));
        assert_eq!(cmp_version("v2.2.22", "2.2.22"), std::cmp::Ordering::Equal);
        assert_eq!(cmp_version("2.2.9", "2.2.10"), std::cmp::Ordering::Less);
    }

    #[test]
    fn updater_static_parsers_cover_redirect_and_asset_names() {
        assert_eq!(
            extract_tag_from_url("https://github.com/o/r/releases/tag/v2.1.21").as_deref(),
            Some("v2.1.21")
        );
        assert_eq!(
            extract_tag_from_url("https://github.com/o/r/releases/latest"),
            None
        );
        assert_eq!(
            version_from_asset_name("Nexus_2.1.20_x64-setup-full.exe").as_deref(),
            Some("2.1.20")
        );
        assert_eq!(
            default_asset_name("2.1.20"),
            "Nexus_2.1.20_x64-setup-full.exe"
        );
    }

    #[test]
    fn content_range_parser_reads_start_and_total() {
        let mut headers = reqwest::header::HeaderMap::new();
        headers.insert(
            reqwest::header::CONTENT_RANGE,
            "bytes 20971520-72078280/72078281".parse().unwrap(),
        );
        assert_eq!(
            content_range_start_total(&headers),
            Some((20971520, Some(72078281)))
        );
        headers.insert(
            reqwest::header::CONTENT_RANGE,
            "bytes 100-199/*".parse().unwrap(),
        );
        assert_eq!(content_range_start_total(&headers), Some((100, None)));
        headers.insert(
            reqwest::header::CONTENT_RANGE,
            "bytes */100".parse().unwrap(),
        );
        assert_eq!(content_range_start_total(&headers), None);
        assert_eq!(
            content_range_start_total(&reqwest::header::HeaderMap::new()),
            None
        );
    }

    #[test]
    fn error_chain_includes_underlying_causes() {
        #[derive(Debug)]
        struct Inner;
        impl std::fmt::Display for Inner {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("connection reset by peer")
            }
        }
        impl std::error::Error for Inner {}

        #[derive(Debug)]
        struct Outer(Inner);
        impl std::fmt::Display for Outer {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("error decoding response body")
            }
        }
        impl std::error::Error for Outer {
            fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
                Some(&self.0)
            }
        }

        assert_eq!(
            error_chain(&Outer(Inner)),
            "error decoding response body：connection reset by peer"
        );
    }

    #[test]
    fn sha256_hex_matches_known_vector() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn sse_inband_error_reads_string_and_object_shapes() {
        assert_eq!(
            sse_inband_error(&json!({"error": "upstream boom"})),
            Some("upstream boom".to_string())
        );
        assert_eq!(
            sse_inband_error(&json!({"error": {"message": "502 from gateway"}})),
            Some("502 from gateway".to_string())
        );
        // 非错误 / 空错误不误报
        assert_eq!(sse_inband_error(&json!({"choices": []})), None);
        assert_eq!(sse_inband_error(&json!({"error": null})), None);
        assert_eq!(sse_inband_error(&json!({"error": ""})), None);
        assert_eq!(sse_inband_error(&json!({"error": {}})), None);
    }

    #[test]
    fn sse_separator_supports_lf_and_crlf() {
        // LF 分隔（"data: 1" 是 7 字节）
        assert_eq!(find_sse_separator("data: 1\n\ndata: 2"), Some((7, 2)));
        // CRLF 分隔
        assert_eq!(find_sse_separator("data: 1\r\n\r\ndata: 2"), Some((7, 4)));
        // 混合时取最先出现的
        assert_eq!(find_sse_separator("a\r\n\r\nb\n\nc"), Some((1, 4)));
        // 无分隔符
        assert_eq!(find_sse_separator("data: x"), None);
        assert_eq!(find_sse_separator(""), None);
        // 纯 CRLF 流（旧实现 find("\n\n") 会漏掉整个流）
        assert_eq!(find_sse_separator("data: {\"a\":1}\r\n\r\n"), Some((13, 4)));
    }

    #[test]
    fn append_utf8_chunk_preserves_split_multibyte_characters() {
        let text = "数据分析：中文回复 ✅\n\n";
        let mut raw = Vec::new();
        let mut out = String::new();
        // 逐字节送入：模拟中文字符被 TCP 分块拆开的场景
        for b in text.as_bytes() {
            append_utf8_chunk(&mut raw, &mut out, &[*b]);
        }
        assert_eq!(out, text);
        assert!(raw.is_empty());

        // 非法字节序列应替换而不卡死后续解析
        let mut raw = Vec::new();
        let mut out = String::new();
        append_utf8_chunk(&mut raw, &mut out, &[0xff, b'a']);
        assert_eq!(out, "\u{FFFD}a");
        assert!(raw.is_empty());
    }

    #[test]
    fn tool_round_cap_is_raise_above_six() {
        // 修复点：6 轮上限曾把长工具链会话截断在 tool_result 处
        assert!(MAX_TOOL_ROUNDS > 6);
    }

    #[test]
    fn mcp_token_is_32_hex_and_unique() {
        let a = new_mcp_token();
        let b = new_mcp_token();
        assert_eq!(a.len(), 32);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    #[test]
    fn dax_format_body_honors_short_format_flag() {
        // 长行（默认）：maxLineLength=0；Compact mode（short_format=true）：maxLineLength=1
        let long = dax_format_body("SUM(Sales[Amount])", false);
        assert_eq!(long["maxLineLength"], 0);
        assert_eq!(long["dax"], "SUM(Sales[Amount])");
        let short = dax_format_body("SUM(Sales[Amount])", true);
        assert_eq!(short["maxLineLength"], 1);
        assert_eq!(short["callerApp"], "Nexus");
    }
}

// ---------------------------------------------------------------------------
// 消息平台发送（Telegram / Discord / 飞书 / 企业微信）
// ---------------------------------------------------------------------------
//
// 切分 / 截断 / 回退策略参考 Alma 本体（只读参考）：
// - Telegram：4096 码点切段；parse_mode 被拒（can't parse entities）时纯文本重发一次。
// - Discord：2000 字符切段（换行→空格→硬切，未闭合代码块带到下一段）。
// - 飞书：先 post 富文本，被拒退回 text；token 带过期缓存，失效码时清缓存重取一次。
// - 企业微信：markdown（4096 字节）分段发送；token 带过期缓存，失效码时重取一次。

/// 读取 HTTP 响应体，无论状态码都尝试解析成 JSON；返回 (状态码, 是否 2xx, JSON, 原文)。
async fn msg_read_body(resp: reqwest::Response) -> Result<(u16, bool, Value, String), String> {
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("read body failed: {e}"))?;
    let parsed: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    Ok((status.as_u16(), status.is_success(), parsed, text))
}

/// 从响应里拼一条可读的错误信息（不含 token）。
fn msg_http_error(platform: &str, code: u16, body: &Value, raw: &str) -> String {
    let desc = ["description", "message", "msg", "errmsg"]
        .iter()
        .find_map(|k| body.get(*k).and_then(Value::as_str))
        .filter(|s| !s.is_empty());
    match desc {
        Some(d) => format!("{platform} HTTP {code}: {d}"),
        None => format!(
            "{platform} HTTP {code}: {}",
            raw.chars().take(300).collect::<String>()
        ),
    }
}

/// 读 HTTP 响应：非 2xx 时优先取平台描述字段，否则带 300 字符片段；不含 token。
async fn msg_read_json(platform: &str, resp: reqwest::Response) -> Result<Value, String> {
    let (code, ok, parsed, raw) = msg_read_body(resp).await?;
    if !ok {
        return Err(msg_http_error(platform, code, &parsed, &raw));
    }
    Ok(parsed)
}

/// 读取本地图片并返回 (bytes, file_name)。
fn msg_read_image(path: &str) -> Result<(Vec<u8>, String), String> {
    let data = std::fs::read(path).map_err(|e| format!("Image not readable: {path} ({e})"))?;
    let name = std::path::Path::new(path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "image.png".to_string());
    Ok((data, name))
}

/// 按魔数猜测图片 MIME（PNG/JPEG/GIF/WebP，其他按 PNG）。
fn msg_guess_mime(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        "image/png"
    } else if bytes.starts_with(&[0xFF, 0xD8]) {
        "image/jpeg"
    } else if bytes.starts_with(b"GIF8") {
        "image/gif"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else {
        "image/png"
    }
}

/// 当前 Unix 时间戳（秒），用于 token 缓存过期判断。
fn msg_now_unix() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// 把 `msg_send` 的结果包成 Value。
fn msg_outcome(platform: &str, message_id: Option<String>) -> Result<Value, String> {
    serde_json::to_value(crate::core::messaging::SendOutcome::ok(
        platform, message_id,
    ))
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn msg_send(
    state: State<'_, Arc<AppState>>,
    platform_id: String,
    content: String,
    image_path: Option<String>,
) -> Result<Value, String> {
    use crate::core::messaging as m;
    let cfg = state.snapshot_config();
    let platform = m::parse_platforms(&Value::Object(cfg))
        .into_iter()
        .find(|p| p.id == platform_id)
        .ok_or_else(|| format!("Message platform not found: {platform_id}"))?;
    let has_image = image_path
        .as_deref()
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    if content.trim().is_empty() && !has_image {
        return Err("Message content is empty".to_string());
    }
    let missing = platform.missing_fields();
    if !missing.is_empty() {
        return Err(format!(
            "Message platform '{}' is missing fields: {}",
            platform.name,
            missing.join(", ")
        ));
    }
    if !platform.enabled {
        return Err(format!("Message platform '{}' is disabled", platform.name));
    }

    let client = state.http.clone();
    let timeout = std::time::Duration::from_secs(30);
    let image = if has_image {
        Some(msg_read_image(image_path.as_deref().unwrap_or_default())?)
    } else {
        None
    };

    match platform.platform.as_str() {
        "telegram" => send_telegram(&client, &platform, &content, image, timeout).await,
        "discord" => send_discord(&client, &platform, &content, image, timeout).await,
        "feishu" | "lark" => {
            send_feishu(&client, state.inner(), &platform, &content, timeout).await
        }
        "wecom" => send_wecom(&client, state.inner(), &platform, &content, timeout).await,
        "dingtalk" => send_dingtalk(&client, &platform, &content, timeout).await,
        other => Err(format!("Unsupported message platform: {other}")),
    }
}

/// Telegram 发一段文本：先带 Markdown 解析模式；若被拒（can't parse entities）
/// 则去掉 parse_mode 以纯文本重发一次，避免 Markdown 特殊字符导致整条发不出去。
async fn telegram_send_text(
    client: &reqwest::Client,
    base: &str,
    chat_id: &str,
    text: &str,
    timeout: std::time::Duration,
) -> Result<Value, String> {
    use crate::core::messaging as m;
    let url = format!("{base}/sendMessage");
    let payload = m::build_telegram_payload(chat_id, text, Some("Markdown"));
    let resp = client
        .post(&url)
        .timeout(timeout)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Telegram request failed: {e}"))?;
    let (code, ok, body, raw) = msg_read_body(resp).await?;
    if ok {
        return Ok(body);
    }
    if m::telegram_is_parse_error(&body) {
        let plain = m::build_telegram_payload(chat_id, text, None);
        let resp = client
            .post(&url)
            .timeout(timeout)
            .json(&plain)
            .send()
            .await
            .map_err(|e| format!("Telegram request failed: {e}"))?;
        return msg_read_json("Telegram", resp).await;
    }
    Err(msg_http_error("Telegram", code, &body, &raw))
}

async fn send_telegram(
    client: &reqwest::Client,
    p: &crate::core::messaging::MsgPlatform,
    content: &str,
    image: Option<(Vec<u8>, String)>,
    timeout: std::time::Duration,
) -> Result<Value, String> {
    use crate::core::messaging as m;
    let base = format!("https://api.telegram.org/bot{}", p.bot_token);
    let mut last_id: Option<String> = None;
    let mut remaining: String = content.to_string();

    if let Some((bytes, file_name)) = image {
        let mime = msg_guess_mime(&bytes);
        let part = reqwest::multipart::Part::bytes(bytes)
            .file_name(file_name)
            .mime_str(mime)
            .map_err(|e| e.to_string())?;
        // caption 上限 1024 码点；超出的部分走下面的文本消息继续发
        let chars: Vec<char> = remaining.chars().collect();
        let caption: String = chars
            .iter()
            .take(m::TELEGRAM_CAPTION_LIMIT)
            .collect::<String>();
        remaining = if chars.len() > m::TELEGRAM_CAPTION_LIMIT {
            chars[m::TELEGRAM_CAPTION_LIMIT..].iter().collect()
        } else {
            String::new()
        };
        let mut form = reqwest::multipart::Form::new()
            .part("photo", part)
            .text("chat_id", p.chat_id.clone());
        if !caption.trim().is_empty() {
            form = form.text("caption", caption);
        }
        let resp = client
            .post(format!("{base}/sendPhoto"))
            .timeout(timeout)
            .multipart(form)
            .send()
            .await
            .map_err(|e| format!("Telegram request failed: {e}"))?;
        let body = msg_read_json("Telegram", resp).await?;
        last_id = m::parse_telegram_response(&body)?;
    }

    if !remaining.trim().is_empty() {
        for chunk in m::split_plain_text(&remaining, m::TELEGRAM_TEXT_LIMIT) {
            let body = telegram_send_text(client, &base, &p.chat_id, &chunk, timeout).await?;
            last_id = m::parse_telegram_response(&body)?;
        }
    }

    msg_outcome("telegram", last_id)
}

async fn send_discord(
    client: &reqwest::Client,
    p: &crate::core::messaging::MsgPlatform,
    content: &str,
    image: Option<(Vec<u8>, String)>,
    timeout: std::time::Duration,
) -> Result<Value, String> {
    use crate::core::messaging as m;
    let url = format!(
        "https://discord.com/api/v10/channels/{}/messages",
        p.chat_id
    );
    let auth = format!("Bot {}", p.bot_token);
    let chunks = m::split_discord_content(content, m::DISCORD_CONTENT_LIMIT);
    let mut image = image;
    let mut last_id: Option<String> = None;

    for chunk in chunks {
        // 图片挂在第一段上：multipart（files[0] + payload_json），其余段走纯 JSON
        let body = if let Some((bytes, file_name)) = image.take() {
            let mime = msg_guess_mime(&bytes);
            let part = reqwest::multipart::Part::bytes(bytes)
                .file_name(file_name)
                .mime_str(mime)
                .map_err(|e| e.to_string())?;
            let form = reqwest::multipart::Form::new()
                .part("files[0]", part)
                .text("payload_json", m::build_discord_payload(&chunk).to_string());
            let resp = client
                .post(&url)
                .header(reqwest::header::AUTHORIZATION, &auth)
                .timeout(timeout)
                .multipart(form)
                .send()
                .await
                .map_err(|e| format!("Discord request failed: {e}"))?;
            msg_read_json("Discord", resp).await?
        } else {
            let resp = client
                .post(&url)
                .header(reqwest::header::AUTHORIZATION, &auth)
                .timeout(timeout)
                .json(&m::build_discord_payload(&chunk))
                .send()
                .await
                .map_err(|e| format!("Discord request failed: {e}"))?;
            msg_read_json("Discord", resp).await?
        };
        last_id = m::parse_discord_response(&body)?;
    }

    msg_outcome("discord", last_id)
}

/// 飞书 / Lark 的显示名（两者 API 相同，仅域名不同）。
fn feishu_label(platform: &str) -> &'static str {
    if platform == "lark" {
        "Lark"
    } else {
        "Feishu"
    }
}

/// 取飞书 / Lark 的 tenant_access_token：先看内存缓存，过期/没有才请求；成功写入缓存。
/// 域名按 `p.platform` 选择（feishu → open.feishu.cn，lark → open.larksuite.com）。
async fn feishu_token(
    client: &reqwest::Client,
    st: &AppState,
    p: &crate::core::messaging::MsgPlatform,
    timeout: std::time::Duration,
) -> Result<String, String> {
    use crate::core::messaging as m;
    let label = feishu_label(&p.platform);
    // 缓存 key 带上平台类型，避免同一个 app_id 在飞书/Lark 之间串用
    let key = format!("{}:{}", p.platform, p.app_id);
    let now = msg_now_unix();
    if let Ok(cache) = st.msg_tokens.lock() {
        if let Some(t) = cache.get(&key, now) {
            return Ok(t.to_string());
        }
    }
    let resp = client
        .post(m::feishu_token_url(&p.platform))
        .timeout(timeout)
        .json(&m::build_feishu_token_payload(&p.app_id, &p.app_secret))
        .send()
        .await
        .map_err(|e| format!("{label} token request failed: {e}"))?;
    let body = msg_read_json(label, resp).await?;
    let (token, expire) = m::parse_feishu_token_response(&body)?;
    if let Ok(mut cache) = st.msg_tokens.lock() {
        cache.put(key, m::CachedToken::new(token.clone(), expire, now));
    }
    Ok(token)
}

/// 发一条飞书 / Lark 消息（用给定的 token）。
async fn feishu_send_once(
    client: &reqwest::Client,
    platform: &str,
    token: &str,
    payload: &Value,
    timeout: std::time::Duration,
) -> Result<Value, String> {
    use crate::core::messaging as m;
    let label = feishu_label(platform);
    let resp = client
        .post(m::feishu_message_url(platform))
        .bearer_auth(token)
        .timeout(timeout)
        .json(payload)
        .send()
        .await
        .map_err(|e| format!("{label} message request failed: {e}"))?;
    msg_read_json(label, resp).await
}

async fn send_feishu(
    client: &reqwest::Client,
    st: &AppState,
    p: &crate::core::messaging::MsgPlatform,
    content: &str,
    timeout: std::time::Duration,
) -> Result<Value, String> {
    use crate::core::messaging as m;
    let key = format!("{}:{}", p.platform, p.app_id);
    let mut token = feishu_token(client, st, p, timeout).await?;

    // 先试 post（富文本 md），再退回 text；post 报文过大时直接用 text
    let mut attempts: Vec<Value> = Vec::new();
    if let Some(post) = m::build_feishu_post_payload(&p.chat_id, content) {
        attempts.push(post);
    }
    attempts.push(m::build_feishu_text_payload(&p.chat_id, content));

    let mut last_body = Value::Null;
    for (i, payload) in attempts.iter().enumerate() {
        last_body = feishu_send_once(client, &p.platform, &token, payload, timeout).await?;
        // token 失效 → 清缓存重取一次再发
        if m::feishu_should_retry_token(&last_body) {
            if let Ok(mut cache) = st.msg_tokens.lock() {
                cache.invalidate(&key);
            }
            token = feishu_token(client, st, p, timeout).await?;
            last_body = feishu_send_once(client, &p.platform, &token, payload, timeout).await?;
        }
        if last_body.get("code").and_then(Value::as_i64) == Some(0) {
            break;
        }
        // 还有备选格式（post → text）就继续试
        if i + 1 >= attempts.len() {
            break;
        }
    }

    let message_id = m::parse_feishu_message_response(&last_body)?;
    msg_outcome(&p.platform, message_id)
}

/// 取企业微信 access_token：先看内存缓存，过期/没有才请求；成功写入缓存。
async fn wecom_token(
    client: &reqwest::Client,
    st: &AppState,
    p: &crate::core::messaging::MsgPlatform,
    timeout: std::time::Duration,
) -> Result<String, String> {
    use crate::core::messaging as m;
    let key = format!("wecom:{}", p.corp_id);
    let now = msg_now_unix();
    if let Ok(cache) = st.msg_tokens.lock() {
        if let Some(t) = cache.get(&key, now) {
            return Ok(t.to_string());
        }
    }
    let resp = client
        .get("https://qyapi.weixin.qq.com/cgi-bin/gettoken")
        .timeout(timeout)
        .query(&m::build_wecom_token_params(&p.corp_id, &p.corp_secret))
        .send()
        .await
        .map_err(|e| format!("WeCom token request failed: {e}"))?;
    let body = msg_read_json("WeCom", resp).await?;
    let (token, expires) = m::parse_wecom_token_response(&body)?;
    if let Ok(mut cache) = st.msg_tokens.lock() {
        cache.put(key, m::CachedToken::new(token.clone(), expires, now));
    }
    Ok(token)
}

/// 发一条企业微信消息（用给定的 token）。
async fn wecom_send_once(
    client: &reqwest::Client,
    token: &str,
    payload: &Value,
    timeout: std::time::Duration,
) -> Result<Value, String> {
    let resp = client
        .post("https://qyapi.weixin.qq.com/cgi-bin/message/send")
        .timeout(timeout)
        .query(&[("access_token", token)])
        .json(payload)
        .send()
        .await
        .map_err(|e| format!("WeCom message request failed: {e}"))?;
    msg_read_json("WeCom", resp).await
}

async fn send_wecom(
    client: &reqwest::Client,
    st: &AppState,
    p: &crate::core::messaging::MsgPlatform,
    content: &str,
    timeout: std::time::Duration,
) -> Result<Value, String> {
    use crate::core::messaging as m;
    let key = format!("wecom:{}", p.corp_id);
    let mut token = wecom_token(client, st, p, timeout).await?;
    // markdown 上限 4096 字节：超长按字节切段逐条发
    let chunks = m::split_by_bytes(content, m::WECOM_MARKDOWN_LIMIT_BYTES);
    let mut last_body = Value::Null;
    for chunk in chunks {
        let payload = m::build_wecom_markdown_payload(&p.agent_id, &chunk);
        last_body = wecom_send_once(client, &token, &payload, timeout).await?;
        let errcode = last_body
            .get("errcode")
            .and_then(Value::as_i64)
            .unwrap_or(0);
        // token 失效 → 清缓存重取一次再发
        if m::wecom_should_retry_token(errcode) {
            if let Ok(mut cache) = st.msg_tokens.lock() {
                cache.invalidate(&key);
            }
            token = wecom_token(client, st, p, timeout).await?;
            last_body = wecom_send_once(client, &token, &payload, timeout).await?;
        }
    }
    let message_id = m::parse_wecom_message_response(&last_body)?;
    msg_outcome("wecom", message_id)
}

/// 钉钉自定义群机器人：POST markdown 到 webhook。
/// 配了加签密钥（`secret`）时拼上 `&timestamp=..&sign=..`；未配则直接发 webhook。
/// 只支持文本（markdown），图片参数忽略。
async fn send_dingtalk(
    client: &reqwest::Client,
    p: &crate::core::messaging::MsgPlatform,
    content: &str,
    timeout: std::time::Duration,
) -> Result<Value, String> {
    use crate::core::messaging as m;
    let timestamp_ms = msg_now_unix().saturating_mul(1000);
    let url = m::dingtalk_signed_url(&p.webhook, &p.secret, timestamp_ms);
    let payload = m::build_dingtalk_markdown_payload(content);
    let resp = client
        .post(&url)
        .timeout(timeout)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("DingTalk request failed: {e}"))?;
    let body = msg_read_json("DingTalk", resp).await?;
    let message_id = m::parse_dingtalk_response(&body)?;
    msg_outcome("dingtalk", message_id)
}
