//! 本地函数库（.daxlib 包）纯 Rust 子集：TMDL 函数块解析、增删改、市场浏览与导入导出。

use crate::core::config::Config;
use crate::core::paths;
use regex::Regex;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

fn lib_root(config: &Config) -> Option<PathBuf> {
    let p = config
        .get("local_lib_path")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if p.is_empty() {
        None
    } else {
        Some(PathBuf::from(p))
    }
}

fn safe_segment(s: &str) -> bool {
    !s.is_empty() && s != "." && s != ".." && !s.contains('/') && !s.contains('\\')
}

fn read_text(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let units: Vec<u16> = bytes[2..]
            .chunks(2)
            .filter_map(|c| {
                if c.len() == 2 {
                    Some(u16::from_le_bytes([c[0], c[1]]))
                } else {
                    None
                }
            })
            .collect();
        String::from_utf16(&units).ok()
    } else {
        String::from_utf8(bytes)
            .ok()
            .map(|s| s.trim_start_matches('\u{feff}').to_string())
    }
}

#[derive(Clone, Debug)]
struct Block {
    name: String,
    start: usize,
    end: usize,
}

fn parse_blocks(code: &str) -> Vec<Block> {
    let re = Regex::new(r#"(?i)^\s*function\s+['"]?([^'"\n=]+?)['"]?\s*="#).unwrap();
    let lines: Vec<&str> = code.lines().collect();
    let heads: Vec<(usize, String)> = lines
        .iter()
        .enumerate()
        .filter_map(|(i, l)| {
            re.captures(l)
                .map(|c| (i, c.get(1).unwrap().as_str().trim().to_string()))
        })
        .collect();
    let mut out = Vec::new();
    for idx in 0..heads.len() {
        let (head, name) = heads[idx].clone();
        let mut start = head;
        let mut j = head;
        while j > 0 && lines[j - 1].trim_start().starts_with("///") {
            j -= 1;
            start = j;
        }
        let limit = if idx + 1 < heads.len() {
            let mut next = heads[idx + 1].0;
            while next > 0 && lines[next - 1].trim_start().starts_with("///") {
                next -= 1;
            }
            next
        } else {
            lines.len()
        };
        let mut end = limit;
        for k in (head + 1)..limit {
            let line = lines[k];
            if !line.trim().is_empty()
                && !line.starts_with(char::is_whitespace)
                && !line.trim_start().starts_with("///")
            {
                end = k;
                break;
            }
        }
        out.push(Block { name, start, end });
    }
    out
}

fn block_text(code: &str, b: &Block) -> String {
    let lines: Vec<&str> = code.lines().collect();
    lines[b.start..b.end.min(lines.len())]
        .join("\n")
        .trim()
        .to_string()
}

pub fn list_function_names(code: &str) -> Vec<String> {
    parse_blocks(code).into_iter().map(|b| b.name).collect()
}

pub fn get_function(code: &str, name: &str) -> Option<String> {
    let target = name.trim().to_lowercase();
    parse_blocks(code)
        .into_iter()
        .find(|b| b.name.to_lowercase() == target)
        .map(|b| block_text(code, &b))
}

fn replace_block(code: &str, name: &str, new_text: Option<&str>) -> String {
    let lines: Vec<&str> = code.lines().collect();
    let blocks = parse_blocks(code);
    let target = name.trim().to_lowercase();
    let idx = blocks.iter().position(|b| b.name.to_lowercase() == target);
    let mut out: Vec<String> = lines.iter().map(|l| l.to_string()).collect();
    match idx {
        Some(i) => {
            let b = &blocks[i];
            let replacement: Vec<String> = match new_text {
                Some(txt) => txt.lines().map(|l| l.to_string()).collect(),
                None => Vec::new(),
            };
            out.splice(b.start..b.end.min(out.len()), replacement);
        }
        None => {
            if let Some(txt) = new_text {
                if !out.is_empty() && !out.last().map(|l| l.is_empty()).unwrap_or(false) {
                    out.push(String::new());
                }
                out.extend(txt.lines().map(|l| l.to_string()));
                out.push(String::new());
            }
        }
    }
    out.join("\n").trim_end().to_string() + "\n"
}

fn manifest_of(pkg_dir: &Path) -> Option<Value> {
    let p = pkg_dir.join("manifest.daxlib");
    let txt = read_text(&p)?;
    serde_json::from_str(&txt).ok()
}

/// Resolve a package id (from manifest) to its on-disk directory.  Python's
/// repository stores `tmdl_path` at scan time, so a manifest whose `id`
/// differs from the folder name still works; Rust previously assumed the two
/// were identical.  Prefer an exact directory match, then fall back to
/// scanning manifests.
fn package_dir(config: &Config, id: &str) -> Option<PathBuf> {
    let root = lib_root(config)?;
    if !safe_segment(id) {
        return None;
    }
    let direct = root.join(id);
    if direct.is_dir() && direct.join("manifest.daxlib").is_file() {
        return Some(direct);
    }
    if let Ok(entries) = std::fs::read_dir(&root) {
        let mut found: Option<PathBuf> = None;
        for e in entries.flatten() {
            let p = e.path();
            if !p.is_dir() {
                continue;
            }
            if let Some(m) = manifest_of(&p) {
                let name = m.get("id").and_then(Value::as_str).unwrap_or("");
                let alias = m.get("name").and_then(Value::as_str).unwrap_or("");
                // 与 Python get_local_package_info 一致：优先精确 id，再大小写无关兜底。
                if name == id || alias == id {
                    return Some(p);
                }
                if name.eq_ignore_ascii_case(id) || alias.eq_ignore_ascii_case(id) {
                    found = Some(p);
                }
            }
        }
        if let Some(p) = found {
            return Some(p);
        }
    }
    // 兼容历史数据：目录存在且含 functions.tmdl，但缺少 manifest。
    // Python 的 fetch_local_packages 会跳过这种包，但用户已经通过工具写入的
    // 函数和 nexus-mcp 的 get_local_function_code 仍应能读到，不能据此报“函数不存在”。
    if direct.is_dir() && direct.join("lib").join("functions.tmdl").is_file() {
        return Some(direct);
    }
    None
}

/// 新建本地包时补齐 manifest，与 Python `save_local_package` 一致。
/// 没有 manifest 的包不会被 fetch_local_packages / 函数市场识别，
/// 这正是 ToolTest 函数已写入但 UI 与工具都查不到的根因。
fn ensure_manifest(dir: &Path, id: &str, description: Option<&str>, tags: Option<&str>) -> bool {
    let manifest_path = dir.join("manifest.daxlib");
    if manifest_path.is_file() {
        return true;
    }
    let tags = tags
        .unwrap_or("Local")
        .split(',')
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>();
    let manifest = json!({
        "id": id,
        "version": "1.0.0",
        "authors": "User",
        "description": description.unwrap_or(""),
        "tags": tags,
    });
    std::fs::write(
        &manifest_path,
        serde_json::to_string_pretty(&manifest).unwrap_or_else(|_| manifest.to_string()),
    )
    .is_ok()
}

fn package_dir_or_create(config: &Config, id: &str) -> Option<PathBuf> {
    if let Some(d) = package_dir(config, id) {
        return Some(d);
    }
    let root = lib_root(config)?;
    if !safe_segment(id) {
        return None;
    }
    let d = root.join(id);
    std::fs::create_dir_all(d.join("lib")).ok()?;
    Some(d)
}

fn pkg_meta(pkg_dir: &Path) -> Value {
    let m = manifest_of(pkg_dir).unwrap_or_else(|| json!({}));
    let id = pkg_dir
        .file_name()
        .and_then(|x| x.to_str())
        .unwrap_or("")
        .to_string();
    // 与 Python 版 fetch_local_packages 一致：manifest 的 id 才是包名，
    // 目录名只是定位用的 fallback；authors/tags 走同一套归一化规则，
    // 保证前端 renderAuthor / renderTags 拿到预期形状。
    let meta =
        crate::core::daxlib_meta::manifest_meta(&m.to_string()).unwrap_or_else(|_| json!({}));
    let authors = meta
        .get("authors")
        .and_then(Value::as_str)
        .unwrap_or("User")
        .to_string();
    let tags = meta.get("tags").cloned().unwrap_or_else(|| json!([]));
    let updated = std::fs::metadata(pkg_dir.join("lib").join("functions.tmdl"))
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| {
            let dt: chrono::DateTime<chrono::Local> = t.into();
            Some(dt.format("%Y-%m-%d %H:%M").to_string())
        })
        .unwrap_or_default();
    json!({
        "id": meta.get("id").and_then(Value::as_str).unwrap_or(&id),
        "name": meta.get("name").and_then(Value::as_str).unwrap_or(&id),
        "dir": id,
        "version": meta.get("version").and_then(Value::as_str).unwrap_or("1.0.0"),
        "description": meta.get("description").and_then(Value::as_str).unwrap_or(""),
        "authors": authors,
        "tags": tags,
        "updated": updated,
        "path": pkg_dir.to_string_lossy().into_owned(),
        "source": "local",
    })
}

pub fn list_packages(config: &Config) -> Value {
    let root = match lib_root(config) {
        Some(r) => r,
        None => return json!({"success": false, "error": "未配置本地库路径", "packages": []}),
    };
    let mut packages = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&root) {
        for e in entries.flatten() {
            let p = e.path();
            // 跳过隐藏目录（安装时的 .installing-* 临时目录等）。
            if e.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            if p.is_dir() && p.join("manifest.daxlib").is_file() {
                packages.push(pkg_meta(&p));
            }
        }
    }
    packages.sort_by(|a, b| {
        a["id"]
            .as_str()
            .unwrap_or("")
            .cmp(b["id"].as_str().unwrap_or(""))
    });
    json!({"success": true, "packages": packages})
}

pub fn read_package(config: &Config, id: &str) -> Value {
    let dir = match package_dir(config, id) {
        Some(d) => d,
        None => {
            crate::core::logging::error_with(
                "local_lib",
                "读取本地包：找不到目录",
                &[("id", id.to_string())],
            );
            return json!({"success": false, "error": "未找到本地包"});
        }
    };
    crate::core::logging::info_with(
        "local_lib",
        "读取本地包",
        &[
            ("id", id.to_string()),
            ("dir", dir.to_string_lossy().to_string()),
        ],
    );
    let code = read_text(&dir.join("lib").join("functions.tmdl")).unwrap_or_default();
    // 与 Python get_package_detail 一致：返回 code/doc/signature/body/preview_html，
    // 否则前端 renderFunctionCards 只有 name/code，函数区看起来是空的。
    let funcs = crate::core::daxlib_meta::parse_daxlib_functions(&code);
    json!({"success": true, "info": pkg_meta(&dir), "code": code, "functions": funcs})
}

pub fn save_package_functions(config: &Config, id: &str, code: &str) -> Value {
    let dir = match package_dir_or_create(config, id) {
        Some(d) => d,
        None => return json!({"success": false, "error": "无效的包名或未配置本地库路径"}),
    };
    if !ensure_manifest(&dir, id, None, None) {
        return json!({"success": false, "error": "写入 manifest 失败"});
    }
    let p = dir.join("lib").join("functions.tmdl");
    if let Some(parent) = p.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    match std::fs::write(&p, code) {
        Ok(()) => json!({"success": true}),
        Err(e) => json!({"success": false, "error": format!("写入失败: {}", e)}),
    }
}

/// Python `create_local_library_function` 会在包不存在时写 manifest + functions.tmdl；
/// Rust 之前只建目录，导致新包在函数市场与 read_package 中都不存在。
pub fn save_function_with_meta(
    config: &Config,
    id: &str,
    name: &str,
    code: &str,
    description: Option<&str>,
    tags: Option<&str>,
) -> Value {
    let dir = match package_dir_or_create(config, id) {
        Some(d) => d,
        None => return json!({"success": false, "error": "无效的包名或未配置本地库路径"}),
    };
    if !ensure_manifest(&dir, id, description, tags) {
        return json!({"success": false, "error": "写入 manifest 失败"});
    }
    let p = dir.join("lib").join("functions.tmdl");
    let old = read_text(&p).unwrap_or_default();
    let new = replace_block(&old, name, Some(code));
    match std::fs::write(&p, &new) {
        Ok(()) => json!({
            "success": true,
            "package": id,
            "function": name,
            "functions": list_function_names(&new),
        }),
        Err(e) => json!({"success": false, "error": format!("写入失败: {}", e)}),
    }
}

pub fn save_function(config: &Config, id: &str, name: &str, code: &str) -> Value {
    save_function_with_meta(config, id, name, code, None, None)
}

pub fn delete_function(config: &Config, id: &str, name: &str) -> Value {
    let dir = match package_dir(config, id) {
        Some(d) => d,
        None => return json!({"success": false, "error": "未找到本地包"}),
    };
    let p = dir.join("lib").join("functions.tmdl");
    let old = read_text(&p).unwrap_or_default();
    // 函数不存在时不能返回 success：前端会提示已删除，实际什么都没变。
    if get_function(&old, name).is_none() {
        return json!({"success": false, "error": "未找到函数"});
    }
    let new = replace_block(&old, name, None);
    match std::fs::write(&p, &new) {
        Ok(()) => json!({"success": true, "functions": list_function_names(&new)}),
        Err(e) => json!({"success": false, "error": format!("写入失败: {}", e)}),
    }
}

fn market_root() -> PathBuf {
    paths::assets_dir().join("market")
}

/// daxlib-tree.json 是原始 GitHub tree：`{"tree":[{"path":"packages/a/pkg/1.0/manifest.daxlib"}, ...]}`。
/// 前端函数市场期望 Python 版聚合后的 `packages` 字典，这里按同一路径规则重建。
fn market_packages(tree: &Value) -> Value {
    use std::collections::BTreeMap;

    let items = match tree.get("tree").and_then(|v| v.as_array()) {
        Some(v) => v,
        None => return json!({}),
    };
    let mut found: BTreeMap<String, BTreeMap<String, (Option<String>, Option<String>)>> =
        BTreeMap::new();
    for item in items {
        let path = match item.get("path").and_then(|v| v.as_str()) {
            Some(p) => p,
            None => continue,
        };
        let seg: Vec<&str> = path.split('/').collect();
        if seg.len() < 5 || seg[0] != "packages" || seg[1].len() != 1 {
            continue;
        }
        let id = seg[2];
        let ver = seg[3];
        if id.is_empty() || ver.is_empty() {
            continue;
        }
        let is_manifest = seg[4] == "manifest.daxlib";
        let is_tmdl =
            seg[4] == "lib" && seg.get(5).map(|s| *s == "functions.tmdl").unwrap_or(false);
        if !is_manifest && !is_tmdl {
            continue;
        }
        let slot = found
            .entry(id.to_lowercase())
            .or_default()
            .entry(ver.to_string())
            .or_insert((None, None));
        if is_manifest {
            slot.0 = Some(path.to_string());
        } else {
            slot.1 = Some(path.to_string());
        }
    }

    let mut out = serde_json::Map::new();
    for (id, versions) in found {
        let versions: BTreeMap<String, (String, String)> = versions
            .into_iter()
            .filter_map(|(v, (m, t))| Some((v, (m?, t?))))
            .collect();
        if versions.is_empty() {
            continue;
        }
        let latest = versions
            .keys()
            .max_by(|a, b| {
                crate::core::daxlib_meta::version_key(a)
                    .cmp(&crate::core::daxlib_meta::version_key(b))
            })
            .cloned()
            .unwrap();
        let (manifest_rel, _tmdl_rel) = &versions[&latest];
        // manifest_rel 是 GitHub tree 路径：packages/<字母>/<id>/<版本>/manifest.daxlib；
        // 磁盘镜像的 assets/market 直接以字母目录开头，没有 packages/ 前缀。
        // 之前用 split('/').next() 取到 "packages"，导致 manifest 永远读不到，
        // 前端描述/作者/标签全空——这是在线库看不到包描述的根本原因。
        let manifest_path = manifest_rel
            .strip_prefix("packages/")
            .map(|rel| market_root().join(rel))
            .unwrap_or_else(|| market_root().join(manifest_rel));
        let manifest = read_text(&manifest_path)
            .and_then(|s| crate::core::daxlib_meta::parse_manifest(&s).ok())
            .unwrap_or_else(|| json!({}));
        // 真实 daxlib manifest 没有 name 字段，缺省用 id（与 Python 版一致）；
        // tags 可能是字符串，归一化成数组供前端 renderTags 使用。
        let name = crate::core::daxlib_meta::nonempty_str(manifest.get("name"))
            .unwrap_or(&id)
            .to_string();
        let description = crate::core::daxlib_meta::nonempty_str(manifest.get("description"))
            .unwrap_or("暂无描述")
            .to_string();
        let authors = crate::core::daxlib_meta::nonempty_str(manifest.get("authors"))
            .unwrap_or("未知")
            .to_string();
        let null = Value::Null;
        let tags = crate::core::daxlib_meta::normalize_tags(manifest.get("tags").unwrap_or(&null));
        let version_map: serde_json::Map<String, Value> = versions
            .keys()
            .map(|v| {
                let v2 = v.clone();
                (v.clone(), json!({"version": v2}))
            })
            .collect();
        out.insert(
            id.clone(),
            json!({
                "id": id,
                "name": name,
                "version": latest,
                "versions": version_map,
                "description": description,
                "authors": authors,
                "tags": tags,
                "source": "online",
            }),
        );
    }
    Value::Object(out)
}

pub fn market_tree() -> Value {
    let p = market_root().join("daxlib-tree.json");
    match read_text(&p).and_then(|s| serde_json::from_str::<Value>(&s).ok()) {
        Some(v) => {
            let packages = market_packages(&v);
            let mut tree = v.as_object().cloned().unwrap_or_default();
            tree.insert("packages".to_string(), packages);
            json!({"success": true, "tree": Value::Object(tree)})
        }
        None => json!({"success": false, "error": "未找到函数市场索引", "tree": {}}),
    }
}

pub fn market_package(id: &str, version: &str) -> Value {
    let id = id.trim();
    let version = version.trim();
    if !safe_segment(id) || (!version.is_empty() && !safe_segment(version)) {
        return json!({"success": false, "error": "无效的包名或版本"});
    }
    let first = id.chars().next().unwrap_or('a').to_lowercase().to_string();
    let pkg_dir = market_root().join(&first).join(id);
    let dir = if version.is_empty() {
        let mut candidates: Vec<String> = std::fs::read_dir(&pkg_dir)
            .ok()
            .into_iter()
            .flatten()
            .filter_map(|e| e.ok())
            .filter(|e| e.path().is_dir() && e.path().join("lib").join("functions.tmdl").is_file())
            .filter_map(|e| e.file_name().into_string().ok())
            .collect();
        candidates.sort_by(|a, b| {
            crate::core::daxlib_meta::version_key(a).cmp(&crate::core::daxlib_meta::version_key(b))
        });
        match candidates.last() {
            Some(v) => pkg_dir.join(v),
            None => return json!({"success": false, "error": "市场中未找到该包"}),
        }
    } else {
        pkg_dir.join(version)
    };
    if !dir.is_dir() {
        return json!({"success": false, "error": "市场中未找到该版本"});
    }
    let code = read_text(&dir.join("lib").join("functions.tmdl")).unwrap_or_default();
    let funcs = crate::core::daxlib_meta::parse_daxlib_functions(&code);
    let resolved_version = dir
        .file_name()
        .and_then(|x| x.to_str())
        .unwrap_or(version)
        .to_string();
    let mut info = pkg_meta(&dir);
    // 市场树中的 key 是小写目录名；详情的 id 必须与此一致，否则切换版本后
    // buildVersionControl 的 item.name 会变、缓存 key 对不上。
    info["id"] = json!(id);
    info["version"] = json!(&resolved_version);
    info["source"] = json!("online");
    // 把该包所有版本挂上去，前端版本选择器与 Python 版行为一致。
    if let Ok(entries) = std::fs::read_dir(&pkg_dir) {
        let mut versions: Vec<String> = entries
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|v| pkg_dir.join(v).join("lib").join("functions.tmdl").is_file())
            .collect();
        versions.sort_by(|a, b| {
            crate::core::daxlib_meta::version_key(a).cmp(&crate::core::daxlib_meta::version_key(b))
        });
        let version_map: serde_json::Map<String, Value> = versions
            .iter()
            .map(|v| (v.clone(), json!({"version": v})))
            .collect();
        info["version"] = json!(&resolved_version);
        info["versions"] = Value::Object(version_map);
    }
    json!({"success": true, "info": info, "code": code, "functions": funcs})
}

fn copy_dir_all(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for e in std::fs::read_dir(src)? {
        let e = e?;
        let to = dst.join(e.file_name());
        if e.path().is_dir() {
            copy_dir_all(&e.path(), &to)?;
        } else {
            std::fs::copy(e.path(), &to)?;
        }
    }
    Ok(())
}

/// 解析市场中某个包的版本目录：version 为空时取版本号最大的可用版本。
/// 批量安装不带版本号，必须和 market_package 走同一套「空版本取最新」规则，
/// 否则 lib_install 会把空版本当非法段直接拒绝。
fn market_version_dir(pkg_dir: &Path, version: &str) -> Option<PathBuf> {
    let version = version.trim();
    if version.is_empty() {
        let mut candidates: Vec<String> = std::fs::read_dir(pkg_dir)
            .ok()
            .into_iter()
            .flatten()
            .filter_map(|e| e.ok())
            .filter(|e| e.path().is_dir() && e.path().join("lib").join("functions.tmdl").is_file())
            .filter_map(|e| e.file_name().into_string().ok())
            .collect();
        candidates.sort_by(|a, b| {
            crate::core::daxlib_meta::version_key(a).cmp(&crate::core::daxlib_meta::version_key(b))
        });
        candidates.last().map(|v| pkg_dir.join(v))
    } else {
        Some(pkg_dir.join(version))
    }
}

pub fn install_from_market(config: &Config, id: &str, version: &str) -> Value {
    let root = match lib_root(config) {
        Some(r) => r,
        None => return json!({"success": false, "error": "未配置本地库路径"}),
    };
    let id = id.trim();
    let version = version.trim();
    if !safe_segment(id) || (!version.is_empty() && !safe_segment(version)) {
        return json!({"success": false, "error": "无效的包名或版本"});
    }
    // 市场目录首段字母是小写（与 market_package / resolve_market_entry 一致）。
    let first = id.chars().next().unwrap_or('a').to_lowercase().to_string();
    let pkg_dir = market_root().join(&first).join(id);
    let src = match market_version_dir(&pkg_dir, version) {
        Some(d) if d.is_dir() => d,
        Some(_) => return json!({"success": false, "error": "市场中未找到该版本"}),
        None => return json!({"success": false, "error": "市场中未找到该包"}),
    };
    let dst = root.join(id);
    // 先复制到隐藏临时目录，成功后再替换旧包，复制失败不会把已装好的包删掉。
    let tmp = root.join(format!(".installing-{}-{}", id, std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    if let Err(e) = copy_dir_all(&src, &tmp) {
        let _ = std::fs::remove_dir_all(&tmp);
        return json!({"success": false, "error": format!("安装失败: {}", e)});
    }
    let _ = std::fs::remove_dir_all(&dst);
    if let Err(e) = std::fs::rename(&tmp, &dst) {
        let _ = std::fs::remove_dir_all(&tmp);
        return json!({"success": false, "error": format!("安装失败: {}", e)});
    }
    json!({"success": true, "info": pkg_meta(&dst)})
}

/// 修改本地包的 manifest（描述 / 作者 / 标签 / 版本号），对齐 Python
/// `update_local_package_meta`。
pub fn update_package_meta(
    config: &Config,
    id: &str,
    description: Option<&str>,
    authors: Option<&str>,
    tags: Option<&str>,
    version: Option<&str>,
) -> Value {
    let dir = match package_dir(config, id) {
        Some(d) => d,
        None => return json!({"success": false, "error": "未找到本地包"}),
    };
    let manifest_path = dir.join("manifest.daxlib");
    if !manifest_path.is_file() {
        return json!({"success": false, "error": format!("本地库中找不到包：{}", id)});
    }
    let txt = match read_text(&manifest_path) {
        Some(t) => t,
        None => return json!({"success": false, "error": "读取 manifest 失败"}),
    };
    let mut meta: Value = match serde_json::from_str(&txt) {
        Ok(v) => v,
        Err(e) => return json!({"success": false, "error": format!("读取 manifest 失败：{}", e)}),
    };
    if let Some(map) = meta.as_object_mut() {
        if let Some(v) = description {
            map.insert("description".into(), json!(v));
        }
        if let Some(v) = authors {
            map.insert("authors".into(), json!(v));
        }
        if let Some(v) = tags {
            let parsed: Vec<String> = v
                .split(',')
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
                .collect();
            map.insert("tags".into(), json!(parsed));
        }
        if let Some(v) = version {
            let v = v.trim();
            if let Err(e) = crate::core::daxlib_meta::validate_version(v) {
                return json!({"success": false, "error": e});
            }
            map.insert("version".into(), json!(v));
        }
        if map
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .is_empty()
        {
            map.insert("id".into(), json!(id));
        }
    }
    match std::fs::write(
        &manifest_path,
        serde_json::to_string_pretty(&meta).unwrap_or_else(|_| meta.to_string()),
    ) {
        Ok(()) => json!({"success": true, "package": id, "manifest": meta}),
        Err(e) => json!({"success": false, "error": format!("写入 manifest 失败：{}", e)}),
    }
}

/// 删除本地包目录（含 manifest 与函数文件）。
pub fn delete_package(config: &Config, id: &str) -> Value {
    let dir = match package_dir(config, id) {
        Some(d) => d,
        None => return json!({"success": false, "error": format!("本地库中找不到包：{}", id)}),
    };
    match std::fs::remove_dir_all(&dir) {
        Ok(()) => json!({"success": true}),
        Err(e) => json!({"success": false, "error": format!("删除失败：{}", e)}),
    }
}

/// 从 .daxlib（zip）导入到本地库；返回包信息。
/// `overwrite=false` 且本地已有同名包时返回 `{success:false, conflict:true, package}`，
/// 由前端确认后再以 `overwrite=true` 重试，避免静默覆盖用户的本地包。
pub fn import_daxlib(config: &Config, zip_bytes: &[u8], overwrite: bool) -> Value {
    let root = match lib_root(config) {
        Some(r) => r,
        None => return json!({"success": false, "error": "未配置本地库路径"}),
    };
    let mut archive = match zip::ZipArchive::new(std::io::Cursor::new(zip_bytes)) {
        Ok(a) => a,
        Err(e) => return json!({"success": false, "error": format!("压缩包解析失败: {}", e)}),
    };
    let manifest_name = (0..archive.len())
        .filter_map(|i| archive.by_index(i).ok().map(|f| f.name().to_string()))
        .find(|n| n.ends_with("manifest.daxlib") && n.matches('/').count() <= 1);
    let manifest_name = match manifest_name {
        Some(n) => n,
        None => return json!({"success": false, "error": "缺少 manifest.daxlib"}),
    };
    let mtext = {
        let mut f = match archive.by_name(&manifest_name) {
            Ok(f) => f,
            Err(e) => return json!({"success": false, "error": e.to_string()}),
        };
        let mut s = String::new();
        let _ = std::io::Read::read_to_string(&mut f, &mut s);
        s
    };
    let m: Value = match serde_json::from_str(&mtext) {
        Ok(v) => v,
        Err(e) => return json!({"success": false, "error": format!("manifest 解析失败: {}", e)}),
    };
    let id = sanitize_pkg(m.get("id").and_then(|v| v.as_str()).unwrap_or(""));
    if id.is_empty() {
        return json!({"success": false, "error": "manifest 缺少 id"});
    }
    // "." / ".." 之类会被 join 成库根目录或其父目录，remove_dir_all 会删掉整个库。
    if id == "." || id == ".." || id.chars().all(|c| c == '.') {
        return json!({"success": false, "error": "manifest 的 id 无效"});
    }
    let dst = root.join(&id);
    if dst.exists() && !overwrite {
        return json!({
            "success": false,
            "conflict": true,
            "package": id,
            "error": format!("本地库中已存在同名包：{}", id),
        });
    }
    // 只剥掉 manifest 所在的目录前缀：manifest 在根目录的包（export_daxlib 的产物）
    // 必须保留完整相对路径，否则 lib/functions.tmdl 会被错放到 dst/functions.tmdl。
    let manifest_norm = manifest_name.replace('\\', "/");
    let prefix = match manifest_norm.rfind('/') {
        Some(pos) => &manifest_norm[..pos + 1],
        None => "",
    };
    let _ = std::fs::remove_dir_all(&dst);
    let _ = std::fs::create_dir_all(&dst);
    for i in 0..archive.len() {
        let mut f = match archive.by_index(i) {
            Ok(f) => f,
            Err(_) => continue,
        };
        let name = f.name().replace('\\', "/");
        if name.starts_with('/') || name.split('/').any(|p| p == "..") {
            continue;
        }
        let rel = if prefix.is_empty() {
            name.as_str()
        } else if let Some(rest) = name.strip_prefix(prefix) {
            rest
        } else {
            continue;
        };
        if rel.is_empty() {
            continue;
        }
        let target = dst.join(rel);
        if f.is_dir() {
            let _ = std::fs::create_dir_all(&target);
            continue;
        }
        if let Some(parent) = target.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let mut buf = Vec::new();
        if std::io::Read::read_to_end(&mut f, &mut buf).is_ok() {
            let _ = std::fs::write(&target, &buf);
        }
    }
    let code = read_text(&dst.join("lib").join("functions.tmdl")).unwrap_or_default();
    let count = crate::core::daxlib_meta::parse_daxlib_functions(&code).len();
    json!({"success": true, "info": pkg_meta(&dst), "functions": count})
}

fn sanitize_pkg(s: &str) -> String {
    let cleaned: String = s
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    cleaned.chars().take(80).collect()
}

/// 把本地包导出成 .daxlib（zip）到指定路径。
pub fn export_daxlib(config: &Config, id: &str, out_path: &str) -> Value {
    let dir = match package_dir(config, id) {
        Some(d) => d,
        None => return json!({"success": false, "error": "包不存在"}),
    };
    let file = match std::fs::File::create(out_path) {
        Ok(f) => f,
        Err(e) => return json!({"success": false, "error": e.to_string()}),
    };
    let mut zip = zip::ZipWriter::new(file);
    let opts = zip::write::SimpleFileOptions::default();
    let mut stack = vec![(dir.clone(), String::new())];
    while let Some((d, prefix)) = stack.pop() {
        if let Ok(entries) = std::fs::read_dir(&d) {
            for e in entries.flatten() {
                let p = e.path();
                let name = format!("{}{}", prefix, e.file_name().to_string_lossy());
                if p.is_dir() {
                    stack.push((p, name + "/"));
                } else if let Ok(bytes) = std::fs::read(&p) {
                    if zip.start_file(&name, opts).is_ok() {
                        use std::io::Write;
                        let _ = zip.write_all(&bytes);
                    }
                }
            }
        }
    }
    match zip.finish() {
        Ok(_) => json!({"success": true, "path": out_path}),
        Err(e) => json!({"success": false, "error": e.to_string()}),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_and_replace_blocks() {
        let code = "annotation DAXLIB_PackageId = X\n\n/// doc\nfunction 'X.F' =\n    1\n\nfunction 'X.G' =\n    2\n";
        assert_eq!(list_function_names(code), vec!["X.F", "X.G"]);
        assert!(get_function(code, "x.f").unwrap().contains("/// doc"));
        let removed = replace_block(code, "X.F", None);
        assert_eq!(list_function_names(&removed), vec!["X.G"]);
        let added = replace_block(code, "X.H", Some("function 'X.H' =\n  3\n"));
        assert_eq!(list_function_names(&added), vec!["X.F", "X.G", "X.H"]);
    }

    #[test]
    fn safe_segments() {
        assert!(safe_segment("abc.def"));
        assert!(!safe_segment("../evil"));
        assert!(!safe_segment("a/b"));
    }

    fn temp_root(name: &str) -> std::path::PathBuf {
        let root =
            std::env::temp_dir().join(format!("nexus_lib_test_{}_{}", std::process::id(), name));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn pkg_meta_normalizes_manifest_and_returns_code() {
        let root = temp_root("pkg_meta");
        let pkg = root.join("MyPkg");
        std::fs::create_dir_all(pkg.join("lib")).unwrap();
        std::fs::write(
            pkg.join("manifest.daxlib"),
            r#"{"id":"Demo.Name","version":"1.2.0","description":"真实描述","authors":"A,B","tags":"X, Y,,Z"}"#,
        )
        .unwrap();
        let code = "/// doc\nfunction 'Demo.Name.F' = (x : INT) => x + 1\n";
        std::fs::write(pkg.join("lib").join("functions.tmdl"), code).unwrap();

        let meta = pkg_meta(&pkg);
        // manifest.id 才是包名（与 Python fetch_local_packages 一致）
        assert_eq!(meta["id"], "Demo.Name");
        assert_eq!(meta["name"], "Demo.Name");
        assert_eq!(meta["description"], "真实描述");
        assert_eq!(meta["authors"], "A,B");
        assert_eq!(meta["tags"].as_array().unwrap().len(), 3);
        assert!(!meta["updated"].as_str().unwrap().is_empty());

        let mut cfg = Config::new();
        cfg.insert(
            "local_lib_path".into(),
            json!(root.to_string_lossy().to_string()),
        );
        let list = list_packages(&cfg);
        assert_eq!(list["success"], true);
        assert_eq!(list["packages"][0]["id"], "Demo.Name");

        let detail = read_package(&cfg, "MyPkg");
        assert_eq!(detail["success"], true);
        // 关键回归：本地包详情必须带 code 字段，否则 agent_tools / nexus-mcp
        // 从 pkg.get("code") 读取时永远拿到空串，报「包内没有可读取的函数」。
        assert_eq!(detail["code"].as_str().unwrap(), code);
        assert_eq!(detail["functions"][0]["name"], "Demo.Name.F");
        assert_eq!(
            detail["functions"][0]["body"],
            "function 'Demo.Name.F' = (x : INT) => x + 1"
        );
        assert_eq!(detail["functions"][0]["doc"], "doc");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn empty_tmdl_returns_empty_functions_not_error() {
        let root = temp_root("empty_tmdl");
        let pkg = root.join("HtmlKit");
        std::fs::create_dir_all(pkg.join("lib")).unwrap();
        std::fs::write(
            pkg.join("manifest.daxlib"),
            r#"{"id":"HtmlKit","version":"1.0.0","description":"容器包","authors":"User","tags":["HTML","Layout"]}"#,
        )
        .unwrap();
        std::fs::write(pkg.join("lib").join("functions.tmdl"), "").unwrap();
        let mut cfg = Config::new();
        cfg.insert(
            "local_lib_path".into(),
            json!(root.to_string_lossy().to_string()),
        );
        let detail = read_package(&cfg, "HtmlKit");
        assert_eq!(detail["success"], true, "空 tmdl 的包仍应可读");
        assert_eq!(detail["code"].as_str().unwrap(), "");
        assert_eq!(detail["functions"].as_array().unwrap().len(), 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn market_manifest_path_reads_from_bundled_tree() {
        // 真机回归：assets/market 下按字母组织，无 packages/ 前缀。
        // 之前 market_packages 取 tree 路径首段 "packages" 拼路径，导致描述永远读不到。
        let tree = json!({"tree":[
            {"path":"packages/a/demo.math/1.0.0/manifest.daxlib"},
            {"path":"packages/a/demo.math/1.0.0/lib/functions.tmdl"}
        ]});
        let packages = market_packages(&tree);
        // 离线包不存在时保守兜底：description 不为空哨兵，authors 不为空
        assert!(packages["demo.math"]["description"].as_str().unwrap().len() > 0);
        assert!(packages["demo.math"]["authors"].as_str().unwrap().len() > 0);
        // 真实随包 market 的 manifest 必须能解析（用样本树中已存在的包）
        let real = market_tree();
        assert_eq!(real["success"], true);
        let pkgs = real["tree"]["packages"].as_object().unwrap();
        assert!(!pkgs.is_empty(), "随包市场索引不应为空");
        let sample = &pkgs.values().next().unwrap();
        assert!(
            sample["description"].as_str().unwrap() != "加载中...",
            "离线市场描述应直接填充，不能是加载哨兵"
        );
        assert!(sample["authors"].as_str().unwrap().len() > 0);
        assert!(sample["tags"].is_array());
    }

    #[test]
    fn update_meta_and_delete_package() {
        let root = temp_root("meta_delete");
        let pkg = root.join("P");
        std::fs::create_dir_all(pkg.join("lib")).unwrap();
        std::fs::write(
            pkg.join("manifest.daxlib"),
            r#"{"id":"P","version":"1.0.0","description":"old","authors":"User","tags":["Local"]}"#,
        )
        .unwrap();
        std::fs::write(
            pkg.join("lib").join("functions.tmdl"),
            "function 'P.F' = (x : INT) => x",
        )
        .unwrap();
        let mut cfg = Config::new();
        cfg.insert(
            "local_lib_path".into(),
            json!(root.to_string_lossy().to_string()),
        );

        let r = update_package_meta(
            &cfg,
            "P",
            Some("新描述"),
            Some("Alice"),
            Some(" A, B ,, "),
            Some("2.1"),
        );
        assert_eq!(r["success"], true, "error={:?}", r["error"]);
        let meta = pkg_meta(&pkg);
        assert_eq!(meta["description"], "新描述");
        assert_eq!(meta["authors"], "Alice");
        assert_eq!(meta["version"], "2.1");
        assert_eq!(meta["tags"].as_array().unwrap().len(), 2);

        let bad = update_package_meta(&cfg, "P", None, None, None, Some("v1.2"));
        assert_eq!(bad["success"], false);

        let del = delete_package(&cfg, "P");
        assert_eq!(del["success"], true);
        assert!(!pkg.exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn create_package_writes_manifest_and_reads_back() {
        let root = temp_root("create_manifest");
        let mut cfg = Config::new();
        cfg.insert(
            "local_lib_path".into(),
            json!(root.to_string_lossy().to_string()),
        );
        let code = "/// doc\nfunction 'ToolTest.Echo' = (x : STRING = \"ok\") => x & \"!!!\"\n";
        let r = save_function_with_meta(
            &cfg,
            "ToolTest",
            "ToolTest.Echo",
            code,
            Some("全量工具测试用本地函数"),
            Some("Local,Test"),
        );
        assert_eq!(r["success"], true, "error={:?}", r["error"]);
        let pkg_dir = root.join("ToolTest");
        assert!(pkg_dir.join("manifest.daxlib").is_file());
        let manifest: Value = serde_json::from_str(
            &std::fs::read_to_string(pkg_dir.join("manifest.daxlib")).unwrap(),
        )
        .unwrap();
        assert_eq!(manifest["id"], "ToolTest");
        assert_eq!(manifest["tags"].as_array().unwrap().len(), 2);

        let list = list_packages(&cfg);
        assert!(list["packages"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["id"] == "ToolTest"));
        let detail = read_package(&cfg, "tooltest");
        assert_eq!(detail["success"], true, "大小写不敏感兜底应生效");
        assert_eq!(detail["functions"][0]["name"], "ToolTest.Echo");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn read_package_resolves_manifest_id_when_folder_differs() {
        let root = std::env::temp_dir().join(format!("nexus-lib-id-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let dir = root.join("folder-name");
        std::fs::create_dir_all(dir.join("lib")).unwrap();
        std::fs::write(
            dir.join("manifest.daxlib"),
            r#"{"id":"manifest-id","version":"1.0.0","description":"d"}"#,
        )
        .unwrap();
        std::fs::write(
            dir.join("lib").join("functions.tmdl"),
            "function 'Demo.F' = (x : INT) => x\n",
        )
        .unwrap();
        let mut cfg = Config::new();
        cfg.insert(
            "local_lib_path".into(),
            json!(root.to_string_lossy().to_string()),
        );

        let r = read_package(&cfg, "manifest-id");
        assert_eq!(r["success"], true, "error={:?}", r["error"]);
        assert_eq!(r["functions"][0]["name"], "Demo.F");
        assert_eq!(r["info"]["dir"], "folder-name");
        let _ = std::fs::remove_dir_all(&root);
    }

    fn lib_cfg(root: &Path) -> Config {
        let mut cfg = Config::new();
        cfg.insert(
            "local_lib_path".into(),
            json!(root.to_string_lossy().to_string()),
        );
        cfg
    }

    fn make_zip(entries: &[(&str, &str)]) -> Vec<u8> {
        use std::io::Write;
        let mut zw = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let opts = zip::write::SimpleFileOptions::default();
        for (name, content) in entries {
            zw.start_file(*name, opts).unwrap();
            zw.write_all(content.as_bytes()).unwrap();
        }
        zw.finish().unwrap().into_inner()
    }

    #[test]
    fn import_roundtrip_of_exported_package_keeps_lib_path() {
        let root = temp_root("import_roundtrip");
        let pkg = root.join("Demo");
        std::fs::create_dir_all(pkg.join("lib")).unwrap();
        std::fs::write(
            pkg.join("manifest.daxlib"),
            r#"{"id":"Demo","version":"1.0.0","description":"d"}"#,
        )
        .unwrap();
        let code = "function 'Demo.A' = (x : INT) => x\n\nfunction 'Demo.B' = () => 1\n";
        std::fs::write(pkg.join("lib").join("functions.tmdl"), code).unwrap();
        let cfg = lib_cfg(&root);
        let out = root.join("Demo.daxlib");
        let exported = export_daxlib(&cfg, "Demo", &out.to_string_lossy());
        assert_eq!(exported["success"], true, "export={:?}", exported);
        let bytes = std::fs::read(&out).unwrap();
        std::fs::remove_dir_all(&pkg).unwrap();

        // export 产物 manifest 在 zip 根目录，导入后 lib/functions.tmdl 不能被错放到包根。
        let r = import_daxlib(&cfg, &bytes, false);
        assert_eq!(r["success"], true, "import={:?}", r);
        assert_eq!(r["functions"], 2);
        assert!(root
            .join("Demo")
            .join("lib")
            .join("functions.tmdl")
            .is_file());
        assert!(!root.join("Demo").join("functions.tmdl").exists());
        let detail = read_package(&cfg, "Demo");
        assert_eq!(detail["success"], true);
        assert_eq!(detail["functions"][0]["name"], "Demo.A");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn import_prefixed_zip_strips_only_manifest_dir() {
        let root = temp_root("import_prefixed");
        let bytes = make_zip(&[
            ("Demo/manifest.daxlib", r#"{"id":"Demo","version":"1.0.0"}"#),
            ("Demo/lib/functions.tmdl", "function 'Demo.A' = () => 1\n"),
            ("Demo/readme.md", "hi"),
            ("Demo/../evil.txt", "bad"),
        ]);
        let cfg = lib_cfg(&root);
        let r = import_daxlib(&cfg, &bytes, false);
        assert_eq!(r["success"], true, "import={:?}", r);
        assert_eq!(r["functions"], 1);
        assert!(root
            .join("Demo")
            .join("lib")
            .join("functions.tmdl")
            .is_file());
        assert!(root.join("Demo").join("readme.md").is_file());
        assert!(!root.join("Demo").join("functions.tmdl").exists());
        assert!(!root.join("evil.txt").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn import_rejects_dot_ids_without_deleting_library() {
        let base = temp_root("import_dot");
        let lib = base.join("lib");
        std::fs::create_dir_all(&lib).unwrap();
        std::fs::write(base.join("keep.txt"), "keep").unwrap();
        let cfg = lib_cfg(&lib);
        for bad in ["..", ".", "..."] {
            let bytes = make_zip(&[(
                "manifest.daxlib",
                &format!(r#"{{"id":"{}","version":"1.0.0"}}"#, bad),
            )]);
            let r = import_daxlib(&cfg, &bytes, true);
            assert_eq!(r["success"], false, "id={} should be rejected", bad);
            assert!(
                base.join("keep.txt").is_file(),
                "parent deleted by id={}",
                bad
            );
            assert!(lib.is_dir(), "library root deleted by id={}", bad);
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn import_conflict_requires_overwrite() {
        let root = temp_root("import_conflict");
        let cfg = lib_cfg(&root);
        let v1 = make_zip(&[
            ("manifest.daxlib", r#"{"id":"Demo","version":"1.0.0"}"#),
            ("lib/functions.tmdl", "function 'Demo.A' = () => 1\n"),
        ]);
        let v2 = make_zip(&[
            ("manifest.daxlib", r#"{"id":"Demo","version":"2.0.0"}"#),
            ("lib/functions.tmdl", "function 'Demo.B' = () => 2\n"),
        ]);
        assert_eq!(import_daxlib(&cfg, &v1, false)["success"], true);
        std::fs::write(root.join("Demo").join("marker.txt"), "mine").unwrap();

        let conflict = import_daxlib(&cfg, &v2, false);
        assert_eq!(conflict["success"], false);
        assert_eq!(conflict["conflict"], true);
        assert_eq!(conflict["package"], "Demo");
        assert!(root.join("Demo").join("marker.txt").is_file());
        assert_eq!(read_package(&cfg, "Demo")["info"]["version"], "1.0.0");

        let ok = import_daxlib(&cfg, &v2, true);
        assert_eq!(ok["success"], true, "overwrite={:?}", ok);
        assert_eq!(ok["functions"], 1);
        assert_eq!(read_package(&cfg, "Demo")["info"]["version"], "2.0.0");
        assert!(!root.join("Demo").join("marker.txt").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn market_version_dir_resolves_latest_when_empty() {
        let base = temp_root("mvd");
        let pkg = base.join("demo");
        for v in ["1.0.0", "1.2.0", "1.10.0", "2.0.0"] {
            std::fs::create_dir_all(pkg.join(v).join("lib")).unwrap();
            if v != "2.0.0" {
                std::fs::write(
                    pkg.join(v).join("lib").join("functions.tmdl"),
                    "function 'D.F' = () => 1\n",
                )
                .unwrap();
            }
        }
        assert_eq!(market_version_dir(&pkg, ""), Some(pkg.join("1.10.0")));
        assert_eq!(market_version_dir(&pkg, " 1.2.0 "), Some(pkg.join("1.2.0")));
        assert_eq!(market_version_dir(&base.join("missing"), ""), None);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn install_from_market_without_version_installs_latest() {
        let real = market_tree();
        assert_eq!(real["success"], true);
        let pkgs = real["tree"]["packages"].as_object().unwrap();
        let (id, _) = pkgs.iter().next().unwrap();
        let root = temp_root("install_latest");
        let cfg = lib_cfg(&root);
        let r = install_from_market(&cfg, id, "");
        assert_eq!(r["success"], true, "install({})={:?}", id, r);
        assert!(root.join(id).join("manifest.daxlib").is_file());
        assert!(root.join(id).join("lib").join("functions.tmdl").is_file());
        // 已装好的包能被本地库列出，且不会混入 .installing-* 临时目录。
        let list = list_packages(&cfg);
        assert_eq!(list["packages"].as_array().unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn delete_missing_function_returns_error() {
        let root = temp_root("del_missing");
        let pkg = root.join("Demo");
        std::fs::create_dir_all(pkg.join("lib")).unwrap();
        std::fs::write(
            pkg.join("manifest.daxlib"),
            r#"{"id":"Demo","version":"1.0.0"}"#,
        )
        .unwrap();
        std::fs::write(
            pkg.join("lib").join("functions.tmdl"),
            "function 'Demo.A' = () => 1\n",
        )
        .unwrap();
        let cfg = lib_cfg(&root);
        let r = delete_function(&cfg, "Demo", "Demo.Nope");
        assert_eq!(r["success"], false);
        assert_eq!(r["error"], "未找到函数");
        let ok = delete_function(&cfg, "Demo", "Demo.A");
        assert_eq!(ok["success"], true);
        assert_eq!(ok["functions"].as_array().unwrap().len(), 0);
        let _ = std::fs::remove_dir_all(&root);
    }
}
