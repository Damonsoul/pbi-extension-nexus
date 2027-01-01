//! 应用共享状态：配置缓存、HTTP 客户端、PBI 连接、流式对话控制。

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use serde_json::Value;

use crate::core::cloud::CloudSession;
use crate::core::config::Config;

/// 实时模型树缓存：跨命令共享，避免血缘、模型视图、AI 工具各自重复查询 DMV。
static MODEL_TREE_CACHE: OnceLock<Mutex<Option<(String, Value, u64)>>> = OnceLock::new();

pub fn model_tree_cache() -> &'static Mutex<Option<(String, Value, u64)>> {
    MODEL_TREE_CACHE.get_or_init(|| Mutex::new(None))
}

pub fn cached_model_tree(key: &str, ttl_secs: u64) -> Option<Value> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let cache = model_tree_cache().lock().ok()?;
    let (saved_key, tree, saved_at) = cache.as_ref()?;
    if saved_key == key && now.saturating_sub(*saved_at) < ttl_secs {
        Some(tree.clone())
    } else {
        None
    }
}

pub fn set_cached_model_tree(key: String, tree: Value) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Ok(mut cache) = model_tree_cache().lock() {
        *cache = Some((key, tree, now));
    }
}

pub fn clear_model_tree_cache() {
    if let Ok(mut cache) = model_tree_cache().lock() {
        *cache = None;
    }
}

pub struct AppState {
    pub config: Mutex<Config>,
    pub http: reqwest::Client,
    /// 已构建的聊天客户端缓存：profile_id -> 客户端配置快照
    pub chat_clients: Mutex<HashMap<String, Value>>,
    /// 已连接的 Power BI 本地实例
    pub pbi: Mutex<Option<Value>>,
    /// 递增的对话代数，用于取消旧流
    pub chat_generation: AtomicU64,
    /// 最近一次「停止生成」请求针对的代数；>= 该代数的流在下一次读取时中止
    pub abort_generation: AtomicU64,
    /// 最近一次自诊断结果缓存
    pub last_self_check: Mutex<Option<Value>>,
    /// RULE-018: real gate for high-risk AI tool calls.
    pub tool_approval: Arc<crate::core::safe_powershell::ToolApprovalGate>,
    /// 会话 token 用量累计（conv_id -> usage）
    pub token_usage: Mutex<HashMap<String, Value>>,
    /// 云端 Power BI 登录会话（仅内存，不落盘）
    pub cloud: Mutex<Option<CloudSession>>,
    /// 飞书 / 企业微信 access token 缓存（仅内存，不落盘；key 为 app_id / corp_id）
    pub msg_tokens: Mutex<crate::core::messaging::TokenCache>,
}

/// 给客户端 builder 挂上环境变量或 Windows 系统代理。
///
/// reqwest 0.12 不读取 Windows 的 WinINET 代理设置；更新检查/安装会从
/// api.github.com 下载发布包，必须显式带上系统代理，否则在仅配置
/// HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings
/// 的机器上会直接连接失败（应用内表现为“Update check failed”）。
fn with_env_or_system_proxy(mut builder: reqwest::ClientBuilder) -> reqwest::ClientBuilder {
    let mut proxy_value = None;
    for key in [
        "HTTPS_PROXY",
        "https_proxy",
        "HTTP_PROXY",
        "http_proxy",
        "ALL_PROXY",
        "all_proxy",
    ] {
        if let Ok(v) = std::env::var(key) {
            if !v.trim().is_empty() {
                proxy_value = Some(v.trim().to_string());
                break;
            }
        }
    }
    if proxy_value.is_none() {
        #[cfg(windows)]
        {
            proxy_value = windows_system_proxy();
        }
    }
    if let Some(proxy) = proxy_value {
        if let Ok(p) = reqwest::Proxy::all(&proxy) {
            builder = builder.proxy(p);
        }
    }
    builder
}

/// 独立 HTTP 客户端（自更新等后台请求，不与聊天超时共用）。
pub fn http_client_checked(timeout_secs: u64) -> Result<reqwest::Client, String> {
    let builder = reqwest::Client::builder().timeout(std::time::Duration::from_secs(timeout_secs));
    with_env_or_system_proxy(builder)
        .build()
        .map_err(|e| e.to_string())
}

/// 大文件流式下载专用客户端：**不设总超时**。
///
/// `ClientBuilder::timeout()` 是从连接开始一直计到响应体读完的总时限；
/// 用它下载几十 MB 的安装包时，只要耗时超过时限就会在下载中途被掐断
/// （reqwest 把 body 层的超时包装成 “error decoding response body”）。
/// 这里改为连接超时 + 单次读取超时：连接建立慢、单块读取卡死仍能及时报错，
/// 而整体下载时长不受限制；中途断流由调用方带 `Range` 续传重试兜底。
pub fn http_download_client() -> Result<reqwest::Client, String> {
    let builder = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(30))
        .read_timeout(std::time::Duration::from_secs(60));
    with_env_or_system_proxy(builder)
        .build()
        .map_err(|e| e.to_string())
}

#[cfg(windows)]
fn windows_system_proxy() -> Option<String> {
    // 直接读当前用户的注册表值（与浏览器「Internet 选项」一致）。
    // 旧实现 spawn `reg query`：GUI 进程拉起控制台程序会闪一下黑框，
    // 而每次检查/下载更新都会走到这里，用户反复看到黑框。改为进程内查询。
    let value = reg_read_string(
        "Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings",
        "ProxyServer",
    )?;
    let value = value.trim().to_string();
    if value.is_empty() || value == "ProxyServer" {
        return None;
    }
    if value.contains("://") {
        Some(value)
    } else {
        Some(format!("http://{value}"))
    }
}

/// 读 `HKCU` 下某个字符串值；缺失或类型不对返回 None。
#[cfg(windows)]
fn reg_read_string(subkey: &str, name: &str) -> Option<String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ, REG_SZ,
    };

    fn wide(s: &str) -> Vec<u16> {
        std::ffi::OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    let subkey_w = wide(subkey);
    let name_w = wide(name);
    let mut key: HKEY = std::ptr::null_mut();
    // SAFETY: 两个字符串均为以 NUL 结尾的 UTF-16 缓冲区；key 只在成功时写入并被关闭。
    unsafe {
        if RegOpenKeyExW(HKEY_CURRENT_USER, subkey_w.as_ptr(), 0, KEY_READ, &mut key)
            != ERROR_SUCCESS
        {
            return None;
        }
    }
    let mut value_type: u32 = 0;
    let mut size: u32 = 0;
    // SAFETY: 传空缓冲区只查询长度，符合 RegQueryValueExW 的约定。
    unsafe {
        if RegQueryValueExW(
            key,
            name_w.as_ptr(),
            std::ptr::null(),
            &mut value_type,
            std::ptr::null_mut(),
            &mut size,
        ) != ERROR_SUCCESS
            || value_type != REG_SZ
            || size < 2
        {
            RegCloseKey(key);
            return None;
        }
    }
    // 按 u16 分配（wchar_t 宽度），保证缓冲区对 W 系列 API 正确对齐。
    let units_count = (size as usize).div_ceil(2);
    let mut buf = vec![0u16; units_count];
    // SAFETY: buf 长度来自上一步查询得到的 size，足以容纳数据。
    unsafe {
        let ok = RegQueryValueExW(
            key,
            name_w.as_ptr(),
            std::ptr::null(),
            &mut value_type,
            buf.as_mut_ptr().cast(),
            &mut size,
        ) == ERROR_SUCCESS;
        RegCloseKey(key);
        if !ok {
            return None;
        }
    }
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16(&buf[..end]).ok()
}

#[cfg(not(windows))]
fn windows_system_proxy() -> Option<String> {
    None
}

impl AppState {
    pub fn new() -> Result<Self, String> {
        let config = crate::core::config::load_config();
        let timeout = crate::core::config::get_i64(&config, "http_timeout", 600).max(1) as u64;
        // 远端 LLM 走系统代理（用户本机 7897）；NO_PROXY 补 localhost 兜底，
        // 防止代理把 PBI 本地请求也劫持（XMLA 客户端已单独 no_proxy）。
        let existing_noproxy = std::env::var("NO_PROXY").unwrap_or_default();
        if !existing_noproxy.to_lowercase().contains("localhost") {
            std::env::set_var(
                "NO_PROXY",
                if existing_noproxy.is_empty() {
                    "localhost,127.0.0.1".to_string()
                } else {
                    format!("{existing_noproxy},localhost,127.0.0.1")
                },
            );
        }
        // reqwest 0.12 默认不读取系统代理；显式构造才能在需要代理的机器上
        // （如本机 HTTPS_PROXY=127.0.0.1:7897）连通 Agnes / 远程 LLM。
        // NO_PROXY 已在上文补好 localhost，库会自动遵守。
        let mut builder =
            reqwest::Client::builder().timeout(std::time::Duration::from_secs(timeout));
        for key in [
            "HTTPS_PROXY",
            "https_proxy",
            "HTTP_PROXY",
            "http_proxy",
            "ALL_PROXY",
            "all_proxy",
        ] {
            if let Ok(v) = std::env::var(key) {
                if v.trim().is_empty() {
                    continue;
                }
                if let Ok(proxy) = reqwest::Proxy::all(v.trim()) {
                    builder = builder.proxy(proxy);
                }
                break;
            }
        }
        let http = builder.build().map_err(|e| e.to_string())?;
        Ok(Self {
            config: Mutex::new(config),
            http,
            chat_clients: Mutex::new(HashMap::new()),
            pbi: Mutex::new(None),
            chat_generation: AtomicU64::new(0),
            abort_generation: AtomicU64::new(0),
            last_self_check: Mutex::new(None),
            tool_approval: Arc::new(crate::core::safe_powershell::ToolApprovalGate::new(
                std::time::Duration::from_secs(300),
            )),
            token_usage: Mutex::new(HashMap::new()),
            cloud: Mutex::new(None),
            msg_tokens: Mutex::new(crate::core::messaging::TokenCache::new()),
        })
    }

    pub fn snapshot_config(&self) -> Config {
        self.config
            .lock()
            .map(|c| c.clone())
            .unwrap_or_else(|_| crate::core::config::defaults())
    }

    pub fn next_generation(&self) -> u64 {
        self.chat_generation.fetch_add(1, Ordering::SeqCst) + 1
    }
}
