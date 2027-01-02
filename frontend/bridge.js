// ============================================================
// bridge.js — appBridge.api 兼容层（Nexus Rust 迁移专用）
// ============================================================
// 目标：Python 原版 GUI（Bootstrap 5.3 布局 + 17 个 JS）**零改动**运行在
// Tauri 2 (Rust) 后端上。本文件把 `appBridge.api.<method>(...)` 的 95 个
// 调用逐一映射到 Rust `#[tauri::command]`；后端无对应命令时，在本文件内
// 用已有命令组合出与 Python 版相同的返回形状。
//
// 事件推送：Python 版用 evaluate_js 主动推流；Tauri 用 app.emit。
// 见文件末尾的「Tauri 事件 → 前端回调」桥。
//
// 规则：
//  1. 返回形状必须与 api.py 一致（success/msg/data/... 字段名逐一对照）。
//  2. 桥内不做业务改造；形状差异在本文件收敛，绝不污染原版 JS。
//  3. 所有 invoke 错误转成 Python 风格的 {success:false,msg} 或 rethrow
//     （与 api.py「异常→返回 dict」的语义一致）。
// ============================================================

(function () {
    "use strict";

    // ------------------------------------------------------------
    // 0. invoke 基座
    // ------------------------------------------------------------
    const IN = () => (window.__TAURI_INTERNALS__ || {});

    /** Tauri invoke。Rust 命令 Result::Err 会被 Tauri 抛成异常。 */
    async function ti(cmd, args) {
        const internals = IN();
        if (!internals || !internals.invoke) {
            throw new Error("Tauri backend not ready (__TAURI_INTERNALS__.invoke missing)");
        }
        // Tauri v2 默认把 Rust 的 snake_case 参数暴露为 JS 端 camelCase（conv_id
        // → convId）。Python 版前端 JS 按下划线风格组织参数，这里统一在桥上做
        // 一次顶层键名转换；只转顶层键，不深入 values/fields 等嵌套对象内容。
        const converted = {};
        for (const [k, v] of Object.entries(args || {})) {
            converted[k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase())] = v;
        }
        try {
            return await internals.invoke(cmd, converted);
        } catch (e) {
            // Rust 命令错误统一在此按错误码本地化（英文界面输出英文，中文界面剥掉标记）。
            const loc = (text) => {
                try {
                    if (typeof window.nexusLocalizeError === "function") return window.nexusLocalizeError(text);
                } catch (_) {}
                return text;
            };
            if (typeof e === "string") throw loc(e);
            if (e && typeof e === "object" && typeof e.message === "string") {
                try { e.message = loc(e.message); } catch (_) {}
            }
            throw e;
        }
    }

    /** 把任意异常折叠成 Python 风格 dict（api.py 的 try/except 语义）。 */
    function asFail(e, fallbackMsg) {
        let msg = "";
        if (e && typeof e === "string") msg = e;
        else if (e && e.message) msg = e.message;
        else if (e) { try { msg = JSON.stringify(e); } catch (_) { msg = String(e); } }
        if (!msg) msg = fallbackMsg || "Unknown error";
        try {
            if (typeof window.nexusLocalizeError === "function") msg = window.nexusLocalizeError(msg);
        } catch (_) {}
        return { success: false, msg };
    }

    /** 包一层：Rust Err → {success:false,msg}（不抛出，与 api.py 一致）。 */
    function soft(fn, fallbackMsg) {
        return async (...a) => {
            try { return await fn(...a); }
            catch (e) { return asFail(e, fallbackMsg); }
        };
    }

    // ------------------------------------------------------------
    // 0.1 原生确认框
    // ------------------------------------------------------------
    // 关键修复：tauri-plugin-dialog 的 init-iife 会把 window.confirm 重写为
    // async 函数（返回 Promise）。旧代码 `if (!confirm(...)) return` 对 Promise
    // 取反恒为 false —— 守卫永远放行，点「取消」照样执行删除/清空。
    // 两步处理：
    //   1) 用隐藏 iframe 取回 WebView2 原生同步 confirm，恢复到 window 上
    //      （本文件先于插件 init-iife 暴露全局，但脚本执行顺序在 DOM ready 前，
    //       插件注入的 init-iife 由 Tauri 在页面脚本之前运行，故此处重写即生效）。
    //   2) 提供异步 nexusConfirm（Tauri 原生模态、按钮文本本地化），破坏性
    //      操作逐步迁移过去。
    (function restoreNativeConfirm() {
        try {
            if (window !== window.top) return; // iframe 内未被重写
            if (typeof window.confirm !== "function") return;
            const iframe = document.createElement("iframe");
            iframe.style.display = "none";
            document.documentElement.appendChild(iframe);
            const nativeConfirm = iframe.contentWindow.confirm;
            iframe.remove();
            if (typeof nativeConfirm === "function") {
                window.confirm = function (message) { return nativeConfirm.call(window, message); };
            }
        } catch (e) {
            // 极端环境：忽略，nexusConfirm 仍可用
        }
    })();

    async function nexusConfirmDialog(message, title) {
        const tauri = window.__TAURI__;
        if (tauri && tauri.dialog && typeof tauri.dialog.confirm === "function") {
            try {
                return await tauri.dialog.confirm(message || "", {
                    title: title || "Confirm",
                    kind: "warning",
                });
            } catch (e) {
                // 插件调用失败时回退原生，不吞错误答 true
            }
        }
        return window.confirm(message || "");
    }
    window.nexusConfirm = nexusConfirmDialog;

    // ------------------------------------------------------------
    // 0.2 可复制的消息弹窗
    // ------------------------------------------------------------
    // WebView2 的原生 alert 是一张图片式系统对话框，报错文字无法选中复制。
    // 全局替换成应用内弹窗：正文放在 readonly textarea 里，可直接框选，也提供
    // 一键复制按钮；复制失败时保留全选状态，用户仍可 Ctrl+C。
    function copyableAlert(message, title) {
        let text = message === null || message === undefined ? "" : String(message);
        try {
            if (typeof window.nexusLocalizeError === "function") text = window.nexusLocalizeError(text);
        } catch (_) {}
        if (typeof document === "undefined" || !document.createElement || !document.body) {
            if (typeof window.__nexusNativeAlert === "function") window.__nexusNativeAlert(message);
            return;
        }
        // 文案跟随界面语言：bridge 先于 nexus-i18n 加载，取译时动态查 nexusT。
        const tr = (key) => {
            try {
                if (typeof window.nexusT === "function") return window.nexusT(key) || key;
            } catch (_) {}
            return key;
        };
        let host = document.getElementById("nexus-copyable-alert");
        if (!host) {
            host = document.createElement("div");
            host.id = "nexus-copyable-alert";
            // 全部使用 Bootstrap CSS 变量：随 data-bs-theme 自动适配明/暗主题。
            host.style.cssText = "position:fixed;inset:0;z-index:30000;background:rgba(0,0,0,.45);display:none;align-items:center;justify-content:center;padding:24px;font-family:var(--bs-body-font-family,'Microsoft YaHei',sans-serif);";
            const box = document.createElement("div");
            box.style.cssText = "background:var(--bs-body-bg,#fff);color:var(--bs-body-color,#212529);border:1px solid var(--bs-border-color,#dee2e6);border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.35);width:min(680px,100%);max-height:82vh;display:flex;flex-direction:column;overflow:hidden;";
            const head = document.createElement("div");
            head.style.cssText = "padding:14px 18px;border-bottom:1px solid var(--bs-border-color,#dee2e6);font-weight:600;font-size:16px;display:flex;align-items:center;gap:8px;background:var(--bs-secondary-bg,transparent);color:var(--bs-body-color,#212529);";
            head.textContent = "Nexus";
            const body = document.createElement("div");
            body.style.cssText = "padding:16px 18px;overflow:auto;";
            const ta = document.createElement("textarea");
            ta.id = "nexus-copyable-alert-text";
            ta.readOnly = true;
            ta.spellcheck = false;
            ta.style.cssText = "width:100%;min-height:180px;resize:vertical;box-sizing:border-box;padding:10px;border:1px solid var(--bs-border-color,#ced4da);border-radius:6px;background:var(--bs-tertiary-bg,#fff);color:var(--bs-body-color,#212529);font:13px/1.5 Consolas,'Microsoft YaHei',monospace;white-space:pre-wrap;";
            const status = document.createElement("div");
            status.id = "nexus-copyable-alert-status";
            status.style.cssText = "min-height:18px;margin-top:8px;color:var(--bs-secondary-color,#6c757d);font-size:12px;";
            body.appendChild(ta);
            body.appendChild(status);
            const foot = document.createElement("div");
            foot.style.cssText = "padding:12px 18px;border-top:1px solid var(--bs-border-color,#dee2e6);display:flex;justify-content:flex-end;gap:8px;background:var(--bs-secondary-bg,transparent);";
            const close = document.createElement("button");
            close.type = "button";
            close.id = "nexus-copyable-alert-close";
            close.textContent = tr("Close");
            close.style.cssText = "padding:6px 18px;border:1px solid var(--bs-border-color,#ced4da);border-radius:5px;background:var(--bs-body-bg,#fff);color:var(--bs-body-color,#212529);cursor:pointer;";
            const copy = document.createElement("button");
            copy.type = "button";
            copy.id = "nexus-copyable-alert-copy";
            copy.textContent = tr("Copy content");
            copy.style.cssText = "padding:6px 18px;border:1px solid var(--bs-primary,#0d6efd);border-radius:5px;background:var(--bs-primary,#0d6efd);color:#fff;cursor:pointer;";
            foot.appendChild(close);
            foot.appendChild(copy);
            box.appendChild(head);
            box.appendChild(body);
            box.appendChild(foot);
            host.appendChild(box);
            document.body.appendChild(host);

            const hide = () => { host.style.display = "none"; };
            const selectAll = () => { try { ta.focus(); ta.select(); ta.setSelectionRange(0, ta.value.length); } catch (_) {} };
            close.addEventListener("click", hide);
            host.addEventListener("mousedown", (ev) => { if (ev.target === host) hide(); });
            document.addEventListener("keydown", (ev) => {
                if (ev.key === "Escape" && host.style.display === "flex") hide();
            });
            copy.addEventListener("click", async () => {
                const value = ta.value;
                let ok = false;
                try {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        await navigator.clipboard.writeText(value);
                        ok = true;
                    }
                } catch (_) {}
                if (!ok) {
                    try {
                        selectAll();
                        ok = !!document.execCommand && document.execCommand("copy");
                    } catch (_) {}
                }
                if (!ok) {
                    try {
                        const r = await ti("util_copy_text", { text: value });
                        ok = !!(r && r.success);
                    } catch (_) {}
                }
                status.textContent = ok
                    ? tr("Copied to clipboard.")
                    : tr("Could not copy automatically. The text is selected — press Ctrl+C.");
                if (!ok) selectAll();
            });
            host.__hide = hide;
            host.__selectAll = selectAll;
            host.__retranslate = () => {
                const c = document.getElementById("nexus-copyable-alert-close");
                const p = document.getElementById("nexus-copyable-alert-copy");
                if (c) c.textContent = tr("Close");
                if (p) p.textContent = tr("Copy content");
            };
        }
        const head = host.firstChild && host.firstChild.firstChild;
        if (head && title) head.textContent = String(title);
        const ta = document.getElementById("nexus-copyable-alert-text");
        const status = document.getElementById("nexus-copyable-alert-status");
        ta.value = text;
        if (status) status.textContent = "";
        if (typeof host.__retranslate === "function") host.__retranslate();
        host.style.display = "flex";
        try { host.__selectAll(); } catch (_) {}
    }
    window.nexusAlert = copyableAlert;
    if (typeof window.alert === "function") window.__nexusNativeAlert = window.alert;
    window.alert = copyableAlert;

    // ------------------------------------------------------------
    // 0.3 连接失败诊断弹窗
    // ------------------------------------------------------------
    // xmla_connect 失败时后端返回结构化 JSON（error/environment/suggestions/log_file）。
    // copyableAlert 只能显示一段纯文本；这里把四段诊断信息渲染成可复制的弹窗：
    // 错误原文、解决建议、运行环境、最近日志，以及复制全部 / 打开日志 / 导出诊断。
    function connectErrorDialog(detail, opts) {
        const options = opts || {};
        let obj = detail;
        if (typeof obj === "string") {
            try { obj = JSON.parse(obj); } catch (_) { obj = { error: detail }; }
        }
        if (!obj || typeof obj !== "object") {
            obj = { error: detail === undefined || detail === null ? "" : String(detail) };
        }
        const errorText = String(obj.error || obj.msg || "").trim();
        const suggestions = Array.isArray(obj.suggestions)
            ? obj.suggestions.filter(Boolean).map(String)
            : [];
        const env = obj.environment && typeof obj.environment === "object" ? obj.environment : null;
        const logFile = obj.log_file ? String(obj.log_file) : "";
        const port = obj.port !== undefined && obj.port !== null ? obj.port : options.port;
        const title = String(options.title || "Connect failed");
        const tr = (key, fallback) => {
            try {
                if (typeof window.nexusT === "function") return window.nexusT(key) || fallback || key;
            } catch (_) {}
            return fallback || key;
        };
        if (typeof document === "undefined" || !document.createElement || !document.body) {
            copyableAlert(errorText || title, title);
            return null;
        }
        const envRows = [];
        if (env) {
            const seen = new Set();
            const add = (k, v) => { seen.add(k); envRows.push([String(k), String(v)]); };
            if (Array.isArray(env)) {
                env.forEach((e) => {
                    if (e && typeof e === "object") {
                        const k = e.key || e.name || "";
                        const v = e.value !== undefined ? e.value : (e.val !== undefined ? e.val : "");
                        if (k) add(k, v);
                    }
                });
            } else {
                ["exe", "exe_dir", "process_integrity", "exe_dir_integrity",
                 "low_integrity_suspected", "user", "session", "os", "arch"].forEach((k) => {
                    if (Object.prototype.hasOwnProperty.call(env, k)) add(k, env[k]);
                });
                Object.keys(env).forEach((k) => { if (!seen.has(k)) add(k, env[k]); });
            }
        }
        const buildReport = (logText) => {
            const lines = [];
            lines.push("===== Nexus " + tr("Connection diagnostics") + " =====");
            lines.push(tr("Time") + ": " + new Date().toLocaleString());
            if (port !== undefined && port !== null && port !== "") lines.push(tr("Port") + ": " + port);
            lines.push("");
            lines.push("[" + tr("Error") + "]");
            lines.push(errorText || "(empty)");
            if (suggestions.length) {
                lines.push("");
                lines.push("[" + tr("Suggestions") + "]");
                suggestions.forEach((s, i) => lines.push("  " + (i + 1) + ". " + s));
            }
            if (envRows.length) {
                lines.push("");
                lines.push("[" + tr("Environment") + "]");
                envRows.forEach(([k, v]) => lines.push("  " + k + ": " + v));
            }
            if (logFile) {
                lines.push("");
                lines.push(tr("Log file") + ": " + logFile);
            }
            const tail = String(logText || "").trim();
            if (tail) {
                lines.push("");
                lines.push("[" + tr("Recent log") + "]");
                lines.push(tail);
            }
            lines.push("===== " + tr("End of report") + " =====");
            return lines.join("\n");
        };
        const mkBtn = (id, text, primary) => {
            const b = document.createElement("button");
            b.type = "button";
            b.id = id;
            b.textContent = text;
            b.style.cssText = primary
                ? "padding:6px 14px;border:1px solid var(--bs-primary,#0d6efd);border-radius:5px;background:var(--bs-primary,#0d6efd);color:#fff;cursor:pointer;font-size:13px;"
                : "padding:6px 14px;border:1px solid var(--bs-border-color,#ced4da);border-radius:5px;background:var(--bs-body-bg,#fff);color:var(--bs-body-color,#212529);cursor:pointer;font-size:13px;";
            return b;
        };
        const mkSection = (labelId, label) => {
            const wrap = document.createElement("div");
            const lab = document.createElement("div");
            lab.id = labelId;
            lab.style.cssText = "font-size:12px;font-weight:600;color:var(--bs-secondary-color,#6c757d);margin-bottom:4px;";
            lab.textContent = label;
            wrap.appendChild(lab);
            return wrap;
        };
        const preStyle = "margin:0;padding:10px;border:1px solid var(--bs-border-color,#ced4da);border-radius:6px;background:var(--bs-tertiary-bg,#fff);color:var(--bs-body-color,#212529);font:13px/1.5 Consolas,'Microsoft YaHei',monospace;white-space:pre-wrap;word-break:break-word;max-height:180px;overflow:auto;";
        let host = document.getElementById("nexus-connect-error");
        if (!host) {
            host = document.createElement("div");
            host.id = "nexus-connect-error";
            host.style.cssText = "position:fixed;inset:0;z-index:31000;background:rgba(0,0,0,.45);display:none;align-items:center;justify-content:center;padding:24px;font-family:var(--bs-body-font-family,'Microsoft YaHei',sans-serif);";
            const box = document.createElement("div");
            box.setAttribute("role", "dialog");
            box.setAttribute("aria-modal", "true");
            box.style.cssText = "background:var(--bs-body-bg,#fff);color:var(--bs-body-color,#212529);border:1px solid var(--bs-border-color,#dee2e6);border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.35);width:min(760px,100%);max-height:86vh;display:flex;flex-direction:column;overflow:hidden;";
            const head = document.createElement("div");
            head.id = "nexus-connect-error-title";
            head.style.cssText = "padding:14px 18px;border-bottom:1px solid var(--bs-border-color,#dee2e6);font-weight:600;font-size:16px;display:flex;align-items:center;gap:8px;background:var(--bs-secondary-bg,transparent);color:var(--bs-body-color,#212529);";
            const body = document.createElement("div");
            body.style.cssText = "padding:16px 18px;overflow:auto;display:flex;flex-direction:column;gap:12px;";

            const errSec = mkSection("nexus-connect-error-errorlabel", tr("Error"));
            const errPre = document.createElement("pre");
            errPre.id = "nexus-connect-error-text";
            errPre.style.cssText = preStyle + "color:var(--bs-danger,#dc3545);";
            errSec.appendChild(errPre);

            const sugSec = mkSection("nexus-connect-error-suglabel", tr("Suggestions"));
            const sugList = document.createElement("ol");
            sugList.id = "nexus-connect-error-suggestions";
            sugList.style.cssText = "margin:0;padding-left:20px;font-size:13px;line-height:1.6;";
            sugSec.appendChild(sugList);

            const envSec = mkSection("nexus-connect-error-envlabel", tr("Environment"));
            const envTable = document.createElement("table");
            envTable.id = "nexus-connect-error-envtable";
            envTable.style.cssText = "border-collapse:collapse;width:100%;font-size:12px;";
            envSec.appendChild(envTable);

            const logSec = mkSection("nexus-connect-error-loglabel", tr("Recent log"));
            const logWrap = document.createElement("details");
            logWrap.id = "nexus-connect-error-logwrap";
            const logSummary = document.createElement("summary");
            logSummary.id = "nexus-connect-error-logsummary";
            logSummary.style.cssText = "cursor:pointer;font-size:12px;color:var(--bs-secondary-color,#6c757d);";
            logSummary.textContent = tr("Show log");
            const logPre = document.createElement("pre");
            logPre.id = "nexus-connect-error-log";
            logPre.style.cssText = preStyle;
            logWrap.appendChild(logSummary);
            logWrap.appendChild(logPre);
            logSec.appendChild(logWrap);

            body.appendChild(errSec);
            body.appendChild(sugSec);
            body.appendChild(envSec);
            body.appendChild(logSec);

            const foot = document.createElement("div");
            foot.style.cssText = "padding:12px 18px;border-top:1px solid var(--bs-border-color,#dee2e6);display:flex;justify-content:flex-end;align-items:center;gap:8px;background:var(--bs-secondary-bg,transparent);flex-wrap:wrap;";
            const hint = document.createElement("span");
            hint.id = "nexus-connect-error-hint";
            hint.style.cssText = "margin-right:auto;font-size:12px;color:var(--bs-secondary-color,#6c757d);";
            const openLog = mkBtn("nexus-connect-error-openlog", tr("Open log"));
            const exportBtn = mkBtn("nexus-connect-error-export", tr("Export diagnostics"));
            const copyAll = mkBtn("nexus-connect-error-copy", tr("Copy all"), true);
            const closeBtn = mkBtn("nexus-connect-error-close", tr("Close"));
            foot.appendChild(hint);
            foot.appendChild(openLog);
            foot.appendChild(exportBtn);
            foot.appendChild(copyAll);
            foot.appendChild(closeBtn);
            box.appendChild(head);
            box.appendChild(body);
            box.appendChild(foot);
            host.appendChild(box);
            document.body.appendChild(host);

            const hide = () => { host.style.display = "none"; };
            closeBtn.addEventListener("click", hide);
            host.addEventListener("mousedown", (ev) => { if (ev.target === host) hide(); });
            document.addEventListener("keydown", (ev) => {
                if (ev.key === "Escape" && host.style.display === "flex") hide();
            });
            host.__hide = hide;
            host.__state = { logText: "", seq: 0 };

            const copyText = async (text) => {
                try {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        await navigator.clipboard.writeText(text);
                        return true;
                    }
                } catch (_) {}
                try { if (document.execCommand && document.execCommand("copy")) return true; } catch (_) {}
                try {
                    const r = await ti("util_copy_text", { text });
                    return !!(r && r.success);
                } catch (_) {}
                return false;
            };
            host.__retranslate = () => {
                const t = (k) => tr(k);
                const set = (id, v) => { const x = document.getElementById(id); if (x) x.textContent = v; };
                set("nexus-connect-error-errorlabel", t("Error"));
                set("nexus-connect-error-suglabel", t("Suggestions"));
                set("nexus-connect-error-envlabel", t("Environment"));
                set("nexus-connect-error-loglabel", t("Recent log"));
                set("nexus-connect-error-logsummary", t("Show log"));
                set("nexus-connect-error-openlog", t("Open log"));
                set("nexus-connect-error-export", t("Export diagnostics"));
                set("nexus-connect-error-copy", t("Copy all"));
                set("nexus-connect-error-close", t("Close"));
                if (host.__title) set("nexus-connect-error-title", t(host.__title));
            };
            copyAll.addEventListener("click", async () => {
                const text = host.__buildReport(host.__state.logText);
                const ok = await copyText(text);
                hint.textContent = ok
                    ? tr("Copied to clipboard.")
                    : tr("Could not copy automatically. The text is selected — press Ctrl+C.");
                if (!ok) {
                    try {
                        const r = document.createRange();
                        r.selectNodeContents(errPre);
                        const sel = window.getSelection && window.getSelection();
                        if (sel) { sel.removeAllRanges(); sel.addRange(r); }
                    } catch (_) {}
                }
            });
            openLog.addEventListener("click", async () => {
                try {
                    const r = await ti("log_open", {});
                    hint.textContent = (r && r.path) ? tr("Opened") + ": " + r.path : "";
                } catch (e) {
                    hint.textContent = tr("Open log failed") + ": " + String(e && e.message || e);
                }
            });
            exportBtn.addEventListener("click", async () => {
                try {
                    const d = await ti("plugin:dialog|save", { options: {
                        title: "Export diagnostics",
                        defaultPath: "nexus-diagnostics-" + new Date().toISOString().slice(0, 10) + ".log",
                        filters: [{ name: "Log", extensions: ["log", "txt"] }],
                    } });
                    const path = Array.isArray(d) ? d[0] : d;
                    if (!path) return;
                    const r = await ti("log_export", { path, lines: 2000 });
                    hint.textContent = tr("Exported to") + ": " + ((r && r.path) || path);
                } catch (e) {
                    hint.textContent = tr("Export failed") + ": " + String(e && e.message || e);
                }
            });
        }
        host.__title = title;
        host.__buildReport = buildReport;
        host.__state.logText = "";
        host.__state.seq += 1;
        const seq = host.__state.seq;
        const set = (id, v) => { const x = document.getElementById(id); if (x) x.textContent = v; };
        set("nexus-connect-error-title", tr(title));
        set("nexus-connect-error-text", errorText || "(empty)");
        const sugList = document.getElementById("nexus-connect-error-suggestions");
        if (sugList) {
            while (sugList.firstChild) sugList.removeChild(sugList.firstChild);
            suggestions.forEach((s) => {
                const li = document.createElement("li");
                li.textContent = s;
                sugList.appendChild(li);
            });
            sugList.style.display = suggestions.length ? "" : "none";
        }
        const sugLabel = document.getElementById("nexus-connect-error-suglabel");
        if (sugLabel) sugLabel.style.display = suggestions.length ? "" : "none";
        const envTable = document.getElementById("nexus-connect-error-envtable");
        if (envTable) {
            while (envTable.firstChild) envTable.removeChild(envTable.firstChild);
            envRows.forEach(([k, v]) => {
                const trEl = document.createElement("tr");
                const th = document.createElement("th");
                th.style.cssText = "text-align:left;padding:4px 8px;border-bottom:1px solid var(--bs-border-color,#dee2e6);font-weight:600;vertical-align:top;";
                th.textContent = k;
                const td = document.createElement("td");
                td.style.cssText = "padding:4px 8px;border-bottom:1px solid var(--bs-border-color,#dee2e6);word-break:break-all;";
                td.textContent = v;
                trEl.appendChild(th);
                trEl.appendChild(td);
                envTable.appendChild(trEl);
            });
            envTable.style.display = envRows.length ? "" : "none";
        }
        const envLabel = document.getElementById("nexus-connect-error-envlabel");
        if (envLabel) envLabel.style.display = envRows.length ? "" : "none";
        const logWrap = document.getElementById("nexus-connect-error-logwrap");
        const logPre = document.getElementById("nexus-connect-error-log");
        if (logPre) logPre.textContent = "";
        if (logWrap) logWrap.open = false;
        const hint = document.getElementById("nexus-connect-error-hint");
        if (hint) hint.textContent = "";
        if (typeof host.__retranslate === "function") host.__retranslate();
        host.style.display = "flex";
        // 异步补日志尾部；只接受本弹窗最后一次展示的结果，避免旧请求覆盖新错误。
        ti("log_tail", { lines: 80 }).then((bundle) => {
            if (host.__state.seq !== seq) return;
            if (bundle && bundle.text) {
                host.__state.logText = bundle.text;
                if (logPre) logPre.textContent = bundle.text;
                const sum = document.getElementById("nexus-connect-error-logsummary");
                if (sum) sum.textContent = tr("Show log") + " (" + (bundle.log_file || "") + ")";
            }
        }).catch(() => {});
        return host;
    }
    window.nexusConnectError = connectErrorDialog;

    const num = (v, d) => {
        const n = Number(v);
        return Number.isFinite(n) ? n : (d === undefined ? 0 : d);
    };
    const intArg = (v, d) => {
        const n = parseInt(String(v ?? "").trim(), 10);
        return Number.isFinite(n) ? n : (d === undefined ? 0 : d);
    };

    // ------------------------------------------------------------
    // 1. 配置（get_config / save_config）
    // ------------------------------------------------------------
    async function get_config() {
        try { return await ti("config_get"); }
        catch (e) { return asFail(e); }
    }

    // save_config(key, value)：Rust 端 config_set(values: 对象)。
    const SEARCH_KEYS = new Set([
        "volcengine_api_key", "tavily_api_key", "serper_api_key",
        "web_search_bing", "web_fetch_jina_fallback",
    ]);
    async function save_config(key, value) {
        try {
            await ti("config_set", { values: { [key]: value } });
            return { success: true, value };
        } catch (e) { return asFail(e); }
    }

    // ------------------------------------------------------------
    // 2. 模型配置 profiles
    // ------------------------------------------------------------
    // Python 侧 get_model_profiles 首次会做旧版单配置迁移；Rust 端 config.rs
    // 已在加载时补默认 profile，这里只读并补形状。
    async function get_model_profiles() {
        try {
            const cfg = await ti("config_get");
            let profiles = (cfg && cfg.model_profiles) || [];
            let active = (cfg && cfg.active_profile_id) || "";
            if (!Array.isArray(profiles) || profiles.length === 0) {
                profiles = [{
                    id: "p_default", name: "Default profile",
                    provider: (cfg && cfg.provider) || "deepseek",
                    api_key: (cfg && cfg.api_key) || "",
                    api_base: (cfg && cfg.api_base) || "",
                    model_name: (cfg && cfg.model_name) || "deepseek-v4-flash",
                    enable_search: !!(cfg && cfg.enable_search),
                }];
                active = "p_default";
            }
            if (!active) active = profiles[0].id;
            return { success: true, profiles, active_id: active };
        } catch (e) { return asFail(e); }
    }

    async function save_model_profile(profile) {
        try {
            const cfg = await ti("config_get");
            const profiles = Array.isArray(cfg.model_profiles) ? cfg.model_profiles : [];
            const p = Object.assign({}, profile);
            // 自定义单价：非法/<=0 移除（与 Python 一致）
            for (const k of ["price_input", "price_output", "price_cached"]) {
                if (k in p) {
                    const v = parseFloat(p[k]);
                    if (Number.isFinite(v) && v > 0) p[k] = v; else delete p[k];
                }
            }
            let savedId = p.id;
            const idx = profiles.findIndex(x => x.id === p.id);
            if (p.id && idx >= 0) {
                profiles[idx] = p;
            } else {
                savedId = p.id || ("p_" + Math.random().toString(16).slice(2, 10));
                p.id = savedId;
                profiles.push(p);
                if (profiles.length === 1) {
                    await ti("config_set", { values: { active_profile_id: savedId } });
                }
            }
            await ti("config_set", { values: { model_profiles: profiles } });
            return { success: true, id: savedId, profiles, active_id: (await ti("config_get")).active_profile_id };
        } catch (e) { return asFail(e); }
    }

    async function delete_model_profile(profile_id) {
        try {
            const cfg = await ti("config_get");
            const profiles = Array.isArray(cfg.model_profiles) ? cfg.model_profiles : [];
            if (profiles.length <= 1) return { success: false, error: "At least one model profile must be kept" };
            const rest = profiles.filter(p => p.id !== profile_id);
            const values = { model_profiles: rest };
            if (cfg.active_profile_id === profile_id) values.active_profile_id = rest[0].id;
            await ti("config_set", { values });
            return { success: true, profiles: rest, active_id: values.active_profile_id || cfg.active_profile_id };
        } catch (e) { return asFail(e); }
    }

    async function set_active_profile(profile_id, _session_id) {
        try {
            const cfg = await ti("config_get");
            const profiles = Array.isArray(cfg.model_profiles) ? cfg.model_profiles : [];
            const prof = profiles.find(p => p.id === profile_id);
            if (!prof) return { success: false, error: "Model profile not found" };
            await ti("config_set", { values: { active_profile_id: profile_id } });
            return { success: true, id: profile_id };
        } catch (e) { return asFail(e); }
    }

    // ---- 消息平台（Telegram / Discord / 飞书 / 企业微信）----
    const MSG_PLATFORM_TYPES = ["telegram", "discord", "feishu", "lark", "wecom", "dingtalk"];
    const MSG_PLATFORM_SECRET_KEYS = ["bot_token", "app_secret", "corp_secret", "secret"];

    function normalize_msg_platform(p) {
        const out = Object.assign({
            id: "", platform: "telegram", name: "", enabled: true,
            bot_token: "", chat_id: "", app_id: "", app_secret: "",
            corp_id: "", corp_secret: "", agent_id: "",
            webhook: "", secret: "",
        }, p || {});
        if (!MSG_PLATFORM_TYPES.includes(out.platform)) out.platform = "telegram";
        return out;
    }

    async function get_msg_platforms() {
        try {
            const cfg = await ti("config_get");
            const list = Array.isArray(cfg && cfg.msg_platforms) ? cfg.msg_platforms : [];
            return { success: true, platforms: list.map(normalize_msg_platform) };
        } catch (e) { return asFail(e); }
    }

    async function save_msg_platform(p) {
        try {
            if (!p || !MSG_PLATFORM_TYPES.includes(p.platform)) {
                return { success: false, error: "Unsupported message platform: " + (p && p.platform) };
            }
            const cfg = await ti("config_get");
            const list = Array.isArray(cfg && cfg.msg_platforms) ? cfg.msg_platforms.slice() : [];
            const item = normalize_msg_platform(p);
            // 空字符串的密钥字段不覆盖已有值（编辑时留空=保持不变）
            const prev = list.find(x => x.id === item.id);
            MSG_PLATFORM_SECRET_KEYS.forEach(k => {
                if (!item[k] && prev && prev[k]) item[k] = prev[k];
            });
            let savedId = item.id;
            const idx = list.findIndex(x => x.id === item.id);
            if (savedId && idx >= 0) {
                list[idx] = item;
            } else {
                savedId = "m_" + Math.random().toString(16).slice(2, 10);
                item.id = savedId;
                list.push(item);
            }
            await ti("config_set", { values: { msg_platforms: list } });
            return { success: true, id: savedId, platforms: list };
        } catch (e) { return asFail(e); }
    }

    async function delete_msg_platform(platform_id) {
        try {
            const cfg = await ti("config_get");
            const list = Array.isArray(cfg && cfg.msg_platforms) ? cfg.msg_platforms : [];
            const rest = list.filter(x => x.id !== platform_id);
            await ti("config_set", { values: { msg_platforms: rest } });
            return { success: true, platforms: rest };
        } catch (e) { return asFail(e); }
    }

    async function set_msg_platform_enabled(platform_id, enabled) {
        try {
            const cfg = await ti("config_get");
            const list = Array.isArray(cfg && cfg.msg_platforms) ? cfg.msg_platforms : [];
            const item = list.find(x => x.id === platform_id);
            if (!item) return { success: false, error: "Message platform not found" };
            item.enabled = !!enabled;
            await ti("config_set", { values: { msg_platforms: list } });
            return { success: true, id: platform_id, enabled: !!enabled };
        } catch (e) { return asFail(e); }
    }

    /** 发送消息到已配置的平台；imagePath 可选（本地图片绝对路径）。 */
    async function msg_send(platform_id, content, image_path) {
        try {
            const r = await ti("msg_send", { platform_id, content, image_path: image_path || null });
            return Object.assign({ success: false }, r || {});
        } catch (e) { return asFail(e, "Message send failed"); }
    }

    async function get_providers() {
        try {
            const r = await ti("provider_list");
            // Rust provider_list 返回 {success, providers}（已对齐）
            return r;
        } catch (e) { return asFail(e); }
    }

    async function list_models(provider, api_key, api_base) {
        try {
            return await ti("list_models", { provider, api_key: api_key || "", api_base: api_base || "" });
        } catch (e) {
            // Python 版失败也返回 dict（不抛异常），保持形状一致。
            return { success: false, models: [], message: asFail(e).msg };
        }
    }

    async function validate_provider(provider, api_key, api_base, model) {
        try {
            const r = await ti("validate_provider", { provider, api_key: api_key || "", api_base: api_base || "", model: model || "" });
            // Python 形状 {valid, message, model_count}；Rust 成功给 {valid:true,...}。
            if (r && r.valid) return Object.assign({ message: "Profile is valid.", model_count: 0 }, r);
            return Object.assign({ valid: false, message: (r && r.msg) || "Profile is invalid", model_count: 0 }, r);
        } catch (e) {
            return { valid: false, message: asFail(e).msg, model_count: 0 };
        }
    }

    // ------------------------------------------------------------
    // 3. Power BI 连接
    // ------------------------------------------------------------
    async function dotnet_status() {
        try {
            return await ti("dotnet_status");
        } catch (e) {
            return { available: false, message: (e && e.msg) || String(e) };
        }
    }

    // Python scan_ports 返回 [{port,name,pid}] 数组（非 dict）。
    async function scan_ports() {
        try {
            const r = await ti("scan_ports");
            if (Array.isArray(r)) return r;
            if (r && Array.isArray(r.instances)) return r.instances;
            return [];
        } catch (e) { console.error("scan_ports", e); return []; }
    }

    // Python connect_pbi 返回 {success,msg,...}；Rust xmla_connect 成功返回
    // {success,port,database,msg,...}，失败抛 Err(JSON 详情串 {error,suggestions,...})。
    async function connect_pbi(port) {
        try {
            const r = await ti("xmla_connect", { port: num(port) });
            if (r && r.success === false) return { success: false, msg: r.msg || "Connection failed" };
            return r;
        } catch (e) {
            // 失败详情是结构化 JSON：提取 error 字段给状态栏；完整对象留给 error_dialog。
            let msg = "";
            try {
                const detail = typeof e === "string" ? JSON.parse(e) : e;
                if (detail && typeof detail === "object") {
                    msg = detail.error || detail.msg || "";
                    if (Array.isArray(detail.suggestions) && detail.suggestions.length) {
                        msg += " (suggestion: " + detail.suggestions[0] + ")";
                    }
                }
            } catch (_) { /* 非结构化错误 */ }
            if (!msg) msg = String(e && e.message || e) || "Connection failed";
            return { success: false, msg, _detail: e };
        }
    }

    async function set_current_pbi_name(name) {
        try { return await ti("set_current_pbi_name", { name: name || "" }); }
        catch (e) { return asFail(e); }
    }

    // get_model_tree：Python 返回 {success, data: tree}；Rust 返回
    // {success, catalog, table_count, tables}。桥内转换成 children 树。
    function toTreeTables(tables) {
        return (tables || []).map(t => {
            const children = [];
            (t.columns || []).forEach(c => children.push({
                name: typeof c === "string" ? c : (c.name || ""),
                type: "column",
                isHidden: !!(c && c.is_hidden),
                dataType: (c && c.data_type) || "",
                table: t.name || "",
                description: (c && c.description) || "",
                formatString: (c && c.format_string) || "",
                displayFolder: (c && c.display_folder) || "",
                expression: (c && c.expression) || "",
            }));
            (t.measures || []).forEach(m => children.push({
                name: m.name || "",
                type: "measure",
                expression: m.expression || "",
                isHidden: !!(m.is_hidden),
                table: t.name || "",
                description: m.description || "",
                formatString: m.format_string || "",
                displayFolder: m.display_folder || "",
            }));
            return {
                name: t.name || "",
                type: "table",
                isHidden: !!(t.is_hidden),
                description: t.description || "",
                children,
            };
        });
    }

    const get_model_tree = soft(async function () {
        const { port, catalog } = await connArgs();
        if (!port) return { success: false, msg: "Not connected" };
        const r = await ti("xmla_model_tree", { port, catalog });
        if (!r || r.success === false) return { success: false, msg: (r && r.msg) || "Not connected" };
        return { success: true, data: toTreeTables(r.tables) };
    });

    // ------------------------------------------------------------
    // 3.1 模型体检（Best Practice Analyzer）
    // ------------------------------------------------------------
    // 扫描/修复目标：优先当前连接的本地模型（port/catalog）；未连接时回退到
    // 设置里启用并配置的 PBIP 项目文件夹（与 fp_project 同一套配置键）。
    async function bpaScanArgs() {
        const { port, catalog } = await connArgs();
        let pbip_path = null;
        if (!port) {
            try {
                const cfg = await get_config();
                const values = (cfg && cfg.values) || cfg || {};
                if (values.pbip_experimental === true) {
                    const p = String(values.pbip_project_path || values.pbip_path || "").trim();
                    if (p) pbip_path = p;
                }
            } catch (_) {}
        }
        return { port, catalog, pbip_path };
    }

    const bpa_scan = soft(async function () {
        const a = await bpaScanArgs();
        return await ti("bpa_scan", { port: a.port, catalog: a.catalog, pbip_path: a.pbip_path });
    }, "Model health scan failed");

    const bpa_apply_fix = soft(async function (fix) {
        const a = await bpaScanArgs();
        return await ti("bpa_apply_fix", {
            fix: fix || null, port: a.port, catalog: a.catalog, pbip_path: a.pbip_path,
        });
    }, "Model health fix failed");

    // ------------------------------------------------------------
    // 4. 模型操作（TOM 写路径）
    // ------------------------------------------------------------
    function connArgs() {
        return ti("pbi_conn_args", {}).then(r => ({
            port: num(r && r.port, 0),
            catalog: ((r && r.catalog) || "").toString(),
        })).catch(() => ({ port: 0, catalog: "" }));
    }

    async function update_model_item(table, item_type, old_name, new_name, expr, desc, format_string, display_folder) {
        try {
            const { port, catalog } = await connArgs();
            if (!port) return { success: false, msg: "Not connected" };
            const it = (item_type || "").toLowerCase();
            if (it === "measure" || it === "name" || it === "expr" || it === "desc" || it === "format" || it === "rename") {
                const targetName = (new_name === undefined || new_name === null || String(new_name).trim() === "")
                    ? old_name
                    : String(new_name).trim();
                const r = await ti("xmla_update_measure", {
                    port, catalog, table,
                    name: old_name,
                    new_name: targetName,
                    expr: expr || "",
                    desc: desc === undefined || desc === null ? null : String(desc),
                    display_folder: display_folder === undefined || display_folder === null ? null : String(display_folder),
                    format_string: format_string === undefined || format_string === null ? null : String(format_string),
                });
                return r;
            }
            if (it === "column") {
                // 列编辑（改名/描述/计算列表达式）：kind=column 走桥接 alter 列分支。
                const targetName = (new_name === undefined || new_name === null || String(new_name).trim() === "")
                    ? old_name
                    : String(new_name).trim();
                const r = await ti("xmla_update_measure", {
                    port, catalog, table,
                    name: old_name,
                    new_name: targetName,
                    expr: expr || "",
                    desc: desc === undefined || desc === null ? null : String(desc),
                    display_folder: display_folder === undefined || display_folder === null ? null : String(display_folder),
                    format_string: format_string === undefined || format_string === null ? null : String(format_string),
                    kind: "column",
                });
                return r;
            }
            if (it === "folder") {
                // 文件夹改名：沿用度量值改名约定（name = 旧路径，new_name = 新路径）；
                // 后端按 DisplayFolder 前缀整组搬移（对齐 Python update_model_item）。
                const newPath = String(new_name || "").trim();
                if (!newPath) return { success: false, msg: "文件夹路径不能为空" };
                const r = await ti("xmla_update_measure", {
                    port, catalog, table,
                    name: old_name,
                    new_name: newPath,
                    expr: "",
                    desc: null,
                    display_folder: null,
                    format_string: null,
                    kind: "folder",
                });
                return r;
            }
            return { success: false, msg: "Unsupported item type: " + item_type };
        } catch (e) { return asFail(e); }
    }

    async function add_measure(table, name, expr, desc, folder, fmt, _ishidden, forceUpdate) {
        try {
            const { port, catalog } = await connArgs();
            if (!port) return { success: false, msg: "Not connected" };
            const r = await ti("xmla_add_measure", {
                port, catalog, table, name, expr,
                desc: desc == null ? null : String(desc),
                display_folder: folder == null ? null : String(folder),
                format_string: fmt == null ? null : String(fmt),
                // 同名覆盖（forceUpdate=true → upsert，对齐 Python force_update）。
                force_update: !!forceUpdate,
            });
            return r;
        } catch (e) { return asFail(e); }
    }

    async function delete_measure(table_name, measure_name) {
        try {
            const { port, catalog } = await connArgs();
            if (!port) return { success: false, msg: "Not connected" };
            return await ti("xmla_delete_measure", { port, catalog, table: table_name, name: measure_name });
        } catch (e) { return asFail(e); }
    }

    async function batch_delete_measures(measures) {
        try {
            const { port, catalog } = await connArgs();
            if (!port) return { success: false, msg: "Not connected" };
            return await ti("model_batch_delete", { port, catalog, measures });
        } catch (e) { return asFail(e); }
    }

    async function set_measures_folder(measures, target_table, target_folder) {
        try {
            const { port, catalog } = await connArgs();
            if (!port) return { success: false, msg: "Not connected" };
            return await ti("model_set_measures_folder", { port, catalog, measures, target_table, target_folder });
        } catch (e) { return asFail(e); }
    }

    async function batch_replace(measures, rules, create_new, scope_name, scope_expr, scope_desc, scope_folder) {
        try {
            const { port, catalog } = await connArgs();
            if (!port) return { success: false, msg: "Not connected" };
            return await ti("model_batch_replace", {
                port, catalog, items: measures, rules, create_new,
                s_name: !!scope_name, s_expr: !!scope_expr, s_desc: !!scope_desc, s_folder: !!scope_folder,
            });
        } catch (e) { return asFail(e); }
    }

    async function get_measure_lineage(table, measure, include_columns) {
        try {
            const { port, catalog } = await connArgs();
            if (!port) return { success: false, msg: "Not connected" };
            return await ti("model_measure_lineage", { port, catalog, table, measure, include_columns: !!include_columns });
        } catch (e) { return asFail(e); }
    }

    async function get_column_lineage(table, column, include_columns) {
        try {
            const { port, catalog } = await connArgs();
            if (!port) return { success: false, msg: "Not connected" };
            return await ti("model_column_lineage", { port, catalog, table, column, include_columns: !!include_columns });
        } catch (e) { return asFail(e); }
    }

    async function get_table_lineage(table, include_columns) {
        try {
            const { port, catalog } = await connArgs();
            if (!port) return { success: false, msg: "Not connected" };
            return await ti("model_table_lineage", { port, catalog, table, include_columns: !!include_columns });
        } catch (e) { return asFail(e); }
    }

    const get_all_measures_lineage = soft(async function (include_columns) {
        const { port, catalog } = await connArgs();
        if (!port) return { success: false, msg: "Not connected" };
        return await ti("model_all_measures_lineage", { port, catalog, include_columns: !!include_columns });
    });

    const get_measures_lineage = soft(async function (targets, include_columns) {
        const { port, catalog } = await connArgs();
        if (!port) return { success: false, msg: "Not connected" };
        return await ti("model_measures_lineage", { port, catalog, targets, include_columns: !!include_columns });
    });

    const get_measure_dependents = soft(async function (table, measure) {
        const { port, catalog } = await connArgs();
        if (!port) return { success: false, msg: "Not connected" };
        const r = await ti("model_measure_dependents_compat", { port, catalog, table, measure });
        if (r && r.success !== undefined) return r;
        return { success: true, dependents: (r && r.dependents) || [] };
    });

    async function add_last_refresh() {
        try {
            const { port, catalog } = await connArgs();
            if (!port) return { success: false, msg: "Not connected" };
            return await ti("model_add_last_refresh", { port, catalog });
        } catch (e) { return asFail(e); }
    }

    async function execute_dax_query(query, top_n) {
        try {
            const { port, catalog } = await connArgs();
            if (!port) return { success: false, msg: "Not connected" };
            return await ti("xmla_dax", { port, catalog, query, topN: num(top_n, 1000) });
        } catch (e) { return asFail(e); }
    }

    async function get_column_values(table, column, top_n) {
        try {
            const { port, catalog } = await connArgs();
            if (!port) return { success: false, msg: "Not connected" };
            return await ti("xmla_column_values", { port, catalog, table, column, topN: num(top_n, 50) });
        } catch (e) { return asFail(e); }
    }

    async function format_dax_code(expression, short_format) {
        try {
            const r = await ti("dax_format", { code: expression, short_format: !!short_format });
            // Python 返回 {success, data: formatted}
            if (r && typeof r === "object" && "data" in r) return r;
            return { success: true, data: (r && (r.formatted || r.data)) || r };
        } catch (e) { return { success: false, msg: String(e && e.message || e) }; }
    }

    async function batch_format(items, short_format, process_all) {
        try {
            const { port, catalog } = await connArgs();
            if (!port) return { success: false, msg: "Not connected" };
            // 对齐 Python batch_format_objects 语义：
            //   · process_all=true → 忽略 items，格式化模型中全部度量值；
            //   · 否则用 items 指定目标。勾选快照只带 {table,name,type}，
            //     必须先从实时模型树补全表达式，否则会把空串发给格式化服务。
            //   · 格式化结果要写回模型（alter 原地更新表达式），并返回可展示的 msg。
            let targets = [];
            if (process_all) {
                const tree = await get_model_tree();
                if (!tree || !tree.success) return { success: false, msg: (tree && tree.msg) || "Not connected" };
                (tree.data || []).forEach(t => {
                    (t.children || []).forEach(c => {
                        if (c.type === "measure" && c.expression) {
                            targets.push({ table: t.name, name: c.name, type: "measure",
                                expression: c.expression, desc: c.description || "",
                                folder: c.displayFolder || "", fmt: c.formatString || "" });
                        }
                    });
                });
            } else {
                const list = Array.isArray(items) ? items : [];
                if (!list.length) return { success: false, msg: "未选中任何度量值或计算列。" };
                // 勾选快照可能缺 expression：从实时模型树补全（保持目标顺序）
                const needExpr = list.some(it => it && !(it.expression !== undefined ? it.expression : it.expr));
                let live = new Map();
                if (needExpr) {
                    const tree = await get_model_tree();
                    if (tree && tree.success) {
                        (tree.data || []).forEach(t => {
                            (t.children || []).forEach(c => {
                                if (c.type === "measure") live.set(t.name + "|" + c.name, c);
                            });
                        });
                    }
                }
                for (const it of list) {
                    if (!it || !it.table || !it.name) continue;
                    const liveItem = live.get(it.table + "|" + it.name);
                    const expr = (it.expression !== undefined ? it.expression : it.expr)
                        || (liveItem && liveItem.expression) || "";
                    if (!expr) continue; // 无表达式（普通列等）跳过，与 Python 版一致
                    targets.push({ table: it.table, name: it.name, type: it.type || "measure", expression: expr,
                        desc: (liveItem && liveItem.description) || it.description || "",
                        folder: (liveItem && liveItem.displayFolder) || it.displayFolder || "",
                        fmt: (liveItem && liveItem.formatString) || it.formatString || "" });
                }
            }
            if (!targets.length) return { success: true, msg: "没有找到可格式化的度量值或计算列。", results: [] };

            const out = [];
            let updated = 0, failed = 0;
            for (const t of targets) {
                try {
                    const r = await ti("dax_format", { code: t.expression, short_format: !!short_format });
                    const formatted = (r && (r.formatted || r.data)) || "";
                    if (!r || r.success === false || !formatted.trim()) {
                        out.push({ table: t.table, name: t.name, type: t.type, old: t.expression,
                            formatted: t.expression, success: false,
                            msg: (r && r.msg) || "格式化服务返回空结果" });
                        failed++;
                        continue;
                    }
                    // 表达式有变化才写回。alter 是对象级替换：把实时树读到的
                    // 描述/文件夹/格式串一并回传，避免 HTTP-TMSL 路径把未传字段重置。
                    if (formatted !== t.expression) {
                        const w = await ti("xmla_update_measure", {
                            port, catalog, table: t.table,
                            name: t.name, newName: t.name,
                            expr: formatted,
                            desc: t.desc || null, displayFolder: t.folder || null,
                            formatString: t.fmt || null,
                        });
                        if (!w || w.success === false) {
                            out.push({ table: t.table, name: t.name, type: t.type, old: t.expression,
                                formatted, success: false, msg: (w && w.msg) || "写回模型失败" });
                            failed++;
                            continue;
                        }
                        updated++;
                    }
                    out.push({ table: t.table, name: t.name, type: t.type, old: t.expression,
                        formatted, success: true });
                } catch (e) {
                    out.push({ table: t.table, name: t.name, type: t.type, old: t.expression,
                        formatted: t.expression, success: false, msg: String(e && e.message || e) });
                    failed++;
                }
            }
            if (updated > 0) {
                // 写回走 xmla_update_measure，成功时后端会清掉 60s 模型树缓存，
                // initModelView() 随即能读到新表达式，无需在此额外清缓存。
                const msg = `已格式化 ${updated} 个对象 (错误: ${failed})`;
                return { success: true, msg, message: msg, results: out };
            }
            const msg = `无需更改 (错误: ${failed})`;
            return { success: true, msg, message: msg, results: out };
        } catch (e) { return asFail(e); }
    }

    async function update_holidays(start, end) {
        try {
            const { port, catalog } = await connArgs();
            if (!port) return { success: false, msg: "Not connected" };
            const year = intArg(start);
            if (!Number.isFinite(year) || String(year || "") === "NaN") {
                return { success: false, msg: "年份必须是数字" };
            }
            return await ti("model_update_holidays", { port, catalog, start: year, end: intArg(end, year) });
        } catch (e) { return asFail(e); }
    }

    async function create_date_table(start, end) {
        try {
            const { port, catalog } = await connArgs();
            if (!port) return { success: false, msg: "Not connected" };
            const startYear = intArg(start);
            const endYear = intArg(end, startYear);
            if (!Number.isFinite(startYear) || String(startYear || "") === "NaN") {
                return { success: false, msg: "起始年份必须是数字" };
            }
            return await ti("model_create_date_table", { port, catalog, startYear, endYear });
        } catch (e) { return asFail(e); }
    }

    async function generate_time_intelligence(base_measures, date_column, groups, display_folder_prefix, target_table) {
        try {
            const { port, catalog } = await connArgs();
            if (!port) return { success: false, msg: "Not connected" };
            return await ti("model_generate_ti", {
                port, catalog,
                base_measures: base_measures || [],
                date_column: date_column || "",
                groups: groups || [],
                folder_prefix: display_folder_prefix || "Time Intelligence",
                target_table: target_table || "",
            });
        } catch (e) { return asFail(e); }
    }

    // ------------------------------------------------------------
    // 5. 函数市场 / 本地库
    // ------------------------------------------------------------
    // Python get_store_data(mode)：mode 0=在线 1=本地；返回 {success,data,updated?,msg?}
    async function get_store_data(mode, _force) {
        try {
            if (num(mode, 0) === 0) {
                // 在线市场：Rust 端 lib_market_tree 返回 {success, tree}
                const r = await ti("lib_market_tree");
                if (!r || !r.success) return { success: false, msg: (r && r.error) || "Function market index not found" };
                // Python data 是 {pkg: {name, version, versions:{}, description, authors, tags,...}}
                return { success: true, data: (r.tree && r.tree.packages) || {} };
            } else {
                const r = await ti("lib_packages");
                if (!r || !r.success) return { success: false, msg: (r && r.error) || "Local library path not configured" };
                // Python data: {pkg: meta}；Rust packages: [meta,...] → 转 dict
                const data = {};
                (r.packages || []).forEach(p => { if (p && p.id) data[p.id] = p; });
                return { success: true, data };
            }
        } catch (e) { return asFail(e); }
    }

    async function get_package_detail(pkg_name, mode, version) {
        try {
            if (num(mode, 0) === 0) {
                const r = await ti("lib_market_package", { id: pkg_name, version: version || "" });
                if (!r || !r.success) return { success: false, msg: (r && r.error) || "Package info not found" };
                const info = r.info || {};
                return {
                    success: true, meta: info,
                    code: r.code || (r.functions || []).map(f => f.body || f.code || "").join("\n\n"),
                    version: version || info.version || "", functions: r.functions || [],
                };
            } else {
                const r = await ti("lib_read", { id: pkg_name });
                if (!r || !r.success) return { success: false, msg: (r && r.error) || "Package not found" };
                const info = r.info || {};
                return { success: true, meta: info,
                    code: r.code || (r.functions || []).map(f => f.body || f.code || "").join("\n\n"),
                    version: info.version || "", functions: r.functions || [] };
            }
        } catch (e) { return asFail(e); }
    }

    async function install_package(pkg_name, mode, version) {
        try {
            if (num(mode, 0) === 0) {
                const r = await ti("lib_install", { id: pkg_name, version: version || "" });
                if (!r || !r.success) return { success: false, msg: (r && r.error) || "Install failed" };
                return { success: true };
            }
            // 本地模式无安装语义
            return { success: true };
        } catch (e) { return asFail(e); }
    }

    async function install_batch(pkg_names, mode, versions) {
        try {
            const names = Array.isArray(pkg_names) ? pkg_names : [];
            const verMap = versions || {};
            let ok = 0; const errors = [];
            for (const n of names) {
                const res = await install_package(n, mode, verMap[n]);
                if (res && res.success) ok += 1; else errors.push(n + ": " + (res && res.msg || "failed"));
            }
            return { success: ok > 0, installed: ok, total: names.length, success_count: ok, errors };
        } catch (e) { return asFail(e); }
    }

    async function get_library_functions(mode) {
        try {
            const m = String(mode === undefined ? "all" : mode);
            const funcs = [];
            if (m === "all" || m === "0" || m === "online") {
                // 在线市场函数：从市场索引取全部包的函数（Rust 端逐包读，这里限定并发）
                const r = await ti("lib_market_tree");
                const pkgs = (r && r.tree && r.tree.packages) || {};
                const names = Object.keys(pkgs).slice(0, 60);
                const results = await Promise.all(names.map(n =>
                    ti("lib_market_package", { id: n, version: "" }).catch(() => null)));
                results.forEach((r2, i) => {
                    if (r2 && r2.success) (r2.functions || []).forEach(f => funcs.push({
                        name: f.name, short_name: String(f.name || "").split('.').pop(),
                        package: names[i], source: "online",
                        version: (r2.info && r2.info.version) || "",
                        doc: (f.doc || "").slice(0, 240), signature: f.signature || f.name + "()",
                    }));
                });
            }
            if (m === "all" || m === "1" || m === "local") {
                const r = await ti("lib_packages");
                const pkgs = (r && r.packages) || [];
                const results = await Promise.all(pkgs.map(p =>
                    ti("lib_read", { id: p.id }).catch(() => null)));
                results.forEach((r2, i) => {
                    if (r2 && r2.success) (r2.functions || []).forEach(f => funcs.push({
                        name: f.name, short_name: String(f.name || "").split('.').pop(),
                        package: pkgs[i].id, source: "local",
                        version: (r2.info && r2.info.version) || "",
                        doc: (f.doc || "").slice(0, 240), signature: f.signature || f.name + "()",
                    }));
                });
            }
            return { success: true, functions: funcs, count: funcs.length };
        } catch (e) { return asFail(e); }
    }

    async function get_local_function_code(pkg_name, function_name) {
        try {
            const r = await ti("lib_read", { id: pkg_name });
            if (!r || !r.success) return { success: false, msg: (r && r.error) || "Function not found" };
            const f = (r.functions || []).find(x => x.name === function_name);
            if (!f) return { success: false, msg: "Function not found" };
            // Rust daxlib_meta 返回 body（完整函数块），兼容旧的 code 字段
            return { success: true, code: f.body || f.code || "" };
        } catch (e) { return asFail(e); }
    }

    async function save_local_function(pkg_name, function_tmdl) {
        try {
            // 与 Python local_lib.FN_HEAD_RE 对齐：function 小写、名称可带引号，
            // 支持 'HtmlKit.Foo' / "Foo" / 裸名，忽略大小写。
            const m = /^\s*function\s+['"]?([^'"\n=]+?)['"]?\s*=/im.exec(function_tmdl || "");
            const name = m ? m[1].trim() : "";
            if (!name) return { success: false, msg: "Could not detect a function name in the TMDL", errors: ["Function name not recognized"] };
            const r = await ti("lib_save_function", { id: pkg_name, name, code: function_tmdl });
            if (!r || !r.success) return { success: false, msg: (r && r.error) || "Save failed", errors: [(r && r.error) || ""] };
            return { success: true };
        } catch (e) { return asFail(e); }
    }

    async function delete_local_function(pkg_name, function_name) {
        try {
            const r = await ti("lib_delete_function", { id: pkg_name, name: function_name });
            if (!r || !r.success) return { success: false, msg: (r && r.error) || "Function not found" };
            return { success: true };
        } catch (e) { return asFail(e); }
    }

    async function validate_local_function(function_tmdl) {
        // 与 Python local_lib.validate_function_tmdl 对齐的轻量校验：
        // 函数头（大小写不敏感）/ => 函数体 / 括号与引号配对。
        const t = String(function_tmdl || "");
        const errors = [];
        const fnRe = /^\s*function\s+['"]?([^'"\n=]+?)['"]?\s*=/gim;
        const heads = [...t.matchAll(fnRe)];
        if (!t.trim()) return { success: false, errors: ["Function body is empty"], msg: "Function body is empty" };
        if (!heads.length) errors.push("Missing FUNCTION definition header");
        const names = new Set();
        for (const m of heads) {
            const n = (m[1] || "").trim().toLowerCase();
            if (names.has(n)) errors.push("Duplicate function name: " + m[1].trim());
            names.add(n);
        }
        // 每个函数块：参数列表 (...) 与 => 函数体
        for (let i = 0; i < heads.length; i++) {
            const start = heads[i].index;
            const end = i + 1 < heads.length ? heads[i + 1].index : t.length;
            const block = t.slice(start, end);
            const sig = block.split("=>")[0];
            if (!sig.includes("(")) errors.push("Missing parameter list for " + heads[i][1].trim());
            if (!block.includes("=>")) errors.push("Missing => function body for " + heads[i][1].trim());
            // 括号/引号扫描（跳过 DAX 字符串，"" 为转义引号）
            let depth = 0, inStr = false;
            for (let j = 0; j < block.length; j++) {
                const ch = block[j];
                if (inStr) {
                    if (ch === '"') {
                        if (block[j + 1] === '"') { j++; continue; }
                        inStr = false;
                    }
                    continue;
                }
                if (ch === '"') inStr = true;
                else if (ch === '(') depth++;
                else if (ch === ')') { depth--; if (depth < 0) { errors.push("Unbalanced parentheses in " + heads[i][1].trim()); break; } }
            }
            if (inStr) errors.push("Unclosed string quote in " + heads[i][1].trim());
            if (depth > 0) errors.push("Missing closing parenthesis in " + heads[i][1].trim());
        }
        return { success: errors.length === 0, errors, msg: errors.join("；") };
    }

    async function save_local(name, desc, author, code, tags) {
        try {
            // 建包 / 覆盖函数源码
            const r = await ti("lib_save_code", { id: name, code: code || "" });
            if (!r || !r.success) return { success: false, msg: (r && r.error) || "Save failed" };
            // 写入 manifest（id / version / authors / description / tags）
            const tagStr = Array.isArray(tags) ? tags.join(', ') : String(tags || "Local");
            const meta = await ti("lib_update_meta", {
                id: name, description: desc || "", authors: author || "User",
                tags: tagStr, version: "1.0.0",
            });
            if (!meta || meta.success === false) {
                return { success: false, msg: (meta && meta.error) || "Failed to save package metadata" };
            }
            return { success: true, meta: meta.manifest || {} };
        } catch (e) { return asFail(e); }
    }

    async function delete_local(name) {
        try {
            const r = await ti("lib_delete_package", { id: name });
            if (!r || r.success === false) return { success: false, msg: (r && r.error) || "Delete failed" };
            return { success: true };
        } catch (e) { return asFail(e); }
    }

    async function get_local_package_meta(pkg_name) {
        try {
            const r = await ti("lib_read", { id: pkg_name });
            if (!r || !r.success) return { success: false, msg: (r && r.error) || "Package not found" };
            const info = r.info || {};
            return {
                success: true, package: info.id || pkg_name,
                version: info.version || "1.0.0", authors: info.authors || "",
                description: info.description || "", tags: info.tags || [], updated: info.updated || "",
            };
        } catch (e) { return asFail(e); }
    }

    async function update_local_package_meta(pkg_name, description, authors, tags, version) {
        try {
            const tagStr = Array.isArray(tags) ? tags.join(', ') : String(tags || "");
            const r = await ti("lib_update_meta", {
                id: pkg_name, description: description || "", authors: authors || "",
                tags: tagStr, version: version || "",
            });
            if (!r || r.success === false) {
                return { success: false, msg: (r && r.error) || "Save failed" };
            }
            return { success: true, package: r.package, manifest: r.manifest || {} };
        } catch (e) { return asFail(e); }
    }

    async function import_local_package(file_path, overwrite) {
        try {
            let p = file_path;
            if (!p) {
                const d = await ti("plugin:dialog|open", { options: {
                    multiple: false, directory: false,
                    filters: [{ name: "DAXLIB", extensions: ["daxlib", "zip"] }],
                } });
                p = Array.isArray(d) ? d[0] : d;
                if (!p) return { success: false, canceled: true };
            }
            const r = await ti("lib_import", { path: p, overwrite: !!overwrite });
            if (!r || !r.success) {
                // 冲突时把 conflict / package / path 透传给前端，让用户确认后再覆盖导入。
                return {
                    success: false,
                    msg: (r && r.error) || "Import failed",
                    conflict: !!(r && r.conflict),
                    package: (r && r.package) || "",
                    path: p,
                };
            }
            return {
                success: true, path: p,
                package: (r.info && r.info.id) || "", version: (r.info && r.info.version) || "1.0.0",
                functions: r.functions !== undefined ? r.functions : ((r.info && r.info.functions) || 0),
                overwritten: !!overwrite,
            };
        } catch (e) { return asFail(e); }
    }

    async function export_local_package(pkg_name) {
        try {
            const stamp = new Date();
            const d = await ti("plugin:dialog|save", { options: {
                title: "Export package",
                defaultPath: pkg_name + ".daxlib",
                filters: [{ name: "DAXLIB", extensions: ["daxlib", "zip"] }],
            } });
            const path = Array.isArray(d) ? d[0] : d;
            if (!path) return { success: false, canceled: true };
            const r = await ti("lib_export", { id: pkg_name, out_path: path });
            if (!r || !r.success) return { success: false, msg: (r && r.error) || "Export failed" };
            return { success: true, path };
        } catch (e) { return asFail(e); }
    }

    // ------------------------------------------------------------
    // 6. 会话（conversations）
    // ------------------------------------------------------------
    // Python get_conversation_list 返回 {success, conversations:[{id,title,created_at,updated_at,scope}], active_id}
    const get_conversation_list = soft(async function () {
        const metas = await ti("conv_list");
        return { success: true, conversations: metas || [], active_id: (metas && metas[0] && metas[0].id) || null };
    });

    // 兼容旧版：{sessions:[...], contents:{}}（get_chat_sessions）
    async function get_chat_sessions() {
        const r = await get_conversation_list();
        const sessions = (r && r.conversations) || [];
        return { sessions, contents: {} };
    }

    const switch_conversation = soft(async function (conv_id) {
        const rec = await ti("conv_get", { id: conv_id });
        if (!rec) return { success: false, error: "Conversation not found" };
        return { success: true, record: rec };
    });

    async function create_conversation(title) {
        try {
            const id = await ti("conv_new", { title: title || "New chat" });
            return { success: true, id };
        } catch (e) { return asFail(e); }
    }

    async function delete_conversation(conv_id) {
        try { await ti("conv_delete", { id: conv_id }); return { success: true }; }
        catch (e) { return asFail(e); }
    }
    // 兼容旧入口
    const delete_chat_session = delete_conversation;

    async function rename_conversation(conv_id, title) {
        try { await ti("conv_rename", { id: conv_id, title }); return { success: true }; }
        catch (e) { return asFail(e); }
    }

    // Python save_conversation(conv_id)：后端已有 record.json 唯一真源，前端只是触发。
    // Rust 端历史在 chat 流程中已持久化，这里读取并原样写回（幂等）。
    const save_conversation = soft(async function (conv_id) {
        if (!conv_id) return { success: true };
        const rec = await ti("conv_get", { id: conv_id });
        if (rec) await ti("conv_save_record", { id: conv_id, record: rec });
        return { success: true };
    });

    // ------------------------------------------------------------
    // 7. 聊天流（chat_stream_v2）——见文件末尾事件桥
    // ------------------------------------------------------------
    // chat_stream_v2 与 chat_message_edit / chat_message_navigate 都由
    // chat_stream + 事件桥实现；这里只负责发起调用并等待完成。
    // Rust chat_stream 需要 messages 数组与 profile；本桥负责把「一条用户消息 +
    // 会话历史」组装成 messages。历史从 record.json 读取（switch_conversation）。
    function profileFromCfg(cfg) {
        const profiles = (cfg && cfg.model_profiles) || [];
        let active = profiles.find(p => p.id === (cfg && cfg.active_profile_id));
        if (!active && profiles.length) active = profiles[0];
        if (!active) {
            return {
                provider: (cfg && cfg.provider) || "deepseek",
                api_key: (cfg && cfg.api_key) || "",
                api_base: (cfg && cfg.api_base) || "",
                model_name: (cfg && cfg.model_name) || "deepseek-v4-flash",
                enable_search: !!(cfg && cfg.enable_search),
            };
        }
        return active;
    }

    async function buildMessagesForStream(session_id, user_content, skipLastTurn) {
        // 读历史 turns（不带 system）
        let turns = [];
        try {
            const rec = await ti("conv_get", { id: session_id });
            const rootTurns = (rec && rec.root && rec.root.turns) || [];
            turns = rootTurns.filter(t => t && t.role !== "system")
                .map(t => ({ role: t.role, content: chat_core_content(t) }));
            // 编辑重发时，后端已把被编辑的用户消息写为最后一条 turn；
            // 流式请求只需把它当作「新消息」追加一次，避免重复。
            if (skipLastTurn && turns.length && turns[turns.length - 1].role === "user") {
                turns = turns.slice(0, -1);
            }
        } catch (_) { /* 空会话 */ }
        const messages = [];
        for (const t of turns.slice(-40)) messages.push({ role: t.role, content: t.content });
        messages.push({ role: "user", content: user_content });
        return messages;
    }

    function chat_core_content(turn) {
        // turns 的 content 可能是 string 或 segments 数组
        const c = turn.content;
        if (typeof c === "string") return c;
        if (Array.isArray(c)) {
            return c.map(s => (s && s.content) || "").join("\n");
        }
        return String(c || "");
    }

    // submit_tool_approval / abort_chat 状态在 Rust 端 AppState；工具审批桥在事件桥里。
    async function submit_tool_approval(decision, remember, tool_name, request_id) {
        try { return await ti("tool_approval_respond", { decision: !!decision, remember: !!remember, tool_name: tool_name || "", request_id: request_id || "" }); }
        catch (e) { return asFail(e); }
    }

    const abort_chat = soft(async function (session_id) {
        // A stopped generation must not leave a stale approval dialog open.
        if (typeof hideToolApprovalModal === "function") hideToolApprovalModal();
        try { return await ti("chat_stop", {}); }
        catch (e) { return asFail(e); }
    });

    async function clear_chat_session(session_id) {
        try {
            // 清空 = 重置 turns/ui（保留 meta）
            const rec = await ti("conv_get", { id: session_id || "default" });
            if (rec && rec.root) {
                rec.root.turns = [];
                rec.root.ui = [];
                rec.root.siblings = {};
                rec.root.sibling_active = {};
                await ti("conv_save_record", { id: session_id || "default", record: rec });
            }
            return { success: true };
        } catch (e) { return asFail(e); }
    }

    async function compact_chat_session(session_id, limit) {
        try {
            return await ti("chat_compact_session", { session_id: session_id || "default", limit: num(limit, 0) });
        } catch (e) { return asFail(e); }
    }

    async function chat_message_edit(index, content, attachments, session_id, image_understand) {
        const sid = session_id || "default";
        try {
            const r = await ti("chat_message_edit_impl", {
                index: num(index, 0), content: content || "", attachments: attachments || [],
                session_id: sid, image_understand: image_understand || "model",
            });
            if (!r || r.success === false) return r;
            // Python 版在截断分支后由后端直接续写；Rust 后端只落盘分支快照，
            // 这里显式触发同一次流式请求（跳过已写入的最后一条 user turn）。
            const streamRes = await _runChatStream(sid, content || "", attachments || [], image_understand || "model", false, true);
            await _appendStreamTurns(sid, content || "", streamRes, true);
            const sib = {};
            (r.siblings || []).forEach(b => { sib[b.index] = { index: b.active, total: b.total }; });
            if (window.ShinyChatBridge && Object.keys(sib).length) window.ShinyChatBridge.sendSiblings(sib);
            if (typeof fetchTokenInfo === "function") fetchTokenInfo(sid);
            return { success: true, total: (r.siblings || [])[0]?.total || 1, active: (r.siblings || [])[0]?.active || 0 };
        } catch (e) { return asFail(e); }
    }

    async function chat_message_navigate(index, direction, session_id) {
        try {
            return await ti("chat_message_navigate_impl", {
                index: num(index, 0), direction: num(direction, 0),
                session_id: session_id || "default",
            });
        } catch (e) { return asFail(e); }
    }

    // ------------------------------------------------------------
    // 8. token / 压缩偏好
    // ------------------------------------------------------------
    const get_token_info = soft(async function (session_id) {
        return await ti("token_info", { session_id: session_id || "default" });
    });

    async function get_compact_prefs() {
        try {
            const cfg = await ti("config_get");
            return {
                success: true,
                auto_compact: cfg.auto_compact !== false,
                auto_compact_ratio: num(cfg.auto_compact_ratio, 0.8),
                context_window: num(cfg.context_window, 0),
            };
        } catch (e) { return asFail(e); }
    }

    async function save_compact_prefs(enabled, ratio, context_window) {
        try {
            let r = parseFloat(ratio);
            if (!Number.isFinite(r)) r = 0.8;
            if (!(r >= 0.5 && r <= 1.0)) r = Math.min(1.0, Math.max(0.5, r > 0 ? r : 0.8));
            let cw = Math.max(0, Math.trunc(parseFloat(context_window) || 0));
            await ti("config_set", { values: { auto_compact: !!enabled, auto_compact_ratio: r, context_window: cw } });
            return { success: true, auto_compact: !!enabled, auto_compact_ratio: r, context_window: cw };
        } catch (e) { return asFail(e); }
    }

    // ------------------------------------------------------------
    // 9. 工具注册表
    // ------------------------------------------------------------
    const get_tool_registry = soft(async function () {
        return await ti("tool_registry_get", {});
    });

    async function save_allowed_tools(allowed_tools) {
        try {
            await ti("tool_registry_save", { allowed: allowed_tools || [] });
            return { success: true };
        } catch (e) { return asFail(e); }
    }

    // ------------------------------------------------------------
    // 10. 自检
    // ------------------------------------------------------------
    /** 手动注册/移除 Power BI 外部工具入口（设置页）。 */
    async function register_pbitool() {
        try { return await ti("pbitool_register", {}); } catch (e) { return asFail(e); }
    }
    async function unregister_pbitool() {
        try { return await ti("pbitool_unregister", {}); } catch (e) { return asFail(e); }
    }

    async function run_self_check() {
        try {
            const r = await ti("util_self_check", {});
            // Rust 返回 {success, items:[{key,status,detail,hint?}]}；Python 形状
            // 是 {success, items:[{key,label,status,detail}]}——label 缺失时给默认标签。
            const LABELS = {
                config: "Config directory", webview2: "WebView2 runtime", local_lib: "Local library path",
                assets: "GUI assets", model: "Model service", runtime: "Runtime permissions",
                key: "Model key", assets_ok: "GUI assets",
            };
            const items = (r && (r.items || r.checks) || []);
            const norm = (Array.isArray(items) ? items : Object.entries(items).map(([k, v]) => Object.assign({ key: k }, typeof v === "object" ? v : { status: v })))
                .map(it => ({
                    key: it.key, label: it.label || it.name || LABELS[it.key] || it.key,
                    status: it.status || (it.pass === false ? "fail" : "ok"),
                    detail: it.detail || it.hint || it.value || "",
                }));
            return { success: true, items: norm };
        } catch (e) { return asFail(e); }
    }

    // ------------------------------------------------------------
    // 11. 同步与备份
    // ------------------------------------------------------------
    const sync_backup_status = soft(async function () {
        return await ti("sync_status", {});
    });

    async function sync_configure(kind, target, username, password, token, branch, path, passphrase,
        include_secrets, include_conversations, auto_enabled, auto_minutes, follow_server) {
        try {
            return await ti("sync_configure", {
                kind: kind || "", target: target || "", username: username || "", password: password || "",
                token: token || "", branch: branch || "", path: path || "", passphrase: passphrase || "",
                include_secrets: !!include_secrets, include_conversations: !!include_conversations,
                auto_enabled: !!auto_enabled, auto_minutes: num(auto_minutes, 0), follow_server: !!follow_server,
            });
        } catch (e) { return asFail(e); }
    }

    const sync_now = soft(async function (passphrase) {
        return await ti("sync_now", { passphrase: passphrase || "" });
    });
    const sync_upload = soft(async function (passphrase) {
        return await ti("sync_upload", { passphrase: passphrase || "" });
    });
    const sync_reset_state = soft(async function () {
        return await ti("sync_reset_state", {});
    });

    async function backup_export(passphrase, include_secrets, include_conversations) {
        try {
            const stamp = new Date();
            const pad = n => String(n).padStart(2, "0");
            const fname = "Nexus-" + stamp.getFullYear() + pad(stamp.getMonth() + 1) + pad(stamp.getDate())
                + "-" + pad(stamp.getHours()) + pad(stamp.getMinutes()) + pad(stamp.getSeconds()) + ".nexusbak";
            const d = await ti("plugin:dialog|save", { options: {
                title: "Export backup", defaultPath: fname,
                filters: [{ name: "Nexus Backup", extensions: ["nexusbak"] }],
            } });
            const path = Array.isArray(d) ? d[0] : d;
            if (!path) return { success: false, canceled: true };
            const r = await ti("backup_export", {
                path, passphrase: passphrase || "",
                include_secrets: !!include_secrets,
                include_conversations: !!include_conversations,
            });
            if (r && r.success === false) return r;
            return Object.assign({ success: true, path }, r || {});
        } catch (e) { return asFail(e); }
    }

    async function backup_import(_file_path, passphrase) {
        try {
            const d = await ti("plugin:dialog|open", { options: {
                multiple: false, directory: false,
                filters: [{ name: "Nexus Backup", extensions: ["nexusbak"] }],
            } });
            const path = Array.isArray(d) ? d[0] : d;
            if (!path) return { success: false, canceled: true };
            const r = await ti("backup_import", { path, passphrase: passphrase || "", include_secrets: true });
            if (r && r.success === false) return r;
            return Object.assign({ success: true, path }, r || {});
        } catch (e) { return asFail(e); }
    }

    async function backup_restore(name, passphrase) {
        try { return await ti("backup_restore", { path: name, passphrase: passphrase || "" }); }
        catch (e) { return asFail(e); }
    }

    async function backup_undo() {
        try { return await ti("backup_undo_impl", {}); }
        catch (e) { return asFail(e); }
    }

    async function backup_now(passphrase) {
        try { return await ti("backup_now", { passphrase: passphrase || "" }); }
        catch (e) { return asFail(e); }
    }

    async function backup_auto_config(enabled, hours, keep, directory) {
        try { return await ti("backup_auto_config_impl", { enabled, hours, keep, directory }); }
        catch (e) { return asFail(e); }
    }

    // ------------------------------------------------------------
    // 12. 远程内容（看板 / 文章 / 关于）
    // ------------------------------------------------------------
    const get_dashboard_config = soft(async function () {
        return await ti("remote_dashboard", {});
    });
    const get_dashboard_read_status = soft(async function () {
        return await ti("remote_dashboard_status", {});
    });
    async function mark_dashboard_read(i, t) {
        // updated_at 是日期字符串（如 "2026-03-15"），必须原样保存；
        // 旧实现用 num(t,0) 转成 0，导致字符串 > 数字比较恒为 false，NEW 永远消不掉。
        try { return await ti("remote_dashboard_mark", { id: String(i), ts: t === undefined || t === null ? "" : String(t) }); }
        catch (e) { return asFail(e); }
    }
    const get_articles = soft(async function () {
        return await ti("remote_articles", {});
    });
    const get_article_read_status = soft(async function () {
        return await ti("remote_article_status", {});
    });
    async function update_article_read_status(t) {
        try { return await ti("remote_article_mark", { ts: num(t, 0) }); }
        catch (e) { return asFail(e); }
    }
    const get_about_content = soft(async function () {
        return await ti("remote_about", {});
    });
    const get_about_read_version = soft(async function () {
        return await ti("remote_about_status", {});
    });
    async function mark_about_read(v) {
        try { return await ti("remote_about_mark", { version: num(v, 0) }); }
        catch (e) { return asFail(e); }
    }

    // ------------------------------------------------------------
    // 13. Agnes / 联网搜索
    // ------------------------------------------------------------
    const agnes_test = soft(async function (api_key) {
        if (api_key) await ti("config_set", { values: { agnes_api_key: api_key } });
        return await ti("agnes_test", {});
    });

    const test_web_search = soft(async function (query) {
        const r = await ti("web_test", { query: query || "" });
        // Python test_web_search 返回 {success, msg?}；Rust web_test 已对齐
        return r;
    });

    const mcp_exe_path = soft(async function () {
        return await ti("mcp_exe_path", {});
    });
    const mcp_token_get_or_create = soft(async function () {
        return await ti("mcp_token_get_or_create", {});
    });
    const mcp_token_regenerate = soft(async function () {
        return await ti("mcp_token_regenerate", {});
    });

    const agnes_chat = soft(async function (prompt, system) {
        return await ti("agnes_chat", { prompt: prompt || "", system: system || null });
    });
    const agnes_image = soft(async function (prompt, reference, size) {
        return await ti("agnes_image", { prompt: prompt || "", reference: reference || null, size: size || null });
    });
    const agnes_understand = soft(async function (image_url, question) {
        return await ti("agnes_understand", { image_url: image_url || "", question: question || null });
    });
    const agnes_understand_local = soft(async function (path, question) {
        return await ti("agnes_understand_local", { path: path || "", question: question || null });
    });

    // ------------------------------------------------------------
    // 14. 系统对话框 / 文件
    // ------------------------------------------------------------
    async function fp_parse(path, relative) {
        try { return await ti("fp_parse", { path: path, relative: relative }); }
        catch (e) { return { success: false, msg: asFail(e).msg }; }
    }

    async function fp_build(params) {
        try { return await ti("fp_build", { params: params }); }
        catch (e) { return asFail(e); }
    }

    async function fp_upsert(path, relative, param) {
        try { return await ti("fp_upsert", { path: path, relative: relative, param: param }); }
        catch (e) { return { success: false, msg: asFail(e).msg }; }
    }

    async function fp_delete(path, relative, name) {
        try { return await ti("fp_delete", { path: path, relative: relative, name: name }); }
        catch (e) { return { success: false, msg: asFail(e).msg }; }
    }

    async function fp_usage(path, relative, name) {
        try { return await ti("fp_usage", { path: path, relative: relative, name: name }); }
        catch (e) { return { success: false, msg: asFail(e).msg }; }
    }

    // fp_* 辅助函数复用公开桥方法；不能直接引用 const API（TDZ 会让调用方
    // 看到 “api is not defined”：API 在文件末尾才初始化）。
    function apiForInternal() {
        return (window.appBridge && window.appBridge.api) ? window.appBridge.api : null;
    }

    async function fp_project() {
        const api = apiForInternal();
        if (!api || typeof api.get_config !== 'function') {
            return { success: false, msg: "Backend API unavailable" };
        }
        const cfg = await api.get_config([], true);
        const values = (cfg && cfg.values) || cfg || {};
        if (values.pbip_experimental !== true) {
            return { success: false, msg: "PBIP is an experimental feature. Enable it in Settings first." };
        }
        const pbip = String(values.pbip_project_path || values.pbip_path || "").trim();
        if (!pbip) {
            return { success: false, msg: "Please select a PBIP project folder in Settings first." };
        }
        return { success: true, path: pbip, relative: "" };
    }

    async function fp_models() {
        const api = apiForInternal();
        if (!api || typeof api.list_models !== 'function') {
            return { success: false, msg: "Backend API unavailable" };
        }
        const r = await api.list_models();
        if (!r || !r.success) return { success: false, msg: (r && r.msg) || "No connected model" };
        const list = Array.isArray(r.data) ? r.data : [];
        const model = list[0];
        const name = typeof model === "string" ? model : (model && (model.name || model.database || model.id));
        if (!name) return { success: false, msg: "No connected model" };
        return { success: true, name: String(name) };
    }

    async function fp_parse_model() {
        const p = await fp_project();
        if (!p.success) return p;
        const r = await fp_parse(p.path, p.relative);
        if (!r || !r.success) return { success: false, msg: (r && r.msg) || "Failed to parse field parameters" };
        const params = Array.isArray(r.params) ? r.params : [];
        return { success: true, path: p.path, relative: p.relative, params: params };
    }

    async function list_field_parameters() {
        try {
            const m = await fp_parse_model();
            if (!m.success) return m;
            return { success: true, data: m.params.map(function (t) {
                return { name: t.name, tableName: t.name, items: t.values || [] };
            }) };
        } catch (e) { return asFail(e); }
    }

    async function get_field_parameter(name) {
        try {
            const m = await fp_parse_model();
            if (!m.success) return m;
            const t = m.params.find(function (p) { return p.name === name; }) || {};
            return { success: true, data: { name: name, items: t.values || [] } };
        } catch (e) { return asFail(e); }
    }

    async function get_field_parameter_candidates() {
        try {
            const api = apiForInternal();
            if (!api || typeof api.get_model_tree !== 'function') {
                return { success: false, msg: "Backend API unavailable" };
            }
            const r = await api.get_model_tree();
            if (!r || !r.success) return { success: false, msg: (r && r.msg) || "Failed to read model tree" };
            const root = r.data || r.tree || {};
            let tables = Array.isArray(root) ? root : (root.tables || root.children || []);
            const data = [];
            function addChildren(children, table) {
                (children || []).forEach(function (item) {
                    if (!item || !item.name) return;
                    const type = item.type === 'measure' || item.type === 'column' ? item.type : null;
                    if (type) data.push({ table: table, name: item.name, type: type });
                    // toTreeTables 把列和度量值放在 children 里；字段参数只需要这两类。
                });
            }
            function walk(nodes, tableFallback) {
                (nodes || []).forEach(function (t) {
                    const table = t.table || t.tableName || t.name || tableFallback || "";
                    addChildren(t.children, table);
                    if (t.children && Array.isArray(t.children)) {
                        walk(t.children.filter(c => c && Array.isArray(c.children)), table);
                    }
                });
            }
            walk(tables, "");
            return { success: true, data: data };
        } catch (e) { return asFail(e); }
    }

    async function create_field_parameter(name, items) { return upsert_field_parameter(name, items, false); }
    async function update_field_parameter(name, items) { return upsert_field_parameter(name, items, true); }

    async function upsert_field_parameter(name, items, editing) {
        try {
            const p = await fp_project();
            if (!p.success) return p;
            const values = (items || []).map(function (it) {
                return {
                    label: it.label || it.name,
                    table: it.table,
                    name: it.name,
                    expression: "NAMEOF('" + String(it.table || "").replace(/'/g, "''") + "'[" + String(it.name || "").replace(/]/g, "]]") + "])",
                };
            });
            const param = { name: name, values: values };
            const r = await fp_upsert(p.path, p.relative, param);
            if (!r || !r.success) return { success: false, msg: (r && r.msg) || "Failed to save field parameter" };
            return { success: true, msg: "Field parameter saved" };
        } catch (e) { return asFail(e); }
    }

    async function delete_field_parameter(name) {
        try {
            const p = await fp_project();
            if (!p.success) return p;
            return await fp_delete(p.path, p.relative, name);
        } catch (e) { return asFail(e); }
    }

async function browse_folder() {
        try {
            const d = await ti("plugin:dialog|open", { options: { directory: true, multiple: false, title: "Select folder" } });
            const p = Array.isArray(d) ? d[0] : d;
            if (!p) return { success: false, canceled: true, path: "", selected: "" };
            return { success: true, path: p, selected: p };
        } catch (e) { return asFail(e); }
    }

    async function select_save_path(ext) {
        try {
            const extName = String(ext || "txt").replace(/^\./, "").toUpperCase();
            const d = await ti("plugin:dialog|save", { options: {
                filters: [{ name: extName, extensions: [String(ext || "txt").replace(/^\./, "")] }],
            } });
            const p = Array.isArray(d) ? d[0] : d;
            if (!p) return { success: false, canceled: true };
            return { success: true, path: p };
        } catch (e) { return asFail(e); }
    }

    async function open_file(path) {
        try { return await ti("util_open_file", { path }); }
        catch (e) { return asFail(e); }
    }

    async function save_text_file(content, path) {
        try { return await ti("util_save_text", { path, content: content == null ? "" : String(content) }); }
        catch (e) { return asFail(e); }
    }

    async function open_external_url(url) {
        try {
            if (!/^https?:\/\//.test(String(url || ""))) return { success: false, error: "仅支持 http/https 链接" };
            await ti("util_open_url", { url });
            return { success: true };
        } catch (e) { return asFail(e); }
    }

    // ------------------------------------------------------------
    // 15. 杂项
    // ------------------------------------------------------------
    async function reset_chat_clients() {
        // Rust 端 chat_clients 缓存由 config_set 后自动失效；此调用保留兼容。
        return { success: true };
    }

    async function log_js_error(message, source, lineno, colno, error, level) {
        try {
            await ti("log_write", {
                level: level === "warn" || level === "info" ? level : "error",
                module: "js.exception",
                message: String(message || ""),
                fields: { source: String(source || ""), line: lineno, col: colno, error: String(error || "") },
            });
        } catch (_) { /* 日志失败静默 */ }
        return { success: true };
    }

    async function log_js_diagnostic(message, fields, level) {
        try {
            await ti("log_write", {
                level: level === "warn" || level === "info" ? level : "debug",
                module: "js.diagnostic",
                message: String(message || ""),
                fields: fields && typeof fields === "object" ? fields : {},
            });
        } catch (_) { /* 日志失败静默 */ }
        return { success: true };
    }

    async function get_static_resource(filename) {
        try {
            // Tauri 前端资源与 index.html 同源，直接相对路径取
            const resp = await fetch(filename);
            if (!resp.ok) return { success: false, msg: "File not found: " + filename };
            const data = await resp.arrayBuffer();
            let binary = "";
            const bytes = new Uint8Array(data);
            const chunk = 0x8000;
            for (let i = 0; i < bytes.length; i += chunk) {
                binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
            }
            return { success: true, data: window.btoa(binary), size: bytes.length };
        } catch (e) { return asFail(e); }
    }

    // ============================================================
    // 16. Tauri 事件 → 前端回调桥
    // ============================================================
    // Python 版 evaluate_js 推送 → Rust 版 app.emit("chat-delta"/"chat-done"/...)
    // chat_stream_v2 的完整实现：发起 invoke，再把事件转成 ShinyChatBridge 调用。
    let _streamSeq = 0;
    let _activeStreams = new Map(); // conv_id -> {generation, aborted}
    let _streamSegments = [];       // 当前流的结构化段（thinking / tool_* / markdown），写回历史用

    async function _runChatStream(sessionId, userContent, attachments, imageUnderstand, enableSearch, skipLastTurn) {
        const cfg = await get_config();
        const profile = profileFromCfg(cfg);
        const messages = await buildMessagesForStream(sessionId, userContent, skipLastTurn);
        // Attach images to the final user message. Python's api.py converts
        // attachments to OpenAI content parts before calling chat_stream; the
        // Rust chat_stream takes plain messages, so the bridge must do it here.
        // imageUnderstand === "agnes" (Python semantics): images are analyzed by
        // Agnes first and the description text is injected instead of raw pixels,
        // so vision-less models can still "see" the picture.
        if (attachments && attachments.length) {
            try {
                const parts = [];
                let text = userContent || "";
                for (const att of attachments) {
                    const isImage = String(att && att.mime || "").startsWith("image/");
                    if (isImage && imageUnderstand === "agnes") {
                        try {
                            const desc = await ti("agnes_understand", {
                                image_url: att.data_url || "",
                                question: null,
                            });
                            const d = typeof desc === "string" ? desc : (desc && desc.content) || "";
                            if (d) {
                                text += "\n\n[Image analysis (" + (att.name || "image") + ")]\n" + d;
                                continue;
                            }
                        } catch (e) {
                            console.warn("Agnes image understanding failed, falling back to raw image:", e);
                        }
                    }
                    const part = await ti("chat_attachment_content", { attachment: att });
                    if (part) parts.push(part);
                }
                parts.unshift({ type: "text", text: text });
                if (messages.length) messages[messages.length - 1].content = parts;
            } catch (e) { console.warn("Attachment conversion failed:", e); }
        }
        const convId = sessionId || "default";
        const gen = ++_streamSeq;
        _activeStreams.set(convId, { generation: gen, aborted: false });
        _streamSegments = [];

        // 用户气泡 + cancel 按钮状态（与 Python evaluate_js 顺序一致）
        if (window.ShinyChatBridge) window.ShinyChatBridge.updateCancel(true);

        try {
            const res = await ti("chat_stream", {
                messages, profile, conv_id: convId,
            });
            if (res && Array.isArray(res.segments)) _streamSegments = res.segments;
            // chat-delta 事件在等待期间已被事件桥转发；这里负责善后。
            if (_activeStreams.get(convId) && _activeStreams.get(convId).generation === gen) {
                _activeStreams.delete(convId);
            }
            if (window.ShinyChatBridge) {
                window.ShinyChatBridge.finishStream();
                window.ShinyChatBridge.updateCancel(false);
            }
            return res;
        } catch (e) {
            const st = _activeStreams.get(convId);
            if (st && st.generation === gen) {
                _activeStreams.delete(convId);
            }
            if (window.ShinyChatBridge) {
                window.ShinyChatBridge.finishStream();
                window.ShinyChatBridge.updateCancel(false);
            }
            return { success: false, msg: String(e && e.message || e), code: "network" };
        }
    }

    // 事件监听：chat-delta → ShinyChatBridge.sendChunk
    function listenEvent(event, handler) {
        const internals = IN();
        if (internals.invoke) {
            // Tauri v2 事件监听：通过 event plugin 的 invoke
            internals.invoke("plugin:event|listen", {
                event, target: { kind: "Any" }, handler: convertHandler(handler),
            }).catch(() => {});
        }
    }
    let _handlerSeq = 0;
    const _handlers = {};
    function convertHandler(h) {
        const id = "h" + (++_handlerSeq);
        _handlers[id] = h;
        return id;
    }

    // Tauri v2 的 plugin:event|listen 需要注册回调通道；简化方案：用 window.__TAURI__.event.listen
    function setupEventBridge() {
        const ev = (window.__TAURI__ && window.__TAURI__.event) || null;
        if (ev && ev.listen) {
            ev.listen("chat-delta", e => {
                const p = e.payload || {};
                // Python 桥接允许空 chunk（content == null 才跳过）：空串用于「先开流」，
                // 让工具块能走 block_insert 内联进当前助手消息。
                if (window.ShinyChatBridge && p.content !== undefined && p.content !== null) {
                    // 与 Python 一致：工具段走结构化卡片，文本段走 markdown chunk。
                    if (p.content_type === "tool_request" || p.content_type === "tool_result") {
                        window.ShinyChatBridge.sendToolBlock(p.content);
                    } else {
                        window.ShinyChatBridge.sendChunk(p.content, p.content_type || "markdown");
                    }
                }
            });
            ev.listen("chat-done", e => {
                const p = e.payload || {};
                const st = _activeStreams.get(p.conv_id);
                if (st) _activeStreams.delete(p.conv_id);
                // 兜底：后端已发 chat-done 时必须收流，避免工具轮询期间输入框一直转圈。
                if (window.ShinyChatBridge) {
                    try { window.ShinyChatBridge.finishStream(); } catch (err) {}
                    try { window.ShinyChatBridge.updateCancel(false); } catch (err) {}
                }
            });
            ev.listen("chat-tool-approval-required", e => {
                const p = e.payload || {};
                if (typeof showToolApprovalModal === "function") {
                    showToolApprovalModal(
                        p.tool_name || "tool",
                        p.args_b64 || "",
                        "",
                        p.request_id || "",
                    );
                }
            });
            ev.listen("chat-tool-block", e => {
                const p = e.payload || {};
                if (p.block && window.ShinyChatBridge) {
                    window.ShinyChatBridge.sendToolBlock(JSON.stringify(p.block));
                }
            });
            ev.listen("chat-siblings", e => {
                const p = e.payload || {};
                const data = {};
                (p.siblings || []).forEach(b => {
                    data[b.index] = { index: b.active, total: b.total };
                });
                if (window.ShinyChatBridge && Object.keys(data).length) {
                    window.ShinyChatBridge.sendSiblings(data);
                }
            });
            ev.listen("chat-reload-conversation", e => {
                const p = e.payload || {};
                if (typeof loadConversation === "function") loadConversation(p.conv_id || "default");
                if (typeof refreshHistoryDrawer === "function") refreshHistoryDrawer();
            });
            ev.listen("chat-edit-prefix", e => {
                const p = e.payload || {};
                const bridge = window.ShinyChatBridge;
                if (!bridge) return;
                // Python _replay_ui_prefix：拦截新流的前几条 user 消息，不重复渲染
                // 被编辑的那条（chat_stream_v2 会作为新一轮自身发送一次）。
                bridge.clearMessages(true);
                (p.ui || []).forEach(m => {
                    if (m.role === "user") {
                        if (typeof nexusBuildUserDisplayContent === "function") {
                            bridge.sendUserMessage(nexusBuildUserDisplayContent(m));
                        } else {
                            bridge.sendUserMessage(m.content || "");
                        }
                    } else if (m.role === "system") {
                        bridge.sendMessage("assistant", m.content || "", "markdown");
                    } else {
                        bridge.sendMessage("assistant", m.content || "", "markdown");
                    }
                });
            });
            ev.listen("chat-auto-title", e => {
                const p = e.payload || {};
                // 后端已把标题落盘 record.json；前端只更新本地状态与历史抽屉。
                if (p.conv_id && p.title && typeof window._nexus_autoTitle === "function") {
                    window._nexus_autoTitle(p.conv_id, p.title);
                }
            });
            ev.listen("chat-compact-progress", e => {
                const p = e.payload || {};
                if (typeof updateCompactProgress === "function") updateCompactProgress(p);
            });
            ev.listen("nexus:tray-navigate", e => {
                const page = String(e.payload || "");
                if (page === "__status__") {
                    if (typeof window.nexusShowStatus === "function") window.nexusShowStatus();
                } else if (page && typeof window.showPage === "function") {
                    window.showPage(page);
                }
            });
        }
    }

    // ---------- 17. 应用内自更新（GitHub Release） ----------
    async function updater_check() {
        try { return await ti("updater_check"); }
        catch (e) { return { success: false, msg: asFail(e).msg }; }
    }
    async function updater_install(asset_name) {
        try { return await ti("updater_install", { asset_name: asset_name || "" }); }
        catch (e) { return { success: false, msg: asFail(e).msg }; }
    }
    async function updater_launch_installer(path) {
        try { return await ti("updater_launch_installer", { path: path || "" }); }
        catch (e) { return { success: false, msg: asFail(e).msg }; }
    }
    async function app_info() {
        try { return await ti("app_info"); }
        catch (e) { return { success: false, msg: asFail(e).msg }; }
    }
    async function app_exit() {
        try { return await ti("app_exit"); }
        catch (e) { return { success: false, msg: asFail(e).msg }; }
    }

    // ============================================================
    // 18. 组装 window.appBridge
    // ============================================================
    // 云端 Power BI 报表（世纪互联 / 国际版）
    async function cloudLogin(args) {
        const a = args || {};
        return await ti("cloud_login", {
            cloud: a.cloud || "global",
            username: a.username || "",
            password: a.password || "",
            tenant: a.tenant || "",
            client_id: a.clientId || a.client_id || "",
            client_secret: a.clientSecret || a.client_secret || "",
            remember: !!a.remember,
        });
    }
    async function cloudStatus() { return await ti("cloud_status", {}); }
    async function cloudLogout() { return await ti("cloud_logout", {}); }
    async function cloudGetRemembered() { return await ti("cloud_get_remembered", {}); }
    async function cloudListRemembered() { return await ti("cloud_list_remembered", {}); }
    async function cloudUseRemembered(args) {
        const a = args || {};
        return await ti("cloud_use_remembered", {
            cloud: a.cloud || "",
            username: a.username || "",
        });
    }
    async function cloudDeleteRemembered(args) {
        const a = args || {};
        return await ti("cloud_delete_remembered", {
            cloud: a.cloud || "",
            username: a.username || "",
        });
    }
    async function cloudClearRemembered() { return await ti("cloud_clear_remembered", {}); }
    async function cloudListWorkspaces() { return await ti("cloud_list_workspaces", {}); }
    async function cloudListReports(args) {
        const a = args || {};
        return await ti("cloud_list_reports", {
            workspace_id: a.workspaceId !== undefined ? a.workspaceId : (a.workspace_id || ""),
        });
    }
    async function cloudOpenReport(args) {
        const a = args || {};
        return await ti("cloud_open_report", {
            workspace_id: a.workspaceId !== undefined ? a.workspaceId : (a.workspace_id || ""),
            report_id: a.reportId || a.report_id || "",
            rls_roles: a.rlsRoles !== undefined ? a.rlsRoles : (a.rls_roles || ""),
        });
    }
    async function cloudAiChat(args) {
        const a = args || {};
        const toolResults = a.toolResults !== undefined ? a.toolResults : a.tool_results;
        return await ti("cloud_ai_chat", {
            messages: a.messages || [],
            context: a.context || "",
            profile_id: a.profileId !== undefined ? a.profileId : (a.profile_id || ""),
            tool_results: Array.isArray(toolResults) ? toolResults : [],
            stream: !!a.stream,
            request_id: a.requestId !== undefined ? a.requestId : (a.request_id || ""),
        });
    }

    async function cloudQueryDax(args) {
        const a = args || {};
        return await ti("cloud_query_dax", {
            workspace_id: a.workspaceId !== undefined ? a.workspaceId : (a.workspace_id || ""),
            dataset_id: a.datasetId !== undefined ? a.datasetId : (a.dataset_id || ""),
            dax: a.dax || "",
        });
    }
    async function cloudModelSchema(args) {
        const a = args || {};
        return await ti("cloud_model_schema", {
            workspace_id: a.workspaceId !== undefined ? a.workspaceId : (a.workspace_id || ""),
            dataset_id: a.datasetId !== undefined ? a.datasetId : (a.dataset_id || ""),
            table: a.table || "",
            lang: a.lang || (typeof window.I18n === "object" && window.I18n && typeof window.I18n.getLang === "function" ? window.I18n.getLang() : "zh"),
        });
    }

    async function dax_list_functions(args) {
        const a = args || {};
        return await ti("dax_list_functions", {
            group: a.group || "",
            query: a.query || "",
            limit: num(a.limit, 600),
            lang: a.lang || "",
        });
    }

    async function dax_categories(args) {
        const a = args || {};
        return await ti("dax_categories", { lang: a.lang || "" });
    }

    const API = {
        // config
        get_config, save_config,
        get_model_profiles, save_model_profile, delete_model_profile, set_active_profile,
        get_msg_platforms, save_msg_platform, delete_msg_platform, set_msg_platform_enabled, msg_send,
        get_providers, list_models, validate_provider,
        // dax reference
        dax_list_functions, dax_categories,
        // cloud power bi reports
        cloudLogin, cloudStatus, cloudLogout, cloudGetRemembered, cloudListRemembered,
        cloudUseRemembered, cloudDeleteRemembered, cloudClearRemembered,
        cloudListWorkspaces, cloudListReports, cloudOpenReport, cloudAiChat,
        cloudQueryDax, cloudModelSchema,
        // pbi
        dotnet_status, scan_ports, connect_pbi, set_current_pbi_name, get_model_tree,
        update_model_item, add_measure, delete_measure, batch_delete_measures,
        set_measures_folder, batch_replace,
        bpa_scan, bpa_apply_fix,
        get_measure_lineage, get_all_measures_lineage, get_measures_lineage, get_measure_dependents,
        get_column_lineage, get_table_lineage,
        add_last_refresh, execute_dax_query, get_column_values,
        format_dax_code, batch_format, update_holidays, create_date_table, generate_time_intelligence,
        // store / lib
        get_store_data, get_package_detail, install_package, install_batch,
        get_library_functions, get_local_function_code, save_local_function,
        delete_local_function, validate_local_function, save_local, delete_local,
        get_local_package_meta, update_local_package_meta, import_local_package, export_local_package,
        // conversations
        get_chat_sessions, get_conversation_list, switch_conversation, create_conversation,
        delete_conversation, delete_chat_session, rename_conversation, save_conversation,
        // chat
        chat_stream_v2, chat_message_edit, chat_message_navigate, submit_tool_approval,
        abort_chat, clear_chat_session, compact_chat_session, reset_chat_clients,
        // prefs / token
        get_compact_prefs, save_compact_prefs, get_token_info,
        // tools / selfcheck
        get_tool_registry, save_allowed_tools, run_self_check,
        register_pbitool, unregister_pbitool,
        // sync / backup
        sync_backup_status, sync_configure, sync_now, sync_upload, sync_reset_state,
        backup_export, backup_import, backup_restore, backup_undo, backup_now, backup_auto_config,
        // remote
        get_dashboard_config, get_dashboard_read_status, mark_dashboard_read,
        get_articles, get_article_read_status, update_article_read_status,
        get_about_content, get_about_read_version, mark_about_read,
        // agnes / web
        agnes_test, test_web_search,
        agnes_chat, agnes_image, agnes_understand, agnes_understand_local,
        // dialogs / files
        browse_folder, select_save_path, open_file, save_text_file, open_external_url,
        fp_parse, fp_build, fp_upsert, fp_delete, fp_usage, fp_project, fp_models,
        list_field_parameters, get_field_parameter, get_field_parameter_candidates,
        create_field_parameter, update_field_parameter, delete_field_parameter,
        // updater
        updater_check, updater_install, updater_launch_installer, app_info, app_exit,
        // misc
        log_js_error, log_js_diagnostic, get_static_resource, mcp_exe_path,
        mcp_token_get_or_create, mcp_token_regenerate,
    };

    // 把一次流式结果写回 record.json（Rust chat_stream 本身只返回文本，不落盘）。
    // skipLastTurn=true 表示最后一条 user turn 已在编辑分支时写入，只补 assistant。
    async function _appendStreamTurns(sessionId, userContent, res, skipLastTurn) {
        if (!res || res.success === false) return;
        try {
            const rec = (await ti("conv_get", { id: sessionId })) || {};
            // 默认会话等尚未创建 record.json 的会话此前会被直接 return，导致整轮对话不落盘。
            // 补出空 record 后由 conv_save_record 统一创建（目录名即权威 id）。
            if (!rec.meta || typeof rec.meta !== "object") {
                rec.meta = { id: sessionId, title: "新对话" };
            }
            if (!rec.root || typeof rec.root !== "object") {
                rec.root = { turns: [], ui: [], siblings: {}, sibling_active: {} };
            }
            const root = rec.root;
            if (!skipLastTurn) {
                root.turns = (root.turns || []).concat([{ role: "user", content: userContent || "" }]);
                root.ui = (root.ui || []).concat([{ role: "user", content: userContent || "" }]);
            }
            const assistant = { role: "assistant", content: res.content || "", segments: _streamSegments.slice() };
            root.turns = (root.turns || []).concat([{ role: "assistant", content: res.content || "" }]);
            root.ui = (root.ui || []).concat([assistant]);
            await ti("conv_save_record", { id: sessionId, record: rec });
        } catch (_) {}
    }

    // 在真正发请求前按 Python 语义判定一次自动压缩；命中则压缩并把
    // auto_compact payload 随本次响应返回给前端重铺历史。
    async function _maybeAutoCompact(sessionId, userContent) {
        try {
            const cfg = await get_config();
            if (cfg.auto_compact === false) return null;
            const limit = num(cfg.context_window, 0);
            if (limit <= 0) return null;
            const prefs = await get_compact_prefs();
            const ratio = prefs.auto_compact_ratio || 0.8;
            const rec = await ti("conv_get", { id: sessionId });
            if (!rec || !rec.root) return null;
            const turns = rec.root.turns || [];
            const est = (await ti("token_info", { session_id: sessionId })).contextTokens || 0;
            const should = await ti("chat_should_auto_compact", {
                record: rec, context_limit: limit, ratio: ratio, est_tokens: num(est, 0) + Math.ceil(userContent.length / 2),
            });
            if (!should) return null;
            const r = await compact_chat_session(sessionId, limit);
            if (!r || r.success === false || !(r.compacted_turns > 0)) return null;
            return r.auto_compact || null;
        } catch (_) { return null; }
    }

    // chat_stream_v2 在 _runChatStream 上加历史写回与自动压缩钩子
    async function chat_stream_v2(user_msg, session_id, enable_search, attachments_json, image_understand) {
        let attachments = [];
        if (attachments_json) {
            try { attachments = typeof attachments_json === "string" ? JSON.parse(attachments_json) : attachments_json; } catch (_) {}
        }
        const sid = session_id || "default";
        const autoCompact = await _maybeAutoCompact(sid, user_msg || "");
        const res = await _runChatStream(sid, user_msg || "", attachments, image_understand || "model", !!enable_search);
        await _appendStreamTurns(sid, user_msg || "", res, false);
        // 首条消息成功后由后端 AI 生成会话标题（Python evaluate_js 同款行为）。
        // 后端判定触发条件（首条 / 非斜杠命令 / 标题仍为默认值），失败静默；
        // fire-and-forget，不阻塞本轮响应返回。
        if (res && res.success !== false && (res.content || _streamSegments.length)) {
            ti("conv_auto_title", {
                conv_id: sid,
                user_msg: user_msg || "",
                assistant_content: (res && res.content) || "",
            }).catch(() => {});
        }
        // Python 返回形状：{"success": true, "segments_count": N}；前端 chat.js
        // 依赖 segments_count 判断「成功但空响应」。Rust 只返回 full content，
        // 这里用是否产生过 chat-delta 推断段数。
        const content = (res && res.content) || "";
        if (autoCompact) {
            if (typeof updateCompactProgress === "function") {
                updateCompactProgress({
                    stage: "done",
                    text: "Context compacted automatically (kept " + (autoCompact.kept_turns || 0) + " turns)",
                });
            }
            return { success: true, auto_compact: autoCompact, segments_count: 1 };
        }
        if (res && res.success === false) return res;
        if (!content) {
            return {
                success: false, empty: true, code: "empty",
                msg: "The model returned nothing (empty response or filtered content). Retry, or switch model/endpoint.",
            };
        }
        return { success: true, segments_count: _streamSegments.length || 1, segments: _streamSegments };
    }

    Object.assign(API, { chat_stream_v2 });

    // 暴露 appBridge 兼容对象
    window.appBridge = {
        api: API,
    };

    // appBridgeready 事件：Tauri 环境下 DOMContentLoaded 即就绪
    function ready() {
        try { window.dispatchEvent(new Event("appBridgeready")); } catch (_) {}
    }
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => setTimeout(ready, 0));
    } else {
        setTimeout(ready, 0);
    }

    setupEventBridge();
})();
