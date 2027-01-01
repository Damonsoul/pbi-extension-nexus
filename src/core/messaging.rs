//! 消息平台集成（Telegram / Discord / 飞书 / 企业微信）的纯函数层。
//!
//! 这里只负责"配置 ↔ 报文"的转换、长度切分与响应解析，不发请求、不碰配置文件，
//! 方便做单元测试；实际的 HTTP 调用在 `commands.rs::msg_send` 里。
//!
//! 切分 / 截断 / 回退策略参考了 Alma 本体的实现（只读参考，未复制凭据或配置）：
//! - Telegram：按 Unicode 码点计 4096 上限；解析模式被拒时回退为纯文本重发一次。
//! - Discord：2000 字符上限，优先在换行处切、其次空格、最后硬切；未闭合的代码块
//!   标记会带到下一段，避免后半段渲染成"半个代码块"。
//! - 飞书：先发富文本 post（md 标签，≤28KB），被拒则退回 text；token 带过期缓存。
//! - 企业微信：text 2048 字节 / markdown 4096 字节上限，按字节截断；token 带过期缓存。

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// 支持的消息平台标识（与配置里 `platform` 字段一致）。
pub const PLATFORMS: [&str; 4] = ["telegram", "discord", "feishu", "wecom"];

/// 各平台单条消息的长度上限。
pub const TELEGRAM_TEXT_LIMIT: usize = 4096;
pub const TELEGRAM_CAPTION_LIMIT: usize = 1024;
pub const DISCORD_CONTENT_LIMIT: usize = 2000;
pub const FEISHU_POST_LIMIT_BYTES: usize = 28 * 1024;
pub const FEISHU_TEXT_CHUNK_LIMIT: usize = 20_000;
pub const WECOM_TEXT_LIMIT_BYTES: usize = 2048;
pub const WECOM_MARKDOWN_LIMIT_BYTES: usize = 4096;

/// 单个消息平台账号配置（存在 config.json 的 `msg_platforms` 数组里）。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct MsgPlatform {
    pub id: String,
    /// "telegram" | "discord" | "feishu" | "wecom"
    pub platform: String,
    /// 用户自定义名称
    pub name: String,
    #[serde(default)]
    pub enabled: bool,
    /// Telegram / Discord 的机器人 token
    #[serde(default)]
    pub bot_token: String,
    /// Telegram chat_id / Discord channel_id / 飞书 chat_id
    #[serde(default)]
    pub chat_id: String,
    /// 飞书 App ID
    #[serde(default)]
    pub app_id: String,
    /// 飞书 App Secret
    #[serde(default)]
    pub app_secret: String,
    /// 企业微信 Corp ID
    #[serde(default)]
    pub corp_id: String,
    /// 企业微信 Corp Secret
    #[serde(default)]
    pub corp_secret: String,
    /// 企业微信 Agent ID
    #[serde(default)]
    pub agent_id: String,
}

impl MsgPlatform {
    /// 按平台返回"发送前必须非空"的字段名列表（用于配置校验与前端提示）。
    pub fn required_fields(&self) -> &'static [&'static str] {
        match self.platform.as_str() {
            "telegram" | "discord" => &["bot_token", "chat_id"],
            "feishu" => &["app_id", "app_secret", "chat_id"],
            "wecom" => &["corp_id", "corp_secret", "agent_id"],
            _ => &[],
        }
    }

    /// 缺失的必填字段；空数组表示配置完整。
    pub fn missing_fields(&self) -> Vec<&'static str> {
        let lookup = |f: &str| -> &str {
            match f {
                "bot_token" => &self.bot_token,
                "chat_id" => &self.chat_id,
                "app_id" => &self.app_id,
                "app_secret" => &self.app_secret,
                "corp_id" => &self.corp_id,
                "corp_secret" => &self.corp_secret,
                "agent_id" => &self.agent_id,
                _ => "",
            }
        };
        self.required_fields()
            .iter()
            .filter(|f| lookup(f).trim().is_empty())
            .copied()
            .collect()
    }
}

/// 从配置快照里解析出消息平台列表；单条损坏不致整表失败。
pub fn parse_platforms(cfg: &Value) -> Vec<MsgPlatform> {
    let items = match cfg.get("msg_platforms") {
        Some(Value::Array(items)) => items,
        _ => return Vec::new(),
    };
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        match serde_json::from_value::<MsgPlatform>(item.clone()) {
            Ok(p) => out.push(p),
            Err(e) => log::warn!("msg_platforms: skip malformed entry: {e}"),
        }
    }
    out
}

/// `msg_send` 的返回体。
#[derive(Debug, Clone, Serialize)]
pub struct SendOutcome {
    pub success: bool,
    pub platform: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl SendOutcome {
    pub fn ok(platform: &str, message_id: Option<String>) -> Self {
        Self {
            success: true,
            platform: platform.to_string(),
            message_id,
            error: None,
        }
    }
    pub fn fail(platform: &str, error: impl Into<String>) -> Self {
        Self {
            success: false,
            platform: platform.to_string(),
            message_id: None,
            error: Some(error.into()),
        }
    }
}

// ---------------------------------------------------------------------------
// 通用：按码点截断 / 切分
// ---------------------------------------------------------------------------

/// 按 Unicode 码点（而非字节）截断到 `limit` 个字符，末尾补省略号。
pub fn truncate_chars(text: &str, limit: usize) -> String {
    let count = text.chars().count();
    if count <= limit {
        return text.to_string();
    }
    if limit == 0 {
        return String::new();
    }
    let mut out: String = text.chars().take(limit.saturating_sub(1)).collect();
    out.push('…');
    out
}

/// 按字节截断（不切断 UTF-8 多字节序列），末尾补省略号。
/// 企业微信 text/markdown 的上限是按字节算的。
pub fn truncate_bytes(text: &str, limit: usize) -> String {
    if text.len() <= limit {
        return text.to_string();
    }
    if limit <= 3 {
        return text.chars().take(limit / 4.max(1)).collect();
    }
    let ellipsis = "…";
    let budget = limit - ellipsis.len();
    let mut end = budget.min(text.len());
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    let mut out = String::with_capacity(end + ellipsis.len());
    out.push_str(&text[..end]);
    out.push_str(ellipsis);
    out
}

/// 按字节上限切成多段（不切断 UTF-8 多字节序列），优先在换行处切。
/// 企业微信 markdown 4096 字节上限用它；各段字节数 ≤ `limit`。
pub fn split_by_bytes(text: &str, limit: usize) -> Vec<String> {
    if limit == 0 {
        return vec![String::new()];
    }
    if text.len() <= limit {
        return vec![text.to_string()];
    }
    let mut out = Vec::new();
    let mut rest = text;
    while !rest.is_empty() {
        if rest.len() <= limit {
            out.push(rest.to_string());
            break;
        }
        // 在 [limit/2, limit] 内找最后一个换行
        let mut cut = None;
        let half = limit / 2;
        let mut end = limit;
        while end > half && !rest.is_char_boundary(end) {
            end -= 1;
        }
        // 从 end 往回找换行
        if let Some(pos) = rest[..end].rfind('\n') {
            if pos >= half {
                cut = Some(pos);
            }
        }
        let cut = match cut {
            Some(c) => c,
            None => end,
        };
        if cut == 0 {
            // 单个字符就超过 limit：强行取一个字符，避免死循环
            let ch_len = rest.chars().next().map(|c| c.len_utf8()).unwrap_or(1);
            let take = ch_len.min(rest.len());
            out.push(rest[..take].to_string());
            rest = &rest[take..];
            continue;
        }
        out.push(rest[..cut].to_string());
        rest = rest[cut..].trim_start_matches('\n');
    }
    out.retain(|s: &String| !s.is_empty());
    if out.is_empty() {
        out.push(String::new());
    }
    out
}

/// 把长文本按码点数切成多段，优先在换行处切（在后半区找），找不到就硬切。
/// 返回的段拼起来等于原文（不丢字符）。
pub fn split_plain_text(text: &str, limit: usize) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() <= limit {
        return vec![text.to_string()];
    }
    if limit < 2 {
        return vec![text.to_string()];
    }
    let mut out = Vec::new();
    let mut start = 0;
    while start < chars.len() {
        if chars.len() - start <= limit {
            out.push(chars[start..].iter().collect());
            break;
        }
        // 在 [limit/2, limit) 区间找最后一个换行
        let mut cut = None;
        let half = limit / 2;
        let mut i = half;
        while i < limit {
            if chars[start + i] == '\n' {
                cut = Some(i);
            }
            i += 1;
        }
        match cut {
            Some(c) => {
                out.push(chars[start..start + c].iter().collect());
                start += c + 1;
            }
            None => {
                out.push(chars[start..start + limit].iter().collect());
                start += limit;
            }
        }
    }
    out.retain(|s: &String| !s.is_empty());
    if out.is_empty() {
        out.push(String::new());
    }
    out
}

// ---------------------------------------------------------------------------
// Telegram
// ---------------------------------------------------------------------------

/// Telegram sendMessage 的 JSON 报文。
/// `parse_mode` 为 `Some` 时带解析模式；为 `None` 时是纯文本（解析失败后的回退）。
pub fn build_telegram_payload(chat_id: &str, content: &str, parse_mode: Option<&str>) -> Value {
    let mut obj = serde_json::Map::new();
    obj.insert("chat_id".into(), json!(chat_id));
    obj.insert(
        "text".into(),
        json!(truncate_chars(content, TELEGRAM_TEXT_LIMIT)),
    );
    if let Some(mode) = parse_mode {
        obj.insert("parse_mode".into(), json!(mode));
    }
    Value::Object(obj)
}

/// 判断 Telegram 的失败是否是"解析实体失败"——这种情况应回退为纯文本重发。
/// Telegram 返回 `{"ok":false,"error_code":400,"description":"Bad Request: can't parse entities: ..."}`
pub fn telegram_is_parse_error(body: &Value) -> bool {
    let code = body.get("error_code").and_then(Value::as_i64);
    let desc = body
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    code == Some(400) && (desc.contains("can't parse entities") || desc.contains("can't parse"))
}

/// Telegram 响应：`{"ok":true,"result":{"message_id":123}}`。
pub fn parse_telegram_response(body: &Value) -> Result<Option<String>, String> {
    if body.get("ok").and_then(Value::as_bool) == Some(true) {
        let id = body.pointer("/result/message_id").and_then(|v| {
            v.as_i64()
                .map(|i| i.to_string())
                .or_else(|| v.as_str().map(str::to_string))
        });
        Ok(id)
    } else {
        Err(extract_error(body, &["description"]))
    }
}

/// 图片说明（caption）上限 1024 码点。
pub fn telegram_caption(content: &str) -> String {
    truncate_chars(content, TELEGRAM_CAPTION_LIMIT)
}

// ---------------------------------------------------------------------------
// Discord
// ---------------------------------------------------------------------------

/// Discord 创建消息的 JSON 报文。
pub fn build_discord_payload(content: &str) -> Value {
    json!({ "content": content })
}

/// Discord 的 content 上限 2000；超过就切段，优先在换行处切、其次空格、最后硬切，
/// 并把未闭合的 ``` 代码块标记带到下一段开头（否则后半段会被渲染成半个代码块）。
/// 返回段数 ≥ 1；每段 ≤ 2000 字符（按 UTF-16 code unit 近似，与 Discord 一致）。
pub fn split_discord_content(text: &str, limit: usize) -> Vec<String> {
    if limit < 64 {
        return vec![text.to_string()];
    }
    if utf16_len(text) <= limit {
        return vec![text.to_string()];
    }
    let mut out = Vec::new();
    let mut rest = text.to_string();
    let mut carry = String::new(); // 上一段留下的未闭合代码块标记行
    while !rest.is_empty() {
        let prefix = if carry.is_empty() {
            String::new()
        } else {
            format!("{carry}\n")
        };
        let candidate = format!("{prefix}{rest}");
        if utf16_len(&candidate) <= limit {
            out.push(candidate);
            break;
        }
        // 预留 12 字符给续接标记
        let soft = limit - 12;
        let prefix_len = utf16_len(&prefix);
        let min_cut = prefix_len + (soft.saturating_sub(prefix_len)) / 2;
        // 优先在 [min_cut, soft) 找最后一个换行
        let mut cut = find_last_before(&candidate, '\n', soft);
        let mut skip = 1;
        if cut.map_or(true, |c| c <= min_cut) {
            // 空格切同样丢掉分隔空格（与换行切一致）
            cut = find_last_before(&candidate, ' ', soft);
            skip = 1;
            if cut.map_or(true, |c| c <= min_cut) {
                cut = Some(soft);
                skip = 0;
                // 不要切断代理对
                if let Some(c) = cut {
                    if c > 0 {
                        let cu = candidate.encode_utf16().nth(c - 1).unwrap_or(0);
                        if (0xD800..=0xDBFF).contains(&cu) {
                            cut = Some(c - 1);
                        }
                    }
                }
            }
        }
        let cut = cut.unwrap_or(soft);
        let (head, tail) = split_at_utf16(&candidate, cut);
        rest = if skip == 1 {
            tail.chars().skip(1).collect()
        } else {
            tail
        };
        // 检查这一段是否以未闭合的代码块结尾
        match unclosed_fence(&head) {
            Some(f) => {
                let mut h = head;
                h.push_str(&format!("\n{f}"));
                out.push(h);
                carry = if f.len() <= 100 {
                    f
                } else {
                    f.chars().take(3).collect()
                };
            }
            None => {
                out.push(head);
                carry.clear();
            }
        }
    }
    out.retain(|s| !s.is_empty());
    if out.is_empty() {
        out.push(String::new());
    }
    out
}

/// 找 `ch` 在 `s` 的前 `until` 个 UTF-16 code unit 内的最后一次出现（返回 code unit 下标）。
fn find_last_before(s: &str, ch: char, until: usize) -> Option<usize> {
    let mut last = None;
    let mut idx = 0;
    for c in s.encode_utf16() {
        if idx >= until {
            break;
        }
        if c == ch as u16 {
            last = Some(idx);
        }
        idx += 1;
    }
    last
}

/// 按前 `n` 个 UTF-16 code unit 切分字符串（不切断代理对 / 多字节）。
fn split_at_utf16(s: &str, n: usize) -> (String, String) {
    let mut head = String::new();
    let mut units = 0;
    let mut chars = s.chars().peekable();
    while let Some(&c) = chars.peek() {
        let cu = c.len_utf16();
        if units + cu > n {
            break;
        }
        head.push(c);
        units += cu;
        chars.next();
    }
    let tail: String = chars.collect();
    (head, tail)
}

/// UTF-16 code unit 长度（Discord 的 2000 上限按这个算）。
fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// 如果文本里有未闭合的 ``` 代码块，返回该行（用于带到下一段把代码块重新打开）。
/// 规则：逐行扫描，遇到以 ``` 开头的行切换开/关状态；结束时仍处于打开状态则返回那一行。
fn unclosed_fence(text: &str) -> Option<String> {
    let mut open: Option<String> = None;
    for line in text.split('\n') {
        let t = line.trim_start();
        if t.starts_with("```") {
            match &open {
                Some(_) => open = None,
                None => open = Some(t[..3.min(t.len())].to_string()),
            }
        }
    }
    open
}

/// Discord 响应：成功返回消息对象（含 id），失败为 `{"code":..,"message":".."}`。
pub fn parse_discord_response(body: &Value) -> Result<Option<String>, String> {
    if let Some(id) = body.get("id").and_then(Value::as_str) {
        return Ok(Some(id.to_string()));
    }
    Err(extract_error(body, &["message", "errors"]))
}

// ---------------------------------------------------------------------------
// 飞书
// ---------------------------------------------------------------------------

/// 飞书 tenant_access_token 请求体。
pub fn build_feishu_token_payload(app_id: &str, app_secret: &str) -> Value {
    json!({ "app_id": app_id, "app_secret": app_secret })
}

/// 飞书 tenant_access_token 响应：`{"code":0,"msg":"ok","tenant_access_token":"t-xxx","expire":7200}`。
/// 返回 (token, 过期秒数)；没有 expire 字段时按 7200 算。
pub fn parse_feishu_token_response(body: &Value) -> Result<(String, i64), String> {
    let code = body.get("code").and_then(Value::as_i64);
    let token = body.get("tenant_access_token").and_then(Value::as_str);
    match (code, token) {
        (Some(0), Some(t)) if !t.is_empty() => {
            let expire = body.get("expire").and_then(Value::as_i64).unwrap_or(7200);
            Ok((t.to_string(), expire.max(60)))
        }
        _ => Err(format!(
            "Feishu token error: code={} msg={}",
            body.get("code").map(Value::to_string).unwrap_or_default(),
            body.get("msg").and_then(Value::as_str).unwrap_or("unknown")
        )),
    }
}

/// 飞书 text 消息请求体（content 字段是 JSON 字符串）。
pub fn build_feishu_text_payload(receive_id: &str, content: &str) -> Value {
    json!({
        "receive_id": receive_id,
        "msg_type": "text",
        "content": json!({ "text": content }).to_string()
    })
}

/// 飞书 post（富文本）消息请求体：Markdown 放在 `zh_cn.content[0]` 的 `md` 标签里。
/// 报文超过 28KB 时返回 `None`（调用方应退回 text）。
pub fn build_feishu_post_payload(receive_id: &str, content: &str) -> Option<Value> {
    // 与 Alma 一致：把 Markdown 标题行转成加粗，避免 md 标签不渲染 #
    let normalized: String = content
        .split('\n')
        .map(|l| {
            let t = l.trim_start();
            if t.starts_with('#') {
                if let Some(rest) = t.trim_start_matches('#').strip_prefix(' ') {
                    return format!("**{}**", rest.trim_end_matches('#').trim());
                }
            }
            l.to_string()
        })
        .collect::<Vec<_>>()
        .join("\n");
    let inner = json!({
        "zh_cn": { "content": [ [ { "tag": "md", "text": normalized } ] ] }
    });
    let body = json!({
        "receive_id": receive_id,
        "msg_type": "post",
        "content": inner.to_string()
    });
    if body.to_string().len() > FEISHU_POST_LIMIT_BYTES {
        None
    } else {
        Some(body)
    }
}

/// 飞书 token 失效 / 消息失败时，是否值得刷新 token 再试一次。
pub fn feishu_should_retry_token(body: &Value) -> bool {
    let code = body.get("code").and_then(Value::as_i64).unwrap_or(-1);
    matches!(code, 99991663 | 99991661 | 99991664)
}

/// 飞书消息响应：`{"code":0,"msg":"ok","data":{"message_id":"om_xxx"}}`。
pub fn parse_feishu_message_response(body: &Value) -> Result<Option<String>, String> {
    let code = body.get("code").and_then(Value::as_i64);
    match code {
        Some(0) => Ok(body
            .pointer("/data/message_id")
            .and_then(Value::as_str)
            .map(str::to_string)),
        _ => Err(format!(
            "Feishu message error: code={} msg={}",
            body.get("code").map(Value::to_string).unwrap_or_default(),
            body.get("msg").and_then(Value::as_str).unwrap_or("unknown")
        )),
    }
}

// ---------------------------------------------------------------------------
// 企业微信
// ---------------------------------------------------------------------------

/// 企业微信 gettoken 的查询参数。
pub fn build_wecom_token_params(corp_id: &str, corp_secret: &str) -> Vec<(&'static str, String)> {
    vec![
        ("corpid", corp_id.to_string()),
        ("corpsecret", corp_secret.to_string()),
    ]
}

/// 企业微信 gettoken 响应：`{"errcode":0,"access_token":"...","expires_in":7200}`。
/// 返回 (token, 过期秒数)。
pub fn parse_wecom_token_response(body: &Value) -> Result<(String, i64), String> {
    let code = body.get("errcode").and_then(Value::as_i64);
    let token = body.get("access_token").and_then(Value::as_str);
    match (code, token) {
        (Some(0), Some(t)) if !t.is_empty() => {
            let expires = body
                .get("expires_in")
                .and_then(Value::as_i64)
                .unwrap_or(7200);
            Ok((t.to_string(), expires.max(60)))
        }
        _ => Err(format!(
            "WeCom token error: errcode={} errmsg={}",
            body.get("errcode")
                .map(Value::to_string)
                .unwrap_or_default(),
            body.get("errmsg")
                .and_then(Value::as_str)
                .unwrap_or("unknown")
        )),
    }
}

/// 企业微信的 agentid 是整数；能解析成整数就发数字，否则原样发字符串。
fn wecom_agent_value(agent_id: &str) -> Value {
    match agent_id.trim().parse::<i64>() {
        Ok(n) => json!(n),
        Err(_) => json!(agent_id),
    }
}

/// 企业微信 text 消息（按字节截到 2048）。
pub fn build_wecom_message_payload(agent_id: &str, content: &str) -> Value {
    json!({
        "touser": "@all",
        "msgtype": "text",
        "agentid": wecom_agent_value(agent_id),
        "text": { "content": truncate_bytes(content, WECOM_TEXT_LIMIT_BYTES) }
    })
}

/// 企业微信 markdown 消息（按字节截到 4096；仅支持有限的 markdown 子集）。
pub fn build_wecom_markdown_payload(agent_id: &str, content: &str) -> Value {
    json!({
        "touser": "@all",
        "msgtype": "markdown",
        "agentid": wecom_agent_value(agent_id),
        "markdown": { "content": truncate_bytes(content, WECOM_MARKDOWN_LIMIT_BYTES) }
    })
}

/// 企业微信 token 失效错误码（40014 不合法的 access_token、42001 已过期、41001 缺失）。
pub fn wecom_should_retry_token(errcode: i64) -> bool {
    matches!(errcode, 40014 | 42001 | 41001)
}

/// 企业微信 message/send 响应：`{"errcode":0,"errmsg":"ok"}`。
pub fn parse_wecom_message_response(body: &Value) -> Result<Option<String>, String> {
    let code = body.get("errcode").and_then(Value::as_i64);
    match code {
        Some(0) => Ok(body
            .get("response_code")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string)),
        _ => Err(format!(
            "WeCom message error: errcode={} errmsg={}",
            body.get("errcode")
                .map(Value::to_string)
                .unwrap_or_default(),
            body.get("errmsg")
                .and_then(Value::as_str)
                .unwrap_or("unknown")
        )),
    }
}

// ---------------------------------------------------------------------------
// Token 缓存（飞书 / 企业微信共用）
// ---------------------------------------------------------------------------

/// 一条缓存的 access token。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CachedToken {
    pub token: String,
    /// 过期时间戳（Unix 秒）
    pub expires_at: i64,
}

impl CachedToken {
    pub fn new(token: impl Into<String>, expires_in: i64, now_unix: i64) -> Self {
        // 提前 5 分钟视为过期，避免边界上用到刚失效的 token
        let skew = 300.min(expires_in / 10);
        Self {
            token: token.into(),
            expires_at: now_unix + expires_in - skew,
        }
    }

    /// `now_unix` 时刻是否仍然可用。
    pub fn is_fresh(&self, now_unix: i64) -> bool {
        !self.token.is_empty() && now_unix < self.expires_at
    }
}

/// 简单的 key → token 内存缓存（线程安全由调用方加锁，或包在 Mutex 里）。
#[derive(Debug, Default)]
pub struct TokenCache {
    map: std::collections::HashMap<String, CachedToken>,
}

impl TokenCache {
    pub fn new() -> Self {
        Self::default()
    }

    /// 取一个仍然有效的 token；没有或已过期返回 `None`。
    pub fn get(&self, key: &str, now_unix: i64) -> Option<&str> {
        self.map
            .get(key)
            .filter(|t| t.is_fresh(now_unix))
            .map(|t| t.token.as_str())
    }

    pub fn put(&mut self, key: impl Into<String>, token: CachedToken) {
        self.map.insert(key.into(), token);
    }

    /// 某个 key 的 token 失效了（服务端说不合法），删掉让下次重新取。
    pub fn invalidate(&mut self, key: &str) {
        self.map.remove(key);
    }

    pub fn len(&self) -> usize {
        self.map.len()
    }

    pub fn is_empty(&self) -> bool {
        self.map.is_empty()
    }
}

/// 从各家响应里挖出可读的错误描述。
fn extract_error(body: &Value, keys: &[&str]) -> String {
    for k in keys {
        if let Some(s) = body.get(*k).and_then(Value::as_str) {
            if !s.is_empty() {
                return s.to_string();
            }
        }
    }
    body.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn platform(platform: &str) -> MsgPlatform {
        MsgPlatform {
            id: "m1".into(),
            platform: platform.into(),
            name: "Test".into(),
            enabled: true,
            ..Default::default()
        }
    }

    // ---- 配置解析 ----

    #[test]
    fn parse_platforms_empty_or_missing() {
        assert!(parse_platforms(&json!({})).is_empty());
        assert!(parse_platforms(&json!({ "msg_platforms": [] })).is_empty());
        assert!(parse_platforms(&json!({ "msg_platforms": "oops" })).is_empty());
    }

    #[test]
    fn parse_platforms_tolerates_bad_entry() {
        let cfg = json!({ "msg_platforms": [
            { "id": "a", "platform": "telegram", "name": "TG", "bot_token": "t", "chat_id": "1" },
            { "platform": "telegram" },
            "garbage"
        ]});
        let out = parse_platforms(&cfg);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].id, "a");
        assert_eq!(out[0].bot_token, "t");
        assert!(!out[0].enabled);
    }

    #[test]
    fn missing_fields_per_platform() {
        assert_eq!(
            platform("telegram").missing_fields(),
            vec!["bot_token", "chat_id"]
        );
        let mut tg = platform("telegram");
        tg.bot_token = "x".into();
        assert_eq!(tg.missing_fields(), vec!["chat_id"]);
        assert_eq!(
            platform("feishu").missing_fields(),
            vec!["app_id", "app_secret", "chat_id"]
        );
        assert_eq!(
            platform("wecom").missing_fields(),
            vec!["corp_id", "corp_secret", "agent_id"]
        );
        let mut full = platform("wecom");
        full.corp_id = "c".into();
        full.corp_secret = "s".into();
        full.agent_id = "1000".into();
        assert!(full.missing_fields().is_empty());
    }

    // ---- 通用截断 / 切分 ----

    #[test]
    fn truncate_chars_respects_codepoints() {
        assert_eq!(truncate_chars("héllo", 10), "héllo");
        assert_eq!(truncate_chars("héllo", 5), "héllo");
        // 6 个码点的中文，截到 5 → 4 个字 + 省略号
        assert_eq!(truncate_chars("你好世界再见", 5), "你好世界…");
        assert_eq!(truncate_chars("abc", 1), "…");
        assert_eq!(truncate_chars("abc", 0), "");
        let long: String = "字".repeat(5000);
        let out = truncate_chars(&long, TELEGRAM_TEXT_LIMIT);
        assert_eq!(out.chars().count(), TELEGRAM_TEXT_LIMIT);
        assert!(out.ends_with('…'));
    }

    #[test]
    fn truncate_bytes_does_not_split_multibyte() {
        // 每个中文 3 字节；2048 字节上限 → 682 个字 + 省略号(3 字节) = 2049? 检查不超限
        let text = "字".repeat(1000);
        let out = truncate_bytes(&text, WECOM_TEXT_LIMIT_BYTES);
        assert!(out.len() <= WECOM_TEXT_LIMIT_BYTES, "len={}", out.len());
        assert!(out.ends_with('…'));
        // 短文本原样返回
        assert_eq!(truncate_bytes("hello", 100), "hello");
        assert_eq!(truncate_bytes("hello", 5), "hello");
    }

    #[test]
    fn split_plain_text_prefers_newlines_and_preserves_content() {
        assert_eq!(split_plain_text("short", 10), vec!["short"]);
        // 100 行、每行 5 字符，limit 50 → 每段约 8-9 行，在换行处切
        let text = (0..100).map(|i| format!("l{i:03}\n")).collect::<String>();
        let parts = split_plain_text(&text, 50);
        assert!(parts.len() > 1);
        for p in &parts {
            assert!(
                p.chars().count() <= 50,
                "part too long: {}",
                p.chars().count()
            );
        }
        // 拼回去（去掉被切掉的换行）内容一致
        let joined: String = parts.concat();
        let original: String = text.chars().filter(|c| *c != '\n').collect();
        assert_eq!(
            joined.chars().filter(|c| *c != '\n').collect::<String>(),
            original
        );
    }

    #[test]
    fn split_by_bytes_respects_byte_limit_and_boundaries() {
        // 每行 100 个中文字 = 300 字节 + \n；limit 1000 → 每段最多 3 行
        let text = (0..10)
            .map(|i| format!("第{i}行{}", "字".repeat(95)))
            .collect::<Vec<_>>()
            .join("\n");
        let parts = split_by_bytes(&text, 1000);
        assert!(parts.len() > 1);
        for p in &parts {
            assert!(p.len() <= 1000, "part bytes = {}", p.len());
        }
        // 每段都是合法 UTF-8（String 已保证）且内容拼起来等于原文（去掉了切点换行）
        let joined: String = parts.join("");
        assert_eq!(joined.replace('\n', ""), text.replace('\n', ""));
        // 短文本不切
        assert_eq!(split_by_bytes("hello", 100), vec!["hello"]);
        assert_eq!(split_by_bytes("", 100), vec![""]);
    }

    #[test]
    fn split_plain_text_hard_cuts_when_no_newline() {
        let text = "x".repeat(250);
        let parts = split_plain_text(&text, 100);
        assert_eq!(parts.len(), 3);
        assert_eq!(parts[0].len(), 100);
        assert_eq!(parts[2].len(), 50);
    }

    // ---- Telegram ----

    #[test]
    fn telegram_payload_truncates_and_parse_mode_optional() {
        let p = build_telegram_payload("123", "hello", Some("Markdown"));
        assert_eq!(p["chat_id"], "123");
        assert_eq!(p["text"], "hello");
        assert_eq!(p["parse_mode"], "Markdown");

        let plain = build_telegram_payload("123", "hello", None);
        assert!(plain.get("parse_mode").is_none());

        let long = "字".repeat(5000);
        let t = build_telegram_payload("1", &long, None);
        assert_eq!(
            t["text"].as_str().unwrap().chars().count(),
            TELEGRAM_TEXT_LIMIT
        );
    }

    #[test]
    fn telegram_caption_limit() {
        let long = "a".repeat(2000);
        assert_eq!(
            telegram_caption(&long).chars().count(),
            TELEGRAM_CAPTION_LIMIT
        );
        assert_eq!(telegram_caption("short"), "short");
    }

    #[test]
    fn telegram_parse_error_detection() {
        assert!(telegram_is_parse_error(&json!({
            "ok": false, "error_code": 400,
            "description": "Bad Request: can't parse entities: Character '*' is reserved and must be escaped"
        })));
        assert!(!telegram_is_parse_error(
            &json!({ "ok": false, "error_code": 400, "description": "Chat not found" })
        ));
        assert!(!telegram_is_parse_error(
            &json!({ "ok": false, "error_code": 401, "description": "Unauthorized" })
        ));
        assert!(!telegram_is_parse_error(&json!({ "ok": true })));
    }

    #[test]
    fn telegram_response_parsing() {
        let ok = parse_telegram_response(&json!({ "ok": true, "result": { "message_id": 42 } }));
        assert_eq!(ok, Ok(Some("42".to_string())));
        let bad = parse_telegram_response(&json!({ "ok": false, "description": "Chat not found" }));
        assert_eq!(bad, Err("Chat not found".to_string()));
    }

    // ---- Discord ----

    #[test]
    fn discord_payload_and_response() {
        let p = build_discord_payload("hi");
        assert_eq!(p["content"], "hi");
        assert_eq!(p.as_object().map(|o| o.len()), Some(1));

        let ok = parse_discord_response(&json!({ "id": "998877" }));
        assert_eq!(ok, Ok(Some("998877".to_string())));
        let bad = parse_discord_response(&json!({ "code": 50013, "message": "Missing Access" }));
        assert_eq!(bad, Err("Missing Access".to_string()));
    }

    #[test]
    fn discord_split_short_text_untouched() {
        assert_eq!(split_discord_content("hello", 2000), vec!["hello"]);
        let exactly = "a".repeat(2000);
        assert_eq!(split_discord_content(&exactly, 2000), vec![exactly]);
    }

    #[test]
    fn discord_split_prefers_newline_then_space() {
        // 3 行各 100 字符，limit 250 → 应切成 2 段，在换行处
        let line = "a".repeat(100);
        let text = format!("{line}\n{line}\n{line}");
        let parts = split_discord_content(&text, 250);
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[0], format!("{line}\n{line}"));
        assert_eq!(parts[1], line);
        for p in &parts {
            assert!(utf16_len(p) <= 250);
        }
    }

    #[test]
    fn discord_split_falls_back_to_space() {
        let text = format!("{} {}", "a".repeat(150), "b".repeat(150));
        let parts = split_discord_content(&text, 200);
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[0], "a".repeat(150));
        assert_eq!(parts[1], "b".repeat(150));
    }

    #[test]
    fn discord_split_carries_unclosed_code_fence() {
        let text = format!("```rust\n{}\n{}", "x".repeat(1500), "y".repeat(1500));
        let parts = split_discord_content(&text, 2000);
        assert!(parts.len() >= 2);
        // 第二段应以 ``` 开头把代码块重新打开
        assert!(
            parts[1].starts_with("```"),
            "second part: {:?}",
            &parts[1][..20]
        );
        // 第一段应以 ``` 结尾把代码块关掉
        assert!(
            parts[0].trim_end().ends_with("```"),
            "first part tail: {:?}",
            &parts[0][parts[0].len().saturating_sub(10)..]
        );
        // 每段不超限
        for p in &parts {
            assert!(utf16_len(p) <= 2000, "len={}", utf16_len(p));
        }
    }

    #[test]
    fn discord_split_counts_utf16_units() {
        // emoji 占 2 个 UTF-16 unit；2000 个 emoji = 4000 units → 必须切
        let text = "😀".repeat(2000);
        let parts = split_discord_content(&text, 2000);
        assert!(parts.len() >= 2);
        for p in &parts {
            assert!(utf16_len(p) <= 2000);
        }
        // 不应出现孤立的代理半截（切点不在代理对中间）
        let joined: String = parts.concat();
        assert_eq!(joined, text);
    }

    #[test]
    fn unclosed_fence_detection() {
        assert_eq!(unclosed_fence("plain"), None);
        assert_eq!(unclosed_fence("```rust\ncode\n```"), None);
        assert_eq!(unclosed_fence("```rust\ncode"), Some("```".to_string()));
        assert_eq!(unclosed_fence("~~~\ncode"), None, "only backticks count");
        assert_eq!(
            unclosed_fence("  ```js\nx\n  ```\n```py"),
            Some("```".to_string())
        );
    }

    // ---- 飞书 ----

    #[test]
    fn feishu_token_payload_and_response_with_expiry() {
        let tok = build_feishu_token_payload("cli_x", "sec");
        assert_eq!(tok["app_id"], "cli_x");
        assert_eq!(tok["app_secret"], "sec");

        let ok = parse_feishu_token_response(
            &json!({ "code": 0, "msg": "ok", "tenant_access_token": "t-1", "expire": 7200 }),
        );
        assert_eq!(ok, Ok(("t-1".to_string(), 7200)));

        let no_expire = parse_feishu_token_response(
            &json!({ "code": 0, "msg": "ok", "tenant_access_token": "t-2" }),
        );
        assert_eq!(no_expire, Ok(("t-2".to_string(), 7200)));

        let err =
            parse_feishu_token_response(&json!({ "code": 10014, "msg": "app secret invalid" }));
        assert!(err.unwrap_err().contains("10014"));
    }

    #[test]
    fn feishu_text_payload() {
        let msg = build_feishu_text_payload("oc_1", "你好");
        assert_eq!(msg["receive_id"], "oc_1");
        assert_eq!(msg["msg_type"], "text");
        let inner: Value = serde_json::from_str(msg["content"].as_str().unwrap()).unwrap();
        assert_eq!(inner["text"], "你好");
    }

    #[test]
    fn feishu_post_payload_wraps_markdown_and_converts_headings() {
        let body = build_feishu_post_payload("oc_1", "# Title\nbody **bold**").unwrap();
        assert_eq!(body["msg_type"], "post");
        assert_eq!(body["receive_id"], "oc_1");
        let inner: Value = serde_json::from_str(body["content"].as_str().unwrap()).unwrap();
        let text = inner["zh_cn"]["content"][0][0]["text"].as_str().unwrap();
        assert_eq!(text, "**Title**\nbody **bold**");
        assert_eq!(inner["zh_cn"]["content"][0][0]["tag"], "md");
    }

    #[test]
    fn feishu_post_payload_rejects_oversize() {
        let huge = "字".repeat(10_000); // 30KB
        assert!(build_feishu_post_payload("oc_1", &huge).is_none());
        let fits = "字".repeat(5000); // 15KB
        assert!(build_feishu_post_payload("oc_1", &fits).is_some());
    }

    #[test]
    fn feishu_retry_token_codes() {
        assert!(feishu_should_retry_token(&json!({ "code": 99991663 })));
        assert!(feishu_should_retry_token(&json!({ "code": 99991661 })));
        assert!(!feishu_should_retry_token(&json!({ "code": 230001 })));
        assert!(!feishu_should_retry_token(&json!({ "code": 0 })));
    }

    #[test]
    fn feishu_message_response() {
        let ok =
            parse_feishu_message_response(&json!({ "code": 0, "data": { "message_id": "om_9" } }));
        assert_eq!(ok, Ok(Some("om_9".to_string())));
        let bad =
            parse_feishu_message_response(&json!({ "code": 230001, "msg": "receive_id invalid" }));
        assert!(bad.unwrap_err().contains("230001"));
    }

    // ---- 企业微信 ----

    #[test]
    fn wecom_token_params_and_response_with_expiry() {
        let params = build_wecom_token_params("corp", "secret");
        assert_eq!(
            params,
            vec![
                ("corpid", "corp".to_string()),
                ("corpsecret", "secret".to_string())
            ]
        );
        assert_eq!(
            parse_wecom_token_response(
                &json!({ "errcode": 0, "access_token": "at", "expires_in": 7200 })
            ),
            Ok(("at".to_string(), 7200))
        );
        assert_eq!(
            parse_wecom_token_response(&json!({ "errcode": 0, "access_token": "at" })),
            Ok(("at".to_string(), 7200))
        );
        let err = parse_wecom_token_response(
            &json!({ "errcode": 40001, "errmsg": "invalid credential" }),
        );
        assert!(err.unwrap_err().contains("40001"));
    }

    #[test]
    fn wecom_text_payload_truncates_bytes() {
        let payload = build_wecom_message_payload("1000", "hello");
        assert_eq!(payload["touser"], "@all");
        assert_eq!(payload["msgtype"], "text");
        assert_eq!(payload["agentid"], 1000);
        assert_eq!(payload["text"]["content"], "hello");

        let long = "字".repeat(1000);
        let p = build_wecom_message_payload("1000", &long);
        let c = p["text"]["content"].as_str().unwrap();
        assert!(c.len() <= WECOM_TEXT_LIMIT_BYTES);
    }

    #[test]
    fn wecom_markdown_payload_truncates_bytes() {
        let payload = build_wecom_markdown_payload("1000", "# 标题\n**粗体**");
        assert_eq!(payload["msgtype"], "markdown");
        assert_eq!(payload["markdown"]["content"], "# 标题\n**粗体**");

        let long = "字".repeat(2000); // 6000 字节 > 4096
        let p = build_wecom_markdown_payload("1000", &long);
        let c = p["markdown"]["content"].as_str().unwrap();
        assert!(c.len() <= WECOM_MARKDOWN_LIMIT_BYTES);
    }

    #[test]
    fn wecom_retry_token_codes() {
        assert!(wecom_should_retry_token(40014));
        assert!(wecom_should_retry_token(42001));
        assert!(wecom_should_retry_token(41001));
        assert!(!wecom_should_retry_token(60020));
        assert!(!wecom_should_retry_token(0));
    }

    #[test]
    fn wecom_message_response() {
        assert_eq!(
            parse_wecom_message_response(&json!({ "errcode": 0, "errmsg": "ok" })),
            Ok(None)
        );
        assert_eq!(
            parse_wecom_message_response(
                &json!({ "errcode": 0, "errmsg": "ok", "response_code": "RC" })
            ),
            Ok(Some("RC".to_string()))
        );
        let bad = parse_wecom_message_response(&json!({ "errcode": 60020, "errmsg": "not allow" }));
        assert!(bad.unwrap_err().contains("60020"));
    }

    // ---- Token 缓存 ----

    #[test]
    fn token_cache_expiry_logic() {
        let t = CachedToken::new("tok", 7200, 1_000);
        assert_eq!(t.expires_at, 1_000 + 7200 - 300, "skew 300s for 2h tokens");
        assert!(t.is_fresh(1_000));
        assert!(t.is_fresh(1_000 + 7200 - 301));
        assert!(!t.is_fresh(1_000 + 7200 - 300));
        assert!(!t.is_fresh(99_999));
        // 短有效期：skew 不超过有效期 1/10
        let short = CachedToken::new("tok", 100, 0);
        assert_eq!(short.expires_at, 100 - 10);
        // 空 token 永远不 fresh
        let empty = CachedToken {
            token: String::new(),
            expires_at: i64::MAX,
        };
        assert!(!empty.is_fresh(0));
    }

    #[test]
    fn token_cache_get_put_invalidate() {
        let mut c = TokenCache::new();
        assert!(c.get("a", 0).is_none());
        assert!(c.is_empty());
        c.put("a", CachedToken::new("t1", 7200, 0));
        c.put("b", CachedToken::new("t2", 7200, 0));
        assert_eq!(c.len(), 2);
        assert_eq!(c.get("a", 100), Some("t1"));
        assert_eq!(c.get("b", 100), Some("t2"));
        assert_eq!(c.get("zzz", 100), None);
        // 过期后拿不到
        assert_eq!(c.get("a", 7200), None);
        c.invalidate("a");
        assert_eq!(c.get("a", 100), None);
        assert_eq!(c.len(), 1);
        assert_eq!(c.get("b", 100), Some("t2"));
    }

    // ---- SendOutcome ----

    #[test]
    fn send_outcome_shape() {
        let ok = serde_json::to_value(SendOutcome::ok("telegram", Some("1".into()))).unwrap();
        assert_eq!(ok["success"], true);
        assert_eq!(ok["platform"], "telegram");
        assert_eq!(ok["message_id"], "1");
        assert!(ok.get("error").is_none());

        let fail = serde_json::to_value(SendOutcome::fail("feishu", "boom")).unwrap();
        assert_eq!(fail["success"], false);
        assert_eq!(fail["error"], "boom");
        assert!(fail.get("message_id").is_none());
    }
}
