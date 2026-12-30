//! 备份封套：与原 Python 版 nexus-backup v1 完全兼容。
//! canonical JSON (sort_keys, 紧凑) → 可选 zlib+AES-256-GCM → sha256 校验和。

use aes_gcm::aead::{Aead, KeyInit, OsRng, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use flate2::write::{ZlibDecoder, ZlibEncoder};
use flate2::Compression;
use pbkdf2::pbkdf2_hmac;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::Path;

const FORMAT: &str = "nexus-backup";
const FILE_FORMAT: &str = "nexus-backup-file";
const VERSION: i64 = 1;
const APP_TAG: &str = "Nexus";
const ITERATIONS: u32 = 200_000;
const AAD: &[u8] = b"nexus-backup-v1";

const KEEP_OWN: &[&str] = &[
    "local_lib_path",
    "pbip_path",
    "pbip_experimental",
    "dashboard_status",
    "article_last_read_ts",
];
const SECRET_KEYS: &[&str] = &[
    "api_key",
    "agnes_api_key",
    "tavily_api_key",
    "serper_api_key",
    "volcengine_api_key",
];

fn b64e(data: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(data)
}
fn b64d(s: &str) -> Result<Vec<u8>, String> {
    base64::engine::general_purpose::STANDARD
        .decode(s)
        .map_err(|e| e.to_string())
}
fn sha256_hex(data: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(data);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// 与 Python json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=False) 等价。
pub fn canonical(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        Value::String(s) => {
            let mut out = String::from("\"");
            for c in s.chars() {
                match c {
                    '"' => out.push_str("\\\""),
                    '\\' => out.push_str("\\\\"),
                    '\n' => out.push_str("\\n"),
                    '\r' => out.push_str("\\r"),
                    '\t' => out.push_str("\\t"),
                    c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
                    c => out.push(c),
                }
            }
            out.push('"');
            out
        }
        Value::Array(a) => format!(
            "[{}]",
            a.iter().map(canonical).collect::<Vec<_>>().join(",")
        ),
        Value::Object(o) => {
            let mut keys: Vec<&String> = o.keys().collect();
            keys.sort();
            let body = keys
                .into_iter()
                .map(|k| {
                    format!(
                        "{}:{}",
                        canonical(&Value::String(k.clone())),
                        canonical(&o[k])
                    )
                })
                .collect::<Vec<_>>()
                .join(",");
            format!("{{{body}}}")
        }
    }
}

fn derive_key(passphrase: &str, salt: &[u8], iterations: u32) -> [u8; 32] {
    let mut key = [0u8; 32];
    pbkdf2_hmac::<Sha256>(passphrase.as_bytes(), salt, iterations, &mut key);
    key
}

/// 生成与原版兼容的封套 JSON 字节。
pub fn build_envelope(bundle: &Value, passphrase: &str) -> Result<Vec<u8>, String> {
    let mut env = Map::new();
    env.insert("format".into(), json!(FILE_FORMAT));
    env.insert("version".into(), json!(VERSION));
    if !passphrase.is_empty() {
        let mut salt = [0u8; 16];
        let mut nonce = [0u8; 12];
        use aes_gcm::aead::rand_core::RngCore;
        OsRng.fill_bytes(&mut salt);
        OsRng.fill_bytes(&mut nonce);
        let key = derive_key(passphrase, &salt, ITERATIONS);
        let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;
        let plain = canonical(bundle);
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::best());
        enc.write_all(plain.as_bytes()).map_err(|e| e.to_string())?;
        let compressed = enc.finish().map_err(|e| e.to_string())?;
        let sealed = cipher
            .encrypt(
                Nonce::from_slice(&nonce),
                Payload {
                    msg: compressed.as_slice(),
                    aad: AAD,
                },
            )
            .map_err(|e| format!("加密失败: {e}"))?;
        env.insert("sealed".into(), json!(true));
        env.insert("payload".into(), json!(b64e(&sealed)));
        env.insert("salt".into(), json!(b64e(&salt)));
        env.insert("nonce".into(), json!(b64e(&nonce)));
        env.insert("iterations".into(), json!(ITERATIONS));
    } else {
        env.insert("sealed".into(), json!(false));
        env.insert("payload".into(), bundle.clone());
    }
    env.insert(
        "sha256".into(),
        json!(sha256_hex(canonical(&env["payload"]).as_bytes())),
    );
    Ok(canonical(&Value::Object(env)).into_bytes())
}

/// 校验并解开封套。口令错误/损坏会返回可直接展示的错误。
pub fn read_envelope(raw: &[u8], passphrase: &str) -> Result<Value, String> {
    let text = std::str::from_utf8(raw).map_err(|_| "备份文件不是合法的 UTF-8 文本".to_string())?;
    let env: Value =
        serde_json::from_str(text).map_err(|e| format!("备份文件不是合法的 JSON：{e}"))?;
    if env.get("format").and_then(|v| v.as_str()) != Some(FILE_FORMAT) {
        return Err("不是 Nexus 备份文件（格式不匹配）".into());
    }
    if env.get("version").and_then(|v| v.as_i64()) != Some(VERSION) {
        return Err(format!("备份文件版本不受支持：{:?}", env.get("version")));
    }
    let payload = env
        .get("payload")
        .ok_or_else(|| "备份文件缺少 payload".to_string())?;
    let checksum = env
        .get("sha256")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "备份文件缺少校验和".to_string())?;
    if sha256_hex(canonical(payload).as_bytes()) != checksum {
        return Err("备份文件校验和不符，已损坏或被改动，拒绝使用".into());
    }
    let bundle = if env.get("sealed").and_then(|v| v.as_bool()).unwrap_or(false) {
        if passphrase.is_empty() {
            return Err("该备份已加密，请输入口令".into());
        }
        let salt = b64d(
            env.get("salt")
                .and_then(|v| v.as_str())
                .ok_or("缺少 salt")?,
        )?;
        let nonce = b64d(
            env.get("nonce")
                .and_then(|v| v.as_str())
                .ok_or("缺少 nonce")?,
        )?;
        let iterations = env
            .get("iterations")
            .and_then(|v| v.as_u64())
            .unwrap_or(ITERATIONS as u64) as u32;
        let key = derive_key(passphrase, &salt, iterations);
        let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;
        let sealed = b64d(payload.as_str().ok_or("加密 payload 格式错误")?)?;
        let plain = cipher
            .decrypt(
                Nonce::from_slice(&nonce),
                Payload {
                    msg: sealed.as_slice(),
                    aad: AAD,
                },
            )
            .map_err(|_| "口令错误，或备份文件已损坏".to_string())?;
        let mut dec = ZlibDecoder::new(Vec::new());
        dec.write_all(&plain).map_err(|e| e.to_string())?;
        let bytes = dec.finish().map_err(|e| e.to_string())?;
        serde_json::from_slice(&bytes).map_err(|e| format!("备份内容 JSON 无效：{e}"))?
    } else {
        payload.clone()
    };
    if bundle.get("format").and_then(|v| v.as_str()) != Some(FORMAT) {
        return Err("备份内容格式不匹配".into());
    }
    if !bundle.get("parts").map(|v| v.is_object()).unwrap_or(false) {
        return Err("备份内容缺少 parts".into());
    }
    Ok(bundle)
}

/// 将配置拆成可移植的 settings / profiles 两块。
pub fn split_config(cfg: &Map<String, Value>, include_secrets: bool) -> (Value, Value) {
    let mut settings = Map::new();
    let mut profiles = Map::new();
    for (k, v) in cfg {
        if k == "model_profiles" || k == "active_profile_id" {
            profiles.insert(k.clone(), v.clone());
        } else if KEEP_OWN.contains(&k.as_str()) {
            continue;
        } else if !include_secrets && SECRET_KEYS.contains(&k.as_str()) {
            continue;
        } else {
            settings.insert(k.clone(), v.clone());
        }
    }
    (Value::Object(settings), Value::Object(profiles))
}

pub fn collect_bundle(
    cfg: &Map<String, Value>,
    cache_dir: &Path,
    include_secrets: bool,
    include_conversations: bool,
    created_at: f64,
) -> Value {
    let (settings, profiles) = split_config(cfg, include_secrets);
    let files = if include_conversations {
        read_conversations(cache_dir)
    } else {
        Value::Object(Map::new())
    };
    let mut parts = Map::new();
    parts.insert("settings".into(), json!({"data": if settings.as_object().map(|m| m.is_empty()).unwrap_or(true) { Value::Null } else { settings }, "updated_at": created_at}));
    parts.insert("profiles".into(), json!({"data": if profiles.as_object().map(|m| m.is_empty()).unwrap_or(true) { Value::Null } else { profiles }, "updated_at": created_at}));
    parts.insert("conversations".into(), json!({"data": if files.as_object().map(|m| m.is_empty()).unwrap_or(true) { Value::Null } else { json!({"files": files}) }, "updated_at": created_at}));
    json!({"format": FORMAT, "version": VERSION, "app": APP_TAG, "created_at": created_at, "parts": Value::Object(parts)})
}

fn conversations_dir(cache_dir: &Path) -> std::path::PathBuf {
    cache_dir.join("conversations")
}

pub fn read_conversations(cache_dir: &Path) -> Value {
    let mut files = Map::new();
    if let Ok(entries) = fs::read_dir(conversations_dir(cache_dir)) {
        for e in entries.flatten() {
            let p = e.path().join("record.json");
            if let Ok(text) = fs::read_to_string(&p) {
                if let Ok(v) = serde_json::from_str::<Value>(&text) {
                    if let Some(id) = e.file_name().to_str() {
                        files.insert(id.to_string(), v);
                    }
                }
            }
        }
    }
    Value::Object(files)
}

pub fn write_conversations(cache_dir: &Path, files: &Value) -> Result<(), String> {
    let dir = conversations_dir(cache_dir);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if let Some(map) = files.as_object() {
        for (id, rec) in map {
            let sub = dir.join(id);
            fs::create_dir_all(&sub).map_err(|e| e.to_string())?;
            let tmp = sub.join(format!("record.json.tmp.backup-{}", std::process::id()));
            fs::write(&tmp, canonical(rec)).map_err(|e| e.to_string())?;
            fs::rename(&tmp, sub.join("record.json")).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// 将 bundle 的 settings/profiles 合并回当前配置。
pub fn apply_bundle(
    cfg: &mut Map<String, Value>,
    bundle: &Value,
    include_secrets: bool,
) -> Result<(), String> {
    let parts = bundle
        .get("parts")
        .and_then(|v| v.as_object())
        .ok_or("缺少 parts")?;
    for part in ["settings", "profiles"] {
        if let Some(data) = parts.get(part).and_then(|p| p.get("data")) {
            if let Some(obj) = data.as_object() {
                for (k, v) in obj {
                    if !include_secrets && SECRET_KEYS.contains(&k.as_str()) {
                        continue;
                    }
                    cfg.insert(k.clone(), v.clone());
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn envelope_roundtrip_plain() {
        let bundle = json!({"format":"nexus-backup","version":1,"parts":{"settings":{"data":{"theme":"dark"},"updated_at":1.0}}});
        let raw = build_envelope(&bundle, "").unwrap();
        assert_eq!(read_envelope(&raw, "").unwrap(), bundle);
    }

    #[test]
    fn envelope_roundtrip_sealed() {
        let bundle = json!({"format":"nexus-backup","version":1,"parts":{"settings":{"data":{"theme":"dark"},"updated_at":1.0}}});
        let raw = build_envelope(&bundle, "secret").unwrap();
        assert_eq!(read_envelope(&raw, "secret").unwrap(), bundle);
        assert!(read_envelope(&raw, "wrong").is_err());
    }

    #[test]
    fn collect_bundle_respects_conversation_flag() {
        let root = std::env::temp_dir().join(format!("nexus-backup-test-{}", std::process::id()));
        let conversation = root.join("conversations").join("thread-1");
        fs::create_dir_all(&conversation).unwrap();
        fs::write(conversation.join("record.json"), r#"{"title":"kept"}"#).unwrap();
        let cfg = Map::new();

        let without = collect_bundle(&cfg, &root, false, false, 1.0);
        assert_eq!(without["parts"]["conversations"]["data"], Value::Null);

        let with = collect_bundle(&cfg, &root, false, true, 1.0);
        assert_eq!(
            with["parts"]["conversations"]["data"]["files"]["thread-1"]["title"],
            "kept"
        );
        let _ = fs::remove_dir_all(root);
    }
}
