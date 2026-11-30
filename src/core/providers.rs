//! 供应商元数据与本地校验 / 模型列举辅助层。
//!
//! 移植自 `src/dax_cli/providers.py`。Rust 侧不再依赖 chatlas：本模块只负责
//! 元数据、本地参数校验与 OpenAI 兼容 `/v1/models` 的 GET 请求；真正的对话
//! 请求由 `chat_stream` 负责。所有「官方 API 地址」均由调用方通过 api_base 提供，
//! 本模块不会硬编码 OpenAI 官方 URL。
//!
//! 注意：本文件不打印、不记录、不解码任何 api_key。

use reqwest::Client;
use serde_json::{json, Map, Value};

/// 与 Python `PROVIDER_META` 一一对应的静态供应商表。
/// `default_base` 对应 Python 表中的 `supports_base_default`（仅本地/托管端点有值）。
#[derive(Clone, Copy)]
struct ProviderMeta {
    id: &'static str,
    label: &'static str,
    needs_key: bool,
    needs_base: bool,
    default_model: &'static str,
    supports_list: bool,
    key_env: &'static str,
    note: &'static str,
    default_base: Option<&'static str>,
}

const PROVIDER_META: &[ProviderMeta] = &[
    ProviderMeta {
        id: "openai",
        label: "OpenAI",
        needs_key: true,
        needs_base: true,
        default_model: "gpt-4o",
        supports_list: true,
        key_env: "OPENAI_API_KEY",
        note: "OpenAI 官方 API，或任意 OpenAI 兼容网关。",
        default_base: None,
    },
    ProviderMeta {
        id: "anthropic",
        label: "Anthropic",
        needs_key: true,
        needs_base: true,
        default_model: "claude-3-5-sonnet-latest",
        supports_list: true,
        key_env: "ANTHROPIC_API_KEY",
        note: "Claude 系列模型。",
        default_base: None,
    },
    ProviderMeta {
        id: "claude",
        label: "Claude",
        needs_key: true,
        needs_base: true,
        default_model: "claude-3-5-sonnet-latest",
        supports_list: true,
        key_env: "ANTHROPIC_API_KEY",
        note: "anthropic 的别名，二选一即可。",
        default_base: None,
    },
    ProviderMeta {
        id: "deep-seek",
        label: "DeepSeek",
        needs_key: true,
        needs_base: true,
        default_model: "deepseek-chat",
        supports_list: true,
        key_env: "DEEPSEEK_API_KEY",
        note: "DeepSeek 官方 API（OpenAI 兼容）。",
        default_base: None,
    },
    ProviderMeta {
        id: "google",
        label: "Google",
        needs_key: true,
        needs_base: true,
        default_model: "gemini-1.5-pro",
        supports_list: true,
        key_env: "GOOGLE_API_KEY",
        note: "Gemini 系列模型。",
        default_base: None,
    },
    ProviderMeta {
        id: "ollama",
        label: "Ollama",
        needs_key: false,
        needs_base: true,
        default_model: "llama3",
        supports_list: true,
        key_env: "无（本地无需密钥）",
        note: "本地运行的 Ollama，默认地址 http://localhost:11434。",
        default_base: Some("http://localhost:11434"),
    },
    ProviderMeta {
        id: "lmstudio",
        label: "LM Studio",
        needs_key: false,
        needs_base: true,
        default_model: "local-model",
        supports_list: true,
        key_env: "无（本地无需密钥）",
        note: "本地运行的 LM Studio，默认地址 http://localhost:1234。",
        default_base: Some("http://localhost:1234"),
    },
    ProviderMeta {
        id: "groq",
        label: "Groq",
        needs_key: true,
        needs_base: true,
        default_model: "llama-3.1-8b-instant",
        supports_list: true,
        key_env: "GROQ_API_KEY",
        note: "Groq 高速推理。",
        default_base: None,
    },
    ProviderMeta {
        id: "mistral",
        label: "Mistral",
        needs_key: true,
        needs_base: true,
        default_model: "mistral-large-latest",
        supports_list: true,
        key_env: "MISTRAL_API_KEY",
        note: "Mistral AI 官方 API。",
        default_base: None,
    },
    ProviderMeta {
        id: "open-router",
        label: "OpenRouter",
        needs_key: true,
        needs_base: true,
        default_model: "openai/gpt-4o",
        supports_list: true,
        key_env: "OPENROUTER_API_KEY",
        note: "聚合多家模型的统一网关。",
        default_base: None,
    },
    ProviderMeta {
        id: "perplexity",
        label: "Perplexity",
        needs_key: true,
        needs_base: true,
        default_model: "sonar",
        supports_list: false,
        key_env: "PERPLEXITY_API_KEY",
        note: "带联网检索的对话模型（暂不支持在线列举模型）。",
        default_base: None,
    },
    ProviderMeta {
        id: "github",
        label: "GitHub Models",
        needs_key: true,
        needs_base: true,
        default_model: "gpt-4o",
        supports_list: true,
        key_env: "GITHUB_TOKEN",
        note: "使用 GitHub Token 调用 GitHub Models。",
        default_base: Some("https://models.github.ai/inference/"),
    },
    ProviderMeta {
        id: "azure-openai",
        label: "Azure OpenAI",
        needs_key: true,
        needs_base: true,
        default_model: "gpt-4o",
        supports_list: true,
        key_env: "AZURE_OPENAI_API_KEY",
        note: "Azure 托管的 OpenAI，需填写资源端点。",
        default_base: None,
    },
    ProviderMeta {
        id: "azure-openai-completions",
        label: "Azure OpenAI Completions",
        needs_key: true,
        needs_base: true,
        default_model: "gpt-4o",
        supports_list: true,
        key_env: "AZURE_OPENAI_API_KEY",
        note: "Azure OpenAI 的 Completions 接口。",
        default_base: None,
    },
    ProviderMeta {
        id: "openai-completions",
        label: "OpenAI Compatible",
        needs_key: true,
        needs_base: true,
        default_model: "",
        supports_list: true,
        key_env: "自定义",
        note: "任意兼容 OpenAI /v1 协议的网关，需填写 API 地址与模型名。",
        default_base: None,
    },
    ProviderMeta {
        id: "vertex",
        label: "Google Vertex AI",
        needs_key: true,
        needs_base: true,
        default_model: "gemini-1.5-pro",
        supports_list: true,
        key_env: "GOOGLE_API_KEY",
        note: "Google Cloud Vertex AI 上的 Gemini。",
        default_base: None,
    },
    ProviderMeta {
        id: "bedrock-anthropic",
        label: "AWS Bedrock",
        needs_key: false,
        needs_base: false,
        default_model: "anthropic.claude-3-5-sonnet-20241022-v2:0",
        supports_list: true,
        key_env: "AWS 凭证",
        note: "使用 AWS 访问密钥/区域，无需 api_key。",
        default_base: None,
    },
    ProviderMeta {
        id: "cloudflare",
        label: "Cloudflare Workers AI",
        needs_key: true,
        needs_base: false,
        default_model: "@cf/meta/llama-3.1-8b-instruct",
        supports_list: false,
        key_env: "CLOUDFLARE_API_TOKEN",
        note: "Cloudflare 账户 ID + API Token（暂不支持在线列举模型）。",
        default_base: None,
    },
    ProviderMeta {
        id: "databricks",
        label: "Databricks",
        needs_key: false,
        needs_base: false,
        default_model: "",
        supports_list: false,
        key_env: "Databricks 工作区",
        note: "通过 Databricks 工作区客户端连接（暂不支持在线列举模型）。",
        default_base: None,
    },
    ProviderMeta {
        id: "hugging-face",
        label: "Hugging Face",
        needs_key: true,
        needs_base: true,
        default_model: "meta-llama/Llama-3.1-8B-Instruct",
        supports_list: true,
        key_env: "HF_TOKEN",
        note: "Hugging Face 推理端点。",
        default_base: None,
    },
    ProviderMeta {
        id: "portkey",
        label: "Portkey",
        needs_key: true,
        needs_base: false,
        default_model: "",
        supports_list: false,
        key_env: "PORTKEY_API_KEY",
        note: "Portkey AI 网关（暂不支持在线列举模型）。",
        default_base: None,
    },
    ProviderMeta {
        id: "posit",
        label: "Posit",
        needs_key: false,
        needs_base: false,
        default_model: "",
        supports_list: true,
        key_env: "Posit 凭证",
        note: "使用 Posit 统一身份凭证。",
        default_base: None,
    },
    ProviderMeta {
        id: "snowflake",
        label: "Snowflake Cortex",
        needs_key: false,
        needs_base: false,
        default_model: "",
        supports_list: false,
        key_env: "Snowflake 账户",
        note: "使用 Snowflake 账户/用户/密码（暂不支持在线列举模型）。",
        default_base: None,
    },
];

/// 历史配置里的 provider 别名 → 规范 key（对应 Python `LEGACY_ALIASES`）。
///
/// 这里刻意不把 `claude` 映射到 `anthropic`：`claude` 在本表中是一等供应商，
/// 归一化后反而会丢失它自己的 label/note。默认配置里的 `deepseek` 必须映射到
/// `deep-seek`，否则本地校验会把默认配置判成未知供应商。
pub fn normalize_provider(provider: &str) -> String {
    match provider.trim() {
        "custom" => "openai-completions".to_string(),
        "deepseek" => "deep-seek".to_string(),
        "lm-studio" => "lmstudio".to_string(),
        other => other.to_string(),
    }
}

fn find_meta(provider: &str) -> Option<&'static ProviderMeta> {
    let key = normalize_provider(provider);
    PROVIDER_META.iter().find(|m| m.id == key.as_str())
}

fn provider_ids() -> Vec<&'static str> {
    PROVIDER_META.iter().map(|m| m.id).collect()
}

fn meta_value(m: &ProviderMeta) -> Value {
    let mut obj = Map::new();
    obj.insert("label".into(), json!(m.label));
    obj.insert("needs_key".into(), json!(m.needs_key));
    obj.insert("needs_base".into(), json!(m.needs_base));
    obj.insert("default_model".into(), json!(m.default_model));
    obj.insert("supports_list".into(), json!(m.supports_list));
    obj.insert("key_env".into(), json!(m.key_env));
    obj.insert("note".into(), json!(m.note));
    if let Some(base) = m.default_base {
        obj.insert("default_base".into(), json!(base));
    }
    Value::Object(obj)
}

/// 完整的 PROVIDER_META（对象：provider id → 元数据）。
/// 只有带本地/托管默认地址的供应商才有 `default_base` 字段。
pub fn provider_meta() -> Value {
    let mut obj = Map::new();
    for m in PROVIDER_META {
        obj.insert(m.id.to_string(), meta_value(m));
    }
    Value::Object(obj)
}

/// 前端下拉框使用的供应商数组：
/// `[{id,label,default_model,needs_key,needs_base,supports_list,note}]`
pub fn provider_list() -> Value {
    json!({
        "success": true,
        "providers": PROVIDER_META
            .iter()
            .map(|m| {
                json!({
                    // 前端 JS 以 key 为主键（core.js getProviderMeta / 下拉框 value）。
                    "key": m.id,
                    "id": m.id,
                    "label": m.label,
                    "default_model": m.default_model,
                    "needs_key": m.needs_key,
                    "needs_base": m.needs_base,
                    "supports_list": m.supports_list,
                    "note": m.note,
                })
            })
            .collect::<Vec<_>>(),
    })
}

/// 供应商的本地默认端点（Ollama / LM Studio / GitHub Models）。
pub fn default_base(provider: &str) -> Option<String> {
    find_meta(provider)
        .and_then(|m| m.default_base)
        .map(str::to_string)
}

/// api_base 优先；为空才回退到 default_base；都没有则空串。
/// 不会为 OpenAI 等供应商硬编码官方 URL。
pub fn resolve_endpoint(provider: &str, api_base: &str) -> String {
    let base = api_base.trim();
    if !base.is_empty() {
        return base.to_string();
    }
    default_base(provider).unwrap_or_default()
}

/// 拼出 OpenAI 兼容的模型列举地址，避免 `/v1` 重复与双斜杠。
fn models_url(endpoint: &str) -> String {
    let base = endpoint.trim_end_matches('/');
    if base.ends_with("/v1") {
        format!("{base}/models")
    } else {
        format!("{base}/v1/models")
    }
}

fn key_notice(m: &ProviderMeta) -> String {
    let env = if m.key_env.is_empty() {
        "API Key"
    } else {
        m.key_env
    };
    format!("该供应商需要 API 密钥（{env}）。")
}

fn unknown_provider(provider: &str) -> String {
    format!(
        "未知供应商 '{}'。可用供应商: {}。",
        provider,
        provider_ids().join(", ")
    )
}

/// 只做本地检查：不发起任何网络请求、不解码密钥。
pub fn validate_provider(
    provider: &str,
    api_key: &str,
    api_base: &str,
    model: &str,
) -> Result<Value, String> {
    let m = find_meta(provider).ok_or_else(|| unknown_provider(provider))?;
    if m.needs_key && api_key.trim().is_empty() {
        return Err(key_notice(m));
    }
    if model.trim().is_empty() {
        return Err("模型名不能为空，请填写模型名或先列举可用模型。".to_string());
    }
    Ok(json!({
        "valid": true,
        "provider": m.id,
        "endpoint": resolve_endpoint(m.id, api_base),
        "model": model.trim(),
        "warnings": [],
    }))
}

/// 通过传入的 reqwest 客户端列举模型：`GET {endpoint}/v1/models`。
/// 仅访问 supports_list 的供应商；perplexity 等不支持者直接返回中文错误。
/// 不调用外部 API 的逻辑在测试中不触发（测试只覆盖拒绝分支）。
/// Python 形状：{success, models:[{id,name,owned_by,created_at}], message}。
/// 失败时不抛错（前端按 r.success 分支展示 message），统一 Ok 返回。
pub async fn list_models(
    client: &Client,
    provider: &str,
    api_key: &str,
    api_base: &str,
) -> Result<Value, String> {
    let key = normalize_provider(provider);
    let m = match find_meta(&key) {
        Some(m) => m,
        None => {
            return Ok(
                json!({"success": false, "models": [], "message": format!("未知供应商: {provider}")}),
            );
        }
    };
    if !m.supports_list {
        return Ok(json!({
            "success": false, "models": [],
            "message": format!("供应商 '{}' 暂不支持在线列举模型，请手动填写模型名。", m.label),
        }));
    }
    if m.needs_key && api_key.trim().is_empty() {
        return Ok(json!({"success": false, "models": [], "message": key_notice(m)}));
    }
    let endpoint = resolve_endpoint(m.id, api_base);
    if endpoint.is_empty() {
        return Ok(json!({
            "success": false, "models": [],
            "message": "未配置 API 地址（api_base），请在「系统设置」中填写服务地址。",
        }));
    }

    let url = models_url(&endpoint);
    let mut req = client.get(&url);
    // 本地供应商无需密钥时不添加 Authorization 头。
    if m.needs_key && !api_key.trim().is_empty() {
        req = req.header("Authorization", format!("Bearer {}", api_key.trim()));
    }

    let resp = match req.send().await {
        Ok(r) => r,
        Err(e) => {
            return Ok(
                json!({"success": false, "models": [], "message": format!("获取模型列表失败: {e}")}),
            );
        }
    };
    if !resp.status().is_success() {
        let status = resp.status();
        return Ok(
            json!({"success": false, "models": [], "message": format!("获取模型列表失败: HTTP {status}")}),
        );
    }
    let data: Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => {
            return Ok(
                json!({"success": false, "models": [], "message": format!("解析模型列表失败: {e}")}),
            );
        }
    };

    let mut models = Vec::new();
    if let Some(items) = data.get("data").and_then(|v| v.as_array()) {
        for item in items {
            let id = item.get("id").and_then(|v| v.as_str()).unwrap_or("");
            if id.is_empty() {
                continue;
            }
            models.push(json!({
                "id": id,
                "name": item.get("name").and_then(|v| v.as_str()).unwrap_or(id),
                "owned_by": item.get("owned_by").cloned().unwrap_or(Value::Null),
                "created_at": item.get("created").map(|c| c.to_string()).unwrap_or_default(),
            }));
        }
    }
    let n = models.len();
    Ok(json!({"success": true, "models": models, "message": format!("成功获取 {n} 个模型。")}))
}

/// 供 `chat_stream` 使用的请求参数：返回 `{endpoint,model,headers}`。
/// headers 只在供应商需要且确实提供了密钥时包含 `Authorization`。
pub fn build_client_args(
    provider: &str,
    api_key: &str,
    api_base: &str,
    model: &str,
) -> Result<Value, String> {
    // 复用 validate_provider 的本地规则，避免两处校验漂移。
    validate_provider(provider, api_key, api_base, model)?;
    let m = find_meta(provider).expect("validate_provider 已确认 provider 合法");

    let mut headers = Map::new();
    if m.needs_key && !api_key.trim().is_empty() {
        headers.insert(
            "Authorization".to_string(),
            json!(format!("Bearer {}", api_key.trim())),
        );
    }
    Ok(json!({
        "endpoint": resolve_endpoint(m.id, api_base),
        "model": model.trim(),
        "headers": Value::Object(headers),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provider_meta_has_all_documented_fields() {
        let meta = provider_meta();
        let obj = meta.as_object().expect("provider_meta 必须是对象");
        for id in [
            "openai",
            "anthropic",
            "claude",
            "deep-seek",
            "google",
            "ollama",
            "lmstudio",
            "groq",
            "mistral",
            "open-router",
            "perplexity",
            "github",
            "azure-openai",
        ] {
            let p = obj.get(id).unwrap_or_else(|| panic!("缺少供应商 {id}"));
            assert!(
                p.get("label").and_then(Value::as_str).is_some(),
                "{id}.label"
            );
            assert!(
                p.get("needs_key").and_then(Value::as_bool).is_some(),
                "{id}.needs_key"
            );
            assert!(
                p.get("needs_base").and_then(Value::as_bool).is_some(),
                "{id}.needs_base"
            );
            assert!(
                p.get("default_model").and_then(Value::as_str).is_some(),
                "{id}.default_model"
            );
            assert!(
                p.get("supports_list").and_then(Value::as_bool).is_some(),
                "{id}.supports_list"
            );
            assert!(
                p.get("key_env").and_then(Value::as_str).is_some(),
                "{id}.key_env"
            );
            assert!(p.get("note").and_then(Value::as_str).is_some(), "{id}.note");
        }
        assert_eq!(
            obj["ollama"]["default_base"],
            json!("http://localhost:11434")
        );
        assert_eq!(
            obj["lmstudio"]["default_base"],
            json!("http://localhost:1234")
        );
        assert_eq!(
            obj["github"]["default_base"],
            json!("https://models.github.ai/inference/")
        );
        assert!(!obj["openai"]
            .as_object()
            .unwrap()
            .contains_key("default_base"));
        assert_eq!(obj["openai"]["key_env"], json!("OPENAI_API_KEY"));
    }

    #[test]
    fn provider_list_covers_key_providers() {
        let list = provider_list();
        let arr = list["providers"]
            .as_array()
            .expect("provider_list 必须含 providers 数组");
        let ids: Vec<&str> = arr
            .iter()
            .map(|v| v["id"].as_str().expect("每项都要有 id"))
            .collect();
        for id in [
            "openai",
            "anthropic",
            "claude",
            "deep-seek",
            "google",
            "ollama",
            "lmstudio",
            "groq",
            "mistral",
            "open-router",
            "perplexity",
            "github",
            "azure-openai",
        ] {
            assert!(ids.contains(&id), "下拉列表缺少 {id}");
        }
        let ollama = arr
            .iter()
            .find(|v| v["id"].as_str() == Some("ollama"))
            .unwrap();
        assert_eq!(ollama["label"], json!("Ollama"));
        assert_eq!(ollama["needs_key"], json!(false));
        assert_eq!(ollama["needs_base"], json!(true));
        assert_eq!(ollama["supports_list"], json!(true));
        assert_eq!(ollama["default_model"], json!("llama3"));
        assert_eq!(
            ollama["note"],
            json!("本地运行的 Ollama，默认地址 http://localhost:11434。")
        );
        let perplexity = arr
            .iter()
            .find(|v| v["id"].as_str() == Some("perplexity"))
            .unwrap();
        assert_eq!(perplexity["supports_list"], json!(false));
    }

    #[test]
    fn default_base_returns_local_and_github_endpoints() {
        assert_eq!(
            default_base("ollama").as_deref(),
            Some("http://localhost:11434")
        );
        assert_eq!(
            default_base("lmstudio").as_deref(),
            Some("http://localhost:1234")
        );
        assert_eq!(
            default_base("github").as_deref(),
            Some("https://models.github.ai/inference/")
        );
        assert_eq!(default_base("openai"), None);
        // deepseek 是旧配置别名，规范 key 为 deep-seek，没有默认端点
        assert_eq!(default_base("deepseek"), None);
        assert_eq!(default_base("deep-seek"), None);
    }

    #[test]
    fn resolve_endpoint_prefers_api_base() {
        assert_eq!(
            resolve_endpoint("ollama", "http://127.0.0.1:9999"),
            "http://127.0.0.1:9999"
        );
        assert_eq!(resolve_endpoint("ollama", "   "), "http://localhost:11434");
        assert_eq!(
            resolve_endpoint("github", ""),
            "https://models.github.ai/inference/"
        );
        assert_eq!(resolve_endpoint("openai", ""), "");
        assert_eq!(resolve_endpoint("unknown", ""), "");
    }

    #[test]
    fn validate_provider_requires_key_when_needed() {
        let missing = validate_provider("openai", "", "", "gpt-4o").unwrap_err();
        assert!(
            missing.contains("OPENAI_API_KEY"),
            "错误信息应提示环境变量名"
        );
        let ok = validate_provider("openai", "dummy", "", "gpt-4o").unwrap();
        assert_eq!(ok["valid"], json!(true));
        assert_eq!(ok["provider"], json!("openai"));
        assert_eq!(ok["model"], json!("gpt-4o"));
        assert_eq!(ok["warnings"], json!([]));
    }

    #[test]
    fn validate_provider_allows_local_without_key() {
        let ok = validate_provider("ollama", "", "", "llama3").unwrap();
        assert_eq!(ok["provider"], json!("ollama"));
        assert_eq!(ok["endpoint"], json!("http://localhost:11434"));
        let lm = validate_provider("lmstudio", "", "", "local-model").unwrap();
        assert_eq!(lm["endpoint"], json!("http://localhost:1234"));
        // 默认配置里的 deepseek 别名应能归一化并通过校验
        let alias = validate_provider(
            "deepseek",
            "dummy",
            "https://api.example.test/v1",
            "deepseek-chat",
        )
        .unwrap();
        assert_eq!(alias["provider"], json!("deep-seek"));
    }

    #[test]
    fn validate_provider_rejects_unknown_and_empty_model() {
        let unknown = validate_provider("no-such-provider", "dummy", "", "m").unwrap_err();
        assert!(unknown.contains("未知供应商"), "{unknown}");
        let no_model = validate_provider("openai", "dummy", "", "   ").unwrap_err();
        assert!(no_model.contains("模型名不能为空"), "{no_model}");
    }

    #[test]
    fn build_client_args_adds_authorization_only_when_key_present() {
        let with_key =
            build_client_args("openai", "dummy", "https://gw.example.test/v1", "gpt-4o").unwrap();
        assert_eq!(with_key["endpoint"], json!("https://gw.example.test/v1"));
        assert_eq!(with_key["model"], json!("gpt-4o"));
        assert_eq!(with_key["headers"]["Authorization"], json!("Bearer dummy"));

        let local = build_client_args("ollama", "", "", "llama3").unwrap();
        assert_eq!(local["endpoint"], json!("http://localhost:11434"));
        assert_eq!(local["headers"], json!({}));

        let empty_key = build_client_args("openai", "", "", "gpt-4o").unwrap_err();
        assert!(empty_key.contains("OPENAI_API_KEY"));
    }

    #[test]
    fn models_url_does_not_duplicate_v1_or_slash() {
        assert_eq!(
            models_url("https://gw.example.test/v1"),
            "https://gw.example.test/v1/models"
        );
        assert_eq!(
            models_url("https://models.github.ai/inference/"),
            "https://models.github.ai/inference/v1/models"
        );
        assert_eq!(
            models_url("http://localhost:11434"),
            "http://localhost:11434/v1/models"
        );
    }

    #[tokio::test]
    async fn list_models_rejects_unsupported_provider_without_network() {
        let client = Client::new();
        // Python 语义：失败也返回 dict（success=false + message），不抛错。
        let r = list_models(&client, "perplexity", "dummy", "")
            .await
            .unwrap();
        assert_eq!(r["success"], json!(false));
        assert!(r["message"]
            .as_str()
            .unwrap()
            .contains("暂不支持在线列举模型"));
        let unknown = list_models(&client, "no-such", "dummy", "").await.unwrap();
        assert_eq!(unknown["success"], json!(false));
        assert!(unknown["message"].as_str().unwrap().contains("未知供应商"));
    }
}
