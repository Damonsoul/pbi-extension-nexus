// ============================================================
// titlebar.js — 自绘标题栏行为 + 语言切换 + 主题图标同步
// ------------------------------------------------------------
// 窗口控制走 Tauri window API（decorations=false）；
// 中英切换把 document.documentElement.lang 与全局字典交给
// nexus-i18n.js（若加载）；主题按钮与侧栏 nav-theme 状态互同步。
// ============================================================
(function () {
    "use strict";

    function tw(cmd, args) {
        const inv = (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke) || null;
        if (!inv) return Promise.resolve();
        // Tauri v2 window plugin：plugin:window|<cmd>，target 用当前窗口 label。
        return inv(cmd, args || {}).catch(function () {});
    }

    window.nexusWinMin = function () { tw("plugin:window|minimize", {}); };
    window.nexusWinMax = function () { tw("plugin:window|toggle_maximize", {}); };
    window.nexusWinClose = function () { tw("plugin:window|close", {}); };

    // ---------- 主题图标与侧栏状态同步 ----------
    function applyThemeIcon(mode) {
        var icon = document.getElementById("tb-theme-icon");
        var label = document.getElementById("theme-mode-label");
        var nav = document.getElementById("nav-theme");
        if (icon) {
            icon.className = mode === "dark" ? "bi bi-moon-stars"
                : mode === "light" ? "bi bi-sun"
                : "bi bi-circle-half";
        }
        if (nav) nav.setAttribute("data-theme-mode", mode);
        if (label) {
            label.textContent = mode === "dark" ? "夜间" : mode === "light" ? "白天" : "自动";
        }
        var maxIcon = document.getElementById("tb-max-icon");
        if (maxIcon) {
            maxIcon.className = "bi " + (window.__nexusIsMaximized ? "bi-window-stack" : "bi-square");
        }
    }
    // 监听 data-theme-mode 变化（cycleThemeMode 在 theme.js 更新该属性）
    var _obs = new MutationObserver(function () {
        var mode = document.documentElement.getAttribute("data-theme-mode") || "auto";
        var dark = document.documentElement.getAttribute("data-bs-theme") === "dark";
        applyThemeIcon(dark ? "dark" : mode === "auto" ? "auto" : mode);
    });
    document.addEventListener("DOMContentLoaded", function () {
        _obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme-mode", "data-bs-theme"] });
        applyThemeIcon(document.documentElement.getAttribute("data-theme-mode") || "auto");
    });

    // ---------- 中英文切换 ----------
    var LANG_KEY = "nexus_ui_lang";
    window.nexusToggleLang = function () {
        var cur = localStorage.getItem(LANG_KEY) || "zh";
        var next = cur === "zh" ? "en" : "zh";
        localStorage.setItem(LANG_KEY, next);
        if (window.nexusApplyLang) window.nexusApplyLang(next);
    };
    document.addEventListener("DOMContentLoaded", function () {
        var saved = localStorage.getItem(LANG_KEY) || "zh";
        if (window.nexusApplyLang) window.nexusApplyLang(saved);
    });
})();
