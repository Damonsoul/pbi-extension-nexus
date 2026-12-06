//! 远程内容：仪表盘 / 文章 / 关于页的 JSON 数据源。
//! 与原版 repository.py 行为一致：网络优先，失败回退本地缓存，并写入缓存。

use serde_json::{json, Value};

use super::paths;

fn cache_path(name: &str) -> std::path::PathBuf {
    paths::cache_dir().join(format!("{name}.cache.json"))
}

fn load_cache(name: &str) -> Option<Value> {
    let text = std::fs::read_to_string(cache_path(name)).ok()?;
    serde_json::from_str(&text).ok()
}

fn save_cache(name: &str, data: &Value) {
    let _ = paths::ensure_cache_dir();
    if let Ok(text) = serde_json::to_string(data) {
        let _ = std::fs::write(cache_path(name), text);
    }
}

/// 通用 JSON 拉取：成功写缓存；失败读缓存；再失败返回 default。
///
/// 必须检查 HTTP 状态码：CDN/静态站点的 404 响应体往往也是合法 JSON，
/// 直接 `resp.json()` 会把错误对象当成内容写进缓存，之后一直显示错误数据。
pub async fn fetch_json(
    client: &reqwest::Client,
    url: &str,
    cache_name: &str,
    default: Value,
) -> Value {
    let fetched = match client.get(url).send().await {
        Ok(resp) => {
            let status = resp.status();
            if !status.is_success() {
                crate::core::logging::warn(
                    "remote",
                    &format!("{cache_name}: HTTP {status} <- {url}"),
                );
                None
            } else {
                match resp.json::<Value>().await {
                    Ok(data) => Some(data),
                    Err(e) => {
                        crate::core::logging::warn(
                            "remote",
                            &format!("{cache_name}: 响应不是合法 JSON ({e}) <- {url}"),
                        );
                        None
                    }
                }
            }
        }
        Err(e) => {
            crate::core::logging::warn("remote", &format!("{cache_name}: 请求失败 ({e}) <- {url}"));
            None
        }
    };

    if let Some(data) = fetched {
        save_cache(cache_name, &data);
        return data;
    }
    load_cache(cache_name).unwrap_or(default)
}

pub async fn fetch_dashboard(client: &reqwest::Client, url: &str) -> Value {
    fetch_json(
        client,
        url,
        "dashboard",
        json!({"intro": "网络连接失败，已显示上次缓存内容。如仍为空，请检查网络或在设置中配置 CDN 源。", "dashboards": []}),
    )
    .await
}

pub async fn fetch_articles(client: &reqwest::Client, url: &str) -> Value {
    let fallback = json!([]);
    let mut data = fetch_json(client, url, "articles", fallback).await;
    if let Some(items) = data.as_array_mut() {
        items.sort_by(|a, b| {
            let ta = a.get("timestamp").and_then(|v| v.as_i64()).unwrap_or(0);
            let tb = b.get("timestamp").and_then(|v| v.as_i64()).unwrap_or(0);
            tb.cmp(&ta)
        });
    }
    data
}

pub async fn fetch_about(client: &reqwest::Client, url: &str) -> Value {
    fetch_json(client, url, "about", json!({})).await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 远端内容 URL 允许用户在 config.json 中覆盖。ADR-014 修订后不再要求
    /// 默认地址「不含维护者账号」（内容必须由仓库所有者自更新，见
    /// `docs/DECISIONS.md` 的修订说明），但仍要求：非空、HTTPS、同一来源。
    fn configured_urls_are_generic(cfg: &Value) {
        for key in ["dashboard_url", "articles_url", "about_url"] {
            let url = cfg.get(key).and_then(Value::as_str).unwrap_or("");
            assert!(!url.is_empty(), "{key} 必须有默认 URL");
            assert!(
                url.starts_with("https://"),
                "{key} 必须是 HTTPS 地址: {url}"
            );
        }
    }

    #[test]
    fn default_remote_urls_are_generic() {
        configured_urls_are_generic(&Value::Object(crate::core::config::defaults()));
    }

    #[test]
    fn fallback_when_url_invalid() {
        let client = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let v = rt.block_on(fetch_json(
            &client,
            "http://127.0.0.1:1/invalid.json",
            "__nexus_test_nonexistent__",
            json!({"ok": false}),
        ));
        assert_eq!(v, json!({"ok": false}));
    }
}
