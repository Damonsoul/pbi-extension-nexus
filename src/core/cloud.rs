//! 云端 Power BI 报表（世纪互联 / 国际版）纯逻辑：
//! ROPC 令牌表单与 AAD 错误翻译、Power BI REST URL 与响应解析、嵌入配置、
//! 以及报表副驾驶（侧边 AI）的系统提示词与请求体构造。
//!
//! 不依赖 Tauri，便于单测；网络调用在 `commands.rs` 的 `cloud_*` 命令里。

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

use super::i18n_err::{nx_err, nx_errp};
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

/// 「记住账号、密码和租户 ID」落盘的登录凭据（多账号，同一加密文件内存为数组）。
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
    /// 最近一次保存/登录使用的时间戳（Unix 秒），用于按最近使用排序与超限淘汰。
    #[serde(default)]
    pub last_used: i64,
}

/// 最多保存的账号条数；超出时淘汰最久未使用的账号。
pub const MAX_REMEMBERED_ACCOUNTS: usize = 20;

/// 当前 Unix 时间戳（秒）。
pub fn now_unix() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// 账号去重键：cloud + 小写 username。
fn remembered_key(cloud: &str, username: &str) -> (String, String) {
    (cloud.trim().to_lowercase(), username.trim().to_lowercase())
}

fn same_account(a: &RememberedLogin, cloud: &str, username: &str) -> bool {
    remembered_key(&a.cloud, &a.username) == remembered_key(cloud, username)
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
            "last_used": r.last_used,
        }),
        None => json!({"remembered": false}),
    }
}

/// 列表元数据（绝不包含密码 / client_secret）。
pub fn remembered_meta(r: &RememberedLogin) -> Value {
    json!({
        "cloud": r.cloud,
        "username": r.username,
        "tenant_id": r.tenant_id,
        "client_id": r.client_id,
        "has_password": !r.password.trim().is_empty(),
        "last_used": r.last_used,
    })
}

/// 按最近使用时间降序输出元数据列表。
pub fn remembered_meta_list(list: &[RememberedLogin]) -> Vec<Value> {
    let mut sorted: Vec<&RememberedLogin> = list.iter().collect();
    sorted.sort_by(|a, b| b.last_used.cmp(&a.last_used));
    sorted.into_iter().map(remembered_meta).collect()
}

/// 列表接口返回值：只返回元数据，不回传密码。
pub fn remembered_list_response(list: &[RememberedLogin]) -> Value {
    json!({"accounts": remembered_meta_list(list)})
}

/// 序列化并加密为 base64 文本（便于以纯文本文件原子写入）。
fn encode_remembered(list: &[RememberedLogin]) -> Result<String, String> {
    let plain = serde_json::to_vec(list).map_err(|e| {
        nx_errp(
            "CLOUD_REMEMBER_SERIALIZE_FAILED",
            &[("e", e.to_string())],
            format!("序列化记住的登录信息失败: {e}"),
        )
    })?;
    let cipher = dpapi::protect(&plain)?;
    Ok(B64.encode(cipher))
}

/// 解密 base64 文本并还原为凭据数组；兼容旧版单对象格式（转为单元素数组）。
/// 任何损坏都按「没有记住」处理。
fn decode_remembered(text: &str) -> Result<Vec<RememberedLogin>, String> {
    let cipher = B64
        .decode(text.trim())
        .map_err(|_| nx_err("CLOUD_REMEMBER_CORRUPT", "记住的登录信息已损坏"))?;
    let plain = dpapi::unprotect(&cipher)?;
    let v: Value = serde_json::from_slice(&plain)
        .map_err(|_| nx_err("CLOUD_REMEMBER_INVALID", "记住的登录信息格式无效"))?;
    if v.is_array() {
        serde_json::from_value::<Vec<RememberedLogin>>(v)
            .map_err(|_| nx_err("CLOUD_REMEMBER_INVALID", "记住的登录信息格式无效"))
    } else {
        let one: RememberedLogin = serde_json::from_value(v)
            .map_err(|_| nx_err("CLOUD_REMEMBER_INVALID", "记住的登录信息格式无效"))?;
        Ok(vec![one])
    }
}

/// 原子写入：先写临时文件再改名，避免半截文件导致读取失败。
fn write_remembered_at(path: &Path, list: &[RememberedLogin]) -> Result<(), String> {
    let encoded = encode_remembered(list)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| {
            nx_errp(
                "CLOUD_CONFIG_DIR_FAILED",
                &[("e", e.to_string())],
                format!("创建配置目录失败: {e}"),
            )
        })?;
    }
    let tmp = path.with_extension(format!(
        "tmp.{}.{}",
        std::process::id(),
        uuid::Uuid::new_v4().simple()
    ));
    std::fs::write(&tmp, encoded.as_bytes()).map_err(|e| {
        nx_errp(
            "CLOUD_REMEMBER_WRITE_FAILED",
            &[("e", e.to_string())],
            format!("写入记住的登录信息失败: {e}"),
        )
    })?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        nx_errp(
            "CLOUD_REMEMBER_SAVE_FAILED",
            &[("e", e.to_string())],
            format!("保存记住的登录信息失败: {e}"),
        )
    })
}

/// 读取并解密全部账号；文件缺失、损坏或属于其它用户/机器时一律返回空列表，不报错。
pub fn load_remembered_list_at(path: &Path) -> Vec<RememberedLogin> {
    let text = match std::fs::read_to_string(path) {
        Ok(t) => t,
        Err(_) => return Vec::new(),
    };
    decode_remembered(&text).unwrap_or_default()
}

pub fn load_remembered_list() -> Vec<RememberedLogin> {
    load_remembered_list_at(&remembered_file())
}

/// 新增或更新账号：按 cloud + 小写 username 去重；已有条目更新字段并刷新 last_used，
/// 新增后超过上限时淘汰最久未使用的账号。返回按最近使用降序的完整列表。
pub fn upsert_remembered_at(
    path: &Path,
    rec: &RememberedLogin,
    now: i64,
) -> Result<Vec<RememberedLogin>, String> {
    let mut list = load_remembered_list_at(path);
    let mut entry = rec.clone();
    entry.last_used = now;
    if let Some(pos) = list
        .iter()
        .position(|a| same_account(a, &entry.cloud, &entry.username))
    {
        list[pos] = entry;
    } else {
        list.push(entry);
    }
    list.sort_by(|a, b| b.last_used.cmp(&a.last_used));
    list.truncate(MAX_REMEMBERED_ACCOUNTS);
    write_remembered_at(path, &list)?;
    Ok(list)
}

pub fn upsert_remembered(rec: &RememberedLogin) -> Result<Vec<RememberedLogin>, String> {
    upsert_remembered_at(&remembered_file(), rec, rec.last_used)
}

/// 删除单个账号；返回删除后的列表（按最近使用降序）。
pub fn delete_remembered_at(
    path: &Path,
    cloud: &str,
    username: &str,
) -> Result<Vec<RememberedLogin>, String> {
    let mut list = load_remembered_list_at(path);
    let before = list.len();
    list.retain(|a| !same_account(a, cloud, username));
    if list.len() == before {
        return Ok(list);
    }
    if list.is_empty() {
        clear_remembered_at(path)?;
    } else {
        list.sort_by(|a, b| b.last_used.cmp(&a.last_used));
        write_remembered_at(path, &list)?;
    }
    Ok(list)
}

pub fn delete_remembered(cloud: &str, username: &str) -> Result<Vec<RememberedLogin>, String> {
    delete_remembered_at(&remembered_file(), cloud, username)
}

/// 读取指定账号的完整凭据（用户名大小写不敏感）。
pub fn find_remembered_at(path: &Path, cloud: &str, username: &str) -> Option<RememberedLogin> {
    load_remembered_list_at(path)
        .into_iter()
        .find(|a| same_account(a, cloud, username))
}

pub fn find_remembered(cloud: &str, username: &str) -> Option<RememberedLogin> {
    find_remembered_at(&remembered_file(), cloud, username)
}

/// 最近使用的账号（last_used 最大者）。
pub fn most_recent_remembered_at(path: &Path) -> Option<RememberedLogin> {
    load_remembered_list_at(path)
        .into_iter()
        .max_by_key(|a| a.last_used)
}

pub fn most_recent_remembered() -> Option<RememberedLogin> {
    most_recent_remembered_at(&remembered_file())
}

/// 删除已记住的全部凭据；文件本来就不存在视为成功。
pub fn clear_remembered_at(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(nx_errp(
            "CLOUD_REMEMBER_CLEAR_FAILED",
            &[("e", e.to_string())],
            format!("清除记住的登录信息失败: {e}"),
        )),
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
            let detail = std::io::Error::last_os_error().to_string();
            return Err(crate::core::i18n_err::nx_errp(
                "CLOUD_REMEMBER_ENCRYPT_FAILED",
                &[("e", detail.clone())],
                format!("加密记住的登录信息失败: {detail}"),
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
            let detail = std::io::Error::last_os_error().to_string();
            return Err(crate::core::i18n_err::nx_errp(
                "CLOUD_REMEMBER_DECRYPT_FAILED",
                &[("e", detail.clone())],
                format!("解密记住的登录信息失败: {detail}"),
            ));
        }
        Ok(take_output(out))
    }
}

/// 非 Windows 平台不提供 DPAPI：保存直接报错，读取按「没有记住」处理。
#[cfg(not(windows))]
mod dpapi {
    pub fn protect(_plain: &[u8]) -> Result<Vec<u8>, String> {
        Err(crate::core::i18n_err::nx_err(
            "CLOUD_REMEMBER_WINDOWS_ONLY",
            "记住登录信息仅支持 Windows（DPAPI 加密）",
        ))
    }

    pub fn unprotect(_cipher: &[u8]) -> Result<Vec<u8>, String> {
        Err(crate::core::i18n_err::nx_err(
            "CLOUD_REMEMBER_WINDOWS_ONLY",
            "记住登录信息仅支持 Windows（DPAPI 加密）",
        ))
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
        return Err(nx_err(
            "CLOUD_LOGIN_USERNAME_REQUIRED",
            "请输入账号（邮箱）",
        ));
    }
    if password.is_empty() {
        return Err(nx_err("CLOUD_LOGIN_PASSWORD_REQUIRED", "请输入密码"));
    }
    if tenant.trim().is_empty() {
        return Err(nx_err(
            "CLOUD_LOGIN_TENANT_REQUIRED",
            "请输入租户 ID（Tenant ID）或域名",
        ));
    }
    if client_id.trim().is_empty() {
        return Err(nx_err(
            "CLOUD_LOGIN_CLIENT_ID_REQUIRED",
            "请输入应用 ID（Client ID）",
        ));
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

    let (err_code, guidance) = if let Some(num) = code {
        match num {
            "50126" | "50034" => (
                "CLOUD_AAD_BAD_CREDENTIALS",
                "账号或密码错误，请检查后重试".to_string(),
            ),
            "50076" | "50079" | "50074" | "50072" | "53003" | "53000" => (
                "CLOUD_AAD_MFA_REQUIRED",
                "该账号要求多重身份验证（MFA）或受条件访问策略限制，ROPC 账号密码登录不支持，请联系管理员为该账号/应用调整策略".to_string(),
            ),
            "7000218" | "7000222" => (
                "CLOUD_AAD_CLIENT_SECRET_REQUIRED",
                "应用需要 client_secret 或未开启「允许公共客户端流」，请在高级选项填写应用密钥".to_string(),
            ),
            "700016" | "7000215" => (
                "CLOUD_AAD_INVALID_CLIENT",
                "client_id 在该租户下不存在，或 client_secret 不正确".to_string(),
            ),
            "90002" | "900023" | "32059" | "90019" | "50059" => (
                "CLOUD_AAD_INVALID_TENANT",
                "租户 ID 无效或不存在，请检查租户 ID 是否属于所选云端环境".to_string(),
            ),
            "65001" | "65005" | "70011" | "500011" => (
                "CLOUD_AAD_NO_POWERBI_PERMISSION",
                "应用未获得 Power BI 权限或管理员未授权，请联系管理员授予 Power BI 读取权限".to_string(),
            ),
            "70000" | "900144" | "90014" | "90008" => (
                "CLOUD_AAD_BAD_REQUEST",
                "登录请求参数不完整或被拒绝，请检查租户、应用 ID 与云端环境是否匹配".to_string(),
            ),
            "700003" | "50173" | "69999" => (
                "CLOUD_AAD_SESSION_EXPIRED",
                "登录会话已失效，请重新登录".to_string(),
            ),
            "50057" | "50053" | "50055" => (
                "CLOUD_AAD_ACCOUNT_LOCKED",
                "账号已被禁用、锁定或密码已过期，请联系管理员".to_string(),
            ),
            "900561" => (
                "CLOUD_AAD_WRONG_TENANT_ACCOUNT",
                "该账号为个人 Microsoft 账号或不在该租户中，请确认租户 ID 与账号所属组织一致".to_string(),
            ),
            _ => ("CLOUD_AAD_FAILED", format!("登录失败：{}", aad_code(num))),
        }
    } else if error == "invalid_grant" {
        (
            "CLOUD_AAD_INVALID_GRANT",
            "账号或密码错误，或登录会话已失效".to_string(),
        )
    } else if error == "invalid_client" || error == "unauthorized_client" {
        (
            "CLOUD_AAD_INVALID_CLIENT_APP",
            "应用 ID / 密钥无效，或该租户未允许账号密码（ROPC）登录".to_string(),
        )
    } else if error == "invalid_request" {
        (
            "CLOUD_AAD_INVALID_REQUEST",
            "登录请求参数无效，请检查租户 ID、应用 ID 与云端环境".to_string(),
        )
    } else {
        ("CLOUD_AAD_FAILED_DESC", format!("登录失败：{desc}"))
    };

    match code {
        Some(num) if !guidance.contains(num) => nx_errp(
            err_code,
            &[("code", aad_code(num))],
            format!("{guidance}（{}）", aad_code(num)),
        ),
        Some(num) => nx_errp(err_code, &[("code", aad_code(num))], guidance),
        None => nx_err(err_code, guidance),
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
        401 => nx_err("CLOUD_HTTP_401", "登录已过期或凭据无效，请重新登录"),
        403 => nx_err("CLOUD_HTTP_403", "当前账号没有访问该工作区或报表的权限"),
        404 => nx_err(
            "CLOUD_HTTP_404",
            "未找到该工作区或报表（可能已被删除或无权访问）",
        ),
        429 => nx_err("CLOUD_HTTP_429", "Power BI 接口请求过于频繁，请稍后重试"),
        _ => {
            let detail: String = body.chars().take(200).collect();
            if detail.trim().is_empty() {
                nx_errp(
                    "CLOUD_HTTP_STATUS",
                    &[("status", status.to_string())],
                    format!("Power BI 接口返回 {status}"),
                )
            } else {
                nx_errp(
                    "CLOUD_HTTP_STATUS_DETAIL",
                    &[("status", status.to_string()), ("detail", detail.clone())],
                    format!("Power BI 接口返回 {status}: {detail}"),
                )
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
        .ok_or_else(|| {
            nx_err(
                "CLOUD_NO_EMBED_TOKEN",
                "Power BI 未返回嵌入令牌（token 为空）",
            )
        })?;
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

// ---------------------------------------------------------------------------
// Power BI REST executeQueries（灵枢第二条取数通道：直接查询语义模型）
// ---------------------------------------------------------------------------

/// executeQueries 单次返回给模型的最大行数（超出截断并标注 rowCount / truncated）。
pub const DAX_MAX_ROWS: usize = 200;
/// executeQueries 响应文本上限（字节）：防止超大结果占满内存。
pub const DAX_MAX_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
/// 读取模型结构时每个 INFO 查询最多保留的行数。
pub const MODEL_SCHEMA_MAX_ROWS: usize = 5000;
/// 模型结构紧凑文本的最大字符数。
pub const MODEL_SCHEMA_MAX_CHARS: usize = 12000;

/// executeQueries 接口 URL：共享工作区走 /groups/{gid}/datasets/{ds}/executeQueries，
/// 个人工作区（空 id 或 "me"）走 /datasets/{ds}/executeQueries。
pub fn build_execute_queries_url(api_base: &str, group_id: &str, dataset_id: &str) -> String {
    let base = api_base.trim_end_matches('/');
    let ds = dataset_id.trim();
    let gid = group_id.trim();
    if is_personal_group(gid) {
        format!("{base}/datasets/{ds}/executeQueries")
    } else {
        format!("{base}/groups/{gid}/datasets/{ds}/executeQueries")
    }
}

/// executeQueries 请求体：单条 DAX 查询；includeNulls=true 让空值也出现在行里。
pub fn build_execute_queries_body(dax: &str) -> Value {
    json!({
        "queries": [{ "query": dax.trim() }],
        "serializerSettings": { "includeNulls": true },
    })
}

/// 把 executeQueries 响应归一化为前端好用的结构：
/// `{ columns: [列名...], rows: [[值...], ...], rowCount: 总行数, truncated: 是否截断 }`。
/// 行数超过 max_rows 时只保留前 max_rows 行；`results[0].error` 视为查询失败。
pub fn parse_execute_queries_response(body: &Value, max_rows: usize) -> Result<Value, String> {
    if let Some(err) = body.get("error").filter(|v| !v.is_null()) {
        let detail = pbi_error_message_from_value(err);
        return Err(nx_errp(
            "CMD_CLOUD_DAX_QUERY_FAILED",
            &[("detail", detail.clone())],
            format!("DAX 查询失败：{detail}"),
        ));
    }
    let first = body
        .get("results")
        .and_then(Value::as_array)
        .and_then(|a| a.first());
    if let Some(first) = first {
        if let Some(err) = first.get("error").filter(|v| !v.is_null()) {
            let detail = pbi_error_message_from_value(err);
            return Err(nx_errp(
                "CMD_CLOUD_DAX_QUERY_FAILED",
                &[("detail", detail.clone())],
                format!("DAX 查询失败：{detail}"),
            ));
        }
    }
    let table = first
        .and_then(|r| r.get("tables"))
        .and_then(Value::as_array)
        .and_then(|t| t.first());
    let Some(table) = table else {
        return Ok(json!({"columns": [], "rows": [], "rowCount": 0, "truncated": false}));
    };
    let columns: Vec<String> = table
        .get("columns")
        .and_then(Value::as_array)
        .map(|cols| {
            cols.iter()
                .map(|c| {
                    c.get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string()
                })
                .collect()
        })
        .unwrap_or_default();
    let all_rows = table
        .get("rows")
        .and_then(Value::as_array)
        .map(|v| v.as_slice())
        .unwrap_or(&[]);
    let total = all_rows.len();
    let keep = total.min(max_rows);
    let rows: Vec<Value> = all_rows[..keep].to_vec();
    Ok(json!({
        "columns": columns,
        "rows": rows,
        "rowCount": total,
        "truncated": total > keep,
    }))
}

/// 收集 Power BI 错误对象里的可读消息（外层 message + pbi:error / innerError / details[]），去重。
fn collect_error_messages(v: &Value, out: &mut Vec<String>) {
    match v {
        Value::Object(map) => {
            if let Some(m) = map.get("message").and_then(Value::as_str) {
                let m = m.trim();
                if !m.is_empty() && !out.iter().any(|x| x == m) {
                    out.push(m.to_string());
                }
            }
            for key in ["pbi:error", "pbiError", "innerError", "details"] {
                if let Some(inner) = map.get(key) {
                    collect_error_messages(inner, out);
                }
            }
        }
        Value::Array(items) => {
            for it in items {
                collect_error_messages(it, out);
            }
        }
        _ => {}
    }
}

/// 从错误对象提取消息并拼成一行（最长 400 字符）。
fn pbi_error_message_from_value(err: &Value) -> String {
    let mut parts: Vec<String> = Vec::new();
    collect_error_messages(err, &mut parts);
    let joined = parts.join("；");
    let joined = joined.trim();
    if joined.is_empty() {
        return String::new();
    }
    truncate_chars(joined, 400)
}

/// 从 executeQueries 的错误响应文本里提取可读消息。
pub fn extract_pbi_error_message(body: &str) -> String {
    match serde_json::from_str::<Value>(body) {
        Ok(v) => {
            let err = v.get("error").unwrap_or(&v);
            pbi_error_message_from_value(err)
        }
        Err(_) => truncate_chars(body.trim(), 300),
    }
}

/// 把 executeQueries 的非 2xx 响应翻译为中文提示（文案简短、便于后续映射错误码）。
/// 400 透出 Power BI 返回的 DAX 错误信息；401/403/404 给明确的数据集查询文案。
pub fn map_execute_queries_error(status: u16, body: &str) -> String {
    let msg = extract_pbi_error_message(body);
    match status {
        400 => {
            if msg.is_empty() {
                nx_err(
                    "CMD_CLOUD_DAX_INVALID",
                    "DAX 查询无效，请检查语法与表名列名",
                )
            } else {
                nx_errp(
                    "CMD_CLOUD_DAX_INVALID_DETAIL",
                    &[("detail", msg.clone())],
                    format!("DAX 查询无效：{msg}"),
                )
            }
        }
        401 => nx_err("CLOUD_HTTP_401", "登录已过期或凭据无效，请重新登录"),
        403 => nx_err(
            "CLOUD_DATASET_QUERY_FORBIDDEN",
            "当前账号没有查询该数据集的权限（需数据集生成权限，且租户已允许执行查询 REST API）",
        ),
        404 => nx_err(
            "CLOUD_DATASET_NOT_FOUND",
            "未找到该数据集（可能已被删除或无权访问）",
        ),
        429 => nx_err("CLOUD_HTTP_429", "Power BI 接口请求过于频繁，请稍后重试"),
        _ => map_http_error(status, body),
    }
}

/// 按字符数截断文本，超出时追加省略号。
pub fn truncate_chars(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        let mut t: String = s.chars().take(max).collect();
        t.push('…');
        t
    }
}

// ---- 模型结构（INFO.VIEW.* / INFO.*）解析与紧凑文本 ----

#[derive(Debug, Clone, PartialEq)]
pub struct ModelTable {
    pub id: String,
    pub name: String,
    pub hidden: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ModelColumn {
    pub table: String,
    pub name: String,
    pub data_type: String,
    pub hidden: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ModelMeasure {
    pub table: String,
    pub name: String,
    pub data_type: String,
    pub hidden: bool,
    pub description: String,
}

/// 模型结构紧凑文本、统计与人读结构化数据。
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct ModelSchemaOutput {
    /// 回传模型的紧凑文本（口径不变，上限 max_chars）。
    pub text: String,
    pub tables: usize,
    pub columns: usize,
    pub measures: usize,
    pub truncated: bool,
    /// 前端卡片渲染用的结构化数据；截断策略与 text 一致。
    pub human: ModelSchemaHuman,
}

/// 人读侧的模型结构：只含语言无关的标识与类型，界面文案由前端字典负责。
#[derive(Debug, Clone, PartialEq, Default, serde::Serialize)]
pub struct ModelSchemaHuman {
    pub tables: Vec<HumanTable>,
    pub columns: usize,
    pub measures: usize,
    pub truncated: bool,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct HumanTable {
    pub name: String,
    pub hidden: bool,
    pub columns: Vec<HumanColumn>,
    pub measures: Vec<HumanMeasure>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct HumanColumn {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dtype: Option<String>,
    pub hidden: bool,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct HumanMeasure {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dtype: Option<String>,
    pub hidden: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

fn resp_columns(resp: &Value) -> Vec<String> {
    resp.get("columns")
        .and_then(Value::as_array)
        .map(|cols| {
            cols.iter()
                .map(|c| c.as_str().unwrap_or("").to_string())
                .collect()
        })
        .unwrap_or_default()
}

fn resp_rows(resp: &Value) -> &[Value] {
    resp.get("rows")
        .and_then(Value::as_array)
        .map(|v| v.as_slice())
        .unwrap_or(&[])
}

/// 按列名（大小写不敏感，多个候选名按顺序取第一个存在的）找列下标。
fn find_col(columns: &[String], names: &[&str]) -> Option<usize> {
    names
        .iter()
        .find_map(|n| columns.iter().position(|c| c.eq_ignore_ascii_case(n)))
}

fn cell<'a>(row: &'a Value, idx: Option<usize>) -> Option<&'a Value> {
    idx.and_then(|i| row.get(i))
}

fn row_str(row: &Value, idx: Option<usize>) -> String {
    match cell(row, idx) {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Null) | None => String::new(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(other) => other.to_string(),
    }
}

fn row_bool(row: &Value, idx: Option<usize>) -> bool {
    match cell(row, idx) {
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => s.trim().eq_ignore_ascii_case("true"),
        Some(Value::Number(n)) => n.as_i64().map(|x| x != 0).unwrap_or(false),
        _ => false,
    }
}

fn id_key(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Bool(b)) => b.to_string(),
        _ => String::new(),
    }
}

/// 解析 INFO.VIEW.TABLES() / INFO.TABLES() 响应（两者都有 ID / Name / IsHidden）。
pub fn parse_model_tables(resp: &Value) -> Vec<ModelTable> {
    let cols = resp_columns(resp);
    let i_id = find_col(&cols, &["ID"]);
    let i_name = find_col(&cols, &["Name"]);
    let i_hidden = find_col(&cols, &["IsHidden"]);
    let mut out = Vec::new();
    for row in resp_rows(resp) {
        let name = row_str(row, i_name);
        if name.is_empty() {
            continue;
        }
        out.push(ModelTable {
            id: id_key(cell(row, i_id)),
            name,
            hidden: row_bool(row, i_hidden),
        });
    }
    out
}

/// 解析 INFO.VIEW.COLUMNS()（带 Table 列名）或 INFO.COLUMNS()（用 TableID 关联表名）。
pub fn parse_model_columns(resp: &Value, tables: &[ModelTable]) -> Vec<ModelColumn> {
    let cols = resp_columns(resp);
    let i_table = find_col(&cols, &["Table"]);
    let i_table_id = find_col(&cols, &["TableID"]);
    let i_name = find_col(&cols, &["Name", "ExplicitName", "InferredName"]);
    let i_type = find_col(&cols, &["DataType", "ExplicitDataType"]);
    let i_type_alt = find_col(&cols, &["InferredDataType"]);
    let i_hidden = find_col(&cols, &["IsHidden"]);
    let mut out = Vec::new();
    for row in resp_rows(resp) {
        let name = row_str(row, i_name);
        if name.is_empty() {
            continue;
        }
        let table = if i_table.is_some() {
            row_str(row, i_table)
        } else {
            let key = id_key(cell(row, i_table_id));
            tables
                .iter()
                .find(|t| t.id == key)
                .map(|t| t.name.clone())
                .unwrap_or_default()
        };
        let mut data_type = row_str(row, i_type);
        if data_type.is_empty() {
            data_type = row_str(row, i_type_alt);
        }
        out.push(ModelColumn {
            table,
            name,
            data_type,
            hidden: row_bool(row, i_hidden),
        });
    }
    out
}

/// 解析 INFO.VIEW.MEASURES()（带 Table 列名）或 INFO.MEASURES()（用 TableID 关联表名）。
pub fn parse_model_measures(resp: &Value, tables: &[ModelTable]) -> Vec<ModelMeasure> {
    let cols = resp_columns(resp);
    let i_table = find_col(&cols, &["Table"]);
    let i_table_id = find_col(&cols, &["TableID"]);
    let i_name = find_col(&cols, &["Name"]);
    let i_type = find_col(&cols, &["DataType"]);
    let i_hidden = find_col(&cols, &["IsHidden"]);
    let i_desc = find_col(&cols, &["Description"]);
    let mut out = Vec::new();
    for row in resp_rows(resp) {
        let name = row_str(row, i_name);
        if name.is_empty() {
            continue;
        }
        let table = if i_table.is_some() {
            row_str(row, i_table)
        } else {
            let key = id_key(cell(row, i_table_id));
            tables
                .iter()
                .find(|t| t.id == key)
                .map(|t| t.name.clone())
                .unwrap_or_default()
        };
        out.push(ModelMeasure {
            table,
            name,
            data_type: row_str(row, i_type),
            hidden: row_bool(row, i_hidden),
            description: row_str(row, i_desc),
        });
    }
    out
}

/// 把表 / 列 / 度量值裁剪成紧凑文本（可按表过滤），超出 max_chars 按行截断并标注。
/// `lang` 为 `en` 时输出纯英文骨架标签，中文（默认）保持原有中文骨架。
/// 表 / 列 / 度量值名称与描述是模型数据，按原样输出，不翻译。
// i18n-exempt-begin: 模型结构工具输出（面向 LLM 的结构化文本，界面按数据原样展示，不属于界面文案）
pub fn format_model_schema(
    tables: &[ModelTable],
    columns: &[ModelColumn],
    measures: &[ModelMeasure],
    table_filter: &str,
    max_chars: usize,
    lang: &str,
) -> ModelSchemaOutput {
    let en = lang.eq_ignore_ascii_case("en");
    let (label_hidden, label_unknown, notice) = if en {
        (
            "[hidden]",
            "unknown type",
            "... (truncated: the model schema is long; use the table argument to view one table)",
        )
    } else {
        (
            "[隐藏]",
            "未知类型",
            "…（已截断：模型结构较长，可用 table 参数按表查看）",
        )
    };
    let want = table_filter.trim().to_lowercase();
    let keep_table = |name: &str| want.is_empty() || name.trim().to_lowercase() == want;
    let sel_tables: Vec<&ModelTable> = tables.iter().filter(|t| keep_table(&t.name)).collect();
    let sel_cols: Vec<&ModelColumn> = columns.iter().filter(|c| keep_table(&c.table)).collect();
    let sel_measures: Vec<&ModelMeasure> =
        measures.iter().filter(|m| keep_table(&m.table)).collect();

    let mut lines: Vec<String> = Vec::new();
    let table_names: Vec<String> = sel_tables
        .iter()
        .map(|t| {
            if t.hidden {
                format!("{} {}", t.name, label_hidden)
            } else {
                t.name.clone()
            }
        })
        .collect();
    lines.push(format!(
        "{} ({}): {}",
        if en { "Tables" } else { "表" },
        table_names.len(),
        table_names.join(if en { ", " } else { "、" })
    ));
    lines.push(format!(
        "{} ({}):",
        if en { "Columns" } else { "列" },
        sel_cols.len()
    ));
    for c in &sel_cols {
        let mut meta: Vec<String> = vec![if c.data_type.is_empty() {
            label_unknown.to_owned()
        } else {
            c.data_type.clone()
        }];
        if c.hidden {
            meta.push(if en { "hidden" } else { "隐藏" }.to_owned());
        }
        lines.push(format!("- {}[{}] ({})", c.table, c.name, meta.join(", ")));
    }
    lines.push(format!(
        "{} ({}):",
        if en { "Measures" } else { "度量值" },
        sel_measures.len()
    ));
    for m in &sel_measures {
        let mut meta: Vec<String> = vec![if m.data_type.is_empty() {
            label_unknown.to_owned()
        } else {
            m.data_type.clone()
        }];
        if m.hidden {
            meta.push(if en { "hidden" } else { "隐藏" }.to_owned());
        }
        let mut line = format!("- {}[{}] ({})", m.table, m.name, meta.join(", "));
        let desc = m.description.trim();
        if !desc.is_empty() {
            line.push_str(" — ");
            line.push_str(&truncate_chars(desc, 80));
        }
        lines.push(line);
    }

    let total_chars: usize = lines.iter().map(|l| l.chars().count() + 1).sum();
    let (text, truncated) = if total_chars <= max_chars {
        (lines.join("\n"), false)
    } else {
        let budget = max_chars.saturating_sub(notice.chars().count() + 1);
        let mut out = String::new();
        let mut used = 0usize;
        for l in &lines {
            let n = l.chars().count() + 1;
            if used + n > budget {
                break;
            }
            if !out.is_empty() {
                out.push('\n');
            }
            out.push_str(l);
            used += n;
        }
        if !out.is_empty() {
            out.push('\n');
        }
        out.push_str(notice);
        (out, true)
    };
    // 人读结构化数据：与 text 共用同一份按行预算的截断结果，保持条目与文本逐行对应。
    // 预算按「每表 1 行 + 每列 1 行 + 每度量值 1 行」估算，超限时按表顺序裁掉末尾并标记 truncated。
    let human =
        build_model_schema_human(&sel_tables, &sel_cols, &sel_measures, truncated, max_chars);
    ModelSchemaOutput {
        text,
        tables: sel_tables.len(),
        columns: sel_cols.len(),
        measures: sel_measures.len(),
        truncated,
        human,
    }
}

/// 由同一批筛选后的表 / 列 / 度量值构造人读结构；条目数与 text 的按行预算保持一致。
fn build_model_schema_human(
    sel_tables: &[&ModelTable],
    sel_cols: &[&ModelColumn],
    sel_measures: &[&ModelMeasure],
    text_truncated: bool,
    max_chars: usize,
) -> ModelSchemaHuman {
    // 每行大致占用 24 个字符（含类型/隐藏标记），按 text 的预算等比例限制条目总量。
    let line_budget = (max_chars / 24).max(1);
    let mut used = 0usize; // 表头 1 行 + 列头 1 行 + 度量值头 1 行
    let mut tables = Vec::new();
    let mut truncated = text_truncated;

    for t in sel_tables {
        if used + 1 > line_budget {
            truncated = true;
            break;
        }
        used += 1;
        let mut t_cols = Vec::new();
        for c in sel_cols.iter().filter(|c| c.table == t.name) {
            if used + 1 > line_budget {
                truncated = true;
                break;
            }
            used += 1;
            t_cols.push(HumanColumn {
                name: c.name.clone(),
                dtype: non_empty_opt(&c.data_type),
                hidden: c.hidden,
            });
        }
        let mut t_measures = Vec::new();
        for m in sel_measures.iter().filter(|m| m.table == t.name) {
            if used + 1 > line_budget {
                truncated = true;
                break;
            }
            used += 1;
            t_measures.push(HumanMeasure {
                name: m.name.clone(),
                dtype: non_empty_opt(&m.data_type),
                hidden: m.hidden,
                description: non_empty_opt(m.description.trim()),
            });
        }
        tables.push(HumanTable {
            name: t.name.clone(),
            hidden: t.hidden,
            columns: t_cols,
            measures: t_measures,
        });
        if truncated {
            break;
        }
    }
    ModelSchemaHuman {
        tables,
        columns: sel_cols.len(),
        measures: sel_measures.len(),
        truncated,
    }
}

fn non_empty_opt(s: &str) -> Option<String> {
    if s.is_empty() {
        None
    } else {
        Some(s.to_owned())
    }
}
// i18n-exempt-end

/// 把已配置的消息平台列表格式化为系统提示词片段。
/// 只暴露「名称 / 平台类型 / id / 是否可用」，绝不包含 bot_token、secret 等密钥字段。
/// 空列表时明确要求模型不要调用 send_message。
pub fn msg_platforms_prompt_block(platforms: &[crate::core::messaging::MsgPlatform]) -> String {
    if platforms.is_empty() {
        return "【消息平台】用户未配置任何消息平台，不要调用 send_message；如果用户要求发送消息，请提示其先到「设置 → 集成 → Message Platforms」添加并启用平台。".to_string();
    }
    let lines: Vec<String> = platforms
        .iter()
        .map(|p| {
            let name = if p.name.trim().is_empty() {
                p.id.as_str()
            } else {
                p.name.trim()
            };
            let status = if p.enabled {
                "可用"
            } else {
                "已停用（不要发送）"
            };
            format!(
                "- 名称: '{}' | 平台类型: {} ({}) | id: {} | {}",
                name,
                crate::core::messaging::platform_label(&p.platform),
                p.platform,
                p.id,
                status
            )
        })
        .collect();
    format!(
        "【消息平台】用户已配置以下消息平台。调用 send_message(platform, content) 发送时，platform 可传名称、平台类型或 id：\n{}",
        lines.join("\n")
    )
}

/// 报表侧边 AI 的系统提示词：把当前页面上下文（页面名 / 图表清单 / 切片器状态）
/// 注入为已知事实，说明可调用的前端工具，并要求模型不得编造未出现的图表名或数值。
/// 未传入消息平台列表时按「用户未配置任何消息平台」处理。
pub fn report_copilot_system_prompt(context: &str) -> String {
    report_copilot_system_prompt_with_platforms(context, &[])
}

/// 带消息平台列表的系统提示词：额外注入已配置平台（名称/类型/id）并说明 send_message 用法。
// i18n-exempt-begin: 灵枢系统提示词（面向 LLM 的提示文本，不属于界面文案）
pub fn report_copilot_system_prompt_with_platforms(
    context: &str,
    platforms: &[crate::core::messaging::MsgPlatform],
) -> String {
    let ctx = context.trim();
    let ctx_block = if ctx.is_empty() {
        "（暂未读取到报表页面上下文：报表可能仍在加载，或用户尚未打开报表。）".to_string()
    } else {
        ctx.to_string()
    };
    let platforms_block = msg_platforms_prompt_block(platforms);
    format!(
        "你是「灵枢」（Nexus Insight），嵌入在云端报表右侧的 Power BI 报表数据助手，帮助用户理解并操控当前正在查看的报表。\n\
\n\
【核心规则】\n\
1. 下方【当前报表上下文】包含报表名称、工作区、云端环境、当前页面、图表清单（标题/类型/唯一 Name）与切片器当前选中值，回答必须严格依据这些真实信息。\n\
2. 严禁编造上下文中不存在的图表名称、切片器名称或具体数值；严禁凭空编造任何数据、趋势或结论。\n\
3. 需要真实数据或筛选状态时，必须调用工具获取：看用户眼前视图里的数用嵌入报表工具（取图表数据用 get_visuals_data，取筛选/切片器状态用 get_filter_state）；要模型里的任意聚合、跨图汇总或全量明细用 query_model_dax（写 DAX 前先用 get_model_schema 看表名列名）；工具返回之前不得给出具体数字。\n\
4. 引用图表、页面或切片器时，直接写出其标题与唯一 Name，方便用户对照定位。\n\
5. 用用户提问的语言回答（中文提问用中文，英文提问用英文），简洁、条理清晰。\n\
6. 上下文每 5 秒随页面变化刷新，随消息附带的是发送时刻的最新状态。\n\
\n\
【可用工具】（由前端在当前嵌入式报表上执行，返回真实结果）\n\
- get_current_pbi_context(): 重新读取当前报表上下文（页面、当前页、图表清单、切片器状态、报表/页面筛选器）。\n\
- get_report_pages(): 列出全部页面（name / displayName / isActive）。\n\
- navigate_to_page(page_name): 跳转到指定页面（匹配 name 或 displayName）。\n\
- get_visuals_data(visual_names?): 读取指定图表（按 name 或标题）或当前页全部图表的汇总数据（列与行，最多 200 行）。\n\
- get_filter_state(scope?, visual_name?): 读取 report / page / visual 级筛选器；visual 级同时返回切片器状态。\n\
- set_pbi_filter(scope, filter, visual_name?): 在 report / page / visual 级设置筛选器（filter 为筛选器对象或数组）。\n\
- set_pbi_slicer(visual_name, values): 设置切片器选中值（空数组表示清空）。\n\
- get_bookmarks(): 列出报表书签（name / displayName / state）。\n\
- apply_bookmark(bookmark_name): 应用指定书签（书签 name）。\n\
- sort_visual(visual_name, sort_by, direction, table?): 按字段对图表排序（direction: asc / desc）；sort_by 推荐写成「表名.字段名」或「表名[字段名]」，或单独写字段名并传 table。\n\
- send_message(platform, content, image?): 把内容发送到用户配置的消息平台。仅在用户明确要求发送/推送/转发时调用；platform 用下方【消息平台】里的名称、平台类型或 id；content 用 Markdown 组织（标题、要点、表格），并带上当前报表名、当前页面与筛选器/切片器状态，让接收方无需打开报表也能看懂；image 仅在用户给出本地图片绝对路径时填写，否则省略。发送前如需数字，先调用 get_visuals_data 取真实数据。\n\
- get_model_schema(table?): 读取当前报表语义模型的紧凑结构（表名、各表的列与数据类型、度量值，可选按表过滤）。写 DAX 前先用它确认表名、列名与度量值名。\n\
- query_model_dax(dax, description?): 对当前报表的语义模型执行只读 DAX 查询（Power BI REST executeQueries），返回列名与行（最多 200 行，超出截断并标注 rowCount / truncated）。dax 必须是完整可执行的 DAX 查询（以 EVALUATE 开头）。\n\
\n\
【两条取数通道】\n\
- 嵌入报表工具（get_current_pbi_context / get_visuals_data / get_filter_state 等）：拿「用户眼前看到的数」——受当前页面筛选器、切片器与视觉对象聚合影响，单个图表最多 200 行；回答“当前页面/这个图表显示什么”时用它。\n\
- query_model_dax：拿「模型里的数」——直接对语义模型执行只读 DAX，不受报表页面筛选影响，可跨图聚合、取全量明细（最多返回 200 行，超出截断）。需要筛选上下文时在 DAX 里自己写 FILTER / CALCULATETABLE，不要假设报表里的切片器会生效。\n\
- 约定：先用 get_model_schema 看表名列名与度量值，再写 DAX；DAX 查询只读，不能修改模型；优先引用模型里已有的度量值（如 表[度量值]），不要用 SUM / COUNT 重算已有口径；结果被截断（truncated=true）时用 TOPN 或聚合收窄范围后重查。\n\
- 若当前报表未关联数据集，query_model_dax / get_model_schema 会报错，此时只用嵌入报表工具。\n\
调用工具前先用上下文里的唯一 Name 或标题定位对象；工具报错时如实告知用户，不要猜测结果。\n\
\n\
{platforms_block}\n\
\n\
【当前报表上下文】\n{ctx_block}"
    )
}
// i18n-exempt-end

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

/// 报表副驾驶可调用的前端工具（OpenAI function calling 格式）。
/// 工具在嵌入的 Power BI 报表上由前端 cloud.js 执行，后端只负责透传工具定义与结果。
// i18n-exempt-begin: 灵枢工具定义（面向 LLM 的 function calling 描述，不属于界面文案）
pub fn cloud_copilot_tools() -> Value {
    json!([
        {
            "type": "function",
            "function": {
                "name": "get_current_pbi_context",
                "description": "重新读取当前嵌入报表的实时上下文：全部页面、当前页、当前页图表（name/title/type）、切片器选中值、报表与页面级筛选器。",
                "parameters": { "type": "object", "properties": {}, "required": [] }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "get_report_pages",
                "description": "列出报表的全部页面（name、displayName、isActive）。",
                "parameters": { "type": "object", "properties": {}, "required": [] }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "navigate_to_page",
                "description": "跳转到指定报表页面，page_name 可传页面 name 或 displayName。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "page_name": { "type": "string", "description": "目标页面的 name 或 displayName" }
                    },
                    "required": ["page_name"]
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "get_visuals_data",
                "description": "读取图表数据（列与行，每个图表最多 200 行）。visual_names 省略时读取当前页全部图表。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "visual_names": {
                            "type": "array",
                            "items": { "type": "string" },
                            "description": "图表唯一 Name 或标题列表；省略则读取当前页全部图表"
                        }
                    },
                    "required": []
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "get_filter_state",
                "description": "读取筛选器状态：scope=report 读报表级，page 读当前页，visual 读指定图表（同时返回切片器状态与选中值）。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "scope": { "type": "string", "enum": ["report", "page", "visual"], "description": "筛选器作用域，默认 report" },
                        "visual_name": { "type": "string", "description": "scope 为 visual 时的图表 Name 或标题" }
                    },
                    "required": []
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "set_pbi_filter",
                "description": "在 report / page / visual 级设置筛选器。filter 为 Power BI 筛选器对象或其数组，例如 {\"filterType\":1,\"values\":[\"2026\"],\"targets\":[{\"table\":\"T\",\"column\":\"C\"}]}。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "scope": { "type": "string", "enum": ["report", "page", "visual"], "description": "筛选器作用域" },
                        "visual_name": { "type": "string", "description": "scope 为 visual 时的图表 Name 或标题" },
                        "filter": { "type": "object", "description": "筛选器对象或对象数组" }
                    },
                    "required": ["scope", "filter"]
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "set_pbi_slicer",
                "description": "设置切片器的选中值；values 为空数组表示清空选择。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "visual_name": { "type": "string", "description": "切片器的 Name 或标题" },
                        "values": { "type": "array", "items": {}, "description": "要选中的值列表；空数组表示清空" }
                    },
                    "required": ["visual_name", "values"]
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "get_bookmarks",
                "description": "列出报表中的全部书签（name、displayName、state）。",
                "parameters": { "type": "object", "properties": {}, "required": [] }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "apply_bookmark",
                "description": "应用指定书签（按书签名）。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "bookmark_name": { "type": "string", "description": "书签名称" }
                    },
                    "required": ["bookmark_name"]
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "sort_visual",
                "description": "按指定字段对图表排序（升序 asc / 降序 desc）。排序目标需要表名与字段名：sort_by 写成 \"表名.字段名\" 或 \"表名[字段名]\"，或写字段名并另传 table。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "visual_name": { "type": "string", "description": "图表 Name 或标题" },
                        "sort_by": { "type": "string", "description": "排序字段（列或度量值名），推荐 \"表名.字段名\" 或 \"表名[字段名]\" 形式" },
                        "table": { "type": "string", "description": "排序字段所属的表名（可选；sort_by 已含表名时可省略）" },
                        "direction": { "type": "string", "enum": ["asc", "desc"], "description": "排序方向" }
                    },
                    "required": ["visual_name", "sort_by", "direction"]
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "send_message",
                "description": "把内容发送到用户配置的消息平台（Telegram / Discord / 飞书 / Lark / 企业微信 / 钉钉）。仅在用户明确要求发送、推送或转发时调用。content 用 Markdown 组织（标题、要点、表格），并带上当前报表上下文（报表名、当前页面、筛选器/切片器状态），让接收方无需打开报表也能看懂。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "platform": { "type": "string", "description": "目标消息平台：平台名称（用户起的名字，如「我的TG」）、平台类型（telegram / discord / feishu / lark / wecom / dingtalk）或平台 id" },
                        "content": { "type": "string", "description": "要发送的消息正文，Markdown 格式（标题、要点、表格）" },
                        "image": { "type": "string", "description": "可选：本地图片绝对路径；没有图片时留空" }
                    },
                    "required": ["platform", "content"]
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "get_model_schema",
                "description": "读取当前报表语义模型的紧凑结构：表名、各表的列（含数据类型）与度量值。写 query_model_dax 前先用它确认表名、列名与度量值名。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "table": { "type": "string", "description": "可选：只返回指定表的列与度量值（表名）" }
                    },
                    "required": []
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "query_model_dax",
                "description": "对当前报表的语义模型执行只读 DAX 查询（Power BI REST executeQueries），返回列名与行（最多 200 行，超出截断并标注 rowCount / truncated）。用于模型里的任意聚合、跨图汇总或全量明细，不受报表页面筛选/切片器影响；需要筛选时在 DAX 里写 FILTER / CALCULATETABLE。dax 必须是完整可执行的 DAX 查询（以 EVALUATE 开头）。先用 get_model_schema 确认表名、列名与度量值名。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "dax": { "type": "string", "description": "完整 DAX 查询，以 EVALUATE 开头，例如 EVALUATE SUMMARIZECOLUMNS('日期'[年], \"销售额\", [销售额])" },
                        "description": { "type": "string", "description": "可选：一句话说明本次查询目的" }
                    },
                    "required": ["dax"]
                }
            }
        }
    ])
}
// i18n-exempt-end

/// 组装云端副驾驶请求消息：system 提示词 + 历史消息 + 本轮工具结果。
/// tool_results 的 tool_call_id 已出现在 messages 的 role:"tool" 消息中时跳过，避免重复。
pub fn build_cloud_chat_messages(
    context: &str,
    messages: &[Value],
    tool_results: Option<&[Value]>,
) -> Vec<Value> {
    build_cloud_chat_messages_with_platforms(context, messages, tool_results, &[])
}

/// 同 build_cloud_chat_messages，但把已配置的消息平台列表注入系统提示词（供 send_message 使用）。
pub fn build_cloud_chat_messages_with_platforms(
    context: &str,
    messages: &[Value],
    tool_results: Option<&[Value]>,
    platforms: &[crate::core::messaging::MsgPlatform],
) -> Vec<Value> {
    let mut out = vec![json!({
        "role": "system",
        "content": report_copilot_system_prompt_with_platforms(context, platforms),
    })];
    out.extend(messages.iter().cloned());
    if let Some(results) = tool_results {
        let existing: std::collections::HashSet<&str> = messages
            .iter()
            .filter(|m| m.get("role").and_then(Value::as_str) == Some("tool"))
            .filter_map(|m| m.get("tool_call_id").and_then(Value::as_str))
            .collect();
        for r in results {
            let id = r.get("tool_call_id").and_then(Value::as_str).unwrap_or("");
            if !id.is_empty() && existing.contains(id) {
                continue;
            }
            let content = match r.get("content") {
                Some(Value::String(s)) => s.clone(),
                Some(v) => v.to_string(),
                None => String::new(),
            };
            let mut msg = json!({"role": "tool", "tool_call_id": id, "content": content});
            if let Some(name) = r.get("name").and_then(Value::as_str) {
                if !name.is_empty() {
                    msg["name"] = json!(name);
                }
            }
            out.push(msg);
        }
    }
    out
}

/// 给请求体附加 tools 与 tool_choice: "auto"。
pub fn with_copilot_tools(mut body: Value, tools: &Value) -> Value {
    if let Some(obj) = body.as_object_mut() {
        obj.insert("tools".into(), tools.clone());
        obj.insert("tool_choice".into(), json!("auto"));
    }
    body
}

/// 供应商不支持 tools（返回 400）时的回退请求体：去掉 tools / tool_choice，
/// 并过滤掉 tool 消息与带 tool_calls 的 assistant 消息，只保留纯文本对话。
pub fn strip_tools_for_retry(mut body: Value) -> Value {
    if let Some(obj) = body.as_object_mut() {
        obj.remove("tools");
        obj.remove("tool_choice");
        if let Some(Value::Array(msgs)) = obj.get_mut("messages") {
            msgs.retain(|m| {
                let role = m.get("role").and_then(Value::as_str).unwrap_or("");
                match role {
                    "tool" => false,
                    "assistant" => {
                        m.get("tool_calls")
                            .and_then(Value::as_array)
                            .map_or(true, |c| c.is_empty())
                            && m.get("content")
                                .and_then(Value::as_str)
                                .map_or(false, |c| !c.trim().is_empty())
                    }
                    _ => true,
                }
            });
        }
    }
    body
}

/// 解析 choices[0].message：返回 (content, tool_calls)。content 为 null 时返回空串。
pub fn parse_chat_message(v: &Value) -> (String, Option<Vec<Value>>) {
    let msg = v
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("message"));
    let content = msg
        .and_then(|m| m.get("content"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let calls = msg
        .and_then(|m| m.get("tool_calls"))
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty())
        .cloned();
    (content, calls)
}

/// 流式响应增量累加器：拼接文本 delta，并按 index 合并 tool_calls 片段。
/// 与 chat_stream_with_tools 的流式解析口径一致，供云端副驾驶的流式接口复用。
#[derive(Default)]
pub struct ChatStreamAcc {
    pub content: String,
    pub tool_frags: Vec<Value>,
}

impl ChatStreamAcc {
    /// 消费一个 SSE 事件 JSON，返回本次新增的文本 delta（无文本时为空串）。
    pub fn apply(&mut self, v: &Value) -> String {
        let mut out = String::new();
        let choice = match v.get("choices").and_then(|c| c.get(0)) {
            Some(c) => c,
            None => return out,
        };
        let delta = choice.get("delta").cloned().unwrap_or_else(|| json!({}));
        if let Some(c) = delta.get("content").and_then(Value::as_str) {
            if !c.is_empty() {
                self.content.push_str(c);
                out.push_str(c);
            }
        }
        if let Some(calls) = delta.get("tool_calls").and_then(Value::as_array) {
            for call in calls {
                let idx = call.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
                while self.tool_frags.len() <= idx {
                    self.tool_frags.push(json!({
                        "id": "",
                        "type": "function",
                        "function": {"name": "", "arguments": ""}
                    }));
                }
                let slot = &mut self.tool_frags[idx];
                if let Some(tid) = call.get("id").and_then(Value::as_str) {
                    if !tid.is_empty() {
                        slot["id"] = json!(tid);
                    }
                }
                if let Some(f) = call.get("function") {
                    if let Some(name) = f.get("name").and_then(Value::as_str) {
                        let existing = slot["function"]["name"].as_str().unwrap_or("");
                        if !name.is_empty() && existing.is_empty() {
                            slot["function"]["name"] = json!(name);
                        }
                    }
                    if let Some(a) = f.get("arguments").and_then(Value::as_str) {
                        let prev = slot["function"]["arguments"]
                            .as_str()
                            .unwrap_or("")
                            .to_owned();
                        slot["function"]["arguments"] = json!(format!("{prev}{a}"));
                    }
                }
            }
        }
        out
    }

    /// 组装好的 tool_calls（只保留有函数名的调用）；没有时返回 None。
    pub fn tool_calls(&self) -> Option<Vec<Value>> {
        let calls: Vec<Value> = self
            .tool_frags
            .iter()
            .filter(|f| {
                f.get("function")
                    .and_then(|x| x.get("name"))
                    .and_then(Value::as_str)
                    .map(|n| !n.is_empty())
                    .unwrap_or(false)
            })
            .cloned()
            .collect();
        if calls.is_empty() {
            None
        } else {
            Some(calls)
        }
    }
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
        assert!(p.contains("你是「灵枢」（Nexus Insight）"));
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
    fn copilot_tools_have_expected_names_and_required_args() {
        let tools = cloud_copilot_tools();
        let arr = tools.as_array().expect("tools 必须是数组");
        assert_eq!(arr.len(), 13);
        let mut names = Vec::new();
        for t in arr {
            assert_eq!(t["type"], "function");
            let f = &t["function"];
            let name = f["name"].as_str().expect("function.name 必须是字符串");
            assert!(!name.is_empty());
            assert!(!f["description"].as_str().unwrap_or("").is_empty());
            assert_eq!(f["parameters"]["type"], "object");
            assert!(f["parameters"]["properties"].is_object());
            assert!(f["parameters"]["required"].is_array());
            names.push(name.to_string());
        }
        for want in [
            "get_current_pbi_context",
            "get_report_pages",
            "navigate_to_page",
            "get_visuals_data",
            "get_filter_state",
            "set_pbi_filter",
            "set_pbi_slicer",
            "get_bookmarks",
            "apply_bookmark",
            "sort_visual",
            "send_message",
            "get_model_schema",
            "query_model_dax",
        ] {
            assert!(names.iter().any(|n| n == want), "缺少工具 {want}");
        }
        let req = |name: &str| -> Vec<String> {
            arr.iter()
                .find(|t| t["function"]["name"] == name)
                .map(|t| {
                    t["function"]["parameters"]["required"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|v| v.as_str().unwrap().to_string())
                        .collect()
                })
                .unwrap()
        };
        assert!(req("get_current_pbi_context").is_empty());
        assert!(req("get_report_pages").is_empty());
        assert_eq!(req("navigate_to_page"), vec!["page_name"]);
        assert!(req("get_visuals_data").is_empty());
        assert!(req("get_filter_state").is_empty());
        assert_eq!(req("set_pbi_filter"), vec!["scope", "filter"]);
        assert_eq!(req("set_pbi_slicer"), vec!["visual_name", "values"]);
        assert!(req("get_bookmarks").is_empty());
        assert_eq!(req("apply_bookmark"), vec!["bookmark_name"]);
        assert_eq!(
            req("sort_visual"),
            vec!["visual_name", "sort_by", "direction"]
        );
        assert_eq!(req("send_message"), vec!["platform", "content"]);
        assert_eq!(req("query_model_dax"), vec!["dax"]);
        assert!(req("get_model_schema").is_empty());
        // sort_visual 额外声明可选 table 参数（orderBy 目标需要表名 + 字段名）
        let sort_props = arr
            .iter()
            .find(|t| t["function"]["name"] == "sort_visual")
            .map(|t| {
                t["function"]["parameters"]["properties"]
                    .as_object()
                    .unwrap()
            })
            .unwrap();
        assert!(sort_props.contains_key("table"));
        // 每个工具的 required 字段都在 properties 里声明
        for t in arr {
            let f = &t["function"];
            let props = f["parameters"]["properties"].as_object().unwrap();
            for r in f["parameters"]["required"].as_array().unwrap() {
                assert!(
                    props.contains_key(r.as_str().unwrap()),
                    "{} 的 required 字段 {} 未在 properties 中声明",
                    f["name"],
                    r
                );
            }
        }
        // JSON 往返保持有效
        let text = serde_json::to_string(&tools).unwrap();
        let back: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(back, tools);
    }

    #[test]
    fn copilot_prompt_lists_tools_and_forbids_fabricating_numbers() {
        let p = report_copilot_system_prompt("【当前页面】: 概览");
        for t in [
            "get_current_pbi_context",
            "get_report_pages",
            "navigate_to_page",
            "get_visuals_data",
            "get_filter_state",
            "set_pbi_filter",
            "set_pbi_slicer",
            "get_bookmarks",
            "apply_bookmark",
            "sort_visual",
            "get_model_schema",
            "query_model_dax",
        ] {
            assert!(p.contains(t), "系统提示词缺少工具说明 {t}");
        }
        assert!(p.contains("【两条取数通道】"));
        assert!(p.contains("用户眼前看到的数"));
        assert!(p.contains("模型里的数"));
        assert!(p.contains("FILTER / CALCULATETABLE"));
        assert!(p.contains("优先引用模型里已有的度量值"));
        assert!(p.contains("严禁编造"));
        assert!(p.contains("必须调用工具"));
        assert!(p.contains("取图表数据用 get_visuals_data"));
        assert!(p.contains("取筛选/切片器状态用 get_filter_state"));
    }

    #[test]
    fn build_cloud_chat_messages_prepends_system_and_appends_tool_results() {
        let msgs = vec![
            json!({"role": "user", "content": "今年销售额多少"}),
            json!({"role": "assistant", "content": "", "tool_calls": [{"id": "call_1", "type": "function", "function": {"name": "get_visuals_data", "arguments": "{}"}}]}),
        ];
        let results = vec![
            json!({"tool_call_id": "call_1", "name": "get_visuals_data", "content": "{\"rows\":[[1]]}"}),
            json!({"tool_call_id": "call_2", "content": {"rows": []}}),
        ];
        let out = build_cloud_chat_messages("ctx", &msgs, Some(&results));
        assert_eq!(out.len(), 5);
        assert_eq!(out[0]["role"], "system");
        assert!(out[0]["content"].as_str().unwrap().contains("ctx"));
        assert_eq!(out[1]["content"], "今年销售额多少");
        assert_eq!(out[3]["role"], "tool");
        assert_eq!(out[3]["tool_call_id"], "call_1");
        assert_eq!(out[3]["name"], "get_visuals_data");
        assert_eq!(out[3]["content"], "{\"rows\":[[1]]}");
        assert_eq!(out[4]["tool_call_id"], "call_2");
        assert_eq!(out[4]["content"], "{\"rows\":[]}");
        // 已在 messages 里的 tool 消息不重复追加
        let mut with_tool = msgs.clone();
        with_tool.push(json!({"role": "tool", "tool_call_id": "call_1", "content": "done"}));
        let out2 = build_cloud_chat_messages("", &with_tool, Some(&results[..1]));
        assert_eq!(out2.len(), 1 + 3);
        // 不传 tool_results 时只追加系统提示词
        let out3 = build_cloud_chat_messages("", &msgs, None);
        assert_eq!(out3.len(), 3);
    }

    #[test]
    fn copilot_tools_request_attach_and_strip_for_retry() {
        let msgs = vec![
            json!({"role": "user", "content": "hi"}),
            json!({"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "get_report_pages", "arguments": "{}"}}]}),
            json!({"role": "tool", "tool_call_id": "c1", "content": "{}"}),
            json!({"role": "assistant", "content": "好的"}),
        ];
        let base = build_chat_request("m1", &msgs, 0.2, None);
        let body = with_copilot_tools(base.clone(), &cloud_copilot_tools());
        assert_eq!(body["tools"].as_array().unwrap().len(), 13);
        assert_eq!(body["tool_choice"], "auto");
        assert_eq!(body["model"], "m1");
        assert!(base.get("tools").is_none());
        let retry = strip_tools_for_retry(body);
        assert!(retry.get("tools").is_none());
        assert!(retry.get("tool_choice").is_none());
        let roles: Vec<&str> = retry["messages"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| m["role"].as_str().unwrap())
            .collect();
        assert_eq!(roles, vec!["user", "assistant"]);
        assert_eq!(retry["messages"][1]["content"], "好的");
        assert_eq!(retry["model"], "m1");
    }

    #[test]
    fn parse_chat_message_reads_content_and_tool_calls() {
        let plain = json!({"choices": [{"message": {"role": "assistant", "content": "答案"}}]});
        assert_eq!(parse_chat_message(&plain), ("答案".to_string(), None));
        let with_tools = json!({"choices": [{"message": {"role": "assistant", "content": null, "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "get_report_pages", "arguments": "{}"}}]}}]});
        let (content, calls) = parse_chat_message(&with_tools);
        assert_eq!(content, "");
        let calls = calls.unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0]["id"], "c1");
        assert_eq!(calls[0]["function"]["name"], "get_report_pages");
        assert_eq!(parse_chat_message(&json!({})), (String::new(), None));
        assert_eq!(
            parse_chat_message(
                &json!({"choices": [{"message": {"content": "x", "tool_calls": []}}]})
            ),
            ("x".to_string(), None)
        );
    }

    #[test]
    fn chat_stream_acc_concatenates_text_and_merges_tool_call_fragments() {
        let mut acc = ChatStreamAcc::default();
        let d1 = acc.apply(&json!({"choices": [{"delta": {"content": "你"}}]}));
        let d2 = acc.apply(&json!({"choices": [{"delta": {"content": "好"}}]}));
        assert_eq!(d1, "你");
        assert_eq!(d2, "好");
        assert_eq!(acc.content, "你好");
        assert!(acc.tool_calls().is_none());
        // tool_calls 分片：第一片带 id/name，后续片只追加 arguments
        let d3 = acc.apply(&json!({"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "call_a", "type": "function", "function": {"name": "get_visuals_data", "arguments": "{\"visual_"}}]}}]}));
        assert_eq!(d3, "");
        acc.apply(&json!({"choices": [{"delta": {"tool_calls": [{"index": 0, "function": {"arguments": "names\":[\"bar1\"]}"}}]}}]}));
        acc.apply(&json!({"choices": [{"delta": {"tool_calls": [{"index": 1, "id": "call_b", "function": {"name": "get_report_pages", "arguments": "{}"}}]}}]}));
        let calls = acc.tool_calls().unwrap();
        assert_eq!(calls.len(), 2);
        assert_eq!(calls[0]["id"], "call_a");
        assert_eq!(calls[0]["type"], "function");
        assert_eq!(calls[0]["function"]["name"], "get_visuals_data");
        assert_eq!(
            calls[0]["function"]["arguments"],
            "{\"visual_names\":[\"bar1\"]}"
        );
        assert_eq!(calls[1]["function"]["name"], "get_report_pages");
        // 无名片段被过滤；空事件不报错
        let mut empty = ChatStreamAcc::default();
        assert_eq!(empty.apply(&json!({})), "");
        empty.apply(&json!({"choices": [{"delta": {"tool_calls": [{"index": 0, "function": {"arguments": "{}"}}]}}]}));
        assert!(empty.tool_calls().is_none());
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
            last_used: 1_700_000_000,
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
        assert_eq!(v["last_used"], 1_700_000_000);
        assert_eq!(remembered_response(None), json!({"remembered": false}));
        // 列表元数据：只含元信息，不含密码 / client_secret
        let meta = remembered_meta(&rec);
        assert_eq!(meta["cloud"], "china");
        assert_eq!(meta["username"], "user@example.com");
        assert_eq!(meta["tenant_id"], "organizations");
        assert_eq!(meta["client_id"], "cid");
        assert_eq!(meta["has_password"], true);
        assert_eq!(meta["last_used"], 1_700_000_000);
        assert!(meta.get("password").is_none());
        assert!(meta.get("client_secret").is_none());
        assert!(meta.get("rls_roles").is_none());
        let empty_pw = RememberedLogin {
            username: "u".into(),
            ..Default::default()
        };
        assert_eq!(remembered_meta(&empty_pw)["has_password"], false);
        // JSON 往返保持字段
        let text = serde_json::to_string(&rec).unwrap();
        let back: RememberedLogin = serde_json::from_str(&text).unwrap();
        assert_eq!(back, rec);
        // 缺字段的旧/残缺 JSON 也能解析，缺省为空串 / 0
        let legacy: RememberedLogin = serde_json::from_str(r#"{"username":"u"}"#).unwrap();
        assert_eq!(legacy.username, "u");
        assert!(legacy.password.is_empty());
        assert!(legacy.tenant_id.is_empty());
        assert_eq!(legacy.last_used, 0);
    }

    fn temp_remember_path(tag: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "nexus-cloud-remembered-{}-{}-{}.bin",
            tag,
            std::process::id(),
            uuid::Uuid::new_v4().simple()
        ))
    }

    fn sample_rec(cloud: &str, username: &str, password: &str) -> RememberedLogin {
        RememberedLogin {
            cloud: cloud.into(),
            username: username.into(),
            password: password.into(),
            tenant_id: "organizations".into(),
            client_id: "cid".into(),
            client_secret: "sec".into(),
            rls_roles: "RoleA".into(),
            last_used: 0,
        }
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
            last_used: 10,
        };
        let list = upsert_remembered_at(&path, &rec, 10).unwrap();
        assert_eq!(list, vec![rec.clone()]);
        let on_disk = std::fs::read_to_string(&path).unwrap();
        // 密文里不得出现密码、密钥、账号等明文
        assert!(!on_disk.contains("s3cr3t-pw"));
        assert!(!on_disk.contains("top-secret"));
        assert!(!on_disk.contains("user@example.com"));
        assert!(!on_disk.contains("contoso"));
        assert_eq!(load_remembered_list_at(&path), vec![rec]);
        let _ = std::fs::remove_file(&path);
    }

    #[cfg(windows)]
    #[test]
    fn remembered_multi_account_upsert_dedup_find_delete() {
        let path = temp_remember_path("multi");
        // 大小写不同的同一账号视为同一条：更新而不是新增
        upsert_remembered_at(&path, &sample_rec("china", "User@Example.com", "pw1"), 100).unwrap();
        upsert_remembered_at(
            &path,
            &sample_rec("global", "other@example.com", "pw2"),
            200,
        )
        .unwrap();
        let list = upsert_remembered_at(
            &path,
            &sample_rec("china", "user@example.com", "pw1-new"),
            300,
        )
        .unwrap();
        assert_eq!(list.len(), 2, "按 cloud + 小写 username 去重");
        assert_eq!(list[0].username, "user@example.com");
        assert_eq!(list[0].password, "pw1-new");
        assert_eq!(list[0].last_used, 300, "已存在账号刷新 last_used");
        assert_eq!(list[1].username, "other@example.com");
        assert_eq!(list[1].last_used, 200);
        // 同一 username 不同 cloud 视为不同账号
        upsert_remembered_at(&path, &sample_rec("global", "user@example.com", "pw3"), 400).unwrap();
        assert_eq!(load_remembered_list_at(&path).len(), 3);
        // 按 cloud + username 查找（大小写不敏感）
        let hit = find_remembered_at(&path, "china", "USER@example.com").unwrap();
        assert_eq!(hit.password, "pw1-new");
        assert!(find_remembered_at(&path, "china", "other@example.com").is_none());
        let recent = most_recent_remembered_at(&path).unwrap();
        assert_eq!(recent.cloud, "global");
        assert_eq!(recent.username, "user@example.com");
        // 列表元数据按最近使用降序且不含密码
        let resp = remembered_list_response(&load_remembered_list_at(&path));
        let accounts = resp["accounts"].as_array().unwrap();
        assert_eq!(accounts.len(), 3);
        assert_eq!(accounts[0]["last_used"], 400);
        assert_eq!(accounts[1]["last_used"], 300);
        assert!(accounts[0].get("password").is_none());
        assert!(accounts[0].get("client_secret").is_none());
        // 删除单条：只删指定账号
        let left = delete_remembered_at(&path, "china", "USER@example.com").unwrap();
        assert_eq!(left.len(), 2);
        assert!(find_remembered_at(&path, "china", "user@example.com").is_none());
        assert!(find_remembered_at(&path, "global", "user@example.com").is_some());
        // 删除不存在的账号不报错也不改动
        let same = delete_remembered_at(&path, "china", "nobody@example.com").unwrap();
        assert_eq!(same.len(), 2);
        // 删除到空时移除文件
        delete_remembered_at(&path, "global", "user@example.com").unwrap();
        delete_remembered_at(&path, "global", "other@example.com").unwrap();
        assert!(!path.exists());
        assert!(load_remembered_list_at(&path).is_empty());
    }

    #[cfg(windows)]
    #[test]
    fn remembered_cap_twenty_evicts_least_recently_used() {
        let path = temp_remember_path("cap");
        for i in 0..22 {
            let rec = sample_rec("china", &format!("u{i}@example.com"), "pw");
            let list = upsert_remembered_at(&path, &rec, 1000 + i).unwrap();
            assert!(list.len() <= MAX_REMEMBERED_ACCOUNTS);
        }
        let list = load_remembered_list_at(&path);
        assert_eq!(list.len(), 20);
        assert!(
            find_remembered_at(&path, "china", "u0@example.com").is_none(),
            "最久未使用的 u0 被淘汰"
        );
        assert!(
            find_remembered_at(&path, "china", "u1@example.com").is_none(),
            "u1 被淘汰"
        );
        assert!(find_remembered_at(&path, "china", "u2@example.com").is_some());
        assert_eq!(list[0].username, "u21@example.com");
        assert_eq!(list[19].username, "u2@example.com");
        // 满额时更新已有账号不触发淘汰
        let updated =
            upsert_remembered_at(&path, &sample_rec("china", "u2@example.com", "pw2"), 5000)
                .unwrap();
        assert_eq!(updated.len(), 20);
        assert_eq!(updated[0].username, "u2@example.com");
        assert!(find_remembered_at(&path, "china", "u3@example.com").is_some());
        let _ = std::fs::remove_file(&path);
    }

    #[cfg(windows)]
    #[test]
    fn remembered_legacy_single_object_is_read_as_one_account() {
        let path = temp_remember_path("legacy");
        let legacy = RememberedLogin {
            cloud: "china".into(),
            username: "old@example.com".into(),
            password: "old-pw".into(),
            ..Default::default()
        };
        let plain = serde_json::to_vec(&legacy).unwrap();
        let cipher = dpapi::protect(&plain).unwrap();
        std::fs::write(&path, B64.encode(cipher)).unwrap();
        let list = load_remembered_list_at(&path);
        assert_eq!(list, vec![legacy]);
        // 旧数据继续写入时升级为数组格式，仍可读回
        let upgraded =
            upsert_remembered_at(&path, &sample_rec("global", "new@example.com", "pw"), 50)
                .unwrap();
        assert_eq!(upgraded.len(), 2);
        let _ = std::fs::remove_file(&path);
    }

    #[cfg(windows)]
    #[test]
    fn remembered_tampered_or_garbage_returns_empty() {
        use base64::Engine as _;
        let path = temp_remember_path("tamper");
        let rec = RememberedLogin {
            username: "u".into(),
            password: "p".into(),
            ..Default::default()
        };
        upsert_remembered_at(&path, &rec, 1).unwrap();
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
        assert!(load_remembered_list_at(&path).is_empty());
        // 非 base64 垃圾内容同样返回空列表
        std::fs::write(&path, "not-base64!!!").unwrap();
        assert!(load_remembered_list_at(&path).is_empty());
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn remembered_clear_removes_file_and_is_idempotent() {
        let path = temp_remember_path("clear");
        assert!(load_remembered_list_at(&path).is_empty());
        // 文件不存在时清除也成功
        clear_remembered_at(&path).unwrap();
        #[cfg(windows)]
        {
            let rec = RememberedLogin {
                username: "u".into(),
                password: "p".into(),
                ..Default::default()
            };
            upsert_remembered_at(&path, &rec, 1).unwrap();
            assert!(path.exists());
            assert!(!load_remembered_list_at(&path).is_empty());
        }
        clear_remembered_at(&path).unwrap();
        assert!(!path.exists());
        assert!(load_remembered_list_at(&path).is_empty());
        // 再次清除仍然成功
        clear_remembered_at(&path).unwrap();
    }

    #[cfg(not(windows))]
    #[test]
    fn remembered_save_errors_cleanly_on_non_windows() {
        let path = temp_remember_path("nonwindows");
        let rec = RememberedLogin::default();
        assert!(upsert_remembered_at(&path, &rec, 1).is_err());
        assert!(load_remembered_list_at(&path).is_empty());
    }

    #[test]
    fn send_message_tool_is_declared_with_platform_content_and_optional_image() {
        let tools = cloud_copilot_tools();
        let t = tools
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["function"]["name"] == "send_message")
            .expect("缺少 send_message 工具");
        let f = &t["function"];
        let desc = f["description"].as_str().unwrap();
        assert!(desc.contains("消息平台"));
        assert!(desc.contains("Markdown"));
        assert!(desc.contains("钉钉"), "{desc}");
        assert!(desc.contains("Lark"), "{desc}");
        let props = f["parameters"]["properties"].as_object().unwrap();
        assert!(props.contains_key("platform"));
        assert!(props.contains_key("content"));
        assert!(props.contains_key("image"));
        let required: Vec<&str> = f["parameters"]["required"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        assert_eq!(required, vec!["platform", "content"]);
        // image 是可选参数，不在 required 里
        assert!(!required.contains(&"image"));
    }

    #[test]
    fn msg_platforms_prompt_block_lists_platforms_without_secrets() {
        use crate::core::messaging::MsgPlatform;
        let list = vec![
            MsgPlatform {
                id: "m_abc".into(),
                platform: "telegram".into(),
                name: "我的TG".into(),
                enabled: true,
                bot_token: "SECRET-BOT-TOKEN".into(),
                chat_id: "12345".into(),
                ..Default::default()
            },
            MsgPlatform {
                id: "m_off".into(),
                platform: "feishu".into(),
                name: "".into(),
                enabled: false,
                app_secret: "SECRET-APP-SECRET".into(),
                ..Default::default()
            },
        ];
        let block = msg_platforms_prompt_block(&list);
        assert!(block.contains("我的TG"));
        assert!(block.contains("telegram"));
        assert!(block.contains("m_abc"));
        assert!(block.contains("可用"));
        assert!(block.contains("已停用"));
        assert!(block.contains("m_off"));
        assert!(!block.contains("SECRET-BOT-TOKEN"));
        assert!(!block.contains("SECRET-APP-SECRET"));
        assert!(!block.contains("12345"));
    }

    #[test]
    fn msg_platforms_prompt_block_covers_dingtalk_and_lark() {
        use crate::core::messaging::MsgPlatform;
        let list = vec![
            MsgPlatform {
                id: "m_dt".into(),
                platform: "dingtalk".into(),
                name: "钉钉群".into(),
                enabled: true,
                webhook: "https://oapi.dingtalk.com/robot/send?access_token=SECRET-WEBHOOK".into(),
                secret: "SECRET-SIGN".into(),
                ..Default::default()
            },
            MsgPlatform {
                id: "m_lk".into(),
                platform: "lark".into(),
                name: "Lark 群".into(),
                enabled: true,
                app_secret: "SECRET-LARK".into(),
                ..Default::default()
            },
        ];
        let block = msg_platforms_prompt_block(&list);
        assert!(block.contains("钉钉 (dingtalk)"), "{block}");
        assert!(block.contains("Lark (lark)"), "{block}");
        assert!(!block.contains("SECRET"), "{block}");
        assert!(!block.contains("oapi.dingtalk.com"), "{block}");
    }

    #[test]
    fn msg_platforms_prompt_block_without_platforms_forbids_send_message() {
        let block = msg_platforms_prompt_block(&[]);
        assert!(block.contains("未配置任何消息平台"));
        assert!(block.contains("不要调用 send_message"));
    }

    #[test]
    fn copilot_prompt_injects_platform_list_and_send_message_usage() {
        use crate::core::messaging::MsgPlatform;
        let p = report_copilot_system_prompt("【当前页面】: 概览");
        assert!(p.contains("send_message"));
        assert!(p.contains("未配置任何消息平台"));
        let list = vec![MsgPlatform {
            id: "m_1".into(),
            platform: "wecom".into(),
            name: "运营群".into(),
            enabled: true,
            corp_secret: "SECRET".into(),
            ..Default::default()
        }];
        let p2 = report_copilot_system_prompt_with_platforms("【当前页面】: 概览", &list);
        assert!(p2.contains("运营群"));
        assert!(p2.contains("wecom"));
        assert!(p2.contains("m_1"));
        assert!(!p2.contains("SECRET"));
        // 平台段（【消息平台】用户已配置…）出现在最终的【当前报表上下文】标题之前
        let i_plat = p2.rfind("【消息平台】用户已配置").unwrap();
        let i_ctx = p2.rfind("【当前报表上下文】").unwrap();
        assert!(i_plat < i_ctx);
    }

    #[test]
    fn build_cloud_chat_messages_with_platforms_injects_into_system_prompt() {
        use crate::core::messaging::MsgPlatform;
        let msgs = vec![json!({"role": "user", "content": "发给运营群"})];
        let list = vec![MsgPlatform {
            id: "m_1".into(),
            platform: "discord".into(),
            name: "战报频道".into(),
            enabled: true,
            bot_token: "SECRET-TOKEN".into(),
            ..Default::default()
        }];
        let out = build_cloud_chat_messages_with_platforms("ctx", &msgs, None, &list);
        let sys = out[0]["content"].as_str().unwrap();
        assert!(sys.contains("战报频道"));
        assert!(sys.contains("discord"));
        assert!(!sys.contains("SECRET-TOKEN"));
        // 默认版本（无平台）仍提示未配置
        let plain = build_cloud_chat_messages("ctx", &msgs, None);
        assert!(plain[0]["content"]
            .as_str()
            .unwrap()
            .contains("未配置任何消息平台"));
    }

    // ---- executeQueries（第二条取数通道）----

    #[test]
    fn execute_queries_url_handles_group_and_personal_workspace() {
        let base = "https://api.powerbi.cn/v1.0/myorg";
        assert_eq!(
            build_execute_queries_url(base, "g1", "ds1"),
            "https://api.powerbi.cn/v1.0/myorg/groups/g1/datasets/ds1/executeQueries"
        );
        assert_eq!(
            build_execute_queries_url(base, "", " ds1 "),
            "https://api.powerbi.cn/v1.0/myorg/datasets/ds1/executeQueries"
        );
        assert_eq!(
            build_execute_queries_url("https://api.powerbi.com/v1.0/myorg/", "ME", "ds1"),
            "https://api.powerbi.com/v1.0/myorg/datasets/ds1/executeQueries"
        );
    }

    #[test]
    fn execute_queries_body_is_single_query_with_nulls_included() {
        let body = build_execute_queries_body("  EVALUATE TOPN(5, Sales)  ");
        assert_eq!(body["queries"].as_array().unwrap().len(), 1);
        assert_eq!(body["queries"][0]["query"], "EVALUATE TOPN(5, Sales)");
        assert_eq!(body["serializerSettings"]["includeNulls"], true);
        assert!(body["queries"][0].get("query").is_some());
        assert!(body.get("datasetMode").is_none());
    }

    #[test]
    fn parse_execute_queries_maps_columns_rows_and_truncates() {
        let body = json!({
            "results": [{
                "tables": [{
                    "rows": [["华东", 120.5], ["华南", null]],
                    "columns": [
                        {"name": "Region", "dataType": "string"},
                        {"name": "Amount", "dataType": "double"}
                    ]
                }]
            }]
        });
        let out = parse_execute_queries_response(&body, 200).unwrap();
        assert_eq!(out["columns"], json!(["Region", "Amount"]));
        assert_eq!(out["rows"], json!([["华东", 120.5], ["华南", null]]));
        assert_eq!(out["rowCount"], 2);
        assert_eq!(out["truncated"], false);

        // 超过上限：只保留前 max_rows 行，rowCount 记总行数并标记 truncated
        let rows: Vec<Value> = (0..250).map(|i| json!([i])).collect();
        let big = json!({
            "results": [{ "tables": [{ "rows": rows, "columns": [{"name": "n"}] }] }]
        });
        let cut = parse_execute_queries_response(&big, 200).unwrap();
        assert_eq!(cut["rows"].as_array().unwrap().len(), 200);
        assert_eq!(cut["rowCount"], 250);
        assert_eq!(cut["truncated"], true);
        assert_eq!(cut["rows"][199][0], 199);

        // 空结果
        let empty =
            parse_execute_queries_response(&json!({"results": [{"tables": []}]}), 200).unwrap();
        assert_eq!(empty["columns"], json!([]));
        assert_eq!(empty["rows"], json!([]));
        assert_eq!(empty["rowCount"], 0);
        assert_eq!(empty["truncated"], false);

        // results[0].error 视为查询失败并透出消息
        let failed = json!({"results": [{"error": {"code": "QueryExecutionError", "message": "Column 'X' cannot be found"}}]});
        let err = parse_execute_queries_response(&failed, 200).unwrap_err();
        assert_eq!(
            crate::core::i18n_err::parse(&err).0,
            "CMD_CLOUD_DAX_QUERY_FAILED"
        );
        assert!(err.contains("Column 'X' cannot be found"), "got: {err}");
        // 顶层 error 同样视为失败
        let top = json!({"error": {"code": "InvalidRequest", "message": "bad request"}});
        let err2 = parse_execute_queries_response(&top, 200).unwrap_err();
        assert!(err2.contains("bad request"), "got: {err2}");
    }

    #[test]
    fn execute_queries_error_mapping_covers_400_401_403_404() {
        let body400 = json!({
            "error": {
                "code": "InvalidRequest",
                "message": "DAX query error",
                "pbi:error": {
                    "code": "QueryExecutionError",
                    "message": "DAX query error",
                    "details": [{
                        "code": "QueryExecutionError",
                        "message": "The name 'Sales2' does not exist"
                    }]
                }
            }
        })
        .to_string();
        let e400 = map_execute_queries_error(400, &body400);
        let e400_code = crate::core::i18n_err::parse(&e400).0;
        assert_eq!(e400_code, "CMD_CLOUD_DAX_INVALID_DETAIL");
        let e400_text = crate::core::i18n_err::strip(&e400);
        assert!(e400_text.starts_with("DAX 查询无效："), "got: {e400_text}");
        assert!(
            e400.contains("The name 'Sales2' does not exist"),
            "got: {e400}"
        );
        // 外层与内层消息去重，不重复拼接同一句
        assert_eq!(e400.matches("DAX query error").count(), 1, "got: {e400}");
        // 非 JSON 的 400 回退原始文本
        let e400_plain = map_execute_queries_error(400, "bad dax syntax");
        assert!(e400_plain.contains("bad dax syntax"), "got: {e400_plain}");
        let e400_empty = map_execute_queries_error(400, "");
        assert_eq!(
            crate::core::i18n_err::parse(&e400_empty).0,
            "CMD_CLOUD_DAX_INVALID"
        );
        assert!(crate::core::i18n_err::strip(&e400_empty).contains("DAX 查询无效"));

        assert_eq!(
            crate::core::i18n_err::strip(&map_execute_queries_error(401, "{}")),
            "登录已过期或凭据无效，请重新登录"
        );
        let e403 = map_execute_queries_error(403, r#"{"error":{"message":"forbidden"}}"#);
        assert_eq!(
            crate::core::i18n_err::parse(&e403).0,
            "CLOUD_DATASET_QUERY_FORBIDDEN"
        );
        assert!(e403.contains("没有查询该数据集的权限"), "got: {e403}");
        let e404 = map_execute_queries_error(404, "");
        assert_eq!(
            crate::core::i18n_err::parse(&e404).0,
            "CLOUD_DATASET_NOT_FOUND"
        );
        assert!(e404.contains("未找到该数据集"), "got: {e404}");
        assert!(map_execute_queries_error(429, "").contains("过于频繁"));
        // 其它状态码沿用通用映射
        assert!(map_execute_queries_error(500, "oops").contains("Power BI 接口返回 500"));
    }

    #[test]
    fn extract_pbi_error_message_reads_nested_details() {
        let body = r#"{"error":{"code":"BadRequest","message":"","pbi:error":{"details":[{"message":"Measure not found"},{"message":"Measure not found"},{"message":"Check model"}]}}}"#;
        assert_eq!(
            extract_pbi_error_message(body),
            "Measure not found；Check model"
        );
        assert_eq!(extract_pbi_error_message("plain text"), "plain text");
    }

    fn view_fixture(columns: &[&str], rows: Value) -> Value {
        json!({"columns": columns, "rows": rows, "rowCount": rows.as_array().map(|a| a.len()).unwrap_or(0), "truncated": false})
    }

    #[test]
    fn parse_model_schema_from_info_view_and_info_fallback() {
        // INFO.VIEW.*：直接带 Table / Name / DataType
        let tables_resp = view_fixture(
            &["ID", "Name", "IsHidden"],
            json!([[1, "日期", false], [2, "销售", false], [3, "辅助", true]]),
        );
        let tables = parse_model_tables(&tables_resp);
        assert_eq!(tables.len(), 3);
        assert_eq!(
            tables[1],
            ModelTable {
                id: "2".into(),
                name: "销售".into(),
                hidden: false
            }
        );
        assert!(tables[2].hidden);

        let cols_resp = view_fixture(
            &["Name", "Table", "DataType", "IsHidden"],
            json!([
                ["地区", "销售", "string", false],
                ["金额", "销售", "double", false],
                ["隐藏列", "销售", "int64", true]
            ]),
        );
        let cols = parse_model_columns(&cols_resp, &tables);
        assert_eq!(cols.len(), 3);
        assert_eq!(cols[0].table, "销售");
        assert_eq!(cols[2].data_type, "int64");
        assert!(cols[2].hidden);

        let ms_resp = view_fixture(
            &["Name", "Table", "DataType", "IsHidden", "Description"],
            json!([
                ["销售额", "销售", "double", false, "总销售额（含税）"],
                ["同比", "销售", "double", false, ""]
            ]),
        );
        let measures = parse_model_measures(&ms_resp, &tables);
        assert_eq!(measures.len(), 2);
        assert_eq!(measures[0].table, "销售");
        assert_eq!(measures[0].description, "总销售额（含税）");

        // INFO.* 回退：列/度量值只有 TableID，需要用 INFO.TABLES 的 ID→Name 关联
        let info_cols = view_fixture(
            &[
                "TableID",
                "ExplicitName",
                "ExplicitDataType",
                "InferredDataType",
                "IsHidden",
            ],
            json!([
                [2, "地区", "String", "String", false],
                [1, "日期", "", "DateTime", false]
            ]),
        );
        let info_parsed = parse_model_columns(&info_cols, &tables);
        assert_eq!(info_parsed[0].table, "销售");
        assert_eq!(info_parsed[1].table, "日期");
        assert_eq!(info_parsed[1].data_type, "DateTime");
        let info_ms = view_fixture(
            &["TableID", "Name", "DataType", "IsHidden"],
            json!([[2, "销售额", "Double", false]]),
        );
        let info_measures = parse_model_measures(&info_ms, &tables);
        assert_eq!(info_measures[0].table, "销售");
        assert_eq!(info_measures[0].data_type, "Double");

        // 紧凑文本：按表分组统计，含类型 / 隐藏 / 描述
        let out = format_model_schema(&tables, &cols, &measures, "", MODEL_SCHEMA_MAX_CHARS, "zh");
        assert!(!out.truncated);
        assert_eq!((out.tables, out.columns, out.measures), (3, 3, 2));
        assert!(
            out.text.starts_with("表 (3): 日期、销售、辅助 [隐藏]"),
            "got: {}",
            out.text
        );
        assert!(out.text.contains("列 (3):"));
        assert!(out.text.contains("- 销售[地区] (string)"));
        assert!(out.text.contains("- 销售[隐藏列] (int64, 隐藏)"));
        assert!(out.text.contains("度量值 (2):"));
        assert!(out
            .text
            .contains("- 销售[销售额] (double) — 总销售额（含税）"));
        assert!(out.text.contains("- 销售[同比] (double)"));

        // 按表过滤（大小写不敏感、去空白）
        let one = format_model_schema(
            &tables,
            &cols,
            &measures,
            " 销售 ",
            MODEL_SCHEMA_MAX_CHARS,
            "zh",
        );
        assert_eq!((one.tables, one.columns, one.measures), (1, 3, 2));
        assert!(one.text.starts_with("表 (1): 销售"), "got: {}", one.text);
        assert!(!one.text.contains("日期"));
        let none = format_model_schema(
            &tables,
            &cols,
            &measures,
            "不存在",
            MODEL_SCHEMA_MAX_CHARS,
            "zh",
        );
        assert_eq!((none.tables, none.columns, none.measures), (0, 0, 0));

        // 英文界面：骨架标签纯英文，模型数据（表名/列名/描述）原样保留
        let en = format_model_schema(&tables, &cols, &measures, "", MODEL_SCHEMA_MAX_CHARS, "en");
        assert_eq!((en.tables, en.columns, en.measures), (3, 3, 2));
        assert!(
            en.text.starts_with("Tables (3): 日期, 销售, 辅助 [hidden]"),
            "got: {}",
            en.text
        );
        assert!(en.text.contains("Columns (3):"));
        assert!(en.text.contains("- 销售[地区] (string)"));
        assert!(en.text.contains("- 销售[隐藏列] (int64, hidden)"));
        assert!(en.text.contains("Measures (2):"));
        assert!(en
            .text
            .contains("- 销售[销售额] (double) — 总销售额（含税）"));
        assert!(en.text.contains("- 销售[同比] (double)"));
        assert!(
            !en.text.contains("表 (") && !en.text.contains("列 (") && !en.text.contains("度量值 (")
        );

        // 人读结构化输出：语言无关，类型/隐藏/描述只保留非空项
        let human = serde_json::to_value(&out.human).unwrap();
        assert_eq!(human["columns"], 3);
        assert_eq!(human["measures"], 2);
        assert_eq!(human["truncated"], false);
        assert_eq!(human["tables"].as_array().unwrap().len(), 3);
        assert_eq!(human["tables"][2]["name"], "辅助");
        assert_eq!(human["tables"][2]["hidden"], true);
        let sales = &human["tables"][1];
        assert_eq!(sales["name"], "销售");
        assert_eq!(sales["columns"].as_array().unwrap().len(), 3);
        assert_eq!(sales["columns"][0]["name"], "地区");
        assert_eq!(sales["columns"][0]["dtype"], "string");
        assert_eq!(sales["columns"][2]["hidden"], true);
        assert_eq!(sales["measures"][0]["name"], "销售额");
        assert_eq!(sales["measures"][0]["description"], "总销售额（含税）");
        assert!(sales["measures"][1].get("description").is_none());
        assert_eq!(sales["measures"][1]["dtype"], "double");
        assert_eq!(en.human, out.human, "人读结构不随界面语言变化");
    }

    #[test]
    fn format_model_schema_truncates_by_line_budget() {
        let tables = vec![ModelTable {
            id: "1".into(),
            name: "销售".into(),
            hidden: false,
        }];
        let cols: Vec<ModelColumn> = (0..200)
            .map(|i| ModelColumn {
                table: "销售".into(),
                name: format!("列{i}"),
                data_type: "string".into(),
                hidden: false,
            })
            .collect();
        let out = format_model_schema(&tables, &cols, &[], "", 600, "zh");
        assert!(out.truncated);
        assert!(
            out.text.chars().count() <= 600 + 40,
            "len={}",
            out.text.chars().count()
        );
        assert!(out.text.contains("已截断"));
        // 统计仍是完整数量，便于告知模型
        assert_eq!(out.columns, 200);
        // 人读结构同样标记截断，且条目按行预算裁剪（不超文本可见行数）
        assert_eq!(out.human.columns, 200);
        assert_eq!(out.human.truncated, true);
        assert_eq!(out.human.tables.len(), 1);
        assert!(out.human.tables[0].columns.len() < 200);
        assert!(out.human.tables[0].columns.len() <= 600 / 24);
        let human_json = serde_json::to_string(&out.human).unwrap();
        assert!(
            !human_json.contains("表 (") && !human_json.contains("已截断"),
            "人读结构不含中文界面文案"
        );
        let en = format_model_schema(&tables, &cols, &[], "", 600, "en");
        assert!(en.truncated);
        assert!(en.text.contains(
            "(truncated: the model schema is long; use the table argument to view one table)"
        ));
    }
}
