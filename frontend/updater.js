// ============================================================
// updater.js — 应用内自更新（检查 GitHub Release / 下载 / 安装）
// ------------------------------------------------------------
// 所有 GitHub 仓库地址由后端 config/updater 配置提供，前端不写死仓库名。
// 点击「检查更新」→ updater_check；有版本时显示「下载并安装」；
// 点击安装 → updater_install（后端下载、校验、交给系统安装器）。
// ============================================================
(function () {
    "use strict";

    var _latest = null;
    function api() {
        return (window.appBridge && window.appBridge.api) || null;
    }
    function status(text) {
        var el = document.getElementById("nexus-update-status");
        if (el) el.textContent = text;
    }
    function showInstall(show) {
        var btn = document.getElementById("nexus-update-install");
        if (btn) btn.classList.toggle("d-none", !show);
    }
    window.nexusCheckUpdate = async function () {
        var a = api();
        if (!a || !a.updater_check) { status("当前环境不支持应用内更新"); return; }
        status("正在检查更新...");
        try {
            var r = await a.updater_check();
            if (!r || r.success === false) {
                status((r && (r.msg || r.error)) || "检查失败，请稍后重试");
                showInstall(false);
                return;
            }
            _latest = r;
            if (r.update_available) {
                status("发现新版本 " + (r.latest_version || ""));
                showInstall(true);
            } else {
                status("已是最新版本" + (r.current_version ? " " + r.current_version : ""));
                showInstall(false);
            }
        } catch (e) {
            status("检查失败：" + String((e && e.message) || e));
            showInstall(false);
        }
    };
    window.nexusInstallUpdate = async function () {
        var a = api();
        if (!a || !a.updater_install) { status("当前环境不支持应用内更新"); return; }
        var target = _latest && _latest.asset_name;
        showInstall(false);
        status("正在下载更新，请稍候...");
        try {
            var r = await a.updater_install(target || undefined);
            if (!r || r.success === false) {
                status("更新失败：" + ((r && (r.msg || r.error)) || "未知错误"));
                showInstall(true);
                return;
            }
            status("更新包已就绪，正在启动安装程序...");
        } catch (e) {
            status("更新失败：" + String((e && e.message) || e));
            showInstall(true);
        }
    };
})();
