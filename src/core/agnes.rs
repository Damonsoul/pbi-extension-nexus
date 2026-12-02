//! Agnes AI（apihub.agnes-ai.com）REST 客户端：文本对话、图片理解与生成。
//! 与 Python agnes_client.py 使用相同端点与模型名。

use crate::core::config::Config;
use base64::Engine;
use reqwest::Client;
use serde_json::{json, Value};

const BASE_URL: &str = "https://apihub.agnes-ai.com";
const TEXT_MODEL: &str = "agnes-2.0-flash";
const IMAGE_MODEL: &str = "agnes-image-2.1-flash";

fn api_key(cfg: &Config) -> String {
    let k = cfg
        .get("agnes_api_key")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if !k.is_empty() {
        return k.to_string();
    }
    for name in ["AGNES_API_KEY", "AGNES_API_TOKEN", "APIHUB_AGNES_API_KEY"] {
        if let Ok(v) = std::env::var(name) {
            if !v.trim().is_empty() {
                return v.trim().to_string();
            }
        }
    }
    String::new()
}

pub fn is_configured(cfg: &Config) -> bool {
    !api_key(cfg).is_empty()
}

fn content_of(data: &Value) -> Result<String, String> {
    let c = data
        .get("choices")
        .and_then(|v| v.as_array())
        .and_then(|a| a.first())
        .and_then(|v| v.get("message"))
        .and_then(|v| v.get("content"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if c.is_empty() {
        Err("Agnes 返回了空内容，请重试".into())
    } else {
        Ok(c.to_string())
    }
}

async fn request(
    client: &Client,
    cfg: &Config,
    path: &str,
    payload: &Value,
    timeout_secs: u64,
) -> Result<Value, String> {
    let key = api_key(cfg);
    if key.is_empty() {
        return Err("未配置 Agnes API Key".into());
    }
    let resp = client.post(format!("{BASE_URL}{path}"))
        .header("Authorization", format!("Bearer {key}"))
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36")
        .json(payload)
        .timeout(std::time::Duration::from_secs(timeout_secs))
        .send().await.map_err(|e| format!("无法连接 Agnes API: {e}"))?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let msg = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|v| {
                v.get("error")
                    .and_then(|e| {
                        e.get("message")
                            .and_then(|m| m.as_str())
                            .map(str::to_string)
                    })
                    .or_else(|| {
                        v.get("message")
                            .and_then(|m| m.as_str())
                            .map(str::to_string)
                    })
            })
            .unwrap_or(text.clone());
        return Err(format!("Agnes API 错误 {}: {}", status.as_u16(), msg));
    }
    serde_json::from_str(&text).map_err(|_| {
        format!(
            "Agnes 返回非 JSON: {}",
            text.chars().take(300).collect::<String>()
        )
    })
}

pub async fn chat_text(
    client: &Client,
    cfg: &Config,
    prompt: &str,
    system: Option<&str>,
    timeout_secs: u64,
) -> Result<String, String> {
    let mut messages = Vec::new();
    if let Some(s) = system {
        messages.push(json!({"role": "system", "content": s}));
    }
    messages.push(json!({"role": "user", "content": prompt}));
    let payload =
        json!({"model": TEXT_MODEL, "messages": messages, "temperature": 0.7, "max_tokens": 1024});
    let data = request(client, cfg, "/v1/chat/completions", &payload, timeout_secs).await?;
    content_of(&data)
}

fn has_cjk(s: &str) -> bool {
    s.chars().any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c))
}

async fn translate_prompt(client: &Client, cfg: &Config, prompt: &str) -> String {
    if !has_cjk(prompt) {
        return prompt.to_string();
    }
    let sys = "You are a professional prompt translator. Translate the user's prompt into a concise English prompt suitable for an image/video generation model. Keep subject, scene, style, lighting, composition, camera movement, action and constraints. Output ONLY the English prompt.";
    chat_text(client, cfg, prompt, Some(sys), 60)
        .await
        .unwrap_or_else(|_| prompt.to_string())
}

pub async fn understand_image_url(
    client: &Client,
    cfg: &Config,
    url: &str,
    question: &str,
    timeout_secs: u64,
) -> Result<String, String> {
    if url.trim().is_empty() {
        return Err("未提供图片 URL".into());
    }
    let messages = json!([{"role": "user", "content": [
        {"type": "text", "text": question},
        {"type": "image_url", "image_url": {"url": url}}
    ]}]);
    let payload =
        json!({"model": TEXT_MODEL, "messages": messages, "temperature": 0.4, "max_tokens": 1024});
    let mut last = String::new();
    for attempt in 0..2 {
        match request(client, cfg, "/v1/chat/completions", &payload, timeout_secs)
            .await
            .and_then(|d| content_of(&d))
        {
            Ok(c) => return Ok(c),
            Err(e) => {
                if attempt == 1 || !is_transient(&e) {
                    return Err(e);
                }
                last = e;
                tokio::time::sleep(std::time::Duration::from_millis(1500 * 2u64.pow(attempt)))
                    .await;
            }
        }
    }
    Err(last)
}

fn is_transient(e: &str) -> bool {
    [
        "504",
        "503",
        "502",
        "Gateway",
        "网关",
        "超时",
        "Timeout",
        "timed out",
        "空内容",
        "Connection",
        "reset",
    ]
    .iter()
    .any(|k| e.contains(k))
}

fn mime_for(path: &str) -> &'static str {
    match path
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        _ => "image/jpeg",
    }
}

pub async fn understand_local_image(
    client: &Client,
    cfg: &Config,
    path: &str,
    question: &str,
) -> Result<String, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("读取图片失败: {e}"))?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let data_url = format!("data:{};base64,{}", mime_for(path), b64);
    understand_image_url(client, cfg, &data_url, question, 25).await
}

pub async fn generate_image(
    client: &Client,
    cfg: &Config,
    prompt: &str,
    reference: Option<&str>,
    size: &str,
) -> Result<String, String> {
    if prompt.trim().is_empty() {
        return Err("未提供图片提示词".into());
    }
    let prompt_en = translate_prompt(client, cfg, prompt).await;
    let mut extra = json!({"response_format": "url"});
    if let Some(r) = reference.filter(|s| !s.is_empty()) {
        extra["image"] = json!([r]);
    }
    let mut payload = json!({"model": IMAGE_MODEL, "prompt": prompt_en, "extra_body": extra});
    if !size.is_empty() {
        payload["size"] = json!(size);
    }
    let data = request(client, cfg, "/v1/images/generations", &payload, 120).await?;
    let mut urls = Vec::new();
    if let Some(items) = data.get("data").and_then(|v| v.as_array()) {
        for item in items {
            if let Some(u) = item
                .get("url")
                .and_then(|v| v.as_str())
                .or_else(|| item.get("b64_json").and_then(|v| v.as_str()))
            {
                urls.push(u.to_string());
            }
        }
    }
    if urls.is_empty() {
        if let Some(u) = data.get("url").and_then(|v| v.as_str()) {
            urls.push(u.to_string());
        }
    }
    if urls.is_empty() {
        return Ok(format!(
            "【Agnes 图片生成完成，但未解析到 URL】{}",
            serde_json::to_string(&data)
                .unwrap_or_default()
                .chars()
                .take(300)
                .collect::<String>()
        ));
    }
    Ok(format!("生成的图片：\n{}", urls.join("\n")))
}

pub async fn test(client: &Client, cfg: &Config) -> Result<Value, String> {
    if !is_configured(cfg) {
        return Ok(json!({"success": false, "message": "未配置 Agnes API Key"}));
    }
    // 探针只验证 Key 与端点连通性，不带具体模型：模型会随 Agnes 迭代下线
    // （agnes-2.0-flash 已不可用），GET /v1/models 永远有效且不消耗推理额度。
    let key = api_key(cfg);
    let resp = client
        .get(format!("{BASE_URL}/v1/models"))
        .header("Authorization", format!("Bearer {key}"))
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await;
    match resp {
        Ok(r) if r.status().is_success() => {
            let count = r
                .json::<Value>()
                .await
                .ok()
                .and_then(|v| v.get("data").and_then(|d| d.as_array()).map(|a| a.len()))
                .unwrap_or(0);
            Ok(json!({"success": true, "message": format!("密钥有效，可用模型 {count} 个")}))
        }
        Ok(r) => {
            let status = r.status().as_u16();
            let body = r.text().await.unwrap_or_default();
            let msg = serde_json::from_str::<Value>(&body)
                .ok()
                .and_then(|v| {
                    v.get("error")
                        .and_then(|e| e.get("message"))
                        .and_then(|m| m.as_str())
                        .map(str::to_string)
                        .or_else(|| {
                            v.get("message")
                                .and_then(|m| m.as_str())
                                .map(str::to_string)
                        })
                })
                .unwrap_or(body.chars().take(200).collect::<String>());
            Ok(json!({"success": false, "message": format!("Agnes API 错误 {status}: {msg}")}))
        }
        Err(e) => Ok(json!({"success": false, "message": format!("无法连接 Agnes API: {e}")})),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cjk_detection() {
        assert!(has_cjk("中文提示词"));
        assert!(!has_cjk("a cat"));
    }
}
