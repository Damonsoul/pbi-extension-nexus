//! Power BI 外部工具注册：安装/启动时把 `nexus.pbitool.json` 写入
//! `%CommonProgramFiles(x86)%\Microsoft Shared\Power BI Desktop\External Tools`，
//! 让 Power BI Desktop 的「外部工具」功能区出现 Nexus 入口。
//!
//! 规则（与 bravo/daxstudio 等第三方工具一致）：
//! - 文件名固定 `nexus.pbitool.json`；`name` 用产品名 Nexus。
//! - `path` 指向当前 exe 的绝对路径；升级换目录后重写即可。
//! - `iconData` 内嵌与桌面图标同一张 PNG（icons/128x128.png）的 base64，
//!   保证「外部工具」图标与桌面/开始菜单图标完全一致；无外部文件依赖。
//! - 写入失败不阻塞启动（目录不存在 / 无权限时静默，日志记一条 warn）。

use serde_json::json;
use std::path::PathBuf;

use super::logging;

/// Power BI 外部工具 iconData 使用 `image/png;base64,...`（与 Bravo/Tabular Editor
/// 等工具一致，PBI Desktop 可直接识别，无需 `data:` 前缀）。
fn icon_data_uri() -> String {
    format!(
        "image/png;base64,{}",
        base64::Engine::encode(
            &base64::engine::general_purpose::STANDARD,
            include_bytes!("../../icons/128x128.png")
        )
    )
}

/// 外部工具目录：%CommonProgramFiles(x86)% 优先，其次 %CommonProgramFiles%。
/// 目录不存在时尝试创建（原版 utils.py 语义）。
pub fn external_tools_dir() -> Option<PathBuf> {
    let candidates = [
        std::env::var_os("CommonProgramFiles(x86)"),
        std::env::var_os("CommonProgramFiles"),
    ];
    for base in candidates.into_iter().flatten() {
        let dir = PathBuf::from(base)
            .join("Microsoft Shared")
            .join("Power BI Desktop")
            .join("External Tools");
        if std::fs::create_dir_all(&dir).is_ok() {
            return Some(dir);
        }
        if dir.is_dir() {
            return Some(dir);
        }
    }
    None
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

/// 写入注册文件。`Ok(true)`=新写或更新，`Ok(false)`=内容一致无需写。
pub fn register() -> Result<bool, String> {
    let dir =
        external_tools_dir().ok_or_else(|| "Power BI External Tools 目录不可用".to_string())?;
    let path = dir.join("nexus.pbitool.json");
    let content =
        serde_json::to_string_pretty(&pbitool_json(&exe_path())).map_err(|e| e.to_string())?;
    if std::fs::read_to_string(&path)
        .map(|old| old == content)
        .unwrap_or(false)
    {
        return Ok(false);
    }
    std::fs::write(&path, content).map_err(|e| format!("写入 {} 失败: {e}", path.display()))?;
    Ok(true)
}

/// 卸载/清理：删除本应用的注册文件；文件不存在视为已清理。
pub fn unregister() -> Result<bool, String> {
    let dir =
        external_tools_dir().ok_or_else(|| "Power BI External Tools 目录不可用".to_string())?;
    let path = dir.join("nexus.pbitool.json");
    match std::fs::remove_file(&path) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(format!("删除 {} 失败: {e}", path.display())),
    }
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
        // 必须与桌面图标 icons/128x128.png 完全一致（同一文件、同一 base64）。
        let raw = base64::Engine::decode(
            &base64::engine::general_purpose::STANDARD,
            &icon["image/png;base64,".len()..],
        )
        .unwrap();
        assert_eq!(raw, include_bytes!("../../icons/128x128.png"));
        assert_eq!(raw[..4], [0x89, b'P', b'N', b'G']);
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
