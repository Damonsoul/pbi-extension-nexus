/* cloud.js — 云端 Power BI 报表页：登录（世纪互联 / 国际版）、工作区/报表浏览、嵌入与右侧 AI 副驾驶 */
(function () {
    "use strict";

    const GLOBAL_CLIENT_ID = "81262f9e-b732-4e88-b2ae-b76c57c1b94c";
    const AI_PANEL_WIDTH = 450;

    const state = {
        cloud: "china",
        loggedIn: false,
        username: "",
        workspaces: [],
        reports: [],
        selectedWorkspaceId: "me",
        selectedWorkspaceName: "",
        chinaClientId: "",
        currentReport: null,
        embed: null,
        syncTimer: null,
        refreshTimer: null,
        context: "",
        chat: [],
        busy: false,
        aiOpen: true,
    };

    function api() {
        return (window.appBridge && window.appBridge.api) || {};
    }
    function $(id) { return document.getElementById(id); }
    function esc(s) {
        return String(s == null ? "" : s)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }
    function t(key, fallback) {
        if (typeof window.nexusT === "function") {
            const v = window.nexusT(key);
            if (v && v !== key) return v;
        }
        return fallback || key;
    }
    function errText(e) {
        if (typeof e === "string") return e;
        return (e && (e.msg || e.message)) || String(e || "Unknown error");
    }
    function showView(name) {
        ["login", "browse", "report"].forEach(function (v) {
            const el = $("cloud-" + v + "-view");
            if (el) el.classList.toggle("d-none", v !== name);
        });
    }

    // ---- 登录 ----
    function cloudSelectCloud(cloud) {
        const next = cloud === "global" ? "global" : "china";
        const cid = $("cloud-client-id");
        if (cid) {
            // 记住当前世纪互联的客户端 ID，切回世纪互联时恢复；国际版固定使用公共客户端 ID
            if (state.cloud === "china" && cid.value.trim()) state.chinaClientId = cid.value.trim();
            cid.value = next === "global" ? GLOBAL_CLIENT_ID : (state.chinaClientId || "");
        }
        state.cloud = next;
        const china = $("cloud-tab-china");
        const global = $("cloud-tab-global");
        if (china) china.classList.toggle("active", state.cloud === "china");
        if (global) global.classList.toggle("active", state.cloud === "global");
        const hint = $("cloud-client-hint");
        if (hint) {
            hint.textContent = state.cloud === "china"
                ? "世纪互联需要在 21Vianet 租户中注册应用并填写其客户端 ID；国际版已预填公共客户端 ID。"
                : "国际版已预填公共客户端 ID；如遇 MFA / 条件访问，ROPC 不支持，请改用支持交互式登录的应用。";
        }
        const info = $("cloud-login-info");
        if (info) info.textContent = state.cloud === "china"
            ? "世纪互联端点：login.chinacloudapi.cn / api.powerbi.cn"
            : "国际版端点：login.microsoftonline.com / api.powerbi.com";
    }

    function cloudToggleAdvanced() {
        const el = $("cloud-advanced");
        if (el) el.classList.toggle("d-none");
    }

    async function cloudInitPage() {
        cloudSelectCloud(state.cloud);
        try {
            const cfg = await api().get_config();
            if (cfg && window.appBridge) {
                if (cfg.cloud_last_cloud === "china" && cfg.cloud_last_client_id) state.chinaClientId = cfg.cloud_last_client_id;
                if (cfg.cloud_last_cloud) cloudSelectCloud(cfg.cloud_last_cloud);
                const u = $("cloud-username");
                if (u && !u.value) u.value = cfg.cloud_last_username || "";
                const ten = $("cloud-tenant");
                if (ten && !ten.value) ten.value = cfg.cloud_last_tenant || "organizations";
                const cid = $("cloud-client-id");
                if (cid && !cid.value) cid.value = cfg.cloud_last_client_id || (state.cloud === "global" ? GLOBAL_CLIENT_ID : "");
            }
        } catch (_) {}
        try {
            const st = await api().cloudStatus();
            if (st && st.logged_in) {
                state.loggedIn = true;
                state.cloud = st.cloud || "global";
                state.username = st.username || "";
                cloudSelectCloud(state.cloud);
                showView("browse");
                cloudLoadWorkspaces();
                return;
            }
        } catch (_) {}
        showView("login");
    }

    async function cloudDoLogin() {
        const btn = $("cloud-login-btn");
        const err = $("cloud-login-error");
        if (err) { err.classList.add("d-none"); err.textContent = ""; }
        const username = ($("cloud-username") && $("cloud-username").value.trim()) || "";
        const cloudPw = ($("cloud-password") && $("cloud-password").value) || "";
        const tenant = ($("cloud-tenant") && $("cloud-tenant").value.trim()) || "organizations";
        const clientId = ($("cloud-client-id") && $("cloud-client-id").value.trim()) || "";
        const clientSecret = ($("cloud-client-secret") && $("cloud-client-secret").value.trim()) || "";
        if (!username || !cloudPw) {
            if (err) { err.textContent = t("请输入账号和密码", "Please enter account and password"); err.classList.remove("d-none"); }
            return;
        }
        if (btn) { btn.disabled = true; btn.textContent = t("登录中...", "Signing in..."); }
        try {
            const res = await api().cloudLogin({
                cloud: state.cloud, username: username, password: cloudPw,
                tenant: tenant, clientId: clientId, clientSecret: clientSecret,
            });
            state.loggedIn = true;
            state.username = (res && res.username) || username;
            const pw = $("cloud-password");
            if (pw) pw.value = "";
            const sec = $("cloud-client-secret");
            if (sec) sec.value = "";
            showView("browse");
            await cloudLoadWorkspaces();
        } catch (e) {
            if (err) { err.textContent = errText(e); err.classList.remove("d-none"); }
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = t("Sign in", "Sign in"); }
        }
    }

    async function cloudDoLogout() {
        cloudStopTimers();
        cloudResetEmbed();
        try { await api().cloudLogout(); } catch (_) {}
        state.loggedIn = false;
        state.currentReport = null;
        state.chat = [];
        showView("login");
    }

    // ---- 工作区 / 报表 ----
    function setUserBar() {
        const u = $("cloud-user-label");
        if (u) u.textContent = state.username;
        const b = $("cloud-env-badge");
        if (b) b.textContent = state.cloud === "china" ? "世纪互联" : "Global";
    }

    async function cloudLoadWorkspaces() {
        setUserBar();
        const list = $("cloud-ws-list");
        if (list) list.innerHTML = '<div class="cloud-empty">' + esc(t("加载中...", "Loading...")) + '</div>';
        try {
            const res = await api().cloudListWorkspaces();
            state.workspaces = (res && res.workspaces) || [];
            cloudRenderWorkspaces();
            const first = state.workspaces[0] || { id: "me", name: "我的工作区" };
            await cloudSelectWorkspace(first.id, first.name);
        } catch (e) {
            if (list) list.innerHTML = '<div class="cloud-empty">' + esc(errText(e)) + '</div>';
        }
    }

    function cloudFilterWorkspaces() {
        const q = (($("cloud-ws-search") && $("cloud-ws-search").value) || "").trim().toLowerCase();
        cloudRenderWorkspaces(q);
    }

    function cloudRenderWorkspaces(filter) {
        const list = $("cloud-ws-list");
        if (!list) return;
        const items = state.workspaces.filter(function (w) {
            return !filter || String(w.name || "").toLowerCase().indexOf(filter) >= 0;
        });
        if (!items.length) {
            list.innerHTML = '<div class="cloud-empty">' + esc(t("无匹配工作区", "No workspaces")) + '</div>';
            return;
        }
        list.innerHTML = items.map(function (w) {
            const id = w.id || "me";
            const active = id === state.selectedWorkspaceId ? " active" : "";
            const name = id === "me" ? (t("我的工作区", "My Workspace")) : (w.name || id);
            return '<button type="button" class="cloud-item' + active + '" data-ws-id="' + esc(id) + '" data-ws-name="' + esc(name) + '" onclick="cloudSelectWorkspace(this.dataset.wsId, this.dataset.wsName)">' +
                '<span class="cloud-item-name">' + esc(name) + '</span>' +
                '<span class="cloud-item-meta">' + esc(w.type || (id === "me" ? "Personal" : "")) + '</span></button>';
        }).join("");
    }

    async function cloudSelectWorkspace(workspaceId, workspaceName) {
        state.selectedWorkspaceId = workspaceId || "me";
        state.selectedWorkspaceName = workspaceName || t("我的工作区", "My Workspace");
        cloudRenderWorkspaces();
        const title = $("cloud-reports-title");
        if (title) title.textContent = state.selectedWorkspaceName + " · " + t("Reports", "Reports");
        const list = $("cloud-reports-list");
        if (list) list.innerHTML = '<div class="cloud-empty">' + esc(t("加载中...", "Loading...")) + '</div>';
        try {
            const res = await api().cloudListReports({ workspaceId: state.selectedWorkspaceId });
            state.reports = (res && res.reports) || [];
            const count = $("cloud-reports-count");
            if (count) count.textContent = state.reports.length + "";
            if (!list) return;
            if (!state.reports.length) {
                list.innerHTML = '<div class="cloud-empty">' + esc(t("该工作区暂无报表", "No reports in this workspace")) + '</div>';
                return;
            }
            list.innerHTML = state.reports.map(function (r, i) {
                return '<button type="button" class="cloud-item" data-idx="' + i + '" onclick="cloudOpenReportByIndex(' + i + ')">' +
                    '<span class="cloud-item-name">' + esc(r.name || r.id) +
                    (r.reportType ? '<span class="cloud-badge-type">' + esc(r.reportType) + '</span>' : '') + '</span>' +
                    '<span class="cloud-item-meta">' + esc(r.id) + '</span></button>';
            }).join("");
        } catch (e) {
            if (list) list.innerHTML = '<div class="cloud-empty">' + esc(errText(e)) + '</div>';
        }
    }

    async function cloudRefresh() {
        await cloudLoadWorkspaces();
    }

    function cloudBackToBrowse() {
        cloudStopTimers();
        cloudResetEmbed();
        state.currentReport = null;
        state.chat = [];
        showView("browse");
        cloudLoadWorkspaces();
    }

    // ---- 报表嵌入 + 上下文同步 ----
    function cloudResetEmbed() {
        try {
            if (state.embed && typeof state.embed.destroy === "function") state.embed.destroy();
            else if (window.powerbi && typeof window.powerbi.reset === "function") {
                const el = $("cloud-report-embed");
                if (el) window.powerbi.reset(el);
            }
        } catch (_) {}
        state.embed = null;
    }

    async function cloudOpenReportByIndex(idx) {
        const r = state.reports[idx];
        if (!r) return;
        await cloudOpenReport(state.selectedWorkspaceId, r.id, r.name);
    }

    async function cloudOpenReport(workspaceId, reportId, reportName) {
        cloudStopTimers();
        cloudResetEmbed();
        const loading = $("cloud-report-loading");
        if (loading) loading.classList.remove("d-none");
        showView("report");
        const nameEl = $("cloud-report-name");
        const wsEl = $("cloud-report-ws");
        if (nameEl) nameEl.textContent = reportName || reportId;
        if (wsEl) wsEl.textContent = state.selectedWorkspaceName;
        state.chat = [];
        state.context = "";
        cloudRenderChat();
        cloudSetAiOpen(true);
        try {
            const info = await api().cloudOpenReport({ workspaceId: workspaceId, reportId: reportId });
            state.currentReport = info;
            if (nameEl) nameEl.textContent = info.reportName || reportName || reportId;
            if (wsEl) wsEl.textContent = info.workspaceName || state.selectedWorkspaceName;
            cloudEmbedReport(info);
            // 令牌到期前 2 分钟自动重新获取并嵌入
            const ms = Math.max(60000, ((info.expiresAt || 0) - Math.floor(Date.now() / 1000) - 120) * 1000);
            state.refreshTimer = setTimeout(function () {
                if (state.currentReport && state.currentReport.reportId === reportId) {
                    cloudOpenReport(workspaceId, reportId, reportName);
                }
            }, ms);
        } catch (e) {
            cloudAppendMessage("assistant", errText(e), true);
        } finally {
            if (loading) loading.classList.add("d-none");
        }
    }

    function cloudEmbedReport(info) {
        const el = $("cloud-report-embed");
        if (!el) return;
        try {
            if (window.powerbi && window.powerbi.models && typeof window.powerbi.embed === "function") {
                const models = window.powerbi.models;
                const config = {
                    type: "report",
                    id: info.reportId,
                    embedUrl: info.embedUrl,
                    accessToken: info.accessToken,
                    tokenType: models.TokenType.Aad,
                    permissions: models.Permissions.Read,
                    settings: {
                        panes: { filters: { visible: true }, pageNavigation: { visible: true } },
                    },
                };
                state.embed = window.powerbi.embed(el, config);
                state.embed.on("loaded", function () {
                    cloudSyncContext();
                    cloudStopSyncTimer();
                    state.syncTimer = setInterval(cloudSyncContext, 5000);
                });
                state.embed.on("pageChanged", function () { cloudSyncContext(); });
            } else {
                el.innerHTML = '<iframe src="' + esc(info.embedUrl) + '" style="width:100%;height:100%;border:0;" title="Power BI Report"></iframe>';
            }
        } catch (e) {
            el.innerHTML = '<div class="cloud-empty">' + esc(errText(e)) + '</div>';
        }
    }

    async function cloudSyncContext() {
        const rep = state.embed;
        if (!rep || typeof rep.getPages !== "function") return;
        try {
            const pages = await rep.getPages();
            const active = (pages || []).find(function (p) { return p.isActive; });
            if (!active) return;
            const visuals = await active.getVisuals();
            const visLines = [];
            const slicerLines = [];
            for (const v of (visuals || [])) {
                let isSlicer = v.type === "slicer";
                let st = null;
                try { st = await v.getSlicerState(); } catch (_) {}
                if (isSlicer || (st && st.targets && st.targets.length)) {
                    let cv = [];
                    if (st && st.filters && st.filters.length) {
                        const f = st.filters[0];
                        if (f.filterType === 1 && Array.isArray(f.values)) cv = f.values;
                        else if (Array.isArray(f.conditions)) cv = f.conditions.map(function (c) { return c.value; });
                    }
                    slicerLines.push("- 标题: '" + (v.title || (st && st.targets && st.targets[0] && st.targets[0].column) || "无标题") +
                        "' | 当前选中: " + JSON.stringify(cv) + " | 唯一Name: '" + v.name + "'");
                } else if (!["card", "shape", "image"].includes(v.type)) {
                    visLines.push("- 标题: '" + (v.title || "无标题") + "' | 类型: " + v.type + " | 唯一Name: '" + v.name + "'");
                }
            }
            const info = state.currentReport || {};
            state.context = [
                "【当前报表】: " + (info.reportName || ""),
                "【工作区】: " + (info.workspaceName || ""),
                "【云端环境】: " + (info.cloud || ""),
                "【所有页面】: " + (pages || []).map(function (p) { return p.displayName || p.name; }).join("、"),
                "【当前页面】: " + (active.displayName || active.name),
                "【可用图表列表】:\n" + visLines.join("\n"),
                "【可用切片器列表】:\n" + slicerLines.join("\n"),
            ].join("\n");
            updateContextChip();
        } catch (_) {}
    }

    function updateContextChip() {
        const chip = $("cloud-ai-context");
        if (!chip) return;
        const info = state.currentReport || {};
        const lines = state.context.split("【当前页面】: ");
        const page = lines.length > 1 ? lines[1].split("\n")[0] : "";
        const count = (state.context.match(/唯一Name:/g) || []).length;
        chip.textContent = (page ? "当前页面: " + page : t("正在读取页面...", "Reading page...")) + " · " + count + " " + t("个图表", "visuals") +
            (info.cloud ? " · " + info.cloud : "");
    }

    function cloudStopSyncTimer() {
        if (state.syncTimer) { clearInterval(state.syncTimer); state.syncTimer = null; }
    }
    function cloudStopTimers() {
        cloudStopSyncTimer();
        if (state.refreshTimer) { clearTimeout(state.refreshTimer); state.refreshTimer = null; }
    }

    // ---- 右侧 AI 副驾驶 ----
    function cloudToggleAi() { cloudSetAiOpen(!state.aiOpen); }
    function cloudSetAiOpen(open) {
        state.aiOpen = !!open;
        const panel = $("cloud-ai-panel");
        if (panel) panel.classList.toggle("collapsed", !state.aiOpen);
        const btn = $("cloud-ai-toggle");
        if (btn) btn.classList.toggle("active", state.aiOpen);
    }
    function cloudClearChat() {
        state.chat = [];
        cloudRenderChat();
    }
    function cloudRenderChat() {
        const box = $("cloud-ai-messages");
        const empty = $("cloud-ai-empty");
        if (empty) empty.classList.toggle("d-none", state.chat.length > 0);
        if (!box) return;
        box.innerHTML = state.chat.map(function (m) {
            return '<div class="cloud-ai-msg ' + m.role + (m.error ? ' error' : '') + '">' + esc(m.content) + '</div>';
        }).join("");
        box.scrollTop = box.scrollHeight;
    }
    function cloudAppendMessage(role, content, isError) {
        state.chat.push({ role: role, content: content, error: !!isError });
        cloudRenderChat();
    }
    function cloudAiKeyDown(e) {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            cloudAiSend();
        }
    }

    async function cloudAiSend() {
        if (state.busy) return;
        const ta = $("cloud-ai-text");
        const text = (ta && ta.value.trim()) || "";
        if (!text) return;
        if (ta) ta.value = "";
        state.busy = true;
        const send = $("cloud-ai-send");
        if (send) send.disabled = true;
        cloudAppendMessage("user", text, false);
        cloudAppendMessage("assistant", t("思考中...", "Thinking..."), false);
        const placeholderIdx = state.chat.length - 1;
        try {
            const msgs = state.chat.filter(function (m, i) {
                return m.role !== "assistant" || (i !== placeholderIdx && !m.error);
            }).filter(function (m) { return m.role === "user" || m.role === "assistant"; })
              .map(function (m) { return { role: m.role, content: m.content }; });
            const res = await api().cloudAiChat({ messages: msgs, context: state.context });
            state.chat[placeholderIdx] = { role: "assistant", content: (res && res.content) || "", error: false };
        } catch (e) {
            state.chat[placeholderIdx] = { role: "assistant", content: errText(e), error: true };
        } finally {
            state.busy = false;
            if (send) send.disabled = false;
            cloudRenderChat();
        }
    }

    // 建议问题卡片点击
    document.addEventListener("click", function (e) {
        const chip = e.target && e.target.closest && e.target.closest(".cloud-chip[data-ask]");
        if (!chip) return;
        const ta = $("cloud-ai-text");
        if (!ta) return;
        ta.value = chip.getAttribute("data-ask") || "";
        cloudAiSend();
    });

    window.cloudInitPage = cloudInitPage;
    window.cloudSelectCloud = cloudSelectCloud;
    window.cloudToggleAdvanced = cloudToggleAdvanced;
    window.cloudDoLogin = cloudDoLogin;
    window.cloudDoLogout = cloudDoLogout;
    window.cloudRefresh = cloudRefresh;
    window.cloudFilterWorkspaces = cloudFilterWorkspaces;
    window.cloudSelectWorkspace = cloudSelectWorkspace;
    window.cloudOpenReportByIndex = cloudOpenReportByIndex;
    window.cloudBackToBrowse = cloudBackToBrowse;
    window.cloudToggleAi = cloudToggleAi;
    window.cloudClearChat = cloudClearChat;
    window.cloudAiKeyDown = cloudAiKeyDown;
    window.cloudAiSend = cloudAiSend;
    window.NexusCloud = { state: state, cloudSyncContext: cloudSyncContext, cloudRenderChat: cloudRenderChat };
})();
