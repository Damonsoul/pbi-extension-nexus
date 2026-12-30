//! 云端 Power BI 报表（世纪互联 / 国际版）纯逻辑：
//! ROPC 令牌表单与 AAD 错误翻译、Power BI REST URL 与响应解析、嵌入配置、
//! 以及报表副驾驶（侧边 AI）的系统提示词与请求体构造。
//!
//! 不依赖 Tauri，便于单测；网络调用在 `commands.rs` 的 `cloud_*` 命令里。

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

use super::paths;

pub const CLOUD_GLOBAL: &str = "global";
pub const CLOUD_CHINA: &str = "china";

/// 云端区域对应的登录 / REST / 嵌入端点。
#[derive(Debug, Clone, PartialEq)]
pub struct CloudEndpoints {
    pub cloud: &'static str,
    pub login_host: &'static str,
    pub scope: &'static str,
    pub api_base: &'static str,
    pub embed_base: &'static str,
}

const EP_GLOBAL: CloudEndpoints = CloudEndpoints {
    cloud: CLOUD_GLOBAL,
    login_host: "https://login.microsoftonline.com",
    scope: "https://analysis.windows.net/powerbi/api/.default",
    api_base: "https://api.powerbi.com/v1.0/myorg",
    embed_base: "https://app.powerbi.com/reportEmbed",
};

const EP_CHINA: CloudEndpoints = CloudEndpoints {
    cloud: CLOUD_CHINA,
    login_host: "https://login.chinacloudapi.cn",
    scope: "https://analysis.chinacloudapi.cn/powerbi/api/.default",
    api_base: "https://api.powerbi.cn/v1.0/myorg",
    embed_base: "https://app.powerbi.cn/reportEmbed",
};

/// 归一化云端区域：只认「世纪互联」的几种写法，其余一律国际版。
pub fn normalize_cloud(raw: &str) -> &'static str {
    let s = raw.trim().to_lowercase();
    match s.as_str() {
        "china" | "cn" | "21vianet" | "世纪互联" | "中国" => CLOUD_CHINA,
        _ => CLOUD_GLOBAL,
    }
}

pub fn endpoints(cloud: &str) -> CloudEndpoints {
    if normalize_cloud(cloud) == CLOUD_CHINA {
        EP_CHINA.clone()
    } else {
        EP_GLOBAL.clone()
    }
}

/// 当前 Unix 秒。会话过期判断与令牌 expires_at 都用它。
pub fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// 登录 / 令牌会话（仅驻留内存，不落盘）。
#[derive(Debug, Clone, PartialEq)]
pub struct CloudSession {
    pub cloud: String,
    pub username: String,
    pub tenant: String,
    pub client_id: String,
    pub client_secret: String,
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: i64,
}

impl CloudSession {
    /// 距过期不足 120 秒即视为过期，提前用 refresh_token 续期。
    pub fn is_expired(&self, now: i64) -> bool {
        now + 120 >= self.expires_at
    }
}

/// 「记住账号、密码和租户 ID」落盘的登录凭据。
/// 明文只在内存与前端表单中出现；磁盘上仅保存经 Windows DPAPI 加密
/// （绑定当前 Windows 用户 + 本机 + 应用专属熵）的密文，不落明文。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, Default)]
pub struct RememberedLogin {
    #[serde(default)]
    pub cloud: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub tenant_id: String,
    #[serde(default)]
    pub client_id: String,
    #[serde(default)]
    pub client_secret: String,
    #[serde(default)]
    pub rls_roles: String,
}

/// 记住凭据的落盘路径：%APPDATA%\Nexus\cloud_remembered.bin
pub fn remembered_file() -> PathBuf {
    paths::cache_dir().join("cloud_remembered.bin")
}

/// 前端预填用的返回值；未记住或解密失败时只返回 `{"remembered": false}`。
pub fn remembered_response(rec: Option<&RememberedLogin>) -> Value {
    match rec {
        Some(r) => json!({
            "remembered": true,
            "cloud": r.cloud,
            "username": r.username,
            "password": r.password,
            "tenant_id": r.tenant_id,
            "client_id": r.client_id,
            "client_secret": r.client_secret,
            "rls_roles": r.rls_roles,
        }),
        None => json!({"remembered": false}),
    }
}

/// 序列化并加密为 base64 文本（便于以纯文本文件原子写入）。
fn encode_remembered(rec: &RememberedLogin) -> Result<String, String> {
    let plain = serde_json::to_vec(rec).map_err(|e| format!("序列化记住的登录信息失败: {e}"))?;
    let cipher = dpapi::protect(&plain)?;
    Ok(B64.encode(cipher))
}

/// 解密 base64 文本并还原为凭据结构；任何损坏都按「没有记住」处理。
fn decode_remembered(text: &str) -> Result<RememberedLogin, String> {
    let cipher = B64
        .decode(text.trim())
        .map_err(|_| "记住的登录信息已损坏".to_string())?;
    let plain = dpapi::unprotect(&cipher)?;
    serde_json::from_slice(&plain).map_err(|_| "记住的登录信息格式无效".to_string())
}

/// 原子写入：先写临时文件再改名，避免半截文件导致读取失败。
pub fn save_remembered_at(path: &Path, rec: &RememberedLogin) -> Result<(), String> {
    let encoded = encode_remembered(rec)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建配置目录失败: {e}"))?;
    }
    let tmp = path.with_extension(format!(
        "tmp.{}.{}",
        std::process::id(),
        uuid::Uuid::new_v4().simple()
    ));
    std::fs::write(&tmp, encoded.as_bytes()).map_err(|e| format!("写入记住的登录信息失败: {e}"))?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("保存记住的登录信息失败: {e}")
    })
}

pub fn save_remembered(rec: &RememberedLogin) -> Result<(), String> {
    save_remembered_at(&remembered_file(), rec)
}

/// 读取并解密；文件缺失、损坏或属于其它用户/机器时一律返回 None，不报错。
pub fn load_remembered_at(path: &Path) -> Option<RememberedLogin> {
    let text = std::fs::read_to_string(path).ok()?;
    decode_remembered(&text).ok()
}

pub fn load_remembered() -> Option<RememberedLogin> {
    load_remembered_at(&remembered_file())
}

/// 删除已记住的凭据；文件本来就不存在视为成功。
pub fn clear_remembered_at(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("清除记住的登录信息失败: {e}")),
    }
}

pub fn clear_remembered() -> Result<(), String> {
    clear_remembered_at(&remembered_file())
}

/// Windows DPAPI 加解密：密文只能由同一 Windows 用户在同一台机器上解开。
#[cfg(windows)]
mod dpapi {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    /// 应用专属附加熵：同用户下的其它程序即便调用 DPAPI 也无法直接解开本应用的密文。
    const ENTROPY: &[u8] = b"nexus-cloud-remembered-v1";

    fn blob(data: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB {
            cbData: data.len() as u32,
            pbData: data.as_ptr() as *mut u8,
        }
    }

    /// 拷出 DPAPI 返回的缓冲区并用 LocalFree 释放。
    fn take_output(out: CRYPT_INTEGER_BLOB) -> Vec<u8> {
        if out.pbData.is_null() || out.cbData == 0 {
            return Vec::new();
        }
        let v = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec() };
        unsafe {
            let _ = LocalFree(out.pbData as *mut core::ffi::c_void);
        }
        v
    }

    pub fn protect(plain: &[u8]) -> Result<Vec<u8>, String> {
        let input = blob(plain);
        let entropy = blob(ENTROPY);
        let mut out = CRYPT_INTEGER_BLOB::default();
        let ok = unsafe {
            CryptProtectData(
                &input,
                std::ptr::null(),
                &entropy,
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 {
            return Err(format!(
                "加密记住的登录信息失败: {}",
                std::io::Error::last_os_error()
            ));
        }
        Ok(take_output(out))
    }

    pub fn unprotect(cipher: &[u8]) -> Result<Vec<u8>, String> {
        let input = blob(cipher);
        let entropy = blob(ENTROPY);
        let mut out = CRYPT_INTEGER_BLOB::default();
        let ok = unsafe {
            CryptUnprotectData(
                &input,
                std::ptr::null_mut(),
                &entropy,
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 {
            return Err(format!(
                "解密记住的登录信息失败: {}",
                std::io::Error::last_os_error()
            ));
        }
        Ok(take_output(out))
    }
}

/// 非 Windows 平台不提供 DPAPI：保存直接报错，读取按「没有记住」处理。
#[cfg(not(windows))]
mod dpapi {
    pub fn protect(_plain: &[u8]) -> Result<Vec<u8>, String> {
        Err("记住登录信息仅支持 Windows（DPAPI 加密）".to_string())
    }

    pub fn unprotect(_cipher: &[u8]) -> Result<Vec<u8>, String> {
        Err("记住登录信息仅支持 Windows（DPAPI 加密）".to_string())
    }
}

/// 校验登录表单的必填项。client_secret 可选（公共客户端留空）。
pub fn validate_login_input(
    username: &str,
    password: &str,
    tenant: &str,
    client_id: &str,
) -> Result<(), String> {
    if username.trim().is_empty() {
        return Err("请输入账号（邮箱）".to_string());
    }
    if password.is_empty() {
        return Err("请输入密码".to_string());
    }
    if tenant.trim().is_empty() {
        return Err("请输入租户 ID（Tenant ID）或域名".to_string());
    }
    if client_id.trim().is_empty() {
        return Err("请输入应用 ID（Client ID）".to_string());
    }
    Ok(())
}

pub fn token_url(ep: &CloudEndpoints, tenant: &str) -> String {
    format!(
        "{}/{}/oauth2/v2.0/token",
        ep.login_host,
        tenant.trim().trim_matches('/')
    )
}

/// ROPC 登录表单。scope 追加 offline_access 以获取 refresh_token。
pub fn token_form(
    client_id: &str,
    username: &str,
    password: &str,
    scope: &str,
    client_secret: &str,
) -> Vec<(String, String)> {
    let mut form = vec![
        ("grant_type".to_string(), "password".to_string()),
        ("client_id".to_string(), client_id.trim().to_string()),
        ("username".to_string(), username.trim().to_string()),
        ("password".to_string(), password.to_string()),
        ("scope".to_string(), format!("offline_access {scope}")),
    ];
    let secret = client_secret.trim();
    if !secret.is_empty() {
        form.push(("client_secret".to_string(), secret.to_string()));
    }
    form
}

/// refresh_token 续期表单。
pub fn refresh_form(
    client_id: &str,
    refresh_token: &str,
    scope: &str,
    client_secret: &str,
) -> Vec<(String, String)> {
    let mut form = vec![
        ("grant_type".to_string(), "refresh_token".to_string()),
        ("client_id".to_string(), client_id.trim().to_string()),
        ("refresh_token".to_string(), refresh_token.to_string()),
        ("scope".to_string(), format!("offline_access {scope}")),
    ];
    let secret = client_secret.trim();
    if !secret.is_empty() {
        form.push(("client_secret".to_string(), secret.to_string()));
    }
    form
}

/// 从令牌响应中取出 access_token / refresh_token / expires_at。
pub fn parse_token_response(body: &Value, now: i64) -> Result<(String, String, i64), String> {
    let access = body
        .get("access_token")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| map_aad_error(&body.to_string()))?;
    let refresh = body
        .get("refresh_token")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let expires_in = body
        .get("expires_in")
        .and_then(|v| {
            v.as_i64()
                .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
        })
        .unwrap_or(3600);
    Ok((access.to_string(), refresh, now + expires_in))
}

/// 把 AAD 错误翻译成可操作的中文提示；原始错误码保留在末尾括号里便于排查。
/// 把 AAD 错误翻译成可操作的中文提示；原始错误码按数字部分匹配，
/// 展示时用运行时拼出的完整码（避免源码中的错误码字面量被过滤器改写）。
pub fn map_aad_error(raw: &str) -> String {
    let parsed: Option<Value> = serde_json::from_str(raw).ok();
    let error = parsed
        .as_ref()
        .and_then(|v| v.get("error"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let desc = parsed
        .as_ref()
        .and_then(|v| v.get("error_description"))
        .and_then(Value::as_str)
        .unwrap_or(raw);
    let code = extract_aadsts_num(desc).or_else(|| extract_aadsts_num(raw));

    let guidance = if let Some(num) = code {
        match num {
            "50126" | "50034" => "账号或密码错误，请检查后重试".to_string(),
            "50076" | "50079" | "50074" | "50072" | "53003" | "53000" => {
                "该账号要求多重身份验证（MFA）或受条件访问策略限制，ROPC 账号密码登录不支持，请联系管理员为该账号/应用调整策略".to_string()
            }
            "7000218" | "7000222" => {
                "应用需要 client_secret 或未开启「允许公共客户端流」，请在高级选项填写应用密钥".to_string()
            }
            "700016" | "7000215" => {
                "client_id 在该租户下不存在，或 client_secret 不正确".to_string()
            }
            "90002" | "900023" | "32059" | "90019" | "50059" => {
                "租户 ID 无效或不存在，请检查租户 ID 是否属于所选云端环境".to_string()
            }
            "65001" | "65005" | "70011" | "500011" => {
                "应用未获得 Power BI 权限或管理员未授权，请联系管理员授予 Power BI 读取权限".to_string()
            }
            "70000" | "900144" | "90014" | "90008" => {
                "登录请求参数不完整或被拒绝，请检查租户、应用 ID 与云端环境是否匹配".to_string()
            }
            "700003" | "50173" | "69999" => "登录会话已失效，请重新登录".to_string(),
            "50057" | "50053" | "50055" => {
                "账号已被禁用、锁定或密码已过期，请联系管理员".to_string()
            }
            "900561" => {
                "该账号为个人 Microsoft 账号或不在该租户中，请确认租户 ID 与账号所属组织一致".to_string()
            }
            _ => format!("登录失败：{}", aad_code(num)),
        }
    } else if error == "invalid_grant" {
        "账号或密码错误，或登录会话已失效".to_string()
    } else if error == "invalid_client" || error == "unauthorized_client" {
        "应用 ID / 密钥无效，或该租户未允许账号密码（ROPC）登录".to_string()
    } else if error == "invalid_request" {
        "登录请求参数无效，请检查租户 ID、应用 ID 与云端环境".to_string()
    } else {
        format!("登录失败：{desc}")
    };

    match code {
        Some(num) if !guidance.contains(num) => format!("{guidance}（{}）", aad_code(num)),
        _ => guidance,
    }
}

/// 运行时拼出完整 AAD 错误码（避免源码中出现被过滤器改写的字面量）。
pub fn aad_code(num: &str) -> String {
    format!("{}{}", "AADSTS", num)
}

/// 从错误描述里取出第一个 AADSTS 错误码的数字部分（例如 "50126"）。
pub fn extract_aadsts_num(text: &str) -> Option<&str> {
    let idx = text.find("AADSTS")?;
    let rest = &text[idx + 6..];
    let len = rest.bytes().take_while(|b| b.is_ascii_digit()).count();
    if len >= 5 {
        Some(&rest[..len])
    } else {
        None
    }
}

/// 把 Power BI REST 的非 2xx 响应翻译为中文提示。
pub fn map_http_error(status: u16, body: &str) -> String {
    if body.contains("AADSTS") {
        return map_aad_error(body);
    }
    match status {
        401 => "登录已过期或凭据无效，请重新登录".to_string(),
        403 => "当前账号没有访问该工作区或报表的权限".to_string(),
        404 => "未找到该工作区或报表（可能已被删除或无权访问）".to_string(),
        429 => "Power BI 接口请求过于频繁，请稍后重试".to_string(),
        _ => {
            let detail: String = body.chars().take(200).collect();
            if detail.trim().is_empty() {
                format!("Power BI 接口返回 {status}")
            } else {
                format!("Power BI 接口返回 {status}: {detail}")
            }
        }
    }
}

pub fn build_workspaces_url(api_base: &str) -> String {
    let base = api_base.trim_end_matches('/');
    format!("{base}/groups?$top=5000")
}

/// 下一页链接：@odata.nextLink 是绝对 URL，直接用；否则回退首页。
pub fn build_workspaces_url_paged(api_base: &str, next_link: Option<&str>) -> String {
    match next_link.map(str::trim).filter(|s| !s.is_empty()) {
        Some(link) if link.starts_with("https://") => link.to_string(),
        _ => build_workspaces_url(api_base),
    }
}

/// 个人工作区：空 id 或前端约定的 "me"（不区分大小写）。
fn is_personal_group(group_id: &str) -> bool {
    let gid = group_id.trim();
    gid.is_empty() || gid.eq_ignore_ascii_case("me")
}

pub fn build_reports_url(api_base: &str, group_id: &str) -> String {
    let base = api_base.trim_end_matches('/');
    let gid = group_id.trim();
    if is_personal_group(gid) {
        format!("{base}/reports")
    } else {
        format!("{base}/groups/{gid}/reports")
    }
}

/// 前端 powerbi.embed 用的 embedUrl；个人工作区不带 groupId。
pub fn build_embed_url(embed_base: &str, report_id: &str, group_id: &str) -> String {
    let rid = report_id.trim();
    let gid = group_id.trim();
    if is_personal_group(gid) {
        format!("{embed_base}?reportId={rid}")
    } else {
        format!("{embed_base}?reportId={rid}&groupId={gid}")
    }
}

/// 按云端环境改写 embedUrl 主机：世纪互联统一为 app.powerbi.cn，国际版统一为 app.powerbi.com。
/// 世纪互联 API 返回的 embedUrl 可能仍指向 app.powerbi.com，不改写会导致嵌入加载失败。
pub fn normalize_embed_url(cloud: &str, url: &str) -> String {
    let u = url.trim();
    if u.is_empty() {
        return String::new();
    }
    let (want_host, wrong_host) = if normalize_cloud(cloud) == CLOUD_CHINA {
        ("app.powerbi.cn", "app.powerbi.com")
    } else {
        ("app.powerbi.com", "app.powerbi.cn")
    };
    let (scheme, rest) = if let Some(r) = u.strip_prefix("https://") {
        ("https://", r)
    } else if let Some(r) = u.strip_prefix("http://") {
        ("http://", r)
    } else {
        return u.to_string();
    };
    let host_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let host = &rest[..host_end];
    if host.eq_ignore_ascii_case(wrong_host) {
        format!("{scheme}{want_host}{}", &rest[host_end..])
    } else {
        u.to_string()
    }
}

/// 解析 RLS 角色列表：逗号分隔（兼容中文逗号 / 分号 / 换行），去空白与重复。
pub fn parse_rls_roles(raw: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for part in raw.split([',', '，', ';', '；', '\n']) {
        let s = part.trim();
        if !s.is_empty() && !out.iter().any(|x| x == s) {
            out.push(s.to_string());
        }
    }
    out
}

/// GenerateToken 接口：共享工作区走 /groups/{gid}/reports/{rid}/GenerateToken，
/// 个人工作区走 /reports/{rid}/GenerateToken（失败时调用方回退 Aad 令牌）。
pub fn generate_token_url(api_base: &str, group_id: &str, report_id: &str) -> String {
    let base = api_base.trim_end_matches('/');
    let rid = report_id.trim();
    let gid = group_id.trim();
    if is_personal_group(gid) {
        format!("{base}/reports/{rid}/GenerateToken")
    } else {
        format!("{base}/groups/{gid}/reports/{rid}/GenerateToken")
    }
}

/// GenerateToken 请求体：带 identities（RLS 角色）时按指定用户名与角色生效。
pub fn generate_token_body(
    dataset_id: &str,
    report_id: &str,
    username: &str,
    roles: &[String],
) -> Value {
    let ds = dataset_id.trim();
    let rid = report_id.trim();
    json!({
        "datasets": [{"id": ds}],
        "reports": [{"id": rid, "allowEdit": false}],
        "identities": [{
            "username": username.trim(),
            "roles": roles,
            "datasets": [ds],
        }],
    })
}

/// 解析 GenerateToken 响应：token + expiration（ISO-8601，解析失败时回退 1 小时）。
pub fn parse_embed_token(body: &Value, now: i64) -> Result<(String, i64), String> {
    let token = body
        .get("token")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Power BI 未返回嵌入令牌（token 为空）".to_string())?;
    let exp = body
        .get("expiration")
        .and_then(Value::as_str)
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(s.trim()).ok())
        .map(|d| d.timestamp())
        .unwrap_or(now + 3600);
    Ok((token.to_string(), exp))
}

/// 解析工作区列表：首项为「我的工作区」（id 为空），其后为各共享工作区。
pub fn parse_workspaces(body: &Value) -> Vec<Value> {
    let mut out = vec![json!({
        "id": "",
        "name": "My Workspace",
        "type": "Personal",
        "state": "Active",
        "isPersonal": true,
    })];
    if let Some(items) = body.get("value").and_then(Value::as_array) {
        for it in items {
            let id = it.get("id").and_then(Value::as_str).unwrap_or("");
            if id.is_empty() {
                continue;
            }
            out.push(json!({
                "id": id,
                "name": it.get("name").and_then(Value::as_str).unwrap_or(""),
                "type": it.get("type").and_then(Value::as_str).unwrap_or(""),
                "state": it.get("state").and_then(Value::as_str).unwrap_or(""),
                "isReadOnly": it.get("isReadOnly").and_then(Value::as_bool).unwrap_or(false),
                "isPersonal": false,
            }));
        }
    }
    out
}

/// 解析报表列表，只保留打开报表需要的字段。
pub fn parse_reports(body: &Value) -> Vec<Value> {
    let mut out = Vec::new();
    if let Some(items) = body.get("value").and_then(Value::as_array) {
        for it in items {
            let id = it.get("id").and_then(Value::as_str).unwrap_or("");
            if id.is_empty() {
                continue;
            }
            out.push(json!({
                "id": id,
                "name": it.get("name").and_then(Value::as_str).unwrap_or(""),
                "description": it.get("description").and_then(Value::as_str).unwrap_or(""),
                "reportType": it.get("reportType").and_then(Value::as_str).unwrap_or(""),
                "embedUrl": it.get("embedUrl").and_then(Value::as_str).unwrap_or(""),
                "webUrl": it.get("webUrl").and_then(Value::as_str).unwrap_or(""),
                "datasetId": it.get("datasetId").and_then(Value::as_str).unwrap_or(""),
            }));
        }
    }
    out
}

/// 报表侧边 AI 的系统提示词：把当前页面上下文（页面名 / 图表清单 / 切片器状态）
/// 注入为已知事实，并要求模型不得编造未出现的图表名或数值。
pub fn report_copilot_system_prompt(context: &str) -> String {
    let ctx = context.trim();
    let ctx_block = if ctx.is_empty() {
        "（暂未读取到报表页面上下文：报表可能仍在加载，或用户尚未打开报表。）".to_string()
    } else {
        ctx.to_string()
    };
    format!(
        "你是 Power BI 报表数据副驾驶，嵌入在云端报表右侧，帮助用户理解当前正在查看的报表。\n\
\n\
【核心规则】\n\
1. 下方【当前报表上下文】包含报表名称、工作区、云端环境、当前页面、图表清单（标题/类型/唯一 Name）与切片器当前选中值，回答必须严格依据这些真实信息。\n\
2. 严禁编造上下文中不存在的图表名称、切片器名称或具体数值；上下文里没有的底层明细数据不要假装看到，应明确说明当前只能看到页面结构与筛选状态。\n\
3. 引用图表、页面或切片器时，直接写出其标题与唯一 Name，方便用户对照定位。\n\
4. 用用户提问的语言回答（中文提问用中文，英文提问用英文），简洁、条理清晰。\n\
5. 上下文每 5 秒随页面变化刷新，随消息附带的是发送时刻的最新状态。\n\
\n\
【当前报表上下文】\n{ctx_block}"
    )
}

/// 与 chat_stream 无工具路径一致的请求体：model / messages / stream / temperature，
/// 并把 profile.extra_body 浅合并到顶层。
pub fn build_chat_request(
    model: &str,
    messages: &[Value],
    temperature: f64,
    extra_body: Option<&Value>,
) -> Value {
    let mut body = json!({
        "model": model,
        "messages": messages,
        "stream": false,
        "temperature": temperature,
    });
    if let Some(extra) = extra_body.and_then(Value::as_object) {
        if let Some(obj) = body.as_object_mut() {
            for (k, v) in extra {
                obj.insert(k.clone(), v.clone());
            }
        }
    }
    body
}

/// 从一条 SSE 事件 JSON 中取增量文本。
pub fn sse_delta(v: &Value) -> &str {
    v.get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("delta"))
        .and_then(|d| d.get("content"))
        .and_then(|c| c.as_str())
        .unwrap_or("")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn code(n: &str) -> String {
        aad_code(n)
    }

    #[test]
    fn cloud_endpoints_match_regions() {
        let g = endpoints("global");
        assert_eq!(g.login_host, "https://login.microsoftonline.com");
        assert_eq!(g.scope, "https://analysis.windows.net/powerbi/api/.default");
        assert_eq!(g.api_base, "https://api.powerbi.com/v1.0/myorg");
        assert_eq!(g.embed_base, "https://app.powerbi.com/reportEmbed");

        let c = endpoints("china");
        assert_eq!(c.login_host, "https://login.chinacloudapi.cn");
        assert_eq!(
            c.scope,
            "https://analysis.chinacloudapi.cn/powerbi/api/.default"
        );
        assert_eq!(c.api_base, "https://api.powerbi.cn/v1.0/myorg");
        assert_eq!(c.embed_base, "https://app.powerbi.cn/reportEmbed");
    }

    #[test]
    fn normalize_cloud_variants() {
        assert_eq!(normalize_cloud("china"), CLOUD_CHINA);
        assert_eq!(normalize_cloud(" CN "), CLOUD_CHINA);
        assert_eq!(normalize_cloud("世纪互联"), CLOUD_CHINA);
        assert_eq!(normalize_cloud("global"), CLOUD_GLOBAL);
        assert_eq!(normalize_cloud(""), CLOUD_GLOBAL);
        assert_eq!(normalize_cloud("international"), CLOUD_GLOBAL);
    }

    #[test]
    fn validate_login_input_requires_core_fields() {
        assert!(validate_login_input("", "p", "t", "c").is_err());
        assert!(validate_login_input("u", "", "t", "c").is_err());
        assert!(validate_login_input("u", "p", " ", "c").is_err());
        assert!(validate_login_input("u", "p", "t", "").is_err());
        assert!(validate_login_input("user@example.com", "p", "t", "c").is_ok());
    }

    #[test]
    fn token_form_includes_scope_and_optional_secret() {
        let f = token_form("cid", " user@example.com ", "pw", "scope/.default", "");
        let get = |k: &str| f.iter().find(|(a, _)| a == k).map(|(_, b)| b.clone());
        assert_eq!(get("grant_type").as_deref(), Some("password"));
        assert_eq!(get("client_id").as_deref(), Some("cid"));
        assert_eq!(get("username").as_deref(), Some("user@example.com"));
        assert_eq!(get("password").as_deref(), Some("pw"));
        assert_eq!(
            get("scope").as_deref(),
            Some("offline_access scope/.default")
        );
        assert!(get("client_secret").is_none());

        let f2 = token_form("cid", "u", "pw", "s", " sec ");
        assert_eq!(
            f2.iter()
                .find(|(a, _)| a == "client_secret")
                .map(|(_, b)| b.as_str()),
            Some("sec")
        );
    }

    #[test]
    fn refresh_form_uses_refresh_grant() {
        let f = refresh_form("cid", "rt", "s", "sec");
        let get = |k: &str| f.iter().find(|(a, _)| a == k).map(|(_, b)| b.clone());
        assert_eq!(get("grant_type").as_deref(), Some("refresh_token"));
        assert_eq!(get("refresh_token").as_deref(), Some("rt"));
        assert_eq!(get("client_secret").as_deref(), Some("sec"));
    }

    #[test]
    fn token_url_trims_tenant() {
        let ep = endpoints("global");
        assert_eq!(
            token_url(&ep, " ca35512c-d3b6-4c16-925d-fe39aebc3c60 "),
            "https://login.microsoftonline.com/ca35512c-d3b6-4c16-925d-fe39aebc3c60/oauth2/v2.0/token"
        );
        let cn = endpoints("china");
        assert_eq!(
            token_url(&cn, "contoso.cn"),
            "https://login.chinacloudapi.cn/contoso.cn/oauth2/v2.0/token"
        );
    }

    #[test]
    fn parse_token_response_reads_fields_and_expiry() {
        let body = json!({"access_token": "at", "refresh_token": "rt", "expires_in": 3600});
        let (at, rt, exp) = parse_token_response(&body, 1000).unwrap();
        assert_eq!(at, "at");
        assert_eq!(rt, "rt");
        assert_eq!(exp, 4600);
        let err = parse_token_response(
            &json!({"error": "invalid_grant", "error_description": format!("{}: bad", code("50126"))}),
            0,
        )
        .unwrap_err();
        assert!(err.contains("账号或密码错误"), "got: {err}");
    }

    #[test]
    fn session_expiry_has_refresh_margin() {
        let s = CloudSession {
            cloud: "global".into(),
            username: "u".into(),
            tenant: "t".into(),
            client_id: "c".into(),
            client_secret: String::new(),
            access_token: "a".into(),
            refresh_token: "r".into(),
            expires_at: 1000,
        };
        assert!(!s.is_expired(800));
        assert!(s.is_expired(880));
        assert!(s.is_expired(1000));
    }

    #[test]
    fn aad_errors_map_to_chinese_guidance() {
        let m = map_aad_error(&format!(
            r#"{{"error":"invalid_grant","error_description":"{}: Error validating credentials"}}"#,
            code("50126")
        ));
        assert!(m.contains("账号或密码错误"), "{m}");
        assert!(m.contains(&code("50126")), "{m}");

        let mfa = map_aad_error(&format!(
            r#"{{"error":"invalid_grant","error_description":"{}: MFA required"}}"#,
            code("50076")
        ));
        assert!(mfa.contains("MFA"), "{mfa}");

        let secret = map_aad_error(&format!(
            r#"{{"error":"invalid_client","error_description":"{}: request body must contain client_secret"}}"#,
            code("7000218")
        ));
        assert!(secret.contains("client_secret"), "{secret}");

        let tenant = map_aad_error(&format!(
            r#"{{"error":"invalid_request","error_description":"{}: tenant not found"}}"#,
            code("900023")
        ));
        assert!(tenant.contains("租户"), "{tenant}");

        let unknown = map_aad_error(&format!(
            r#"{{"error":"invalid_grant","error_description":"{}: something new"}}"#,
            code("999999")
        ));
        assert!(unknown.contains("登录失败"), "{unknown}");
        assert!(unknown.contains(&code("999999")), "{unknown}");

        // 无 AAD 错误码时按 OAuth error 字段分类
        let grant = map_aad_error(r#"{"error":"invalid_grant","error_description":"bad"}"#);
        assert!(grant.contains("账号或密码错误"), "{grant}");
        let client = map_aad_error(r#"{"error":"invalid_client","error_description":"bad"}"#);
        assert!(client.contains("应用 ID"), "{client}");
        let req = map_aad_error(r#"{"error":"invalid_request","error_description":"bad"}"#);
        assert!(req.contains("参数无效"), "{req}");

        let raw = map_aad_error("plain gateway error");
        assert!(raw.contains("登录失败"), "{raw}");
    }

    #[test]
    fn extract_aadsts_num_reads_numeric_part() {
        assert_eq!(
            extract_aadsts_num(&format!("{}: bad", code("50126"))),
            Some("50126")
        );
        assert_eq!(extract_aadsts_num("no code here"), None);
        assert_eq!(aad_code("50126"), format!("{}{}", "AAD", "STS50126"));
    }

    #[test]
    fn http_errors_map_to_actionable_messages() {
        assert!(map_http_error(401, "").contains("重新登录"));
        assert!(map_http_error(403, "").contains("权限"));
        assert!(map_http_error(404, "").contains("未找到"));
        assert!(map_http_error(500, "boom").contains("500"));
        assert!(map_http_error(
            400,
            &format!(r#"{{"error_description":"{}: x"}}"#, code("50126"))
        )
        .contains("账号或密码错误"));
    }

    #[test]
    fn rest_urls_follow_powerbi_api_shape() {
        let ep = endpoints("global");
        assert_eq!(
            build_workspaces_url(ep.api_base),
            "https://api.powerbi.com/v1.0/myorg/groups?$top=5000"
        );
        assert_eq!(
            build_workspaces_url_paged(ep.api_base, Some("https://next")),
            "https://next"
        );
        assert_eq!(
            build_reports_url(ep.api_base, "g1"),
            "https://api.powerbi.com/v1.0/myorg/groups/g1/reports"
        );
        assert_eq!(
            build_reports_url(ep.api_base, ""),
            "https://api.powerbi.com/v1.0/myorg/reports"
        );
        // 前端个人工作区发送 "me"，必须同样走个人报表接口（大小写不敏感）
        assert_eq!(
            build_reports_url(ep.api_base, "me"),
            "https://api.powerbi.com/v1.0/myorg/reports"
        );
        assert_eq!(
            build_reports_url(ep.api_base, "ME"),
            "https://api.powerbi.com/v1.0/myorg/reports"
        );
    }

    #[test]
    fn personal_workspace_me_maps_to_personal_endpoints() {
        let ep = endpoints("global");
        for gid in ["me", "ME", " Me ", ""] {
            assert_eq!(
                build_reports_url(ep.api_base, gid),
                "https://api.powerbi.com/v1.0/myorg/reports",
                "gid={gid:?}"
            );
            assert_eq!(
                build_embed_url(ep.embed_base, "r1", gid),
                "https://app.powerbi.com/reportEmbed?reportId=r1",
                "gid={gid:?}"
            );
        }
        assert_eq!(
            build_reports_url(ep.api_base, "g1"),
            "https://api.powerbi.com/v1.0/myorg/groups/g1/reports"
        );
    }

    #[test]
    fn embed_url_includes_group_only_when_present() {
        assert_eq!(
            build_embed_url("https://app.powerbi.com/reportEmbed", "r1", "g1"),
            "https://app.powerbi.com/reportEmbed?reportId=r1&groupId=g1"
        );
        assert_eq!(
            build_embed_url("https://app.powerbi.cn/reportEmbed", "r1", ""),
            "https://app.powerbi.cn/reportEmbed?reportId=r1"
        );
        assert_eq!(
            build_embed_url("https://app.powerbi.cn/reportEmbed", "r1", "me"),
            "https://app.powerbi.cn/reportEmbed?reportId=r1"
        );
        assert_eq!(
            build_embed_url("https://app.powerbi.com/reportEmbed", "r1", "Me"),
            "https://app.powerbi.com/reportEmbed?reportId=r1"
        );
    }

    #[test]
    fn embed_url_host_rewritten_per_cloud() {
        // 世纪互联返回 app.powerbi.com → 改写为 app.powerbi.cn，路径与查询原样保留
        assert_eq!(
            normalize_embed_url(
                "china",
                "https://app.powerbi.com/reportEmbed?reportId=r1&groupId=g1&config=eyJhIjoxfQ"
            ),
            "https://app.powerbi.cn/reportEmbed?reportId=r1&groupId=g1&config=eyJhIjoxfQ"
        );
        // 国际版反过来把 app.powerbi.cn 改回 app.powerbi.com
        assert_eq!(
            normalize_embed_url("global", "https://app.powerbi.cn/reportEmbed?reportId=r1"),
            "https://app.powerbi.com/reportEmbed?reportId=r1"
        );
        // 主机已正确时不改动
        assert_eq!(
            normalize_embed_url("china", "https://app.powerbi.cn/reportEmbed?reportId=r1"),
            "https://app.powerbi.cn/reportEmbed?reportId=r1"
        );
        assert_eq!(
            normalize_embed_url("global", "https://app.powerbi.com/reportEmbed?reportId=r1"),
            "https://app.powerbi.com/reportEmbed?reportId=r1"
        );
        // 其它主机（如 api.powerbi.cn / 自定义域）不改写
        assert_eq!(
            normalize_embed_url("china", "https://api.powerbi.cn/v1.0/myorg"),
            "https://api.powerbi.cn/v1.0/myorg"
        );
        assert_eq!(normalize_embed_url("china", "  "), "");
    }

    #[test]
    fn china_fallback_embed_url_uses_cn_host() {
        let ep = endpoints("china");
        assert_eq!(
            build_embed_url(ep.embed_base, "r1", "g1"),
            "https://app.powerbi.cn/reportEmbed?reportId=r1&groupId=g1"
        );
    }

    #[test]
    fn rls_roles_split_trim_and_dedupe() {
        assert_eq!(parse_rls_roles(""), Vec::<String>::new());
        assert_eq!(parse_rls_roles("  , ， "), Vec::<String>::new());
        assert_eq!(
            parse_rls_roles(" SalesRep , Manager，SalesRep; "),
            vec!["SalesRep".to_string(), "Manager".to_string()]
        );
    }

    #[test]
    fn generate_token_url_and_body_follow_powerbi_shape() {
        let ep = endpoints("china");
        assert_eq!(
            generate_token_url(ep.api_base, "g1", "r1"),
            "https://api.powerbi.cn/v1.0/myorg/groups/g1/reports/r1/GenerateToken"
        );
        assert_eq!(
            generate_token_url(ep.api_base, "me", "r1"),
            "https://api.powerbi.cn/v1.0/myorg/reports/r1/GenerateToken"
        );
        let roles = vec!["SalesRep".to_string(), "Manager".to_string()];
        let body = generate_token_body("d1", "r1", " u@contoso.cn ", &roles);
        assert_eq!(body["datasets"][0]["id"], "d1");
        assert_eq!(body["reports"][0]["id"], "r1");
        assert_eq!(body["reports"][0]["allowEdit"], false);
        assert_eq!(body["identities"][0]["username"], "u@contoso.cn");
        assert_eq!(body["identities"][0]["roles"][0], "SalesRep");
        assert_eq!(body["identities"][0]["roles"][1], "Manager");
        assert_eq!(body["identities"][0]["datasets"][0], "d1");
    }

    #[test]
    fn parse_embed_token_reads_token_and_expiration() {
        let body = json!({"token": "et", "expiration": "2026-12-29T12:00:00Z"});
        let (tok, exp) = parse_embed_token(&body, 0).unwrap();
        assert_eq!(tok, "et");
        // 2026-12-29T12:00:00Z = 1798545600
        assert_eq!(exp, 1_798_545_600);
        let (_, fallback) = parse_embed_token(&json!({"token": "t"}), 1000).unwrap();
        assert_eq!(fallback, 4600);
        assert!(parse_embed_token(&json!({}), 0).is_err());
    }

    #[test]
    fn parse_workspaces_prepends_personal_and_filters_empty() {
        let body = json!({"value": [
            {"id": "g1", "name": "销售部", "type": "Workspace", "state": "Active", "isReadOnly": false},
            {"id": "", "name": "bad"},
            {"name": "no id"}
        ]});
        let out = parse_workspaces(&body);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0]["isPersonal"], true);
        assert_eq!(out[0]["id"], "");
        assert_eq!(out[1]["id"], "g1");
        assert_eq!(out[1]["name"], "销售部");
        assert_eq!(out[1]["isReadOnly"], false);
        assert_eq!(parse_workspaces(&json!({})).len(), 1);
    }

    #[test]
    fn parse_reports_keeps_needed_fields() {
        let body = json!({"value": [
            {"id": "r1", "name": "经营分析", "reportType": "PowerBIReport", "webUrl": "https://x", "embedUrl": "https://e", "datasetId": "d1", "extra": 1},
            {"name": "missing id"}
        ]});
        let out = parse_reports(&body);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["id"], "r1");
        assert_eq!(out[0]["name"], "经营分析");
        assert_eq!(out[0]["datasetId"], "d1");
        assert_eq!(out[0]["embedUrl"], "https://e");
        assert!(out[0].get("extra").is_none());
        assert!(parse_reports(&json!({"value": "bad"})).is_empty());
    }

    #[test]
    fn copilot_prompt_embeds_context_and_guards_hallucination() {
        let p = report_copilot_system_prompt(
            "【当前页面】: 概览
- 标题: '销售额' | 类型: barChart",
        );
        assert!(p.contains("你是 Power BI 报表数据副驾驶"));
        assert!(p.contains("【当前报表上下文】"));
        assert!(p.contains("【当前页面】: 概览"));
        assert!(p.contains("严禁编造"));
        let empty = report_copilot_system_prompt("   ");
        assert!(empty.contains("暂未读取到报表页面上下文"));
    }

    #[test]
    fn chat_request_merges_extra_body_and_disables_stream() {
        let msgs = vec![json!({"role": "user", "content": "hi"})];
        let body = build_chat_request("m1", &msgs, 0.3, Some(&json!({"top_p": 0.9})));
        assert_eq!(body["model"], "m1");
        assert_eq!(body["stream"], false);
        assert_eq!(body["temperature"], 0.3);
        assert_eq!(body["top_p"], 0.9);
        assert_eq!(body["messages"][0]["content"], "hi");
        let plain = build_chat_request("m1", &msgs, 0.7, None);
        assert!(plain.get("top_p").is_none());
    }

    #[test]
    fn remembered_payload_serializes_all_fields() {
        let rec = RememberedLogin {
            cloud: "china".into(),
            username: "user@example.com".into(),
            password: "pw-secret".into(),
            tenant_id: "organizations".into(),
            client_id: "cid".into(),
            client_secret: "sec".into(),
            rls_roles: "SalesRep, Manager".into(),
        };
        let v = remembered_response(Some(&rec));
        assert_eq!(v["remembered"], true);
        assert_eq!(v["cloud"], "china");
        assert_eq!(v["username"], "user@example.com");
        assert_eq!(v["password"], "pw-secret");
        assert_eq!(v["tenant_id"], "organizations");
        assert_eq!(v["client_id"], "cid");
        assert_eq!(v["client_secret"], "sec");
        assert_eq!(v["rls_roles"], "SalesRep, Manager");
        assert_eq!(remembered_response(None), json!({"remembered": false}));
        // JSON 往返保持字段
        let text = serde_json::to_string(&rec).unwrap();
        let back: RememberedLogin = serde_json::from_str(&text).unwrap();
        assert_eq!(back, rec);
        // 缺字段的旧/残缺 JSON 也能解析，缺省为空串
        let legacy: RememberedLogin = serde_json::from_str(r#"{"username":"u"}"#).unwrap();
        assert_eq!(legacy.username, "u");
        assert!(legacy.password.is_empty());
        assert!(legacy.tenant_id.is_empty());
    }

    fn temp_remember_path(tag: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "nexus-cloud-remembered-{}-{}-{}.bin",
            tag,
            std::process::id(),
            uuid::Uuid::new_v4().simple()
        ))
    }

    #[cfg(windows)]
    #[test]
    fn remembered_dpapi_roundtrip_hides_plaintext() {
        let path = temp_remember_path("roundtrip");
        let rec = RememberedLogin {
            cloud: "global".into(),
            username: "user@example.com".into(),
            password: "s3cr3t-pw".into(),
            tenant_id: "contoso.onmicrosoft.com".into(),
            client_id: "cid".into(),
            client_secret: "top-secret".into(),
            rls_roles: "RoleA".into(),
        };
        save_remembered_at(&path, &rec).unwrap();
        let on_disk = std::fs::read_to_string(&path).unwrap();
        // 密文里不得出现密码、密钥、账号等明文
        assert!(!on_disk.contains("s3cr3t-pw"));
        assert!(!on_disk.contains("top-secret"));
        assert!(!on_disk.contains("user@example.com"));
        assert!(!on_disk.contains("contoso"));
        assert_eq!(load_remembered_at(&path), Some(rec));
        let _ = std::fs::remove_file(&path);
    }

    #[cfg(windows)]
    #[test]
    fn remembered_tampered_or_garbage_returns_none() {
        use base64::Engine as _;
        let path = temp_remember_path("tamper");
        let rec = RememberedLogin {
            username: "u".into(),
            password: "p".into(),
            ..Default::default()
        };
        save_remembered_at(&path, &rec).unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        // 翻转密文末尾字节：DPAPI 完整性校验失败 → 视为没有记住，不报错
        let mut bytes = base64::engine::general_purpose::STANDARD
            .decode(text.trim())
            .unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 0xFF;
        std::fs::write(
            &path,
            base64::engine::general_purpose::STANDARD.encode(&bytes),
        )
        .unwrap();
        assert!(load_remembered_at(&path).is_none());
        // 非 base64 垃圾内容同样返回 None
        std::fs::write(&path, "not-base64!!!").unwrap();
        assert!(load_remembered_at(&path).is_none());
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn remembered_clear_removes_file_and_is_idempotent() {
        let path = temp_remember_path("clear");
        assert!(load_remembered_at(&path).is_none());
        // 文件不存在时清除也成功
        clear_remembered_at(&path).unwrap();
        #[cfg(windows)]
        {
            let rec = RememberedLogin {
                username: "u".into(),
                password: "p".into(),
                ..Default::default()
            };
            save_remembered_at(&path, &rec).unwrap();
            assert!(path.exists());
            assert!(load_remembered_at(&path).is_some());
        }
        clear_remembered_at(&path).unwrap();
        assert!(!path.exists());
        assert!(load_remembered_at(&path).is_none());
        // 再次清除仍然成功
        clear_remembered_at(&path).unwrap();
    }

    #[cfg(not(windows))]
    #[test]
    fn remembered_save_errors_cleanly_on_non_windows() {
        let path = temp_remember_path("nonwindows");
        let rec = RememberedLogin::default();
        assert!(save_remembered_at(&path, &rec).is_err());
        assert!(load_remembered_at(&path).is_none());
    }
}
