/* cloud.js — 云端 Power BI 报表页：登录（世纪互联 / 国际版）、工作区/报表浏览、嵌入与右侧 AI 副驾驶 */
(function () {
    "use strict";

    const GLOBAL_CLIENT_ID = "81262f9e-b732-4e88-b2ae-b76c57c1b94c";
    const AI_PANEL_WIDTH = 450;
    // 固定白名单：按当前云端跳转到 Azure 门户中生成对应凭据的页面，绝不拼接用户输入
    const PORTAL_LINKS = {
        china: {
            tenant: "https://portal.azure.cn/#blade/Microsoft_AAD_IAM/ActiveDirectoryMenuBlade/Properties",
            client: "https://portal.azure.cn/#blade/Microsoft_AAD_IAM/ActiveDirectoryMenuBlade/RegisteredApps",
        },
        global: {
            tenant: "https://portal.azure.com/#blade/Microsoft_AAD_IAM/ActiveDirectoryMenuBlade/Properties",
            client: "https://portal.azure.com/#blade/Microsoft_AAD_IAM/ActiveDirectoryMenuBlade/RegisteredApps",
        },
    };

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
        currentReportArgs: null,
        embed: null,
        syncTimer: null,
        refreshTimer: null,
        loadTimer: null,
        reportLoaded: false,
        pageVisible: false,
        context: "",
        chat: [],
        busy: false,
        aiOpen: true,
        profiles: [],
        profileId: "",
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
    function cloudSetPortalLink(id, kind, tooltip, ariaLabel) {
        const el = $(id);
        if (!el) return;
        if (PORTAL_LINKS[state.cloud] && PORTAL_LINKS[state.cloud][kind]) {
            const href = PORTAL_LINKS[state.cloud][kind];
            el.setAttribute("data-portal-url", href);
            const tip = t(tooltip, tooltip);
            const label = t(ariaLabel, ariaLabel);
            el.setAttribute("title", tip);
            el.setAttribute("aria-label", label);
            el.setAttribute("data-i18n-title", tooltip);
            el.classList.remove("d-none");
        }
        if (typeof window.nexusTranslate === "function") window.nexusTranslate(el);
    }
    function cloudOpenPortalLink(id) {
        const el = $(id);
        if (!el) return;
        const url = el.getAttribute("data-portal-url");
        if (url && PORTAL_LINKS[state.cloud] &&
            Object.values(PORTAL_LINKS[state.cloud]).indexOf(url) >= 0 &&
            typeof window.openExternal === "function") {
            window.openExternal(url);
        }
    }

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
                ? t("21Vianet requires an app registration in your tenant; click the link next to Client ID to open the portal.",
                    "21Vianet requires an app registration in your tenant; click the link next to Client ID to open the portal.")
                : t("Global is prefilled with a public client ID; you can still use your own app registration.",
                    "Global is prefilled with a public client ID; you can still use your own app registration.");
        }
        const info = $("cloud-login-info");
        if (info) {
            info.textContent = "";
            info.classList.add("d-none");
        }
        cloudSetPortalLink("cloud-tenant-link", "tenant",
            "Open Azure portal tenant properties to copy Directory (Tenant) ID",
            "Where to get Tenant ID");
        cloudSetPortalLink("cloud-client-id-link", "client",
            "Open Azure portal App registrations to copy Application (Client) ID",
            "Where to get Client ID");
        cloudSetPortalLink("cloud-client-secret-link", "client",
            "In App registrations, open Certificates & secrets to create a Client secret",
            "Where to get Client Secret");
    }

    function cloudToggleAdvanced() {
        const el = $("cloud-advanced");
        if (el) el.classList.toggle("d-none");
    }

    // 高级设置里的 RLS 角色（非敏感配置，持久化为 cloud_rls_roles）
    function cloudRlsRoles() {
        const el = $("cloud-rls-roles");
        return el ? String(el.value || "").trim() : "";
    }
    async function cloudSaveRlsRoles() {
        try {
            if (typeof api().save_config === "function") {
                await api().save_config("cloud_rls_roles", cloudRlsRoles());
            }
        } catch (_) {}
    }

    // ---- AI 模型选择（与「智能对话」页一致：来自 model_profiles） ----
    function cloudLoadProfiles(cfg) {
        const list = (cfg && Array.isArray(cfg.model_profiles)) ? cfg.model_profiles : [];
        state.profiles = list.filter(function (p) { return p && p.id; });
        const active = (cfg && cfg.active_profile_id) ? String(cfg.active_profile_id) : "";
        if (!state.profileId || !state.profiles.some(function (p) { return p.id === state.profileId; })) {
            state.profileId = state.profiles.some(function (p) { return p.id === active; })
                ? active
                : (state.profiles[0] ? state.profiles[0].id : "");
        }
        cloudRenderProfileSelect();
    }
    function cloudRenderProfileSelect() {
        const sel = $("cloud-ai-model");
        if (!sel) return;
        if (!state.profiles.length) {
            sel.innerHTML = '<option value="">' + esc(t("Default model", "Default model")) + '</option>';
            sel.disabled = true;
            return;
        }
        sel.disabled = false;
        sel.innerHTML = state.profiles.map(function (p) {
            const label = (p.name || p.id) + (p.model_name ? " · " + p.model_name : (p.provider ? " · " + p.provider : ""));
            return '<option value="' + esc(p.id) + '"' + (p.id === state.profileId ? " selected" : "") + '>' + esc(label) + '</option>';
        }).join("");
    }
    function cloudSelectModel() {
        const sel = $("cloud-ai-model");
        if (sel) state.profileId = sel.value || "";
    }

    // 把后端解密出的已记住凭据预填回登录表单（只预填，不自动登录，避免旧凭据造成假登录态）
    function cloudApplyRemembered(rem) {
        if (!rem || !rem.remembered) return false;
        const setVal = function (id, val) {
            const el = $(id);
            if (el && val !== undefined && val !== null) el.value = String(val);
        };
        if (rem.cloud === "china") state.chinaClientId = rem.client_id || "";
        if (rem.cloud) cloudSelectCloud(rem.cloud);
        setVal("cloud-username", rem.username || "");
        setVal("cloud-password", rem.password || "");
        setVal("cloud-tenant", rem.tenant_id || "organizations");
        if (rem.client_id) setVal("cloud-client-id", rem.client_id);
        setVal("cloud-client-secret", rem.client_secret || "");
        setVal("cloud-rls-roles", rem.rls_roles || "");
        const cb = $("cloud-remember");
        if (cb) cb.checked = true;
        // 记住的凭据包含高级项时展开高级设置，便于确认或修改
        const adv = $("cloud-advanced");
        if (adv && (rem.client_secret || rem.rls_roles || (rem.tenant_id && rem.tenant_id !== "organizations"))) {
            adv.classList.remove("d-none");
        }
        return true;
    }

    // 取消勾选立即删除已记住的凭据；勾选本身要等登录成功后由后端写入
    async function cloudOnRememberChange() {
        const cb = $("cloud-remember");
        if (cb && cb.checked) return;
        try {
            if (typeof api().cloudClearRemembered === "function") await api().cloudClearRemembered();
        } catch (_) {}
    }

    async function cloudInitPage() {
        state.pageVisible = true;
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
                const rls = $("cloud-rls-roles");
                if (rls && !rls.value) rls.value = cfg.cloud_rls_roles || "";
                cloudLoadProfiles(cfg);
            }
        } catch (_) {}
        try {
            if (typeof api().cloudGetRemembered === "function") {
                const rem = await api().cloudGetRemembered();
                cloudApplyRemembered(rem);
            }
        } catch (_) {}
        try {
            const st = await api().cloudStatus();
            if (st && st.logged_in) {
                state.loggedIn = true;
                state.cloud = st.cloud || "global";
                state.username = st.username || "";
                cloudSelectCloud(state.cloud);
                // 已打开报表时切回本页：保留报表视图、对话与上下文，只恢复嵌入与同步
                if (state.loggedIn && state.currentReport) {
                    await cloudResumeReport();
                    return;
                }
                showView("browse");
                cloudLoadWorkspaces();
                return;
            }
        } catch (_) {}
        showView("login");
    }

    // 离开云端页：暂停同步/刷新定时器，但不销毁嵌入实例（切回时可直接恢复）
    function cloudOnLeave() {
        state.pageVisible = false;
        cloudStopTimers();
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
        const remember = !!($("cloud-remember") && $("cloud-remember").checked);
        if (!username || !cloudPw) {
            if (err) { err.textContent = t("请输入账号和密码", "Please enter account and password"); err.classList.remove("d-none"); }
            return;
        }
        if (btn) { btn.disabled = true; btn.textContent = t("登录中...", "Signing in..."); }
        try {
            // 先保存 RLS 角色，便于后端在勾选「记住」时一并加密保存
            await cloudSaveRlsRoles();
            const res = await api().cloudLogin({
                cloud: state.cloud, username: username, password: cloudPw,
                tenant: tenant, clientId: clientId, clientSecret: clientSecret,
                remember: remember,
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
        // 退出登录同时清除已记住的凭据，避免下次进入自动带出
        try {
            if (typeof api().cloudClearRemembered === "function") await api().cloudClearRemembered();
        } catch (_) {}
        const cb = $("cloud-remember");
        if (cb) cb.checked = false;
        state.loggedIn = false;
        state.currentReport = null;
        state.currentReportArgs = null;
        state.reportLoaded = false;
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
        state.currentReportArgs = null;
        state.reportLoaded = false;
        state.chat = [];
        cloudHideReportError();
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

    // 全新打开报表：清空对话/上下文后获取令牌并嵌入
    async function cloudOpenReport(workspaceId, reportId, reportName) {
        state.chat = [];
        state.context = "";
        cloudRenderChat();
        cloudSetAiOpen(true);
        await cloudFetchAndEmbed({ workspaceId: workspaceId, reportId: reportId, reportName: reportName }, { keepChat: false });
    }

    // 重试当前报表（保留对话）
    function cloudRetryReport() {
        const a = state.currentReportArgs || (state.currentReport ? {
            workspaceId: state.currentReport.workspaceId,
            reportId: state.currentReport.reportId,
            reportName: state.currentReport.reportName,
        } : null);
        if (!a || !a.reportId) return;
        cloudFetchAndEmbed(a, { keepChat: true });
    }

    // 获取令牌 + 报表信息并嵌入。keepChat=true 时保留已有对话与上下文（续期 / 重试 / 切回恢复）。
    async function cloudFetchAndEmbed(args, opts) {
        opts = opts || {};
        const workspaceId = args.workspaceId;
        const reportId = args.reportId;
        const reportName = args.reportName;
        cloudStopTimers();
        cloudResetEmbed();
        state.currentReportArgs = { workspaceId: workspaceId, reportId: reportId, reportName: reportName };
        state.reportLoaded = false;
        cloudHideReportError();
        const nameEl = $("cloud-report-name");
        const wsEl = $("cloud-report-ws");
        if (nameEl) nameEl.textContent = reportName || reportId;
        if (wsEl) wsEl.textContent = (state.currentReport && state.currentReport.workspaceName) || state.selectedWorkspaceName || "";
        showView("report");
        cloudShowLoading("正在获取令牌", "Fetching token...");
        const stepTimer = setTimeout(function () {
            cloudSetLoadingText("正在获取报表信息", "Fetching report info...");
        }, 900);
        try {
            const info = await api().cloudOpenReport({
                workspaceId: workspaceId,
                reportId: reportId,
                rlsRoles: cloudRlsRoles(),
            });
            clearTimeout(stepTimer);
            state.currentReport = info;
            if (nameEl) nameEl.textContent = info.reportName || reportName || reportId;
            if (wsEl) wsEl.textContent = info.workspaceName || state.selectedWorkspaceName || "";
            cloudSetLoadingText("正在获取报表信息", "Fetching report info...");
            cloudEmbedReport(info);
            cloudScheduleRefresh(info);
        } catch (e) {
            clearTimeout(stepTimer);
            const msg = errText(e);
            cloudHideLoading();
            cloudShowReportError(msg, cloudBuildDiagnostics({ reportId: reportId, workspaceId: workspaceId }));
            cloudAppendMessage("assistant", msg, true);
        }
    }

    // 切回云端页且已有打开的报表：保留报表视图与对话，恢复嵌入与 5 秒同步；
    // 令牌 2 分钟内过期或嵌入实例已不存在时重新调用 cloud_open_report。
    async function cloudResumeReport() {
        const info = state.currentReport;
        if (!info) return;
        state.pageVisible = true;
        showView("report");
        const nameEl = $("cloud-report-name");
        const wsEl = $("cloud-report-ws");
        if (nameEl) nameEl.textContent = info.reportName || info.reportId;
        if (wsEl) wsEl.textContent = info.workspaceName || "";
        cloudSetAiOpen(state.aiOpen);
        updateContextChip();
        cloudRenderChat();
        const now = Math.floor(Date.now() / 1000);
        const nearExpiry = !info.expiresAt || (info.expiresAt - now) < 120;
        if (nearExpiry || !state.embed) {
            const args = state.currentReportArgs || {
                workspaceId: info.workspaceId,
                reportId: info.reportId,
                reportName: info.reportName,
            };
            await cloudFetchAndEmbed(args, { keepChat: true });
            return;
        }
        // 已加载过的嵌入实例：重新调整尺寸并恢复同步定时器
        cloudHideReportError();
        if (state.reportLoaded) {
            cloudHideLoading();
            cloudResizeEmbed();
            cloudSyncContext();
            cloudStartSyncTimer();
        } else {
            cloudResizeEmbed();
            cloudStartLoadTimer();
        }
        cloudScheduleRefresh(info);
        setTimeout(cloudResizeEmbed, 150);
    }

    function cloudResizeEmbed() {
        try {
            if (state.embed && typeof state.embed.resize === "function") state.embed.resize();
        } catch (_) {}
        try {
            if (typeof window.dispatchEvent === "function" && typeof Event === "function") {
                window.dispatchEvent(new Event("resize"));
            }
        } catch (_) {}
    }

    // 令牌到期前 2 分钟自动重新获取并嵌入（保留对话与上下文）
    function cloudScheduleRefresh(info) {
        if (state.refreshTimer) { clearTimeout(state.refreshTimer); state.refreshTimer = null; }
        if (!info) return;
        const ms = Math.max(60000, ((info.expiresAt || 0) - Math.floor(Date.now() / 1000) - 120) * 1000);
        const args = state.currentReportArgs || {
            workspaceId: info.workspaceId,
            reportId: info.reportId,
            reportName: info.reportName,
        };
        state.refreshTimer = setTimeout(function () {
            if (state.currentReport && state.currentReport.reportId === info.reportId) {
                cloudFetchAndEmbed(args, { keepChat: true });
            }
        }, ms);
    }

    // ---- 报表区加载状态 / 错误提示 ----
    function cloudShowLoading(zh, en) {
        cloudSetLoadingText(zh, en);
        const el = $("cloud-report-loading");
        if (el) el.classList.remove("d-none");
    }
    function cloudSetLoadingText(zh, en) {
        const txt = $("cloud-report-loading-text");
        if (txt) txt.textContent = t(en, en);
    }
    function cloudHideLoading() {
        const el = $("cloud-report-loading");
        if (el) el.classList.add("d-none");
    }
    function cloudShowReportError(msg, diag) {
        const box = $("cloud-report-error");
        const m = $("cloud-report-error-msg");
        const d = $("cloud-report-error-diag");
        if (m) m.textContent = msg || "";
        if (d) {
            d.textContent = diag || "";
            d.classList.toggle("d-none", !diag);
        }
        if (box) box.classList.remove("d-none");
    }
    function cloudHideReportError() {
        const box = $("cloud-report-error");
        if (box) box.classList.add("d-none");
    }

    function cloudEmbedHost(url) {
        const s = String(url || "");
        const m = /^[a-z]+:\/\/([^/?#]+)/i.exec(s);
        return m ? m[1] : "";
    }

    // Power BI SDK 定位：powerbi-client 的 UMD 把导出（models 等）挂在 window["powerbi-client"]，
    // 同时把 Service 实例挂到 window.powerbi（embed / reset 在此）。两处都兼容，缺一不可。
    function cloudPbiSdk() {
        const w = window;
        const client = w["powerbi-client"] || null;
        let svc = null;
        if (w.powerbi && typeof w.powerbi.embed === "function") svc = w.powerbi;
        else if (client && client.service && typeof client.service.embed === "function") svc = client.service;
        const models = (client && client.models) || (w.powerbi && w.powerbi.models) || null;
        return { svc: svc, models: models };
    }
    // TokenType: Aad=0, Embed=1；Permissions.Read=0（SDK 枚举值；SDK 缺 models 时用数值常量）
    function cloudTokenTypeValue(models, name) {
        const en = models && models.TokenType;
        if (en && en[name] !== undefined) return en[name];
        return name === "Embed" ? 1 : 0;
    }
    function cloudPermissionsRead(models) {
        const en = models && models.Permissions;
        if (en && en.Read !== undefined) return en.Read;
        return 0;
    }

    // 令牌摘要（不输出令牌内容，只看形态与长度，便于判断是否拿到嵌入令牌）
    function cloudTokenSummary(tok) {
        const s = String(tok || "");
        if (!s) return t("(empty)", "(empty)");
        const kind = s.split(".").length === 3 ? "JWT" : t("opaque token", "opaque token");
        return kind + " " + t("length", "length") + " " + s.length;
    }

    // 记录页面内发生的 CSP 拦截（例如 frame-src / script-src 被拦），供诊断面板显示
    let cloudCspViolation = "";
    try {
        if (typeof document !== "undefined" && document.addEventListener) {
            document.addEventListener("securitypolicyviolation", function (ev) {
                if (!ev) return;
                cloudCspViolation = (ev.violatedDirective || ev.effectiveDirective || "") + " " + (ev.blockedURI || "");
            });
        }
    } catch (_) {}

    // 页面内可读到的 CSP（Tauri 通常以响应头注入，页面内读不到时给出说明）
    function cloudCspText() {
        if (cloudCspViolation) return t("violation: ", "violation: ") + cloudCspViolation;
        try {
            const m = (typeof document !== "undefined" && document.querySelector)
                ? document.querySelector('meta[http-equiv="Content-Security-Policy"]') : null;
            if (m) {
                const c = m.getAttribute("content") || "";
                const parts = c.split(";").map(function (x) { return x.trim(); })
                    .filter(function (x) { return /^(default-src|script-src|frame-src|child-src|connect-src|style-src)\b/.test(x); });
                if (parts.length) return parts.join("; ");
            }
        } catch (_) {}
        return t("injected by app (not readable in page)", "injected by app (not readable in page)");
    }

    // 嵌入后 DOM 里的 iframe（由 SDK 创建或回退分支创建）及其主机
    function cloudIframeInfo() {
        try {
            const el = $("cloud-report-embed");
            const fr = el && el.querySelector ? el.querySelector("iframe") : null;
            if (!fr) return t("(none)", "(none)");
            const src = (fr.getAttribute ? (fr.getAttribute("src") || "") : "");
            const host = cloudEmbedHost(src) || "-";
            const sb = fr.getAttribute ? fr.getAttribute("sandbox") : "";
            return host + " " + t("(present)", "(present)") + (sb ? " sandbox=" + sb : "");
        } catch (_) {
            return "-";
        }
    }

    // 加载失败/超时时展示的诊断信息：embedUrl、令牌类型、SDK 加载情况、iframe、CSP、报表与工作区 ID
    function cloudBuildDiagnostics(info) {
        const i = info || state.currentReport || {};
        const sdk = cloudPbiSdk();
        const scriptEl = (typeof document !== "undefined" && document.querySelector)
            ? document.querySelector('script[src*="powerbi.min.js"]') : null;
        const isEmbedToken = String(i.tokenType || "").toLowerCase() === "embed";
        const sdkTokenType = isEmbedToken ? "Embed" : "Aad";
        return [
            "embedUrl: " + (i.embedUrl || "-"),
            "host: " + (cloudEmbedHost(i.embedUrl) || "-"),
            "tokenType: " + (i.tokenType || "-") + " (sdk " + sdkTokenType + ")",
            "accessToken: " + cloudTokenSummary(i.accessToken),
            "powerbi: window.powerbi=" + (sdk.svc ? "ok" : "missing") +
                ", window[\"powerbi-client\"].models=" + (sdk.models ? "ok" : "missing") +
                ", script powerbi.min.js=" + (scriptEl ? "ok" : "missing"),
            "embedMode: " + (sdk.svc ? "powerbi.embed" : "iframe-fallback"),
            "iframe: " + cloudIframeInfo(),
            "csp: " + cloudCspText(),
            "reportId: " + (i.reportId || "-"),
            "workspaceId: " + (i.workspaceId || "-"),
            t("Check network connectivity (21Vianet needs app.powerbi.cn / api.powerbi.cn) or RLS roles",
                "Check network connectivity (21Vianet needs app.powerbi.cn / api.powerbi.cn) or RLS roles"),
        ].join("\n");
    }

    function cloudHandleEmbedError(ev) {
        const d = (ev && ev.detail) || {};
        let msg = d.message || d.detailedMessage || (typeof d === "string" ? d : "") || "";
        if (d.detailedMessage && d.message && d.detailedMessage !== d.message) {
            msg = d.message + "\n" + d.detailedMessage;
        }
        if (!msg) msg = t("Power BI embed error", "Power BI embed error");
        cloudClearLoadTimer();
        cloudHideLoading();
        cloudShowReportError(msg, cloudBuildDiagnostics());
        cloudAppendMessage("assistant", msg, true);
    }

    function cloudClearLoadTimer() {
        if (state.loadTimer) { clearTimeout(state.loadTimer); state.loadTimer = null; }
    }
    // 25 秒内未收到 loaded 事件：在报表区显示超时诊断
    function cloudStartLoadTimer() {
        cloudClearLoadTimer();
        state.loadTimer = setTimeout(function () {
            state.loadTimer = null;
            if (state.reportLoaded) return;
            const diag = cloudBuildDiagnostics();
            const msg = t("Report load timed out (no loaded event within 25s)", "Report load timed out (no loaded event within 25s)");
            cloudHideLoading();
            cloudShowReportError(msg, diag);
            cloudAppendMessage("assistant", msg + "\n" + diag, true);
        }, 25000);
    }

    function cloudEmbedOn(rep, name, fn) {
        try {
            if (rep && typeof rep.on === "function") rep.on(name, fn);
        } catch (_) {}
    }

    // 兜底捕获加载期间未处理的 Promise 拒绝（Power BI SDK 内部错误）
    let cloudGlobalErrBound = false;
    function cloudBindGlobalErrors() {
        if (cloudGlobalErrBound || typeof window.addEventListener !== "function") return;
        cloudGlobalErrBound = true;
        window.addEventListener("unhandledrejection", function (ev) {
            if (!state.embed || state.reportLoaded) return;
            const r = ev && ev.reason;
            const msg = (r && (r.message || r.detailedMessage)) || (typeof r === "string" ? r : "");
            if (!msg) return;
            cloudHandleEmbedError({ detail: { message: msg } });
        });
    }

    function cloudEmbedReport(info) {
        const el = $("cloud-report-embed");
        if (!el) return;
        el.innerHTML = "";
        cloudClearLoadTimer();
        cloudHideReportError();
        state.reportLoaded = false;
        cloudShowLoading("Loading report...", "Loading report...");
        try {
            const sdk = cloudPbiSdk();
            if (sdk.svc) {
                const models = sdk.models;
                const isEmbedToken = String(info.tokenType || "").toLowerCase() === "embed";
                const config = {
                    type: "report",
                    id: info.reportId,
                    embedUrl: info.embedUrl,
                    accessToken: info.accessToken,
                    tokenType: cloudTokenTypeValue(models, isEmbedToken ? "Embed" : "Aad"),
                    permissions: cloudPermissionsRead(models),
                    settings: {
                        panes: { filters: { visible: true }, pageNavigation: { visible: true } },
                    },
                };
                state.embed = sdk.svc.embed(el, config);
                cloudBindGlobalErrors();
                cloudEmbedOn(state.embed, "loaded", function () {
                    state.reportLoaded = true;
                    cloudClearLoadTimer();
                    cloudHideLoading();
                    cloudHideReportError();
                    cloudSyncContext();
                    // 页面已离开时不重启同步定时器（切回时由 cloudResumeReport 恢复）
                    if (state.pageVisible) cloudStartSyncTimer();
                });
                cloudEmbedOn(state.embed, "error", cloudHandleEmbedError);
                cloudEmbedOn(state.embed, "unhandled", cloudHandleEmbedError);
                cloudEmbedOn(state.embed, "pageChanged", function () { cloudSyncContext(); });
                cloudStartLoadTimer();
            } else {
                // SDK 未加载：回退 iframe（无令牌，通常无法显示），立即给出诊断而不是一直转圈
                el.innerHTML = '<iframe src="' + esc(info.embedUrl) + '" style="width:100%;height:100%;border:0;" title="Power BI Report"></iframe>';
                const fr = el.querySelector ? el.querySelector("iframe") : null;
                if (fr && typeof fr.addEventListener === "function") {
                    fr.addEventListener("load", function () {
                        state.reportLoaded = true;
                        cloudClearLoadTimer();
                        cloudHideLoading();
                        cloudHideReportError();
                    });
                }
                const sdkMsg = t("Power BI SDK not loaded (powerbi.min.js), using iframe fallback", "Power BI SDK not loaded (powerbi.min.js), using iframe fallback");
                cloudShowReportError(sdkMsg, cloudBuildDiagnostics(info));
                cloudAppendMessage("assistant", sdkMsg, true);
                cloudStartLoadTimer();
            }
        } catch (e) {
            cloudClearLoadTimer();
            cloudHideLoading();
            cloudShowReportError(errText(e), cloudBuildDiagnostics(info));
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
    function cloudStartSyncTimer() {
        cloudStopSyncTimer();
        state.syncTimer = setInterval(cloudSyncContext, 5000);
    }
    function cloudStopTimers() {
        cloudStopSyncTimer();
        if (state.refreshTimer) { clearTimeout(state.refreshTimer); state.refreshTimer = null; }
        cloudClearLoadTimer();
    }

    // ---- 右侧 AI 副驾驶（外观与「智能对话」页一致） ----
    function cloudToggleAi() { cloudSetAiOpen(!state.aiOpen); }
    function cloudSetAiOpen(open) {
        state.aiOpen = !!open;
        const panel = $("cloud-ai-panel");
        if (panel) panel.classList.toggle("collapsed", !state.aiOpen);
        const btn = $("cloud-ai-toggle");
        if (btn) {
            btn.classList.toggle("active", state.aiOpen);
            btn.setAttribute("aria-pressed", state.aiOpen ? "true" : "false");
        }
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
        box.style.display = state.chat.length ? "" : "none";
        box.innerHTML = state.chat.map(function (m) {
            if (m.role === "user") {
                return '<div class="cloud-ai-row user"><div class="cloud-ai-bubble">' + esc(m.content) + '</div></div>';
            }
            return '<div class="cloud-ai-row assistant">' +
                '<div class="cloud-ai-avatar"><i class="bi bi-robot"></i></div>' +
                '<div class="cloud-ai-body' + (m.error ? ' error' : '') + '">' + esc(m.content) + '</div>' +
                '</div>';
        }).join("");
        box.scrollTop = box.scrollHeight;
    }
    function cloudAiAutoGrow(ta) {
        if (!ta) return;
        try {
            ta.style.height = "auto";
            ta.style.height = Math.min(120, Math.max(40, ta.scrollHeight)) + "px";
        } catch (_) {}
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
        if (ta) { ta.value = ""; ta.style.height = ""; }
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
            const res = await api().cloudAiChat({ messages: msgs, context: state.context, profileId: state.profileId || "" });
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
    window.cloudOpenPortalLink = cloudOpenPortalLink;
    window.cloudToggleAdvanced = cloudToggleAdvanced;
    window.cloudOnRememberChange = cloudOnRememberChange;
    window.cloudDoLogin = cloudDoLogin;
    window.cloudDoLogout = cloudDoLogout;
    window.cloudRefresh = cloudRefresh;
    window.cloudFilterWorkspaces = cloudFilterWorkspaces;
    window.cloudSelectWorkspace = cloudSelectWorkspace;
    window.cloudOpenReportByIndex = cloudOpenReportByIndex;
    window.cloudOpenReport = cloudOpenReport;
    window.cloudSelectModel = cloudSelectModel;
    window.cloudBackToBrowse = cloudBackToBrowse;
    window.cloudRetryReport = cloudRetryReport;
    window.cloudOnLeave = cloudOnLeave;
    window.cloudSaveRlsRoles = cloudSaveRlsRoles;
    window.cloudToggleAi = cloudToggleAi;
    window.cloudClearChat = cloudClearChat;
    window.cloudAiKeyDown = cloudAiKeyDown;
    window.cloudAiAutoGrow = cloudAiAutoGrow;
    window.cloudAiSend = cloudAiSend;
    window.NexusCloud = { state: state, cloudSyncContext: cloudSyncContext, cloudRenderChat: cloudRenderChat };
})();
