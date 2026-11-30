//! 路径解析：与原 Python 版保持一致的磁盘位置。
//! - 缓存/配置目录：%APPDATA%\Nexus
//! - 资源目录：优先「exe 同级 assets」，开发期回退到工程内 assets

use std::path::PathBuf;

/// %APPDATA%\Nexus；非 Windows 回退到 ~/.config/Nexus
pub fn cache_dir() -> PathBuf {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return PathBuf::from(appdata).join("Nexus");
    }
    #[cfg(not(windows))]
    {
        if let Some(home) = std::env::var_os("HOME") {
            return PathBuf::from(home).join(".config").join("Nexus");
        }
    }
    PathBuf::from("Nexus")
}

pub fn config_file() -> PathBuf {
    cache_dir().join("config.json")
}

pub fn conversations_dir() -> PathBuf {
    cache_dir().join("conversations")
}

/// 资源查找顺序：exe 相邻 assets → CARGO_MANIFEST_DIR/assets → 当前目录 assets
pub fn assets_dir() -> PathBuf {
    if let Ok(mut exe) = std::env::current_exe() {
        exe.pop();
        let candidate = exe.join("assets");
        if candidate.is_dir() {
            return candidate;
        }
    }
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("assets");
    if manifest.is_dir() {
        return manifest;
    }
    PathBuf::from("assets")
}

pub fn ensure_cache_dir() -> std::io::Result<()> {
    std::fs::create_dir_all(cache_dir())
}
