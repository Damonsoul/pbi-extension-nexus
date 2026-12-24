//! Power BI 本地模型的实时写入层（Rust 重写版）。
//!
//! 三条写入路径：
//! 1. XMLA-over-HTTP + TMSL（默认基础实现，无需 .NET）：度量值增删改用 XMLA `Execute`
//!    + TMSL JSON（`create` / `alter` / `delete`）；模型树用 XMLA `Discover`。
//! 2. 进程内 .NET/CLR TOM（主路径）：Rust 通过 hostfxr 加载 `NexusBridge.dll`，
//!    直接调用随包的 `Microsoft.AnalysisServices.Tabular`，不依赖 PowerShell；
//!    托管端复用连接，避免每次操作重新启动解释器。
//! 3. PowerShell + .NET/CLR TOM（兼容降级）：仅在进程内 .NET 桥接不可用时尝试。
//!
//! 所有外部输入都做 XML 转义与标识符校验，写入必须显式指定 catalog，
//! 不接受任何文件系统路径；目标实例不支持写入时返回明确中文错误并提示
//! PBIP 离线度量管理作为替代方案。

use crate::core::paths;
use crate::core::xmla::{parse_powershell_json, run_tom_powershell};
use reqwest::header::CONTENT_TYPE;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::time::Duration;

const XMLA_NS: &str = "urn:schemas-microsoft-com:xml-analysis";
const HTTP_TIMEOUT_SECS: u64 = 60;
const MAX_IDENTIFIER_CHARS: usize = 255;
const MAX_EXPRESSION_CHARS: usize = 1_000_000;
const MAX_OPTIONAL_FIELD_CHARS: usize = 4_000;

// ---------------------------------------------------------------------------
// XML 工具
// ---------------------------------------------------------------------------

/// XML 文本转义（与 xmla.rs 的顺序一致：先 & 后其他）。
fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

/// XML 文本反转义（顺序与 xml_escape 相反）。
fn xml_unescape(s: &str) -> String {
    s.replace("&apos;", "'")
        .replace("&quot;", "\"")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

/// 剥掉标签，仅保留文本，用于错误摘要。
fn strip_tags(s: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for c in s.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    out
}

fn truncate_chars(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// SOAP 信封。SessionId 留空以使用无状态会话。
fn envelope(body: &str) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\
         <Envelope xmlns=\"http://schemas.xmlsoap.org/soap/envelope/\">\
         <Header><Session xmlns=\"{XMLA_NS}\" SessionId=\"\"/></Header>\
         <Body>{body}</Body></Envelope>"
    )
}

/// 大小写不敏感地取一个 XML 标签的文本（兼容 `ns:Tag` 前缀）。
fn find_tag_ci(xml: &str, tag: &str) -> Option<String> {
    let lower = xml.to_lowercase();
    let tag_lower = tag.to_lowercase();
    let open_pat = format!("<{tag_lower}");
    let mut pos = lower.find(&open_pat);
    if pos.is_none() {
        let colon_pat = format!(":{tag_lower}");
        if let Some(p) = lower.find(&colon_pat) {
            pos = lower[..p].rfind('<');
        }
    }
    let pos = pos?;
    let after_lt = pos + 1;
    let rest = &xml[after_lt..];
    let gt = rest.find('>')?;
    let head = rest[..gt].trim();
    // 排除结束标签与自闭合标签
    if head.starts_with('/') || head.ends_with('/') {
        return None;
    }
    let start = after_lt + gt + 1;
    // 使用实际标签名（可能带 ns: 前缀）构造闭合标签
    let actual_tag = head.split_whitespace().next().unwrap_or(&tag_lower);
    let close_pat = format!("</{}>", actual_tag.to_lowercase());
    let lower2 = xml.to_lowercase();
    let rel_end = lower2.get(start..)?.find(&close_pat)?;
    let end = start + rel_end;
    Some(truncate_chars(&xml_unescape(xml[start..end].trim()), 500))
}

/// 从 SOAP Fault 中提取可读描述。
fn extract_fault(xml: &str) -> Option<String> {
    let lower = xml.to_lowercase();
    if !lower.contains("<fault") {
        return None;
    }
    for tag in ["Description", "faultstring", "Message", "error"] {
        if let Some(v) = find_tag_ci(xml, tag) {
            if !v.trim().is_empty() {
                return Some(v);
            }
        }
    }
    Some("XMLA 调用失败（服务端返回 SOAP Fault，未附带描述信息）".to_string())
}

// ---------------------------------------------------------------------------
// 输入校验（拒绝空名称、控制字符、跨库/路径类危险输入）
// ---------------------------------------------------------------------------

fn validate_identifier(s: &str, label: &str) -> Result<(), String> {
    let t = s.trim();
    if t.is_empty() {
        return Err(format!("{label}不能为空"));
    }
    if s.chars().any(|c| c.is_control()) {
        return Err(format!("{label}不能包含控制字符"));
    }
    if s.chars().count() > MAX_IDENTIFIER_CHARS {
        return Err(format!("{label}过长（最多 {MAX_IDENTIFIER_CHARS} 个字符）"));
    }
    Ok(())
}

/// catalog 为空表示“会话默认数据库”（仅用于只读 Discover）。
fn validate_catalog(catalog: &str) -> Result<(), String> {
    if catalog.trim().is_empty() {
        return Ok(());
    }
    validate_identifier(catalog, "数据库名称")?;
    if catalog.contains("..")
        || catalog.contains('/')
        || catalog.contains('\\')
        || catalog.contains(':')
    {
        return Err("数据库名称包含路径或跨库危险字符，已拒绝".to_string());
    }
    Ok(())
}

/// 写入操作必须显式指定目标 catalog，避免误写到其他模型。
fn require_catalog(catalog: &str) -> Result<(), String> {
    validate_catalog(catalog)?;
    if catalog.trim().is_empty() {
        return Err("写入操作必须显式指定数据库名称（catalog），已拒绝".to_string());
    }
    Ok(())
}

fn validate_expression(expr: &str) -> Result<(), String> {
    if expr.trim().is_empty() {
        return Err("DAX 表达式不能为空".to_string());
    }
    if expr.chars().count() > MAX_EXPRESSION_CHARS {
        return Err(format!(
            "DAX 表达式过长（最多 {MAX_EXPRESSION_CHARS} 个字符）"
        ));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// 最小 XMLA-over-HTTP 写入层
// ---------------------------------------------------------------------------

/// 根据请求体判断 SOAPAction（Discover / Execute）。
fn soap_action(body: &str) -> &'static str {
    if body.contains("<Discover") {
        "Discover"
    } else {
        "Execute"
    }
}

/// POST http://localhost:{port}/xmla，返回原始响应 XML。
/// 优先解析 SOAP Fault 的 description；传输失败用“连接 XMLA 失败”前缀标识。
async fn post_xmla(port: u16, body: &str) -> Result<String, String> {
    if port == 0 {
        return Err("XMLA 端口号无效".to_string());
    }
    let url = format!("http://localhost:{port}/xmla");
    let client = reqwest::Client::builder()
        // 本地 XMLA 必须绕过 HTTP_PROXY/HTTPS_PROXY（本机 HTTPS_PROXY=127.0.0.1:7897 会劫持请求）
        .no_proxy()
        .timeout(Duration::from_secs(HTTP_TIMEOUT_SECS))
        .build()
        .map_err(|e| format!("创建 XMLA 客户端失败：{e}"))?;
    let action = format!(
        "\"urn:schemas-microsoft-com:xml-analysis:{}\"",
        soap_action(body)
    );
    let resp = client
        .post(&url)
        .header(CONTENT_TYPE, "text/xml; charset=utf-8")
        .header("SOAPAction", action)
        .body(envelope(body))
        .send()
        .await
        .map_err(|e| format!("连接 XMLA 失败（{url}）：{e}"))?;
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("读取 XMLA 响应失败：{e}"))?;
    if let Some(msg) = extract_fault(&text) {
        return Err(truncate_chars(&msg, 600));
    }
    if !status.is_success() {
        return Err(format!(
            "XMLA 返回 HTTP {status}：{}",
            truncate_chars(&strip_tags(&text).trim(), 300)
        ));
    }
    Ok(text)
}

/// 探测本地 XMLA 端点是否可用于查询。
/// 端口非法返回 Err；端点无响应/报错返回 Ok(false)，正常返回 Ok(true)。
pub async fn is_available(port: u16) -> Result<bool, String> {
    if port == 0 {
        return Err("XMLA 端口号无效".to_string());
    }
    if !http_xmla_reachable(port).await {
        return Ok(false);
    }
    Ok(post_xmla(port, &discover_body("DBSCHEMA_CATALOG", ""))
        .await
        .is_ok())
}

/// 本地 Power BI Desktop 的端口是 **MSOLAP TCP** 端点，从不提供 HTTP XMLA。
/// 每条写入前都先打一次注定失败的 HTTP 请求会把错误信息淹在
/// “连接 XMLA 失败”里，也浪费一次 60s 超时。这里先做一次 200ms 内的
/// 连通性探测并缓存结果，只有确认存在 HTTP 服务时才走 TMSL。
static HTTP_XMLA_PORTS: std::sync::OnceLock<
    std::sync::Mutex<std::collections::HashMap<u16, bool>>,
> = std::sync::OnceLock::new();

fn http_xmla_cache() -> &'static std::sync::Mutex<std::collections::HashMap<u16, bool>> {
    HTTP_XMLA_PORTS.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

/// 快速判断某个端口是否有 HTTP XMLA 服务（而非 MSOLAP TCP）。
/// 超时 300ms；结果按端口缓存，避免写入/查询/模型树每次重复探测。
/// 本地 PBI Desktop 端口始终返回 false，调用方应直接走 MSOLAP/ADOMD 降级。
pub(crate) async fn http_xmla_reachable(port: u16) -> bool {
    if let Ok(cache) = http_xmla_cache().lock() {
        if let Some(v) = cache.get(&port) {
            return *v;
        }
    }
    let url = format!("http://127.0.0.1:{port}/xmla");
    let client = match reqwest::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_millis(300))
        .build()
    {
        Ok(c) => c,
        Err(_) => return false,
    };
    // 只发一个空 SOAP 探测：HTTP 服务会回 4xx/5xx（仍是 HTTP）；TCP 服务会直接
    // 断连或超时，两者可以区分。
    let ok = client
        .post(&url)
        .header("Content-Type", "text/xml; charset=utf-8")
        .header(
            "SOAPAction",
            "\"urn:schemas-microsoft-com:xml-analysis:Discover\"",
        )
        .body(envelope(&discover_body("DBSCHEMA_CATALOG", "")))
        .send()
        .await
        .is_ok();
    if let Ok(mut cache) = http_xmla_cache().lock() {
        cache.insert(port, ok);
    }
    ok
}

// ---------------------------------------------------------------------------
// Discover 行解析
// ---------------------------------------------------------------------------

fn discover_body(request_type: &str, catalog: &str) -> String {
    let restrictions = if catalog.trim().is_empty() {
        "<Restrictions/>".to_string()
    } else {
        format!(
            "<Restrictions><RestrictionList><CATALOG_NAME>{}</CATALOG_NAME></RestrictionList></Restrictions>",
            xml_escape(catalog)
        )
    };
    format!(
        "<Discover xmlns=\"{XMLA_NS}\">\
         <RequestType>{request_type}</RequestType>\
         {restrictions}\
         <Properties><PropertyList><Format>Tabular</Format></PropertyList></Properties>\
         </Discover>"
    )
}

/// 解析 XMLA rowset 的 <row>...</row>，复用 xmla.rs 的思路（含命名空间跳过）。
fn parse_rows(xml: &str) -> Vec<Map<String, Value>> {
    let mut rows = Vec::new();
    let mut rest = xml;
    while let Some(pos) = rest.find("<row") {
        let after_open = &rest[pos + 4..];
        let gt = match after_open.find('>') {
            Some(g) => g,
            None => break,
        };
        let tag = after_open[..gt].trim();
        if tag == "/" || tag.starts_with('/') {
            rest = &after_open[gt + 1..];
            continue;
        }
        let content_start = pos + 4 + gt + 1;
        let content = match rest[content_start..].find("</row>") {
            Some(e) => &rest[content_start..content_start + e],
            None => break,
        };
        let mut row = Map::new();
        let mut field_rest = content;
        while let Some(fp) = field_rest.find('<') {
            let tail = &field_rest[fp + 1..];
            let fgt = match tail.find('>') {
                Some(g) => g,
                None => break,
            };
            let key = &tail[..fgt];
            if key.starts_with('/') {
                field_rest = &tail[fgt + 1..];
                continue;
            }
            if key.contains(':') {
                let skip_close = format!("</{key}>");
                if let Some(e) = tail[fgt + 1..].find(&skip_close) {
                    field_rest = &tail[fgt + 1 + e + skip_close.len()..];
                } else {
                    break;
                }
                continue;
            }
            let close = format!("</{key}>");
            let value_start = fgt + 1;
            let vend = match tail[value_start..].find(&close) {
                Some(e) => value_start + e,
                None => break,
            };
            let raw = &tail[value_start..vend];
            row.insert(
                key.to_string(),
                Value::String(xml_unescape(raw).trim().to_string()),
            );
            field_rest = &tail[vend + close.len()..];
        }
        rows.push(row);
        rest = &rest[content_start + content.len() + 6..];
    }
    rows
}

/// 行字段大小写不敏感查找（不同 AS 版本的 rowset 列名大小写可能不同）。
fn row_get<'a>(row: &'a Map<String, Value>, names: &[&str]) -> Option<&'a str> {
    for n in names {
        if let Some(v) = row.get(*n).and_then(|v| v.as_str()) {
            if !v.is_empty() {
                return Some(v);
            }
        }
    }
    for (k, v) in row {
        if let Some(val) = v.as_str() {
            if !val.is_empty() && names.iter().any(|n| k.eq_ignore_ascii_case(n)) {
                return Some(val);
            }
        }
    }
    None
}

// ---------------------------------------------------------------------------
// 模型树
// ---------------------------------------------------------------------------

#[derive(Default)]
struct TableAgg {
    columns: Vec<String>,
    measures: Vec<Value>,
}

/// 读取模型树：{success, catalog, table_count, tables:[{name,columns:[String],measures:[Object]}]}
/// measures 每项含 {name, expression, description, format_string, display_folder}。
pub async fn model_tree(port: u16, catalog: &str) -> Result<Value, String> {
    validate_catalog(catalog)?;
    if port == 0 {
        return Err("XMLA 端口号无效".to_string());
    }
    // 本地 Power BI Desktop 只有 MSOLAP TCP：先用 300ms 探测，避免三次 Discover
    // 各等满 60s 的 HTTP 超时，让调用方立即降级到 ADOMD 读模型树。
    if !http_xmla_reachable(port).await {
        return Err("HTTP XMLA 端点不可用（本地 Power BI Desktop 通常仅提供 MSOLAP TCP）".to_string());
    }

    let table_xml = post_xmla(port, &discover_body("DBSCHEMA_TABLES", catalog)).await?;
    let column_xml = post_xmla(port, &discover_body("DBSCHEMA_COLUMNS", catalog)).await?;
    let measure_xml = post_xmla(port, &discover_body("DBSCHEMA_MEASURES", catalog)).await?;

    let mut tables: BTreeMap<String, TableAgg> = BTreeMap::new();
    for row in parse_rows(&table_xml) {
        if let Some(name) = row_get(&row, &["TABLE_NAME", "Name"]) {
            tables.entry(name.to_string()).or_default();
        }
    }
    for row in parse_rows(&column_xml) {
        let table = match row_get(&row, &["TABLE_NAME", "Table"]) {
            Some(t) => t,
            None => continue,
        };
        let column = match row_get(&row, &["COLUMN_NAME", "Name"]) {
            Some(c) => c,
            None => continue,
        };
        // 与 Python 版一致：跳过内部 RowNumber 列
        if column.to_ascii_lowercase().starts_with("rownumber") {
            continue;
        }
        let agg = tables.entry(table.to_string()).or_default();
        if !agg.columns.iter().any(|c| c == column) {
            agg.columns.push(column.to_string());
        }
    }
    for row in parse_rows(&measure_xml) {
        let table = match row_get(&row, &["TABLE_NAME", "Table"]) {
            Some(t) => t,
            None => continue,
        };
        let name = match row_get(&row, &["MEASURE_NAME", "Name"]) {
            Some(n) => n,
            None => continue,
        };
        let measure = json!({
            "name": name,
            "expression": row_get(&row, &["EXPRESSION", "Expression"]).unwrap_or(""),
            "description": row_get(&row, &["DESCRIPTION", "Description"]).unwrap_or(""),
            "format_string": row_get(&row, &["FORMAT_STRING", "FormatString"]).unwrap_or(""),
            "display_folder": row_get(&row, &["DISPLAY_FOLDER", "DisplayFolder"]).unwrap_or(""),
        });
        let agg = tables.entry(table.to_string()).or_default();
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

// ---------------------------------------------------------------------------
// TMSL 度量值写入（HTTP 路径）
// ---------------------------------------------------------------------------

/// 构造 TMSL 中的度量值定义。Some 表示显式写入（包括清空字符串），None 表示不设置该字段。
fn measure_definition(
    name: &str,
    expr: &str,
    desc: Option<&str>,
    display_folder: Option<&str>,
    format_string: Option<&str>,
) -> Value {
    let mut obj = Map::new();
    obj.insert("name".to_string(), json!(name));
    obj.insert("expression".to_string(), json!(expr));
    if let Some(v) = desc {
        obj.insert("description".to_string(), json!(v));
    }
    if let Some(v) = display_folder {
        obj.insert("displayFolder".to_string(), json!(v));
    }
    if let Some(v) = format_string {
        obj.insert("formatString".to_string(), json!(v));
    }
    Value::Object(obj)
}

fn tmsl_create(catalog: &str, table: &str, def: &Value) -> Value {
    json!({
        "create": {
            "parentObject": {
                "database": catalog,
                "table": table
            },
            "measure": def
        }
    })
}

/// `object_name` 与 `def["name"]` 分开：重命名时 object 必须引用**旧**名字，
/// def 里放**新**名字，否则 TMSL 找不到要改的对象。
fn tmsl_alter(catalog: &str, table: &str, object_name: &str, def: &Value) -> Value {
    json!({
        "alter": {
            "object": {
                "database": catalog,
                "table": table,
                "measure": object_name
            },
            "measure": def
        }
    })
}

fn tmsl_delete(catalog: &str, table: &str, name: &str) -> Value {
    json!({
        "delete": {
            "object": {
                "database": catalog,
                "table": table,
                "measure": name
            }
        }
    })
}

/// 执行 TMSL JSON：序列化后作为 <Statement> 文本（XML 转义）提交。
pub(crate) async fn execute_tmsl(port: u16, catalog: &str, tmsl: &Value) -> Result<(), String> {
    let json_text = serde_json::to_string(tmsl).map_err(|e| format!("TMSL 序列化失败：{e}"))?;
    let catalog_prop = if catalog.trim().is_empty() {
        String::new()
    } else {
        format!("<Catalog>{}</Catalog>", xml_escape(catalog))
    };
    let body = format!(
        "<Execute xmlns=\"{XMLA_NS}\">\
         <Command><Statement>{}</Statement></Command>\
         <Properties><PropertyList>{catalog_prop}<Format>Tabular</Format></PropertyList></Properties>\
         <Parameters/></Execute>",
        xml_escape(&json_text)
    );
    post_xmla(port, &body).await.map(|_| ())
}

/// 写入失败统一提示：说明原因与 PBIP 离线度量管理替代方案。
fn write_error(action: &str, err: &str) -> String {
    format!(
        "{action}度量值失败（TOM/XMLA 被目标实例拒绝）：{err}。\
        如目标 Power BI Desktop 未开启实时写入、实例为 thin report / Direct Lake（本地无模型），\
        或仅支持只读查询，请改用 PBIP 离线度量管理：\
        在 PBIP 项目的 TMDL / model.bim 中编辑度量值后重新打开报表。"
    )
}

fn ok_result(action: &str, catalog: &str, table: &str, name: &str, tmsl: &Value) -> Value {
    json!({
        "success": true,
        "action": action,
        "catalog": catalog,
        "table": table,
        "name": name,
        "tmsl": tmsl,
        "message": "已通过 XMLA/TMSL 提交，目标实例已接受请求"
    })
}

/// 新增度量值。同名已存在时由目标实例返回错误，不静默覆盖。
/// TMSL 写入失败（HTTP XMLA 不可用/被拒）时，降级 PowerShell + TOM 实时连接——
/// 与 Python 版 tom_handler 同路径（MSOLAP TCP，PBI Desktop 唯一开放通道）。
async fn tmsl_with_tom_fallback(
    port: u16,
    catalog: &str,
    table: &str,
    name: &str,
    new_name: Option<&str>,
    expr: Option<&str>,
    desc: Option<&str>,
    display_folder: Option<&str>,
    format_string: Option<&str>,
    action: TomMeasureAction,
    force_update: bool,
    kind: Option<&str>,
    old_name: Option<&str>,
    tmsl: &Value,
) -> Result<Value, String> {
    // Power BI Desktop 只开 MSOLAP TCP，不提供 HTTP XMLA。先探测：确认没有
    // HTTP 服务时直接走 TOM，避免把 “连接 XMLA 失败: error sending request”
    // 这类噪音拼到用户可见的错误里（Python 版从来不打这条路径）。
    let http_err = if http_xmla_reachable(port).await {
        match execute_tmsl(port, catalog, tmsl).await {
            Ok(()) => return Ok(ok_result(action.as_str(), catalog, table, name, tmsl)),
            Err(e) => Some(e),
        }
    } else {
        None
    };

    let request = TomMeasureRequest {
        action,
        port,
        catalog,
        table,
        name,
        new_name,
        kind,
        old_name,
        force_update,
        expression: expr,
        description: desc,
        display_folder,
        format_string,
        move_names: Vec::new(),
        assembly_dir: None,
    };
    let result = request.apply_native().await;
    let result = match result {
        Ok(v) => Ok(v),
        Err(native_err) => {
            // 只有进程内 .NET 不可用时才回退 PowerShell；业务写入失败不应重复执行。
            let native_ok =
                tokio::task::spawn_blocking(crate::core::native_dotnet::native_available)
                    .await
                    .unwrap_or(false);
            if !native_ok {
                request
                    .with_bundled_assembly_dir()
                    .apply()
                    .await
                    .map_err(|e| write_error(action.label(), &e))
            } else {
                Err(native_err)
            }
        }
    };
    match result {
        Ok(v) => Ok(v),
        Err(tom_err) => Err(match http_err {
            Some(e) => format!("{e}；TOM 写入也失败：{tom_err}"),
            // 没有 HTTP 端点时不要再把 “XMLA 失败” 写进错误，只报真正的 TOM 错误。
            None => tom_err,
        }),
    }
}

/// 把本地/在线函数包里的 TMDL 函数合并到当前 Power BI 模型（Python 版 deploy_tmdl_content 的最小 Rust 实现）。
/// 优先进程内 .NET + TOM；托管桥接不可用时才降级 PowerShell。TMDL 反序列化后只取 Functions 合并，安装函数包不应创建表或度量值。
pub async fn deploy_tmdl_content(
    port: u16,
    catalog: &str,
    tmdl: &str,
    package_name: &str,
) -> Result<Value, String> {
    if port == 0 {
        return Err("XMLA 端口号无效，请先连接 Power BI 模型".to_string());
    }
    if catalog.trim().is_empty() {
        return Err("未识别到数据库目录，请先连接 Power BI 模型".to_string());
    }
    if tmdl.trim().is_empty() {
        return Ok(json!({"success": true, "msg": "未检测到变更。", "package": package_name}));
    }
    if tmdl.chars().count() > MAX_EXPRESSION_CHARS {
        return Err(format!(
            "函数包 TMDL 过长（最多 {MAX_EXPRESSION_CHARS} 个字符）"
        ));
    }
    let tmdl = strip_preview_blocks(tmdl);
    let payload = json!({
        "op": "tom.tmdl",
        "port": port,
        "catalog": catalog,
        "package": package_name,
        "tmdl": tmdl,
    });
    // 与 tom_measure_apply / execute_tmsl_native 一致：native bridge 的
    // TOM 连接是进程级状态，调用 call_native 前必须确保连到目标端口。
    // 之前这里直接 call_native，MCP 新进程未连接时会报「TOM 未连接」。
    // 阻塞 FFI 放进阻塞线程池，避免占住 tokio worker。
    let result = tokio::task::spawn_blocking(move || {
        crate::core::native_dotnet::ensure_tom(port)
            .map_err(|e| e.to_string())
            .and_then(|_| crate::core::native_dotnet::call_native(&payload))
    })
    .await
    .map_err(|e| format!("TMDL 部署任务异常：{e}"))?;
    let value = match result {
        Ok(v) => v,
        Err(native_err) => {
            let native_ok =
                tokio::task::spawn_blocking(crate::core::native_dotnet::native_available)
                    .await
                    .unwrap_or(false);
            if !native_ok {
                let legacy = json!({
                    "port": port,
                    "catalog": catalog,
                    "package": package_name,
                    "tmdl": tmdl,
                    "assemblyDir": paths::assets_dir().join("lib").to_string_lossy(),
                })
                .to_string();
                let script =
                    TOM_DEPLOY_PS_TEMPLATE.replace("__PAYLOAD__", &legacy.replace('\'', "''"));
                let (stdout, stderr) = run_tom_powershell(&script).await?;
                parse_powershell_json(&stdout, &stderr).map_err(|e| {
                    format!(
                        "安装函数包失败：{e}；stderr 摘要：{}",
                        crate::core::xmla::clean_clixml(&stderr)
                    )
                })?
            } else {
                return Err(native_err);
            }
        }
    };
    if value.get("success").and_then(Value::as_bool) == Some(true) {
        Ok(value)
    } else {
        Err(value
            .get("msg")
            .and_then(Value::as_str)
            .unwrap_or("安装函数包失败")
            .to_string())
    }
}

/// 去掉 /// @preview ... /// @end-preview 样例块，避免 HTML 样例进入 TMDL 解析。
fn strip_preview_blocks(tmdl: &str) -> String {
    let mut out = Vec::new();
    let mut in_preview = false;
    for line in tmdl.lines() {
        let t = line.trim();
        if t.starts_with("/// @preview") {
            in_preview = true;
            continue;
        }
        if t.starts_with("/// @end-preview") {
            in_preview = false;
            continue;
        }
        if !in_preview {
            out.push(line);
        }
    }
    out.join("\n")
}

pub async fn add_measure(
    port: u16,
    catalog: &str,
    table: &str,
    name: &str,
    expr: &str,
    desc: Option<&str>,
    display_folder: Option<&str>,
    format_string: Option<&str>,
    force_update: bool,
) -> Result<Value, String> {
    require_catalog(catalog)?;
    validate_identifier(table, "表名")?;
    validate_identifier(name, "度量值名称")?;
    validate_expression(expr)?;

    let def = measure_definition(name, expr, desc, display_folder, format_string);
    let tmsl = tmsl_create(catalog, table, &def);
    tmsl_with_tom_fallback(
        port,
        catalog,
        table,
        name,
        None,
        Some(expr),
        desc,
        display_folder,
        format_string,
        TomMeasureAction::Add,
        force_update,
        None,
        None,
        &tmsl,
    )
    .await
}

/// 修改已有度量值（TMSL alter）。`new_name` 非空且与原名称不同时同时重命名。
/// 注意：TMSL alter 是对象级替换，Option 为 None 的字段不会发送；
/// 若目标实例将其重置为默认值，请先读取原值再一次性提交全字段。
pub async fn update_measure(
    port: u16,
    catalog: &str,
    table: &str,
    name: &str,
    new_name: Option<&str>,
    expr: &str,
    desc: Option<&str>,
    display_folder: Option<&str>,
    format_string: Option<&str>,
    kind: Option<&str>,
) -> Result<Value, String> {
    require_catalog(catalog)?;
    validate_identifier(table, "表名")?;
    validate_identifier(name, "度量值名称")?;

    let kind_is = |k: &str| kind.map(|s| s.eq_ignore_ascii_case(k)).unwrap_or(false);
    // folder 改名：name = 旧路径、new_name = 新路径（与度量值改名同约定）；
    // 桥接按 DisplayFolder 前缀整组搬移，无需表达式。
    if kind_is("folder") {
        let new_path = new_name.map(str::trim).filter(|s| !s.is_empty());
        if new_path.is_none() {
            return Err("文件夹路径不能为空".to_string());
        }
        let request = TomMeasureRequest {
            action: TomMeasureAction::Update,
            port,
            catalog,
            table,
            name,
            new_name: new_path,
            kind: Some("folder"),
            old_name: None,
            force_update: false,
            expression: None,
            description: None,
            display_folder: None,
            format_string: None,
            move_names: Vec::new(),
            assembly_dir: None,
        };
        let result = request.apply_native().await;
        return match result {
            Ok(v) => Ok(v),
            Err(native_err) => {
                let native_ok =
                    tokio::task::spawn_blocking(crate::core::native_dotnet::native_available)
                        .await
                        .unwrap_or(false);
                if !native_ok {
                    request
                        .with_bundled_assembly_dir()
                        .apply()
                        .await
                        .map_err(|e| write_error("修改", &e))
                } else {
                    Err(native_err)
                }
            }
        };
    }

    let expr_empty = expr.trim().is_empty();
    if !kind_is("column") && expr_empty {
        return Err("DAX 表达式不能为空".to_string());
    }
    if !expr_empty {
        validate_expression(expr)?;
    }

    let target_name = new_name.map(str::trim).filter(|s| !s.is_empty());
    if let Some(n) = target_name {
        validate_identifier(n, "度量值名称")?;
    }
    let final_name = target_name.unwrap_or(name);

    // column 编辑：表达式为空时 bridge 只更新描述/改名（alter 的 SetIfPresent 语义）。
    let expr_for_def = if expr_empty && kind_is("column") {
        None
    } else {
        Some(expr)
    };
    let def = measure_definition(
        final_name,
        expr_for_def.unwrap_or(""),
        desc,
        display_folder,
        format_string,
    );
    let def = match expr_for_def {
        Some(_) => def,
        None => {
            let mut m = match def {
                Value::Object(m) => m,
                _ => unreachable!(),
            };
            m.remove("expression");
            Value::Object(m)
        }
    };
    let tmsl = tmsl_alter(catalog, table, name, &def);
    tmsl_with_tom_fallback(
        port,
        catalog,
        table,
        name,
        target_name,
        if expr_empty { None } else { Some(expr) },
        desc,
        display_folder,
        format_string,
        TomMeasureAction::Update,
        false,
        kind,
        None,
        &tmsl,
    )
    .await
}

/// 删除度量值（TMSL delete）。
pub async fn delete_measure(
    port: u16,
    catalog: &str,
    table: &str,
    name: &str,
) -> Result<Value, String> {
    require_catalog(catalog)?;
    validate_identifier(table, "表名")?;
    validate_identifier(name, "度量值名称")?;

    let tmsl = tmsl_delete(catalog, table, name);
    tmsl_with_tom_fallback(
        port,
        catalog,
        table,
        name,
        None,
        None,
        None,
        None,
        None,
        TomMeasureAction::Delete,
        false,
        None,
        None,
        &tmsl,
    )
    .await
}

// ---------------------------------------------------------------------------
// PowerShell + .NET/CLR TOM 写入（增强路径）
// ---------------------------------------------------------------------------

/// 度量值写入动作，对应 Python 旧版 `add_measure` / `update_measure` / `delete_measure`。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TomMeasureAction {
    /// 新增度量值（同名已存在时报错，不静默覆盖）。
    Add,
    /// 更新已有度量值的表达式及可选字段。
    Update,
    /// 删除度量值。
    Delete,
    /// 只修改度量值的显示文件夹（移动），不动表达式/格式/描述。
    /// 批量整体提交：一次 SaveChanges，避免逐条写入的往返开销。
    MoveFolder,
}

impl TomMeasureAction {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Add => "create",
            Self::Update => "update",
            Self::Delete => "delete",
            Self::MoveFolder => "movefolder",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Add => "新增",
            Self::Update => "修改",
            Self::Delete => "删除",
            Self::MoveFolder => "移动文件夹",
        }
    }
}

/// TOM PowerShell 写入请求。所有字段在构造脚本前统一校验。
pub struct TomMeasureRequest<'a> {
    pub action: TomMeasureAction,
    pub port: u16,
    pub catalog: &'a str,
    pub table: &'a str,
    pub name: &'a str,
    /// 可选：更新时把度量值重命名为该名称（仅 Update 使用；空/相同表示不改名）。
    pub new_name: Option<&'a str>,
    /// 可选：编辑对象类型（"column" / "folder"；空 = 度量值）。仅 alter 通道使用，
    /// 与 Python 版 update_model_item 的 item_type 对齐。
    pub kind: Option<&'a str>,
    /// 可选：folder 改名时的旧路径（name 承载新路径；空 = name 即旧路径）。
    pub old_name: Option<&'a str>,
    /// 可选：create 动作下同名度量值是否覆盖（upsert，对齐 Python force_update）。
    pub force_update: bool,
    pub expression: Option<&'a str>,
    pub description: Option<&'a str>,
    pub display_folder: Option<&'a str>,
    pub format_string: Option<&'a str>,
    /// 批量移动：要移动的度量值名称列表（仅同一目标表内有效）。
    /// 仅 `MoveFolder` 动作使用；其它动作为空。
    pub move_names: Vec<String>,
    /// 可选：AMO/TOM DLL 所在目录；为空时脚本自动查找打包资源/开发目录。
    /// 用 owned String 以便 `with_bundled_assembly_dir()` 注入运行时解析出的路径。
    pub assembly_dir: Option<String>,
}

const TOM_PS_TEMPLATE: &str = r#"$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$p = '__PAYLOAD__' | ConvertFrom-Json

$asmDirs = @()
if ($p.assemblyDir) { $asmDirs += $p.assemblyDir }
# Rust 侧注入的 assets/lib 是首选；其余仅作开发/便携布局兜底。
# 全部用 [IO.Path]::Combine 写字面量拼接，不用 Join-Path/Split-Path：
# Tauri GUI 启动的 PowerShell 里 $PSScriptRoot 为空、Get-Location 可能失效，
# 而 $ErrorActionPreference='Stop' 会让任何参数绑定失败直接终止脚本
# （用户拖度量值到文件夹时看到的 CLIXML Join-Path 报错就源于此）。
$sep = [IO.Path]::DirectorySeparatorChar
# 只探测目录，不在这里 Add-Type/LoadFrom。pwsh 可能预加载 GAC 中的旧版
# Microsoft.AnalysisServices.* v14（.NET Framework），Add-Type 会失败；后面的
# _NexusLoadTomAssemblies 用 LoadFile 显式加载随包 v19，绕开 GAC 绑定。
try {
    $cwd = [IO.Directory]::GetCurrentDirectory()
    if ($cwd) {
        if ([IO.Directory]::Exists($cwd)) {
            $asmDirs += [IO.Path]::Combine($cwd, 'assets', 'lib')
            $asmDirs += [IO.Path]::Combine($cwd, 'lib')
        }
    }
} catch { }
try {
    if ($PSScriptRoot) { $asmDirs += [IO.Path]::Combine($PSScriptRoot, 'assets', 'lib') }
} catch { }

$dlls = @(
    'Microsoft.AnalysisServices.Core.dll',
    'Microsoft.AnalysisServices.Tabular.dll',
    'Microsoft.AnalysisServices.Tabular.Json.dll'
)
# pwsh 7 在部分机器上启动即加载 GAC 的 AnalysisServices v14（.NET Framework），
# 其 Connect 会抛 WindowsImpersonationContext 缺失；Add-Type/LoadFrom 也会因同名
# 程序集已加载而失败。LoadFile 把随包 v19 作为独立程序集加载，再用反射构造对象，
# 才能与 Python 版 pythonnet/coreclr 的行为一致。
$NexusTomAsm = $null
$NexusTomTypes = @{}
foreach ($d in $asmDirs) {
    if (-not $d) { continue }
    $paths = @{}
    foreach ($dll in $dlls) {
        $candidate = [IO.Path]::Combine([string]$d, [string]$dll)
        if ($candidate -and [IO.File]::Exists($candidate)) { $paths[$dll] = $candidate }
    }
    if (-not $paths.ContainsKey('Microsoft.AnalysisServices.Core.dll') -or
        -not $paths.ContainsKey('Microsoft.AnalysisServices.Tabular.dll')) { continue }
    try {
        [Reflection.Assembly]::LoadFile($paths['Microsoft.AnalysisServices.Core.dll']) | Out-Null
        $asm = [Reflection.Assembly]::LoadFile($paths['Microsoft.AnalysisServices.Tabular.dll'])
        if ($paths.ContainsKey('Microsoft.AnalysisServices.Tabular.Json.dll')) {
            [Reflection.Assembly]::LoadFile($paths['Microsoft.AnalysisServices.Tabular.Json.dll']) | Out-Null
        }
        $t = $asm.GetType('Microsoft.AnalysisServices.Tabular.Server')
        if (-not $t) { continue }
        $NexusTomAsm = $asm
        break
    } catch { }
}
if (-not $NexusTomAsm) {
    [Console]::Out.Write((@{ success = $false; msg = '加载 TOM 程序集失败：请检查 assets\lib 目录或通过 assemblyDir 指定 DLL 目录。' } | ConvertTo-Json -Compress))
    exit 0
}
function NexusTomObject([string]$typeName) {
    $t = $NexusTomAsm.GetType($typeName)
    if (-not $t) { throw "TOM 类型不存在: $typeName" }
    return [Activator]::CreateInstance($t)
}

$server = $null
try {
    $server = NexusTomObject 'Microsoft.AnalysisServices.Tabular.Server'
    $cs = "Provider=MSOLAP;Data Source=localhost:$($p.port);Timeout=60000"
    $server.Connect($cs)
    $db = $null
    if ($p.catalog) { $db = $server.Databases[$p.catalog] }
    if (-not $db) { $db = $server.Databases[0] }
    if (-not $db) { throw '目标实例没有可用的数据库模型（thin report / Direct Lake 本地无模型）' }
    $model = $db.Model

    switch ($p.action) {
        'create' {
            $tbl = $model.Tables[$p.table]
            if (-not $tbl) { throw "表 '$($p.table)' 不存在" }
            if ($tbl.Measures.Find($p.name)) { throw "度量值 '$($p.name)' 已存在；如需覆盖请改用 update" }
            $m = NexusTomObject 'Microsoft.AnalysisServices.Tabular.Measure'
            $m.Name = $p.name
            $m.Expression = $p.expression
            if ($null -ne $p.description) { $m.Description = $p.description }
            if ($null -ne $p.displayFolder) { $m.DisplayFolder = $p.displayFolder }
            if ($null -ne $p.formatString) { $m.FormatString = $p.formatString }
            $tbl.Measures.Add($m) | Out-Null
        }
        'update' {
            $tbl = $model.Tables[$p.table]
            if (-not $tbl) { throw "表 '$($p.table)' 不存在" }
            $m = $tbl.Measures.Find($p.name)
            if (-not $m) { throw "度量值 '$($p.name)' 不存在" }
            if ($p.newName -and [string]$p.newName -ne [string]$p.name) {
                $newName = [string]$p.newName
                if ($tbl.Measures.Find($newName)) { throw "度量值 '$newName' 已存在" }
                $m.Name = $newName
            }
            $m.Expression = $p.expression
            if ($null -ne $p.description) { $m.Description = $p.description }
            if ($null -ne $p.displayFolder) { $m.DisplayFolder = $p.displayFolder }
            if ($null -ne $p.formatString) { $m.FormatString = $p.formatString }
        }
        'delete' {
            $tbl = $model.Tables[$p.table]
            if (-not $tbl) { throw "表 '$($p.table)' 不存在" }
            $m = $tbl.Measures.Find($p.name)
            if (-not $m) { throw "度量值 '$($p.name)' 不存在" }
            $tbl.Measures.Remove($m) | Out-Null
        }
        'movefolder' {
            $tbl = $model.Tables[$p.table]
            if (-not $tbl) { throw "表 '$($p.table)' 不存在" }
            $target = ''
            if ($null -ne $p.displayFolder) { $target = [string]$p.displayFolder }
            $target = $target.Replace('/', '\').Trim()
            $moved = 0
            $missing = @()
            foreach ($n in $p.moveNames) {
                $m = $tbl.Measures.Find([string]$n)
                if (-not $m) { $missing += [string]$n; continue }
                if ($m.DisplayFolder -ne $target) {
                    $m.DisplayFolder = $target
                    $moved++
                }
            }
            if ($missing.Count -gt 0) {
                throw ("未找到度量值: " + ($missing -join ', '))
            }
            if ($moved -gt 0) { $model.SaveChanges() | Out-Null }
            [Console]::Out.Write((@{ success = $true; action = $p.action; catalog = $p.catalog; table = $p.table; moved = $moved; folder = $target; transport = 'tom-powershell'; message = "已移动 $moved 个度量值" } | ConvertTo-Json -Compress -Depth 6))
            exit 0
        }
        default { throw "不支持的操作: $($p.action)" }
    }

    $model.SaveChanges() | Out-Null
    [Console]::Out.Write((@{ success = $true; action = $p.action; catalog = $p.catalog; table = $p.table; name = $p.name; transport = 'tom-powershell'; message = '已通过 TOM/CLR (PowerShell) 提交并 SaveChanges' } | ConvertTo-Json -Compress -Depth 6))
} catch {
    [Console]::Out.Write((@{ success = $false; msg = $_.Exception.Message } | ConvertTo-Json -Compress -Depth 6))
} finally {
    if ($server) {
        try { if ($server.Connected) { $server.Disconnect() } } catch { }
        try { $server.Dispose() } catch { }
    }
}
"#;

const TOM_DEPLOY_PS_TEMPLATE: &str = r#"$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$p = '__PAYLOAD__' | ConvertFrom-Json

$asmDirs = @()
if ($p.assemblyDir) { $asmDirs += $p.assemblyDir }
$sep = [IO.Path]::DirectorySeparatorChar
try {
    $exe = [System.Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
    if ($exe) {
        $exeDir = [IO.Path]::GetDirectoryName($exe)
        if ($exeDir) {
            $asmDirs += [IO.Path]::Combine($exeDir, 'assets', 'lib')
            $asmDirs += [IO.Path]::Combine($exeDir, 'lib')
            $asmDirs += [IO.Path]::Combine($exeDir, '..', 'assets', 'lib')
        }
    }
} catch { }
$dlls = @(
    'Microsoft.AnalysisServices.Core.dll',
    'Microsoft.AnalysisServices.Tabular.dll',
    'Microsoft.AnalysisServices.Tabular.Json.dll'
)
# 与度量写入脚本一致：LoadFile + 反射，避免 GAC 旧版 AMO 污染。
$NexusTomAsm = $null
foreach ($d in $asmDirs) {
    if (-not $d) { continue }
    $paths = @{}
    foreach ($dll in $dlls) {
        $candidate = [IO.Path]::Combine([string]$d, [string]$dll)
        if ($candidate -and [IO.File]::Exists($candidate)) { $paths[$dll] = $candidate }
    }
    if (-not $paths.ContainsKey('Microsoft.AnalysisServices.Core.dll') -or
        -not $paths.ContainsKey('Microsoft.AnalysisServices.Tabular.dll')) { continue }
    try {
        [Reflection.Assembly]::LoadFile($paths['Microsoft.AnalysisServices.Core.dll']) | Out-Null
        $asm = [Reflection.Assembly]::LoadFile($paths['Microsoft.AnalysisServices.Tabular.dll'])
        if ($paths.ContainsKey('Microsoft.AnalysisServices.Tabular.Json.dll')) {
            [Reflection.Assembly]::LoadFile($paths['Microsoft.AnalysisServices.Tabular.Json.dll']) | Out-Null
        }
        if (-not $asm.GetType('Microsoft.AnalysisServices.Tabular.Server')) { continue }
        $NexusTomAsm = $asm
        break
    } catch { }
}
if (-not $NexusTomAsm) {
    [Console]::Out.Write((@{ success = $false; msg = '加载 TOM 程序集失败：请检查 assets\lib 目录或通过 assemblyDir 指定 DLL 目录。' } | ConvertTo-Json -Compress))
    exit 0
}
function NexusTomObject([string]$typeName) {
    $t = $NexusTomAsm.GetType($typeName)
    if (-not $t) { throw "TOM 类型不存在: $typeName" }
    return [Activator]::CreateInstance($t)
}

$server = $null
try {
    $server = NexusTomObject 'Microsoft.AnalysisServices.Tabular.Server'
    $cs = "Provider=MSOLAP;Data Source=localhost:$($p.port);Timeout=60000"
    $server.Connect($cs)
    $db = $null
    if ($p.catalog) { $db = $server.Databases[$p.catalog] }
    if (-not $db) { $db = $server.Databases[0] }
    if (-not $db) { throw '目标实例没有可用的数据库模型（thin report / Direct Lake 本地无模型）' }
    $model = $db.Model

    $serialCtxType = $NexusTomAsm.GetType('Microsoft.AnalysisServices.Tabular.Serialization.MetadataSerializationContext')
    $serialStyleType = $NexusTomAsm.GetType('Microsoft.AnalysisServices.Tabular.Serialization.MetadataSerializationStyle')
    $ctx = $serialCtxType::Create($serialStyleType::Tmdl)
    $tempDb = NexusTomObject 'Microsoft.AnalysisServices.Tabular.Database'
    $tempDb.CompatibilityLevel = $db.CompatibilityLevel
    $tempDb.Model = NexusTomObject 'Microsoft.AnalysisServices.Tabular.Model'
    $sr = New-Object System.IO.StringReader([string]$p.tmdl)
    $ctx.ReadFromDocument('script.tmdl', $sr)
    $ctx.UpdateModel($tempDb.Model)

    $updated = 0
    foreach ($f in @($tempDb.Model.Functions)) {
        $existing = $model.Functions.Find($f.Name)
        if ($existing) {
            if ($existing.Expression.Trim() -ne $f.Expression.Trim()) {
                $model.Functions.Remove($existing.Name)
                $model.Functions.Add($f.Clone())
                $updated++
            }
        } else {
            $model.Functions.Add($f.Clone())
            $updated++
        }
    }
    $changed = $updated -gt 0
    if ($changed) { $model.SaveChanges() | Out-Null }
    $msg = if ($changed) { "部署成功。更新/新增 $updated 个函数" } else { '未检测到变更。' }
    [Console]::Out.Write((@{ success = $true; msg = $msg; package = $p.package; updated = $updated; transport = 'tom-powershell' } | ConvertTo-Json -Compress))
} catch {
    [Console]::Out.Write((@{ success = $false; msg = $_.Exception.Message } | ConvertTo-Json -Compress -Depth 6))
} finally {
    if ($server) {
        try { if ($server.Connected) { $server.Disconnect() } } catch { }
        try { $server.Dispose() } catch { }
    }
}
"#;

fn validate_optional_field(value: Option<&str>, label: &str) -> Result<(), String> {
    if let Some(v) = value {
        if v.chars().count() > MAX_OPTIONAL_FIELD_CHARS {
            return Err(format!(
                "{label}过长（最多 {MAX_OPTIONAL_FIELD_CHARS} 个字符）"
            ));
        }
        if v.chars()
            .any(|c| c.is_control() && c != '\n' && c != '\r' && c != '\t')
        {
            return Err(format!("{label}不能包含控制字符"));
        }
    }
    Ok(())
}

impl<'a> TomMeasureRequest<'a> {
    /// 把 Rust 侧计算出的资源目录传给 PowerShell。
    /// 不能靠 powershell.exe 的 MainModule 猜路径：它指向系统 PowerShell，而不是 Nexus 主程序。
    pub fn with_bundled_assembly_dir(mut self) -> Self {
        if self.assembly_dir.is_none() {
            let dir = paths::assets_dir().join("lib");
            if dir.is_dir() {
                self.assembly_dir = Some(dir.to_string_lossy().into_owned());
            }
        }
        self
    }

    /// 校验全部输入；写入动作必须显式 catalog，create/update 必须有 DAX 表达式。
    pub fn validate(&self) -> Result<(), String> {
        if self.port == 0 {
            return Err("TOM 端口号无效".to_string());
        }
        require_catalog(self.catalog)?;
        if self.table.trim().is_empty() {
            // 运行在度量值表的工具（add_html_theme 等）会把表名留空，桥接侧回退默认表。
            return Ok(());
        }
        validate_identifier(self.table, "表名")?;
        if self.action == TomMeasureAction::MoveFolder {
            if self.move_names.is_empty() {
                return Err("移动文件夹：度量值列表不能为空".to_string());
            }
            for n in &self.move_names {
                validate_identifier(n, "度量值名称")?;
            }
        } else if self.action != TomMeasureAction::Delete {
            validate_identifier(self.name, "度量值名称")?;
        }
        if self.action == TomMeasureAction::Update {
            if let Some(n) = self.new_name.map(str::trim).filter(|s| !s.is_empty()) {
                validate_identifier(n, "度量值名称")?;
            }
        }
        if self.action != TomMeasureAction::Delete && self.action != TomMeasureAction::MoveFolder {
            // folder 改名走 alter 的 DisplayFolder 前缀搬移，不携带表达式；
            // column 编辑表达式可选（普通列不可改，计算列才生效）。
            let is_folder = self
                .kind
                .map(|k| k.eq_ignore_ascii_case("folder"))
                .unwrap_or(false);
            let is_column = self
                .kind
                .map(|k| k.eq_ignore_ascii_case("column"))
                .unwrap_or(false);
            if is_folder {
                // name = 旧路径（validate_identifier 已覆盖），new_name = 新路径必须非空。
                if self
                    .new_name
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .is_none()
                {
                    return Err("文件夹路径不能为空".to_string());
                }
            } else if !is_column {
                let expr = self
                    .expression
                    .ok_or_else(|| "DAX 表达式不能为空".to_string())?;
                validate_expression(expr)?;
            } else if let Some(expr) = self.expression {
                validate_expression(expr)?;
            }
        }
        validate_optional_field(self.description, "描述")?;
        validate_optional_field(self.display_folder, "显示文件夹")?;
        validate_optional_field(self.format_string, "格式字符串")?;
        if let Some(dir) = self.assembly_dir.as_deref() {
            if dir.chars().any(char::is_control) {
                return Err("程序集目录不能包含控制字符".to_string());
            }
        }
        Ok(())
    }

    /// 生成以 JSON 载荷注入的 PowerShell 脚本载荷文本。
    fn payload_json(&self) -> Result<String, String> {
        self.validate()?;
        let mut obj = Map::new();
        obj.insert("action".to_string(), json!(self.action.as_str()));
        obj.insert("port".to_string(), json!(self.port));
        obj.insert("catalog".to_string(), json!(self.catalog));
        obj.insert("table".to_string(), json!(self.table));
        obj.insert("name".to_string(), json!(self.name));
        if self.action == TomMeasureAction::Update {
            if let Some(n) = self.new_name.map(str::trim).filter(|s| !s.is_empty()) {
                if n != self.name {
                    obj.insert("newName".to_string(), json!(n));
                }
            }
        }
        if !self.move_names.is_empty() {
            obj.insert("moveNames".to_string(), json!(self.move_names));
        }
        if let Some(v) = self.expression {
            obj.insert("expression".to_string(), json!(v));
        }
        if let Some(v) = self.description {
            obj.insert("description".to_string(), json!(v));
        }
        if let Some(v) = self.display_folder {
            obj.insert("displayFolder".to_string(), json!(v));
        }
        if let Some(v) = self.format_string {
            obj.insert("formatString".to_string(), json!(v));
        }
        if let Some(dir) = self.assembly_dir.as_deref() {
            obj.insert("assemblyDir".to_string(), json!(dir));
        } else {
            obj.insert("assemblyDir".to_string(), json!(""));
        }
        serde_json::to_string(&Value::Object(obj)).map_err(|e| format!("TOM 载荷序列化失败：{e}"))
    }

    /// 构造进程内 .NET 桥接的 JSON 载荷（字段与托管 Bridge.Run 约定一致）。
    pub fn native_payload(&self) -> Result<Value, String> {
        self.validate()?;
        let mut obj = Map::new();
        obj.insert("op".to_string(), json!("tom.apply"));
        // 托管桥接的 alter 分支支持 oldName → name 重命名；改名时走 alter，
        // 否则沿用 update（两者都按 name 定位并写入表达式/描述/文件夹/格式）。
        // kind 指定 alter 目标类型：measure（默认）/ column / folder——列编辑与
        // 文件夹改名复用同一条 alter 通道（与 Python 版 update_model_item 对齐）。
        let kind = self.kind.map(str::trim).filter(|s| !s.is_empty());
        let kind_is = |k: &str| kind.map(|s| s.eq_ignore_ascii_case(k)).unwrap_or(false);
        let rename_to = if self.action == TomMeasureAction::Update && !kind_is("folder") {
            self.new_name
                .map(str::trim)
                .filter(|s| !s.is_empty() && *s != self.name)
        } else {
            None
        };
        obj.insert(
            "action".to_string(),
            json!(
                if rename_to.is_some() || kind_is("column") || kind_is("folder") {
                    "alter"
                } else {
                    self.action.as_str()
                }
            ),
        );
        obj.insert("port".to_string(), json!(self.port));
        obj.insert("catalog".to_string(), json!(self.catalog));
        obj.insert("table".to_string(), json!(self.table));
        if kind_is("folder") {
            // 文件夹改名：沿用度量值改名约定 —— name = 旧路径、newName = 新路径；
            // 桥接按 DisplayFolder 前缀整组搬移，不定位具体度量值。
            obj.insert("name".to_string(), json!(self.name));
            obj.insert("kind".to_string(), json!("folder"));
            if let Some(n) = self.new_name.map(str::trim).filter(|s| !s.is_empty()) {
                obj.insert("newName".to_string(), json!(n));
            }
        } else {
            obj.insert("name".to_string(), json!(rename_to.unwrap_or(self.name)));
            if rename_to.is_some() {
                obj.insert("oldName".to_string(), json!(self.name));
            }
            if kind_is("column") {
                obj.insert("kind".to_string(), json!("column"));
            }
        }
        if !self.move_names.is_empty() {
            obj.insert("names".to_string(), json!(self.move_names));
        }
        if let Some(v) = self.expression {
            obj.insert("expression".to_string(), json!(v));
        }
        if let Some(v) = self.description {
            obj.insert("description".to_string(), json!(v));
        }
        if let Some(v) = self.display_folder {
            obj.insert("displayFolder".to_string(), json!(v));
        }
        if let Some(v) = self.format_string {
            obj.insert("formatString".to_string(), json!(v));
        }
        if self.force_update && self.action == TomMeasureAction::Add {
            // 同名覆盖：桥接 create 分支内按 forceUpdate 走 upsert。
            obj.insert("forceUpdate".to_string(), json!(true));
        }
        Ok(Value::Object(obj))
    }

    /// 构造完整 PowerShell 脚本（可直接查看或交给外部执行）。
    /// 用户数据中的单引号被加倍，避免 PowerShell 注入。
    pub fn build_powershell_tom_script(&self) -> Result<String, String> {
        let payload = self.payload_json()?;
        Ok(TOM_PS_TEMPLATE.replace("__PAYLOAD__", &payload.replace('\'', "''")))
    }

    /// 执行进程内 .NET TOM 写入（主路径）。失败时返回托管异常的可读信息。
    pub async fn apply_native(&self) -> Result<Value, String> {
        let payload = self.native_payload()?;
        let label = self.action.label();
        // TOM 调用是阻塞 FFI（可能还要先连上模型），放进阻塞线程池。
        tokio::task::spawn_blocking(move || crate::core::native_dotnet::tom_measure_apply(&payload))
            .await
            .map_err(|e| format!("TOM 写入任务异常：{e}"))?
            .map_err(|e| write_error(label, &e))
    }

    /// 真正执行 TOM PowerShell 写入。成功返回服务端/脚本结果 JSON，失败返回带降级提示的错误。
    pub async fn apply(&self) -> Result<Value, String> {
        let script = self.build_powershell_tom_script()?;
        let (stdout, stderr) = run_tom_powershell(&script).await?;
        let value = parse_powershell_json(&stdout, &stderr).map_err(|e| {
            write_error(
                self.action.label(),
                &format!(
                    "{e}；stderr 摘要：{}",
                    crate::core::xmla::clean_clixml(&stderr)
                ),
            )
        })?;
        if value.get("success").and_then(Value::as_bool) == Some(true) {
            return Ok(value);
        }
        let msg = value
            .get("msg")
            .and_then(Value::as_str)
            .unwrap_or("未知错误");
        Err(write_error(self.action.label(), msg))
    }

    /// 生成等价的 C#/.NET 代码片段，供外部编译执行（Rust 侧不直接承载 CLR）。
    pub fn build_dotnet_snippet(&self) -> Result<String, String> {
        self.validate()?;
        let name = csharp_literal(self.name);
        let expr = csharp_literal(self.expression.unwrap_or(""));
        let catalog = csharp_literal(self.catalog);
        let table = csharp_literal(self.table);
        let _ = &name;
        let operation = match self.action {
            TomMeasureAction::Add => format!(
                "if (table.Measures.Find(\"{name}\") != null) throw new Exception(\"度量值已存在: {name}\");\n            var m = new Measure {{ Name = \"{name}\", Expression = \"{expr}\" }};\n            table.Measures.Add(m);"
            ),
            TomMeasureAction::Update => format!(
                "var m = table.Measures.Find(\"{name}\");\n            if (m == null) throw new Exception(\"度量值不存在: {name}\");\n            m.Expression = \"{expr}\";"
            ),
            TomMeasureAction::Delete => format!(
                "var m = table.Measures.Find(\"{name}\");\n            if (m == null) throw new Exception(\"度量值不存在: {name}\");\n            table.Measures.Remove(m);"
            ),
            TomMeasureAction::MoveFolder => {
                let folder = csharp_literal(self.display_folder.unwrap_or(""));
                let each = self
                    .move_names
                    .iter()
                    .map(|n| format!("{{ var m = table.Measures.Find(\"{n}\"); if (m != null) m.DisplayFolder = \"{folder}\"; }}"))
                    .collect::<Vec<_>>()
                    .join("\n            ");
                each
            }
        };
        Ok(DOTNET_SNIPPET_TEMPLATE
            .replace("__PORT__", &self.port.to_string())
            .replace("__CATALOG__", &catalog)
            .replace("__TABLE__", &table)
            .replace("__OPERATION__", &operation))
    }
}

fn csharp_literal(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\r', "\\r")
        .replace('\n', "\\n")
}

const DOTNET_SNIPPET_TEMPLATE: &str = r#"// Nexus TOM measure write — compile with references:
//   Microsoft.AnalysisServices.Core.dll, Microsoft.AnalysisServices.Tabular.dll
using System;
using Microsoft.AnalysisServices.Tabular;

class NexusTomWrite
{
    static int Main(string[] args)
    {
        var server = new Server();
        try
        {
            server.Connect("Provider=MSOLAP;Data Source=localhost:__PORT__;Timeout=60000");
            var db = string.IsNullOrEmpty("__CATALOG__")
                ? server.Databases[0]
                : server.Databases["__CATALOG__"];
            var model = db.Model;
            var table = model.Tables["__TABLE__"];
            if (table == null) throw new Exception("表不存在: __TABLE__");
            __OPERATION__
            model.SaveChanges();
            Console.WriteLine("OK");
            return 0;
        }
        catch (Exception ex) { Console.Error.WriteLine(ex.Message); return 1; }
        finally { if (server.Connected) server.Disconnect(); }
    }
}
"#;

/// 通过 PowerShell + .NET/CLR TOM 新增度量值（签名与 HTTP 版 `add_measure` 一致）。
pub async fn add_measure_via_powershell(
    port: u16,
    catalog: &str,
    table: &str,
    name: &str,
    expr: &str,
    desc: Option<&str>,
    display_folder: Option<&str>,
    format_string: Option<&str>,
) -> Result<Value, String> {
    TomMeasureRequest {
        action: TomMeasureAction::Add,
        port,
        catalog,
        table,
        name,
        new_name: None,
        kind: None,
        old_name: None,
        force_update: false,
        expression: Some(expr),
        description: desc,
        display_folder,
        format_string,
        move_names: Vec::new(),
        assembly_dir: None,
    }
    .with_bundled_assembly_dir()
    .apply()
    .await
}

/// 通过 PowerShell + .NET/CLR TOM 更新度量值。
pub async fn update_measure_via_powershell(
    port: u16,
    catalog: &str,
    table: &str,
    name: &str,
    expr: &str,
    desc: Option<&str>,
    display_folder: Option<&str>,
    format_string: Option<&str>,
) -> Result<Value, String> {
    TomMeasureRequest {
        action: TomMeasureAction::Update,
        port,
        catalog,
        table,
        name,
        new_name: None,
        kind: None,
        old_name: None,
        force_update: false,
        expression: Some(expr),
        description: desc,
        display_folder,
        format_string,
        move_names: Vec::new(),
        assembly_dir: None,
    }
    .with_bundled_assembly_dir()
    .apply()
    .await
}

/// 通过 PowerShell + .NET/CLR TOM 删除度量值。
pub async fn delete_measure_via_powershell(
    port: u16,
    catalog: &str,
    table: &str,
    name: &str,
) -> Result<Value, String> {
    TomMeasureRequest {
        action: TomMeasureAction::Delete,
        port,
        catalog,
        table,
        name,
        new_name: None,
        kind: None,
        old_name: None,
        force_update: false,
        expression: None,
        description: None,
        display_folder: None,
        format_string: None,
        move_names: Vec::new(),
        assembly_dir: None,
    }
    .with_bundled_assembly_dir()
    .apply()
    .await
}

/// 通过 PowerShell + .NET/CLR TOM 批量把度量值移动到目标文件夹。
/// 只改 DisplayFolder，不动表达式/格式/描述；一次 SaveChanges 完成全部移动。
pub async fn move_measures_to_folder_via_powershell(
    port: u16,
    catalog: &str,
    table: &str,
    names: Vec<String>,
    target_folder: &str,
) -> Result<Value, String> {
    TomMeasureRequest {
        action: TomMeasureAction::MoveFolder,
        port,
        catalog,
        table,
        name: "",
        new_name: None,
        kind: None,
        old_name: None,
        force_update: false,
        expression: None,
        description: None,
        display_folder: Some(target_folder),
        format_string: None,
        move_names: names,
        assembly_dir: None,
    }
    .with_bundled_assembly_dir()
    .apply()
    .await
}

// ---------------------------------------------------------------------------
// 单元测试（不依赖真实 Power BI 实例）
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn xml_escape_and_unescape_roundtrip() {
        let raw = "A & B < C > D \"quoted\" 'single'";
        let escaped = xml_escape(raw);
        assert_eq!(
            escaped,
            "A &amp; B &lt; C &gt; D &quot;quoted&quot; &apos;single&apos;"
        );
        assert_eq!(xml_unescape(&escaped), raw);
        // 表达式中的 DAX 比较符也不能破坏 XML
        let dax = "CALCULATE(COUNTROWS(T), T[x] > 3 && T[y] < 5)";
        let wrapped = format!("<Statement>{}</Statement>", xml_escape(dax));
        assert!(wrapped.contains("&gt;") && wrapped.contains("&lt;") && wrapped.contains("&amp;"));
        assert!(!wrapped.contains("> 3 &&"));
    }

    #[test]
    fn tmsl_measure_json_construction() {
        let def = measure_definition(
            "Total Sales",
            "SUM(Sales[Amount])",
            Some("销售额"),
            Some("KPI"),
            Some("#,0.00"),
        );
        assert_eq!(def["name"], "Total Sales");
        assert_eq!(def["expression"], "SUM(Sales[Amount])");
        assert_eq!(def["description"], "销售额");
        assert_eq!(def["displayFolder"], "KPI");
        assert_eq!(def["formatString"], "#,0.00");

        let sparse = measure_definition("M", "1", None, None, None);
        assert!(sparse.get("description").is_none());
        assert!(sparse.get("displayFolder").is_none());
        assert!(sparse.get("formatString").is_none());

        let create = tmsl_create("Model", "Sales", &def);
        assert_eq!(create["create"]["parentObject"]["database"], "Model");
        assert_eq!(create["create"]["parentObject"]["table"], "Sales");
        assert_eq!(create["create"]["measure"]["name"], "Total Sales");

        let alter = tmsl_alter("Model", "Sales", "Total Sales", &def);
        assert_eq!(alter["alter"]["object"]["measure"], "Total Sales");
        assert_eq!(
            alter["alter"]["measure"]["expression"],
            "SUM(Sales[Amount])"
        );

        // 重命名：object 指向旧名，measure 定义使用新名
        let renamed = measure_definition("Revenue", "SUM(Sales[Amount])", None, None, None);
        let alter_rename = tmsl_alter("Model", "Sales", "Total Sales", &renamed);
        assert_eq!(alter_rename["alter"]["object"]["measure"], "Total Sales");
        assert_eq!(alter_rename["alter"]["measure"]["name"], "Revenue");

        let delete = tmsl_delete("Model", "Sales", "Total Sales");
        assert_eq!(delete["delete"]["object"]["measure"], "Total Sales");
        assert!(delete["delete"].get("measure").is_none());

        // 序列化后 XML 转义可安全放入 Statement
        let text = serde_json::to_string(&create).unwrap();
        let stmt = xml_escape(&text);
        assert!(stmt.contains("&quot;create&quot;"));
        assert!(!stmt.contains("\"create\""));
    }

    #[test]
    fn native_payload_contains_managed_bridge_fields() {
        let req = TomMeasureRequest {
            action: TomMeasureAction::Add,
            port: 62313,
            catalog: "Model",
            table: "T",
            name: "M",
            new_name: None,
            kind: None,
            old_name: None,
            force_update: false,
            expression: Some("1"),
            description: Some("d"),
            display_folder: Some("f"),
            format_string: None,
            move_names: Vec::new(),
            assembly_dir: None,
        };
        let payload = req.native_payload().unwrap();
        assert_eq!(payload["op"], "tom.apply");
        assert_eq!(payload["action"], "create");
        assert_eq!(payload["port"], 62313);
        assert_eq!(payload["expression"], "1");
        assert!(payload.get("assemblyDir").is_none());
    }

    #[test]
    fn update_rename_routes_old_and_new_name_to_all_transports() {
        let mut r = req(TomMeasureAction::Update);
        r.new_name = Some("Revenue");

        // 托管桥接：改走 alter，name 为新名、oldName 为旧名
        let payload = r.native_payload().unwrap();
        assert_eq!(payload["action"], "alter");
        assert_eq!(payload["name"], "Revenue");
        assert_eq!(payload["oldName"], "Total Sales");

        // PowerShell：保留旧名定位 + newName 字段，脚本内执行改名并检查冲突
        let script = r.build_powershell_tom_script().unwrap();
        assert!(script.contains("\"newName\":\"Revenue\""));
        assert!(script.contains("$m.Name = $newName"));
        assert!(script.contains("已存在"));

        // 未改名时仍走 update，不携带 oldName/newName
        let same = req(TomMeasureAction::Update);
        let payload_same = same.native_payload().unwrap();
        assert_eq!(payload_same["action"], "update");
        assert!(payload_same.get("oldName").is_none());

        let mut same_name = req(TomMeasureAction::Update);
        same_name.new_name = Some("Total Sales");
        let payload_same_name = same_name.native_payload().unwrap();
        assert_eq!(payload_same_name["action"], "update");
        assert!(payload_same_name.get("oldName").is_none());

        // 新名同样做标识符校验
        let mut bad = req(TomMeasureAction::Update);
        bad.new_name = Some("bad\u{0001}name");
        assert!(bad.validate().is_err());
    }

    #[test]
    fn column_edit_routes_alter_with_kind() {
        // 概览页列编辑：kind=column 时走 alter + kind 字段（桥接按列定位）。
        let mut r = req(TomMeasureAction::Update);
        r.kind = Some("column");
        // 列编辑不要求表达式：描述/改名单独可保存。
        r.description = Some("新的列描述");
        r.display_folder = None;
        r.format_string = None;
        r.expression = None;
        assert!(r.validate().is_ok(), "列编辑允许无表达式");
        let payload = r.native_payload().unwrap();
        assert_eq!(payload["action"], "alter");
        assert_eq!(payload["kind"], "column");
        assert_eq!(payload["name"], "Total Sales");
        assert_eq!(payload["description"], "新的列描述");
        assert!(payload.get("expression").is_none());
        assert!(payload.get("oldName").is_none());
    }

    #[test]
    fn folder_rename_routes_alter_with_old_and_new_path() {
        // 概览页文件夹改名：name = 旧路径、newName = 新路径（与度量值改名同约定），
        // 不要求表达式。
        let mut r = req(TomMeasureAction::Update);
        r.kind = Some("folder");
        r.name = "KPI";
        r.new_name = Some("KPI2");
        r.expression = None;
        r.description = None;
        r.display_folder = None;
        r.format_string = None;
        assert!(r.validate().is_ok(), "文件夹改名不需要表达式");
        let payload = r.native_payload().unwrap();
        assert_eq!(payload["action"], "alter");
        assert_eq!(payload["kind"], "folder");
        assert_eq!(payload["name"], "KPI");
        assert_eq!(payload["newName"], "KPI2");
        assert!(payload.get("oldName").is_none());

        // 新路径为空/缺失必须报错（validate 兜底，update_measure 入口也已挡）
        let mut bad = r.clone_fields();
        bad.new_name = Some("  ");
        assert!(bad.validate().is_err());
        let mut no_new = r.clone_fields();
        no_new.new_name = None;
        assert!(no_new.validate().is_err());
    }

    #[test]
    fn create_with_force_update_carries_flag() {
        let mut r = req(TomMeasureAction::Add);
        r.force_update = true;
        let payload = r.native_payload().unwrap();
        assert_eq!(payload["action"], "create");
        assert_eq!(payload["forceUpdate"], true);
        // 未开启时不携带该字段
        let plain = req(TomMeasureAction::Add);
        let p = plain.native_payload().unwrap();
        assert!(p.get("forceUpdate").is_none());
        // update 动作不携带（upsert 只属于 create）
        let mut up = req(TomMeasureAction::Update);
        up.force_update = true;
        let p2 = up.native_payload().unwrap();
        assert!(p2.get("forceUpdate").is_none());
    }

    #[test]
    fn name_validation_rejects_empty_and_dangerous_inputs() {
        assert!(validate_identifier("", "度量值名称").is_err());
        assert!(validate_identifier("   ", "度量值名称").is_err());
        assert!(validate_identifier("bad\u{0000}name", "度量值名称").is_err());
        assert!(validate_identifier(&"x".repeat(256), "度量值名称").is_err());
        assert!(validate_identifier("合法度量值 ①", "度量值名称").is_ok());
        assert!(validate_expression("").is_err());
        assert!(validate_expression("SUM(T[x])").is_ok());

        // 写入必须显式 catalog；拒绝路径/跨库字符串
        assert!(require_catalog("").is_err());
        assert!(validate_catalog("").is_ok()); // 只读允许默认库
        assert!(validate_catalog("Model").is_ok());
        assert!(validate_catalog("../other").is_err());
        assert!(validate_catalog("C:\\secret").is_err());
        assert!(validate_catalog("db/server").is_err());
        assert!(validate_catalog("a:b").is_err());
    }

    #[test]
    fn envelope_and_soap_action_are_correct() {
        let env = envelope("<Execute/>");
        assert!(env.starts_with("<?xml version=\"1.0\" encoding=\"utf-8\"?>"));
        assert!(env.contains("<Body><Execute/></Body>"));
        assert!(env.contains("http://schemas.xmlsoap.org/soap/envelope/"));
        assert_eq!(soap_action("<Execute xmlns=\"x\">"), "Execute");
        assert_eq!(soap_action("<Discover xmlns=\"x\">"), "Discover");
    }

    #[test]
    fn parse_rows_handles_namespace_and_values() {
        let xml = "<root><row><TABLE_NAME>Sales</TABLE_NAME><MEASURE_NAME>A &amp; B</MEASURE_NAME><ns:X>skip</ns:X></row><row/></root>";
        let rows = parse_rows(xml);
        assert_eq!(rows.len(), 1);
        assert_eq!(row_get(&rows[0], &["TABLE_NAME"]), Some("Sales"));
        assert_eq!(row_get(&rows[0], &["MEASURE_NAME"]), Some("A & B"));
        assert!(rows[0].get("ns:X").is_none());
    }

    #[test]
    fn fault_description_is_extracted() {
        let xml = "<Envelope><Body><Fault><faultstring>short</faultstring><detail><Error><Description>对象不存在</Description></Error></detail></Fault></Body></Envelope>";
        assert_eq!(extract_fault(xml), Some("对象不存在".to_string()));
        assert_eq!(extract_fault("<Envelope><Body/></Envelope>"), None);
    }

    fn req<'a>(action: TomMeasureAction) -> TomMeasureRequest<'a> {
        TomMeasureRequest {
            action,
            port: 49213,
            catalog: "SalesModel",
            table: "Sales",
            name: "Total Sales",
            new_name: None,
            kind: None,
            old_name: None,
            force_update: false,
            expression: Some("SUM(Sales[Amount])"),
            description: Some("销售额"),
            display_folder: Some("KPI"),
            format_string: Some("#,0.00"),
            move_names: if action == TomMeasureAction::MoveFolder {
                vec!["Total Sales".to_string()]
            } else {
                Vec::new()
            },
            assembly_dir: None,
        }
    }

    impl<'a> TomMeasureRequest<'a> {
        /// 测试辅助：克隆全部字段（struct 未实现 Clone，字段里含引用生命周期）。
        fn clone_fields(&self) -> TomMeasureRequest<'a> {
            TomMeasureRequest {
                action: self.action,
                port: self.port,
                catalog: self.catalog,
                table: self.table,
                name: self.name,
                new_name: self.new_name,
                kind: self.kind,
                old_name: self.old_name,
                force_update: self.force_update,
                expression: self.expression,
                description: self.description,
                display_folder: self.display_folder,
                format_string: self.format_string,
                move_names: self.move_names.clone(),
                assembly_dir: self.assembly_dir.clone(),
            }
        }
    }

    #[test]
    fn tmdl_preview_blocks_are_stripped_before_deploy() {
        let tmdl = "/// @preview
<div>onerror=alert(1)</div>
/// @end-preview
function 'HtmlKit.CardGrid' = (Cards : STRING) => Cards
";
        let stripped = super::strip_preview_blocks(tmdl);
        assert!(!stripped.contains("onerror"));
        assert!(stripped.contains("function 'HtmlKit.CardGrid'"));
    }

    #[test]
    fn tom_scripts_force_v19_assembly_and_ps51_host() {
        let s = req(TomMeasureAction::Add)
            .build_powershell_tom_script()
            .unwrap();
        assert!(s.contains("[Reflection.Assembly]::LoadFile"));
        assert!(s.contains("NexusTomObject 'Microsoft.AnalysisServices.Tabular.Server'"));
        assert!(!s.contains("New-Object Microsoft.AnalysisServices.Tabular.Server"));
        let r = req(TomMeasureAction::Add);
        let payload = r.payload_json().unwrap();
        let deploy =
            super::TOM_DEPLOY_PS_TEMPLATE.replace("__PAYLOAD__", &payload.replace('\'', "''"));
        assert!(deploy.contains("[Reflection.Assembly]::LoadFile"));
        assert!(deploy.contains("NexusTomObject 'Microsoft.AnalysisServices.Tabular.Server'"));
    }

    #[test]
    fn tom_request_validation_covers_all_actions() {
        assert!(req(TomMeasureAction::Add).validate().is_ok());
        assert!(req(TomMeasureAction::Update).validate().is_ok());
        assert!(req(TomMeasureAction::Delete).validate().is_ok());

        let mut bad = req(TomMeasureAction::Add);
        bad.port = 0;
        assert!(bad.validate().is_err());

        let mut bad = req(TomMeasureAction::Add);
        bad.catalog = "";
        assert!(bad.validate().is_err()); // 写入必须显式 catalog

        let mut bad = req(TomMeasureAction::Add);
        bad.expression = None;
        assert!(bad.validate().is_err()); // create/update 必须有表达式

        let mut ok = req(TomMeasureAction::Delete);
        ok.expression = None; // delete 不需要表达式
        assert!(ok.validate().is_ok());

        let mut bad = req(TomMeasureAction::Add);
        bad.name = "bad\u{0001}name";
        assert!(bad.validate().is_err());

        let mut bad = req(TomMeasureAction::Add);
        let too_long = "x".repeat(MAX_OPTIONAL_FIELD_CHARS + 1);
        bad.description = Some(too_long.as_str());
        assert!(bad.validate().is_err());
    }

    #[test]
    fn tom_move_folder_script_only_touches_display_folder() {
        let r = TomMeasureRequest {
            action: TomMeasureAction::MoveFolder,
            port: 49213,
            catalog: "SalesModel",
            table: "Sales",
            name: "",
            new_name: None,
            kind: None,
            old_name: None,
            force_update: false,
            expression: None,
            description: None,
            display_folder: Some("KPI\\Q1"),
            format_string: None,
            move_names: vec!["M1".to_string(), "M2".to_string()],
            assembly_dir: None,
        };
        assert!(r.validate().is_ok(), "移动动作不需要表达式");
        let script = r.build_powershell_tom_script().unwrap();
        assert!(script.contains("'movefolder'"));
        assert!(script.contains("moveNames"));
        // movefolder 分支只赋值 DisplayFolder（整个模板还含其它动作的分支，
        // 因此只检查该分支切片，而不是全文）。
        let start = script.find("'movefolder'").expect("要有 movefolder 分支");
        let branch = &script[start..];
        let end = branch.find("default { throw").unwrap_or(branch.len());
        let branch = &branch[..end];
        assert!(branch.contains("$m.DisplayFolder = $target"));
        assert!(!branch.contains("$m.Expression ="));
    }

    #[test]
    fn tom_script_embeds_rust_asset_assembly_dir() {
        let dir = paths::assets_dir().join("lib");
        assert!(dir.is_dir(), "assets/lib 必须随工程提供 TOM DLL");
        let r = TomMeasureRequest {
            action: TomMeasureAction::MoveFolder,
            port: 49213,
            catalog: "SalesModel",
            table: "Sales",
            name: "",
            new_name: None,
            kind: None,
            old_name: None,
            force_update: false,
            expression: None,
            description: None,
            display_folder: Some("KPI"),
            format_string: None,
            move_names: vec!["M1".to_string()],
            assembly_dir: None,
        }
        .with_bundled_assembly_dir();
        let script = r.build_powershell_tom_script().unwrap();
        let embedded = dir
            .to_string_lossy()
            .replace('\\', "\\\\")
            .replace('"', "\\\"");
        assert!(
            script.contains(&format!("\"assemblyDir\":\"{embedded}\"")),
            "PowerShell 载荷必须带 Rust 侧解析出的 assets/lib 路径"
        );
    }

    #[test]
    fn tom_move_folder_requires_names() {
        let mut r = TomMeasureRequest {
            action: TomMeasureAction::MoveFolder,
            port: 49213,
            catalog: "SalesModel",
            table: "Sales",
            name: "",
            new_name: None,
            kind: None,
            old_name: None,
            force_update: false,
            expression: None,
            description: None,
            display_folder: Some("KPI"),
            format_string: None,
            move_names: Vec::new(),
            assembly_dir: None,
        };
        assert!(r.validate().is_err(), "空列表必须报错");
        r.move_names = vec!["bad\u{0001}".to_string()];
        assert!(r.validate().is_err(), "非法名称必须报错");
        r.move_names = vec!["M1".to_string()];
        assert!(r.validate().is_ok());
    }

    #[test]
    fn tom_powershell_script_embeds_payload_and_escapes_quotes() {
        let mut r = req(TomMeasureAction::Add);
        r.name = "matt's measure";
        r.expression = Some("CALCULATE(SUM(T[x]), T[y] = 'a''b')");
        let script = r.build_powershell_tom_script().unwrap();

        // 关键 CLR/TOM 调用点都在
        assert!(script.contains("Microsoft.AnalysisServices.Tabular.Server"));
        assert!(script.contains("[Reflection.Assembly]::LoadFile"));
        assert!(script.contains("[Activator]::CreateInstance"));
        assert!(script.contains("Provider=MSOLAP"));
        assert!(script.contains("SaveChanges()"));
        assert!(!script.contains("-EncodedCommand")); // 脚本本体不含该参数（由调用方添加）
        assert!(script.contains("'create'"));
        // JSON 载荷中的单引号被加倍，避免 PowerShell 注入
        assert!(script.contains("matt''s measure"));
        assert!(!script.contains("matt's measure\""));
        // 占位符已被替换
        assert!(!script.contains("__PAYLOAD__"));

        let update = req(TomMeasureAction::Update)
            .build_powershell_tom_script()
            .unwrap();
        assert!(update.contains("'update'"));
        let delete = req(TomMeasureAction::Delete)
            .build_powershell_tom_script()
            .unwrap();
        assert!(delete.contains("'delete'"));
        // 载荷中动作字段为 delete（JSON 双引号保留在 PowerShell 单引号字符串中）
        assert!(delete.contains("\"action\":\"delete\""));
    }

    #[test]
    fn tom_dotnet_snippet_contains_operation_and_escapes_literals() {
        let mut r = req(TomMeasureAction::Add);
        r.name = "a\"b\\c";
        let snippet = r.build_dotnet_snippet().unwrap();
        assert!(snippet.contains("Microsoft.AnalysisServices.Tabular"));
        assert!(snippet.contains("server.Connect(\"Provider=MSOLAP"));
        assert!(snippet.contains("table.Measures.Add(m)"));
        assert!(snippet.contains("a\\\"b\\\\c"));
        assert!(snippet.contains("model.SaveChanges()"));

        let del = req(TomMeasureAction::Delete)
            .build_dotnet_snippet()
            .unwrap();
        assert!(del.contains("table.Measures.Remove(m)"));
        assert!(!del.contains("Expression ="));
    }

    #[test]
    fn tom_powershell_script_guards_all_join_path_inputs() {
        // 回归：Tauri GUI 启动的 PowerShell 有时 Get-Location / MainModule 为空。
        // $ErrorActionPreference='Stop' 下未守卫的 Join-Path 会让脚本在进入 TOM
        // 之前就以 CLIXML 错误退出（用户拖度量值到文件夹时遇到）。
        let script = req(TomMeasureAction::MoveFolder)
            .build_powershell_tom_script()
            .unwrap();
        // 每一处 Join-Path 都不允许直接拿未判空的表达式当 -Path。
        assert!(!script.contains("Join-Path (Get-Location).Path"));
        assert!(script.contains("if ($cwd)"));
        assert!(script.contains("if ($PSScriptRoot)"));
        assert!(script.contains("[IO.Directory]::GetCurrentDirectory()"));
        assert!(script.contains("'movefolder'"));
    }

    #[test]
    fn tom_write_error_mentions_offline_fallback() {
        let msg = write_error("新增", "连接被拒绝");
        assert!(msg.contains("新增度量值失败"));
        assert!(msg.contains("PBIP 离线度量管理"));
        assert!(msg.contains("连接被拒绝"));
    }

    #[tokio::test]
    async fn model_tree_fails_fast_when_port_is_not_http_xmla() {
        // 本地 PBI Desktop 只开放 MSOLAP TCP：探测必须先快速失败，
        // 否则 3 次 Discover 会各等满 60s HTTP 超时才降级到 ADOMD。
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().unwrap().port();
        let started = std::time::Instant::now();
        let res = tokio::time::timeout(
            std::time::Duration::from_secs(2),
            model_tree(port, "Model"),
        )
        .await
        .expect("model_tree 不应等满 HTTP 超时");
        let err = res.unwrap_err();
        assert!(err.contains("HTTP XMLA"), "err={err}");
        assert!(started.elapsed() < std::time::Duration::from_secs(2));
    }

    #[tokio::test]
    async fn is_available_false_fast_when_port_is_not_http_xmla() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().unwrap().port();
        let started = std::time::Instant::now();
        let ok = tokio::time::timeout(
            std::time::Duration::from_secs(2),
            is_available(port),
        )
        .await
        .expect("is_available 不应等满 HTTP 超时")
        .unwrap();
        assert!(!ok);
        assert!(started.elapsed() < std::time::Duration::from_secs(2));
    }

    #[tokio::test]
    async fn http_xmla_probe_detects_http_endpoint() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().unwrap().port();
        let handle = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf);
                let _ = stream.write_all(
                    b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                );
                let _ = stream.flush();
            }
        });
        assert!(
            http_xmla_reachable(port).await,
            "返回 HTTP 响应的端点应判定为可达"
        );
        let _ = handle.join();
    }
}
