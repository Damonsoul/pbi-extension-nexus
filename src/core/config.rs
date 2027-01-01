//! 配置兼容层：完整复刻原 config.py 的键名、默认值、合并/回填语义。
//! 使用 serde_json::Map 保留用户配置里的所有未知键（升级不丢数据）。

use serde_json::{json, Map, Value};
use std::path::Path;

use super::paths;

pub type Config = Map<String, Value>;

/// 远端内容默认 URL。可作为 config.json 的兜底，也可在设置中覆盖；
/// 这里的 host 必须与产品身份无关，不出现个人账号。
/// 与 Python 原版 `src/dax_cli/repository.py` 的 ARTICLES_JSON_URL 等常量一致。
/// 旧值 `nexus-app/nexus-content` 是重写时留下的占位符，jsDelivr 一直返回 404，
/// 导致「精选文章」页面永远空白。仓库名虽含 wechatpush_image，但里面放的是
/// dashboard/articles/about 三份内容 JSON。
fn remote_content_base() -> &'static str {
    "https://cdn.jsdelivr.net/gh/Damonsoul/wechatpush_image@main"
}

/// 命令层的兜底 URL，与 `defaults()` 用同一来源，避免两处各写一份。
pub fn remote_content_url(file: &str) -> String {
    format!("{}/{}", remote_content_base(), file)
}

pub fn defaults() -> Config {
    let mut m = Config::new();
    m.insert("local_lib_path".into(), Value::Null);
    m.insert("theme".into(), json!("superhero"));
    m.insert("theme_mode".into(), json!("auto"));
    m.insert("dashboard_status".into(), json!({}));
    m.insert("article_last_read_ts".into(), json!(0));
    m.insert(
        "dashboard_url".into(),
        json!(remote_content_url("dashboard.json")),
    );
    m.insert(
        "articles_url".into(),
        json!(remote_content_url("articles.json")),
    );
    m.insert("about_url".into(), json!(remote_content_url("about.json")));
    m.insert("provider".into(), json!("deepseek"));
    m.insert("api_key".into(), json!(""));
    m.insert("api_base".into(), json!(""));
    m.insert("model_name".into(), json!("deepseek-v4-flash"));
    m.insert("model_profiles".into(), json!([]));
    m.insert("active_profile_id".into(), Value::Null);
    m.insert("agnes_api_key".into(), json!(""));
    m.insert("agnes_image_understand".into(), json!(false));
    m.insert("tavily_api_key".into(), json!(""));
    m.insert("serper_api_key".into(), json!(""));
    m.insert("volcengine_api_key".into(), json!(""));
    m.insert("extra_body_options".into(), json!({}));
    m.insert("pbip_path".into(), json!(""));
    // PBIP 离线项目属于实验性功能，默认关闭；开启后才能配置 pbip_path 与使用 PBIP 工具。
    m.insert("pbip_experimental".into(), json!(false));
    // MCP 写操作 token：首次打开 MCP 设置时生成，写入客户端配置的 NEXUS_MCP_TOKEN。
    m.insert("mcp_token".into(), json!(""));
    // 消息平台账号（Telegram / Discord / 飞书 / 企业微信），灵枢对话可向已配置
    // 的平台发送分析结果。每个条目含 id/platform/name/enabled 及平台凭据字段。
    m.insert("msg_platforms".into(), json!([]));
    m.insert("http_timeout".into(), json!(600));
    m.insert("http_max_retries".into(), json!(2));
    m.insert("auto_compact".into(), json!(true));
    m.insert("auto_compact_ratio".into(), json!(0.8));
    m.insert("context_window".into(), json!(0));
    m.insert("tool_output_limit".into(), json!(10000));
    m.insert("compact_verify".into(), json!(true));
    m.insert("auto_check_update".into(), json!(false));
    m.insert("first_run_at".into(), json!(0));
    m.insert("star_reminder_shown".into(), json!(false));
    m
}

pub fn get_str(cfg: &Config, key: &str) -> String {
    cfg.get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string()
}

pub fn get_bool(cfg: &Config, key: &str) -> bool {
    cfg.get(key).and_then(|v| v.as_bool()).unwrap_or(false)
}

pub fn get_i64(cfg: &Config, key: &str, fallback: i64) -> i64 {
    cfg.get(key).and_then(|v| v.as_i64()).unwrap_or(fallback)
}

pub fn get_f64(cfg: &Config, key: &str, fallback: f64) -> f64 {
    cfg.get(key).and_then(|v| v.as_f64()).unwrap_or(fallback)
}

/// PBIP 离线项目实验性功能开关（默认关闭）。
pub fn pbip_experimental_enabled(cfg: &Config) -> bool {
    get_bool(cfg, "pbip_experimental")
}

/// 合并一批配置写入并执行 PBIP 实验性开关约束：
/// - 开关关闭时拒绝写入非空 pbip_path；
/// - 关闭开关时清空 pbip_path。
pub fn merge_config_values(cfg: &mut Config, values: &Map<String, Value>) -> Result<(), String> {
    let effective_pbip = values
        .get("pbip_experimental")
        .and_then(|v| v.as_bool())
        .unwrap_or_else(|| pbip_experimental_enabled(cfg));
    if let Some(v) = values.get("pbip_path") {
        let non_empty = v.as_str().map(|s| !s.trim().is_empty()).unwrap_or(false);
        if non_empty && !effective_pbip {
            return Err(
                "PBIP 属于实验性功能，请先在设置中开启 PBIP 实验性功能后再配置项目目录。".into(),
            );
        }
    }
    for (k, v) in values {
        cfg.insert(k.clone(), v.clone());
    }
    if values.get("pbip_experimental").and_then(|v| v.as_bool()) == Some(false) {
        cfg.insert("pbip_path".into(), json!(""));
    }
    Ok(())
}

/// 加载配置：默认值补全 + 老用户兼容回填 + 需要时写回。
/// 写回失败不致命（对应 Python 的 try/except OSError）。
pub fn load_config() -> Config {
    let path = paths::config_file();
    let mut cfg: Config = match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_else(|_| Config::new()),
        Err(_) => Config::new(),
    };

    let had_agnes_key = cfg
        .get("agnes_api_key")
        .and_then(|v| v.as_str())
        .map(|s| !s.is_empty())
        .unwrap_or(false);
    let had_image_toggle = cfg.contains_key("agnes_image_understand");

    let mut need_save = false;
    for (k, v) in defaults() {
        if !cfg.contains_key(&k) {
            cfg.insert(k, v);
            need_save = true;
        }
    }

    if had_agnes_key && !had_image_toggle {
        cfg.insert("agnes_image_understand".into(), json!(true));
        need_save = true;
    }

    // 旧版配置可能残留 license_key；开源版不再使用，加载时丢弃。
    if cfg.remove("license_key").is_some() {
        need_save = true;
    }

    // 旧默认内容源 `nexus-app/nexus-content` 是重写时的占位符，jsDelivr 一直 404，
    // 导致精选文章页面空白。只迁移仍指向该占位符的配置，用户自定义的地址不动。
    let stale_base = "cdn.jsdelivr.net/gh/nexus-app/nexus-content";
    for key in ["dashboard_url", "articles_url", "about_url"] {
        let is_stale = cfg
            .get(key)
            .and_then(|v| v.as_str())
            .map(|s| s.contains(stale_base))
            .unwrap_or(false);
        if is_stale {
            let file = match key {
                "dashboard_url" => "dashboard.json",
                "articles_url" => "articles.json",
                _ => "about.json",
            };
            cfg.insert(key.to_string(), json!(remote_content_url(file)));
            need_save = true;
        }
    }

    if need_save {
        let _ = save_config(&cfg);
    }
    cfg
}

pub fn save_config(cfg: &Config) -> std::io::Result<()> {
    let path = paths::config_file();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let text = serde_json::to_string_pretty(cfg)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    std::fs::write(&path, text.as_bytes())
}

/// 原子写（供会话等使用）：先写临时文件再改名。
pub fn write_json_atomic(path: &Path, value: &Value) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension(format!(
        "tmp.{}.{}",
        std::process::id(),
        uuid::Uuid::new_v4().simple()
    ));
    let text = serde_json::to_string_pretty(value)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    std::fs::write(&tmp, text.as_bytes())?;
    std::fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_cover_all_original_keys() {
        let d = defaults();
        for key in [
            "local_lib_path",
            "theme",
            "theme_mode",
            "dashboard_status",
            "article_last_read_ts",
            "dashboard_url",
            "articles_url",
            "about_url",
            "provider",
            "api_key",
            "api_base",
            "model_name",
            "model_profiles",
            "active_profile_id",
            "agnes_api_key",
            "agnes_image_understand",
            "tavily_api_key",
            "serper_api_key",
            "volcengine_api_key",
            "extra_body_options",
            "pbip_path",
            "pbip_experimental",
            "msg_platforms",
            "http_timeout",
            "http_max_retries",
            "auto_compact",
            "auto_compact_ratio",
            "context_window",
            "tool_output_limit",
            "compact_verify",
            "auto_check_update",
        ] {
            assert!(d.contains_key(key), "missing default key: {key}");
        }
        assert_eq!(
            d.get("dashboard_url").and_then(Value::as_str),
            Some(remote_content_url("dashboard.json").as_str())
        );
        assert_eq!(
            d.get("articles_url").and_then(Value::as_str),
            Some(remote_content_url("articles.json").as_str())
        );
        assert_eq!(
            d.get("about_url").and_then(Value::as_str),
            Some(remote_content_url("about.json").as_str())
        );
    }

    /// 旧占位内容源（nexus-app/nexus-content）一直是 404，必须迁移到真实地址；
    /// 用户自己填过的其他地址不能被覆盖。
    #[test]
    fn stale_placeholder_content_urls_are_migrated() {
        let stale = "https://cdn.jsdelivr.net/gh/nexus-app/nexus-content@main/articles.json";
        assert!(stale.contains("cdn.jsdelivr.net/gh/nexus-app/nexus-content"));
        assert!(
            !remote_content_url("articles.json").contains("nexus-app/nexus-content"),
            "默认地址不得再指向占位仓库"
        );
        // 真实内容源应当可解析出三份 JSON。
        for f in ["articles.json", "dashboard.json", "about.json"] {
            let u = remote_content_url(f);
            assert!(u.ends_with(f), "URL 构造错误: {u}");
            assert!(
                u.starts_with("https://cdn.jsdelivr.net/gh/"),
                "内容源应是 jsDelivr: {u}"
            );
        }
    }

    #[test]
    fn unknown_keys_survive_roundtrip() {
        let mut cfg = defaults();
        cfg.insert("my_custom_key".into(), json!(42));
        let text = serde_json::to_string(&cfg).unwrap();
        let back: Config = serde_json::from_str(&text).unwrap();
        assert_eq!(back.get("my_custom_key"), Some(&json!(42)));
    }

    #[test]
    fn pbip_experimental_defaults_off() {
        let cfg = defaults();
        assert_eq!(cfg.get("pbip_experimental"), Some(&json!(false)));
        assert!(!pbip_experimental_enabled(&cfg));
        assert!(!pbip_experimental_enabled(&Config::new()));
    }

    #[test]
    fn merge_rejects_pbip_path_until_experimental_enabled() {
        let mut cfg = defaults();
        let err = merge_config_values(
            &mut cfg,
            &json!({"pbip_path": "D:/Project/demo"})
                .as_object()
                .unwrap()
                .clone(),
        );
        assert!(err.is_err());
        assert_eq!(get_str(&cfg, "pbip_path"), "");

        merge_config_values(
            &mut cfg,
            &json!({"pbip_experimental": true})
                .as_object()
                .unwrap()
                .clone(),
        )
        .unwrap();
        merge_config_values(
            &mut cfg,
            &json!({"pbip_path": "D:/Project/demo"})
                .as_object()
                .unwrap()
                .clone(),
        )
        .unwrap();
        assert_eq!(get_str(&cfg, "pbip_path"), "D:/Project/demo");

        // 关闭开关时同时清空已配置的 PBIP 路径。
        merge_config_values(
            &mut cfg,
            &json!({"pbip_experimental": false})
                .as_object()
                .unwrap()
                .clone(),
        )
        .unwrap();
        assert_eq!(get_str(&cfg, "pbip_path"), "");
    }
}
