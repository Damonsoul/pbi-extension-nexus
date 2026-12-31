//! 通过 XMLA-over-HTTP 访问 Power BI Desktop 本地 Analysis Services 实例。
//! 注意：本地 AS 默认也可能只开放 MSOLAP TCP；此实现用于已启用 XMLA HTTP 端点的场景。
//! 未启用时命令会返回明确错误，可继续使用 PBIP 离线模式。
//!
//! 本文件同时提供 MSOLAP TCP 直连的务实降级实现：
//! - 纯逻辑（连接串构造、帧编解码、参数校验）可单测；
//! - TCP 端点可达时尝试原始 XMLA/SOAP 帧；
//! - 遇到 TLS/SSPI 加密帧时给出明确错误与替代路径（HTTP XMLA / PowerShell + ADOMD.NET）。

use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::Duration as StdDuration;

const MSOLAP_DEFAULT_TIMEOUT_SECS: u64 = 60;
const MSOLAP_MAX_RESPONSE_BYTES: usize = 16 * 1024 * 1024;

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn xml_unescape(s: &str) -> String {
    s.replace("&apos;", "'")
        .replace("&quot;", "\"")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

fn envelope(body: &str) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\
<Envelope xmlns=\"http://schemas.xmlsoap.org/soap/envelope/\">\
<Header><Session xmlns=\"urn:schemas-microsoft-com:xml-analysis\" SessionId=\"\"/></Header>\
<Body>{body}</Body></Envelope>"
    )
}

async fn post_xmla(port: u16, body: &str) -> Result<String, String> {
    let url = format!("http://localhost:{port}/xmla");
    // 本地 PBI/XMLA 必须绕过 HTTP_PROXY/HTTPS_PROXY：harness 环境注入了代理，
    // 若继承会让 http://localhost:<port> 请求被转发到代理而连接失败。
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .post(&url)
        .header("Content-Type", "text/xml; charset=utf-8")
        .header(
            "SOAPAction",
            "\"urn:schemas-microsoft-com:xml-analysis:Execute\"",
        )
        .body(envelope(body))
        .send()
        .await
        .map_err(|e| format!("连接 XMLA 失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("XMLA 返回 HTTP {}", resp.status()));
    }
    let text = resp.text().await.map_err(|e| e.to_string())?;
    if text.to_lowercase().contains("<fault") {
        let msg = text
            .find("description")
            .and_then(|i| text[i..].find('>').map(|j| i + j + 1))
            .and_then(|i| text[i..].find('<').map(|j| &text[i..i + j]))
            .unwrap_or("XMLA 调用失败");
        return Err(xml_unescape(msg).chars().take(400).collect());
    }
    Ok(text)
}

/// 解析 XMLA rowset 中的 <row> 为 JSON 数组，保留列顺序。
fn parse_rows(xml: &str) -> Vec<Map<String, Value>> {
    let mut rows = Vec::new();
    let mut rest = xml;
    while let Some(pos) = rest.find("<row") {
        rest = &rest[pos + 4..];
        let open_end = match rest.find('>') {
            Some(i) => i,
            None => break,
        };
        let tag = &rest[..open_end];
        if tag.trim() == "/" {
            rest = &rest[open_end + 1..];
            continue;
        }
        let inner_start = open_end + 1;
        let inner_end = match rest[inner_start..].find("</row") {
            Some(i) => inner_start + i,
            None => break,
        };
        let inner = &rest[inner_start..inner_end];
        let mut row = Map::new();
        let mut cur = inner;
        while let Some(lt) = cur.find('<') {
            cur = &cur[lt + 1..];
            if cur.starts_with('/') || cur.starts_with('!') || cur.starts_with('?') {
                if let Some(gt) = cur.find('>') {
                    cur = &cur[gt + 1..];
                } else {
                    break;
                }
                continue;
            }
            let gt = match cur.find('>') {
                Some(i) => i,
                None => break,
            };
            let name = cur[..gt].trim().split_whitespace().next().unwrap_or("");
            cur = &cur[gt + 1..];
            let close = format!("</{name}");
            let end = cur.find(&close).unwrap_or(cur.len());
            let value = &cur[..end];
            cur = if end < cur.len() {
                &cur[end + close.len()..]
            } else {
                ""
            };
            if !name.is_empty() && !name.contains(':') {
                row.insert(
                    name.to_string(),
                    Value::String(xml_unescape(value).trim().to_string()),
                );
            }
        }
        if !row.is_empty() {
            rows.push(row);
        }
        rest = &rest[inner_end..];
    }
    rows
}

fn execute_body(statement: &str, catalog: &str) -> String {
    let catalog = if catalog.is_empty() {
        String::new()
    } else {
        format!("<Catalog>{}</Catalog>", xml_escape(catalog))
    };
    format!(
        "<Execute xmlns=\"urn:schemas-microsoft-com:xml-analysis\">\
<Command><Statement>{}</Statement></Command>\
<Properties><PropertyList>{}<Format>Tabular</Format></PropertyList></Properties>\
<Parameters/></Execute>",
        xml_escape(statement),
        catalog
    )
}

/// 连接成功后按端口记住 catalog 名，避免 catalogs()/模型树重复做 Discover。
/// 每次成功连接都会覆盖写入，因此同一端口被新实例复用时不会读到旧数据库名。
static CATALOG_CACHE: OnceLock<Mutex<HashMap<u16, String>>> = OnceLock::new();

fn catalog_cache() -> &'static Mutex<HashMap<u16, String>> {
    CATALOG_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn cached_catalog(port: u16) -> Option<String> {
    catalog_cache().lock().ok()?.get(&port).cloned()
}

pub fn remember_catalog(port: u16, db: &str) {
    if port == 0 || db.is_empty() {
        return;
    }
    if let Ok(mut cache) = catalog_cache().lock() {
        cache.insert(port, db.to_string());
    }
}

pub fn forget_catalog(port: u16) {
    if let Ok(mut cache) = catalog_cache().lock() {
        cache.remove(&port);
    }
}

pub async fn catalogs(port: u16) -> Result<Value, String> {
    if port == 0 {
        return Err("XMLA 端口号无效".to_string());
    }
    // 连接阶段已经查过 catalog：直接复用，省掉一次 HTTP Discover 往返。
    if let Some(db) = cached_catalog(port) {
        return Ok(json!({"success": true, "catalogs": [db], "cached": true}));
    }
    if !crate::core::tom_write::http_xmla_reachable(port).await {
        return Err(
            "HTTP XMLA 端点不可用（本地 Power BI Desktop 通常仅提供 MSOLAP TCP）".to_string(),
        );
    }
    let body = format!(
        "<Discover xmlns=\"urn:schemas-microsoft-com:xml-analysis\">\
<RequestType>DBSCHEMA_CATALOG</RequestType>\
<Restrictions/><Properties><PropertyList/></Properties></Discover>"
    );
    let xml = post_xmla(port, &body).await?;
    let rows = parse_rows(&xml);
    let names: Vec<String> = rows
        .iter()
        .filter_map(|r| {
            r.get("CATALOG_NAME")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .or_else(|| {
                    r.get("Catalog")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string())
                })
        })
        .collect();
    if names.is_empty() {
        return Err(
            "XMLA 端点可达，但没有发现数据库（可能是 thin report / Direct Lake 模型）".to_string(),
        );
    }
    if let Some(db) = names.first() {
        remember_catalog(port, db);
    }
    Ok(json!({"success": true, "catalogs": names}))
}

pub async fn execute(port: u16, query: &str, catalog: &str, top_n: usize) -> Result<Value, String> {
    // 优先 HTTP XMLA；本地 PBI Desktop 默认只开放 MSOLAP TCP，此时降级到
    // PowerShell + ADOMD.NET（与 connect / model_tree 同一路径）。
    // 先用 300ms 探测，避免每条 DAX 都白等 60s HTTP 超时才降级。
    let http_result = if crate::core::tom_write::http_xmla_reachable(port).await {
        post_xmla(port, &execute_body(query, catalog)).await
    } else {
        Err("HTTP XMLA 端点不可用".to_string())
    };
    match http_result {
        Ok(xml) => {
            let rows = parse_rows(&xml);
            let columns: Vec<String> = rows
                .first()
                .map(|r| r.keys().cloned().collect())
                .unwrap_or_default();
            let total = rows.len();
            let data: Vec<Value> = rows
                .into_iter()
                .take(top_n)
                .map(|r| Value::Object(r))
                .collect();
            Ok(json!({
                "success": true,
                "data": data,
                "columns": columns,
                "row_count": data.len(),
                "total": total,
                "truncated": total > top_n,
                "transport": "xmla-http",
            }))
        }
        Err(_) => {
            let native_payload = json!({
                "op": "adomd.query",
                "port": port,
                "query": query,
                "catalog": catalog,
                "topN": top_n,
            });
            // call_native 是阻塞 FFI（首次调用还要加载 ADOMD 程序集），放进阻塞线程池，
            // 避免占住 tokio worker 让其它异步命令排队。
            let native = tokio::task::spawn_blocking(move || {
                crate::core::native_dotnet::call_native(&native_payload)
            })
            .await
            .map_err(|e| format!("ADOMD 查询任务异常：{e}"))?;
            match native {
                Ok(value) => Ok(value),
                Err(native_err) => {
                    let native_ok =
                        tokio::task::spawn_blocking(crate::core::native_dotnet::native_available)
                            .await
                            .unwrap_or(false);
                    if !native_ok {
                        let mut value =
                            execute_via_adomd_powershell(port, query, catalog, top_n).await?;
                        if let Some(obj) = value.as_object_mut() {
                            obj.insert(
                                "transport".to_string(),
                                Value::String("adomd-powershell".to_string()),
                            );
                        }
                        Ok(value)
                    } else {
                        Err(native_err)
                    }
                }
            }
        }
    }
}

pub async fn column_values(
    port: u16,
    table: &str,
    column: &str,
    catalog: &str,
    top_n: usize,
) -> Result<Value, String> {
    let safe_table = table.replace('\'', "''");
    let q = format!("EVALUATE VALUES('{}'[{}])", safe_table, column);
    let res = execute(port, &q, catalog, top_n).await?;
    let columns = res
        .get("columns")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let key = columns.first().and_then(|v| v.as_str()).unwrap_or(column);
    let empty: Vec<Value> = Vec::new();
    let values: Vec<String> = res
        .get("data")
        .and_then(|v| v.as_array())
        .unwrap_or(&empty)
        .iter()
        .map(|r| {
            r.get(key)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string()
        })
        .collect();
    Ok(json!({
        "success": true,
        "values": values,
        "total": res.get("total").cloned().unwrap_or(json!(values.len())),
        "truncated": res.get("truncated").cloned().unwrap_or(json!(false)),
    }))
}

// ---------------------------------------------------------------------------
// MSOLAP TCP 直连（务实降级）
// ---------------------------------------------------------------------------

/// 截断到指定字符数（供日志/错误摘要使用）。
pub(crate) fn truncate_text(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// 清理 PowerShell CLIXML stderr：`#< CLIXML` 头、`_x00XX_` 转义（ANSI 颜色码
/// 与换行都被编码成这种形式）与多余空行。不清理的话用户看到的错误摘要全是
/// `_x001B_[31;1m` 这类乱码（拖动度量值报错弹窗即是）。
pub(crate) fn clean_clixml(s: &str) -> String {
    let mut out = s
        .replace("\r\n", "\n")
        .lines()
        .filter(|l| !l.trim().eq_ignore_ascii_case("#< CLIXML"))
        .collect::<Vec<_>>()
        .join("\n");
    // _x00XX_ → 对应字符（XX 为两位十六进制）。
    let bytes = out.as_bytes().to_vec();
    let mut rebuilt: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        // 模式：_ x 0 0 H H _
        if i + 7 < bytes.len()
            && bytes[i] == b'_'
            && bytes[i + 1] == b'x'
            && bytes[i + 2] == b'0'
            && bytes[i + 3] == b'0'
            && bytes[i + 6] == b'_'
            && bytes[i + 4].is_ascii_hexdigit()
            && bytes[i + 5].is_ascii_hexdigit()
        {
            let hex = std::str::from_utf8(&bytes[i + 4..i + 6]).unwrap_or("20");
            if let Ok(v) = u8::from_str_radix(hex, 16) {
                // ANSI 转义序列（ESC 后跟 [ ... 字母）整段丢弃。
                if v == 0x1B {
                    i += 7;
                    while i < bytes.len() && !(bytes[i].is_ascii_uppercase() || bytes[i] == b'm') {
                        i += 1;
                    }
                    if i < bytes.len() {
                        i += 1; // 吃掉结尾字母（m/A/K 等）
                    }
                    continue;
                }
                rebuilt.push(v);
                i += 7;
                continue;
            }
        }
        rebuilt.push(bytes[i]);
        i += 1;
    }
    out = String::from_utf8_lossy(&rebuilt).to_string();
    // 折叠连续空行，截断整体长度。
    let mut lines: Vec<&str> = Vec::new();
    for l in out.lines() {
        let t = l.trim_end();
        if t.is_empty() && lines.last().map(|p: &&str| p.is_empty()).unwrap_or(false) {
            continue;
        }
        lines.push(t);
    }
    truncate_text(lines.join("\n").trim(), 500)
}

/// 标准 base64 编码（无外部 crate 依赖）。
pub(crate) fn base64_encode(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((bytes.len() + 2) / 3 * 4);
    let mut i = 0;
    while i + 3 <= bytes.len() {
        let n = ((bytes[i] as u32) << 16) | ((bytes[i + 1] as u32) << 8) | (bytes[i + 2] as u32);
        out.push(ALPHABET[((n >> 18) & 63) as usize] as char);
        out.push(ALPHABET[((n >> 12) & 63) as usize] as char);
        out.push(ALPHABET[((n >> 6) & 63) as usize] as char);
        out.push(ALPHABET[(n & 63) as usize] as char);
        i += 3;
    }
    match bytes.len() - i {
        1 => {
            let n = (bytes[i] as u32) << 16;
            out.push(ALPHABET[((n >> 18) & 63) as usize] as char);
            out.push(ALPHABET[((n >> 12) & 63) as usize] as char);
            out.push_str("==");
        }
        2 => {
            let n = ((bytes[i] as u32) << 16) | ((bytes[i + 1] as u32) << 8);
            out.push(ALPHABET[((n >> 18) & 63) as usize] as char);
            out.push(ALPHABET[((n >> 12) & 63) as usize] as char);
            out.push(ALPHABET[((n >> 6) & 63) as usize] as char);
            out.push('=');
        }
        _ => {}
    }
    out
}

/// 将脚本编码成 PowerShell `-EncodedCommand` 所需的 UTF-16LE base64 字符串。
pub(crate) fn encode_powershell_command(script: &str) -> String {
    let mut utf16 = Vec::with_capacity(script.chars().count() * 2);
    for unit in script.encode_utf16() {
        utf16.extend_from_slice(&unit.to_le_bytes());
    }
    base64_encode(&utf16)
}

/// 启动 PowerShell 并返回 stdout/stderr（在 spawn_blocking 中执行，避免阻塞运行时）。
///
/// **顺序很关键：优先 pwsh（PowerShell 7 / .NET 8）**。
/// 本机实测：Power BI 的 MSOLAP 引擎会拒绝 .NET Framework 4.x 的客户端握手
/// （报 `The connection either timed out or was lost`），而 Python 版通过
/// pythonnet 加载 coreclr（net8.0）能正常连接。为与 Python 行为对齐，
/// 这里把 pwsh 放第一位；只有没装 PowerShell 7 时才回退到 powershell.exe。
///
/// 输出统一用 [`crate::core::wintext::decode`] 解码：脚本内虽已设 `OutputEncoding`
/// 为 UTF-8，但 .NET 异常消息仍可能走 ANSI 代码页，直接 `from_utf8_lossy`
/// 会把中文变成 `锟斤拷`。
pub async fn run_powershell(script: &str) -> Result<(String, String), String> {
    run_powershell_prefer(script, &["pwsh", "powershell.exe"]).await
}

/// TOM 写入专用宿主：优先 Windows PowerShell 5.1。
///
/// 实测本机 pwsh 启动即预加载 GAC 中 .NET Framework 版 AnalysisServices v14，
/// 即使随后用 LoadFile 加载随包 v19，类型解析仍被旧程序集污染；5.1 中不存在
/// 这个预加载，可以稳定构造 v19 的 TOM 对象并连上 Power BI Desktop。
/// ADOMD 查询仍走 [`run_powershell`]（pwsh 优先），不受影响。
pub async fn run_tom_powershell(script: &str) -> Result<(String, String), String> {
    run_powershell_prefer(script, &["powershell.exe", "pwsh"]).await
}

/// 按给定顺序尝试 PowerShell 宿主，返回第一个成功启动的输出。
/// 单列出来便于「仅用某一种宿主」的对照测试。
pub async fn run_powershell_prefer(
    script: &str,
    candidates: &[&str],
) -> Result<(String, String), String> {
    let encoded = encode_powershell_command(script);
    let candidates: Vec<String> = candidates.iter().map(|s| s.to_string()).collect();
    tokio::task::spawn_blocking(move || {
        let mut last_err = String::new();
        for exe in &candidates {
            let mut cmd = std::process::Command::new(exe);
            cmd.arg("-NoProfile")
                .arg("-NonInteractive")
                .arg("-ExecutionPolicy")
                .arg("Bypass")
                .arg("-EncodedCommand")
                .arg(&encoded)
                .stdin(std::process::Stdio::null());
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                // 不弹黑色控制台窗口（GUI 进程中 spawn 子进程时必需）。
                const CREATE_NO_WINDOW: u32 = 0x0800_0000;
                cmd.creation_flags(CREATE_NO_WINDOW);
            }
            match cmd.output() {
                Ok(output) => {
                    // 记录实际命中的宿主：pwsh(.NET 8) 与 powershell.exe(.NET Framework 4.x)
                    // 连接 PBI 的行为不同，排查时必须知道用的是哪个。
                    let runtime = if exe.to_ascii_lowercase().contains("pwsh") {
                        "pwsh/.NET8"
                    } else {
                        "powershell/.NETFramework"
                    };
                    crate::core::logging::log_event(
                        crate::core::logging::Level::Debug,
                        "powershell",
                        "子进程执行完成",
                        &[
                            ("exe".to_string(), exe.clone()),
                            ("runtime".to_string(), runtime.to_string()),
                            ("stdout_len".to_string(), output.stdout.len().to_string()),
                            ("stderr_len".to_string(), output.stderr.len().to_string()),
                        ],
                    );
                    return Ok((
                        crate::core::wintext::decode(&output.stdout),
                        crate::core::wintext::decode(&output.stderr),
                    ));
                }
                Err(e) => last_err = format!("{exe}: {e}"),
            }
        }
        Err(format!(
            "启动 PowerShell 失败（本机未安装 pwsh 或 powershell.exe）：{last_err}。\
             TOM/CLR 写入与 ADOMD 查询依赖 .NET 运行时。"
        ))
    })
    .await
    .map_err(|e| format!("PowerShell 后台任务异常：{e}"))?
}

/// PowerShell 输出解析：期望 stdout 为单行压缩 JSON。
/// 容错：pwsh 在某些宿主下会追加对象格式化表（如 `$model.SaveChanges()` 的
/// Impact 回显）到 stdout。这里先用 serde 整串解析，失败时尝试截取首个完整
/// JSON 对象（按括号配对）再解析，避免“trailing characters”把成功判成失败。
pub(crate) fn parse_powershell_json(stdout: &str, stderr: &str) -> Result<Value, String> {
    let trimmed = stdout.trim();
    if trimmed.is_empty() {
        return Err(format!(
            "PowerShell 未返回任何输出；stderr 摘要：{}",
            clean_clixml(stderr)
        ));
    }
    if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
        return Ok(v);
    }
    // 从首个 '{' 起括号配平，得到第一个完整 JSON 对象的字节区间。
    if let Some(start) = trimmed.find('{') {
        let bytes = trimmed.as_bytes();
        let mut depth: i32 = 0;
        let mut in_str = false;
        let mut escape = false;
        for (i, b) in bytes.iter().enumerate().skip(start) {
            let c = *b as char;
            if escape {
                escape = false;
                continue;
            }
            if c == '\\' && in_str {
                escape = true;
                continue;
            }
            if c == '"' {
                in_str = !in_str;
                continue;
            }
            if in_str {
                continue;
            }
            match c {
                '{' => depth += 1,
                '}' => {
                    depth -= 1;
                    if depth == 0 {
                        let end = i + 1;
                        if let Ok(v) = serde_json::from_str::<Value>(&trimmed[start..end]) {
                            return Ok(v);
                        }
                        break;
                    }
                }
                _ => {}
            }
        }
    }
    serde_json::from_str::<Value>(trimmed).map_err(|e| {
        format!(
            "PowerShell 输出不是合法 JSON：{e}；stdout 摘要：{}；stderr 摘要：{}",
            truncate_text(trimmed, 400),
            clean_clixml(stderr)
        )
    })
}

/// 校验并构造 ADOMD/TOM 使用的 MSOLAP 连接串。
///
/// `timeout_secs` 按 Python 旧版习惯换算为毫秒写入 `Timeout`（60s -> 60000）。
/// `catalog` 若提供会作为 `Initial Catalog` 追加，并拒绝连接串危险字符。
pub fn msolap_connection_string(
    port: u16,
    timeout_secs: u64,
    catalog: Option<&str>,
) -> Result<String, String> {
    if port == 0 {
        return Err("MSOLAP 端口号无效".to_string());
    }
    if timeout_secs == 0 || timeout_secs > 86_400 {
        return Err("MSOLAP 超时时间必须在 1..=86400 秒之间".to_string());
    }
    let mut parts = vec![
        "Provider=MSOLAP".to_string(),
        format!("Data Source=localhost:{port}"),
        format!("Timeout={}", timeout_secs.saturating_mul(1000)),
    ];
    if let Some(raw) = catalog {
        let c = raw.trim();
        if c.is_empty() {
            return Err("Initial Catalog 不能为空字符串".to_string());
        }
        if c.len() > 255
            || c.contains(';')
            || c.contains('=')
            || c.contains('"')
            || c.contains('\'')
            || c.chars().any(|ch| ch.is_control())
        {
            return Err("数据库名称包含连接串非法字符（; = 引号 控制字符），已拒绝".to_string());
        }
        parts.push(format!("Initial Catalog={c}"));
    }
    Ok(parts.join(";"))
}

/// 探测 MSOLAP TCP 端点是否可达（仅建连，不握手）。
/// 端口非法返回 Err；连不上返回 Ok(false)。
pub async fn msolap_tcp_reachable(port: u16, timeout_secs: u64) -> Result<bool, String> {
    if port == 0 {
        return Err("MSOLAP 端口号无效".to_string());
    }
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let dur = StdDuration::from_secs(timeout_secs.max(1));
    tokio::task::spawn_blocking(move || TcpStream::connect_timeout(&addr, dur).is_ok())
        .await
        .map_err(|e| format!("MSOLAP TCP 探测任务异常：{e}"))
}

/// 构造 MSOLAP TCP 请求帧：原始 XMLA/SOAP 信封的 UTF-8 字节。
pub fn encode_tcp_request(envelope_xml: &str) -> Vec<u8> {
    envelope_xml.as_bytes().to_vec()
}

fn is_xml_response(s: &str) -> bool {
    let t = s.trim_start_matches('\u{feff}').trim_start();
    t.starts_with("<?xml")
        || t.starts_with("<Envelope")
        || t.starts_with("<SOAP")
        || t.contains("<Envelope")
}

/// 解析 MSOLAP TCP 响应帧。
/// 支持：① 原始 XML；② 4 字节小端长度前缀帧；③ 加密/二进制帧返回明确降级错误。
pub fn decode_tcp_response(bytes: &[u8]) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("MSOLAP TCP 响应为空".to_string());
    }
    // 先尝试 4 字节小端长度前缀帧：前缀本身常含 0 字节（如长度 55 -> [55,0,0,0]），
    // 因此不能在解析前缀前用 contains(&0) 判定二进制，否则合法帧会被误杀。
    if bytes.len() >= 4 {
        let len = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize;
        if len > 0 && len <= bytes.len() - 4 {
            let payload = &bytes[4..4 + len];
            if is_xml_response(&String::from_utf8_lossy(payload)) {
                return Ok(String::from_utf8_lossy(payload).into_owned());
            }
        }
    }
    let text = String::from_utf8_lossy(bytes).into_owned();
    if is_xml_response(&text) {
        return Ok(text);
    }
    if bytes.contains(&0) {
        return Err(
            "MSOLAP TCP 返回二进制帧（通常表示 TLS/SSPI 加密），Rust 侧无对应协议栈，无法直接解析。"
                .to_string(),
        );
    }
    Err("MSOLAP TCP 返回的不是可识别的 XMLA/SOAP 响应帧（可能为专有加密协议）。".to_string())
}

fn tcp_degradation_error(conn: &str, reason: &str) -> String {
    format!(
        "MSOLAP TCP 直连失败（{reason}；连接串：{conn}）。\
         MSOLAP 通常使用加密的专有协议（TLS/SSPI），Rust 侧未内建该协议栈。\
         可选替代路径：① 使用已启用 XMLA HTTP 端点的 http://localhost:<port>/xmla \
         （本模块 catalogs / execute / column_values）；\
         ② 通过 PowerShell + ADOMD.NET 查询（execute_via_adomd_powershell）。"
    )
}

/// 对 MSOLAP TCP 端点执行 DAX 查询的最佳努力实现。
///
/// 连接可达即尝试发送原始 XMLA/SOAP 帧并解析行集；遇到加密/专有帧时
/// 返回带替代路径的明确错误，而不是静默失败。
pub async fn execute_tcp(
    port: u16,
    query: &str,
    catalog: &str,
    top_n: usize,
) -> Result<Value, String> {
    if port == 0 {
        return Err("MSOLAP 端口号无效".to_string());
    }
    if query.trim().is_empty() {
        return Err("DAX 查询不能为空".to_string());
    }
    let conn = msolap_connection_string(port, MSOLAP_DEFAULT_TIMEOUT_SECS, Some(catalog))?;
    let request = encode_tcp_request(&envelope(&execute_body(query, catalog)));
    let addr = SocketAddr::from(([127, 0, 0, 1], port));

    let response = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let connect_dur = StdDuration::from_secs(MSOLAP_DEFAULT_TIMEOUT_SECS);
        let mut stream = TcpStream::connect_timeout(&addr, connect_dur)
            .map_err(|e| format!("连接 {addr} 失败：{e}"))?;
        stream
            .set_write_timeout(Some(connect_dur))
            .map_err(|e| format!("设置写超时失败：{e}"))?;
        stream
            .set_read_timeout(Some(StdDuration::from_secs(5)))
            .map_err(|e| format!("设置读超时失败：{e}"))?;
        stream
            .write_all(&request)
            .map_err(|e| format!("发送 XMLA 请求帧失败：{e}"))?;
        stream
            .flush()
            .map_err(|e| format!("刷新 TCP 流失败：{e}"))?;

        let mut buf = Vec::new();
        let mut chunk = [0u8; 8192];
        loop {
            match stream.read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => {
                    buf.extend_from_slice(&chunk[..n]);
                    if buf.len() >= MSOLAP_MAX_RESPONSE_BYTES {
                        break;
                    }
                }
                // 读超时视为响应结束；MSOLAP 不会主动关闭连接
                Err(_) => break,
            }
        }
        Ok(buf)
    })
    .await
    .map_err(|e| format!("MSOLAP TCP 后台任务异常：{e}"))??;

    let xml = decode_tcp_response(&response).map_err(|e| tcp_degradation_error(&conn, &e))?;
    let rows = parse_rows(&xml);
    let columns: Vec<String> = rows
        .first()
        .map(|r| r.keys().cloned().collect())
        .unwrap_or_default();
    let total = rows.len();
    let data: Vec<Value> = rows.into_iter().take(top_n).map(Value::Object).collect();
    Ok(json!({
        "success": true,
        "data": data,
        "columns": columns,
        "row_count": data.len(),
        "total": total,
        "truncated": total > top_n,
        "transport": "msolap-tcp",
    }))
}

const ADOMD_QUERY_TEMPLATE: &str = r#"$ErrorActionPreference = 'Stop'
# 强制 UTF-8 输出：否则中文 .NET 异常消息会按 ANSI 代码页写出，Rust 侧解码成乱码。
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$p = '__PAYLOAD__' | ConvertFrom-Json
# 本机 PBI Desktop 的 MSOLAP 依赖 ADOMD.NET DLL，通常不在 GAC：
# 必须按绝对路径 LoadFrom（与 Python 版 init_clr 一致），并给出可诊断的搜索路径。
$dlls = @('Microsoft.AnalysisServices.Core.dll','Microsoft.AnalysisServices.AdomdClient.dll')
$loadErrors = @()
# PowerShell 宿主可能已经预加载同名程序集（特别是 Core.dll）。此时 LoadFrom 会报
# “Assembly with same name is already loaded”，但类型其实已可用；不能把这个错误
# 当成加载失败，更不能继续 fallback 到 Assembly.Load（磁盘 DLL 不在 GAC 时会失败）。
function Assembly-Usable([string]$simpleName) {
    foreach ($a in [System.AppDomain]::CurrentDomain.GetAssemblies()) {
        try { if ($a.GetName().Name -eq $simpleName) { return $true } } catch { }
    }
    return $false
}
function Assembly-LoadedType([string]$simpleName, [string]$typeName) {
    foreach ($a in [System.AppDomain]::CurrentDomain.GetAssemblies()) {
        try {
            if ($a.GetName().Name -eq $simpleName -and $a.GetType($typeName, $false)) { return $true }
        } catch { }
    }
    return $false
}
foreach ($dll in $dlls) {
    $done = $false
    $simpleName = [System.IO.Path]::GetFileNameWithoutExtension($dll)
    $probe = if ($simpleName -eq 'Microsoft.AnalysisServices.AdomdClient') { 'Microsoft.AnalysisServices.AdomdClient.AdomdConnection' } else { 'Microsoft.AnalysisServices.Core.Server' }
    # 同名程序集已加载但业务类型不可解析时，说明上下文不对（例如加载进 ReflectionOnly）。
    if (Assembly-LoadedType $simpleName $probe) { $done = $true }
    if (-not $done) {
        foreach ($dir in $p.dllDirs) {
            $full = Join-Path $dir $dll
            if (Test-Path -LiteralPath $full) {
                try {
                    [System.Reflection.Assembly]::LoadFrom($full) | Out-Null
                    if (Assembly-LoadedType $simpleName $probe) { $done = $true; break }
                    $loadErrors += "LoadFrom($full) 未暴露 $probe"
                }
                catch {
                    $msg = $_.Exception.Message
                    # 竞态或宿主预热：检查是否刚好已加载；否则才记为错误。
                    if (Assembly-LoadedType $simpleName $probe) { $done = $true; break }
                    $loadErrors += $msg
                }
            }
        }
    }
    if (-not $done) {
        # 最后才尝试从 GAC/应用上下文解析；失败时带上前面所有错误便于诊断。
        try {
            [System.Reflection.Assembly]::Load($dll) | Out-Null
            if (Assembly-LoadedType $simpleName $probe) { $done = $true }
        } catch { $loadErrors += $_.Exception.Message }
    }
    if (-not $done) {
        [Console]::Out.Write((@{ success = $false; msg = "无法加载 $dll。搜索目录: $($p.dllDirs -join ' | ')。错误: $($loadErrors -join '; ')" } | ConvertTo-Json -Compress -Depth 8))
        return
    }
}
try {
    $conn = [Microsoft.AnalysisServices.AdomdClient.AdomdConnection]::new()
    $cs = "Provider=MSOLAP;Data Source=localhost:$($p.port);Timeout=60000"
    if ($p.catalog) { $cs += ";Initial Catalog=$($p.catalog)" }
    $conn.ConnectionString = $cs
    $conn.Open()
    $cmd = $conn.CreateCommand()
    $cmd.CommandText = $p.query
    $reader = $cmd.ExecuteReader()
    $cols = @()
    for ($i = 0; $i -lt $reader.FieldCount; $i++) { $cols += $reader.GetName($i) }
    $rows = @()
    $n = 0
    while ($reader.Read() -and $n -lt $p.topN) {
        $o = [ordered]@{}
        for ($i = 0; $i -lt $reader.FieldCount; $i++) {
            $v = $reader.GetValue($i)
            if ($null -eq $v) { $o[$reader.GetName($i)] = $null } else { $o[$reader.GetName($i)] = [string]$v }
        }
        $rows += $o
        $n++
    }
    $reader.Close()
    [Console]::Out.Write((@{ success = $true; data = $rows; columns = $cols; row_count = $n; transport = 'adomd-powershell' } | ConvertTo-Json -Compress -Depth 8))
} catch {
    # 附带异常类型与内部异常链，便于定位是连接被拒、认证失败还是 DMV 语法问题。
    $detail = $_.Exception.Message
    if ($_.Exception.InnerException) { $detail += ' <- ' + $_.Exception.InnerException.Message }
    [Console]::Out.Write((@{ success = $false; msg = $detail; err_type = $_.Exception.GetType().FullName } | ConvertTo-Json -Compress -Depth 8))
} finally {
    if ($conn.State -eq 'Open') { try { $conn.Close() } catch { } }
    try { $conn.Dispose() } catch { }
}
"#;

/// 收集 ADOMD.NET DLL 的候选搜索目录（按优先级）。
/// 本机 PBI Desktop 的 MSOLAP 依赖这些 DLL，通常不在 GAC：
/// - 打包分发：随 exe 放到 exe 同目录或 lib/ 子目录
/// - 开发/绿色版：散落于项目 src/dax_cli/lib 与 Nuitka build_nuitka/run.dist/lib
/// - 可用环境变量 NEXUS_ADOMD_LIB（分号分隔）显式指定
fn adomd_dll_dirs() -> Vec<String> {
    const DLL: &str = "Microsoft.AnalysisServices.AdomdClient.dll";
    let mut dirs: Vec<PathBuf> = Vec::new();
    let mut push = |p: PathBuf| {
        if !dirs.contains(&p) {
            dirs.push(p);
        }
    };

    if let Ok(v) = std::env::var("NEXUS_ADOMD_LIB") {
        for part in v.split(';') {
            let part = part.trim();
            if !part.is_empty() {
                push(PathBuf::from(part));
            }
        }
    }

    // 最高优先级：随包分发的 assets/lib（tauri bundle resources 会把 assets/ 放到 exe 同级）。
    // 这条必须排在最前——否则打包后 exe 在 Program Files 下，会一路向上找不到 DLL。
    let assets_lib = crate::core::paths::assets_dir().join("lib");
    push(assets_lib);

    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|x| x.to_path_buf()));
    let cwd = std::env::current_dir().ok();

    if let Some(ref d) = exe_dir {
        push(d.clone());
        push(d.join("lib"));
        push(d.join("resources").join("lib"));
        // Tauri 打包后资源可能落在 resources/assets/lib
        push(d.join("resources").join("assets").join("lib"));
    }

    let bases: Vec<PathBuf> = vec![exe_dir, cwd].into_iter().flatten().collect();
    for base in bases {
        let mut cur = base;
        for _ in 0..8 {
            push(cur.join("lib"));
            push(cur.join("src").join("dax_cli").join("lib"));
            push(cur.join("build_nuitka").join("run.dist").join("lib"));
            push(cur.join("assets").join("lib"));
            if !cur.pop() {
                break;
            }
        }
    }

    let existing: Vec<String> = dirs
        .iter()
        .filter(|d| d.join(DLL).is_file())
        .map(|d| d.to_string_lossy().into_owned())
        .collect();
    if !existing.is_empty() {
        return existing;
    }
    dirs.into_iter()
        .map(|d| d.to_string_lossy().into_owned())
        .collect()
}

/// 构造通过 PowerShell + ADOMD.NET 执行 DAX 查询的脚本（可交给外部执行）。
/// 用户数据以 JSON 载荷嵌入（单引号转义），避免 PowerShell 注入。
pub fn build_adomd_query_powershell_script(
    port: u16,
    query: &str,
    catalog: &str,
    top_n: usize,
) -> Result<String, String> {
    if port == 0 {
        return Err("MSOLAP 端口号无效".to_string());
    }
    if query.trim().is_empty() {
        return Err("DAX 查询不能为空".to_string());
    }
    let payload = json!({
        "port": port,
        "query": query,
        "catalog": catalog,
        "topN": top_n,
        "dllDirs": adomd_dll_dirs(),
    });
    let text = serde_json::to_string(&payload).map_err(|e| format!("载荷序列化失败：{e}"))?;
    Ok(ADOMD_QUERY_TEMPLATE.replace("__PAYLOAD__", &text.replace('\'', "''")))
}

/// 通过 PowerShell + ADOMD.NET 执行 DAX 查询（TCP 加密时的可用降级路径）。
pub async fn execute_via_adomd_powershell(
    port: u16,
    query: &str,
    catalog: &str,
    top_n: usize,
) -> Result<Value, String> {
    use crate::core::logging;
    const MOD: &str = "pbi.adomd";
    let started = std::time::Instant::now();
    let script = build_adomd_query_powershell_script(port, query, catalog, top_n)?;
    logging::info_with(
        MOD,
        "ADOMD 查询开始",
        &[
            ("port", port.to_string()),
            (
                "catalog",
                if catalog.is_empty() {
                    "(空)".into()
                } else {
                    catalog.to_string()
                },
            ),
            ("query", query.to_string()),
        ],
    );
    let (stdout, stderr) = match run_powershell(&script).await {
        Ok(v) => v,
        Err(e) => {
            logging::error_with(
                MOD,
                "PowerShell 启动失败",
                &[("port", port.to_string()), ("err", e.clone())],
            );
            return Err(e);
        }
    };
    let elapsed = started.elapsed().as_millis();
    if !stderr.trim().is_empty() {
        logging::log_event(
            logging::Level::Warn,
            MOD,
            "PowerShell 写入了 stderr",
            &[
                ("port".to_string(), port.to_string()),
                ("stderr".to_string(), truncate_text(stderr.trim(), 1000)),
            ],
        );
    }
    let value = match parse_powershell_json(&stdout, &stderr) {
        Ok(v) => v,
        Err(e) => {
            logging::error_with(
                MOD,
                "PowerShell 输出无法解析",
                &[
                    ("port", port.to_string()),
                    ("elapsed_ms", elapsed.to_string()),
                    ("stdout", truncate_text(stdout.trim(), 800)),
                    ("err", e.clone()),
                ],
            );
            return Err(e);
        }
    };
    if value.get("success").and_then(Value::as_bool) == Some(true) {
        logging::info_with(
            MOD,
            "ADOMD 查询成功",
            &[
                ("port", port.to_string()),
                ("elapsed_ms", elapsed.to_string()),
                (
                    "rows",
                    value
                        .get("row_count")
                        .map(|v| v.to_string())
                        .unwrap_or_default(),
                ),
            ],
        );
        Ok(value)
    } else {
        let msg = value
            .get("msg")
            .and_then(Value::as_str)
            .unwrap_or("ADOMD 查询失败");
        let err_type = value.get("err_type").and_then(Value::as_str).unwrap_or("");
        logging::error_with(
            MOD,
            "ADOMD 查询失败",
            &[
                ("port", port.to_string()),
                ("elapsed_ms", elapsed.to_string()),
                ("err_type", err_type.to_string()),
                ("msg", msg.to_string()),
            ],
        );
        // 把异常类型拼进错误串，前端弹窗与日志能直接看出「连接被拒 / 认证失败 / 语法错误」。
        let suffix = if err_type.is_empty() {
            String::new()
        } else {
            format!("（{err_type}）")
        };
        Err(format!(
            "ADOMD 查询失败{suffix}：{msg}。请确保本机已安装 ADOMD.NET 且 Power BI 实例开放 MSOLAP TCP。"
        ))
    }
}

/// 模型树降级路径：通过 PowerShell + ADOMD.NET 查询 DMV，
/// 返回与 tom_write::model_tree 完全相同的 JSON 结构
/// {success, catalog, table_count, tables:[{name, columns:[String], measures:[Object]}]}。
#[derive(Default)]
struct AdomdTableAgg {
    columns: Vec<String>,
    measures: Vec<Value>,
}

/// 大小写不敏感且兼容多套列名的行字段读取（与 tom_write::row_get 语义一致）。
fn adomd_row_get(row: &Map<String, Value>, names: &[&str]) -> Option<String> {
    for n in names {
        if let Some(v) = row.get(*n).and_then(Value::as_str) {
            if !v.is_empty() {
                return Some(v.to_string());
            }
        }
    }
    for (k, v) in row {
        if let Some(val) = v.as_str() {
            if !val.is_empty() && names.iter().any(|n| k.eq_ignore_ascii_case(n)) {
                return Some(val.to_string());
            }
        }
    }
    None
}

/// 解析 ADOMD DBSCHEMA_CATALOGS 查询结果中的第一个库名。
pub fn first_catalog_from_adomd(result: &Value) -> String {
    result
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
        .to_string()
}

/// 连接辅助：先 HTTP XMLA Discover，失败（本机 PBI Desktop 常见）降级
/// PowerShell + ADOMD.NET。返回第一个库名，两种通道都拿不到时为空串。
pub async fn resolve_catalog(port: u16) -> String {
    if let Ok(v) = catalogs(port).await {
        if let Some(db) = v
            .get("catalogs")
            .and_then(|c| c.get(0))
            .and_then(|c| c.as_str())
        {
            return db.to_string();
        }
    }
    let query = "SELECT [CATALOG_NAME] FROM $SYSTEM.DBSCHEMA_CATALOGS";
    match crate::core::native_dotnet::native_catalog(port) {
        Ok(catalog) if !catalog.is_empty() => catalog,
        _ => match execute_via_adomd_powershell(port, query, "", 1).await {
            Ok(result) => first_catalog_from_adomd(&result),
            Err(_) => String::new(),
        },
    }
}

pub async fn model_tree_via_adomd(port: u16, catalog: &str) -> Result<Value, String> {
    if port == 0 {
        return Err("MSOLAP 端口号无效".to_string());
    }
    if catalog.trim().is_empty() {
        return Err("catalog 不能为空".to_string());
    }
    // 本地 PBI Desktop 是 Tabular 模型：必须用 $SYSTEM.TMSCHEMA_* DMV，
    // 旧的多维 DMV（$SYSTEM.TABLES 等）会被服务器拒绝（"未能识别 TABLES 请求类型"）。
    // COLUMNS/MEASURES 行只有数字 TableID，需与 TABLES.ID 关联得到表名。
    let statements = [
        ("SELECT * FROM $SYSTEM.TMSCHEMA_TABLES", "TABLES"),
        ("SELECT * FROM $SYSTEM.TMSCHEMA_COLUMNS", "COLUMNS"),
        ("SELECT * FROM $SYSTEM.TMSCHEMA_MEASURES", "MEASURES"),
    ];
    // 三个 DMV 并行查询：优先复用进程内 .NET 连接到 MSOLAP；只有桥接不可用
    // 或查询失败时才启动 PowerShell 子进程。串行时单次血缘/模型树要 3 × (2~5s)，
    // 并行 + 原生桥接后总耗时 ≈ 最慢一路且不再启动子进程。
    async fn dmv_rows(
        port: u16,
        statement: &str,
        catalog: &str,
        label: &str,
    ) -> Result<Vec<Map<String, Value>>, String> {
        let native_payload = json!({
            "op": "adomd.query",
            "port": port,
            "query": statement,
            "catalog": catalog,
            "topN": 50_000,
        });
        // 阻塞 FFI 放到阻塞线程池，三路 join3 各自并行且不占用 tokio worker。
        let native = tokio::task::spawn_blocking(move || {
            crate::core::native_dotnet::call_native(&native_payload)
        })
        .await
        .map_err(|e| format!("ADOMD 查询 {label} 任务异常：{e}"))?;
        let value = match native {
            Ok(value) => value,
            Err(native_err) => {
                let native_ok =
                    tokio::task::spawn_blocking(crate::core::native_dotnet::native_available)
                        .await
                        .unwrap_or(false);
                if !native_ok {
                    execute_via_adomd_powershell(port, statement, catalog, 50_000)
                        .await
                        .map_err(|e| format!("ADOMD 查询 {label} 失败：{e}"))?
                } else {
                    return Err(format!("ADOMD 查询 {label} 失败：{native_err}"));
                }
            }
        };
        let data = value
            .get("data")
            .and_then(Value::as_array)
            .ok_or_else(|| format!("ADOMD 查询 {label} 返回结构异常：缺少 data 数组"))?;
        let mut rows: Vec<Map<String, Value>> = Vec::new();
        for row in data {
            match row {
                Value::Object(m) => rows.push(m.clone()),
                _ => return Err(format!("ADOMD 查询 {label} 返回了非对象的行")),
            }
        }
        Ok(rows)
    }
    let (tables_r, columns_r, measures_r) = futures_util::future::join3(
        dmv_rows(port, statements[0].0, catalog, statements[0].1),
        dmv_rows(port, statements[1].0, catalog, statements[1].1),
        dmv_rows(port, statements[2].0, catalog, statements[2].1),
    )
    .await;
    let all_rows: [Vec<Map<String, Value>>; 3] = [tables_r?, columns_r?, measures_r?];

    // TMSCHEMA_TABLES.ID -> Name，供 COLUMNS/MEASURES 的 TableID 关联。
    let mut id_to_table: BTreeMap<String, String> = BTreeMap::new();
    for row in &all_rows[0] {
        if let (Some(id), Some(name)) = (
            adomd_row_get(row, &["ID"]),
            adomd_row_get(row, &["Name", "TABLE_NAME"]),
        ) {
            id_to_table.insert(id, name);
        }
    }

    let mut tables: BTreeMap<String, AdomdTableAgg> = BTreeMap::new();
    for row in &all_rows[0] {
        if let Some(name) = adomd_row_get(row, &["Name", "TABLE_NAME"]) {
            tables.entry(name).or_default();
        }
    }
    for row in &all_rows[1] {
        let tid = match adomd_row_get(row, &["TableID", "TABLE_ID"]) {
            Some(t) => t,
            None => continue,
        };
        let table = match id_to_table.get(&tid) {
            Some(t) => t.clone(),
            None => continue,
        };
        // TMSCHEMA_COLUMNS 用 ExplicitName（无显式名时回退 InferredName）。
        let column = match adomd_row_get(row, &["ExplicitName", "InferredName", "COLUMN_NAME"]) {
            Some(c) => c,
            None => continue,
        };
        // 与 tom_write::model_tree / Python 版一致：跳过内部 RowNumber 列。
        if column.to_ascii_lowercase().starts_with("rownumber") {
            continue;
        }
        let agg = tables.entry(table).or_default();
        if !agg.columns.iter().any(|c| c == &column) {
            agg.columns.push(column);
        }
    }
    for row in &all_rows[2] {
        let tid = match adomd_row_get(row, &["TableID", "TABLE_ID"]) {
            Some(t) => t,
            None => continue,
        };
        let table = match id_to_table.get(&tid) {
            Some(t) => t.clone(),
            None => continue,
        };
        let name = match adomd_row_get(row, &["Name", "MEASURE_NAME"]) {
            Some(n) => n,
            None => continue,
        };
        let measure = json!({
            "name": name,
            "expression": adomd_row_get(row, &["Expression", "EXPRESSION"]).unwrap_or_default(),
            "description": adomd_row_get(row, &["Description", "DESCRIPTION"]).unwrap_or_default(),
            "format_string": adomd_row_get(row, &["FormatString", "FORMAT_STRING"]).unwrap_or_default(),
            "display_folder": adomd_row_get(row, &["DisplayFolder", "DISPLAY_FOLDER"]).unwrap_or_default(),
        });
        let agg = tables.entry(table).or_default();
        if !agg.measures.iter().any(|m| m["name"] == name) {
            agg.measures.push(measure);
        }
    }

    let table_values: Vec<Value> = tables
        .into_iter()
        .map(|(name, agg)| {
            json!({
                "name": name,
                "columns": agg.columns,
                "measures": agg.measures,
            })
        })
        .collect();
    let count = table_values.len();
    Ok(json!({
        "success": true,
        "catalog": catalog,
        "table_count": count,
        "tables": table_values,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn powershell_json_tolerates_trailing_formatting_table() {
        // 复现用户实际输出：SaveChanges() 在 pwsh 下返回 Impact 对象，被格式化
        // 追加到 JSON 之后，旧解析器报 “trailing characters”，把成功判成失败。
        let raw = "{\"catalog\":\"c\",\"action\":\"create\",\"success\":true,\
\"transport\":\"tom-powershell\",\"table\":\"BI\",\"name\":\"门店-发起申请数\"}\
\u{1b}[32;1mImpact\u{1b}[0m \u{1b}[32;1mXmlaResults\u{1b}[0m\r\n------\r\nMicrosoft.AnalysisServices.Tabular.Obj";
        let v = parse_powershell_json(raw, "").expect("应容忍尾随表格");
        assert_eq!(v.get("success").and_then(Value::as_bool), Some(true));
        assert_eq!(
            v.get("name").and_then(Value::as_str),
            Some("门店-发起申请数")
        );

        // JSON 字符串内含花括号与转义不应破坏配平。
        let tricky = "{\"success\":true,\"msg\":\"} {not json}\"}trailing";
        let v = parse_powershell_json(tricky, "").unwrap();
        assert_eq!(v["msg"], "} {not json}");
        // 完全不是 JSON 时才报错。
        assert!(parse_powershell_json("no json here", "err").is_err());
    }

    #[test]
    fn clixml_stderr_is_cleaned_to_readable_text() {
        // 用户拖动度量值到文件夹时实际看到的 stderr（颜色码 + 换行均被 CLIXML 编码）。
        let raw = "#< CLIXML\r\n<Objs Version=\"1.1.0.1\" xmlns=\"http://schemas.microsoft.com/powershell/2004/04\">\
<S S=\"Error\">_x001B_[31;1mJoin-Path:_x001B_[0m _x000D__x000A_</S>\
<S S=\"Error\">_x001B_[36;1mLine |_x001B_[0m_x000D__x000A_</S></Objs>";
        let cleaned = clean_clixml(raw);
        assert!(!cleaned.contains("_x001B_"), "仍含 CLIXML 转义: {cleaned}");
        assert!(!cleaned.contains("CLIXML"), "仍含 CLIXML 头: {cleaned}");
        assert!(cleaned.contains("Join-Path"), "应保留错误正文: {cleaned}");
        assert!(cleaned.contains("Line |"), "应保留行号正文: {cleaned}");
        // _x000D__x000A_（CR/LF）被还原成换行。
        assert!(cleaned.contains('\n'));
        // 非 CLIXML 文本原样保留。
        assert_eq!(clean_clixml("plain message"), "plain message");
    }

    #[test]
    fn tom_runner_prefers_desktop_powershell_over_pwsh() {
        // 单元测试无法可靠断言解析到的实际 exe；这里至少锁定候选顺序，
        // 防止后续维护者把 TOM 写回 pwsh 优先而重新引入 GAC v14 冲突。
        let src = include_str!("xmla.rs");
        let p = src.find("pub async fn run_tom_powershell").unwrap();
        let mut end = (p + 300).min(src.len());
        while end > p && !src.is_char_boundary(end) {
            end -= 1;
        }
        let tail = &src[p..end];
        assert!(tail.contains("powershell.exe"));
        assert!(tail.find("powershell.exe").unwrap() < tail.find("pwsh").unwrap());
    }

    #[test]
    fn escaping_and_row_parsing() {
        assert_eq!(xml_escape("a&b"), "a&amp;b");
        let xml = "<root><row><A>1</A><B>x&amp;y</B></row></root>";
        let rows = parse_rows(xml);
        assert_eq!(rows[0].get("A").and_then(|v| v.as_str()), Some("1"));
        assert_eq!(rows[0].get("B").and_then(|v| v.as_str()), Some("x&y"));
    }

    #[test]
    fn msolap_connection_string_builds_and_validates() {
        let cs = msolap_connection_string(49213, 60, None).unwrap();
        assert_eq!(
            cs,
            "Provider=MSOLAP;Data Source=localhost:49213;Timeout=60000"
        );
        let with_catalog = msolap_connection_string(49213, 30, Some(" Sales Model ")).unwrap();
        assert_eq!(
            with_catalog,
            "Provider=MSOLAP;Data Source=localhost:49213;Timeout=30000;Initial Catalog=Sales Model"
        );
        assert!(msolap_connection_string(0, 60, None).is_err());
        assert!(msolap_connection_string(49213, 0, None).is_err());
        assert!(msolap_connection_string(49213, 60, Some("db;evil")).is_err());
        assert!(msolap_connection_string(49213, 60, Some("db=x")).is_err());
        assert!(msolap_connection_string(49213, 60, Some("db'quote")).is_err());
    }

    #[test]
    fn tcp_frame_encode_decode_handles_plain_xml_and_length_prefix() {
        let xml = "<?xml version=\"1.0\"?><Envelope><Body>ok</Body></Envelope>";
        let raw = encode_tcp_request(xml);
        assert_eq!(raw, xml.as_bytes());

        let decoded = decode_tcp_response(&raw).unwrap();
        assert!(decoded.contains("<Envelope>"));

        let framed = {
            let mut b = Vec::new();
            b.extend_from_slice(&(xml.len() as u32).to_le_bytes());
            b.extend_from_slice(xml.as_bytes());
            b
        };
        assert_eq!(decode_tcp_response(&framed).unwrap(), xml);
    }

    #[test]
    fn tcp_frame_decode_rejects_empty_and_binary_frames() {
        assert!(decode_tcp_response(&[]).is_err());
        let binary = [0u8, 1, 2, 3, 255, 0, 7];
        let err = decode_tcp_response(&binary).unwrap_err();
        assert!(err.contains("二进制") || err.contains("加密"));
        let garbage = b"not xml at all";
        assert!(decode_tcp_response(garbage).is_err());
    }

    #[test]
    fn base64_and_powershell_encoding_are_correct() {
        assert_eq!(base64_encode(b""), "");
        assert_eq!(base64_encode(b"f"), "Zg==");
        assert_eq!(base64_encode(b"fo"), "Zm8=");
        assert_eq!(base64_encode(b"foo"), "Zm9v");
        assert_eq!(base64_encode(b"foobar"), "Zm9vYmFy");
        // -EncodedCommand 使用 UTF-16LE；"A" -> 41 00 -> "QQA="
        assert_eq!(encode_powershell_command("A"), "QQA=");
    }

    #[test]
    fn adomd_powershell_script_embeds_payload_safely() {
        let script = build_adomd_query_powershell_script(
            49213,
            "EVALUATE VALUES('matt' [Column])",
            "Model",
            50,
        )
        .unwrap();
        assert!(script.contains("AdomdConnection"));
        assert!(script.contains("Provider=MSOLAP"));
        // 单引号被加倍，避免注入
        assert!(script.contains("''matt''"));
        // 已加载同名程序集不能再盲目 LoadFrom，也不能 fallback 到 Assembly.Load。
        assert!(script.contains("GetAssemblies()"));
        assert!(script.contains("Assembly-LoadedType"));
        assert!(script.contains("Microsoft.AnalysisServices.Core.Server"));
        assert!(build_adomd_query_powershell_script(0, "EVALUATE 1", "", 1).is_err());
        assert!(build_adomd_query_powershell_script(49213, "  ", "", 1).is_err());
    }

    #[test]
    fn powershell_json_parser_reports_empty_and_invalid_output() {
        let err = parse_powershell_json("", "boom").unwrap_err();
        assert!(err.contains("boom"));
        let err = parse_powershell_json("not json", "").unwrap_err();
        assert!(err.contains("合法 JSON"));
        let v = parse_powershell_json("{\"success\":true}", "").unwrap();
        assert_eq!(v["success"], true);
    }

    #[test]
    fn catalog_cache_roundtrip_and_invalidation() {
        // 用不常见端口，避免与并行测试/真实实例缓存串味。
        let port = 61234;
        forget_catalog(port);
        assert_eq!(cached_catalog(port), None);
        assert_eq!(remember_catalog(port, ""), ()); // 空名不入缓存
        assert_eq!(cached_catalog(port), None);
        remember_catalog(port, "db-first");
        assert_eq!(cached_catalog(port).as_deref(), Some("db-first"));
        // 同端口重连到新实例时以最后一次连接结果为准。
        remember_catalog(port, "db-second");
        assert_eq!(cached_catalog(port).as_deref(), Some("db-second"));
        forget_catalog(port);
        assert_eq!(cached_catalog(port), None);
    }

    #[tokio::test]
    async fn catalogs_returns_cached_catalog_without_http_probe() {
        // 绑定一个只有 TCP 监听、没有 HTTP XMLA 的端口；有缓存时应直接命中，
        // 连 300ms http_xmla_reachable 探测都不用做。
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().unwrap().port();
        remember_catalog(port, "cached-db");
        let started = std::time::Instant::now();
        let v = tokio::time::timeout(std::time::Duration::from_millis(200), catalogs(port))
            .await
            .expect("缓存命中不应超时")
            .expect("缓存命中应返回 catalog");
        assert_eq!(v["catalogs"][0], "cached-db");
        assert_eq!(v["cached"], true);
        assert!(started.elapsed() < std::time::Duration::from_millis(200));
        forget_catalog(port);
        drop(listener);
    }

    #[tokio::test]
    async fn catalogs_fails_fast_on_msolap_port() {
        // 本地 PBI Desktop 端口不提供 HTTP XMLA：catalogs 不应等满 60s。
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().unwrap().port();
        let started = std::time::Instant::now();
        let res = tokio::time::timeout(std::time::Duration::from_secs(2), catalogs(port))
            .await
            .expect("catalogs 不应等满 HTTP 超时");
        assert!(res.is_err());
        assert!(started.elapsed() < std::time::Duration::from_secs(2));
    }
}
