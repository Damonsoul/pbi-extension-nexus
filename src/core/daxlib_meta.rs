//! DAXLIB 函数市场 / 包元数据校验（纯 Rust 子集）。
//!
//! 对齐 Python 版 `src/dax_cli/repository.py` 的下列结构：
//! - `_process_tree` / `_merge_trees`：`daxlib-tree.json` 的 GitHub tree 路径解析；
//! - `fetch_local_packages`：`manifest.daxlib` 的 `id` / `version` / `authors` /
//!   `description` / `tags` 字段，以及「目录同时含 manifest.daxlib 与 lib/functions.tmdl」；
//! - `save_local_package` / `update_local_package_meta` / `import_local_package`：
//!   包目录名净化、版本号格式、zip 内 `manifest.daxlib` + `lib/functions.tmdl` 结构；
//! - `_norm_tags` / `_ver_key` / `_compute_sig` / `parse_daxlib_functions` /
//!   `strip_preview_blocks`：标签归一化、版本排序、内容签名、函数元数据与预览块。
//!
//! 本文件不依赖 `core::local_lib` / `Config`，便于独立测试与后续接入。

use regex::Regex;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::Path;

/// 对应 `repository.py` 的 `CDN_BASE_URL`。
const CDN_BASE_URL: &str = "https://cdn.jsdelivr.net/gh/daxlib/daxlib@main/";
/// 压缩包条目允许的最大层级（含文件名），防止过深目录。
const MAX_ZIP_DEPTH: usize = 8;
/// `safe_slug` 的最大输出长度。
const MAX_SLUG_LEN: usize = 80;

pub fn nonempty_str(v: Option<&Value>) -> Option<&str> {
    v.and_then(|x| x.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn fn_head_regex() -> Regex {
    // repository.py: _FN_RE = r"^\s*function\s+['\"]?([^'\"\n=]+?)['\"]?\s*=" (IGNORECASE)
    Regex::new(r#"(?i)^\s*function\s+['"]?([^'"\n=]+?)['"]?\s*="#).unwrap()
}

fn annot_regex() -> Regex {
    Regex::new(r#"(?i)^\s*annotation\s+"#).unwrap()
}

fn preview_start_regex() -> Regex {
    Regex::new(r#"(?i)^@preview\s*$"#).unwrap()
}

fn preview_end_regex() -> Regex {
    Regex::new(r#"(?i)^@end-preview\s*$"#).unwrap()
}

// ---------------------------------------------------------------------------
// manifest.json / manifest.daxlib
// ---------------------------------------------------------------------------

/// 解析 `manifest.daxlib` 或 `skill.json` 并做字段校验。
///
/// 必填：非空字符串 `id` / `version`（真实 daxlib manifest 没有 `name`，
/// 故 `name` 为可选字段，缺省时由调用方用 `id` 兜底）。
/// 可选但出现时必须类型正确：`name` / `authors` / `description` /
/// `releaseNotes` / `projectUrl` / `repositoryUrl` / `readme` / `icon` /
/// `$schema`（字符串）；`tags`（字符串或数组，对应 `_norm_tags`）；
/// `dependencies`（数组，元素为含非空 `id` 的对象，可选 `version`）。
/// `functions`（skill.json 风格）出现时必须是数组，且每个元素至少有非空的
/// `name` 与 `expression`。
///
/// 成功时原样返回 JSON 对象（保留 description/authors/tags 等扩展字段）。
pub fn parse_manifest(text: &str) -> Result<Value, String> {
    let cleaned = text.trim_start_matches('\u{feff}').trim();
    let v: Value =
        serde_json::from_str(cleaned).map_err(|e| format!("manifest JSON 解析失败: {}", e))?;
    let obj = v
        .as_object()
        .ok_or_else(|| "manifest 顶层必须是 JSON 对象".to_string())?;

    for key in ["id", "version"] {
        if nonempty_str(obj.get(key)).is_none() {
            return Err(format!("manifest 缺少必填字段: {}", key));
        }
    }

    // Python 会直接读取这些字段，类型不符必须报错，避免后续静默降级。
    for key in [
        "name",
        "authors",
        "description",
        "releaseNotes",
        "projectUrl",
        "repositoryUrl",
        "readme",
        "icon",
        "$schema",
    ] {
        if let Some(val) = obj.get(key) {
            if !val.is_string() {
                return Err(format!("manifest 字段 {} 必须是字符串", key));
            }
        }
    }

    if let Some(tags) = obj.get("tags") {
        if !tags.is_string() && !tags.is_array() {
            return Err("tags 必须是字符串或数组".to_string());
        }
    }

    // skill.json 风格：functions[] 必须含 name / expression
    if let Some(fv) = obj.get("functions") {
        let arr = fv
            .as_array()
            .ok_or_else(|| "functions 必须是数组".to_string())?;
        for (i, f) in arr.iter().enumerate() {
            let fo = f
                .as_object()
                .ok_or_else(|| format!("functions[{}] 必须是对象", i))?;
            for key in ["name", "expression"] {
                if nonempty_str(fo.get(key)).is_none() {
                    return Err(format!("functions[{}] 缺少必填字段: {}", i, key));
                }
            }
        }
    }

    // daxlib 风格：dependencies[] 元素必须含 id，version 可选但须非空
    if let Some(dv) = obj.get("dependencies") {
        let arr = dv
            .as_array()
            .ok_or_else(|| "dependencies 必须是数组".to_string())?;
        for (i, d) in arr.iter().enumerate() {
            let dobj = d
                .as_object()
                .ok_or_else(|| format!("dependencies[{}] 必须是对象", i))?;
            if nonempty_str(dobj.get("id")).is_none() {
                return Err(format!("dependencies[{}] 缺少必填字段: id", i));
            }
            if let Some(wv) = dobj.get("version") {
                if nonempty_str(Some(wv)).is_none() {
                    return Err(format!("dependencies[{}].version 必须是非空字符串", i));
                }
            }
        }
    }

    Ok(v)
}

/// 对应 `fetch_local_packages` 的元数据归一化结果。
///
/// `id` 必填，`name` 缺省取 `id`，`version` 缺省 `1.0.0`，
/// `authors` 缺省 `User`，`description` 缺省空串，`tags` 经 `_norm_tags` 归一化。
pub fn manifest_meta(text: &str) -> Result<Value, String> {
    let v = parse_manifest(text)?;
    let obj = v.as_object().expect("parse_manifest 已校验顶层为对象");
    let id = nonempty_str(obj.get("id")).unwrap_or("package");
    let name = nonempty_str(obj.get("name")).unwrap_or(id);
    let version = nonempty_str(obj.get("version")).unwrap_or("1.0.0");
    let authors = nonempty_str(obj.get("authors")).unwrap_or("User");
    let description = obj.get("description").and_then(Value::as_str).unwrap_or("");
    let null = Value::Null;
    let tags = normalize_tags(obj.get("tags").unwrap_or(&null));
    Ok(json!({
        "id": id,
        "name": name,
        "version": version,
        "authors": authors,
        "description": description,
        "tags": tags,
        "source": "local",
    }))
}

/// 对应 Python `_norm_tags`：字符串按逗号切分并 strip；数组逐元素 `str(t).strip()`；
/// 其它类型返回空列表。
pub fn normalize_tags(raw: &Value) -> Vec<String> {
    match raw {
        Value::String(s) => s
            .split(',')
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(str::to_string)
            .collect(),
        Value::Array(a) => a
            .iter()
            .map(|v| match v {
                Value::String(s) => s.trim().to_string(),
                other => other.to_string().trim().to_string(),
            })
            .filter(|t| !t.is_empty())
            .collect(),
        _ => Vec::new(),
    }
}

// ---------------------------------------------------------------------------
// 名称 / 版本解析
// ---------------------------------------------------------------------------

/// 生成一个安全的包目录名：仅保留 `[a-z0-9._-]`，其余字符替换为 `_`。
///
/// 大写字母先折叠为小写；按字符截断到 80；结果为空时返回 `"package"`。
pub fn safe_slug(s: &str) -> String {
    let mut out: String = s
        .to_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .take(MAX_SLUG_LEN)
        .collect();
    if out.is_empty() {
        out.push_str("package");
    }
    out
}

/// 对应 Python `re.sub(r'[\\/*?:"<>|]', "", name)`：删除 9 个 Windows 非法字符，
/// 不做大小写折叠、不截断、不做替换。与 `safe_slug` 是两套不同语义。
pub fn sanitize_package_name(s: &str) -> String {
    s.chars()
        .filter(|c| !matches!(c, '\\' | '/' | '*' | '?' | ':' | '"' | '<' | '>' | '|'))
        .collect()
}

/// 宽松语义化版本：`x.y.z`，允许 `v` / `V` 前缀与 `-suffix`。
pub fn semver_ok(s: &str) -> bool {
    let mut t = s.trim();
    if let Some(rest) = t.strip_prefix('v').or_else(|| t.strip_prefix('V')) {
        t = rest;
    }
    if t.is_empty() {
        return false;
    }
    let mut parts = t.splitn(2, '-');
    let main = parts.next().unwrap_or("");
    if let Some(suffix) = parts.next() {
        if suffix.is_empty()
            || !suffix
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        {
            return false;
        }
    }
    let nums: Vec<&str> = main.split('.').collect();
    if nums.len() != 3 {
        return false;
    }
    nums.iter()
        .all(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()))
}

/// 对应 Python `update_local_package_meta` 的
/// `re.fullmatch(r"\d+(\.\d+){0,3}", v)`：1–4 个纯数字段，
/// 不接受 `v` 前缀、预发布后缀或空段。
pub fn version_ok(s: &str) -> bool {
    let t = s.trim();
    let mut count = 0usize;
    for part in t.split('.') {
        count += 1;
        if count > 4 || part.is_empty() || !part.chars().all(|c| c.is_ascii_digit()) {
            return false;
        }
    }
    count >= 1
}

/// 对应 Python `update_local_package_meta` 抛出 `ValueError` 时的原文提示。
pub fn validate_version(v: &str) -> Result<(), String> {
    if version_ok(v) {
        Ok(())
    } else {
        Err("版本号格式不对，应为 1.0.0 / 1.2 这样的数字段".to_string())
    }
}

/// `_ver_key` 的 Rust 等价：主版本数值优先，预发布版低于正式版。
///
/// 返回 `(数值段, 是否正式版, 预发布标识)`；直接比较即可得到 Python
/// `sorted(..., key=_ver_key, reverse=True)` 的顺序。
pub fn version_key(v: &str) -> (Vec<i64>, bool, String) {
    let (main, pre) = match v.split_once('-') {
        Some((m, p)) => (m, Some(p)),
        None => (v, None),
    };
    let mut nums: Vec<i64> = main
        .split('.')
        .map(|p| p.parse::<i64>().unwrap_or(0))
        .collect();
    while nums.len() < 3 {
        nums.push(0);
    }
    nums.truncate(3);
    (nums, pre.is_none(), pre.unwrap_or("").to_string())
}

/// 按 `_ver_key` 逆序（最新版在前）排序版本列表。
pub fn sort_versions(versions: &[String]) -> Vec<String> {
    let mut v = versions.to_vec();
    v.sort_by(|a, b| version_key(b).cmp(&version_key(a)));
    v
}

// ---------------------------------------------------------------------------
// 市场 ID 解析
// ---------------------------------------------------------------------------

/// 从 `daxlib-tree.json` 的 `{"tree":[{"path":...}]}` 结构中解析某个包。
///
/// 命中 `packages/<字母>/<包>/<版本>/manifest.daxlib` 与
/// `.../lib/functions.tmdl` 两个文件才视为可用版本（对应 `_process_tree`）。
/// `version` 为空时取最新版。返回项含 `manifest_rel` / `tmdl_rel` /
/// `manifest_url` / `tmdl_url` / `install_dir` / `versions`（数组）/
/// `version_map`（Python `entry["versions"]` 的对象形式）。
pub fn resolve_market_entry(tree: &Value, id: &str, version: &str) -> Result<Value, String> {
    let id = id.trim();
    if id.is_empty() {
        return Err("包名不能为空".to_string());
    }
    let wanted = version.trim();
    let items = tree
        .get("tree")
        .and_then(|v| v.as_array())
        .or_else(|| tree.as_array())
        .ok_or_else(|| "市场索引缺少 tree 数组".to_string())?;

    // Python PACKAGE_VERSION_RE = re.compile(
    //   r"packages/([a-z])/([^/]+)/([^/]+)/(manifest\.daxlib|lib/functions\.tmdl)")
    // 用 .match() 而非 fullmatch：末段之后允许多余路径段。
    let mut found: BTreeMap<String, (Option<String>, Option<String>)> = BTreeMap::new();
    let mut original_name = id.to_string();
    for item in items {
        let path = match item.get("path").and_then(|v| v.as_str()) {
            Some(p) => p,
            None => continue,
        };
        let seg: Vec<&str> = path.split('/').collect();
        if seg.len() < 5 || seg[0] != "packages" {
            continue;
        }
        let letter = seg[1];
        if letter.len() != 1 || !letter.chars().all(|c| c.is_ascii_lowercase()) {
            continue;
        }
        let pkg = seg[2];
        let ver = seg[3];
        if pkg.is_empty() || ver.is_empty() || !pkg.eq_ignore_ascii_case(id) {
            continue;
        }
        original_name = pkg.to_string();
        let is_manifest = seg[4] == "manifest.daxlib";
        let is_tmdl =
            seg[4] == "lib" && seg.get(5).map(|s| *s == "functions.tmdl").unwrap_or(false);
        if !is_manifest && !is_tmdl {
            continue;
        }
        let rel = if is_manifest {
            format!("{letter}/{pkg}/{ver}/manifest.daxlib")
        } else {
            format!("{letter}/{pkg}/{ver}/lib/functions.tmdl")
        };
        let slot = found.entry(ver.to_string()).or_insert((None, None));
        if is_manifest {
            slot.0 = Some(rel);
        } else {
            slot.1 = Some(rel);
        }
    }

    // 与 _process_tree 一致：缺少任一文件的版本不进入结果。
    found.retain(|_, v| v.0.is_some() && v.1.is_some());
    if found.is_empty() {
        return Err(format!("市场中未找到包: {}", id));
    }

    let resolved = if wanted.is_empty() {
        found
            .keys()
            .max_by(|a, b| version_key(a).cmp(&version_key(b)))
            .cloned()
            .unwrap()
    } else if found.contains_key(wanted) {
        wanted.to_string()
    } else {
        return Err(format!("市场中未找到包 {} 的版本 {}", id, wanted));
    };

    let (mrel, trel) = found.get(&resolved).unwrap();
    let manifest_rel = mrel.clone().unwrap();
    let tmdl_rel = trel.clone().unwrap();
    let letter = manifest_rel.split('/').next().unwrap_or("a").to_string();
    let versions: Vec<String> = sort_versions(&found.keys().cloned().collect::<Vec<_>>());

    let mut version_map = Map::new();
    for v in &versions {
        let (m, t) = found.get(v).unwrap();
        let m = m.clone().unwrap();
        let t = t.clone().unwrap();
        version_map.insert(
            v.clone(),
            json!({
                "manifest_rel": m.clone(),
                "tmdl_rel": t.clone(),
                "manifest_url": format!("{}packages/{}", CDN_BASE_URL, m),
                "tmdl_url": format!("{}packages/{}", CDN_BASE_URL, t),
            }),
        );
    }

    Ok(json!({
        "id": id,
        "name": original_name,
        "version": resolved,
        "source": "online",
        "description": "加载中...",
        "authors": "...",
        "tags": [],
        "manifest_rel": manifest_rel.clone(),
        "tmdl_rel": tmdl_rel.clone(),
        "manifest_url": format!("{}packages/{}", CDN_BASE_URL, manifest_rel),
        "tmdl_url": format!("{}packages/{}", CDN_BASE_URL, tmdl_rel),
        "install_dir": format!("{}/{}/{}", letter, original_name, resolved),
        "versions": versions,
        "version_map": version_map,
    }))
}

// ---------------------------------------------------------------------------
// 目录 / zip 结构校验
// ---------------------------------------------------------------------------

/// 校验包目录：返回 `{valid, issues:[...], manifest}`。
///
/// 检查项：
/// - 目录存在且为目录；
/// - `manifest.daxlib`（或 `skill.json`）存在且通过 `parse_manifest`；
/// - Python `fetch_local_packages` 要求 daxlib 目录**同时**含
///   `manifest.daxlib` 与 `lib/functions.tmdl`；
/// - manifest 中引用了外部文件的 function 路径安全且文件可读；
/// - `lib/functions.tmdl` 可读且通过 `validate_function_tmdl`。
///
/// 校验问题写入 `issues`，不通过 Err 抛出，调用方总能拿到结构化结果。
pub fn validate_package_dir(path: &Path) -> Result<Value, String> {
    let mut issues: Vec<String> = Vec::new();
    let mut manifest = Value::Null;

    if !path.exists() {
        issues.push("包目录不存在".to_string());
    } else if !path.is_dir() {
        issues.push("包路径不是目录".to_string());
    } else {
        let manifest_path = path.join("manifest.daxlib");
        let tmdl_path = path.join("lib").join("functions.tmdl");
        let has_daxlib_manifest = manifest_path.is_file();

        let mtext = std::fs::read_to_string(&manifest_path)
            .or_else(|_| std::fs::read_to_string(path.join("skill.json")));
        match mtext {
            Ok(txt) => match parse_manifest(&txt) {
                Ok(v) => manifest = v,
                Err(e) => issues.push(format!("manifest 校验失败: {}", e)),
            },
            Err(_) => issues.push("缺少 manifest.daxlib 或 skill.json".to_string()),
        }

        if has_daxlib_manifest && !tmdl_path.is_file() {
            issues.push("缺少 lib/functions.tmdl".to_string());
        }

        if !manifest.is_null() {
            if let Some(arr) = manifest.get("functions").and_then(|v| v.as_array()) {
                for (i, f) in arr.iter().enumerate() {
                    for key in ["file", "path", "source", "source_file"] {
                        let rel = match f.get(key).and_then(|v| v.as_str()) {
                            Some(r) if !r.trim().is_empty() => r.replace('\\', "/"),
                            _ => continue,
                        };
                        if rel.starts_with('/')
                            || (rel.len() >= 2 && rel.as_bytes()[1] == b':')
                            || rel.split('/').any(|s| s == "..")
                        {
                            issues.push(format!("functions[{}].{} 含不安全路径", i, key));
                            continue;
                        }
                        let target = path.join(&rel);
                        if let Err(e) = std::fs::read_to_string(&target) {
                            issues.push(format!("functions[{}] 文件不可读 {}: {}", i, rel, e));
                        }
                    }
                }
            }
            if tmdl_path.exists() {
                match std::fs::read_to_string(&tmdl_path) {
                    Ok(code) => {
                        let ferrs = validate_function_tmdl(&code);
                        if !ferrs.is_empty() {
                            issues.push(format!(
                                "lib/functions.tmdl 函数定义未通过校验：{}",
                                ferrs.join("；")
                            ));
                        }
                    }
                    Err(e) => issues.push(format!("lib/functions.tmdl 不可读: {}", e)),
                }
            }
        }
    }

    let valid = issues.is_empty();
    Ok(json!({"valid": valid, "issues": issues, "manifest": manifest}))
}

/// 校验 .daxlib(zip) 内的条目名：拒绝路径穿越、绝对路径与过深目录，
/// 并按 Python `import_local_package` 要求检查包结构：
/// - 必须存在 `manifest.daxlib`（根目录或一层前缀下均可）；
/// - 同前缀下必须存在 `lib/functions.tmdl`。
///
/// 全部安全时返回 `{valid:true, count, entries, manifest, tmdl}`；
/// 否则 Err 汇总所有问题（含 Python 原文 "包内缺少 manifest.daxlib" /
/// "包内缺少 lib/functions.tmdl"）。
pub fn validate_zip_entries(entries: &[String]) -> Result<Value, String> {
    let mut issues: Vec<String> = Vec::new();
    let mut cleaned: Vec<Value> = Vec::new();
    let mut normalized_names: Vec<String> = Vec::new();
    for raw in entries {
        let name = raw.replace('\\', "/");
        if name.is_empty() {
            issues.push("压缩包内存在空路径".to_string());
            continue;
        }
        if name.contains('\0') {
            issues.push(format!("路径含非法字符: {}", raw));
            continue;
        }
        let trimmed = name.trim_end_matches('/');
        if trimmed.is_empty() {
            issues.push(format!("非法目录条目: {}", raw));
            continue;
        }
        if trimmed.starts_with('/')
            || trimmed.starts_with("//")
            || (trimmed.len() >= 2 && trimmed.as_bytes()[1] == b':')
        {
            issues.push(format!("绝对路径不被允许: {}", raw));
            continue;
        }
        let segs: Vec<&str> = trimmed.split('/').collect();
        if segs.iter().any(|s| *s == ".." || *s == ".") {
            issues.push(format!("路径穿越不被允许: {}", raw));
            continue;
        }
        if segs.len() > MAX_ZIP_DEPTH {
            issues.push(format!("目录层级过深（上限 {}）: {}", MAX_ZIP_DEPTH, raw));
            continue;
        }
        cleaned.push(json!({"entry": raw, "normalized": trimmed}));
        normalized_names.push(trimmed.to_string());
    }

    // Python: names = [n for n in zf.namelist() if not n.endswith("/")]
    //         manifest_name = next((n for n in names if n == "manifest.daxlib"
    //                               or n.endswith("/manifest.daxlib")), None)
    //         prefix = manifest_name[:-len("manifest.daxlib")]
    //         tmdl_name = prefix + "lib/functions.tmdl"
    let manifest_name = normalized_names
        .iter()
        .find(|n| n.as_str() == "manifest.daxlib" || n.ends_with("/manifest.daxlib"))
        .cloned();
    let (manifest_name, tmdl_name) = match manifest_name {
        Some(m) => {
            let prefix = &m[..m.len() - "manifest.daxlib".len()];
            (
                Some(m.clone()),
                Some(format!("{}lib/functions.tmdl", prefix)),
            )
        }
        None => (None, None),
    };
    if manifest_name.is_none() {
        issues.push("包内缺少 manifest.daxlib".to_string());
    } else if !normalized_names.contains(tmdl_name.as_ref().unwrap()) {
        issues.push("包内缺少 lib/functions.tmdl".to_string());
    }

    if !issues.is_empty() {
        return Err(issues.join("; "));
    }
    Ok(json!({
        "valid": true,
        "count": cleaned.len(),
        "entries": cleaned,
        "manifest": manifest_name.unwrap(),
        "tmdl": tmdl_name.unwrap(),
    }))
}

// ---------------------------------------------------------------------------
// TMDL 函数结构 / 函数元数据（repository.py 调用 local_lib.validate_function_tmdl）
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
struct FnBlock {
    name: String,
    start: usize,
    end: usize,
}

fn fn_head_name(line: &str) -> Option<String> {
    fn_head_regex().captures(line).map(|c| {
        c.get(1)
            .unwrap()
            .as_str()
            .trim()
            .trim_matches(|c| c == '\'' || c == '"')
            .to_string()
    })
}

fn is_top_level_statement(line: &str) -> bool {
    if line.trim().is_empty() {
        return false;
    }
    if line
        .chars()
        .next()
        .map(char::is_whitespace)
        .unwrap_or(false)
    {
        return false;
    }
    if line.trim_start().starts_with("///") {
        return false;
    }
    true
}

/// 对应 local_lib.py `parse_blocks`（以函数头为锚，向上吃 /// 文档，
/// 向下截止到下一个函数的文档或顶层语句）。
fn fn_blocks(code: &str) -> Vec<FnBlock> {
    let lines: Vec<&str> = code.split('\n').collect();
    let heads: Vec<(usize, String)> = lines
        .iter()
        .enumerate()
        .filter_map(|(i, l)| fn_head_name(l).map(|n| (i, n)))
        .collect();
    let mut out = Vec::new();
    for (idx, (head, name)) in heads.iter().enumerate() {
        let mut start = *head;
        let mut j = *head;
        while j > 0 && lines[j - 1].trim_start().starts_with("///") {
            j -= 1;
            start = j;
        }
        let limit = if idx + 1 < heads.len() {
            let next_head = heads[idx + 1].0;
            let mut limit = next_head;
            while limit > 0 && lines[limit - 1].trim_start().starts_with("///") {
                limit -= 1;
            }
            limit
        } else {
            lines.len()
        };
        let mut end = limit;
        for k in (*head + 1)..limit {
            if is_top_level_statement(lines[k]) {
                end = k;
                break;
            }
        }
        out.push(FnBlock {
            name: name.clone(),
            start,
            end,
        });
    }
    out
}

/// 对应 local_lib.py `_scan_balance`：跳过字符串字面量（DAX 用 `""` 转义），
/// 检查括号配对与双引号闭合。
fn scan_balance(text: &str) -> Option<String> {
    let chars: Vec<char> = text.chars().collect();
    let mut depth = [0i32; 3]; // ( [ {
    let mut in_str = false;
    let mut i = 0usize;
    while i < chars.len() {
        let ch = chars[i];
        if in_str {
            if ch == '"' {
                if i + 1 < chars.len() && chars[i + 1] == '"' {
                    i += 2;
                    continue;
                }
                in_str = false;
            }
            i += 1;
            continue;
        }
        match ch {
            '"' => in_str = true,
            '(' => depth[0] += 1,
            '[' => depth[1] += 1,
            '{' => depth[2] += 1,
            ')' | ']' | '}' => {
                let idx = match ch {
                    ')' => 0,
                    ']' => 1,
                    _ => 2,
                };
                depth[idx] -= 1;
                if depth[idx] < 0 {
                    return Some(format!("存在多余的右括号 `{}`", ch));
                }
            }
            _ => {}
        }
        i += 1;
    }
    if in_str {
        return Some("字符串引号未闭合（缺少结尾的 `\"`）".to_string());
    }
    let mut missing = Vec::new();
    if depth[0] > 0 {
        missing.push(format!("`(`×{}", depth[0]));
    }
    if depth[1] > 0 {
        missing.push(format!("`[`×{}", depth[1]));
    }
    if depth[2] > 0 {
        missing.push(format!("`{{`×{}", depth[2]));
    }
    if missing.is_empty() {
        None
    } else {
        Some(format!("括号不配对，缺少 {}", missing.join("、")))
    }
}

/// 对应 local_lib.py `validate_function_tmdl`：文本级结构校验，返回错误列表
/// （空列表表示通过）。repository.py 的 `save_local_package` /
/// `import_local_package` 用 `"函数定义未通过校验：" + "；".join(errors)` 抛出。
pub fn validate_function_tmdl(code: &str) -> Vec<String> {
    let mut errors = Vec::new();
    let text = code.trim();
    if text.is_empty() {
        return vec!["函数定义不能为空".to_string()];
    }
    let lines: Vec<&str> = text.split('\n').collect();
    let blocks = fn_blocks(text);
    if blocks.is_empty() {
        return vec!["未找到函数定义，需要形如 `function '包名.函数名' =` 开头的一行".to_string()];
    }
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for b in &blocks {
        let piece = lines[b.start..b.end.min(lines.len())]
            .concat()
            .trim()
            .to_string();
        if piece.is_empty() {
            continue;
        }
        if !seen.insert(b.name.to_lowercase()) {
            errors.push(format!("同一段文本里函数名重复：{}", b.name));
        }
        let sig_region = piece.split("=>").next().unwrap_or("");
        if !sig_region.contains('(') {
            errors.push(format!(
                "函数 `{}` 的参数列表缺失（应形如 `(参数 : 类型) =>`）",
                b.name
            ));
        }
        if !piece.contains("=>") {
            errors.push(format!("函数 `{}` 缺少 `=>` 函数体", b.name));
        }
        if let Some(err) = scan_balance(&piece) {
            errors.push(format!("函数 `{}`：{}", b.name, err));
        }
    }
    errors
}

/// 对应 Python `_split_preview`：从 `///` 文档行里拆出
/// `@preview` … `@end-preview` 块；未闭合的块原样退回文档，绝不吞内容。
fn split_preview(doc_lines: &[String]) -> (Vec<String>, String) {
    let mut doc: Vec<String> = Vec::new();
    let mut preview: Vec<String> = Vec::new();
    let mut in_preview = false;
    let start_re = preview_start_regex();
    let end_re = preview_end_regex();
    for raw in doc_lines {
        let stripped = raw.trim();
        if start_re.is_match(stripped) {
            in_preview = true;
            preview.clear();
            continue;
        }
        if end_re.is_match(stripped) {
            in_preview = false;
            continue;
        }
        if in_preview {
            preview.push(raw.clone());
        } else {
            doc.push(raw.clone());
        }
    }
    if in_preview {
        doc.extend(preview.iter().cloned());
        preview.clear();
    }
    let doc = doc.into_iter().map(|d| d.trim().to_string()).collect();
    (doc, preview.join("\n").trim().to_string())
}

/// 对应 Python `strip_preview_blocks`：删除 TMDL 里的样例 HTML 预览块及标记行，
/// 其余 `///` 文档注释保留；遇到非注释行时自动结束，防止未闭合标记吞掉函数体。
pub fn strip_preview_blocks(code: &str) -> String {
    if code.is_empty() {
        return code.to_string();
    }
    let mut out: Vec<String> = Vec::new();
    let mut in_preview = false;
    let start_re = preview_start_regex();
    let end_re = preview_end_regex();
    for line in code.split('\n') {
        let stripped = line.trim_start();
        let is_doc = stripped.starts_with("///");
        let body = if is_doc { stripped[3..].trim() } else { "" };
        if is_doc && start_re.is_match(body) {
            in_preview = true;
            continue;
        }
        if is_doc && end_re.is_match(body) {
            in_preview = false;
            continue;
        }
        if in_preview && is_doc {
            continue;
        }
        if in_preview {
            in_preview = false;
        }
        out.push(line.to_string());
    }
    out.join("\n")
}

fn collapse_ws(s: &str) -> String {
    let mut out = String::new();
    let mut prev_ws = false;
    for c in s.chars() {
        if c.is_whitespace() {
            if !prev_ws {
                out.push(' ');
            }
            prev_ws = true;
        } else {
            out.push(c);
            prev_ws = false;
        }
    }
    out
}

/// 对应 Python `parse_daxlib_functions`：从 `lib/functions.tmdl` 解析函数元数据。
///
/// 返回 `[{"name","doc","preview_html","signature","body"}]`：
/// - `doc` 为紧邻函数上方 `///` 注释（已去前缀并 strip，预览块已拆出）；
/// - `preview_html` 为 `@preview`…`@end-preview` 内的 HTML（保留缩进）；
/// - `signature` 为声明起至首个 `=>` 行、压缩成单行的声明；
/// - `body` 为完整多行函数体（已剔除尾部空行与 `annotation` 包级元数据）。
pub fn parse_daxlib_functions(code: &str) -> Vec<Value> {
    if code.is_empty() {
        return Vec::new();
    }
    let lines: Vec<&str> = code.split('\n').collect();
    let n = lines.len();
    let fn_re = fn_head_regex();
    let annot_re = annot_regex();
    let mut funcs = Vec::new();
    let mut i = 0usize;
    while i < n {
        if let Some(m) = fn_re.captures(lines[i]) {
            let name = m
                .get(1)
                .unwrap()
                .as_str()
                .trim()
                .trim_matches(|c| c == '\'' || c == '"')
                .to_string();
            // 紧邻函数上方的 /// 文档（保留缩进，preview HTML 不能被吃掉）
            let mut doc_lines: Vec<String> = Vec::new();
            let mut j = i;
            while j > 0 && lines[j - 1].trim_start().starts_with("///") {
                j -= 1;
                doc_lines.insert(0, lines[j].trim_start()[3..].to_string());
            }
            let (doc_lines, preview_html) = split_preview(&doc_lines);
            // 函数体：从本行到下一个 function 或 EOF
            let mut body: Vec<&str> = vec![lines[i]];
            i += 1;
            while i < n && !fn_re.is_match(lines[i]) {
                body.push(lines[i]);
                i += 1;
            }
            while let Some(last) = body.last() {
                let s = last.trim();
                if s.is_empty() || annot_re.is_match(s) {
                    body.pop();
                } else {
                    break;
                }
            }
            let mut sig_parts: Vec<String> = Vec::new();
            for bl in &body {
                sig_parts.push(bl.trim().to_string());
                if bl.contains("=>") {
                    break;
                }
            }
            let signature = collapse_ws(&sig_parts.join(" "));
            let body_text = body.join("\n");
            funcs.push(json!({
                "name": name,
                "doc": doc_lines.join("\n"),
                "preview_html": preview_html,
                "signature": signature,
                "body": body_text.trim_end().to_string(),
            }));
            continue;
        }
        i += 1;
    }
    funcs
}

/// 对应 Python `_compute_sig`：UTF-8 内容的 SHA-256 十六进制摘要。
pub fn compute_sig(content: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(content.as_bytes());
    format!("{:x}", hasher.finalize())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_manifest_ok_with_functions() {
        let t = r#"{"id":"demo.math","name":"Demo Math","version":"1.2.0","functions":[{"name":"Demo.Add","expression":"1+1"}]}"#;
        let v = parse_manifest(t).unwrap();
        assert_eq!(v["id"], "demo.math");
        assert_eq!(v["version"], "1.2.0");
        assert_eq!(v["functions"][0]["name"], "Demo.Add");
    }

    #[test]
    fn parse_manifest_real_daxlib_without_name() {
        // 真实 daxlib manifest 没有 name 字段，必须能通过校验。
        let t = r#"{
          "$schema":"https://example.com/schema.json",
          "id":"DaxLib.Sample","version":"0.1.0-beta",
          "authors":"SQLBI,albertospelta","description":"sample",
          "tags":"DAX,SAMPLE",
          "dependencies":[{"id":"DaxLib.Records","version":"0.9.0-beta"}]
        }"#;
        let v = parse_manifest(t).unwrap();
        assert_eq!(v["id"], "DaxLib.Sample");
        assert!(v.get("name").is_none());
        assert_eq!(v["tags"], "DAX,SAMPLE");
    }

    #[test]
    fn parse_manifest_rejects_missing_or_bad() {
        assert!(parse_manifest(r#"{"name":"x","version":"1.0.0"}"#).is_err()); // 缺 id
        assert!(parse_manifest(r#"{"id":"x","name":"x"}"#).is_err()); // 缺 version
        assert!(parse_manifest(
            r#"{"id":"x","name":"x","version":"1.0.0","functions":[{"name":"f"}]}"#
        )
        .is_err());
        assert!(parse_manifest("not json").is_err());
        assert!(
            parse_manifest(r#"{"id":"x","name":"x","version":"1.0.0","functions":{}}"#).is_err()
        );
        assert!(parse_manifest(r#"[1,2,3]"#).is_err());
        assert!(parse_manifest("\u{feff}{\"id\":\"x\",\"version\":\"1.0.0\"}").is_ok());
    }

    #[test]
    fn parse_manifest_rejects_bad_field_types() {
        for bad in [
            r#"{"id":"x","version":"1.0.0","description":123}"#,
            r#"{"id":"x","version":"1.0.0","tags":{"a":1}}"#,
            r#"{"id":"x","version":"1.0.0","dependencies":{}}"#,
            r#"{"id":"x","version":"1.0.0","dependencies":[{"version":"1.0"}]}"#,
            r#"{"id":"x","version":"1.0.0","dependencies":[{"id":"y","version":""}]}"#,
        ] {
            assert!(parse_manifest(bad).is_err(), "{}", bad);
        }
    }

    #[test]
    fn manifest_meta_normalizes_fields() {
        let m = manifest_meta(
            r#"{"id":"Demo","version":"2.0","authors":"A,B","description":"d","tags":"X, Y,,Z"}"#,
        )
        .unwrap();
        assert_eq!(m["id"], "Demo");
        assert_eq!(m["name"], "Demo"); // name 缺省取 id
        assert_eq!(m["version"], "2.0");
        assert_eq!(m["authors"], "A,B");
        assert_eq!(m["tags"].as_array().unwrap().len(), 3);
    }

    #[test]
    fn normalize_tags_variants() {
        assert_eq!(normalize_tags(&json!("a, b ,, c")), vec!["a", "b", "c"]);
        assert_eq!(normalize_tags(&json!([" x ", "", 2])), vec!["x", "2"]);
        assert!(normalize_tags(&Value::Null).is_empty());
    }

    #[test]
    fn slug_is_ascii_lower_and_bounded() {
        assert_eq!(safe_slug("My Package!"), "my_package_");
        assert_eq!(safe_slug(""), "package");
        assert_eq!(safe_slug("A/B\\C"), "a_b_c");
        assert_eq!(safe_slug(&"x".repeat(100)).len(), MAX_SLUG_LEN);
    }

    #[test]
    fn sanitize_package_name_python_semantics() {
        // Python re.sub(r'[\\/*?:"<>|]', "", name)：删字符、不改大小写、不截断
        assert_eq!(sanitize_package_name("A/B\\C:D*E?F\"G<H>I|J"), "ABCDEFGHIJ");
        assert_eq!(
            sanitize_package_name("DaxLib.Sample 1.0"),
            "DaxLib.Sample 1.0"
        );
        assert!(sanitize_package_name("/\\:*?\"<>|").is_empty());
    }

    #[test]
    fn semver_accepts_loose_forms() {
        for ok in ["1.0.0", "v1.2.3", "V0.1.0-beta", "2.0.0-rc.1"] {
            assert!(semver_ok(ok), "{}", ok);
        }
        for bad in ["1.2", "abc", "1.2.3.4", "v", "1.2.x", "1.2.3-"] {
            assert!(!semver_ok(bad), "{}", bad);
        }
    }

    #[test]
    fn version_ok_python_rule() {
        for ok in ["1", "1.2", "1.2.3", "1.2.3.4"] {
            assert!(version_ok(ok), "{}", ok);
        }
        for bad in ["", "v1.2.3", "1.2.3-beta", "1.2.3.4.5", "1..2", "abc"] {
            assert!(!version_ok(bad), "{}", bad);
        }
    }

    #[test]
    fn validate_version_python_error_text() {
        assert!(validate_version("1.2.3.4").is_ok());
        assert_eq!(
            validate_version("v1.2.3").unwrap_err(),
            "版本号格式不对，应为 1.0.0 / 1.2 这样的数字段"
        );
        assert!(validate_version("1.2.3-beta").is_err());
    }

    #[test]
    fn version_sort_release_above_prerelease() {
        let versions = vec![
            "1.0.0-beta".to_string(),
            "2.0.0".to_string(),
            "1.0.0".to_string(),
            "0.9.0".to_string(),
        ];
        assert_eq!(
            sort_versions(&versions),
            vec!["2.0.0", "1.0.0", "1.0.0-beta", "0.9.0"]
        );
        assert!(version_key("1.0.0") > version_key("1.0.0-rc.1"));
    }

    fn sample_tree() -> Value {
        json!({"tree":[
            {"path":"packages/a/demo.math/0.1.0/manifest.daxlib"},
            {"path":"packages/a/demo.math/0.1.0/lib/functions.tmdl"},
            {"path":"packages/a/demo.math/1.0.0/manifest.daxlib"},
            {"path":"packages/a/demo.math/1.0.0/lib/functions.tmdl"},
            {"path":"packages/b/other.pkg/1.0.0/manifest.daxlib"},
            {"path":"packages/b/other.pkg/1.0.0/lib/functions.tmdl"}
        ]})
    }

    #[test]
    fn resolve_market_entry_latest_and_explicit() {
        let tree = sample_tree();
        let e = resolve_market_entry(&tree, "demo.math", "").unwrap();
        assert_eq!(e["version"], "1.0.0");
        assert_eq!(e["manifest_rel"], "a/demo.math/1.0.0/manifest.daxlib");
        assert!(e["tmdl_url"]
            .as_str()
            .unwrap()
            .ends_with("/packages/a/demo.math/1.0.0/lib/functions.tmdl"));
        assert!(e["version_map"]["1.0.0"]["manifest_url"].is_string());
        let e2 = resolve_market_entry(&tree, "demo.math", "0.1.0").unwrap();
        assert_eq!(e2["version"], "0.1.0");
        assert!(resolve_market_entry(&tree, "demo.math", "9.9.9").is_err());
        assert!(resolve_market_entry(&tree, "missing.pkg", "").is_err());
    }

    #[test]
    fn resolve_market_entry_tolerates_trailing_segments() {
        // Python 用 .match() 而非 fullmatch：多余路径段仍算命中
        let tree = json!({"tree":[
            {"path":"packages/a/Demo.Math/1.0.0/manifest.daxlib/extra"},
            {"path":"packages/a/Demo.Math/1.0.0/lib/functions.tmdl/extra"}
        ]});
        let e = resolve_market_entry(&tree, "demo.math", "").unwrap();
        assert_eq!(e["name"], "Demo.Math"); // 保留市场树里的原始大小写
        assert_eq!(e["version"], "1.0.0");
    }

    #[test]
    fn zip_entries_reject_traversal_absolute_deep() {
        let good = vec![
            "manifest.daxlib".to_string(),
            "lib/functions.tmdl".to_string(),
        ];
        let r = validate_zip_entries(&good).unwrap();
        assert_eq!(r["count"], 2);
        for bad in [
            "../evil.daxlib",
            "/etc/passwd",
            "C:/tmp/x",
            "a/b/c/d/e/f/g/h/i/j",
        ] {
            assert!(validate_zip_entries(&[bad.to_string()]).is_err(), "{}", bad);
        }
    }

    #[test]
    fn validate_zip_entries_requires_daxlib_structure() {
        let nested = vec![
            "MyPkg/".to_string(), // 目录条目被忽略
            "MyPkg/manifest.daxlib".to_string(),
            "MyPkg/lib/functions.tmdl".to_string(),
        ];
        let r = validate_zip_entries(&nested).unwrap();
        assert_eq!(r["manifest"], "MyPkg/manifest.daxlib");
        assert_eq!(r["tmdl"], "MyPkg/lib/functions.tmdl");

        let no_manifest = validate_zip_entries(&["lib/functions.tmdl".to_string()]);
        assert!(no_manifest
            .unwrap_err()
            .contains("包内缺少 manifest.daxlib"));
        let no_tmdl = validate_zip_entries(&["manifest.daxlib".to_string()]);
        assert!(no_tmdl.unwrap_err().contains("包内缺少 lib/functions.tmdl"));
    }

    #[test]
    fn validate_package_dir_reports_issues() {
        let base =
            std::env::temp_dir().join(format!("daxlib_meta_test_{}_{}", std::process::id(), 42));
        let _ = std::fs::remove_dir_all(&base);
        let pkg = base.join("pkg");
        std::fs::create_dir_all(pkg.join("lib")).unwrap();
        std::fs::write(
            pkg.join("manifest.daxlib"),
            r#"{"id":"p","version":"1.0.0","functions":[{"name":"F","expression":"1","file":"lib/functions.tmdl"}]}"#,
        )
        .unwrap();
        std::fs::write(
            pkg.join("lib").join("functions.tmdl"),
            "function 'F' = (x : INT) => x + 1",
        )
        .unwrap();
        let r = validate_package_dir(&pkg).unwrap();
        assert_eq!(r["valid"], true, "issues={:?}", r["issues"]);
        assert_eq!(r["issues"].as_array().unwrap().len(), 0);

        // Python fetch_local_packages：daxlib 目录缺少 tmdl 即无效
        std::fs::remove_file(pkg.join("lib").join("functions.tmdl")).unwrap();
        let r2 = validate_package_dir(&pkg).unwrap();
        assert_eq!(r2["valid"], false);
        assert!(r2["issues"]
            .as_array()
            .unwrap()
            .iter()
            .any(|i| i.as_str().unwrap().contains("缺少 lib/functions.tmdl")));

        let bad = validate_package_dir(&base.join("missing")).unwrap();
        assert_eq!(bad["valid"], false);
        assert!(bad["issues"].as_array().unwrap().len() > 0);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn validate_function_tmdl_rules() {
        assert_eq!(validate_function_tmdl(""), vec!["函数定义不能为空"]);
        assert_eq!(
            validate_function_tmdl("just text"),
            vec!["未找到函数定义，需要形如 `function '包名.函数名' =` 开头的一行"]
        );
        assert!(validate_function_tmdl("function 'F' = (x : INT) => x + 1").is_empty());
        let dup =
            validate_function_tmdl("function 'F' = (x : INT) => x\nfunction 'F' = (y : INT) => y");
        assert!(dup.iter().any(|e| e.contains("函数名重复")));
        assert!(validate_function_tmdl("function 'F' = x + 1")
            .iter()
            .any(|e| e.contains("参数列表缺失")));
        assert!(validate_function_tmdl("function 'F' = (x : INT) x + 1")
            .iter()
            .any(|e| e.contains("缺少 `=>` 函数体")));
        assert!(validate_function_tmdl("function 'F' = (x : INT) => x + )")
            .iter()
            .any(|e| e.contains("括号不配对") || e.contains("多余的右括号")));
        // DAX 字符串里的 "" 转义不应误判为未闭合
        assert!(validate_function_tmdl("function 'F' = (x : STRING) => \"a\"\"b\"").is_empty());
    }

    #[test]
    fn parse_daxlib_functions_full() {
        let code = "/// 说明\n/// @preview\n///   <div>hi</div>\n/// @end-preview\nfunction 'Demo.F' =\n    (x : INT) =>\n        x + 1\nannotation DAXLIB_PackageId = Demo\n";
        let fs = parse_daxlib_functions(code);
        assert_eq!(fs.len(), 1);
        assert_eq!(fs[0]["name"], "Demo.F");
        assert_eq!(fs[0]["doc"], "说明");
        assert_eq!(fs[0]["preview_html"], "<div>hi</div>");
        assert_eq!(fs[0]["signature"], "function 'Demo.F' = (x : INT) =>");
        assert!(!fs[0]["body"].as_str().unwrap().contains("annotation"));
        assert!(parse_daxlib_functions("").is_empty());
    }

    #[test]
    fn strip_preview_blocks_removes_only_preview() {
        let code = "/// 说明\n/// @preview\n/// <div>x</div>\n/// @end-preview\nfunction 'F' = (x : INT) => x\n";
        let out = strip_preview_blocks(code);
        assert!(out.contains("/// 说明"));
        assert!(!out.contains("preview"));
        assert!(!out.contains("<div>"));
        assert!(out.contains("function 'F'"));
        // 未闭合的 @preview 遇到非注释行自动结束，不吃函数体
        let unclosed = "/// @preview\n/// <div>x</div>\nfunction 'F' = (x : INT) => x\n";
        let out2 = strip_preview_blocks(unclosed);
        assert!(out2.contains("function 'F'"));
    }

    #[test]
    fn compute_sig_matches_sha256() {
        assert_eq!(
            compute_sig("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
