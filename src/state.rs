//! 应用共享状态：配置缓存、HTTP 客户端、PBI 连接、流式对话控制。

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use serde_json::Value;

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
}

/// 独立 HTTP 客户端（自更新等后台请求，不与聊天超时共用）。
pub fn http_client_checked(timeout_secs: u64) -> Result<reqwest::Client, String> {
    // reqwest 0.12 不读取 Windows 的 WinINET 代理设置；更新检查/安装会从
    // api.github.com 下载发布包，必须显式带上系统代理，否则在仅配置
    // HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings
    // 的机器上会直接连接失败（应用内表现为“Update check failed”）。
    let mut builder =
        reqwest::Client::builder().timeout(std::time::Duration::from_secs(timeout_secs));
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
    builder.build().map_err(|e| e.to_string())
}

#[cfg(windows)]
fn windows_system_proxy() -> Option<String> {
    // WinINET 的 InternetGetProxyInfoW 在部分 Windows SDK 里导出名不稳定，
    // 统一从注册表读取当前用户的代理设置（与浏览器「Internet 选项」一致）。
    use std::process::Command;

    let output = Command::new("reg")
        .args([
            "query",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings",
            "/v",
            "ProxyServer",
        ])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let value = text.split_whitespace().last()?.trim().to_string();
    if value.is_empty() || value == "ProxyServer" {
        return None;
    }
    if value.contains("://") {
        Some(value)
    } else {
        Some(format!("http://{value}"))
    }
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
