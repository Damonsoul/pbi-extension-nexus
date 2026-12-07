// ============================================================
// version_meta.rs — 应用版本的唯一来源
// ------------------------------------------------------------
// 版本号只在 Cargo.toml 维护一次，编译期由 CARGO_PKG_VERSION 注入；
// 前端（关于页、状态弹窗、出错时的版本标签）在启动时通过 app_info
// 读取，不再各自写死。发布流程只需改 Cargo.toml / tauri.conf.json
// （CI 已按 tag 自动同步这两处）。
// ============================================================

/// 编译进二进制的版本号，与 Cargo.toml 的 version 保持一致。
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// 前端可直接展示的版本标签，例如 `v2.1.15`。
pub fn label() -> String {
    format!("v{VERSION}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_is_semver_like() {
        // 防止有人把版本写成空串或非 x.y.z 形式，前端按点号拆分展示。
        let parts: Vec<&str> = VERSION.split('.').collect();
        assert!(parts.len() >= 3, "版本号应为 x.y.z：{VERSION}");
        assert!(
            parts
                .iter()
                .all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit())),
            "版本段必须是数字：{VERSION}"
        );
    }

    #[test]
    fn label_has_v_prefix() {
        assert!(label().starts_with('v'));
        assert!(label().contains(VERSION));
    }
}
