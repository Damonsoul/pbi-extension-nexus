//! Power BI 外部工具注册：安装/启动时把 `nexus.pbitool.json` 写入
//! Power BI Desktop 读取的 External Tools 目录，让「外部工具」功能区出现 Nexus 入口。
//!
//! 规则（与 bravo/daxstudio 等第三方工具一致）：
//! - 文件名固定 `nexus.pbitool.json`；`name` 用产品名 Nexus。
//! - `path` 指向当前 exe 的绝对路径；升级换目录后重写即可。
//! - `iconData` 使用**透明背景**的桌面图标 `icons/128x128.png`，使浅色和
//!   深色 Power BI 功能区都能自然显示，不会出现突兀的白色方块；尺寸严格 128x128。
//! - 同时写入所有存在的候选目录（Microsoft Store 版 / 传统安装包 / 32 位），
//!   任一目录写入成功即视为成功；失败不阻塞启动。

use serde_json::json;
use std::path::PathBuf;

use super::logging;

/// 外链图标严格 128x128 PNG，透明背景，适配 Power BI 浅色/深色功能区。
fn icon_data_uri() -> String {
    format!(
        "image/png;base64,{}",
        base64::Engine::encode(
            &base64::engine::general_purpose::STANDARD,
            include_bytes!("../../icons/128x128.png")
        )
    )
}

/// 所有可能的 External Tools 目录。返回**已存在或可创建**的全部目录：
/// - %CommonProgramFiles(x86)% / %CommonProgramFiles%（传统安装包）
/// - %LOCALAPPDATA%\Microsoft\Power BI Desktop Store App\External Tools（Store 版）
/// - %USERPROFILE%\Microsoft\Power BI Desktop Store App\External Tools
pub fn external_tools_dirs() -> Vec<PathBuf> {
    let mut bases: Vec<PathBuf> = Vec::new();
    for key in ["CommonProgramFiles(x86)", "CommonProgramFiles"] {
        if let Some(v) = std::env::var_os(key) {
            bases.push(
                PathBuf::from(v)
                    .join("Microsoft Shared")
                    .join("Power BI Desktop")
                    .join("External Tools"),
            );
        }
    }
    if let Some(local) = dirs::data_local_dir() {
        bases.push(
            local
                .join("Microsoft")
                .join("Power BI Desktop Store App")
                .join("External Tools"),
        );
    }
    if let Some(home) = dirs::home_dir() {
        bases.push(
            home.join("Microsoft")
                .join("Power BI Desktop Store App")
                .join("External Tools"),
        );
        bases.push(
            home.join("Documents")
                .join("Power BI Desktop")
                .join("External Tools"),
        );
    }
    let mut out = Vec::new();
    for dir in bases {
        if dir.is_dir() || std::fs::create_dir_all(&dir).is_ok() {
            if !out.contains(&dir) {
                out.push(dir);
            }
        }
    }
    out
}

/// 兼容旧调用：返回第一个可用目录。
pub fn external_tools_dir() -> Option<PathBuf> {
    external_tools_dirs().into_iter().next()
}

/// 当前 exe 的绝对路径；注册文件里的 `path` 字段。
fn exe_path() -> String {
    std::env::current_exe()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default()
}

/// 生成 pbitool 注册 JSON。
pub fn pbitool_json(exe: &str) -> serde_json::Value {
    json!({
        "version": "1.0",
        "name": "Nexus",
        "description": "DAX and Power BI model workbench",
        "path": exe,
        "arguments": "",
        "iconData": icon_data_uri(),
    })
}

/// 写入注册文件。`Ok(true)`=至少一处有效（新写或已一致），`Ok(false)`=全部一致无需写。
/// 只要任一目录有效即视为成功；需要管理员权限的目录写失败不阻塞，记入日志。
pub fn register() -> Result<bool, String> {
    let dirs = external_tools_dirs();
    if dirs.is_empty() {
        return Err("未找到 Power BI External Tools 目录".to_string());
    }
    let content =
        serde_json::to_string_pretty(&pbitool_json(&exe_path())).map_err(|e| e.to_string())?;
    let mut any_ok = false;
    let mut failures: Vec<String> = Vec::new();
    for dir in dirs {
        let path = dir.join("nexus.pbitool.json");
        // 内容一致：该目录已有效注册，视为成功（不需要写）。
        if std::fs::read_to_string(&path)
            .map(|old| old == content)
            .unwrap_or(false)
        {
            any_ok = true;
            continue;
        }
        match std::fs::write(&path, &content) {
            Ok(()) => any_ok = true,
            Err(e) => failures.push(format!("写入 {} 失败: {e}", path.display())),
        }
    }
    if any_ok {
        // 部分目录需管理员权限写失败属正常（Store App 目录通常已生效），仅记日志。
        if !failures.is_empty() {
            logging::warn("pbitool", "部分目录注册未完成（需管理员权限）");
            for f in &failures {
                logging::info("pbitool", f);
            }
        }
        Ok(true)
    } else if let Some(e) = failures.first() {
        Err(format!("全部目录注册失败: {}", failures.join("; ")))
    } else {
        Ok(false)
    }
}

/// 卸载/清理：删除本应用的注册文件；文件不存在视为已清理。
pub fn unregister() -> Result<bool, String> {
    let mut removed = false;
    for dir in external_tools_dirs() {
        match std::fs::remove_file(dir.join("nexus.pbitool.json")) {
            Ok(_) => removed = true,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("删除失败: {e}")),
        }
    }
    Ok(removed)
}

/// 启动时静默注册：失败只记日志，不影响应用。
pub fn register_on_startup() {
    match register() {
        Ok(true) => logging::info_with("pbitool", "已更新 Power BI 外部工具注册", &[]),
        Ok(false) => {}
        Err(e) => logging::error_with("pbitool", "注册 Power BI 外部工具失败", &[("err", e)]),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pbitool_json_has_required_fields() {
        let v = pbitool_json(r"C:\Apps\Nexus\nexus-rust.exe");
        assert_eq!(v["version"], "1.0");
        assert_eq!(v["name"], "Nexus");
        assert_eq!(v["path"], r"C:\Apps\Nexus\nexus-rust.exe");
        let icon = v["iconData"].as_str().unwrap();
        assert!(icon.starts_with("image/png;base64,"));
        let raw = base64::Engine::decode(
            &base64::engine::general_purpose::STANDARD,
            &icon["image/png;base64,".len()..],
        )
        .unwrap();
        assert_eq!(raw, include_bytes!("../../icons/128x128.png"));
        assert_eq!(raw[..4], [0x89, b'P', b'N', b'G']);
        // IHDR color type 6 = RGBA（透明通道）；toolbar.png 为无 alpha 的 RGB 白底。
        assert_eq!(raw[25], 6);
        // 严格 128x128：PBI 对尺寸异常的 PNG 会静默不显示。
        assert_eq!(&raw[16..24], &[0, 0, 0, 128, 0, 0, 0, 128]);
    }

    #[test]
    fn pbitool_json_is_serializable_and_stable() {
        let a = pbitool_json(r"C:\a.exe");
        let b = pbitool_json(r"C:\a.exe");
        assert_eq!(
            serde_json::to_string(&a).unwrap(),
            serde_json::to_string(&b).unwrap()
        );
        assert!(serde_json::to_string(&a)
            .unwrap()
            .contains("\"arguments\":\"\""));
    }
}
