//! 后台定时维护：自动备份（兼容 autobackup.json）。
//! 任何异常都被吞掉并记录到 last_error，保证守护线程不退出。

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};

use crate::commands;
use crate::core::{backup, config as cfgmod, paths, sync as syncmod};
use crate::state::AppState;

pub struct Scheduler {
    started: AtomicBool,
    pub last_error: Mutex<String>,
}

impl Scheduler {
    pub fn new() -> Self {
        Self {
            started: AtomicBool::new(false),
            last_error: Mutex::new(String::new()),
        }
    }

    /// 应用生命周期内调用一次；重复调用无副作用。
    pub fn start(self: Arc<Self>, app: tauri::AppHandle, state: Arc<AppState>) {
        if self.started.swap(true, Ordering::SeqCst) {
            return;
        }
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(60)).await;
                if let Err(e) = self.tick(&state).await {
                    if let Ok(mut last) = self.last_error.lock() {
                        *last = e;
                    }
                } else if let Ok(mut last) = self.last_error.lock() {
                    last.clear();
                }
                let _ = &app;
            }
        });
    }

    async fn tick(&self, state: &AppState) -> Result<(), String> {
        auto_sync(state).await?;
        let conf = auto_conf()?;
        if !conf.enabled {
            return Ok(());
        }

        let versions = commands::backup_list()?;
        let now = chrono::Local::now().timestamp() as f64;
        let newest = versions
            .first()
            .and_then(|v| v.get("created_at").and_then(|x| x.as_f64()))
            .unwrap_or(0.0);
        if now - newest < (conf.hours * 3600) as f64 {
            return Ok(());
        }

        let dir = auto_backup_dir()?;
        let cfg = state.snapshot_config();
        let bundle = backup::collect_bundle(&cfg, &paths::cache_dir(), false, true, now);
        let raw = backup::build_envelope(&bundle, "")?;
        let value: Value = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
        let name = format!(
            "nexus-{}-auto.json",
            chrono::Local::now().format("%Y%m%d-%H%M%S")
        );
        let _ = std::fs::create_dir_all(&dir);
        cfgmod::write_json_atomic(&dir.join(name), &value)
            .map_err(|e| format!("自动备份写入失败: {e}"))?;

        // 按文件名排序保留最新 keep 份；只清理本程序生成的 nexus-*.json。
        let mut files: Vec<std::path::PathBuf> = std::fs::read_dir(&dir)
            .map_err(|e| e.to_string())?
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.extension().and_then(|x| x.to_str()) == Some("json")
                    && p.file_name()
                        .and_then(|x| x.to_str())
                        .map(|s| s.starts_with("nexus-"))
                        .unwrap_or(false)
            })
            .collect();
        files.sort_by(|a, b| b.file_name().cmp(&a.file_name()));
        for p in files.into_iter().skip(conf.keep as usize) {
            let _ = std::fs::remove_file(p);
        }
        Ok(())
    }
}

/// 按 sync.json 的 auto_enabled / auto_minutes 周期执行远端同步。
async fn auto_sync(state: &AppState) -> Result<(), String> {
    let st = syncmod::status();
    if !st
        .get("auto_enabled")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
    {
        return Ok(());
    }
    let minutes = st.get("auto_minutes").and_then(|v| v.as_i64()).unwrap_or(0);
    if minutes <= 0 {
        return Ok(());
    }
    let now = chrono::Utc::now().timestamp() as f64;
    let last = st.get("last_sync").and_then(|v| v.as_str()).unwrap_or("");
    let last_ts = chrono::DateTime::parse_from_rfc3339(last)
        .map(|d| d.timestamp() as f64)
        .unwrap_or(0.0);
    if last_ts > 0.0 && now - last_ts < (minutes * 60) as f64 {
        return Ok(());
    }
    syncmod::sync_now(state, "").await?;
    Ok(())
}

struct AutoConf {
    enabled: bool,
    hours: i64,
    keep: i64,
}

fn auto_conf() -> Result<AutoConf, String> {
    let path = paths::cache_dir().join("autobackup.json");
    if !path.exists() {
        return Ok(AutoConf {
            enabled: true,
            hours: 24,
            keep: 7,
        });
    }
    let raw = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let v: Value =
        serde_json::from_str(&raw).map_err(|e| format!("autobackup.json 格式非法: {e}"))?;
    if !v.is_object() {
        return Err("autobackup.json 格式非法".to_string());
    }
    let num = |k: &str, d: i64| -> i64 { v.get(k).and_then(|x| x.as_i64()).unwrap_or(d) };
    Ok(AutoConf {
        enabled: v.get("enabled").and_then(|x| x.as_bool()).unwrap_or(true),
        hours: num("hours", 24).clamp(1, 720),
        keep: num("keep", 7).clamp(1, 100),
    })
}

fn configured_auto_backup_dir(v: &Value) -> Option<std::path::PathBuf> {
    v.get("directory")
        .or_else(|| v.get("dir"))
        .and_then(|x| x.as_str())
        .filter(|s| !s.trim().is_empty())
        .map(std::path::PathBuf::from)
}

fn auto_backup_dir() -> Result<std::path::PathBuf, String> {
    let path = paths::cache_dir().join("autobackup.json");
    let custom = if path.exists() {
        let raw = std::fs::read_to_string(&path).unwrap_or_default();
        serde_json::from_str::<Value>(&raw)
            .ok()
            .and_then(|v| configured_auto_backup_dir(&v))
    } else {
        None
    };
    Ok(custom.unwrap_or_else(|| paths::cache_dir().join("nexus-backup").join("auto-backups")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_backup_directory_accepts_canonical_and_legacy_keys() {
        assert_eq!(
            configured_auto_backup_dir(&serde_json::json!({"directory":"D:/backups"})),
            Some(std::path::PathBuf::from("D:/backups"))
        );
        assert_eq!(
            configured_auto_backup_dir(&serde_json::json!({"dir":"D:/legacy"})),
            Some(std::path::PathBuf::from("D:/legacy"))
        );
        assert_eq!(
            configured_auto_backup_dir(&serde_json::json!({"directory":""})),
            None
        );
    }
}

#[tauri::command]
pub fn scheduler_status(scheduler: tauri::State<'_, Arc<Scheduler>>) -> Value {
    let last = scheduler
        .last_error
        .lock()
        .map(|e| e.clone())
        .unwrap_or_default();
    json!({"running": scheduler.started.load(Ordering::SeqCst), "last_error": last})
}
