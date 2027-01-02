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
    var _installing = false;
    var _launching = false;
    // 已下载并通过校验的安装包（路径 + 对应版本）。只有用户在重启确认框里
    // 明确点「立即重启并安装」后才会启动它；点「稍后」时保留，不退出。
    var _readyInstallerPath = "";
    var _readyInstallerVersion = "";
    // 版本号的唯一来源是后端 app_info（Cargo.toml 编译期注入）。页面里
    // 任何展示版本号的位置都读这里，不要写死数字。
    var _appVersion = "";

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
    /** 把后端注入的版本号写进所有占位位置（关于页、状态弹窗）。 */
    function applyVersion(version, label) {
        _appVersion = String(version || "");
        if (!_appVersion) return;
        var text = label || ("v" + _appVersion);
        var node = document.querySelector("[data-app-version]");
        if (node) node.textContent = text;
        // 关于页「Updates」行在未检查前也显示当前版本，避免空白。
        var status = el("nexus-update-status");
        var vNode = el("nexus-update-version");
        if (status && vNode && !vNode.textContent && !_latest) {
            vNode.textContent = " " + text;
        }
    }
    async function loadVersion() {
        var a = api();
        if (!a || !a.app_info) return;
        try {
            var r = await a.app_info();
            if (r) applyVersion(r.version, r.version_label);
        } catch (_) { /* 版本显示失败不影响其他功能 */ }
    }
    window.nexusAppVersion = function () { return _appVersion; };

    /** 进度条：stage = resolving / downloading / verifying / installing / restarting */
    function updateProgress(stage, downloaded, total) {
        var box = el("nexus-update-progress");
        if (!box) return;
        box.classList.remove("d-none");
        var bar = el("nexus-update-progress-bar");
        var pctNode = el("nexus-update-progress-pct");
        var labelNode = el("nexus-update-progress-label");
        var detailNode = el("nexus-update-progress-detail");

        var percent = 0;
        var label = "Preparing download...";
        if (stage === "downloading") {
            label = "Downloading update...";
            percent = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0;
        } else if (stage === "verifying") {
            label = "Verifying installer...";
            percent = 100;
        } else if (stage === "ready") {
            label = "Ready to install";
            percent = 100;
        } else if (stage === "installing") {
            label = "Launching installer...";
            percent = 100;
        } else if (stage === "restarting") {
            label = "Restarting Nexus...";
            percent = 100;
        }
        if (labelNode) {
            // 固定英文源文案，交给 nexus-i18n.js 换语言。
            labelNode.setAttribute("data-i18n", label);
            labelNode.textContent = t(label);
        }
        if (bar) {
            bar.style.width = percent + "%";
            bar.setAttribute("aria-valuenow", String(percent));
            // 校验/安装阶段不再显示「滚动」动画，避免看起来仍在下载。
            if (stage === "verifying" || stage === "ready" || stage === "installing" || stage === "restarting") {
                bar.classList.remove("progress-bar-animated", "progress-bar-striped");
            }
        }
        if (pctNode) pctNode.textContent = percent > 0 ? percent + "%" : "";
        if (detailNode) {
            detailNode.textContent = (stage === "downloading" && total > 0)
                ? formatBytes(downloaded) + " / " + formatBytes(total)
                : "";
        }
    }
    function formatBytes(n) {
        var v = Number(n) || 0;
        if (v >= 1024 * 1024) return (v / (1024 * 1024)).toFixed(1) + " MB";
        if (v >= 1024) return Math.round(v / 1024) + " KB";
        return v + " B";
    }
    function resetProgress() {
        var box = el("nexus-update-progress");
        if (box) box.classList.add("d-none");
        var bar = el("nexus-update-progress-bar");
        if (bar) {
            bar.style.width = "0%";
            bar.classList.add("progress-bar-striped", "progress-bar-animated");
        }
        var pct = el("nexus-update-progress-pct");
        if (pct) pct.textContent = "";
        var detail = el("nexus-update-progress-detail");
        if (detail) detail.textContent = "";
        hideManualDownload();
    }
    /** 由发布信息拼出安装包直链；拿不到 tag 地址时退回发布页。 */
    function manualDownloadUrl(info) {
        if (!info) return "";
        var releaseUrl = String(info.release_url || "").trim();
        var asset = String(info.asset_name || "").trim();
        var marker = "/releases/tag/";
        var idx = releaseUrl.indexOf(marker);
        if (idx >= 0 && asset) {
            return releaseUrl.slice(0, idx) + "/releases/download/"
                + releaseUrl.slice(idx + marker.length) + "/" + encodeURIComponent(asset);
        }
        return releaseUrl;
    }
    /** 下载/校验失败时在更新弹窗里给出可点击的手动下载链接。 */
    function showManualDownload(message) {
        var box = el("nexus-update-modal-manual");
        var link = el("nexus-update-modal-manual-link");
        var url = manualDownloadUrl(_latest);
        if (!url && message) {
            // 后端错误文案里带有直链（如发布信息缺失时），从中提取兜底。
            var m = String(message).match(/https:\/\/github\.com\/[^\s"'<>]+/);
            if (m) url = m[0];
        }
        if (box) box.classList.remove("d-none");
        if (link) {
            if (url) {
                link.textContent = url;
                link.setAttribute("href", url);
            } else {
                link.textContent = "";
                link.setAttribute("href", "#");
            }
        }
    }
    function hideManualDownload() {
        var box = el("nexus-update-modal-manual");
        if (box) box.classList.add("d-none");
    }
    /**
     * 应用内重启确认框（Bootstrap modal）。安装包此时只下载并校验完毕，
     * 安装器尚未启动：用户点「立即重启并安装」才调用 updater_launch_installer，
     * 点「稍后」则留在应用里，已下载的安装包保留。
     */
    function showRestartModal() {
        var node = el("nexusUpdateRestartModal");
        if (!node) return;
        if (window.bootstrap && window.bootstrap.Modal && typeof window.bootstrap.Modal.getOrCreateInstance === "function") {
            window.bootstrap.Modal.getOrCreateInstance(node).show();
        } else {
            node.classList.remove("d-none");
            node.style.display = "block";
        }
    }
    function hideRestartModal() {
        var node = el("nexusUpdateRestartModal");
        if (!node) return;
        if (window.bootstrap && window.bootstrap.Modal && typeof window.bootstrap.Modal.getOrCreateInstance === "function") {
            window.bootstrap.Modal.getOrCreateInstance(node).hide();
        } else {
            node.style.display = "none";
        }
    }
    async function exitForUpdate() {
        var a = api();
        try {
            if (a && a.app_exit) await a.app_exit();
        } catch (_) { /* 后端退出失败时保持窗口，用户可手动关闭 */ }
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
    /** 归一化版本号：去掉 v 前缀，用于更新内容小标题。 */
    function normalizeVersion(v) {
        return String(v === null || v === undefined ? "" : v).trim().replace(/^v/i, "");
    }
    function notesSectionHtml(version, notes) {
        var ver = normalizeVersion(version);
        return '<div class="nexus-update-notes-version mb-3">'
            + (ver ? '<div class="fw-semibold mb-1">v' + escapeHtml(ver) + "</div>" : "")
            + '<div class="nexus-update-notes-body">' + renderNotes(notes) + "</div>"
            + "</div>";
    }
    /**
     * 渲染「当前版本 → 最新版本」之间各版本的更新内容（后端按版本从新到旧给出
     * release_notes_list）。列表缺失时退回单版本 release_notes；都为空时
     * 显示「更新内容暂不可用」并给出打开发布页的链接。
     */
    function renderReleaseNotes(info) {
        if (!info) return "";
        var list = Array.isArray(info.release_notes_list) ? info.release_notes_list : [];
        var html = [];
        list.forEach(function (item) {
            var notes = String((item && item.notes) || "").trim();
            if (!notes) return;
            html.push(notesSectionHtml(item && (item.version || item.name), notes));
        });
        if (!html.length) {
            var single = String(info.release_notes || "").trim();
            if (single) html.push(notesSectionHtml(info.latest_version, single));
        }
        if (html.length) return html.join("");
        var out = '<div class="text-muted">' + escapeHtml(t("Release notes are unavailable right now.")) + "</div>";
        var url = String(info.release_url || "").trim();
        if (url) {
            out += '<div class="mt-1"><a href="' + escapeHtml(url) + '" target="_blank" rel="noopener">'
                + escapeHtml(t("Open the release page")) + "</a></div>";
        }
        return out;
    }
    function showModal() {
        var node = el("nexusUpdateModal");
        if (!node) return;
        hideManualDownload();
        var notesNode = el("nexus-update-modal-notes");
        if (notesNode && _latest) {
            notesNode.innerHTML = renderReleaseNotes(_latest);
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
        // 版本变了（或已无可用更新）就丢弃之前缓存的安装包，避免装错版本。
        if (_readyInstallerPath
            && (!available || (_readyInstallerVersion && String(r.latest_version || "") !== _readyInstallerVersion))) {
            _readyInstallerPath = "";
            _readyInstallerVersion = "";
        }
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
        if (_installing) return;
        if (_readyInstallerPath) {
            // 已经下载并通过校验：不再重新下载，直接重新弹出重启确认框。
            hideModal();
            showRestartModal();
            return;
        }
        _installing = true;
        var target = _latest && _latest.asset_name;
        showInstall(false);
        setStatus("Downloading update...");
        resetProgress();
        updateProgress("resolving", 0, 0);
        // 下载期间保持弹窗打开，把进度直接画在弹窗里；不再关闭弹窗让用户看不到反馈。
        var confirmBtn = el("nexus-update-modal-confirm");
        var cancelBtn = el("nexus-update-modal-cancel");
        if (confirmBtn) confirmBtn.disabled = true;
        if (cancelBtn) cancelBtn.disabled = true;
        try {
            var r = await a.updater_install(target || undefined);
            if (!r || r.success === false) {
                var failMsg = (r && (r.msg || r.error)) || "Unknown error";
                setStatus("Update failed", failMsg);
                showInstall(true);
                showManualDownload(failMsg);
                if (typeof window.nexusAlert === "function") {
                    window.nexusAlert(failMsg, t("Check for updates"));
                }
                return;
            }
            // 后端此时只完成下载/校验/缓存，安装器尚未启动；等用户明确确认。
            var readyPath = String((r && r.path) || "").trim();
            if (!readyPath) {
                var noPathMsg = "Update failed: installer path is missing";
                setStatus("Update failed", noPathMsg);
                showInstall(true);
                if (typeof window.nexusAlert === "function") {
                    window.nexusAlert(noPathMsg, t("Update failed"));
                }
                return;
            }
            _readyInstallerPath = readyPath;
            _readyInstallerVersion = String((r && r.version) || (_latest && _latest.latest_version) || "");
            setStatus("Update ready to install");
            updateProgress("ready", 0, 0);
            hideModal();
            showRestartModal();
        } catch (e) {
            var errMsg = String((e && e.message) || e);
            setStatus("Update failed", errMsg);
            showInstall(true);
            showManualDownload(errMsg);
            if (typeof window.nexusAlert === "function") {
                window.nexusAlert(errMsg, t("Check for updates"));
            }
        } finally {
            _installing = false;
            if (confirmBtn) confirmBtn.disabled = false;
            if (cancelBtn) cancelBtn.disabled = false;
        }
    };

    /** 重启确认框「稍后」：不退出、不启动安装器，保留已下载的安装包。 */
    window.nexusUpdateRestartLater = function () {
        hideRestartModal();
        if (_readyInstallerPath) {
            setStatus("Update ready to install");
            showInstall(true);
        }
    };

    /** 重启确认框「立即重启并安装」：用户明确同意后才启动安装器并退出。 */
    window.nexusConfirmRestartInstall = async function () {
        var a = api();
        if (!a || !a.updater_launch_installer) {
            setStatus("Updates are unavailable in this environment");
            return;
        }
        if (_launching) return;
        var path = _readyInstallerPath;
        if (!path) {
            hideRestartModal();
            return;
        }
        _launching = true;
        var confirmBtn = el("nexus-update-restart-confirm");
        var laterBtn = el("nexus-update-restart-later");
        if (confirmBtn) confirmBtn.disabled = true;
        if (laterBtn) laterBtn.disabled = true;
        try {
            var r = await a.updater_launch_installer(path);
            if (!r || r.success === false) {
                var failMsg = (r && (r.msg || r.error)) || "Unknown error";
                setStatus("Update failed", failMsg);
                showInstall(true);
                if (typeof window.nexusAlert === "function") {
                    window.nexusAlert(failMsg, t("Update failed"));
                }
                return;
            }
            setStatus("Installer launched");
            updateProgress("restarting", 0, 0);
            hideRestartModal();
            await exitForUpdate();
        } catch (e) {
            var errMsg = String((e && e.message) || e);
            setStatus("Update failed", errMsg);
            showInstall(true);
            if (typeof window.nexusAlert === "function") {
                window.nexusAlert(errMsg, t("Update failed"));
            }
        } finally {
            _launching = false;
            if (confirmBtn) confirmBtn.disabled = false;
            if (laterBtn) laterBtn.disabled = false;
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

    /** 监听后端流式下载的进度事件 updater:progress。 */
    function listenProgress() {
        var ev = (window.__TAURI__ && window.__TAURI__.event) || null;
        if (!ev || typeof ev.listen !== "function") return;
        ev.listen("updater:progress", function (e) {
            var p = (e && e.payload) || {};
            updateProgress(String(p.stage || ""), Number(p.downloaded) || 0, Number(p.total) || 0);
        });
    }
    // 测试钩子：jsdom 环境没有 Tauri event API，测试通过它直接驱动进度条 UI。
    window.nexusUpdateProgressTestHook = function (payload) {
        updateProgress(String((payload && payload.stage) || ""), Number(payload && payload.downloaded) || 0, Number(payload && payload.total) || 0);
    };

    function start() {
        loadVersion();
        listenProgress();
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
