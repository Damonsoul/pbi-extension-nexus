//! 本地 Power BI Desktop 实例端口扫描（移植自 Python utils.find_pbi_desktop_ports）。
//!
//! 设计：Windows 底层进程/端口/窗口数据由一小段 PowerShell 采集为 JSON，
//! 名称匹配的全部逻辑在本模块用纯 Rust 实现并可独立测试（不依赖 Tauri/系统）。

use serde::Deserialize;
use std::collections::{HashMap, HashSet};

/// 扫描到的单个 Power BI 实例。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct PbiPort {
    pub port: u16,
    pub name: String,
    pub pid: u32,
}

#[derive(Debug, Deserialize, Default)]
struct RawProc {
    #[serde(default)]
    pid: u32,
    #[serde(default)]
    ppid: u32,
    #[serde(default)]
    name: String,
    #[serde(default)]
    cmdline: String,
}

#[derive(Debug, Deserialize, Default)]
struct RawListen {
    #[serde(default)]
    pid: u32,
    #[serde(default)]
    port: u16,
}

#[derive(Debug, Deserialize, Default)]
pub struct RawScan {
    #[serde(default)]
    processes: Vec<RawProc>,
    #[serde(default)]
    listens: Vec<RawListen>,
    #[serde(default)]
    titles: HashMap<String, String>,
}

const IGNORE_TITLE_PREFIXES: [&str; 4] = [
    "GDI+ Window",
    ".NET-BroadcastEventWindow",
    "MSCTFIME UI",
    "Default IME",
];

/// 从命令行中提取报表文件名（.pbix / .pbit / .pbip）。
/// PBIDesktop.exe 的报表路径通常用双引号包住，且文件名本身可能含空格
/// （例如 `"...\YDF违章数据 - 自驾业务.pbix"`）。必须先按引号取完整参数，
/// 再取 basename；直接 split_whitespace 会把名字截成最后一段「自驾业务」。
pub fn report_name_from_cmdline(cmdline: &str) -> Option<String> {
    fn report_name(arg: &str) -> Option<String> {
        let trimmed = arg.trim().trim_matches('"').trim_matches('\'');
        let low = trimmed.to_ascii_lowercase();
        if !(low.ends_with(".pbix") || low.ends_with(".pbit") || low.ends_with(".pbip")) {
            return None;
        }
        let base = trimmed.rsplit(['\\', '/']).next().unwrap_or(trimmed);
        let name = base.rsplit_once('.').map(|(n, _)| n).unwrap_or(base);
        if name.is_empty() {
            None
        } else {
            Some(name.to_string())
        }
    }

    // 先处理带引号的参数（Windows 路径含空格时的标准形式）。
    let bytes = cmdline.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'"' || bytes[i] == b'\'' {
            let quote = bytes[i];
            let start = i + 1;
            let mut end = start;
            while end < bytes.len() && bytes[end] != quote {
                end += 1;
            }
            if let Some(name) = report_name(&cmdline[start..end]) {
                return Some(name);
            }
            i = if end < bytes.len() { end + 1 } else { end };
        } else {
            i += 1;
        }
    }
    // 再处理无引号路径，从后往前取第一个。
    cmdline.split_whitespace().rev().find_map(report_name)
}

/// 清洗窗口标题为报表名。返回 None 表示应忽略。
pub fn clean_window_title(title: &str, is_pbi_proc: bool) -> Option<String> {
    let has_marker = title.contains("Power BI Desktop") || title.contains(" - Power BI");
    if !(is_pbi_proc || has_marker) {
        return None;
    }
    let clean = title
        .replace(" - Power BI Desktop", "")
        .replace(" - Power BI", "")
        .replace('*', "")
        .trim()
        .to_string();
    if clean.is_empty() || clean == "Power BI Desktop" {
        return None;
    }
    if IGNORE_TITLE_PREFIXES.iter().any(|p| clean.starts_with(p)) {
        return None;
    }
    Some(clean)
}

/// 纯逻辑：从采集到的原始数据匹配出端口实例列表。
pub fn match_instances(raw: &RawScan) -> Vec<PbiPort> {
    // 1) 命令行名称 + PBI 进程集合
    let mut cmdline_names: HashMap<u32, String> = HashMap::new();
    let mut pbi_pids: HashSet<u32> = HashSet::new();
    let mut parent_of: HashMap<u32, u32> = HashMap::new();
    let mut is_msmdsrv: HashSet<u32> = HashSet::new();

    for p in &raw.processes {
        parent_of.insert(p.pid, p.ppid);
        let lname = p.name.to_ascii_lowercase();
        if lname == "pbidesktop.exe" {
            pbi_pids.insert(p.pid);
            if let Some(n) = report_name_from_cmdline(&p.cmdline) {
                cmdline_names.entry(p.pid).or_insert(n);
            }
        } else if lname == "msmdsrv.exe" {
            is_msmdsrv.insert(p.pid);
        }
    }

    // 2) 窗口标题名称（pid -> name）；同 pid 保留更精简者
    let mut window_names: HashMap<u32, String> = HashMap::new();
    for (pid_s, title) in &raw.titles {
        let pid: u32 = match pid_s.parse() {
            Ok(v) => v,
            Err(_) => continue,
        };
        let is_pbi = pbi_pids.contains(&pid);
        if let Some(name) = clean_window_title(title, is_pbi) {
            let replace = window_names
                .get(&pid)
                .map(|prev| name.len() < prev.len())
                .unwrap_or(true);
            if replace {
                window_names.insert(pid, name);
            }
        }
    }

    // 3) 兜底候选名（确定性顺序）
    let mut available_titles: Vec<String> = Vec::new();
    let mut pids_sorted: Vec<u32> = cmdline_names.keys().copied().collect();
    pids_sorted.sort_unstable();
    for pid in pids_sorted {
        if let Some(n) = cmdline_names.get(&pid) {
            if !available_titles.contains(n) {
                available_titles.push(n.clone());
            }
        }
    }
    let mut wpids_sorted: Vec<u32> = window_names.keys().copied().collect();
    wpids_sorted.sort_unstable();
    for pid in wpids_sorted {
        if let Some(n) = window_names.get(&pid) {
            if !available_titles.contains(n) {
                available_titles.push(n.clone());
            }
        }
    }

    // 4) 引擎：msmdsrv.exe -> 监听端口 + 5 层父进程血统匹配名称
    let mut engines: Vec<(u32, Vec<u16>, Option<String>)> = Vec::new();
    let mut engine_pids: Vec<u32> = is_msmdsrv.iter().copied().collect();
    engine_pids.sort_unstable();

    for pid in engine_pids {
        let mut ports: Vec<u16> = raw
            .listens
            .iter()
            .filter(|l| l.pid == pid)
            .map(|l| l.port)
            .collect();
        ports.sort_unstable();
        ports.dedup();
        if ports.is_empty() {
            continue;
        }

        // Python 原版返回的 pid 是 msmdsrv 的父进程（PBIDesktop）PID，而非引擎 PID。
        let parent_pid = *parent_of.get(&pid).unwrap_or(&pid);
        let mut matched: Option<String> = None;
        let mut ancestors: Vec<u32> = Vec::new();
        let mut cur = parent_pid;
        for _ in 0..5 {
            if cur == 0 {
                break;
            }
            ancestors.push(cur);
            cur = *parent_of.get(&cur).unwrap_or(&0);
        }
        for apid in ancestors {
            if let Some(n) = cmdline_names.get(&apid) {
                matched = Some(n.clone());
                break;
            }
            if let Some(n) = window_names.get(&apid) {
                matched = Some(n.clone());
                break;
            }
        }
        engines.push((parent_pid, ports, matched));
    }

    // 5) 孤儿兜底：仅唯一引擎 + 唯一孤儿 + 唯一候选名时赋值，避免多实例错配
    let orphan_count = engines.iter().filter(|e| e.2.is_none()).count();
    if engines.len() == 1 && orphan_count == 1 && available_titles.len() == 1 {
        if let Some(e) = engines.iter_mut().find(|e| e.2.is_none()) {
            e.2 = Some(available_titles[0].clone());
        }
    }

    // 6) 摊平为实例列表
    let mut instances: Vec<PbiPort> = Vec::new();
    for (pid, ports, name) in engines {
        let name = name.unwrap_or_else(|| format!("未命名 (Port {})", ports[0]));
        for port in ports {
            instances.push(PbiPort {
                port,
                name: name.clone(),
                pid,
            });
        }
    }
    instances.sort_by(|a, b| a.name.cmp(&b.name).then(a.port.cmp(&b.port)));
    instances
}

/// 解析 PBI 写入的 msmdsrv.port.txt。内容为 UTF-16LE 或 ASCII 的纯数字端口。
/// 实测：`6 00 2 00 1 00 4 00 4 00`（即 "62144" 的 UTF-16LE）。
fn parse_port_file(bytes: &[u8]) -> Option<u16> {
    if bytes.is_empty() {
        return None;
    }
    // UTF-16LE：偶数位为 ASCII 数字、奇数位为 0
    if bytes.len() >= 2 && bytes.iter().skip(1).step_by(2).all(|&b| b == 0) {
        let units: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        let s: String = String::from_utf16_lossy(&units);
        return s.trim().parse::<u16>().ok();
    }
    // ASCII / UTF-8
    let s = String::from_utf8_lossy(bytes);
    s.trim().trim_matches('\u{feff}').parse::<u16>().ok()
}

/// 以共享读方式读取被 Power BI 进程占用的文件（trc 日志）。
/// Power BI 运行时持有 FlightRecorderCurrent.trc 独占写句柄，普通 read 会失败；
/// Windows 上需 FILE_SHARE_READ|WRITE|DELETE (0x07) 才能打开。
fn read_locked_file(path: &std::path::Path) -> Option<Vec<u8>> {
    use std::io::Read;
    let mut opts = std::fs::OpenOptions::new();
    opts.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        opts.share_mode(0x0000_0007); // FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE
    }
    let f = opts.open(path).ok()?;
    // 报表路径出现在日志很靠前的位置，限制上限避免异常大文件拖慢扫描
    let mut buf = Vec::new();
    f.take(4 * 1024 * 1024).read_to_end(&mut buf).ok()?;
    Some(buf)
}

/// 从 FlightRecorderCurrent.trc 内容中解析报表名。
/// trc 是 UTF-16LE（BOM FF FE）XML 文本，其中包含形如
/// `<ddl700_700:PackagePath>\\server\dir\报表名.pbix</ddl700_700:PackagePath>`
/// 的标签；取其 basename 去掉 .pbix/.pbit/.pbip 扩展名即报表名。
fn parse_report_name_from_trc(bytes: &[u8]) -> Option<String> {
    if bytes.is_empty() {
        return None;
    }
    let text = if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        String::from_utf16_lossy(&units)
    } else if bytes.len() >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF {
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        String::from_utf16_lossy(&units)
    } else {
        String::from_utf8_lossy(bytes).into_owned()
    };
    // A trc file can contain many PackagePath events. Power BI writes the
    // currently open report last; earlier events are stale and may show an
    // old/opened-before report name. Iterate all matches and keep the last
    // valid report file path.
    const OPEN: &str = ":PackagePath>";
    let mut remaining = text.as_str();
    let mut chosen: Option<String> = None;
    while let Some(pos) = remaining.find(OPEN) {
        let rest = &remaining[pos + OPEN.len()..];
        let end = rest.find('<').unwrap_or(rest.len());
        let path = rest[..end].trim();
        let base = path
            .rsplit(['\\', '/'])
            .next()
            .unwrap_or(path)
            .trim()
            .trim_matches('"')
            .trim_matches('\'')
            .trim();
        if !base.is_empty() {
            let lower = base.to_ascii_lowercase();
            let name =
                if lower.ends_with(".pbix") || lower.ends_with(".pbit") || lower.ends_with(".pbip")
                {
                    &base[..base.len() - 5]
                } else {
                    base
                };
            let name = name.trim();
            if !name.is_empty() {
                chosen = Some(name.to_string());
            }
        }
        remaining = &rest[end.min(rest.len())..];
    }
    chosen
}

/// 从文件系统扫描 Power BI Desktop 实例（端口 + 报表名）。
/// 每个打开的报表对应一个 AnalysisServicesWorkspace_<guid> 目录：
/// 端口写在 <ws>/Data/msmdsrv.port.txt（旧版在 <ws>/ 下），
/// 报表名藏在 <ws>/Data/FlightRecorderCurrent.trc 的 PackagePath 标签里。
/// 全部走文件系统，绕开受限 WMI 进程枚举，降权/受限令牌下同样可靠。
pub fn scan_workspace_instances() -> Vec<(u16, Option<String>)> {
    let local = match dirs::data_local_dir() {
        Some(p) => p,
        None => return Vec::new(),
    };
    // 经典安装版：<LOCALAPPDATA>\Microsoft\Power BI Desktop\AnalysisServicesWorkspaces
    let mut roots: Vec<std::path::PathBuf> = vec![local
        .join("Microsoft")
        .join("Power BI Desktop")
        .join("AnalysisServicesWorkspaces")];
    // Microsoft Store / MSIX 版：<LOCALAPPDATA>\Packages\Microsoft.MicrosoftPowerBIDesktop_*\LocalState\AnalysisServicesWorkspaces
    if let Ok(entries) = std::fs::read_dir(local.join("Packages")) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            if name
                .to_string_lossy()
                .starts_with("Microsoft.MicrosoftPowerBIDesktop_")
            {
                roots.push(
                    entry
                        .path()
                        .join("LocalState")
                        .join("AnalysisServicesWorkspaces"),
                );
            }
        }
    }
    let mut out: Vec<(u16, Option<String>)> = Vec::new();
    for base in roots {
        let entries = match std::fs::read_dir(&base) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            if !entry.path().is_dir() {
                continue;
            }
            let port = [
                entry.path().join("Data").join("msmdsrv.port.txt"),
                entry.path().join("msmdsrv.port.txt"),
            ]
            .iter()
            .find_map(|pf| std::fs::read(pf).ok().and_then(|b| parse_port_file(&b)));
            let port = match port {
                Some(p) => p,
                None => continue,
            };
            if out.iter().any(|(p, _)| *p == port) {
                continue;
            }
            let report_name = [
                entry.path().join("Data").join("FlightRecorderCurrent.trc"),
                entry.path().join("FlightRecorderCurrent.trc"),
            ]
            .iter()
            .find_map(|tp| read_locked_file(tp).and_then(|b| parse_report_name_from_trc(&b)));
            out.push((port, report_name));
        }
    }
    out.sort_unstable_by_key(|(p, _)| *p);
    out
}

/// 兼容旧接口：仅返回端口列表。
pub fn scan_workspace_ports() -> Vec<u16> {
    scan_workspace_instances()
        .into_iter()
        .map(|(p, _)| p)
        .collect()
}

/// 通过 PowerShell/WMI 采集并匹配实例（仅在进程枚举权限充足时才有结果）。
fn scan_via_wmi() -> Vec<PbiPort> {
    let script = r#"
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$procs = @(Get-CimInstance Win32_Process | ForEach-Object {
  [pscustomobject]@{ pid = [int]$_.ProcessId; ppid = [int]$_.ParentProcessId; name = [string]$_.Name; cmdline = [string]$_.CommandLine }
})
$listen = @(Get-NetTCPConnection -State Listen | Where-Object { $_.LocalAddress -in @('127.0.0.1','::1','0.0.0.0','::') } | ForEach-Object {
  [pscustomobject]@{ pid = [int]$_.OwningProcess; port = [int]$_.LocalPort }
})
$titles = @{}
Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { $titles[[string]$_.Id] = [string]$_.MainWindowTitle }
[pscustomobject]@{ processes = $procs; listens = $listen; titles = $titles } | ConvertTo-Json -Depth 5 -Compress
"#;

    let mut cmd = std::process::Command::new("powershell");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", script])
        .stdin(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = match cmd.output() {
        Ok(o) => o,
        Err(_) => return Vec::new(),
    };
    // 用统一解码器：脚本里 OutputEncoding 虽是 UTF-8，但中文 Windows 上
    // 仍可能输出 GBK，from_utf8_lossy 会把中文变成「锟斤拷」，导致 JSON 解析失败。
    let text = crate::core::wintext::decode(&out.stdout);
    let raw: RawScan = match serde_json::from_str(text.trim()) {
        Ok(v) => v,
        Err(_) => return Vec::new(),
    };
    match_instances(&raw)
}

/// 纯逻辑：判断是否需要执行 PowerShell/WMI 采集。
///
/// 文件系统源（msmdsrv.port.txt + FlightRecorderCurrent.trc）已经能给出端口与
/// 报表名时，WMI 只剩 pid 这一项信息，而 pid 在连接链路里完全没被使用；此时
/// 跳过 WMI 可以省掉 1~10 秒的子进程枚举。只有 FS 源为空（降权环境）或某个
/// 端口缺少 TRC 名称（需要窗口标题/命令行兜底）时才真正执行 WMI。
pub fn needs_wmi(fs_instances: &[(u16, Option<String>)]) -> bool {
    fs_instances.is_empty() || fs_instances.iter().any(|(_, name)| name.is_none())
}

/// 纯逻辑：合并文件系统实例与 WMI 结果为最终实例列表。
/// `wmi` 允许为空，表示「本次没有执行 WMI」（此时 pid 为 0，不影响连接）。
pub fn merge_instances(fs_instances: Vec<(u16, Option<String>)>, wmi: &[PbiPort]) -> Vec<PbiPort> {
    let mut instances: Vec<PbiPort> = Vec::new();
    for (port, trc_name) in fs_instances {
        // TRC PackagePath is the full report name (e.g. "YDF违章数据 - 自驾业务").
        // WMI window titles are only a fallback because Power BI often truncates
        // them at the last " - " segment (e.g. "自驾业务").
        let name = trc_name
            .or_else(|| {
                wmi.iter()
                    .find(|w| w.port == port && !w.name.starts_with("未命名"))
                    .map(|w| w.name.clone())
            })
            .unwrap_or_else(|| "Power BI Desktop".to_string());
        let pid = wmi
            .iter()
            .find(|w| w.port == port)
            .map(|w| w.pid)
            .unwrap_or(0);
        instances.push(PbiPort { port, name, pid });
    }
    // 若文件系统源为空但 WMI 有结果（罕见），直接用 WMI
    if instances.is_empty() {
        instances = wmi.to_vec();
    }
    instances.sort_by(|a, b| a.name.cmp(&b.name).then(a.port.cmp(&b.port)));
    instances
}

/// 扫描本机 Power BI Desktop 实例端口。
///
/// 名称来源（按可靠性排序）：
/// 1. FlightRecorderCurrent.trc 的 PackagePath —— 报表文件名，纯文件系统、不依赖进程权限；
/// 2. WMI 进程枚举 —— 命令行/窗口标题，仅在 TRC 缺名称时按需执行；
/// 3. 兜底 "Power BI Desktop"。
/// 实例清单（端口）以文件系统 msmdsrv.port.txt 为准，确保降权环境仍能发现。
pub fn scan_ports() -> Vec<PbiPort> {
    let started = std::time::Instant::now();
    let fs_instances = scan_workspace_instances();
    // WMI 是有子进程开销的重活（Get-CimInstance / Get-NetTCPConnection，1~10s）。
    // FS 扫描实测 0~1ms，且已附带报表名，因此只在必要时才付这笔代价。
    let wmi_needed = needs_wmi(&fs_instances);
    let wmi = if wmi_needed {
        scan_via_wmi()
    } else {
        Vec::new()
    };
    let instances = merge_instances(fs_instances, &wmi);
    if !cfg!(test) {
        crate::core::logging::info_with(
            "pbi.scan",
            "扫描完成",
            &[
                ("elapsed_ms", started.elapsed().as_millis().to_string()),
                ("count", instances.len().to_string()),
                ("wmi", wmi_needed.to_string()),
            ],
        );
    }
    instances
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cmdline_report_name() {
        assert_eq!(
            report_name_from_cmdline(r#"PBIDesktop.exe "C:\Reports\销售分析.pbix""#),
            Some("销售分析".into())
        );
        assert_eq!(
            report_name_from_cmdline("PBIDesktop.exe D:\\Models\\x.pbip --foo"),
            Some("x".into())
        );
        assert_eq!(report_name_from_cmdline("PBIDesktop.exe --no-report"), None);
        // 带空格的 UNC 路径：应保留完整报表名，而不是最后一段。
        assert_eq!(
            report_name_from_cmdline(r#"PBIDesktop.exe "\\srv\share\报表 销售.pbix""#),
            Some("报表 销售".into())
        );
        assert_eq!(
            report_name_from_cmdline(
                r#""D:\soft\PowerBIDesktop\bin\PBIDesktop.exe" "\\172.17.37.10\PowerBI\PowerBI-YDF\YDF违章数据 - 自驾业务.pbix""#
            ),
            Some("YDF违章数据 - 自驾业务".into())
        );
    }

    #[test]
    fn match_instances_keeps_full_report_name() {
        let raw = RawScan {
            processes: vec![
                RawProc { pid: 10596, ppid: 39308, name: "PBIDesktop.exe".into(), cmdline: r#""D:\soft\PowerBIDesktop\bin\PBIDesktop.exe" "\\172.17.37.10\PowerBI\PowerBI-YDF\YDF违章数据 - 自驾业务.pbix""#.into() },
                RawProc { pid: 54252, ppid: 10596, name: "msmdsrv.exe".into(), cmdline: "msmdsrv.exe -c".into() },
            ],
            listens: vec![RawListen { pid: 54252, port: 63448 }],
            titles: [("10596".to_string(), "自驾业务".to_string())].into_iter().collect(),
        };
        let instances = match_instances(&raw);
        assert_eq!(instances.len(), 1);
        assert_eq!(instances[0].name, "YDF违章数据 - 自驾业务");
        assert_eq!(instances[0].port, 63448);
    }

    #[test]
    fn parse_port_file_utf16le_and_ascii() {
        // "62144" UTF-16LE
        let utf16: Vec<u8> = "62144"
            .encode_utf16()
            .flat_map(|u| u.to_le_bytes())
            .collect();
        assert_eq!(parse_port_file(&utf16), Some(62144));
        // ASCII
        assert_eq!(parse_port_file(b"54321"), Some(54321));
        // BOM + 尾随空白
        assert_eq!(parse_port_file("\u{feff}49946\n".as_bytes()), Some(49946));
        // 空 / 非法
        assert_eq!(parse_port_file(b""), None);
        assert_eq!(parse_port_file(b"abc"), None);
    }

    #[test]
    fn parse_report_name_from_trc_utf16le() {
        // 模拟真实 trc：UTF-16LE BOM + PackagePath 标签（含 UNC 路径与中文名）
        let xml = "<?xml version=\"1.0\"?>\n<Trace><ddl700_700:PackagePath>\\\\172.17.37.10\\PowerBI\\PowerBI-YDF\\YDF违章数据 - 自驾业务.pbix</ddl700_700:PackagePath></Trace>";
        let mut bytes: Vec<u8> = vec![0xFF, 0xFE];
        for u in xml.encode_utf16() {
            bytes.extend_from_slice(&u.to_le_bytes());
        }
        assert_eq!(
            parse_report_name_from_trc(&bytes),
            Some("YDF违章数据 - 自驾业务".to_string())
        );
        // 无 BOM 的 UTF-8 也应解析（老版本/其它来源）
        let xml8 = "<ddl700_700:PackagePath>C:\\R\\季度销售.pbit</ddl700_700:PackagePath>";
        assert_eq!(
            parse_report_name_from_trc(xml8.as_bytes()),
            Some("季度销售".to_string())
        );
        // .pbip 与配套引号
        let xml9 = "<ddl700_700:PackagePath>\"D:\\M\\模型 A.pbip\"</ddl700_700:PackagePath>";
        assert_eq!(
            parse_report_name_from_trc(xml9.as_bytes()),
            Some("模型 A".to_string())
        );
        // 多个 PackagePath：必须以最后一个（当前打开报表）为准。
        let xml_multi = r"<Trace><ddl700_700:PackagePath>C:\R\自驾数据.pbix</ddl700_700:PackagePath><ddl700_700:PackagePath>C:\R\YDF违章数据 - 自驾业务.pbix</ddl700_700:PackagePath></Trace>";
        assert_eq!(
            parse_report_name_from_trc(xml_multi.as_bytes()),
            Some("YDF违章数据 - 自驾业务".to_string())
        );
        // 无 PackagePath 标签 → None
        assert_eq!(parse_report_name_from_trc(b"<Trace></Trace>"), None);
        assert_eq!(parse_report_name_from_trc(b""), None);
    }

    #[test]
    fn window_title_cleaning() {
        assert_eq!(
            clean_window_title("季度报表 - Power BI Desktop", false),
            Some("季度报表".into())
        );
        assert_eq!(clean_window_title("Power BI Desktop", false), None);
        assert_eq!(clean_window_title("GDI+ Window", true), None);
        assert_eq!(clean_window_title("随便一个网页", false), None);
    }

    fn scan(js: &str) -> Vec<PbiPort> {
        match_instances(&serde_json::from_str::<RawScan>(js).unwrap())
    }

    #[test]
    fn match_single_instance_by_cmdline() {
        let js = r#"{
          "processes": [
            {"pid":100,"ppid":1,"name":"PBIDesktop.exe","cmdline":"PBIDesktop.exe \"C:\\R\\销售.pbix\""},
            {"pid":200,"ppid":100,"name":"msmdsrv.exe","cmdline":"msmdsrv.exe"}
          ],
          "listens": [{"pid":200,"port":55555},{"pid":200,"port":55555}],
          "titles": {"100":"销售 - Power BI Desktop"}
        }"#;
        let r = scan(js);
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].name, "销售");
        assert_eq!(r[0].port, 55555);
        assert_eq!(r[0].pid, 100);
    }

    #[test]
    fn multi_instance_no_guess_for_orphan() {
        let js = r#"{
          "processes": [
            {"pid":100,"ppid":1,"name":"PBIDesktop.exe","cmdline":"PBIDesktop.exe C:\\A.pbix"},
            {"pid":110,"ppid":1,"name":"PBIDesktop.exe","cmdline":"PBIDesktop.exe C:\\B.pbix"},
            {"pid":200,"ppid":100,"name":"msmdsrv.exe","cmdline":""},
            {"pid":210,"ppid":110,"name":"msmdsrv.exe","cmdline":""}
          ],
          "listens": [{"pid":200,"port":50001},{"pid":210,"port":50002}],
          "titles": {}
        }"#;
        let r = scan(js);
        assert_eq!(r.len(), 2);
        let a = r.iter().find(|x| x.port == 50001).unwrap();
        let b = r.iter().find(|x| x.port == 50002).unwrap();
        assert_eq!(a.name, "A");
        assert_eq!(b.name, "B");
    }

    #[test]
    fn orphan_fallback_unique() {
        let js = r#"{
          "processes": [
            {"pid":100,"ppid":1,"name":"PBIDesktop.exe","cmdline":"PBIDesktop.exe"},
            {"pid":200,"ppid":100,"name":"msmdsrv.exe","cmdline":""}
          ],
          "listens": [{"pid":200,"port":54321}],
          "titles": {"100":"唯一报表 - Power BI Desktop"}
        }"#;
        let r = scan(js);
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].name, "唯一报表");
    }

    #[test]
    fn wmi_is_skipped_when_trc_names_are_complete() {
        // 常见情况：TRC 给出全部报表名 → 不执行 PowerShell/WMI 子进程。
        let fs = vec![
            (51690u16, Some("报表甲".to_string())),
            (52001u16, Some("季度销售".to_string())),
        ];
        assert!(!needs_wmi(&fs));
        let merged = merge_instances(fs, &[]);
        assert_eq!(merged.len(), 2);
        // pid 未采集时为 0，但名称/多实例/排序（按名称，原有行为）都保持。
        // "季"(U+5B63) < "报"(U+62A5)，因此季度销售排在前面。
        assert_eq!(merged[0].name, "季度销售");
        assert_eq!(merged[0].port, 52001);
        assert_eq!(merged[0].pid, 0);
        assert_eq!(merged[1].name, "报表甲");
        assert_eq!(merged[1].port, 51690);
    }

    #[test]
    fn wmi_is_required_when_name_missing_or_fs_empty() {
        assert!(needs_wmi(&[]));
        assert!(needs_wmi(&[(51690, None)]));
        assert!(needs_wmi(&[(51690, Some("A".into())), (52001, None)]));
        // FS 为空时（降权环境）仍以 WMI 结果为准，保证能发现实例。
        let wmi = vec![PbiPort {
            port: 54321,
            name: "来自 WMI".into(),
            pid: 100,
        }];
        let merged = merge_instances(vec![], &wmi);
        assert_eq!(merged, wmi);
    }

    #[test]
    fn wmi_fills_only_missing_names_and_pids() {
        let wmi = vec![
            PbiPort {
                port: 51690,
                name: "窗口标题兜底".into(),
                pid: 100,
            },
            PbiPort {
                port: 52001,
                name: "不该覆盖".into(),
                pid: 110,
            },
        ];
        let merged = merge_instances(vec![(51690, None), (52001, Some("TRC 全名".into()))], &wmi);
        let a = merged.iter().find(|x| x.port == 51690).unwrap();
        let b = merged.iter().find(|x| x.port == 52001).unwrap();
        // TRC 名称优先，WMI 只补缺名称的实例；pid 来自 WMI 匹配。
        assert_eq!(a.name, "窗口标题兜底");
        assert_eq!(a.pid, 100);
        assert_eq!(b.name, "TRC 全名");
        assert_eq!(b.pid, 110);
    }
}
