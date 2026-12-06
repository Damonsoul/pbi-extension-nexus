// ============================================================
// updater.js — 应用内自更新（检查 GitHub Release / 下载 / 安装）
// ------------------------------------------------------------
// 所有 GitHub 仓库地址由后端 config/updater 配置提供，前端不写死仓库名。
// · 手动：右上角按钮 / 关于页「Check for updates」都走 nexusCheckUpdate()。
// · 自动：设置开启 auto_check_update 后，启动时静默检查一次；发现新版本
//   右上角按钮亮橙色圆点，不弹窗打扰。
// · 状态文本用英文源文案，交给 nexus-i18n.js 统一翻译（与全站一致）。
// ============================================================
(function () {
    "use strict";

    var _latest = null;
    var _checking = false;

    function api() {
        return (window.appBridge && window.appBridge.api) || null;
    }
    function el(id) { return document.getElementById(id); }
    function t(text) {
        return (window.nexusT && window.nexusT(text)) || text;
    }
    function setStatus(key, append) {
        var node = el("nexus-update-status");
        if (!node) return;
        // 固定英文源文本到 data-i18n；后续切换语言时 nexus-i18n.js 会
        // 从该属性重新翻译，不会把已翻译的中文再当源文本。
        node.setAttribute("data-i18n", key);
        node.textContent = t(key);
        // 版本号放在独立兄弟节点，语言切换时 i18n 只改 status 节点，不影响它。
        var vNode = el("nexus-update-version");
        if (vNode) vNode.textContent = append ? " " + append : "";
    }
    function showInstall(show) {
        var btn = el("nexus-update-install");
        if (btn) btn.classList.toggle("d-none", !show);
    }
    function escapeHtml(value) {
        return String(value === null || value === undefined ? "" : value)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }
    /**
     * 对 marked 输出的 HTML 做最小化净化：GitHub Release body 是用户可控内容，
     * 直接 innerHTML 有 XSS 风险。去除脚本、事件属性、危险 URL。
     */
    function sanitizeHtml(html) {
        var tmp = document.createElement("div");
        tmp.innerHTML = html;
        // 移除危险标签及其内容
        var dangerTags = tmp.querySelectorAll("script, style, iframe, object, embed, link, meta, base");
        dangerTags.forEach(function (node) { node.remove(); });
        // 移除所有 on* 事件属性与 javascript: 协议
        var all = tmp.querySelectorAll("*");
        all.forEach(function (node) {
            var attrs = Array.prototype.slice.call(node.attributes || []);
            attrs.forEach(function (attr) {
                var name = attr.name.toLowerCase();
                if (name.indexOf("on") === 0) { node.removeAttribute(attr.name); return; }
                if (name === "href" || name === "src" || name === "xlink:href") {
                    var val = (attr.value || "").trim().toLowerCase();
                    if (val.indexOf("javascript:") === 0) { node.removeAttribute(attr.name); return; }
                    // 仅 src 拦截 data:（防止内联脚本）；href 的 data: 链接常见且无害。
                    if (name === "src" && val.indexOf("data:") === 0) { node.removeAttribute(attr.name); }
                }
            });
        });
        return tmp.innerHTML;
    }
    /** 用 Markdown 渲染更新说明，无 marked 或净化失败时降级为纯文本。 */
    function renderNotes(notes) {
        var fallback = notes || t("No release notes were provided.");
        if (typeof window.marked !== "undefined" && typeof window.marked.parse === "function") {
            try {
                return sanitizeHtml(window.marked.parse(fallback));
            } catch (_) {
                return escapeHtml(fallback);
            }
        }
        return escapeHtml(fallback);
    }
    function showModal() {
        var node = el("nexusUpdateModal");
        if (!node) return;
        var notesNode = el("nexus-update-modal-notes");
        if (notesNode && _latest) {
            var notes = String(_latest.release_notes || "").trim();
            notesNode.innerHTML = renderNotes(notes);
        }
        var summary = el("nexus-update-modal-summary");
        if (summary && _latest) {
            var title = String(_latest.release_name || "").trim();
            var html = "";
            if (title) html += '<div class="fw-semibold mb-2">' + escapeHtml(title) + "</div>";
            html += '<div class="small">' + t("Current version") + ": " + escapeHtml(_latest.current_version || "") + "<br>";
            html += t("Latest version") + ": " + escapeHtml(_latest.latest_version || "") + "</div>";
            summary.innerHTML = html;
        }
        var link = el("nexus-update-modal-link");
        if (link && _latest && _latest.release_url) {
            link.innerHTML = '<a href="' + escapeHtml(_latest.release_url) + '" target="_blank" rel="noopener">' + escapeHtml(t("View full release notes")) + "</a>";
        }
        if (window.bootstrap && window.bootstrap.Modal && typeof window.bootstrap.Modal.getOrCreateInstance === "function") {
            window.bootstrap.Modal.getOrCreateInstance(node).show();
        } else {
            node.classList.remove("d-none");
            node.style.display = "block";
        }
    }
    function hideModal() {
        var node = el("nexusUpdateModal");
        if (!node) return;
        if (window.bootstrap && window.bootstrap.Modal && typeof window.bootstrap.Modal.getOrCreateInstance === "function") {
            window.bootstrap.Modal.getOrCreateInstance(node).hide();
        } else {
            node.style.display = "none";
        }
    }
    function updaterFailureMessage(r) {
        var raw = String((r && (r.msg || r.message || r.error)) || "").trim();
        var lower = raw.toLowerCase();
        if (!raw || lower === "unknown error") return t("Update check failed. Please try again later.");
        if (lower.includes("rate limit") || lower.includes("403")) {
            return t("GitHub rate limit reached. Please try again later.");
        }
        if (lower.includes("dns") || lower.includes("timed out") || lower.includes("timeout")
            || lower.includes("connect") || lower.includes("network") || lower.includes("failed to connect")) {
            return t("Could not reach GitHub. Check your network or proxy settings.");
        }
        if (lower.includes("github api") || lower.includes("status")) {
            return t("GitHub rejected the update request. Please try again later.");
        }
        return raw;
    }

    function showLatestPrompt(r) {
        var version = r && r.current_version ? r.current_version : "";
        nexusCenterToast(t("You are up to date") + (version ? " — " + version : ""));
    }
    /** 居中浮动提示：检查中 / 已是最新，几秒后自动消失。 */
    function nexusCenterToast(message) {
        if (!document || !document.body) return;
        var node = el("nexus-center-toast");
        if (!node) {
            node = document.createElement("div");
            node.id = "nexus-center-toast";
            node.className = "nexus-center-toast";
            document.body.appendChild(node);
        }
        node.textContent = message;
        node.classList.add("show");
        clearTimeout(window._nexusCenterToastTimer);
        window._nexusCenterToastTimer = setTimeout(function () { node.classList.remove("show"); }, 2600);
    }
    function markAvailable(available) {
        var btn = el("tb-update");
        var dot = el("tb-update-dot");
        if (btn) btn.classList.toggle("has-update", !!available);
        if (dot) dot.classList.toggle("d-none", !available);
        if (btn) {
            var label = available ? "Update available — check for updates" : "Check for updates";
            // title/aria-label 由 nexus-i18n.js 的 observer 统一缓存原文并翻译。
            btn.title = label;
            btn.setAttribute("aria-label", label);
        }
    }

    function renderResult(r) {
        _latest = r;
        var available = !!(r && r.update_available);
        markAvailable(available);
        if (available) {
            setStatus("Update available", r.latest_version || "");
            showInstall(true);
        } else {
            setStatus("Up to date", r && r.current_version ? r.current_version : "");
            showInstall(false);
        }
        return available;
    }

    window.nexusCheckUpdate = async function (manual) {
        if (_checking) return;
        var a = api();
        if (!a || !a.updater_check) { setStatus("Updates are unavailable in this environment"); return; }
        _checking = true;
        setStatus("Checking for updates...");
        nexusCenterToast(t("Checking for updates..."));
        try {
            var r = await a.updater_check();
            if (!r || r.success === false) {
                var reason = updaterFailureMessage(r);
                setStatus("Update check failed", reason);
                if (manual && typeof window.nexusAlert === "function") {
                    window.nexusAlert(reason, t("Check for updates"));
                }
                showInstall(false);
                return;
            }
            renderResult(r);
            if (!manual) return;
            if (r.update_available) showModal();
            else showLatestPrompt(r);
        } catch (e) {
            setStatus("Update check failed", updaterFailureMessage({ msg: String((e && e.message) || e) }));
            showInstall(false);
        } finally {
            _checking = false;
        }
    };

    window.nexusInstallUpdate = async function () {
        var a = api();
        if (!a || !a.updater_install) { setStatus("Updates are unavailable in this environment"); return; }
        var target = _latest && _latest.asset_name;
        showInstall(false);
        setStatus("Downloading update...");
        hideModal();
        try {
            var r = await a.updater_install(target || undefined);
            if (!r || r.success === false) {
                setStatus("Update failed", (r && (r.msg || r.error)) || "Unknown error");
                showInstall(true);
                return;
            }
            setStatus("Installer launched");
        } catch (e) {
            setStatus("Update failed", String((e && e.message) || e));
            showInstall(true);
        }
    };

    // 启动自动检查：只读 config 中的 auto_check_update，失败时保持静默。
    async function autoCheckOnStartup() {
        var a = api();
        if (!a || !a.get_config || !a.updater_check) return;
        try {
            var cfg = await a.get_config();
            var values = (cfg && cfg.values) || cfg || {};
            if (values.auto_check_update !== true) return;
            var r = await a.updater_check();
            if (r && r.success !== false && r.update_available) {
                _latest = r;
                markAvailable(true);
            }
        } catch (_) {
            // 自动检查是尽力而为：离线/接口不可用时不影响启动。
        }
    }

    // 设置页开关：保存 auto_check_update 配置。
    window.nexusSaveAutoCheckUpdate = async function (checkbox) {
        var a = api();
        if (!a || !a.save_config) return;
        var msg = el("auto-check-update-msg");
        var enabled = !!(checkbox && checkbox.checked);
        var r = await a.save_config("auto_check_update", enabled);
        if (msg) {
            msg.textContent = t(r && r.success !== false ? "Saved" : "Save failed");
            setTimeout(function () { msg.textContent = ""; }, 2500);
        }
    };

    async function initAutoCheckSwitch() {
        var a = api();
        var cb = el("cfg-auto-check-update");
        if (!a || !a.get_config || !cb) return;
        try {
            var cfg = await a.get_config();
            var values = (cfg && cfg.values) || cfg || {};
            cb.checked = values.auto_check_update === true;
        } catch (_) { /* 静默保留默认关闭 */ }
    }

    function showStarReminder() {
        var node = el("nexusStarModal");
        if (!node || !window.bootstrap || !window.bootstrap.Modal) return;
        window.bootstrap.Modal.getOrCreateInstance(node).show();
    }
    window.nexusOpenStar = function () {
        var url = "https://github.com/Damonsoul/pbi-extension-nexus";
        if (typeof openExternal === "function") openExternal(url);
        else if (window.appBridge && window.appBridge.api) window.appBridge.api.open_external_url(url);
    };
    async function maybeStarReminder() {
        var a = api();
        if (!a || !a.get_config || !a.save_config) return;
        try {
            var cfg = await a.get_config();
            var values = (cfg && cfg.values) || cfg || {};
            var now = Date.now();
            var first = Number(values.first_run_at || 0);
            if (!first) { await a.save_config("first_run_at", now); return; }
            if (values.star_reminder_shown === true) return;
            if (now - first < 7 * 24 * 60 * 60 * 1000) return;
            await a.save_config("star_reminder_shown", true);
            showStarReminder();
        } catch (_) { /* 静默：不打扰用户 */ }
    }

    function start() {
        initAutoCheckSwitch();
        autoCheckOnStartup();
        maybeStarReminder();
    }
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", start);
    } else {
        start();
    }
})();
