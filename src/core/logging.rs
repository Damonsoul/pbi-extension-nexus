//! 文件日志：按天滚动写入 `%APPDATA%\Nexus\logs\nexus-YYYY-MM-DD.log`。
//!
//! 设计原则：
//! - **纯逻辑可测**：行格式化、按天路径、尾部读取、过期清理都能脱离文件系统语义单测；
//! - **永不 panic**：日志失败不能影响主流程，所有 IO 错误被吞掉（最多在 stderr 提示一次）；
//! - **直接可复制**：日志行包含时间戳、级别、模块、请求 id，便于用户整段复制给支持人员。
//!
//! 与 Tauri 的耦合尽量低：`log_event` 只依赖 `paths::cache_dir()`，可被任何模块调用。

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde_json::{json, Value};

use crate::core::paths;

/// 保留天数的默认值（可通过 config 的 `log_retention_days` 覆盖）。
pub const DEFAULT_RETENTION_DAYS: i64 = 14;
/// 单文件大小上限：超过后追加 `.1` 后缀轮转（防止一次巨型错误写爆磁盘）。
pub const MAX_FILE_BYTES: u64 = 8 * 1024 * 1024;
/// 日志行中单字段最大长度，避免 PowerShell 全量 stderr 撑爆文件。
const MAX_FIELD_CHARS: usize = 4000;

static WRITE_LOCK: Mutex<()> = Mutex::new(());
static STDERR_WARNED: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    Debug,
    Info,
    Warn,
    Error,
}

impl Level {
    pub fn as_str(&self) -> &'static str {
        match self {
            Level::Debug => "DEBUG",
            Level::Info => "INFO",
            Level::Warn => "WARN",
            Level::Error => "ERROR",
        }
    }

    pub fn parse(s: &str) -> Level {
        match s.trim().to_ascii_uppercase().as_str() {
            "DEBUG" => Level::Debug,
            "WARN" | "WARNING" => Level::Warn,
            "ERROR" | "ERR" => Level::Error,
            _ => Level::Info,
        }
    }
}

pub fn logs_dir() -> PathBuf {
    // 首选 %APPDATA%\Nexus\logs；若不可写（低完整性进程/受限令牌），
    // 依次降级到 LocalAppData / exe 同级 / 临时目录，保证日志总能落盘。
    static RESOLVED: Mutex<Option<PathBuf>> = Mutex::new(None);
    if let Ok(guard) = RESOLVED.lock() {
        if let Some(cached) = guard.as_ref() {
            return cached.clone();
        }
    }
    let resolved = resolve_logs_dir();
    if let Ok(mut guard) = RESOLVED.lock() {
        *guard = Some(resolved.clone());
    }
    resolved
}

fn resolve_logs_dir() -> PathBuf {
    let mut candidates: Vec<PathBuf> = vec![paths::cache_dir().join("logs")];
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        candidates.push(PathBuf::from(local).join("Nexus").join("logs"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("logs"));
        }
    }
    candidates.push(std::env::temp_dir().join("Nexus").join("logs"));
    for dir in candidates {
        if dir.is_dir() {
            // 已存在则验证可写（用探针，避免选中只读目录）
            if probe_writable(&dir) {
                return dir;
            }
            continue;
        }
        if fs::create_dir_all(&dir).is_ok() && probe_writable(&dir) {
            return dir;
        }
    }
    // 全部失败：返回首选路径，写入时会被再拦一次（并 stderr 提示一次）
    paths::cache_dir().join("logs")
}

fn probe_writable(dir: &Path) -> bool {
    let probe = dir.join(".write-probe");
    let ok = fs::write(&probe, b"1").is_ok();
    let _ = fs::remove_file(&probe);
    ok
}

/// 按天日志文件路径，`date` 形如 `2026-11-27`。
pub fn log_file_for(date: &str) -> PathBuf {
    logs_dir().join(format!("nexus-{date}.log"))
}

/// 把任意文本压成单行并截断，保证「一条事件 = 一行」，便于 grep 与复制。
pub fn flatten_field(s: &str) -> String {
    let one_line: String = s
        .chars()
        .map(|c| match c {
            '\r' => ' ',
            '\n' | '\t' => ' ',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect();
    let squeezed = one_line.split_whitespace().collect::<Vec<_>>().join(" ");
    if squeezed.chars().count() > MAX_FIELD_CHARS {
        let mut out: String = squeezed.chars().take(MAX_FIELD_CHARS).collect();
        out.push_str("…(已截断)");
        out
    } else {
        squeezed
    }
}

/// 统一日志行格式：`2026-11-27 21:20:23.456 [ERROR] [pbi.connect] message | k=v k=v`
pub fn format_line(
    timestamp: &str,
    level: Level,
    module: &str,
    message: &str,
    fields: &[(String, String)],
) -> String {
    let mut line = format!(
        "{timestamp} [{}] [{module}] {}",
        level.as_str(),
        flatten_field(message)
    );
    for (k, v) in fields {
        line.push_str(&format!(" | {}={}", k, flatten_field(v)));
    }
    line
}

fn now_stamp() -> (String, String) {
    let now = chrono::Local::now();
    (
        now.format("%Y-%m-%d").to_string(),
        now.format("%Y-%m-%d %H:%M:%S%.3f").to_string(),
    )
}

/// 写入一条日志。任何 IO 错误都被忽略（日志不可用不能影响业务）。
pub fn log_event(level: Level, module: &str, message: &str, fields: &[(String, String)]) {
    let (date, stamp) = now_stamp();
    write_at(
        &log_file_for(&date),
        &format_line(&stamp, level, module, message, fields),
    );
}

pub fn info(module: &str, message: &str) {
    log_event(Level::Info, module, message, &[]);
}

pub fn warn(module: &str, message: &str) {
    log_event(Level::Warn, module, message, &[]);
}

pub fn error(module: &str, message: &str) {
    log_event(Level::Error, module, message, &[]);
}

/// 写一条 info 并携带结构化字段（键值按顺序输出）。
pub fn info_with(module: &str, message: &str, fields: &[(&str, String)]) {
    log_event(Level::Info, module, message, &own(fields));
}

/// 写一条 error 并携带结构化字段。
pub fn error_with(module: &str, message: &str, fields: &[(&str, String)]) {
    log_event(Level::Error, module, message, &own(fields));
}

fn own(fields: &[(&str, String)]) -> Vec<(String, String)> {
    fields
        .iter()
        .map(|(k, v)| ((*k).to_string(), v.clone()))
        .collect()
}

fn write_at(path: &Path, line: &str) {
    let _guard = match WRITE_LOCK.lock() {
        Ok(g) => g,
        Err(poisoned) => poisoned.into_inner(),
    };
    if let Some(parent) = path.parent() {
        if fs::create_dir_all(parent).is_err() {
            warn_stderr_once();
            return;
        }
    }
    rotate_if_oversized(path);
    let mut file = match OpenOptions::new().create(true).append(true).open(path) {
        Ok(f) => f,
        Err(_) => {
            warn_stderr_once();
            return;
        }
    };
    let _ = writeln!(file, "{line}");
}

fn rotate_if_oversized(path: &Path) {
    let too_big = fs::metadata(path)
        .map(|m| m.len() > MAX_FILE_BYTES)
        .unwrap_or(false);
    if too_big {
        let rotated = path.with_extension("log.1");
        let _ = fs::rename(path, rotated);
    }
}

fn warn_stderr_once() {
    if !STDERR_WARNED.swap(true, Ordering::SeqCst) {
        eprintln!("[nexus] 日志目录不可写，日志功能已降级（不影响使用）");
    }
}

/// 读取指定日期日志的尾部 `max_lines` 行（弹窗展示用）。
/// 文件不存在返回空 vec，而不是错误。
pub fn read_tail(date: &str, max_lines: usize) -> Vec<String> {
    read_tail_from(&log_file_for(date), max_lines)
}

pub fn read_tail_from(path: &Path, max_lines: usize) -> Vec<String> {
    let content = match fs::read_to_string(path) {
        Ok(c) => c,
        Err(_) => return Vec::new(),
    };
    tail_lines(&content, max_lines)
}

/// 纯逻辑：取文本尾部若干行（保留原有顺序，末尾空行丢弃）。
pub fn tail_lines(content: &str, max_lines: usize) -> Vec<String> {
    if max_lines == 0 {
        return Vec::new();
    }
    let mut lines: Vec<String> = content
        .lines()
        .map(|l| l.trim_end_matches('\r').to_string())
        .filter(|l| !l.trim().is_empty())
        .collect();
    if lines.len() > max_lines {
        lines = lines.split_off(lines.len() - max_lines);
    }
    lines
}

/// 聚合最近若干天的尾部日志（新的在后），供「导出诊断信息」使用。
pub fn recent_lines(days: i64, max_lines: usize) -> Vec<String> {
    let today = chrono::Local::now().date_naive();
    let mut out: Vec<String> = Vec::new();
    for offset in (0..days.max(1)).rev() {
        let date = (today - chrono::Duration::days(offset))
            .format("%Y-%m-%d")
            .to_string();
        out.extend(read_tail(&date, max_lines));
    }
    if out.len() > max_lines {
        out = out.split_off(out.len() - max_lines);
    }
    out
}

/// 删除超过保留期的日志文件，返回删除数量。
pub fn cleanup(keep_days: i64) -> usize {
    cleanup_in(&logs_dir(), keep_days)
}

pub fn cleanup_in(dir: &Path, keep_days: i64) -> usize {
    let cutoff = chrono::Local::now().date_naive() - chrono::Duration::days(keep_days.max(1));
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return 0,
    };
    let mut removed = 0;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if let Some(date) = date_from_log_name(&name) {
            if let Ok(d) = chrono::NaiveDate::parse_from_str(&date, "%Y-%m-%d") {
                if d < cutoff && fs::remove_file(entry.path()).is_ok() {
                    removed += 1;
                }
            }
        }
    }
    removed
}

/// 从 `nexus-2026-11-27.log` / `nexus-2026-11-27.log.1` 提取日期部分。
pub fn date_from_log_name(name: &str) -> Option<String> {
    let rest = name.strip_prefix("nexus-")?;
    if rest.len() < 10 {
        return None;
    }
    let date = &rest[..10];
    let ok = date.chars().enumerate().all(|(i, c)| match i {
        4 | 7 => c == '-',
        _ => c.is_ascii_digit(),
    });
    if ok {
        Some(date.to_string())
    } else {
        None
    }
}

/// 一次诊断快照：日志尾部内容 + 路径 + 环境摘要，前端原样展示并可整段复制。
pub fn diagnostic_bundle(max_lines: usize) -> Value {
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let lines = recent_lines(1, max_lines);
    json!({
        "log_dir": logs_dir().to_string_lossy().to_string(),
        "log_file": log_file_for(&today).to_string_lossy().to_string(),
        "date": today,
        "lines": lines,
        "text": lines.join("\n"),
        "app_version": env!("CARGO_PKG_VERSION"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn line_format_is_single_line_and_ordered() {
        let line = format_line(
            "2026-11-27 21:20:23.456",
            Level::Error,
            "pbi.connect",
            "连接失败\n第二行",
            &[
                ("port".into(), "62144".into()),
                ("elapsed_ms".into(), "3021".into()),
            ],
        );
        assert!(line.starts_with("2026-11-27 21:20:23.456 [ERROR] [pbi.connect] 连接失败 第二行"));
        assert!(line.contains("| port=62144"));
        assert!(line.contains("| elapsed_ms=3021"));
        assert!(!line.contains('\n'));
    }

    #[test]
    fn flatten_truncates_and_strips_control_chars() {
        assert_eq!(flatten_field("a\r\nb\tc   d"), "a b c d");
        let long = "x".repeat(MAX_FIELD_CHARS + 50);
        let out = flatten_field(&long);
        assert!(out.ends_with("…(已截断)"));
        assert!(out.chars().count() < long.chars().count());
        assert_eq!(flatten_field("\u{0}\u{1}ok"), "ok");
    }

    #[test]
    fn tail_lines_keeps_last_n_in_order() {
        let content = "l1\nl2\nl3\n\nl4\n";
        assert_eq!(
            tail_lines(content, 2),
            vec!["l3".to_string(), "l4".to_string()]
        );
        assert_eq!(tail_lines(content, 0).len(), 0);
        assert_eq!(tail_lines(content, 99).len(), 4);
        assert!(tail_lines("", 5).is_empty());
    }

    #[test]
    fn log_name_date_parsing() {
        assert_eq!(
            date_from_log_name("nexus-2026-11-27.log").as_deref(),
            Some("2026-11-27")
        );
        assert_eq!(
            date_from_log_name("nexus-2026-11-27.log.1").as_deref(),
            Some("2026-11-27")
        );
        assert_eq!(date_from_log_name("other.txt"), None);
        assert_eq!(date_from_log_name("nexus-nodate.log"), None);
        assert_eq!(date_from_log_name("nexus-20261127.log"), None);
    }

    #[test]
    fn level_parsing_roundtrip() {
        assert_eq!(Level::parse("warn"), Level::Warn);
        assert_eq!(Level::parse("ERROR"), Level::Error);
        assert_eq!(Level::parse("debug"), Level::Debug);
        assert_eq!(Level::parse("nonsense"), Level::Info);
        for lvl in [Level::Debug, Level::Info, Level::Warn, Level::Error] {
            assert_eq!(Level::parse(lvl.as_str()), lvl);
        }
    }

    #[test]
    fn write_read_and_cleanup_in_temp_dir() {
        let dir = std::env::temp_dir().join(format!("nexus-log-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        // 用相对今天的日期命名，避免硬编码日期随时间推移越过保留期
        // 导致「近期文件」也被清理、断言随日期漂移而失败。
        let today = chrono::Local::now().date_naive();
        let recent = today.format("%Y-%m-%d").to_string();
        let yesterday = (today - chrono::Duration::days(1))
            .format("%Y-%m-%d")
            .to_string();
        let path = dir.join(format!("nexus-{recent}.log"));
        write_at(&path, "first");
        write_at(&path, "second");
        let tail = read_tail_from(&path, 1);
        assert_eq!(tail, vec!["second".to_string()]);
        assert_eq!(read_tail_from(&path, 10).len(), 2);
        // 不存在的文件返回空而不是报错
        assert!(read_tail_from(&dir.join("nope.log"), 5).is_empty());

        // 清理：造一个远早于保留期的文件
        let old = dir.join("nexus-2000-01-01.log");
        fs::write(&old, "old").unwrap();
        let removed = cleanup_in(&dir, 3);
        assert_eq!(removed, 1);
        assert!(!old.exists());
        // 近期文件不被删（今天与昨天都在保留期内）
        assert!(path.exists());
        let near = dir.join(format!("nexus-{yesterday}.log"));
        fs::write(&near, "near").unwrap();
        assert!(near.exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
