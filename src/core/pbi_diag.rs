//! Power BI 连接失败的环境诊断。
//!
//! 本地 PBI Desktop 的 msmdsrv 走 MSOLAP 专有协议，会对**进程完整性级别**做检查：
//! 从低完整性（Low IL）父进程启动的 PowerShell/ADOMD 即便 TCP 建连成功，也会在
//! 协议握手阶段被服务端直接断开（表现为 `The connection either timed out or was lost.`
//! 或 `SocketException 10054`）。
//!
//! 典型触发场景：exe 被放在被沙箱/安全软件标记为 Low IL 的目录树里运行。
//! 本模块负责把这类环境因素探测出来，写进日志并生成用户能照做的修复建议。

use serde_json::{json, Value};

/// 进程完整性级别（Windows Mandatory Integrity Level）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IntegrityLevel {
    Unknown,
    Low,
    Medium,
    High,
    System,
}

impl IntegrityLevel {
    pub fn as_str(&self) -> &'static str {
        match self {
            IntegrityLevel::Unknown => "未知",
            IntegrityLevel::Low => "低 (Low)",
            IntegrityLevel::Medium => "中 (Medium)",
            IntegrityLevel::High => "高 (High)",
            IntegrityLevel::System => "系统 (System)",
        }
    }

    pub fn is_low(&self) -> bool {
        matches!(self, IntegrityLevel::Low)
    }
}

/// 解析 `whoami /groups` 输出中的强制标签行，例如：
/// `Mandatory Label\Low Mandatory Level  Label  S-1-16-4096`
pub fn parse_integrity_from_whoami(text: &str) -> IntegrityLevel {
    for line in text.lines() {
        if !line.contains("Mandatory Label") && !line.contains("强制标签") {
            continue;
        }
        let lower = line.to_ascii_lowercase();
        if lower.contains("s-1-16-4096") || lower.contains("low") {
            return IntegrityLevel::Low;
        }
        if lower.contains("s-1-16-16384") || lower.contains("system") {
            return IntegrityLevel::System;
        }
        if lower.contains("s-1-16-12288") || lower.contains("high") {
            return IntegrityLevel::High;
        }
        if lower.contains("s-1-16-8192") || lower.contains("medium") {
            return IntegrityLevel::Medium;
        }
    }
    IntegrityLevel::Unknown
}

/// 解析 `icacls` 输出中的 Mandatory Label 行，判断**文件**被标记的完整性级别。
pub fn parse_integrity_from_icacls(text: &str) -> IntegrityLevel {
    // icacls 输出形如：`Mandatory Label\Low Mandatory Level:(I)(OI)(CI)(NW)`
    // 或分行的 `Mandatory Label\Low Mandatory Level` + `(I)(OI)(CI)(NW)`
    let joined = text.replace(['\r', '\n'], " ");
    let lower = joined.to_ascii_lowercase();
    if let Some(pos) = lower.find("mandatory label") {
        let window: String = lower[pos..].chars().take(120).collect();
        if window.contains("\\low") || window.contains("low mandatory") {
            return IntegrityLevel::Low;
        }
        if window.contains("\\high") || window.contains("high mandatory") {
            return IntegrityLevel::High;
        }
        if window.contains("\\system") || window.contains("system mandatory") {
            return IntegrityLevel::System;
        }
        if window.contains("\\medium") || window.contains("medium mandatory") {
            return IntegrityLevel::Medium;
        }
    }
    IntegrityLevel::Unknown
}

/// 构造一个绝不弹窗的控制台子进程命令。
/// GUI 进程里 spawn whoami/icacls/脚本引擎时，若不带 CREATE_NO_WINDOW 会闪黑窗。
pub fn quiet_command(program: &str) -> std::process::Command {
    let mut cmd = std::process::Command::new(program);
    cmd.stdin(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// 从 `whoami /groups` 的输出里挑出当前进程的完整性级别（同步、阻塞，调用方应放在
/// spawn_blocking 或直接在小体量命令里使用）。
pub fn current_integrity() -> IntegrityLevel {
    let out = quiet_command("whoami")
        .args(["/groups", "/fo", "csv", "/nh"])
        .output();
    match out {
        Ok(o) => {
            let text = crate::core::wintext::decode(&o.stdout);
            let level = parse_integrity_from_whoami(&text);
            if level == IntegrityLevel::Unknown {
                // 回退：非 CSV 形式再试一次
                if let Ok(o2) = quiet_command("whoami").arg("/groups").output() {
                    return parse_integrity_from_whoami(&crate::core::wintext::decode(&o2.stdout));
                }
            }
            level
        }
        Err(_) => IntegrityLevel::Unknown,
    }
}

/// 检查 exe 所在目录是否被打了 Low 完整性标签（沙箱/受限环境的典型特征）。
pub fn exe_dir_integrity() -> (String, IntegrityLevel) {
    let exe = std::env::current_exe().unwrap_or_default();
    let dir = exe.parent().map(|p| p.to_path_buf()).unwrap_or_default();
    let text = quiet_command("icacls")
        .arg(&dir)
        .output()
        .ok()
        .map(|o| crate::core::wintext::decode(&o.stdout))
        .unwrap_or_default();
    (
        dir.to_string_lossy().to_string(),
        parse_integrity_from_icacls(&text),
    )
}

/// 一次完整的环境快照，用于日志与错误弹窗。
///
/// 进程内只探测一次并缓存：完整性级别在一次运行中不会变，
/// 而每次探测要 spawn 2~3 个子进程（whoami/icacls）。连接反复失败时若每次重探，
/// 既慢又会让用户看到控制台窗口闪烁。
pub fn environment_snapshot() -> Value {
    static CACHE: std::sync::Mutex<Option<Value>> = std::sync::Mutex::new(None);
    let mut guard = match CACHE.lock() {
        Ok(g) => g,
        Err(poisoned) => poisoned.into_inner(),
    };
    if let Some(v) = guard.as_ref() {
        return v.clone();
    }
    let v = environment_snapshot_uncached();
    *guard = Some(v.clone());
    v
}

fn environment_snapshot_uncached() -> Value {
    let (exe_dir, dir_level) = exe_dir_integrity();
    let proc_level = current_integrity();
    let exe = std::env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    json!({
        "exe": exe,
        "exe_dir": exe_dir,
        "process_integrity": proc_level.as_str(),
        "exe_dir_integrity": dir_level.as_str(),
        // 只有这两个都为低才足以解释「TCP 通但握手被拒」
        "low_integrity_suspected": proc_level.is_low() || dir_level.is_low(),
        "user": std::env::var("USERNAME").unwrap_or_default(),
        "session": std::env::var("SESSIONNAME").unwrap_or_default(),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
    })
}

/// 根据错误文本 + 环境快照生成可操作的建议列表（每条一句话，前端逐条渲染）。
pub fn suggestions(error: &str, env: &Value) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let e = error.to_ascii_lowercase();
    let low = env
        .get("low_integrity_suspected")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    if low {
        out.push(
            "检测到程序运行在低完整性（Low IL）目录中：Power BI 的本地引擎会拒绝低完整性进程的连接。\
             请把 Nexus 安装/复制到普通目录（如 C:\\Program Files (x86)\\Nexus 或 D:\\Nexus）后重新运行。"
                .to_string(),
        );
    }
    if e.contains("timed out or was lost") || e.contains("10054") {
        // 这是最典型的「运行时不对」症状：.NET Framework 4.x 的客户端握手会被
        // Power BI 的 MSOLAP 引擎拒绝，而 Python 版跑在 .NET 8 上所以能连。
        out.push(
            "连接在握手阶段被 Power BI 引擎断开。最常见原因是 .NET 运行时版本：\
             Power BI 的 MSOLAP 会拒绝 .NET Framework 4.x 客户端，需要 .NET 8（PowerShell 7 / pwsh）。\
             请安装 PowerShell 7 后重试（本程序已优先使用 pwsh，装好即生效）。"
                .to_string(),
        );
        out.push(
            "若已安装 PowerShell 7 仍失败，再排查：Power BI Desktop 刚启动尚未就绪、\
             该实例是 thin report（未加载模型）、或端口被其他实例占用。"
                .to_string(),
        );
    }
    if e.contains("无法加载") && e.contains("adomdclient") {
        out.push(
            "找不到 ADOMD.NET 组件。请把 Microsoft.AnalysisServices.AdomdClient.dll 与 \
             Microsoft.AnalysisServices.Core.dll 放到程序目录（或 lib 子目录），\
             也可用环境变量 NEXUS_ADOMD_LIB 指定所在目录。"
                .to_string(),
        );
    }
    if e.contains("catalog") || e.contains("未发现任何数据库") {
        out.push(
            "MSOLAP 已连通但没有读到数据库名：请确认所选端口对应的是一个已打开的 .pbix 报表（有模型），\
             而不是空的 Power BI 实例，然后点刷新端口重试。"
                .to_string(),
        );
    }
    if e.contains("powershell") || e.contains("未安装") {
        out.push(
            "未能启动 PowerShell。请确认系统自带 Windows PowerShell 5.1 可用（开始菜单搜索 PowerShell 能打开即可）。"
                .to_string(),
        );
    }
    if out.is_empty() {
        out.push(
            "请点「打开日志」查看完整调用链；也可把这段报错整段复制发给支持人员。".to_string(),
        );
    }
    out
}

/// 构造失败详情对象：错误原文 + 环境 + 建议 + 日志路径，供前端弹窗直接渲染。
pub fn build_failure(error: &str, port: u16) -> Value {
    let env = environment_snapshot();
    let items = suggestions(error, &env);
    json!({
        "success": false,
        "port": port,
        "error": error,
        "environment": env,
        "suggestions": items,
        "log_file": crate::core::logging::log_file_for(
            &chrono::Local::now().format("%Y-%m-%d").to_string()
        ).to_string_lossy().to_string(),
        "log_dir": crate::core::logging::logs_dir().to_string_lossy().to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whoami_csv_low_is_detected() {
        let text = "\"Mandatory Label\\Low Mandatory Level\",\"S-1-16-4096\",\"Label\",\"Mandatory\",\"WinLabel\\Mandatory Label\\Low Mandatory Level\"\n";
        assert_eq!(parse_integrity_from_whoami(text), IntegrityLevel::Low);
    }

    #[test]
    fn whoami_csv_medium_and_high_detected() {
        let medium = "\"Mandatory Label\\Medium Mandatory Level\",\"S-1-16-8192\",\"Label\"";
        assert_eq!(parse_integrity_from_whoami(medium), IntegrityLevel::Medium);
        let high = "\"Mandatory Label\\High Mandatory Level\",\"S-1-16-12288\",\"Label\"";
        assert_eq!(parse_integrity_from_whoami(high), IntegrityLevel::High);
        assert_eq!(
            parse_integrity_from_whoami("nothing here"),
            IntegrityLevel::Unknown
        );
    }

    #[test]
    fn icacls_low_label_detected() {
        let text = "D:\\proj\\nexus.exe NT AUTHORITY\\SYSTEM:(I)(F)\n\nMandatory Label\\Low Mandatory Level:(I)(NW)\n";
        assert_eq!(parse_integrity_from_icacls(text), IntegrityLevel::Low);
        let medium = "Mandatory Label\\Medium Mandatory Level:(NW)";
        assert_eq!(parse_integrity_from_icacls(medium), IntegrityLevel::Medium);
        assert_eq!(
            parse_integrity_from_icacls("no label"),
            IntegrityLevel::Unknown
        );
    }

    #[test]
    fn suggestions_lead_with_integrity_when_low() {
        let env = json!({"low_integrity_suspected": true});
        let items = suggestions("The connection either timed out or was lost.", &env);
        assert!(items[0].contains("低完整性"));
        assert!(items.iter().any(|s| s.contains("握手")));
    }

    /// 握手失败时必须提示 .NET 运行时版本——这是 Python 能连、Rust 连不上的真因：
    /// 旧版走 powershell 5.1（.NET Framework 4.x），新版优先 pwsh（.NET 8）。
    #[test]
    fn suggestions_mention_dotnet_runtime_for_handshake_failure() {
        let env = json!({"low_integrity_suspected": false});
        let items = suggestions("The connection either timed out or was lost.", &env);
        let joined = items.join("\n");
        assert!(
            joined.contains(".NET"),
            "应提到 .NET 运行时，实际: {joined}"
        );
        assert!(
            joined.contains("PowerShell 7") || joined.contains("pwsh"),
            "应提示安装 PowerShell 7"
        );
        // 不该只剩「打开日志」这种泛泛建议
        assert!(items.len() >= 2, "握手失败应给出多条可操作建议");
    }

    /// 10054（连接被重置）也走同一条运行时提示分支。
    #[test]
    fn suggestions_handle_socket_reset() {
        let env = json!({"low_integrity_suspected": false});
        let items = suggestions("SocketException: 10054 远程主机强迫关闭了现有的连接", &env);
        assert!(items.join("\n").contains(".NET"));
    }

    #[test]
    fn suggestions_cover_missing_adomd_and_catalog() {
        let env = json!({"low_integrity_suspected": false});
        let items = suggestions("无法加载 Microsoft.AnalysisServices.AdomdClient.dll", &env);
        assert!(items.iter().any(|s| s.contains("NEXUS_ADOMD_LIB")));
        let items = suggestions("已连通 MSOLAP，但未发现任何数据库", &env);
        assert!(items.iter().any(|s| s.contains("数据库名")));
        let items = suggestions("something odd", &env);
        assert!(items.iter().any(|s| s.contains("打开日志")));
    }

    #[test]
    fn failure_object_shape_is_stable() {
        let v = build_failure("boom", 62144);
        assert_eq!(v["success"], false);
        assert_eq!(v["port"], 62144);
        assert_eq!(v["error"], "boom");
        assert!(v["environment"]["process_integrity"].is_string());
        assert!(v["suggestions"]
            .as_array()
            .map(|a| !a.is_empty())
            .unwrap_or(false));
        assert!(v["log_file"]
            .as_str()
            .map(|s| s.contains("nexus-"))
            .unwrap_or(false));
    }
}
