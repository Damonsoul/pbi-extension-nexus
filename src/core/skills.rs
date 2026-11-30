//! 技能包（skills）管理：从 .zip 导入，注册到 config.json 的 skills 列表。
//! 与 Python 版 skills.py 完全兼容：技能目录 <CACHE_DIR>/skills/<id>/prompt.md。

use crate::core::config::{self as cfgmod, Config};
use crate::core::paths;
use serde_json::{json, Value};
use std::path::PathBuf;

const MANIFEST: &str = "skill.json";
const PROMPT_FILE: &str = "prompt.md";
const BUILTIN: &[&str] = &["clear", "compact", "search", "skills"];

pub fn skills_dir() -> PathBuf {
    let d = paths::cache_dir().join("skills");
    let _ = std::fs::create_dir_all(&d);
    d
}

fn sanitize(name: &str) -> String {
    let last = name
        .trim()
        .replace('\\', "/")
        .split('/')
        .last()
        .unwrap_or("")
        .to_string();
    let cleaned: String = last
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let s = cleaned.chars().take(80).collect::<String>();
    if s.is_empty() {
        "skill".into()
    } else {
        s
    }
}

fn field(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

pub fn list(config: &Config) -> Vec<Value> {
    config
        .get("skills")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default()
}

pub fn resolve(command: &str, config: &Config) -> Option<Value> {
    if BUILTIN.contains(&command) {
        return None;
    }
    list(config)
        .into_iter()
        .find(|s| field(s, "command") == command)
}

pub fn read_prompt(skill_id: &str) -> String {
    let p = skills_dir().join(skill_id).join(PROMPT_FILE);
    std::fs::read_to_string(p).unwrap_or_default()
}

pub fn build_system_block(ids: &[String]) -> String {
    let parts: Vec<String> = ids
        .iter()
        .map(|id| read_prompt(id))
        .filter(|p| !p.trim().is_empty())
        .collect();
    if parts.is_empty() {
        return String::new();
    }
    let mut block = String::from("\n\n## 已启用的技能（Skills）\n");
    block.push_str("以下是用户通过斜杠命令启用的专业技能指引，请在本轮对话中遵循它们：\n\n");
    block.push_str(&parts.join("\n\n---\n\n"));
    block
}

pub fn delete(skill_id: &str, config: &mut Config) -> Value {
    let skills: Vec<Value> = list(config)
        .into_iter()
        .filter(|s| field(s, "id") != skill_id)
        .collect();
    config["skills"] = json!(skills);
    if let Err(e) = cfgmod::save_config(config) {
        return json!({"success": false, "msg": format!("保存配置失败: {}", e)});
    }
    let _ = std::fs::remove_dir_all(skills_dir().join(skill_id));
    json!({"success": true, "skills": skills})
}

/// 从 zip 字节导入技能；config 会被更新并写盘。
pub fn import(zip_bytes: &[u8], config: &mut Config) -> Value {
    let cursor = std::io::Cursor::new(zip_bytes);
    let mut archive = match zip::ZipArchive::new(cursor) {
        Ok(a) => a,
        Err(e) => return json!({"success": false, "msg": format!("压缩包解析失败: {}", e)}),
    };
    let all_names: Vec<String> = (0..archive.len())
        .filter_map(|i| archive.by_index(i).ok().map(|f| f.name().to_string()))
        .collect();
    let manifest_name = all_names
        .iter()
        .find(|n| n.ends_with(MANIFEST) && n.matches('/').count() <= 1)
        .cloned();
    let manifest_name = match manifest_name {
        Some(n) => n,
        None => {
            return json!({"success": false, "msg": format!("压缩包中缺少 {} 清单文件", MANIFEST)})
        }
    };
    let manifest: Value = match archive.by_name(&manifest_name) {
        Ok(mut f) => {
            let mut buf = String::new();
            match std::io::Read::read_to_string(&mut f, &mut buf) {
                Ok(_) => match serde_json::from_str(&buf) {
                    Ok(v) => v,
                    Err(e) => {
                        return json!({"success": false, "msg": format!("skill.json 解析失败: {}", e)})
                    }
                },
                Err(e) => {
                    return json!({"success": false, "msg": format!("skill.json 读取失败: {}", e)})
                }
            }
        }
        Err(e) => return json!({"success": false, "msg": format!("skill.json 读取失败: {}", e)}),
    };
    if !manifest.is_object() {
        return json!({"success": false, "msg": "skill.json 必须是 JSON 对象"});
    }
    let sid = sanitize(&{
        let id = field(&manifest, "id");
        if id.is_empty() {
            field(&manifest, "name")
        } else {
            id
        }
    });
    if sid.is_empty() {
        return json!({"success": false, "msg": "清单缺少 id 或 name 字段"});
    }
    let name = {
        let n = field(&manifest, "name");
        if n.is_empty() {
            sid.clone()
        } else {
            n
        }
    };
    let command_raw = field(&manifest, "command");
    let command = command_raw.trim_start_matches('/').to_string();
    if command.is_empty() {
        return json!({"success": false, "msg": "清单缺少 command 字段（斜杠命令，如 foo）"});
    }
    if BUILTIN.contains(&command.as_str()) {
        return json!({"success": false, "msg": format!("斜杠命令 /{} 是系统保留命令，请更换", command)});
    }
    if resolve(&command, config).is_some() {
        return json!({"success": false, "msg": format!("斜杠命令 /{} 已被其他技能占用，请更换 command", command)});
    }
    let mut prompt = field(&manifest, "prompt");
    if prompt.is_empty() {
        if let Some(n) = all_names.iter().find(|n| n.ends_with(PROMPT_FILE)) {
            if let Ok(mut f) = archive.by_name(n) {
                let mut buf = String::new();
                let _ = std::io::Read::read_to_string(&mut f, &mut buf);
                prompt = buf;
            }
        }
    }
    if prompt.trim().is_empty() {
        return json!({"success": false, "msg": "技能缺少提示词内容（清单 prompt 字段或 prompt.md 文件）"});
    }

    let dest = skills_dir().join(&sid);
    if dest.exists() {
        let _ = std::fs::remove_dir_all(&dest);
    }
    if let Err(e) = std::fs::create_dir_all(&dest) {
        return json!({"success": false, "msg": format!("创建技能目录失败: {}", e)});
    }
    let root = dest.canonicalize().unwrap_or_else(|_| dest.clone());
    for n in &all_names {
        if n.starts_with('/') || n.split('/').any(|p| p == "..") {
            continue;
        }
        let target = dest.join(n);
        let ok = match target.canonicalize() {
            Ok(c) => c.starts_with(&root),
            Err(_) => target
                .parent()
                .and_then(|p| p.canonicalize().ok())
                .map(|p| p.starts_with(&root))
                .unwrap_or(false),
        };
        if !ok {
            continue;
        }
        if let Ok(mut f) = archive.by_name(n) {
            if n.ends_with('/') {
                let _ = std::fs::create_dir_all(&target);
            } else {
                if let Some(parent) = target.parent() {
                    let _ = std::fs::create_dir_all(parent);
                }
                let mut buf = Vec::new();
                if std::io::Read::read_to_end(&mut f, &mut buf).is_ok() {
                    let _ = std::fs::write(&target, &buf);
                }
            }
        }
    }
    let _ = std::fs::write(dest.join(PROMPT_FILE), &prompt);

    let meta = json!({
        "id": sid,
        "name": name,
        "command": command,
        "description": field(&manifest, "description"),
        "version": if field(&manifest, "version").is_empty() { "1.0".into() } else { field(&manifest, "version") },
        "author": field(&manifest, "author"),
        "path": dest.to_string_lossy().into_owned(),
    });
    let mut skills: Vec<Value> = list(config)
        .into_iter()
        .filter(|s| field(s, "id") != sid)
        .collect();
    skills.push(meta.clone());
    config["skills"] = json!(skills);
    if let Err(e) = cfgmod::save_config(config) {
        return json!({"success": false, "msg": format!("保存配置失败: {}", e)});
    }
    json!({"success": true, "skill": meta, "skills": skills})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_makes_safe_id() {
        assert_eq!(sanitize("../../evil/My.Skill_1"), "My.Skill_1");
        assert_eq!(sanitize(""), "skill");
    }

    #[test]
    fn builtin_commands_resolve_to_none() {
        let mut cfg = Config::new();
        cfg.insert("skills".into(), json!([]));
        assert!(resolve("clear", &cfg).is_none());
    }
}
