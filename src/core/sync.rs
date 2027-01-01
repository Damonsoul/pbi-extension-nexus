//! 远端同步通道：本地文件夹 / WebDAV / GitHub Contents API / Amazon S3 / GitHub Gist。
//! 封套沿用 backup.rs 的 nexus-backup v1；三方合并规则与原 sync_backup.py 一致。
//! S3 使用 AWS Signature V4 签名（仅依赖已有 sha2，HMAC 手写实现，无需新 crate）；
//! Gist 使用 GitHub REST API（仅依赖已有 reqwest）。

use base64::Engine;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::core::{backup, config as cfgmod, paths};
use crate::state::AppState;

const PARTS: [&str; 3] = ["settings", "profiles", "conversations"];
const DEFAULT_REMOTE_NAME: &str = "nexus/nexus.nexus-backup";
const MAX_ATTEMPTS: usize = 3;
const FORMAT: &str = "nexus-backup";
const VERSION: i64 = 1;
const APP_TAG: &str = "Nexus";
const SECRET_KEYS: [&str; 5] = [
    "api_key",
    "agnes_api_key",
    "tavily_api_key",
    "serper_api_key",
    "volcengine_api_key",
];

fn now_ts() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}
fn iso(ts: f64) -> String {
    // 简单 UTC 时间戳，仅用于状态显示；不依赖 chrono 的本地时区解析。
    let secs = ts as i64;
    format!(
        "{}Z",
        chrono::DateTime::<chrono::Utc>::from_timestamp(secs, 0)
            .map(|d| d.format("%Y-%m-%dT%H:%M:%S").to_string())
            .unwrap_or_default()
    )
}
fn sha_hex(data: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(data);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}
fn read_json(path: &Path, default: Value) -> Value {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(default)
}
fn write_json(path: &Path, v: &Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    cfgmod::write_json_atomic(path, v).map_err(|e| e.to_string())
}
fn sync_conf_path() -> PathBuf {
    paths::cache_dir().join("sync.json")
}
fn state_path() -> PathBuf {
    paths::cache_dir().join("sync-state.json")
}
fn sync_conf() -> Value {
    read_json(&sync_conf_path(), json!({"active":"","servers":{}}))
}
fn sync_state() -> Value {
    read_json(&state_path(), json!({}))
}
fn save_state(v: &Value) -> Result<(), String> {
    write_json(&state_path(), v)
}

fn conflict(msg: &str) -> String {
    format!("CONFLICT:{msg}")
}

// ---------------------------------------------------------------------------
// S3 / Gist 通道配置与纯逻辑（不触网，可单测）
// ---------------------------------------------------------------------------

/// Gist API 的 content 字段大小上限（超出需改走 raw_url，本模块拒绝写入并提示换通道）。
pub const GIST_MAX_FILE_BYTES: usize = 1_000_000;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct S3Config {
    /// 自定义端点（MinIO / R2 等）；空字符串表示 AWS 官方。
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    /// 远端对象键（路径风格）。
    pub key: String,
    pub access_key: String,
    pub secret_key: String,
    /// STS 临时会话令牌，可为空。
    pub session_token: String,
    /// true = /{bucket}/{key}；false = {bucket}.s3.{region}.amazonaws.com/{key}。
    pub path_style: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GistConfig {
    pub gist_id: String,
    pub filename: String,
    pub token: String,
    pub description: String,
}

fn server_str(server: &Value, key: &str) -> String {
    server
        .get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string()
}

fn first_nonempty(server: &Value, keys: &[&str]) -> String {
    for k in keys {
        let v = server_str(server, k);
        if !v.is_empty() {
            return v;
        }
    }
    String::new()
}

/// 解析 S3 配置：专用字段名优先，兼容 configure() 写入的通用字段。
pub fn parse_s3_config(server: &Value) -> Result<S3Config, String> {
    let bucket = first_nonempty(server, &["bucket", "target"]);
    if bucket.is_empty() {
        return Err("S3 通道需要 bucket（同步目标）".into());
    }
    let access_key = first_nonempty(server, &["access_key", "username"]);
    let secret_key = first_nonempty(server, &["secret_key", "password"]);
    if access_key.is_empty() || secret_key.is_empty() {
        return Err("S3 通道需要 access_key 与 secret_key".into());
    }
    let region_raw = first_nonempty(server, &["region", "branch"]);
    let region = if region_raw.is_empty() {
        "us-east-1".to_string()
    } else {
        region_raw
    };
    let endpoint = server_str(server, "endpoint")
        .trim_end_matches('/')
        .to_string();
    let path_style = server
        .get("path_style")
        .and_then(|v| v.as_bool())
        .unwrap_or(!endpoint.is_empty());
    let key_raw = first_nonempty(server, &["object_key", "key", "path"]);
    let key = if key_raw.is_empty() {
        DEFAULT_REMOTE_NAME.to_string()
    } else {
        key_raw.trim_start_matches('/').to_string()
    };
    Ok(S3Config {
        endpoint,
        region,
        bucket,
        key,
        access_key,
        secret_key,
        session_token: first_nonempty(server, &["session_token", "token"]),
        path_style,
    })
}

/// 解析 Gist 配置：专用字段名优先，兼容 configure() 写入的通用字段。
pub fn parse_gist_config(server: &Value) -> Result<GistConfig, String> {
    let gist_id = first_nonempty(server, &["gist_id", "target"]);
    if gist_id.is_empty() {
        return Err("Gist 通道需要 gist_id（同步目标）".into());
    }
    let token = server_str(server, "token");
    if token.is_empty() {
        return Err("Gist 通道需要 Token".into());
    }
    let filename_raw = first_nonempty(server, &["filename", "path"]);
    let filename = if filename_raw.is_empty() {
        DEFAULT_REMOTE_NAME.to_string()
    } else {
        filename_raw
    };
    let description_raw = server_str(server, "description");
    let description = if description_raw.is_empty() {
        "Nexus sync".to_string()
    } else {
        description_raw
    };
    Ok(GistConfig {
        gist_id,
        filename,
        token,
        description,
    })
}

/// RFC3986 百分号编码：仅保留 A-Z a-z 0-9 - _ . ~。
pub fn s3_uri_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for &b in s.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// 返回 (完整 URL, Host 头值, CanonicalURI)。自定义端点强制路径风格。
pub fn s3_object_location(cfg: &S3Config) -> (String, String, String) {
    let bucket = s3_uri_encode(&cfg.bucket);
    let key_path = cfg
        .key
        .split('/')
        .map(s3_uri_encode)
        .collect::<Vec<_>>()
        .join("/");
    if cfg.endpoint.is_empty() {
        let path_style = cfg.path_style;
        let host = if path_style {
            format!("s3.{}.amazonaws.com", cfg.region)
        } else {
            format!("{}.s3.{}.amazonaws.com", cfg.bucket, cfg.region)
        };
        let uri = if path_style {
            format!("/{bucket}/{key_path}")
        } else {
            format!("/{key_path}")
        };
        (format!("https://{host}{uri}"), host, uri)
    } else {
        let ep = cfg.endpoint.trim_end_matches('/');
        let rest = ep.split_once("://").map(|(_, r)| r).unwrap_or(ep);
        let host = rest.split('/').next().unwrap_or(rest).to_string();
        let uri = format!("/{bucket}/{key_path}");
        (format!("{ep}{uri}"), host, uri)
    }
}

/// 手写 HMAC-SHA256（仅依赖 sha2），避免引入 hmac crate。
/// `pub(crate)`：消息平台（钉钉加签）也复用这一实现。
pub(crate) fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut k = if key.len() > 64 {
        Sha256::digest(key).to_vec()
    } else {
        key.to_vec()
    };
    k.resize(64, 0u8);
    let ipad: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    let opad: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();
    let mut inner = Vec::with_capacity(64 + data.len());
    inner.extend_from_slice(&ipad);
    inner.extend_from_slice(data);
    let inner_hash = Sha256::digest(&inner);
    let mut outer = Vec::with_capacity(64 + 32);
    outer.extend_from_slice(&opad);
    outer.extend_from_slice(&inner_hash);
    Sha256::digest(&outer).to_vec()
}

/// 构造 AWS SigV4 认证请求头。amz_date 由调用方注入，便于确定性测试。
fn s3_sigv4_headers(
    access: &str,
    secret: &str,
    region: &str,
    method: &str,
    host: &str,
    canonical_uri: &str,
    payload: &[u8],
    amz_date: &str,
    session_token: &str,
) -> Vec<(String, String)> {
    let payload_hash = sha_hex(payload);
    let mut signed: Vec<(&str, String)> = vec![
        ("host", host.to_string()),
        ("x-amz-content-sha256", payload_hash.clone()),
        ("x-amz-date", amz_date.to_string()),
    ];
    if !session_token.is_empty() {
        signed.push(("x-amz-security-token", session_token.to_string()));
    }
    signed.sort_by(|a, b| a.0.cmp(b.0));
    let signed_names = signed.iter().map(|(k, _)| *k).collect::<Vec<_>>().join(";");
    let canonical_headers = signed
        .iter()
        .map(|(k, v)| format!("{}:{}\n", k, v.trim()))
        .collect::<String>();
    let canonical_request = format!(
        "{}\n{}\n\n{}\n{}\n{}",
        method, canonical_uri, canonical_headers, signed_names, payload_hash
    );
    let scope_date = &amz_date[..8];
    let scope = format!("{}/{}/s3/aws4_request", scope_date, region);
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{}\n{}\n{}",
        amz_date,
        scope,
        sha_hex(canonical_request.as_bytes())
    );
    let k_date = hmac_sha256(format!("AWS4{}", secret).as_bytes(), scope_date.as_bytes());
    let k_region = hmac_sha256(&k_date, region.as_bytes());
    let k_service = hmac_sha256(&k_region, b"s3");
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let sig = hmac_sha256(&k_signing, string_to_sign.as_bytes());
    let sig_hex = sig.iter().map(|b| format!("{b:02x}")).collect::<String>();
    let mut out = vec![
        ("x-amz-content-sha256".to_string(), payload_hash),
        ("x-amz-date".to_string(), amz_date.to_string()),
        (
            "Authorization".to_string(),
            format!(
                "AWS4-HMAC-SHA256 Credential={}/{}, SignedHeaders={}, Signature={}",
                access, scope, signed_names, sig_hex
            ),
        ),
    ];
    if !session_token.is_empty() {
        out.push((
            "x-amz-security-token".to_string(),
            session_token.to_string(),
        ));
    }
    out
}

/// Gist REST API 端点。
pub fn gist_api_url(gist_id: &str) -> String {
    format!("https://api.github.com/gists/{}", gist_id.trim_matches('/'))
}

/// 从 Gist JSON 中提取指定文件的文本内容。
/// Ok(None) 表示内容被截断或缺失，调用方应改走 raw_url。
pub fn gist_extract_content(info: &Value, filename: &str) -> Result<Option<String>, String> {
    let files = info
        .get("files")
        .and_then(|v| v.as_object())
        .ok_or_else(|| "Gist 响应缺少 files 字段".to_string())?;
    let file = files
        .get(filename)
        .or_else(|| {
            files
                .values()
                .find(|f| f.get("filename").and_then(|v| v.as_str()) == Some(filename))
        })
        .ok_or_else(|| format!("Gist 中不存在文件 {filename}"))?;
    if file
        .get("truncated")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
    {
        return Ok(None);
    }
    match file.get("content").and_then(|v| v.as_str()) {
        Some(c) if !c.is_empty() => Ok(Some(c.to_string())),
        _ => Ok(None),
    }
}

/// 从 Gist JSON 中提取指定文件的 raw_url。
pub fn gist_raw_url(info: &Value, filename: &str) -> Option<String> {
    let files = info.get("files")?.as_object()?;
    let file = files.get(filename).or_else(|| {
        files
            .values()
            .find(|f| f.get("filename").and_then(|v| v.as_str()) == Some(filename))
    })?;
    file.get("raw_url")?.as_str().map(|s| s.to_string())
}

/// 构造 Gist PATCH 请求体（保留 description，替换目标文件）。
pub fn gist_patch_body(cfg: &GistConfig, content: &str) -> Value {
    let mut files = Map::new();
    files.insert(cfg.filename.clone(), json!({ "content": content }));
    json!({ "description": cfg.description, "files": Value::Object(files) })
}

enum Remote {
    Folder {
        path: PathBuf,
    },
    WebDav {
        url: String,
        username: String,
        password: String,
    },
    Github {
        repo: String,
        relpath: String,
        token: String,
        branch: String,
    },
    S3 {
        endpoint: String,
        region: String,
        bucket: String,
        key: String,
        access_key: String,
        secret_key: String,
        session_token: String,
        path_style: bool,
    },
    Gist {
        gist_id: String,
        filename: String,
        token: String,
        description: String,
    },
}

impl Remote {
    #[allow(dead_code)]
    fn describe(&self) -> String {
        match self {
            Remote::Folder { path } => path.to_string_lossy().to_string(),
            Remote::WebDav { url, .. } => url.clone(),
            Remote::Github { repo, relpath, .. } => format!("github://{repo}/{relpath}"),
            Remote::S3 { bucket, key, .. } => format!("s3://{bucket}/{key}"),
            Remote::Gist {
                gist_id, filename, ..
            } => format!("gist://{gist_id}/{filename}"),
        }
    }

    async fn read(
        &self,
        http: &reqwest::Client,
    ) -> Result<(Option<Vec<u8>>, Option<String>), String> {
        match self {
            Remote::Folder { path } => {
                if !path.is_file() {
                    return Ok((None, None));
                }
                let data = fs::read(path).map_err(|e| format!("读取远端文件失败: {e}"))?;
                let hash = sha_hex(&data);
                Ok((Some(data), Some(hash)))
            }
            Remote::WebDav {
                url,
                username,
                password,
            } => {
                let mut req = http.get(url);
                if !username.is_empty() {
                    req = req.basic_auth(username, Some(password));
                }
                let resp = req
                    .send()
                    .await
                    .map_err(|e| format!("WebDAV 读取失败: {e}"))?;
                if resp.status().as_u16() == 404 {
                    return Ok((None, None));
                }
                if !resp.status().is_success() {
                    return Err(format!("WebDAV 读取失败: HTTP {}", resp.status()));
                }
                let etag = resp
                    .headers()
                    .get("etag")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_string();
                let data = resp.bytes().await.map_err(|e| e.to_string())?.to_vec();
                Ok((Some(data), Some(etag)))
            }
            Remote::Github {
                repo,
                relpath,
                token,
                branch,
            } => {
                let url = format!("https://api.github.com/repos/{repo}/contents/{relpath}");
                let mut req = http
                    .get(&url)
                    .header("Authorization", format!("Bearer {token}"))
                    .header("Accept", "application/vnd.github+json")
                    .header("X-GitHub-Api-Version", "2022-11-28");
                if !branch.is_empty() {
                    req = req.query(&[("ref", branch)]);
                }
                let resp = req
                    .send()
                    .await
                    .map_err(|e| format!("GitHub 读取失败: {e}"))?;
                if resp.status().as_u16() == 404 {
                    return Ok((None, None));
                }
                if !resp.status().is_success() {
                    return Err(format!("GitHub 读取失败: HTTP {}", resp.status()));
                }
                let info: Value = resp.json().await.map_err(|e| e.to_string())?;
                let content = info.get("content").and_then(|v| v.as_str()).unwrap_or("");
                let data = base64::engine::general_purpose::STANDARD
                    .decode(content.replace('\n', ""))
                    .map_err(|_| "GitHub 同步文件无法解码".to_string())?;
                let sha = info
                    .get("sha")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                Ok((Some(data), Some(sha)))
            }
            Remote::S3 {
                endpoint,
                region,
                bucket,
                key,
                access_key,
                secret_key,
                session_token,
                path_style,
            } => {
                let cfg = S3Config {
                    endpoint: endpoint.clone(),
                    region: region.clone(),
                    bucket: bucket.clone(),
                    key: key.clone(),
                    access_key: access_key.clone(),
                    secret_key: secret_key.clone(),
                    session_token: session_token.clone(),
                    path_style: *path_style,
                };
                let (url, host, uri) = s3_object_location(&cfg);
                let amz_date = chrono::Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
                let signed = s3_sigv4_headers(
                    access_key,
                    secret_key,
                    region,
                    "GET",
                    &host,
                    &uri,
                    b"",
                    &amz_date,
                    session_token,
                );
                let mut req = http.get(&url);
                for (k, v) in &signed {
                    req = req.header(k.as_str(), v.as_str());
                }
                let resp = req.send().await.map_err(|e| format!("S3 读取失败: {e}"))?;
                if resp.status().as_u16() == 404 {
                    return Ok((None, None));
                }
                if !resp.status().is_success() {
                    return Err(format!("S3 读取失败: HTTP {}", resp.status()));
                }
                let etag = resp
                    .headers()
                    .get("etag")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_string();
                let data = resp.bytes().await.map_err(|e| e.to_string())?.to_vec();
                let version = if etag.is_empty() {
                    sha_hex(&data)
                } else {
                    etag
                };
                Ok((Some(data), Some(version)))
            }
            Remote::Gist {
                gist_id,
                filename,
                token,
                ..
            } => {
                let url = gist_api_url(gist_id);
                let resp = http
                    .get(&url)
                    .header("Authorization", format!("Bearer {token}"))
                    .header("Accept", "application/vnd.github+json")
                    .header("X-GitHub-Api-Version", "2022-11-28")
                    .send()
                    .await
                    .map_err(|e| format!("Gist 读取失败: {e}"))?;
                if resp.status().as_u16() == 404 {
                    return Ok((None, None));
                }
                if !resp.status().is_success() {
                    return Err(format!("Gist 读取失败: HTTP {}", resp.status()));
                }
                let etag = resp
                    .headers()
                    .get("etag")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_string();
                let info: Value = resp.json().await.map_err(|e| e.to_string())?;
                let data = match gist_extract_content(&info, filename)? {
                    Some(content) => content.into_bytes(),
                    None => {
                        let raw = gist_raw_url(&info, filename)
                            .ok_or_else(|| "Gist 文件内容被截断且没有 raw_url".to_string())?;
                        let r = http
                            .get(&raw)
                            .header("Authorization", format!("Bearer {token}"))
                            .header("Accept", "text/plain")
                            .send()
                            .await
                            .map_err(|e| format!("Gist raw 读取失败: {e}"))?;
                        if !r.status().is_success() {
                            return Err(format!("Gist raw 读取失败: HTTP {}", r.status()));
                        }
                        r.bytes().await.map_err(|e| e.to_string())?.to_vec()
                    }
                };
                let version = if etag.is_empty() {
                    sha_hex(&data)
                } else {
                    etag
                };
                Ok((Some(data), Some(version)))
            }
        }
    }

    async fn write(
        &self,
        http: &reqwest::Client,
        data: &[u8],
        expected: Option<&str>,
    ) -> Result<String, String> {
        match self {
            Remote::Folder { path } => {
                if path.is_file() {
                    let current = sha_hex(&fs::read(path).map_err(|e| e.to_string())?);
                    if Some(current.as_str()) != expected {
                        return Err(conflict("远端文件已被其它设备修改"));
                    }
                } else if expected.is_some() {
                    return Err(conflict("远端文件状态与上次读取不一致"));
                }
                if let Some(parent) = path.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                let tmp = path.with_extension(format!("tmp.{}", std::process::id()));
                fs::write(&tmp, data).map_err(|e| e.to_string())?;
                fs::rename(&tmp, path).map_err(|e| e.to_string())?;
                Ok(sha_hex(data))
            }
            Remote::WebDav {
                url,
                username,
                password,
            } => {
                let mut req = http.put(url).body(data.to_vec());
                if !username.is_empty() {
                    req = req.basic_auth(username, Some(password));
                }
                req = match expected {
                    Some(e) if !e.is_empty() => req.header("If-Match", e),
                    _ => req.header("If-None-Match", "*"),
                };
                let resp = req
                    .send()
                    .await
                    .map_err(|e| format!("WebDAV 写入失败: {e}"))?;
                if matches!(resp.status().as_u16(), 409 | 412) {
                    return Err(conflict("WebDAV 条件写被拒绝"));
                }
                if !resp.status().is_success() {
                    return Err(format!("WebDAV 写入失败: HTTP {}", resp.status()));
                }
                let etag = resp
                    .headers()
                    .get("etag")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("");
                Ok(if etag.is_empty() {
                    sha_hex(data)
                } else {
                    etag.to_string()
                })
            }
            Remote::Github {
                repo,
                relpath,
                token,
                branch,
            } => {
                let url = format!("https://api.github.com/repos/{repo}/contents/{relpath}");
                let mut body = json!({
                    "message": format!("Nexus sync {}", iso(now_ts())),
                    "content": base64::engine::general_purpose::STANDARD.encode(data),
                });
                if !branch.is_empty() {
                    body["branch"] = json!(branch);
                }
                if let Some(e) = expected {
                    if !e.is_empty() {
                        body["sha"] = json!(e);
                    }
                }
                let resp = http
                    .put(&url)
                    .header("Authorization", format!("Bearer {token}"))
                    .header("Accept", "application/vnd.github+json")
                    .header("X-GitHub-Api-Version", "2022-11-28")
                    .json(&body)
                    .send()
                    .await
                    .map_err(|e| format!("GitHub 写入失败: {e}"))?;
                if matches!(resp.status().as_u16(), 409 | 422) {
                    return Err(conflict("GitHub 条件写被拒绝"));
                }
                if !resp.status().is_success() {
                    return Err(format!("GitHub 写入失败: HTTP {}", resp.status()));
                }
                let info: Value = resp.json().await.unwrap_or(json!({}));
                Ok(info
                    .get("content")
                    .and_then(|c| c.get("sha"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| sha_hex(data)))
            }
            Remote::S3 {
                endpoint,
                region,
                bucket,
                key,
                access_key,
                secret_key,
                session_token,
                path_style,
            } => {
                let cfg = S3Config {
                    endpoint: endpoint.clone(),
                    region: region.clone(),
                    bucket: bucket.clone(),
                    key: key.clone(),
                    access_key: access_key.clone(),
                    secret_key: secret_key.clone(),
                    session_token: session_token.clone(),
                    path_style: *path_style,
                };
                let (url, host, uri) = s3_object_location(&cfg);
                let amz_date = chrono::Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
                let signed = s3_sigv4_headers(
                    access_key,
                    secret_key,
                    region,
                    "PUT",
                    &host,
                    &uri,
                    data,
                    &amz_date,
                    session_token,
                );
                let mut req = http.put(&url).body(data.to_vec());
                for (k, v) in &signed {
                    req = req.header(k.as_str(), v.as_str());
                }
                req = match expected {
                    Some(e) if !e.is_empty() => req.header("If-Match", e),
                    _ => req.header("If-None-Match", "*"),
                };
                let resp = req.send().await.map_err(|e| format!("S3 写入失败: {e}"))?;
                if matches!(resp.status().as_u16(), 409 | 412) {
                    return Err(conflict("S3 条件写被拒绝（对象已被其它设备修改）"));
                }
                if !resp.status().is_success() {
                    return Err(format!("S3 写入失败: HTTP {}", resp.status()));
                }
                let etag = resp
                    .headers()
                    .get("etag")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("");
                Ok(if etag.is_empty() {
                    sha_hex(data)
                } else {
                    etag.to_string()
                })
            }
            Remote::Gist {
                gist_id,
                filename,
                token,
                description,
            } => {
                if data.len() > GIST_MAX_FILE_BYTES {
                    return Err(format!(
                        "Gist 文件超过 {GIST_MAX_FILE_BYTES} 字节上限，请改用其它同步通道"
                    ));
                }
                let url = gist_api_url(gist_id);
                // Gist PATCH 不支持 If-Match，写前重新读取并比对版本实现条件写。
                let check = http
                    .get(&url)
                    .header("Authorization", format!("Bearer {token}"))
                    .header("Accept", "application/vnd.github+json")
                    .header("X-GitHub-Api-Version", "2022-11-28")
                    .send()
                    .await
                    .map_err(|e| format!("Gist 写入前校验失败: {e}"))?;
                if !check.status().is_success() {
                    return Err(format!("Gist 写入前校验失败: HTTP {}", check.status()));
                }
                let current_etag = check
                    .headers()
                    .get("etag")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_string();
                let info: Value = check.json().await.map_err(|e| e.to_string())?;
                let now_version = if current_etag.is_empty() {
                    match gist_extract_content(&info, filename)? {
                        Some(c) => sha_hex(c.as_bytes()),
                        None => sha_hex(b""),
                    }
                } else {
                    current_etag
                };
                if let Some(e) = expected {
                    if !e.is_empty() && now_version != e {
                        return Err(conflict("Gist 已被其它设备修改"));
                    }
                }
                let cfg = GistConfig {
                    gist_id: gist_id.clone(),
                    filename: filename.clone(),
                    token: token.clone(),
                    description: description.clone(),
                };
                let text = std::str::from_utf8(data)
                    .map_err(|_| "Gist 内容不是 UTF-8 文本".to_string())?;
                let body = gist_patch_body(&cfg, text);
                let resp = http
                    .patch(&url)
                    .header("Authorization", format!("Bearer {token}"))
                    .header("Accept", "application/vnd.github+json")
                    .header("X-GitHub-Api-Version", "2022-11-28")
                    .json(&body)
                    .send()
                    .await
                    .map_err(|e| format!("Gist 写入失败: {e}"))?;
                if matches!(resp.status().as_u16(), 409 | 412) {
                    return Err(conflict("Gist 条件写被拒绝"));
                }
                if !resp.status().is_success() {
                    return Err(format!("Gist 写入失败: HTTP {}", resp.status()));
                }
                let etag = resp
                    .headers()
                    .get("etag")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("");
                Ok(if etag.is_empty() {
                    sha_hex(data)
                } else {
                    etag.to_string()
                })
            }
        }
    }

    async fn validate(&self, http: &reqwest::Client) -> Result<(), String> {
        if let Remote::Github { repo, token, .. } = self {
            let url = format!("https://api.github.com/repos/{repo}");
            let resp = http
                .get(&url)
                .header("Authorization", format!("Bearer {token}"))
                .header("Accept", "application/vnd.github+json")
                .header("X-GitHub-Api-Version", "2022-11-28")
                .send()
                .await
                .map_err(|e| format!("GitHub 仓库校验失败: {e}"))?;
            if resp.status().as_u16() == 404 {
                return Err("GitHub 仓库不存在或 Token 无权访问".into());
            }
            if !resp.status().is_success() {
                return Err(format!("GitHub 仓库校验失败: HTTP {}", resp.status()));
            }
            let info: Value = resp.json().await.map_err(|e| e.to_string())?;
            if !info
                .get("private")
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
            {
                return Err("同步仓库必须设为私有（Private），公开仓库会泄露备份历史".into());
            }
        }
        Ok(())
    }
}

fn remote_from(conf: &Value) -> Result<Remote, String> {
    let kind = conf.get("active").and_then(|v| v.as_str()).unwrap_or("");
    if kind.is_empty() {
        return Err("尚未配置同步通道".into());
    }
    let server = conf
        .get("servers")
        .and_then(|s| s.get(kind))
        .cloned()
        .unwrap_or(json!({}));
    let get = |k: &str| {
        server
            .get(k)
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string()
    };
    let target = get("target");
    let relpath = {
        let p = get("path");
        if p.is_empty() {
            DEFAULT_REMOTE_NAME.to_string()
        } else {
            p
        }
    };
    match kind {
        "folder" => Ok(Remote::Folder {
            path: PathBuf::from(target).join(relpath),
        }),
        "webdav" => Ok(Remote::WebDav {
            url: format!(
                "{}/{}",
                target.trim_end_matches('/'),
                relpath.trim_start_matches('/')
            ),
            username: get("username"),
            password: get("password"),
        }),
        "github" => {
            if !target.contains('/') {
                return Err("GitHub 通道的目标须为 owner/repo".into());
            }
            if get("token").is_empty() {
                return Err("GitHub 通道需要 Token".into());
            }
            Ok(Remote::Github {
                repo: target.trim_matches('/').to_string(),
                relpath,
                token: get("token"),
                branch: get("branch"),
            })
        }
        "s3" => {
            let cfg = parse_s3_config(&server)?;
            Ok(Remote::S3 {
                endpoint: cfg.endpoint,
                region: cfg.region,
                bucket: cfg.bucket,
                key: cfg.key,
                access_key: cfg.access_key,
                secret_key: cfg.secret_key,
                session_token: cfg.session_token,
                path_style: cfg.path_style,
            })
        }
        "gist" => {
            let cfg = parse_gist_config(&server)?;
            Ok(Remote::Gist {
                gist_id: cfg.gist_id,
                filename: cfg.filename,
                token: cfg.token,
                description: cfg.description,
            })
        }
        other => Err(format!("不支持的同步通道: {other}")),
    }
}

fn part_hash(part: Option<&Value>) -> String {
    match part.and_then(|p| p.get("data")) {
        Some(v) if !v.is_null() => sha_hex(backup::canonical(v).as_bytes()),
        _ => String::new(),
    }
}
fn bundle_hashes(bundle: &Value) -> Value {
    let parts = bundle.get("parts");
    let mut m = Map::new();
    for p in PARTS {
        m.insert(p.into(), json!(part_hash(parts.and_then(|x| x.get(p)))));
    }
    Value::Object(m)
}
fn normalize_bundle(bundle: &Value, include_secrets: bool, include_conv: bool) -> Value {
    let mut v = bundle.clone();
    let parts = v
        .get("parts")
        .and_then(|p| p.as_object())
        .cloned()
        .unwrap_or_default();
    let mut parts = parts;
    if !include_secrets {
        for key in ["settings", "profiles"] {
            if let Some(part) = parts.get_mut(key) {
                if let Some(data) = part.get_mut("data").and_then(|d| d.as_object_mut()) {
                    for k in SECRET_KEYS {
                        data.remove(k);
                    }
                }
            }
        }
    }
    if !include_conv {
        parts.remove("conversations");
    }
    v["parts"] = Value::Object(parts);
    v
}
fn merge_bundles(local: &Value, remote: &Value, base: &Value) -> (Value, Vec<Value>, Vec<String>) {
    let mut parts = Map::new();
    let mut actions = Vec::new();
    let mut notices = Vec::new();
    let local_at = local
        .get("created_at")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let remote_at = remote
        .get("created_at")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let mut names: Vec<String> = PARTS.iter().map(|s| s.to_string()).collect();
    for source in [local, remote] {
        if let Some(p) = source.get("parts").and_then(|v| v.as_object()) {
            for k in p.keys() {
                if !names.contains(k) {
                    names.push(k.clone());
                }
            }
        }
    }
    names.sort();
    for name in names {
        let lp = local.get("parts").and_then(|p| p.get(&name));
        let rp = remote.get("parts").and_then(|p| p.get(&name));
        let hl = part_hash(lp);
        let hr = part_hash(rp);
        let hb = base.get(&name).and_then(|v| v.as_str()).unwrap_or("");
        let (chosen, action) = if hl == hr {
            (lp, "noop")
        } else if hr.is_empty() && hb.is_empty() && !hl.is_empty() {
            (lp, "push")
        } else if hl == hb {
            (rp, "pull")
        } else if hr == hb {
            (lp, "push")
        } else if remote_at > local_at {
            notices.push(format!(
                "「{name}」两端都有改动，保留较新版本；被覆盖的一方已存到 sync-displaced"
            ));
            (rp, "conflict")
        } else {
            notices.push(format!(
                "「{name}」两端都有改动，保留较新版本；被覆盖的一方已存到 sync-displaced"
            ));
            (lp, "conflict")
        };
        let chosen = match chosen {
            Some(v)
                if !v.get("data").and_then(|d| d.as_bool()).unwrap_or(true)
                    || v.get("data").is_some() =>
            {
                v.clone()
            }
            _ => json!({"data": null, "updated_at": local_at.max(remote_at)}),
        };
        parts.insert(name.clone(), chosen);
        actions.push(json!({"part": name, "action": action}));
    }
    let merged = json!({
        "format": FORMAT,
        "version": VERSION,
        "app": APP_TAG,
        "created_at": local_at.max(remote_at),
        "parts": Value::Object(parts),
    });
    (merged, actions, notices)
}

fn save_displaced(bundle: &Value, tag: &str) -> Result<String, String> {
    let folder = paths::cache_dir().join("sync-displaced");
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let name = format!("{tag}-{stamp}.json");
    let env = backup::build_envelope(bundle, "")?;
    fs::write(folder.join(&name), env).map_err(|e| e.to_string())?;
    Ok(name)
}

fn collect(state: &AppState, include_secrets: bool, include_conv: bool) -> Result<Value, String> {
    let cfg = state.snapshot_config();
    let bundle = backup::collect_bundle(
        &cfg,
        &paths::cache_dir(),
        include_secrets,
        include_conv,
        now_ts(),
    );
    Ok(normalize_bundle(&bundle, include_secrets, include_conv))
}

fn apply(state: &AppState, bundle: &Value, include_secrets: bool) -> Result<(), String> {
    let mut cfg = state.snapshot_config();
    backup::apply_bundle(&mut cfg, bundle, include_secrets)?;
    {
        let mut guard = state.config.lock().map_err(|e| e.to_string())?;
        *guard = cfg.clone();
    }
    cfgmod::save_config(&cfg).map_err(|e| e.to_string())
}

/// 配置同步通道。空 kind 只清除 active。
pub fn configure(
    kind: &str,
    target: &str,
    username: &str,
    password: &str,
    token: &str,
    branch: &str,
    path: &str,
    passphrase: &str,
    include_secrets: bool,
    include_conv: bool,
    auto_enabled: bool,
    auto_minutes: i64,
    follow_server: bool,
) -> Result<Value, String> {
    let kind = kind.trim();
    if !matches!(kind, "" | "folder" | "webdav" | "github" | "s3" | "gist") {
        return Err(format!("不支持的同步通道: {kind}"));
    }
    let mut conf = sync_conf();
    conf["active"] = json!(kind);
    conf["include_secrets"] = json!(include_secrets);
    conf["include_conversations"] = json!(include_conv);
    conf["auto_enabled"] = json!(auto_enabled);
    conf["auto_minutes"] = json!(auto_minutes.clamp(0, 1440));
    conf["follow_server"] = json!(follow_server);
    if !kind.is_empty() {
        let servers = conf
            .as_object_mut()
            .unwrap()
            .entry("servers")
            .or_insert(json!({}));
        let old = servers.get(kind).cloned().unwrap_or(json!({}));
        let oldget = |k: &str| {
            old.get(k)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string()
        };
        let t = if target.is_empty() {
            oldget("target")
        } else {
            target.trim().to_string()
        };
        let dedicated_target = (kind == "s3" && !oldget("bucket").is_empty())
            || (kind == "gist" && !oldget("gist_id").is_empty());
        if t.is_empty() && !dedicated_target {
            return Err(
                "请填写同步目标（文件夹路径 / WebDAV URL / owner/repo / S3 bucket / Gist ID）"
                    .into(),
            );
        }
        let tok = if token.is_empty() {
            oldget("token")
        } else {
            token.to_string()
        };
        if matches!(kind, "github" | "gist") && tok.is_empty() {
            return Err(format!("{kind} 通道需要 Token"));
        }
        let phrase = if passphrase.is_empty() {
            oldget("passphrase")
        } else {
            passphrase.to_string()
        };
        if matches!(kind, "github" | "gist") && !phrase.is_empty() && phrase == tok {
            return Err(format!("同步口令不能与 {kind} Token 相同"));
        }
        let p = if path.trim().is_empty() {
            DEFAULT_REMOTE_NAME.to_string()
        } else {
            path.trim().to_string()
        };
        // 保留旧配置中的专用字段（endpoint / bucket / region / gist_id / filename 等），只更新通用字段。
        let entry = servers
            .as_object_mut()
            .unwrap()
            .entry(kind.to_string())
            .or_insert_with(|| json!({}));
        if !entry.is_object() {
            *entry = json!({});
        }
        {
            let obj = entry.as_object_mut().unwrap();
            obj.insert("target".into(), json!(t));
            obj.insert(
                "username".into(),
                json!(if username.is_empty() {
                    oldget("username")
                } else {
                    username.to_string()
                }),
            );
            obj.insert(
                "password".into(),
                json!(if password.is_empty() {
                    oldget("password")
                } else {
                    password.to_string()
                }),
            );
            obj.insert("token".into(), json!(tok));
            obj.insert(
                "branch".into(),
                json!(if branch.is_empty() {
                    oldget("branch")
                } else {
                    branch.trim().to_string()
                }),
            );
            obj.insert("path".into(), json!(p));
            obj.insert("passphrase".into(), json!(phrase));
        }
        if kind == "s3" {
            parse_s3_config(&*entry)?;
        }
        if kind == "gist" {
            parse_gist_config(&*entry)?;
        }
    }
    write_json(&sync_conf_path(), &conf)?;
    Ok(json!({"success": true}))
}

/// 写入/合并 S3、Gist 专用配置字段（不覆盖已有键），并将该通道设为 active。
/// fields 示例：{"endpoint":"https://minio.example.com","bucket":"backup","region":"us-east-1",
/// "access_key":"AKID","secret_key":"SECRET","path_style":true}
/// 或 {"gist_id":"<id>","filename":"nexus.nexus-backup","description":"Nexus sync"}。
pub fn configure_fields(kind: &str, fields: &Value) -> Result<Value, String> {
    let kind = kind.trim();
    if !matches!(kind, "s3" | "gist") {
        return Err("configure_fields 仅支持 s3 / gist".into());
    }
    if !fields.is_object() {
        return Err("fields 必须是 JSON 对象".into());
    }
    let mut conf = sync_conf();
    {
        let servers = conf
            .as_object_mut()
            .unwrap()
            .entry("servers")
            .or_insert(json!({}));
        let entry = servers
            .as_object_mut()
            .unwrap()
            .entry(kind.to_string())
            .or_insert_with(|| json!({}));
        if !entry.is_object() {
            *entry = json!({});
        }
        for (k, v) in fields.as_object().unwrap() {
            entry.as_object_mut().unwrap().insert(k.clone(), v.clone());
        }
        if kind == "s3" {
            parse_s3_config(&*entry)?;
        } else {
            parse_gist_config(&*entry)?;
        }
    }
    conf["active"] = json!(kind);
    write_json(&sync_conf_path(), &conf)?;
    Ok(json!({"success": true}))
}

pub fn status() -> Value {
    let conf = sync_conf();
    let active = conf.get("active").and_then(|v| v.as_str()).unwrap_or("");
    let server = conf
        .get("servers")
        .and_then(|s| s.get(active))
        .cloned()
        .unwrap_or(json!({}));
    let target = server.get("target").and_then(|v| v.as_str()).unwrap_or("");
    let masked = if active == "github" {
        target.to_string()
    } else {
        let mut chars = target.chars();
        let n = target.chars().count();
        if n <= 8 {
            "***".to_string()
        } else {
            format!(
                "{}...{}",
                chars.by_ref().take(4).collect::<String>(),
                target.chars().skip(n - 4).collect::<String>()
            )
        }
    };
    let state = sync_state();
    json!({
        "active": active,
        "target": masked,
        "status": state.get("status").and_then(|v| v.as_str()).unwrap_or(""),
        "last_sync": state.get("last_sync").and_then(|v| v.as_str()).unwrap_or(""),
        "last_error": state.get("last_error").and_then(|v| v.as_str()).unwrap_or(""),
        "include_secrets": conf.get("include_secrets").and_then(|v| v.as_bool()).unwrap_or(false),
        "include_conversations": conf.get("include_conversations").and_then(|v| v.as_bool()).unwrap_or(false),
        "auto_enabled": conf.get("auto_enabled").and_then(|v| v.as_bool()).unwrap_or(false),
        "auto_minutes": conf.get("auto_minutes").and_then(|v| v.as_i64()).unwrap_or(0),
        "follow_server": conf.get("follow_server").and_then(|v| v.as_bool()).unwrap_or(false),
    })
}

pub async fn sync_now(state: &AppState, passphrase: &str) -> Result<Value, String> {
    let conf = sync_conf();
    let remote = remote_from(&conf)?;
    remote.validate(&state.http).await?;
    let active = conf.get("active").and_then(|v| v.as_str()).unwrap_or("");
    let server = conf
        .get("servers")
        .and_then(|s| s.get(active))
        .cloned()
        .unwrap_or(json!({}));
    let phrase = if passphrase.is_empty() {
        server
            .get("passphrase")
            .and_then(|v| v.as_str())
            .unwrap_or("")
    } else {
        passphrase
    };
    let include_secrets = conf
        .get("include_secrets")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let include_conv = conf
        .get("include_conversations")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let follow = conf
        .get("follow_server")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let mut st = sync_state();

    for attempt in 0..MAX_ATTEMPTS {
        let local = normalize_bundle(
            &collect(state, include_secrets, include_conv)?,
            include_secrets,
            include_conv,
        );
        let (raw, version) = remote.read(&state.http).await?;
        if raw.is_none() {
            if follow {
                return Err("远端还没有同步文件，无法「仅跟随远端」".into());
            }
            let env = backup::build_envelope(&local, phrase)?;
            remote.write(&state.http, &env, None).await?;
            st["last_hashes"] = bundle_hashes(&local);
            st["last_sync"] = json!(iso(now_ts()));
            st["status"] = json!("已创建远端备份");
            st["last_error"] = json!("");
            st["notices"] = json!(["已创建远端备份"]);
            save_state(&st)?;
            return Ok(
                json!({"success":true,"action":"push","notices":["已创建远端备份"],"msg":"已创建远端备份"}),
            );
        }
        let raw = raw.unwrap();
        let remote_bundle = match backup::read_envelope(&raw, phrase) {
            Ok(v) => v,
            Err(e) if e.contains("口令") || e.contains("加密") || e.contains("password") => {
                return Ok(
                    json!({"success":false,"need_passphrase":true,"msg":"同步文件已加密，请输入口令"}),
                )
            }
            Err(e) => {
                st["last_error"] = json!(e);
                st["status"] = json!("远端文件异常");
                save_state(&st)?;
                return Ok(
                    json!({"success":false,"action":"error","msg":format!("{e}；可用「用本机覆盖远端」修复")}),
                );
            }
        };
        let remote_bundle = normalize_bundle(&remote_bundle, include_secrets, include_conv);
        let base = st.get("last_hashes").cloned().unwrap_or(json!({}));
        let (merged, actions, mut notices) = if follow {
            let n = PARTS
                .iter()
                .map(|p| json!({"part":p,"action":"pull"}))
                .collect::<Vec<_>>();
            let mut notices = Vec::new();
            notices.push("本机仅跟随远端，改动已存到 sync-displaced".into());
            (remote_bundle.clone(), n, notices)
        } else {
            merge_bundles(&local, &remote_bundle, &base)
        };
        if actions.iter().any(|a| {
            matches!(
                a.get("action").and_then(|v| v.as_str()),
                Some("pull" | "conflict")
            )
        }) || follow
        {
            let name = save_displaced(&local, "undo")?;
            st["undo"] = json!(paths::cache_dir()
                .join("sync-displaced")
                .join(name)
                .to_string_lossy()
                .to_string());
        }
        let need_push = !follow
            && PARTS.iter().any(|p| {
                part_hash(merged.get("parts").and_then(|x| x.get(*p)))
                    != part_hash(remote_bundle.get("parts").and_then(|x| x.get(*p)))
            });
        if need_push {
            let env = backup::build_envelope(&merged, phrase)?;
            match remote.write(&state.http, &env, version.as_deref()).await {
                Ok(_) => {}
                Err(e) if e.starts_with("CONFLICT:") => {
                    if attempt + 1 < MAX_ATTEMPTS {
                        continue;
                    }
                    return Err(e.trim_start_matches("CONFLICT:").to_string());
                }
                Err(e) => return Err(e),
            }
        }
        apply(state, &merged, include_secrets)?;
        st["last_hashes"] = bundle_hashes(&merged);
        st["last_sync"] = json!(iso(now_ts()));
        st["status"] = json!("已同步");
        st["last_error"] = json!("");
        st["notices"] = json!(notices.drain(..).take(10).collect::<Vec<_>>());
        save_state(&st)?;
        let action = if follow {
            "follow"
        } else if actions
            .iter()
            .any(|a| a.get("action").and_then(|v| v.as_str()) == Some("conflict"))
        {
            "merged"
        } else if actions
            .iter()
            .any(|a| a.get("action").and_then(|v| v.as_str()) == Some("pull"))
        {
            "pull"
        } else if need_push {
            "push"
        } else {
            "noop"
        };
        let msg = match action {
            "push" => "本机改动已上传",
            "pull" => "远端改动已拉取",
            "merged" => "两端改动已合并",
            "follow" => "已跟随远端",
            _ => "没有变更",
        };
        return Ok(
            json!({"success":true,"action":action,"notices":st["notices"].clone(),"msg":msg}),
        );
    }
    Err("同步冲突重试次数过多，请稍后再试".into())
}

/// 用本机配置覆盖远端（远端损坏时）。
pub async fn sync_upload(state: &AppState, passphrase: &str) -> Result<Value, String> {
    let conf = sync_conf();
    let remote = remote_from(&conf)?;
    remote.validate(&state.http).await?;
    let active = conf.get("active").and_then(|v| v.as_str()).unwrap_or("");
    let server = conf
        .get("servers")
        .and_then(|s| s.get(active))
        .cloned()
        .unwrap_or(json!({}));
    let phrase = if passphrase.is_empty() {
        server
            .get("passphrase")
            .and_then(|v| v.as_str())
            .unwrap_or("")
    } else {
        passphrase
    };
    let include_secrets = conf
        .get("include_secrets")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let include_conv = conf
        .get("include_conversations")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let local = normalize_bundle(
        &collect(state, include_secrets, include_conv)?,
        include_secrets,
        include_conv,
    );
    let (_, version) = remote.read(&state.http).await?;
    let env = backup::build_envelope(&local, phrase)?;
    remote.write(&state.http, &env, version.as_deref()).await?;
    let mut st = sync_state();
    st["last_hashes"] = bundle_hashes(&local);
    st["last_sync"] = json!(iso(now_ts()));
    st["status"] = json!("已用本机覆盖远端");
    st["last_error"] = json!("");
    save_state(&st)?;
    Ok(json!({"success":true,"msg":"已用本机覆盖远端"}))
}

pub fn reset_state() -> Result<Value, String> {
    write_json(&state_path(), &json!({}))?;
    Ok(json!({"success": true}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merge_pulls_remote_when_local_matches_base() {
        let local = json!({"created_at":1.0,"parts":{"settings":{"data":{"v":"base"}}}});
        let remote = json!({"created_at":2.0,"parts":{"settings":{"data":{"v":"remote"}}}});
        let base =
            json!({"settings": part_hash(local.get("parts").and_then(|p| p.get("settings")))});
        let (merged, actions, _) = merge_bundles(&local, &remote, &base);
        let action = actions
            .iter()
            .find(|a| a.get("part").and_then(|v| v.as_str()) == Some("settings"))
            .and_then(|a| a.get("action").and_then(|v| v.as_str()));
        assert_eq!(action, Some("pull"));
        assert_eq!(merged["parts"]["settings"]["data"]["v"], "remote");
    }

    #[test]
    fn normalize_strips_secrets() {
        let b = json!({"parts":{"settings":{"data":{"api_key":"x","theme":"a"}}}});
        let n = normalize_bundle(&b, false, true);
        assert!(n["parts"]["settings"]["data"].get("api_key").is_none());
        assert_eq!(n["parts"]["settings"]["data"]["theme"], "a");
    }

    // ---- S3 / Gist 纯逻辑测试 ----

    #[test]
    fn hmac_sha256_matches_rfc4231_vector() {
        let out = hmac_sha256(b"key", b"The quick brown fox jumps over the lazy dog");
        let hex = out.iter().map(|b| format!("{b:02x}")).collect::<String>();
        assert_eq!(
            hex,
            "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8"
        );
    }

    #[test]
    fn s3_config_dedicated_fields_and_defaults() {
        let server = json!({
            "endpoint": "http://localhost:9000/",
            "bucket": "nexus-backup",
            "region": "us-east-2",
            "access_key": "AKID",
            "secret_key": "SECRET",
            "object_key": "sync/nexus.nexus-backup",
        });
        let cfg = parse_s3_config(&server).unwrap();
        assert_eq!(cfg.endpoint, "http://localhost:9000");
        assert_eq!(cfg.region, "us-east-2");
        assert_eq!(cfg.bucket, "nexus-backup");
        assert_eq!(cfg.key, "sync/nexus.nexus-backup");
        assert_eq!(cfg.access_key, "AKID");
        assert_eq!(cfg.secret_key, "SECRET");
        assert_eq!(cfg.session_token, "");
        assert!(cfg.path_style); // 自定义端点默认路径风格
    }

    #[test]
    fn s3_config_generic_fields_fallback() {
        let server = json!({
            "target": "generic-bucket", "username": "USER", "password": "PASS",
            "branch": "eu-west-1", "path": "/generic-key", "token": "SESSION",
            "region": "ap-south-1", "access_key": "DEDICATED",
        });
        let cfg = parse_s3_config(&server).unwrap();
        assert_eq!(cfg.bucket, "generic-bucket");
        assert_eq!(cfg.access_key, "DEDICATED");
        assert_eq!(cfg.secret_key, "PASS");
        assert_eq!(cfg.region, "ap-south-1");
        assert_eq!(cfg.key, "generic-key");
        assert_eq!(cfg.session_token, "SESSION");
        assert!(!cfg.path_style);
        assert_eq!(cfg.endpoint, "");
    }

    #[test]
    fn s3_config_requires_bucket_and_credentials() {
        let err = parse_s3_config(&json!({"access_key":"A","secret_key":"B"})).unwrap_err();
        assert!(err.contains("bucket"));
        let err = parse_s3_config(&json!({"bucket":"b"})).unwrap_err();
        assert!(err.contains("access_key"));
    }

    #[test]
    fn s3_uri_encoding_and_locations() {
        assert_eq!(s3_uri_encode("a b/c~d+e"), "a%20b%2Fc~d%2Be");
        let cfg = S3Config {
            endpoint: String::new(),
            region: "us-east-1".into(),
            bucket: "my-bucket".into(),
            key: "a/b c.json".into(),
            access_key: "A".into(),
            secret_key: "B".into(),
            session_token: String::new(),
            path_style: false,
        };
        let (url, host, uri) = s3_object_location(&cfg);
        assert_eq!(
            url,
            "https://my-bucket.s3.us-east-1.amazonaws.com/a/b%20c.json"
        );
        assert_eq!(host, "my-bucket.s3.us-east-1.amazonaws.com");
        assert_eq!(uri, "/a/b%20c.json");
        let cfg2 = S3Config {
            path_style: true,
            ..cfg.clone()
        };
        let (url2, host2, uri2) = s3_object_location(&cfg2);
        assert_eq!(
            url2,
            "https://s3.us-east-1.amazonaws.com/my-bucket/a/b%20c.json"
        );
        assert_eq!(host2, "s3.us-east-1.amazonaws.com");
        assert_eq!(uri2, "/my-bucket/a/b%20c.json");
        let cfg3 = S3Config {
            endpoint: "http://127.0.0.1:9000/".into(),
            path_style: false,
            ..cfg
        };
        let (url3, host3, uri3) = s3_object_location(&cfg3);
        assert_eq!(url3, "http://127.0.0.1:9000/my-bucket/a/b%20c.json");
        assert_eq!(host3, "127.0.0.1:9000");
        assert_eq!(uri3, "/my-bucket/a/b%20c.json");
    }

    #[test]
    fn sigv4_headers_are_deterministic_and_include_session_token() {
        let a = s3_sigv4_headers(
            "AKID",
            "SECRET",
            "us-east-1",
            "GET",
            "s3.us-east-1.amazonaws.com",
            "/bucket/key",
            b"",
            "20260101T000000Z",
            "",
        );
        let b = s3_sigv4_headers(
            "AKID",
            "SECRET",
            "us-east-1",
            "GET",
            "s3.us-east-1.amazonaws.com",
            "/bucket/key",
            b"",
            "20260101T000000Z",
            "",
        );
        assert_eq!(a, b);
        let auth = a
            .iter()
            .find(|(k, _)| k == "Authorization")
            .unwrap()
            .1
            .clone();
        assert!(auth.starts_with("AWS4-HMAC-SHA256 Credential="));
        assert!(auth.contains("SignedHeaders=host;x-amz-content-sha256;x-amz-date"));
        let sig = auth.rsplit(", Signature=").next().unwrap();
        assert_eq!(sig.len(), 64);
        assert!(sig.chars().all(|c| c.is_ascii_hexdigit()));
        let c = s3_sigv4_headers(
            "AKID",
            "SECRET",
            "us-east-1",
            "GET",
            "s3.us-east-1.amazonaws.com",
            "/bucket/key",
            b"",
            "20260101T000000Z",
            "TOKEN",
        );
        let auth_c = c
            .iter()
            .find(|(k, _)| k == "Authorization")
            .unwrap()
            .1
            .clone();
        assert!(auth_c.contains("x-amz-security-token"));
        assert!(c
            .iter()
            .any(|(k, v)| k == "x-amz-security-token" && v == "TOKEN"));
        let d = s3_sigv4_headers(
            "AKID",
            "SECRET",
            "us-east-1",
            "GET",
            "s3.us-east-1.amazonaws.com",
            "/bucket/key",
            b"other",
            "20260101T000000Z",
            "",
        );
        assert_ne!(a, d);
    }

    #[test]
    fn gist_config_and_urls() {
        let server = json!({"target":"abc123","token":"TOK","path":"custom.name"});
        let cfg = parse_gist_config(&server).unwrap();
        assert_eq!(cfg.gist_id, "abc123");
        assert_eq!(cfg.filename, "custom.name");
        assert_eq!(cfg.description, "Nexus sync");
        assert_eq!(
            gist_api_url("/abc123/"),
            "https://api.github.com/gists/abc123"
        );
        let dedicated = json!({"gist_id":"g1","token":"TOK","filename":"f1","description":"desc"});
        let cfg2 = parse_gist_config(&dedicated).unwrap();
        assert_eq!(cfg2.filename, "f1");
        assert_eq!(cfg2.description, "desc");
        assert_eq!(cfg2.filename, "f1");
        assert!(parse_gist_config(&json!({"token":"T"})).is_err());
        assert!(parse_gist_config(&json!({"gist_id":"g"})).is_err());
    }

    #[test]
    fn gist_json_helpers() {
        let info = json!({
            "files": {
                "nexus.nexus-backup": {
                    "filename": "nexus.nexus-backup",
                    "content": "{\"format\":\"nexus-backup\"}",
                    "raw_url": "https://gist.githubusercontent.com/u/g/raw/nexus.nexus-backup",
                    "truncated": false
                }
            }
        });
        assert_eq!(
            gist_extract_content(&info, "nexus.nexus-backup")
                .unwrap()
                .unwrap(),
            "{\"format\":\"nexus-backup\"}"
        );
        assert_eq!(
            gist_raw_url(&info, "nexus.nexus-backup").unwrap(),
            "https://gist.githubusercontent.com/u/g/raw/nexus.nexus-backup"
        );
        let truncated = json!({"files":{"f":{"filename":"f","content":"x","truncated":true}}});
        assert_eq!(gist_extract_content(&truncated, "f").unwrap(), None);
        assert!(gist_extract_content(&truncated, "missing").is_err());
        let cfg = GistConfig {
            gist_id: "g".into(),
            filename: "f".into(),
            token: "T".into(),
            description: "d".into(),
        };
        let body = gist_patch_body(&cfg, "hello");
        assert_eq!(body["description"], "d");
        assert_eq!(body["files"]["f"]["content"], "hello");
    }
}
