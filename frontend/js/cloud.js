/* cloud.js — 云端 Power BI 报表页：登录（世纪互联 / 国际版）、工作区/报表浏览、嵌入与右侧 AI 副驾驶 */
(function () {
    "use strict";

    const GLOBAL_CLIENT_ID = "81262f9e-b732-4e88-b2ae-b76c57c1b94c";
    const AI_PANEL_WIDTH = 450;
    const AI_PANEL_MIN_WIDTH = 360;
    const AI_PANEL_MAX_RATIO = 0.7;
    const AI_PANEL_WIDTH_KEY = "cloud_ai_panel_width";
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
        contextObj: null,
        chat: [],
        busy: false,
        aiOpen: true,
        aiPanelWidth: AI_PANEL_WIDTH,
        profiles: [],
        profileId: "",
        remembered: [],
        aiStreamId: "",
        // 输入框 @ 可视化元素下拉：{ open, items, index, start, end }
        mention: { open: false, items: [], index: 0, start: -1, end: -1 },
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
        else if (rem.cloud === "global") setVal("cloud-client-id", GLOBAL_CLIENT_ID);
        else setVal("cloud-client-id", "");
        setVal("cloud-client-secret", rem.client_secret || "");
        setVal("cloud-rls-roles", rem.rls_roles || "");
        const cb = $("cloud-remember");
        if (cb) cb.checked = true;
        // 记住的凭据包含可选高级项（客户端密钥 / RLS 角色）时展开高级设置，便于确认或修改
        const adv = $("cloud-advanced");
        if (adv && (rem.client_secret || rem.rls_roles)) {
            adv.classList.remove("d-none");
        }
        return true;
    }

    // ---- 已保存的账号（多账号）：元数据列表、点击填充、单条删除 ----
    function cloudRememberedCloudLabel(cloud) {
        return cloud === "china" ? cloudTr("世纪互联", "21Vianet (China)") : cloudTr("国际版", "Global");
    }
    function cloudRememberedKey(cloud, username) {
        return String(cloud || "").trim().toLowerCase() + "|" + String(username || "").trim().toLowerCase();
    }
    function cloudRenderRemembered() {
        const wrap = $("cloud-saved-wrap");
        const list = $("cloud-saved-list");
        const items = Array.isArray(state.remembered) ? state.remembered : [];
        if (wrap) wrap.classList.toggle("d-none", !items.length);
        if (!list) return;
        const curUser = ($("cloud-username") && $("cloud-username").value.trim()) || "";
        const curKey = cloudRememberedKey(state.cloud, curUser);
        list.innerHTML = items.map(function (a) {
            const cloud = String((a && a.cloud) || "global");
            const username = String((a && a.username) || "");
            const active = cloudRememberedKey(cloud, username) === curKey ? " active" : "";
            const delLabel = cloudTr("删除已保存账号", "Remove saved account");
            return '<div class="cloud-saved-item' + active + '" role="listitem">' +
                '<button type="button" class="cloud-saved-pick" data-cloud="' + esc(cloud) + '" data-username="' + esc(username) + '" onclick="cloudPickRemembered(this)" title="' + esc(cloudTr("点击填充该账号", "Click to fill this account")) + '">' +
                '<span class="cloud-saved-badge cloud-saved-badge-' + esc(cloud) + '">' + esc(cloudRememberedCloudLabel(cloud)) + '</span>' +
                '<span class="cloud-saved-user">' + esc(username) + '</span>' +
                '</button>' +
                '<button type="button" class="cloud-saved-del" data-cloud="' + esc(cloud) + '" data-username="' + esc(username) + '" onclick="cloudDeleteRemembered(this)" title="' + esc(delLabel) + '" aria-label="' + esc(delLabel + " " + username) + '"><i class="bi bi-x-lg" aria-hidden="true"></i></button>' +
                '</div>';
        }).join("");
    }
    async function cloudLoadRemembered() {
        try {
            if (typeof api().cloudListRemembered === "function") {
                const res = await api().cloudListRemembered();
                state.remembered = (res && Array.isArray(res.accounts)) ? res.accounts : [];
            } else {
                state.remembered = [];
            }
        } catch (_) { state.remembered = []; }
        cloudRenderRemembered();
        return state.remembered;
    }
    // 点击已保存账号：读取完整凭据填充全部字段并切到对应云端 tab
    async function cloudPickRemembered(btn) {
        const cloud = (btn && btn.getAttribute("data-cloud")) || "";
        const username = (btn && btn.getAttribute("data-username")) || "";
        if (!cloud || !username) return;
        try {
            if (typeof api().cloudUseRemembered === "function") {
                const rem = await api().cloudUseRemembered({ cloud: cloud, username: username });
                if (rem && rem.remembered) {
                    cloudApplyRemembered(rem);
                    cloudRenderRemembered();
                }
            }
        } catch (_) {}
    }
    // 点击 ×：删除单个已保存账号；若正是当前表单账号，同时取消勾选并清空密码
    async function cloudDeleteRemembered(btn) {
        const cloud = (btn && btn.getAttribute("data-cloud")) || "";
        const username = (btn && btn.getAttribute("data-username")) || "";
        if (!cloud || !username) return;
        try {
            if (typeof api().cloudDeleteRemembered === "function") {
                const res = await api().cloudDeleteRemembered({ cloud: cloud, username: username });
                if (res && Array.isArray(res.accounts)) state.remembered = res.accounts;
                else await cloudLoadRemembered();
            }
        } catch (_) {}
        const curUser = ($("cloud-username") && $("cloud-username").value.trim()) || "";
        if (cloudRememberedKey(cloud, username) === cloudRememberedKey(state.cloud, curUser)) {
            const cb = $("cloud-remember");
            if (cb) cb.checked = false;
            const pw = $("cloud-password");
            if (pw) pw.value = "";
        }
        cloudRenderRemembered();
    }

    // 取消勾选立即删除当前账号的已保存记录（不影响其它账号）；勾选本身要等登录成功后由后端写入
    async function cloudOnRememberChange() {
        const cb = $("cloud-remember");
        if (!cb || cb.checked) return;
        const username = ($("cloud-username") && $("cloud-username").value.trim()) || "";
        if (!username) return;
        try {
            if (typeof api().cloudDeleteRemembered === "function") {
                const res = await api().cloudDeleteRemembered({ cloud: state.cloud, username: username });
                if (res && Array.isArray(res.accounts)) state.remembered = res.accounts;
                else await cloudLoadRemembered();
            }
        } catch (_) {}
        cloudRenderRemembered();
    }

    async function cloudInitPage() {
        state.pageVisible = true;
        cloudInitAiResizer();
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
                if (cfg[AI_PANEL_WIDTH_KEY]) cloudSetAiPanelWidth(cfg[AI_PANEL_WIDTH_KEY], { persist: false });
                cloudLoadProfiles(cfg);
            }
        } catch (_) {}
        try {
            const accounts = await cloudLoadRemembered();
            if (accounts.length && typeof api().cloudUseRemembered === "function") {
                // 预填最近使用的账号（列表已按 last_used 降序）
                const rem = await api().cloudUseRemembered({ cloud: accounts[0].cloud, username: accounts[0].username });
                cloudApplyRemembered(rem);
                cloudRenderRemembered();
            } else if (typeof api().cloudGetRemembered === "function") {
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
            // 勾选「记住」时后端已 upsert 当前账号；刷新已保存账号列表
            await cloudLoadRemembered();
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
        // 退出登录不再清空已保存账号；删除需取消勾选当前账号或点击 ×
        state.loggedIn = false;
        state.currentReport = null;
        state.currentReportArgs = null;
        state.reportLoaded = false;
        state.chat = [];
        showView("login");
        await cloudLoadRemembered();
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

    // ---- 报表上下文（结构化采集 + 文本格式化，供 5 秒同步与工具复用） ----
    function cloudLang() {
        try {
            if (window.I18n && typeof window.I18n.getLang === "function") return window.I18n.getLang() || "zh";
        } catch (_) {}
        return "zh";
    }
    function cloudTr(zh, en) {
        return cloudLang() === "en" ? en : zh;
    }
    // 字典取词：cloud.* key → 当前界面语言文案（单一来源字典 frontend/lang/*.json）。
    function cloudT(key) {
        try {
            if (window.nexusDict && typeof window.nexusDict.t === "function") {
                var v = window.nexusDict.t(key, cloudLang());
                if (typeof v === "string" && v) return v;
            }
        } catch (_) {}
        return key;
    }

    // 从 slicerState 中取当前选中值（分类筛选取 values，高级筛选取 conditions.value）
    function cloudSlicerValues(st) {
        let cv = [];
        if (st && st.filters && st.filters.length) {
            const f = st.filters[0];
            if (f.filterType === 1 && Array.isArray(f.values)) cv = f.values;
            else if (Array.isArray(f.conditions)) cv = f.conditions.map(function (c) { return c && c.value; });
        }
        return cv;
    }

    // 筛选器摘要（用于上下文文本，避免把整段目标对象塞进提示词）
    function cloudSummarizeFilter(f) {
        if (!f || typeof f !== "object") return String(f);
        const targets = Array.isArray(f.targets) ? f.targets.map(function (t) {
            const tbl = (t && t.table) || "";
            const col = (t && t.column) || "";
            return tbl && col ? tbl + "[" + col + "]" : (col || tbl);
        }).filter(Boolean) : [];
        let body = "";
        if (Array.isArray(f.values)) body = JSON.stringify(f.values);
        else if (Array.isArray(f.conditions)) body = JSON.stringify(f.conditions.map(function (c) { return c && c.value; }));
        return (targets.join(", ") || "?") + " = " + body;
    }
    async function cloudGetFiltersSafe(obj) {
        if (!obj || typeof obj.getFilters !== "function") return [];
        try { return (await obj.getFilters()) || []; } catch (_) { return []; }
    }

    // 采集当前报表的实时上下文；嵌入未就绪或无活动页时返回 null
    async function cloudCollectContext() {
        const rep = state.embed;
        if (!rep || typeof rep.getPages !== "function") return null;
        const pages = (await rep.getPages()) || [];
        const active = pages.find(function (p) { return p && p.isActive; });
        if (!active) return null;
        const visuals = (await active.getVisuals()) || [];
        const visLines = [];
        const slicerLines = [];
        const visualList = [];
        const slicerList = [];
        for (const v of visuals) {
            let isSlicer = v.type === "slicer";
            let st = null;
            try { st = await v.getSlicerState(); } catch (_) {}
            if (isSlicer || (st && st.targets && st.targets.length)) {
                const cv = cloudSlicerValues(st);
                const title = v.title || (st && st.targets && st.targets[0] && st.targets[0].column) || "无标题";
                slicerLines.push("- 标题: '" + title + "' | 当前选中: " + JSON.stringify(cv) + " | 唯一Name: '" + v.name + "'");
                slicerList.push({ name: v.name, title: v.title || "", values: cv });
            } else if (!["textbox", "shape", "image", "actionButton", "pageNavigator", "bookmarkNavigator"].includes(v.type)) {
                visLines.push("- 标题: '" + (v.title || "无标题") + "' | 类型: " + v.type + " | 唯一Name: '" + v.name + "'");
            }
            visualList.push({ name: v.name, title: v.title || "", type: v.type || "", page: active.displayName || active.name });
        }
        const info = state.currentReport || {};
        const reportFilters = await cloudGetFiltersSafe(rep);
        const pageFilters = await cloudGetFiltersSafe(active);
        const ctx = {
            report: info.reportName || "",
            workspace: info.workspaceName || "",
            cloud: info.cloud || "",
            pages: pages.map(function (p) { return { name: p.name, displayName: p.displayName || p.name, isActive: !!p.isActive }; }),
            activePage: { name: active.name, displayName: active.displayName || active.name },
            visuals: visualList,
            slicers: slicerList,
            reportFilters: reportFilters,
            pageFilters: pageFilters,
        };
        ctx.text = [
            "【当前报表】: " + ctx.report,
            "【工作区】: " + ctx.workspace,
            "【云端环境】: " + ctx.cloud,
            "【所有页面】: " + pages.map(function (p) { return p.displayName || p.name; }).join("、"),
            "【当前页面】: " + (active.displayName || active.name),
            "【可用图表列表】:\n" + visLines.join("\n"),
            "【可用切片器列表】:\n" + slicerLines.join("\n"),
            "【报表筛选器】: " + (reportFilters.length ? reportFilters.map(cloudSummarizeFilter).join("; ") : "无"),
            "【页面筛选器】: " + (pageFilters.length ? pageFilters.map(cloudSummarizeFilter).join("; ") : "无"),
        ].join("\n");
        return ctx;
    }

    async function cloudSyncContext() {
        try {
            const ctx = await cloudCollectContext();
            if (!ctx) return;
            state.context = ctx.text;
            state.contextObj = ctx;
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

    // ---- 副驾驶面板宽度：左边缘拖拽调整（360px ~ 窗口 70%），双击恢复默认，持久化为非敏感配置 ----
    function cloudClampPanelWidth(w) {
        const winW = (typeof window !== "undefined" && window.innerWidth) ? Number(window.innerWidth) : 1280;
        const min = AI_PANEL_MIN_WIDTH;
        const max = Math.max(min, Math.floor(winW * AI_PANEL_MAX_RATIO));
        const n = Number(w);
        if (!isFinite(n) || n <= 0) return AI_PANEL_WIDTH;
        return Math.min(max, Math.max(min, Math.round(n)));
    }
    function cloudSetAiPanelWidth(w, opts) {
        const o = opts || {};
        const width = cloudClampPanelWidth(w);
        state.aiPanelWidth = width;
        const panel = $("cloud-ai-panel");
        if (panel && panel.style) {
            panel.style.width = width + "px";
            panel.style.flex = "0 0 " + width + "px";
        }
        if (o.persist) cloudSaveAiPanelWidth();
        return width;
    }
    function cloudSaveAiPanelWidth() {
        try {
            if (typeof api().save_config === "function") {
                const p = api().save_config(AI_PANEL_WIDTH_KEY, state.aiPanelWidth);
                if (p && typeof p.catch === "function") p.catch(function () {});
            }
        } catch (_) {}
    }
    function cloudInitAiResizer() {
        const handle = $("cloud-ai-resizer");
        const panel = $("cloud-ai-panel");
        if (!handle || !panel) return;
        if (!handle.__nxResizeBound) {
            handle.__nxResizeBound = true;
            let drag = null;
            const currentWidth = function () {
                if (state.aiPanelWidth) return state.aiPanelWidth;
                try {
                    const rect = panel.getBoundingClientRect ? panel.getBoundingClientRect() : null;
                    if (rect && rect.width) return rect.width;
                } catch (_) {}
                return AI_PANEL_WIDTH;
            };
            const onMove = function (ev) {
                if (!drag) return;
                let x = null;
                if (ev && typeof ev.clientX === "number") x = ev.clientX;
                else if (ev && ev.touches && ev.touches[0] && typeof ev.touches[0].clientX === "number") x = ev.touches[0].clientX;
                if (x === null) return;
                if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
                drag.lastX = x;
                cloudSetAiPanelWidth(drag.startWidth + (drag.startX - x), { persist: false });
                cloudResizeEmbed();
            };
            const onUp = function () {
                if (!drag) return;
                const d = drag;
                drag = null;
                handle.classList.remove("dragging");
                try { if (document.body && document.body.classList) document.body.classList.remove("cloud-ai-resizing"); } catch (_) {}
                try {
                    if (d.pointerId !== undefined && handle.releasePointerCapture) handle.releasePointerCapture(d.pointerId);
                } catch (_) {}
                try {
                    window.removeEventListener("pointermove", onMove);
                    window.removeEventListener("pointerup", onUp);
                    window.removeEventListener("pointercancel", onUp);
                    window.removeEventListener("touchmove", onMove);
                    window.removeEventListener("touchend", onUp);
                    window.removeEventListener("touchcancel", onUp);
                    window.removeEventListener("mousemove", onMove);
                    window.removeEventListener("mouseup", onUp);
                } catch (_) {}
                cloudResizeEmbed();
                cloudSaveAiPanelWidth();
            };
            const onDown = function (clientX, pointerId) {
                if (typeof clientX !== "number") return;
                drag = { startX: clientX, lastX: clientX, startWidth: currentWidth(), pointerId: pointerId };
                handle.classList.add("dragging");
                try { if (document.body && document.body.classList) document.body.classList.add("cloud-ai-resizing"); } catch (_) {}
                try {
                    if (pointerId !== undefined && handle.setPointerCapture) handle.setPointerCapture(pointerId);
                } catch (_) {}
            };
            if (typeof window !== "undefined" && typeof window.PointerEvent !== "undefined") {
                handle.addEventListener("pointerdown", function (ev) {
                    if (ev && typeof ev.button === "number" && ev.button !== 0) return;
                    if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
                    onDown(ev && ev.clientX, ev && ev.pointerId);
                    if (!drag) return;
                    try {
                        window.addEventListener("pointermove", onMove);
                        window.addEventListener("pointerup", onUp);
                        window.addEventListener("pointercancel", onUp);
                    } catch (_) {}
                });
            } else {
                // 无 PointerEvent 的环境（旧 WebView）：触摸与鼠标分别绑定
                handle.addEventListener("touchstart", function (ev) {
                    const t = ev && ev.touches && ev.touches[0];
                    if (!t) return;
                    onDown(t.clientX, undefined);
                    if (!drag) return;
                    try {
                        window.addEventListener("touchmove", onMove, { passive: false });
                        window.addEventListener("touchend", onUp);
                        window.addEventListener("touchcancel", onUp);
                    } catch (_) {}
                }, { passive: true });
                handle.addEventListener("mousedown", function (ev) {
                    if (ev && typeof ev.button === "number" && ev.button !== 0) return;
                    if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
                    onDown(ev && ev.clientX, undefined);
                    if (!drag) return;
                    try {
                        window.addEventListener("mousemove", onMove);
                        window.addEventListener("mouseup", onUp);
                    } catch (_) {}
                });
            }
            handle.addEventListener("dblclick", function (ev) {
                if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
                cloudSetAiPanelWidth(AI_PANEL_WIDTH, { persist: true });
                cloudResizeEmbed();
            });
            handle.addEventListener("keydown", function (ev) {
                if (!ev || (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight")) return;
                if (typeof ev.preventDefault === "function") ev.preventDefault();
                const step = ev.key === "ArrowLeft" ? 20 : -20;
                cloudSetAiPanelWidth(currentWidth() + step, { persist: true });
                cloudResizeEmbed();
            });
        }
        if (!handle.__nxWindowResizeBound) {
            handle.__nxWindowResizeBound = true;
            try {
                window.addEventListener("resize", function () {
                    if (state.aiPanelWidth) cloudSetAiPanelWidth(state.aiPanelWidth, { persist: false });
                });
            } catch (_) {}
        }
        cloudSetAiPanelWidth(state.aiPanelWidth || AI_PANEL_WIDTH, { persist: false });
    }
    function cloudClearChat() {
        state.chat = [];
        state.aiStreamId = "";
        cloudRenderChat();
    }
    // 助手回复的 Markdown 渲染：复用「智能对话」已配置好的全局 marked（代码块复制按钮 / 表格样式），
    // 未加载时退化为转义文本 + 换行；模型输出中的原始 HTML 一律转义为文本显示。
    function cloudRenderMarkdown(text) {
        const src = String(text == null ? "" : text);
        const m = window.marked;
        if (m && typeof m.parse === "function") {
            try {
                let renderer = null;
                try {
                    const base = m.defaults && m.defaults.renderer;
                    renderer = base ? Object.create(base) : (typeof m.Renderer === "function" ? new m.Renderer() : null);
                    if (renderer) {
                        renderer.html = function (html) {
                            return esc(typeof html === "string" ? html : (html && html.text) || "");
                        };
                        // 链接只允许 http/https/mailto，其它协议（javascript:、data: 等）只显示文字
                        renderer.link = function (href, title, text) {
                            const url = String(href == null ? "" : href).trim();
                            const label = text == null ? "" : String(text);
                            if (!/^(https?:|mailto:)/i.test(url)) return label;
                            const titleAttr = title ? ' title="' + esc(String(title)) + '"' : "";
                            return '<a href="' + esc(url) + '"' + titleAttr + ' rel="noopener noreferrer">' + label + '</a>';
                        };
                        // 不渲染远程图片（避免追踪像素），只显示替代文字
                        renderer.image = function (href, title, text) {
                            return esc(text == null ? "" : String(text));
                        };
                    }
                } catch (_) { renderer = null; }
                const html = renderer ? m.parse(src, { renderer: renderer, breaks: true, gfm: true }) : "";
                if (typeof html === "string" && html) return html;
            } catch (_) { /* 回退纯文本 */ }
        }
        return esc(src).replace(/\n/g, "<br>");
    }
    // 工具调用折叠卡片：每次调用一个 <details>，摘要行显示工具名与状态，
    // 展开后分区展示「参数」「结果」；结果按工具类型渲染（表格 / 标签 / 列表 / 摘要），
    // 工具返回值一律视为不可信文本，全部经 esc() 转义后再拼入 HTML。
    const CLOUD_TOOL_PREVIEW_ROWS = 20;
    function cloudToolFmt(tpl, vars) {
        return String(tpl).replace(/\{(\w+)\}/g, function (_, k) {
            if (!vars || vars[k] === undefined || vars[k] === null) return "";
            const v = vars[k];
            // 对象一律转成可读文本，绝不把 [object Object] 拼进摘要
            return typeof v === "object" ? cloudToolValText(v) : String(v);
        });
    }
    function cloudToolValText(v) {
        if (v === null || v === undefined) return "";
        if (typeof v === "object") {
            try { return JSON.stringify(v); } catch (_) {
                // 循环引用等无法序列化时，剔除循环后重试，避免退化成 [object Object]
                try {
                    const seen = [];
                    return JSON.stringify(v, function (k, val) {
                        if (val && typeof val === "object") {
                            if (seen.indexOf(val) >= 0) return "[Circular]";
                            seen.push(val);
                        }
                        return val;
                    });
                } catch (_) { return String(v); }
            }
        }
        return String(v);
    }
    // 切片器值可能是原始值，也可能是 { value / displayValue / text } 对象：统一取可读文本
    function cloudSlicerValueText(v) {
        if (v && typeof v === "object") {
            if (v.value !== undefined && v.value !== null) return cloudToolValText(v.value);
            if (v.displayValue !== undefined && v.displayValue !== null) return cloudToolValText(v.displayValue);
            if (v.text !== undefined && v.text !== null) return cloudToolValText(v.text);
        }
        return cloudToolValText(v);
    }
    function cloudToolJsonPre(v) {
        let s = "";
        try { s = JSON.stringify(v, null, 2); } catch (_) { s = String(v); }
        if (s === undefined) s = String(v);
        if (s.length > 4000) s = s.slice(0, 4000) + "\n…";
        return '<pre class="cloud-ai-tool-pre cloud-ai-tool-json">' + esc(s) + '</pre>';
    }
    function cloudToolSummaryLine(text) {
        return '<div class="cloud-ai-tool-summary-text"><i class="bi bi-check2"></i>' + esc(text) + '</div>';
    }
    // get_visuals_data：每张图一个标题 + 表格（列名取 columns，行取 rows，超过 20 行截断并标注）
    function cloudVisualsResultHtml(r) {
        const visuals = (r && Array.isArray(r.visuals)) ? r.visuals : [];
        if (!visuals.length) {
            return '<div class="cloud-ai-tool-empty">' + esc(cloudTr("没有可显示的图表数据。", "No visual data to display.")) + '</div>';
        }
        return visuals.map(function (v) {
            v = v && typeof v === "object" ? v : {};
            const title = v.title || v.name || "";
            const meta = [v.type, v.page].filter(Boolean).join(" · ");
            let h = '<div class="cloud-ai-tool-visual">' +
                '<div class="cloud-ai-tool-visual-head">' +
                '<span class="cloud-ai-tool-visual-title">' + esc(title) + '</span>' +
                (meta ? '<span class="cloud-ai-tool-visual-meta">' + esc(meta) + '</span>' : '') +
                '</div>';
            const rows = Array.isArray(v.rows) ? v.rows : [];
            const cols = Array.isArray(v.columns) ? v.columns : [];
            if (v.error) {
                h += '<pre class="cloud-ai-tool-pre error">' + esc(v.error) + '</pre>';
            } else if (v.empty || !rows.length) {
                h += '<div class="cloud-ai-tool-empty">' + esc(v.note || cloudT("cloud.dax_no_data")) + '</div>';
                if (v.rawPreview) {
                    h += '<div class="cloud-ai-tool-raw">' + esc(cloudTr("原始响应：", "Raw response: ")) + esc(v.rawPreview) + '</div>';
                }
            } else {
                const shown = rows.slice(0, CLOUD_TOOL_PREVIEW_ROWS);
                const total = Math.max(typeof v.rowCount === "number" ? v.rowCount : 0, rows.length);
                h += '<div class="cloud-ai-tool-table-wrap"><table class="cloud-ai-tool-table"><thead><tr>';
                cols.forEach(function (c) { h += '<th>' + esc(cloudToolValText(c)) + '</th>'; });
                h += '</tr></thead><tbody>';
                shown.forEach(function (row) {
                    const arr = Array.isArray(row) ? row : cols.map(function (c) { return row ? row[c] : ""; });
                    const n = Math.max(cols.length, arr.length);
                    h += '<tr>';
                    for (let i = 0; i < n; i++) h += '<td>' + esc(cloudToolValText(arr[i])) + '</td>';
                    h += '</tr>';
                });
                h += '</tbody></table></div>';
                if (total > shown.length) {
                    h += '<div class="cloud-ai-tool-note">' + esc(cloudToolFmt(
                        cloudT("cloud.dax_truncated_rows"),
                        { n: total, shown: shown.length })) + '</div>';
                }
            }
            return h + '</div>';
        }).join("");
    }
    // 单个筛选器 → { target: 表名.列名, op: 条件, value: 值 }（其它形态兜底为紧凑 JSON）
    function cloudFilterDisplay(f) {
        if (!f || typeof f !== "object") return { target: "", op: "", value: cloudToolValText(f) };
        const target = Array.isArray(f.targets) ? f.targets.map(function (t) {
            const tbl = (t && t.table) || "";
            const col = (t && t.column) || "";
            return tbl && col ? tbl + "." + col : (col || tbl);
        }).filter(Boolean).join(", ") : "";
        if (Array.isArray(f.conditions) && f.conditions.length) {
            const parts = f.conditions.map(function (c) {
                if (!c || typeof c !== "object") return cloudToolValText(c);
                const op = c.operator || "";
                if (c.value !== undefined && c.value !== null) return (op + " " + cloudToolValText(c.value)).trim();
                if (c.min !== undefined || c.max !== undefined) {
                    return (op + " [" + (c.min !== undefined ? c.min : "") + ", " + (c.max !== undefined ? c.max : "") + "]").trim();
                }
                return cloudToolValText(c);
            });
            return { target: target, op: cloudTr("条件", "condition"), value: parts.join(cloudTr("；", "; ")) };
        }
        if (Array.isArray(f.values)) {
            return { target: target, op: "=", value: f.values.map(cloudToolValText).join(cloudTr("、", ", ")) };
        }
        if (f.expression !== undefined) {
            return { target: target, op: "expr", value: typeof f.expression === "string" ? f.expression : cloudToolValText(f.expression) };
        }
        return { target: target, op: "", value: cloudRawPreview(f, 160) };
    }
    function cloudFilterListHtml(filters) {
        return '<div class="cloud-ai-tool-filters">' + filters.map(function (f) {
            const d = cloudFilterDisplay(f);
            let row = '<div class="cloud-ai-tool-filter">';
            if (d.target) row += '<span class="cloud-ai-tool-tag">' + esc(d.target) + '</span>';
            if (d.op) row += '<span class="cloud-ai-tool-op">' + esc(d.op) + '</span>';
            if (d.value !== "") row += '<span class="cloud-ai-tool-tag cloud-ai-tool-tag-val">' + esc(d.value) + '</span>';
            return row + '</div>';
        }).join("") + '</div>';
    }
    // get_filter_state：作用域说明 + 筛选器标签列表 + 切片器选中值
    function cloudFilterStateHtml(r) {
        if (!r || typeof r !== "object") return cloudToolJsonPre(r);
        const scope = r.scope === "page" ? cloudTr("页面", "Page")
            : (r.scope === "visual" ? cloudTr("图表", "Visual") : cloudTr("报表", "Report"));
        const where = r.page ? (r.page.displayName || r.page.name || "")
            : (r.visual ? (r.visual.title || r.visual.name || "") : "");
        let h = '<div class="cloud-ai-tool-note">' + esc(cloudToolFmt(
            cloudTr("作用域：{scope}", "Scope: {scope}"),
            { scope: [scope, where].filter(Boolean).join(" · ") })) + '</div>';
        const filters = Array.isArray(r.filters) ? r.filters : [];
        const slicerValues = r.scope === "visual"
            ? (Array.isArray(r.slicerValues) ? r.slicerValues : (r.slicerState ? cloudSlicerValues(r.slicerState) : null))
            : null;
        if (filters.length) h += cloudFilterListHtml(filters);
        else if (!slicerValues) h += '<div class="cloud-ai-tool-empty">' + esc(cloudTr("无筛选器", "No filters")) + '</div>';
        if (slicerValues) {
            h += '<div class="cloud-ai-tool-slicer"><span class="cloud-ai-tool-note">' + esc(cloudTr("选中值：", "Selected values: ")) + '</span>';
            if (slicerValues.length) {
                h += slicerValues.map(function (v) {
                    return '<span class="cloud-ai-tool-tag cloud-ai-tool-tag-val">' + esc(cloudToolValText(v)) + '</span>';
                }).join(" ");
            } else {
                h += '<span class="cloud-ai-tool-note">' + esc(cloudTr("未选择（已清空）", "Nothing selected (cleared)")) + '</span>';
            }
            h += '</div>';
        }
        return h;
    }
    // get_report_pages：页面列表，当前页高亮并标注
    function cloudPagesResultHtml(r) {
        const pages = (r && Array.isArray(r.pages)) ? r.pages : [];
        if (!pages.length) return '<div class="cloud-ai-tool-empty">' + esc(cloudTr("没有页面。", "No pages.")) + '</div>';
        return '<ul class="cloud-ai-tool-list">' + pages.map(function (p) {
            p = p && typeof p === "object" ? p : {};
            const name = p.displayName || p.name || "";
            let h = '<li class="cloud-ai-tool-list-item' + (p.isActive ? ' is-active' : '') + '">' +
                '<i class="bi ' + (p.isActive ? 'bi-record-circle' : 'bi-circle') + '"></i>' +
                '<span class="cloud-ai-tool-list-name">' + esc(name) + '</span>';
            if (p.name && p.name !== name) h += '<span class="cloud-ai-tool-list-sub">' + esc(p.name) + '</span>';
            if (p.isActive) h += '<span class="cloud-ai-tool-badge">' + esc(cloudTr("当前页面", "Current page")) + '</span>';
            return h + '</li>';
        }).join("") + '</ul>';
    }
    // query_model_dax：列名 + 行表格（最多显示 20 行，超出标注「共 N 行，已截断」）
    function cloudDaxResultHtml(r) {
        r = r && typeof r === "object" ? r : {};
        const cols = Array.isArray(r.columns) ? r.columns : [];
        const rows = Array.isArray(r.rows) ? r.rows : [];
        if (!rows.length) {
            return '<div class="cloud-ai-tool-empty">' + esc(cloudT("cloud.dax_no_data")) + '</div>';
        }
        const shown = rows.slice(0, CLOUD_TOOL_PREVIEW_ROWS);
        const total = Math.max(typeof r.rowCount === "number" ? r.rowCount : 0, rows.length);
        let h = '<div class="cloud-ai-tool-table-wrap"><table class="cloud-ai-tool-table"><thead><tr>';
        cols.forEach(function (c) { h += '<th>' + esc(cloudToolValText(c)) + '</th>'; });
        h += '</tr></thead><tbody>';
        shown.forEach(function (row) {
            const arr = Array.isArray(row) ? row : cols.map(function (c) { return row ? row[c] : ""; });
            const n = Math.max(cols.length, arr.length);
            h += '<tr>';
            for (let i = 0; i < n; i++) h += '<td>' + esc(cloudToolValText(arr[i])) + '</td>';
            h += '</tr>';
        });
        h += '</tbody></table></div>';
        if (total > shown.length) {
            h += '<div class="cloud-ai-tool-note">' + esc(cloudToolFmt(
                cloudT("cloud.dax_truncated_rows"),
                { n: total, shown: shown.length })) + '</div>';
        }
        return h;
    }
    // get_model_schema：用人读结构化数据渲染紧凑卡片；model_facing 文本只用于回传模型
    function cloudSchemaResultHtml(r) {
        r = r && typeof r === "object" ? r : {};
        const human = (r.human && typeof r.human === "object") ? r.human : null;
        const tables = (human && Array.isArray(human.tables)) ? human.tables : [];
        const counts = (r.counts && typeof r.counts === "object") ? r.counts : {};
        const totalTables = Number(counts.tables) || tables.length;
        const totalCols = human && typeof human.columns === "number"
            ? human.columns : (Number(counts.columns) || 0);
        const totalMeasures = human && typeof human.measures === "number"
            ? human.measures : (Number(counts.measures) || 0);
        const isTruncated = !!(r.truncated || (human && human.truncated));
        if (!tables.length && !String(r.schema || "").trim()) {
            return '<div class="cloud-ai-tool-empty">' + esc(cloudT("cloud.schema_empty")) + '</div>';
        }
        let h = '<div class="cloud-ai-tool-schema">';
        h += '<div class="cloud-ai-tool-schema-head">' +
            esc(cloudToolFmt(cloudT("cloud.schema_summary"), { n: totalTables, cols: totalCols, ms: totalMeasures })) +
            (isTruncated ? ' <span class="cloud-ai-tool-schema-cut">' + esc(cloudT("cloud.schema_truncated")) + '</span>' : '') +
            '</div>';
        h += '<div class="cloud-ai-tool-schema-body">';
        tables.forEach(function (t) {
            if (!t || typeof t !== "object") return;
            h += '<div class="cloud-ai-tool-schema-table">';
            h += '<div class="cloud-ai-tool-schema-name">' + esc(t.name || "") +
                (t.hidden ? ' <span class="cloud-ai-tool-schema-tag">' + esc(cloudT("cloud.schema_hidden")) + '</span>' : '') +
                '</div>';
            const cols = Array.isArray(t.columns) ? t.columns : [];
            if (cols.length) {
                h += '<div class="cloud-ai-tool-schema-group">' + esc(cloudT("cloud.schema_col")) + ': ' +
                    cols.map(function (c) {
                        const nm = (c && c.name) || "";
                        const dt = (c && c.dtype) ? ' <span class="cloud-ai-tool-schema-dtype">' + esc(c.dtype) + '</span>' : '';
                        const hd = (c && c.hidden) ? ' <span class="cloud-ai-tool-schema-tag">' + esc(cloudT("cloud.schema_hidden")) + '</span>' : '';
                        return '<span class="cloud-ai-tool-schema-item">' + esc(nm) + dt + hd + '</span>';
                    }).join(', ') + '</div>';
            } else {
                h += '<div class="cloud-ai-tool-schema-group cloud-ai-tool-schema-none">' + esc(cloudT("cloud.schema_no_columns")) + '</div>';
            }
            const ms = Array.isArray(t.measures) ? t.measures : [];
            if (ms.length) {
                h += '<div class="cloud-ai-tool-schema-group">' + esc(cloudT("cloud.schema_measure")) + ': ' +
                    ms.map(function (m) {
                        const nm = (m && m.name) || "";
                        const dt = (m && m.dtype) ? ' <span class="cloud-ai-tool-schema-dtype">' + esc(m.dtype) + '</span>' : '';
                        const hd = (m && m.hidden) ? ' <span class="cloud-ai-tool-schema-tag">' + esc(cloudT("cloud.schema_hidden")) + '</span>' : '';
                        return '<span class="cloud-ai-tool-schema-item">' + esc(nm) + dt + hd + '</span>';
                    }).join(', ') + '</div>';
            } else {
                h += '<div class="cloud-ai-tool-schema-group cloud-ai-tool-schema-none">' + esc(cloudT("cloud.schema_no_measures")) + '</div>';
            }
            h += '</div>';
        });
        h += '</div></div>';
        return h;
    }
    // 其它工具：把成功结果概括成一句可读摘要
    function cloudToolSummaryText(name, r) {
        r = r && typeof r === "object" ? r : {};
        if (name === "navigate_to_page") {
            const page = r.page ? (r.page.displayName || r.page.name || "") : "";
            return cloudToolFmt(cloudTr("已跳转到页面：{page}", "Navigated to page: {page}"), { page: page });
        }
        if (name === "set_pbi_filter") {
            const scope = r.scope === "page" ? cloudTr("页面", "Page")
                : (r.scope === "visual" ? cloudTr("图表", "Visual") : cloudTr("报表", "Report"));
            const where = [scope, r.page || r.visual || ""].filter(Boolean).join(" · ");
            return cloudToolFmt(cloudTr("已设置筛选器：{where}（共 {n} 个）", "Filters applied: {where} ({n})"),
                { where: where, n: r.applied || 0 });
        }
        if (name === "set_pbi_slicer") {
            const vis = typeof r.visual === "string" ? r.visual : cloudToolValText(r.visual || "");
            const vals = Array.isArray(r.values) ? r.values : [];
            if (!vals.length) return cloudToolFmt(cloudTr("已清空切片器「{name}」", "Slicer \"{name}\" cleared"), { name: vis });
            return cloudToolFmt(cloudTr("已设置切片器「{name}」：{values}", "Slicer \"{name}\" set to: {values}"),
                { name: vis, values: vals.map(cloudSlicerValueText).join(cloudTr("、", ", ")) });
        }
        if (name === "get_bookmarks") {
            const list = (Array.isArray(r.bookmarks) ? r.bookmarks : []).map(function (b) {
                const dn = (b && (b.displayName || b.name)) || "";
                if (dn && b.name && dn !== b.name) return dn + cloudTr("（", " (") + b.name + cloudTr("）", ")");
                return dn;
            }).filter(Boolean);
            if (!list.length) return cloudTr("没有书签。", "No bookmarks.");
            return cloudToolFmt(cloudTr("共 {n} 个书签：{list}", "{n} bookmark(s): {list}"),
                { n: list.length, list: list.join(cloudTr("、", ", ")) });
        }
        if (name === "apply_bookmark") {
            return cloudToolFmt(cloudTr("已应用书签：{name}", "Bookmark applied: {name}"), { name: r.bookmark || "" });
        }
        if (name === "sort_visual") {
            const dir = r.direction === "asc" ? cloudTr("升序", "ascending") : cloudTr("降序", "descending");
            const field = r.table && r.sort_by ? r.table + "." + r.sort_by : (r.sort_by || "");
            return cloudToolFmt(cloudTr("已将图表「{visual}」按 {field} {dir} 排序", "Sorted visual \"{visual}\" by {field} ({dir})"),
                { visual: r.visual || "", field: field, dir: dir });
        }
        if (name === "get_current_pbi_context") {
            const page = r.activePage ? (r.activePage.displayName || r.activePage.name || "") : "";
            const n = Array.isArray(r.visuals) ? r.visuals.length : 0;
            return cloudToolFmt(cloudTr("已读取当前报表上下文：{report} · 页面 {page} · {n} 个图表", "Report context refreshed: {report} · page {page} · {n} visuals"),
                { report: r.report || "", page: page, n: n });
        }
        return "";
    }
    // send_message：成功显示「已发送到 XX」，失败显示「发送失败：原因」
    function cloudSendMessageResultHtml(r) {
        r = r && typeof r === "object" ? r : {};
        if (r.success) {
            const tgt = r.platform || r.platform_id || "";
            return '<div class="cloud-ai-tool-summary-text"><i class="bi bi-send-check"></i>' +
                esc(cloudToolFmt(cloudTr("已发送到 {platform}", "Sent to {platform}"), { platform: tgt })) + '</div>';
        }
        const why = r.error || cloudTr("未知错误", "Unknown error");
        return '<div class="cloud-ai-tool-summary-text cloud-ai-tool-error"><i class="bi bi-x-circle"></i>' +
            esc(cloudToolFmt(cloudTr("发送失败：{reason}", "Send failed: {reason}"), { reason: why })) + '</div>';
    }
    function cloudToolResultHtml(c) {
        if (c.status === "running") return '<div class="cloud-ai-tool-empty">' + esc(cloudTr("正在执行...", "Running...")) + '</div>';
        if (c.error) return '<pre class="cloud-ai-tool-pre error">' + esc(c.error) + '</pre>';
        const r = c.result;
        if (r === undefined) return '<div class="cloud-ai-tool-empty">' + esc(cloudTr("无返回", "No result")) + '</div>';
        if (c.name === "get_visuals_data") return cloudVisualsResultHtml(r);
        if (c.name === "get_filter_state") return cloudFilterStateHtml(r);
        if (c.name === "get_report_pages") return cloudPagesResultHtml(r);
        if (c.name === "query_model_dax") return cloudDaxResultHtml(r);
        if (c.name === "get_model_schema") return cloudSchemaResultHtml(r);
        if (c.name === "send_message") return cloudSendMessageResultHtml(r);
        if (r && typeof r === "object" && typeof r.error === "string" && !r.success) {
            return '<pre class="cloud-ai-tool-pre error">' + esc(r.error) + '</pre>';
        }
        const summary = cloudToolSummaryText(c.name, r);
        if (summary) return cloudToolSummaryLine(summary);
        return cloudToolJsonPre(r);
    }
    // 工具调用折叠卡片：每次调用一个 <details>，摘要行显示工具名与状态，展开看参数 / 结果
    function cloudToolCallsHtml(m) {
        const calls = (m && Array.isArray(m.toolCalls)) ? m.toolCalls : [];
        if (!calls.length) return "";
        const items = calls.map(function (c) {
            const status = c.status || "done";
            const label = status === "running" ? cloudTr("运行中", "Running")
                : (status === "error" ? cloudTr("失败", "Failed") : cloudTr("已完成", "Done"));
            const icon = status === "running" ? "bi-hourglass-split"
                : (status === "error" ? "bi-exclamation-circle" : "bi-check-circle");
            const args = c.argsText
                ? '<pre class="cloud-ai-tool-pre">' + esc(c.argsText) + '</pre>'
                : '<div class="cloud-ai-tool-empty">' + esc(cloudTr("无参数", "No arguments")) + '</div>';
            const result = cloudToolResultHtml(c);
            const open = status !== "running" ? " open" : "";
            return '<details class="cloud-ai-tool" data-status="' + esc(status) + '"' + open + '>' +
                '<summary class="cloud-ai-tool-summary"><i class="bi ' + icon + '"></i>' +
                '<span class="cloud-ai-tool-name">' + esc(c.name || "") + '</span>' +
                '<span class="cloud-ai-tool-status">' + esc(label) + '</span></summary>' +
                '<div class="cloud-ai-tool-body">' +
                '<div class="cloud-ai-tool-section"><div class="cloud-ai-tool-label">' + esc(cloudTr("参数", "Arguments")) + '</div>' + args + '</div>' +
                '<div class="cloud-ai-tool-section"><div class="cloud-ai-tool-label">' + esc(cloudTr("结果", "Result")) + '</div>' + result + '</div>' +
                '</div></details>';
        }).join("");
        return '<div class="cloud-ai-tools">' + items + '</div>';
    }
    // ============================================================
    // 回答级 A/B/C 溯源标签（参考 Posit commons 的 provenance governance）
    // ------------------------------------------------------------
    // 设计要点：标签不是 AI 自评，而是应用层按「本轮工具调用轨迹 + 回答文本」确定性派生。
    // 纯函数（无 DOM / 无状态），便于单测；同一份消息记录任何时候重算结果一致。
    //
    // 语义映射（commons → 灵枢）：
    //   A 已核实：commons 的 A 是「受治理 measure，口径可核对」。灵枢里等价物是所有直接来自
    //     Power BI 模型接口 / 平台回执的成功调用：读取类工具（get_current_pbi_context /
    //     get_report_pages / get_visuals_data / get_filter_state / get_bookmarks）以及成功的
    //     报表操作（navigate_to_page / set_pbi_filter / set_pbi_slicer / apply_bookmark /
    //     sort_visual）与外发消息（send_message）。回答里的数字/结论有实时报表或平台回执背书。
    //   B 有引用：commons 的 B 是「模型自写 SQL + 引用经审核口径，但未经 measure 核实」。
    //     灵枢没有模型自写查询，对应物是「回答里引用了外部/静态资料（http(s) 链接），但本轮
    //     没有拿到任何实时数据」——有出处、但未用实时报表核实。
    //     （commons 的「B 击败 A」规则在灵枢不适用：这里不存在模型自写查询，读取都走受治理
    //      的模型接口，所以只要本轮拿到实时数据就是 A，外部链接只在提示里注明数量。）
    //   C 未核实：本轮工具调用全部失败（含 get_visuals_data 所有图表都 error / 空结果），或
    //     根本没有工具调用却给出了含阿拉伯数字的回答（纯模型知识/记忆作答，数字无法追溯）。
    //   无标签：commons 的「纯解释无标记」——没有工具调用、没有外部链接、回答里也没有数字
    //     （寒暄、概念解释、操作指引等无需事实依据的简短回答）。
    //   生成中（streaming）或消息本身出错（error）不打标：还没有可核实的最终回答。
    // ============================================================
    const CLOUD_PROV_READ_TOOLS = ["get_current_pbi_context", "get_report_pages", "get_visuals_data", "get_filter_state", "get_bookmarks", "query_model_dax", "get_model_schema"];
    const CLOUD_PROV_ACTION_TOOLS = ["navigate_to_page", "set_pbi_filter", "set_pbi_slicer", "apply_bookmark", "sort_visual"];
    const CLOUD_PROV_SEND_TOOLS = ["send_message"];
    const CLOUD_PROV_LINK_RE = /https?:\/\/[^\s<>"'`)\]]+/gi;
    const CLOUD_PROV_META = {
        A: { icon: "bi-shield-check", zh: "已核实", en: "Verified" },
        B: { icon: "bi-quote", zh: "有引用", en: "Cited" },
        C: { icon: "bi-exclamation-triangle", zh: "未核实", en: "Unverified" },
    };

    function cloudProvToolKind(name) {
        if (CLOUD_PROV_READ_TOOLS.indexOf(name) >= 0) return "read";
        if (CLOUD_PROV_ACTION_TOOLS.indexOf(name) >= 0) return "action";
        if (CLOUD_PROV_SEND_TOOLS.indexOf(name) >= 0) return "send";
        return "other";
    }

    // 单个工具调用是否失败：status=error（抛异常 / send_message 返回 success:false），
    // 或返回体是 {error:"..."}（部分工具以对象形式报错而不抛出），或 success===false
    function cloudProvCallFailed(c) {
        if (!c) return true;
        if (c.status === "error") return true;
        const r = c.result;
        if (r && typeof r === "object") {
            if (r.success === false) return true;
            if (typeof r.error === "string" && r.error && r.success !== true) return true;
        }
        return false;
    }

    // 读取类调用是否真的拿到了数据：
    // get_visuals_data 即使 status=done 也可能每个图表都 error（不支持 exportData）或返回空表，
    // 这种不算拿到实时数据；其余读取工具只要没有报错就算成功。
    function cloudProvReadOk(c) {
        if (!c || cloudProvCallFailed(c)) return false;
        const r = c.result;
        if (c.name === "get_visuals_data") {
            const vs = (r && Array.isArray(r.visuals)) ? r.visuals : [];
            return vs.some(function (v) {
                if (!v || v.error) return false;
                const rows = Array.isArray(v.rows) ? v.rows.length : 0;
                const cols = Array.isArray(v.columns) ? v.columns.length : 0;
                return rows > 0 || cols > 0;
            });
        }
        return true;
    }

    // 回答里的外部链接数（去重；去掉末尾标点）
    function cloudProvCountLinks(content) {
        const s = String(content == null ? "" : content);
        const m = s.match(CLOUD_PROV_LINK_RE);
        if (!m) return 0;
        const seen = {};
        let n = 0;
        m.forEach(function (u) {
            const k = String(u).replace(/[.,;:!?。，；：！？]+$/, "").toLowerCase();
            if (k && !seen[k]) { seen[k] = 1; n++; }
        });
        return n;
    }

    // 派生本轮回答的溯源标签。返回 null（不打标）或
    // { tag: "A"|"B"|"C", reads, readFails, actions, actionFails, sends, sendFails, otherFails, failed, links }
    function cloudProvenanceDerive(m) {
        const msg = m || {};
        if (msg.error || msg.streaming) return null;
        const content = String(msg.content == null ? "" : msg.content);
        if (!content.trim()) return null;
        const calls = Array.isArray(msg.toolCalls) ? msg.toolCalls : [];
        const p = { tag: null, reads: 0, readFails: 0, actions: 0, actionFails: 0, sends: 0, sendFails: 0, otherFails: 0, failed: 0, links: 0, running: 0 };
        calls.forEach(function (c) {
            if (c && c.status === "running") { p.running++; return; }
            const kind = cloudProvToolKind(c && c.name);
            if (kind === "read") { if (cloudProvReadOk(c)) p.reads++; else p.readFails++; }
            else if (kind === "action") { if (cloudProvCallFailed(c)) p.actionFails++; else p.actions++; }
            else if (kind === "send") { if (cloudProvCallFailed(c)) p.sendFails++; else p.sends++; }
            else if (cloudProvCallFailed(c)) p.otherFails++;
        });
        if (p.running > 0) return null; // 还有工具在跑，等这一轮结束再判
        p.links = cloudProvCountLinks(content);
        p.failed = p.readFails + p.actionFails + p.sendFails + p.otherFails;
        const ok = p.reads + p.actions + p.sends;
        if (ok > 0) p.tag = "A";
        else if (p.links > 0) p.tag = "B";
        else if (p.failed > 0) p.tag = "C";
        else if (/\d/.test(content)) p.tag = "C";
        return p.tag ? p : null;
    }

    // 渲染时取标签：优先用随消息保存的那份；缺失（例如旧消息）则按工具轨迹现算
    function cloudProvenanceFor(m) {
        if (!m || m.role !== "assistant") return null;
        if (m.provenance && typeof m.provenance === "object" && m.provenance.tag) return m.provenance;
        return cloudProvenanceDerive(m);
    }

    // 把标签随消息记录保存（无标签时写 null），供重渲染 / 重载后直接复用
    function cloudAttachProvenance(m) {
        if (!m || m.role !== "assistant") return null;
        const p = cloudProvenanceDerive(m);
        m.provenance = p && p.tag ? p : null;
        return m.provenance;
    }

    // 判定原因（tooltip 文案），中英双语
    function cloudProvenanceTip(p) {
        if (!p || !p.tag) return "";
        const zh = [];
        const en = [];
        if (p.reads) { zh.push("本轮读取实时报表数据 " + p.reads + " 次"); en.push("read live report data " + p.reads + " time(s)"); }
        if (p.actions) { zh.push("成功执行报表操作 " + p.actions + " 次"); en.push("performed " + p.actions + " report action(s)"); }
        if (p.sends) { zh.push("成功发送消息 " + p.sends + " 条"); en.push("sent " + p.sends + " message(s)"); }
        if (p.links) { zh.push("引用外部链接 " + p.links + " 个"); en.push("cited " + p.links + " external link(s)"); }
        if (p.failed) { zh.push("工具调用失败 " + p.failed + " 次"); en.push(p.failed + " tool call(s) failed"); }
        if (p.tag === "C" && !p.failed && !p.links && !p.reads && !p.actions && !p.sends) {
            zh.push("未读取实时数据，回答含数值，可能来自模型记忆");
            en.push("no live data read; the answer contains figures that may come from model memory");
        }
        const verdict = {
            A: ["判定：已核实（依据来自实时报表或平台回执）", "Verdict: Verified (backed by live report data or a platform receipt)"],
            B: ["判定：有引用（引用了外部资料，未经实时报表数据核实）", "Verdict: Cited (external material, not checked against live report data)"],
            C: ["判定：未核实", "Verdict: Unverified"],
        }[p.tag] || ["", ""];
        zh.push(verdict[0]);
        en.push(verdict[1]);
        return cloudTr(zh.join("；"), en.join("; "));
    }

    // 徽章 HTML：A 绿盾 / B 蓝引文 / C 黄警告；title 悬停提示 + hover/focus 时展开原因文字
    function cloudProvenanceBadgeHtml(p) {
        if (!p || !p.tag || !CLOUD_PROV_META[p.tag]) return "";
        const meta = CLOUD_PROV_META[p.tag];
        const label = cloudTr(meta.zh, meta.en);
        const tip = cloudProvenanceTip(p);
        return '<div class="cloud-ai-prov" data-prov="' + p.tag + '">' +
            '<span class="cloud-ai-prov-badge" tabindex="0" title="' + esc(tip) + '" aria-label="' + esc(label + " — " + tip) + '">' +
            '<i class="bi ' + meta.icon + '" aria-hidden="true"></i>' + esc(label) + '</span>' +
            '<span class="cloud-ai-prov-why">' + esc(tip) + '</span>' +
            '</div>';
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
            const tools = cloudToolCallsHtml(m);
            const hasContent = !!(m.content && String(m.content).trim());
            let contentHtml = "";
            if (hasContent) {
                contentHtml = '<div class="cloud-ai-md markdown-content">' + cloudRenderMarkdown(m.content) + '</div>';
            } else if (m.streaming && !tools) {
                contentHtml = '<div class="cloud-ai-thinking">' + esc(t("思考中...", "Thinking...")) + '</div>';
            }
            if (m.streaming && hasContent) contentHtml += '<span class="cloud-ai-cursor"></span>';
            const notice = m.notice ? '<div class="cloud-ai-notice">' + esc(m.notice) + '</div>' : '';
            const provHtml = m.streaming ? "" : cloudProvenanceBadgeHtml(cloudProvenanceFor(m));
            return '<div class="cloud-ai-row assistant">' +
                '<div class="cloud-ai-avatar"><i class="bi bi-robot"></i></div>' +
                '<div class="cloud-ai-body' + (m.error ? ' error' : '') + '">' + tools + contentHtml + notice + provHtml + '</div>' +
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
    // ---- 输入框 @ 可视化元素 ----
    // 检测光标前是否正在输入 @ 查询：返回 { start, end, query } 或 null。
    // 仅在 '@' 位于行首/空白/标点之后、且其后不含空白或方括号时触发（避免把邮箱或已插入的 @[标题] 当查询）。
    function cloudMentionTrigger(text, caret) {
        const s = String(text == null ? "" : text);
        const pos = Math.max(0, Math.min(typeof caret === "number" ? caret : s.length, s.length));
        const before = s.slice(0, pos);
        const at = before.lastIndexOf("@");
        if (at < 0) return null;
        if (at > 0 && !/[\s(（,，;；:：]/.test(before.charAt(at - 1))) return null;
        const query = before.slice(at + 1);
        if (/[\s\[\]]/.test(query)) return null;
        return { start: at, end: pos, query: query };
    }
    function cloudMentionLabel(v) {
        if (!v) return "";
        return String(v.title || v.name || "").trim();
    }
    // 按查询词过滤当前页图表：标题/Name 前缀匹配优先，其次包含匹配；空查询返回前 12 个
    function cloudMentionCandidates(visuals, query) {
        const list = (Array.isArray(visuals) ? visuals : []).filter(function (v) { return v && (v.title || v.name); });
        const q = cloudNorm(query);
        if (!q) return list.slice(0, 12);
        const scored = [];
        list.forEach(function (v) {
            const t = cloudNorm(v.title);
            const n = cloudNorm(v.name);
            if (t === q || n === q) scored.push({ v: v, s: 0 });
            else if (t.indexOf(q) === 0 || n.indexOf(q) === 0) scored.push({ v: v, s: 1 });
            else if (t.indexOf(q) >= 0 || n.indexOf(q) >= 0) scored.push({ v: v, s: 2 });
        });
        scored.sort(function (a, b) { return a.s - b.s; });
        return scored.slice(0, 12).map(function (x) { return x.v; });
    }
    // 把 [start, end) 的 "@查询" 替换为 "@[标题] "
    function cloudMentionInsert(text, start, end, visual) {
        const s = String(text == null ? "" : text);
        const label = cloudMentionLabel(visual);
        if (!label) return s;
        const st = Math.max(0, Math.min(start, s.length));
        const en = Math.max(st, Math.min(end, s.length));
        return s.slice(0, st) + "@[" + label + "] " + s.slice(en).replace(/^\s+/, "");
    }
    // 解析文本中的 @[标题]：返回 [{ label, visual|null }]（按出现顺序去重）
    function cloudParseMentions(text, visuals) {
        const s = String(text == null ? "" : text);
        const list = Array.isArray(visuals) ? visuals : [];
        const re = /@\[([^\[\]\n]+)\]/g;
        const out = [];
        const seen = {};
        let m;
        while ((m = re.exec(s))) {
            const label = m[1].trim();
            const key = cloudNorm(label);
            if (!key || seen[key]) continue;
            seen[key] = true;
            const hit = list.find(function (v) {
                return v && (cloudNorm(v.title) === key || cloudNorm(v.name) === key);
            }) || null;
            out.push({ label: label, visual: hit });
        }
        return out;
    }
    function cloudMentionVisuals() {
        const o = state.contextObj;
        return (o && Array.isArray(o.visuals)) ? o.visuals : [];
    }
    function cloudMentionClose() {
        state.mention = { open: false, items: [], index: 0, start: -1, end: -1 };
    }
    function cloudMentionRender() {
        const box = $("cloud-ai-mentions");
        if (!box) return;
        if (!state.mention.open) { box.classList.add("d-none"); box.innerHTML = ""; return; }
        const items = state.mention.items || [];
        if (!items.length) {
            box.innerHTML = '<div class="cloud-ai-mention-empty">' + esc(cloudTr("当前页面没有匹配的图表", "No matching visuals on this page")) + '</div>';
        } else {
            box.innerHTML = items.map(function (v, i) {
                const active = i === state.mention.index ? " is-active" : "";
                return '<button type="button" class="cloud-ai-mention-item' + active + '" role="option" data-idx="' + i + '"' +
                    ' onmousedown="cloudMentionPick(event, ' + i + ')">' +
                    '<i class="bi bi-bar-chart"></i>' +
                    '<span class="cloud-ai-mention-title">' + esc(cloudMentionLabel(v)) + '</span>' +
                    '<span class="cloud-ai-mention-type">' + esc(v.type || "") + '</span></button>';
            }).join("");
        }
        box.classList.remove("d-none");
    }
    // 输入框 oninput：自动增高 + 维护 @ 下拉
    function cloudAiInput(ta) {
        cloudAiAutoGrow(ta);
        if (!ta) return;
        const text = String(ta.value || "");
        const caret = typeof ta.selectionStart === "number" ? ta.selectionStart : text.length;
        const trig = cloudMentionTrigger(text, caret);
        if (!trig) {
            if (state.mention.open) { cloudMentionClose(); cloudMentionRender(); }
            return;
        }
        state.mention = {
            open: true,
            items: cloudMentionCandidates(cloudMentionVisuals(), trig.query),
            index: 0, start: trig.start, end: trig.end,
        };
        cloudMentionRender();
        // 尚未采集过上下文时异步刷新一次（不阻塞输入）
        if (!state.contextObj && typeof cloudSyncContext === "function") {
            Promise.resolve().then(cloudSyncContext).then(function () {
                if (!state.mention.open) return;
                const t2 = String(ta.value || "");
                const c2 = typeof ta.selectionStart === "number" ? ta.selectionStart : t2.length;
                const tg2 = cloudMentionTrigger(t2, c2);
                if (!tg2) return;
                state.mention.items = cloudMentionCandidates(cloudMentionVisuals(), tg2.query);
                state.mention.index = 0;
                state.mention.start = tg2.start;
                state.mention.end = tg2.end;
                cloudMentionRender();
            }).catch(function () {});
        }
    }
    function cloudMentionPick(ev, idx) {
        if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
        const items = state.mention.items || [];
        const v = items[typeof idx === "number" ? idx : state.mention.index];
        if (!v) return;
        const ta = $("cloud-ai-text");
        if (!ta) return;
        const text = String(ta.value || "");
        const start = state.mention.start >= 0 ? state.mention.start : text.length;
        const end = state.mention.end >= 0 ? state.mention.end : text.length;
        const token = "@[" + cloudMentionLabel(v) + "] ";
        ta.value = cloudMentionInsert(text, start, end, v);
        const caret = Math.min(ta.value.length, start + token.length);
        try { if (typeof ta.setSelectionRange === "function") ta.setSelectionRange(caret, caret); } catch (_) {}
        cloudMentionClose();
        cloudMentionRender();
        cloudAiAutoGrow(ta);
    }
    // 发送时把 @[标题] 对应的图表实时数据附到给 AI 的用户消息里；取不到数据时保留标题不阻塞发送
    async function cloudEnrichMentions(text) {
        const refs = cloudParseMentions(text, cloudMentionVisuals());
        if (!refs.length) return text;
        const names = refs.filter(function (r) { return r.visual && r.visual.name; })
            .map(function (r) { return r.visual.name; });
        let data = null;
        if (names.length) {
            try { data = await cloudToolGetVisualsData({ visual_names: names }); } catch (_) { data = null; }
        }
        const byName = {};
        if (data && Array.isArray(data.visuals)) {
            data.visuals.forEach(function (v) { if (v && v.name) byName[v.name] = v; });
        }
        const blocks = refs.map(function (r, i) {
            const v = r.visual;
            const head = "【引用图表 " + (i + 1) + "】" + r.label +
                (v && v.type ? "（" + v.type + "）" : "") +
                (v && v.name && v.name !== r.label ? " · " + v.name : "");
            const item = v && v.name ? byName[v.name] : null;
            if (item && !item.error) return head + "\n" + cloudToolResultText({ visuals: [item] }, 6000);
            if (item && item.error) return head + "\n（未能读取该图表数据：" + item.error + "）";
            return head + "\n（未能读取该图表的实时数据，仅保留标题）";
        });
        return text + "\n\n【用户 @ 引用的图表数据（供回答与发送使用）】\n" + blocks.join("\n");
    }
    function cloudAiKeyDown(e) {
        if (state.mention.open) {
            const items = state.mention.items || [];
            if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length) {
                e.preventDefault();
                const n = items.length;
                state.mention.index = (state.mention.index + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
                cloudMentionRender();
                return;
            }
            if ((e.key === "Enter" || e.key === "Tab") && items.length) {
                e.preventDefault();
                cloudMentionPick(null, state.mention.index);
                return;
            }
            if (e.key === "Escape") {
                e.preventDefault();
                cloudMentionClose();
                cloudMentionRender();
                return;
            }
        }
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            cloudAiSend();
        }
    }

    // ---- 报表副驾驶工具（在嵌入的 Power BI 报表上执行；后端只透传 tool_calls / 工具结果） ----
    // 不限制常规工具轮次：一直循环到模型不再返回 tool_calls；MAX_ROUNDS 仅作死循环兜底
    const CLOUD_AI_MAX_ROUNDS = 60;
    // 同一工具 + 相同参数连续出现 2 次即判定为死循环，直接停止
    const CLOUD_AI_REPEAT_LIMIT = 2;
    const CLOUD_VISUAL_ROW_LIMIT = 200;

    // 键顺序无关的稳定 JSON，用于比较两次工具调用的参数是否相同
    function cloudStableJson(v) {
        try {
            if (v === null || typeof v !== "object") {
                const s = JSON.stringify(v);
                return s === undefined ? String(v) : s;
            }
            if (Array.isArray(v)) return "[" + v.map(cloudStableJson).join(",") + "]";
            return "{" + Object.keys(v).sort().map(function (k) {
                return JSON.stringify(k) + ":" + cloudStableJson(v[k]);
            }).join(",") + "}";
        } catch (_) { return String(v); }
    }
    function cloudToolCallSig(tc) {
        const fn = (tc && tc.function) || {};
        let a = fn.arguments;
        if (typeof a === "string") {
            const s = a.trim();
            if (!s) a = "{}";
            else {
                try { a = cloudStableJson(JSON.parse(s)); } catch (_) { a = s; }
            }
        } else {
            a = cloudStableJson(a === undefined || a === null ? {} : a);
        }
        return (fn.name || "") + "|" + a;
    }

    function cloudNorm(s) {
        return String(s == null ? "" : s).trim().toLowerCase();
    }
    function cloudRequireReport() {
        const rep = state.embed;
        if (!rep || typeof rep.getPages !== "function") {
            throw new Error(cloudTr("报表尚未加载完成，请等待报表加载后再试。", "The report is not ready yet. Wait for it to finish loading and try again."));
        }
        return rep;
    }
    async function cloudActivePage(rep) {
        const pages = (await rep.getPages()) || [];
        const active = pages.find(function (p) { return p && p.isActive; }) || pages[0];
        if (!active) throw new Error(cloudTr("当前报表没有可用页面。", "The report has no pages."));
        return active;
    }
    // 按唯一 Name 或标题查找图表（优先当前页，再查其他页）
    async function cloudFindVisual(rep, query) {
        const q = cloudNorm(query);
        if (!q) return null;
        const pages = (await rep.getPages()) || [];
        const ordered = pages.filter(function (p) { return p && p.isActive; })
            .concat(pages.filter(function (p) { return p && !p.isActive; }));
        for (const p of ordered) {
            let visuals = [];
            try { visuals = (await p.getVisuals()) || []; } catch (_) {}
            for (const v of visuals) {
                if (cloudNorm(v.name) === q || cloudNorm(v.title) === q) return { page: p, visual: v };
            }
        }
        return null;
    }
    async function cloudRequireVisual(rep, name) {
        const hit = await cloudFindVisual(rep, name);
        if (!hit) {
            throw new Error(cloudTr("未找到图表或切片器「" + (name || "") + "」，请先用 get_current_pbi_context 查看可用名称。",
                "Visual or slicer not found: \"" + (name || "") + "\". Use get_current_pbi_context to list available names."));
        }
        return hit;
    }

    async function cloudToolGetCurrentPbiContext() {
        cloudRequireReport();
        const ctx = await cloudCollectContext();
        if (!ctx) throw new Error(cloudTr("当前报表没有活动页面。", "The report has no active page."));
        state.context = ctx.text;
        state.contextObj = ctx;
        updateContextChip();
        return ctx;
    }

    async function cloudToolGetReportPages() {
        const rep = cloudRequireReport();
        const pages = (await rep.getPages()) || [];
        return {
            pages: pages.map(function (p) {
                return { name: p.name, displayName: p.displayName || p.name, isActive: !!p.isActive };
            }),
        };
    }

    async function cloudToolNavigateToPage(args) {
        const rep = cloudRequireReport();
        const a = args || {};
        const wanted = a.page_name || a.pageName || a.page || a.name || "";
        const pages = (await rep.getPages()) || [];
        const q = cloudNorm(wanted);
        const target = pages.find(function (p) { return cloudNorm(p.name) === q || cloudNorm(p.displayName) === q; });
        if (!target) {
            throw new Error(cloudTr("未找到页面「" + wanted + "」。可用页面：" + pages.map(function (p) { return p.displayName || p.name; }).join("、"),
                "Page not found: \"" + wanted + "\". Available pages: " + pages.map(function (p) { return p.displayName || p.name; }).join(", ")));
        }
        if (typeof rep.setPage !== "function") {
            throw new Error(cloudTr("当前 SDK 不支持 setPage 页面跳转。", "setPage is not supported by the current SDK."));
        }
        await rep.setPage(target.name);
        try { await cloudSyncContext(); } catch (_) {}
        return { success: true, page: { name: target.name, displayName: target.displayName || target.name } };
    }

    // 无数据可导出的装饰性图表类型（读取数据时跳过）
    const CLOUD_NON_DATA_VISUALS = ["textbox", "shape", "image", "actionButton", "pageNavigator", "bookmarkNavigator"];

    // ---- exportData 响应解析 ----
    // powerbi-client 2.22.3：visual.exportData(exportDataType, rows) 返回 IExportDataResult { data: string }，
    // data 是 CSV 文本（首行表头、\r\n 分行、字段按 RFC 4180 引号转义）；同时兼容旧式 { columns, rows } 对象。
    function cloudRedact(text) {
        return String(text == null ? "" : text)
            .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "[token]")
            .replace(/[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/g, "[token]")
            .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [token]");
    }
    function cloudRawPreview(v, max) {
        const limit = max || 300;
        let s = "";
        try {
            s = typeof v === "string" ? v : JSON.stringify(v);
        } catch (_) { s = String(v); }
        if (s === undefined) s = String(v);
        s = cloudRedact(s).replace(/\s+/g, " ").trim();
        return s.length > limit ? s.slice(0, limit) + "…" : s;
    }
    function cloudParseCsv(text) {
        const s = String(text == null ? "" : text).replace(/^\uFEFF/, "");
        const out = [];
        let row = [];
        let field = "";
        let inQuotes = false;
        const pushRow = function () {
            if (row.length > 1 || row[0] !== "") out.push(row);
            row = [];
        };
        for (let i = 0; i < s.length; i++) {
            const ch = s[i];
            if (inQuotes) {
                if (ch === '"') {
                    if (s[i + 1] === '"') { field += '"'; i++; }
                    else inQuotes = false;
                } else field += ch;
            } else if (ch === '"') {
                inQuotes = true;
            } else if (ch === ",") {
                row.push(field);
                field = "";
            } else if (ch === "\r" || ch === "\n") {
                if (ch === "\r" && s[i + 1] === "\n") i++;
                row.push(field);
                field = "";
                pushRow();
            } else {
                field += ch;
            }
        }
        if (field !== "" || row.length) {
            row.push(field);
            pushRow();
        }
        return out;
    }
    // CSV 单元格：纯数字转为 number 便于模型直接计算；保留原值（千分位、百分比、日期、带前导零的编码等）
    function cloudCsvCell(v) {
        const s = String(v == null ? "" : v);
        const t = s.trim();
        if (/^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(t)) return Number(t);
        return s;
    }
    function cloudExportDataToTable(data) {
        let csv = null;
        if (typeof data === "string") {
            csv = data;
        } else if (data && typeof data === "object") {
            if (typeof data.data === "string") {
                csv = data.data;
            } else if (Array.isArray(data.rows)) {
                return {
                    shape: "rows",
                    columns: ((data.columns) || []).map(function (c) { return (c && (c.displayName || c.name)) || ""; }),
                    rows: data.rows,
                };
            } else if (data.data && Array.isArray(data.data.rows)) {
                return {
                    shape: "rows",
                    columns: ((data.data.columns) || []).map(function (c) { return (c && (c.displayName || c.name)) || ""; }),
                    rows: data.data.rows,
                };
            }
        }
        if (csv === null) {
            return { shape: data == null ? "null" : typeof data, columns: [], rows: [] };
        }
        const table = cloudParseCsv(csv);
        if (!table.length) return { shape: "csv-empty", columns: [], rows: [] };
        const columns = table[0].map(function (c) { return String(c == null ? "" : c); });
        const rows = table.slice(1).map(function (r) {
            const cells = r.map(cloudCsvCell);
            while (cells.length < columns.length) cells.push("");
            return cells;
        });
        return { shape: "csv", columns: columns, rows: rows };
    }
    function cloudExportErrText(e) {
        if (e == null) return "Unknown error";
        if (typeof e === "string") return e;
        const body = e.body !== undefined ? e.body : e;
        let msg = "";
        if (typeof body === "string") msg = body;
        else if (body && typeof body === "object") {
            const m = body.detailedMessage || body.message || (body.error && (body.error.message || body.error.code)) || body.code || "";
            msg = typeof m === "string" ? m : (m ? JSON.stringify(m) : "");
            if (!msg) msg = cloudRawPreview(body);
        }
        if (e.statusCode) return cloudRedact("HTTP " + e.statusCode + (msg ? ": " + msg : ""));
        return cloudRedact(msg || cloudRawPreview(e));
    }
    function cloudLogExportDiag(message, fields, level) {
        try {
            const a = api();
            if (typeof a.log_js_diagnostic === "function") {
                const p = a.log_js_diagnostic(message, fields || {}, level || "warn");
                if (p && typeof p.catch === "function") p.catch(function () {});
            }
        } catch (_) {}
    }
    function cloudDelay(ms) {
        return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }
    // 切页后图表需要时间渲染：等待 report 的 rendered 事件，超时后照常继续
    function cloudWaitRendered(rep, ms) {
        return new Promise(function (resolve) {
            let done = false;
            let timer = null;
            const finish = function () {
                if (done) return;
                done = true;
                if (timer !== null) { try { clearTimeout(timer); } catch (_) {} }
                try { if (rep && typeof rep.off === "function") rep.off("rendered", finish); } catch (_) {}
                resolve();
            };
            timer = setTimeout(finish, ms || 1200);
            try {
                if (rep && typeof rep.on === "function") rep.on("rendered", finish);
            } catch (_) { finish(); }
        });
    }

    async function cloudToolGetVisualsData(args) {
        const rep = cloudRequireReport();
        const a = args || {};
        const models = cloudPbiSdk().models;
        const exportType = (models && models.ExportDataType && models.ExportDataType.Summarized !== undefined)
            ? models.ExportDataType.Summarized : 0;
        let names = a.visual_names || a.visualNames || [];
        if (typeof names === "string") names = [names];
        const targets = [];
        if (Array.isArray(names) && names.length) {
            for (const n of names) targets.push(await cloudRequireVisual(rep, n));
        } else {
            const active = await cloudActivePage(rep);
            const visuals = (await active.getVisuals()) || [];
            visuals.forEach(function (v) { targets.push({ page: active, visual: v }); });
        }
        // 非当前页的图表未渲染，exportData 会返回空：先切到其所在页、等渲染完成再导出，结束后切回原页面
        let startPage = null;
        let currentPage = null;
        try {
            const pages = (await rep.getPages()) || [];
            const act = pages.find(function (p) { return p && p.isActive; });
            startPage = act ? act.name : null;
            currentPage = startPage;
        } catch (_) {}
        const results = [];
        for (const t of targets) {
            const v = t.visual;
            const item = {
                name: v.name,
                title: v.title || "",
                type: v.type || "",
                page: t.page ? (t.page.displayName || t.page.name) : "",
            };
            if (CLOUD_NON_DATA_VISUALS.indexOf(v.type) >= 0) continue;
            if (typeof v.exportData !== "function") {
                item.error = cloudTr("该图表不支持 exportData 数据导出。", "exportData is not supported for this visual.");
                results.push(item);
                continue;
            }
            try {
                const targetPage = t.page && t.page.name ? t.page.name : "";
                if (targetPage && targetPage !== currentPage && typeof rep.setPage === "function") {
                    await rep.setPage(targetPage);
                    currentPage = targetPage;
                    await cloudWaitRendered(rep, 1200);
                }
                // rows 必须显式传数值：SDK 以 {rows, exportDataType} 发给服务端，省略 rows 会被拒。
                // 图表刚渲染完时服务端偶发返回空（body 为 null/空串），空结果时稍等重试一次。
                let table = null;
                let raw = null;
                for (let attempt = 0; attempt < 2; attempt++) {
                    raw = await v.exportData(exportType, CLOUD_VISUAL_ROW_LIMIT);
                    table = cloudExportDataToTable(raw);
                    if (table.columns.length || table.rows.length) break;
                    if (attempt === 0) await cloudDelay(300);
                }
                const rows = table.rows;
                item.columns = table.columns;
                item.rows = rows.slice(0, CLOUD_VISUAL_ROW_LIMIT);
                item.rowCount = rows.length;
                if (rows.length > CLOUD_VISUAL_ROW_LIMIT) item.truncated = true;
                if (!item.columns.length && !rows.length) {
                    // 不再静默返回空：把原始响应摘要交给模型并落日志，便于定位
                    item.empty = true;
                    item.rawPreview = cloudRawPreview(raw);
                    item.note = cloudTr(
                        "exportData 返回了空数据（响应格式：" + table.shape + "）。",
                        "exportData returned no data (response shape: " + table.shape + ").");
                    cloudLogExportDiag("get_visuals_data: exportData 返回空", {
                        visual: v.name, type: v.type || "", page: item.page,
                        shape: table.shape, rawPreview: item.rawPreview,
                    }, "warn");
                } else {
                    cloudLogExportDiag("get_visuals_data: exportData 成功", {
                        visual: v.name, type: v.type || "", page: item.page,
                        shape: table.shape, columns: item.columns.length, rows: item.rowCount,
                        rawPreview: cloudRawPreview(raw, 160),
                    }, "info");
                }
            } catch (e) {
                item.error = cloudExportErrText(e);
                item.rawPreview = cloudRawPreview(e);
                cloudLogExportDiag("get_visuals_data: exportData 异常", {
                    visual: v.name, type: v.type || "", page: item.page,
                    statusCode: (e && e.statusCode) || 0, error: item.error, rawPreview: item.rawPreview,
                }, "warn");
            }
            results.push(item);
        }
        // 恢复到最初的页面，避免副驾驶在后台悄悄切走用户正在看的页面
        if (currentPage && startPage && currentPage !== startPage && typeof rep.setPage === "function") {
            try { await rep.setPage(startPage); } catch (_) {}
        }
        return { visuals: results };
    }

    async function cloudToolGetFilterState(args) {
        const rep = cloudRequireReport();
        const a = args || {};
        const scope = String(a.scope || "report").toLowerCase();
        if (scope === "page") {
            const page = await cloudActivePage(rep);
            const filters = typeof page.getFilters === "function" ? ((await page.getFilters()) || []) : [];
            return { scope: "page", page: { name: page.name, displayName: page.displayName || page.name }, filters: filters };
        }
        if (scope === "visual") {
            const name = a.visual_name || a.visualName || "";
            const hit = await cloudRequireVisual(rep, name);
            const v = hit.visual;
            const out = { scope: "visual", visual: { name: v.name, title: v.title || "" }, filters: [] };
            if (typeof v.getFilters === "function") {
                try { out.filters = (await v.getFilters()) || []; } catch (_) {}
            }
            if (typeof v.getSlicerState === "function") {
                try {
                    const st = await v.getSlicerState();
                    if (st && st.targets && st.targets.length) {
                        out.slicerState = st;
                        out.slicerValues = cloudSlicerValues(st);
                    }
                } catch (_) {}
            }
            return out;
        }
        const filters = typeof rep.getFilters === "function" ? ((await rep.getFilters()) || []) : [];
        return { scope: "report", filters: filters };
    }

    async function cloudToolSetPbiFilter(args) {
        const rep = cloudRequireReport();
        const a = args || {};
        const scope = String(a.scope || "report").toLowerCase();
        const raw = a.filter;
        const filters = Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? [raw] : []);
        if (!filters.length) {
            throw new Error(cloudTr("缺少 filter 参数（应为筛选器对象或对象数组）。", "Missing filter argument (expected a filter object or array of objects)."));
        }
        if (scope === "page") {
            const page = await cloudActivePage(rep);
            if (typeof page.setFilters !== "function") {
                throw new Error(cloudTr("当前 SDK 不支持 page.setFilters。", "page.setFilters is not supported by the current SDK."));
            }
            await page.setFilters(filters);
            return { success: true, scope: "page", page: page.displayName || page.name, applied: filters.length };
        }
        if (scope === "visual") {
            const name = a.visual_name || a.visualName || "";
            const hit = await cloudRequireVisual(rep, name);
            const v = hit.visual;
            if (typeof v.setFilters !== "function") {
                throw new Error(cloudTr("当前 SDK 不支持 visual.setFilters。", "visual.setFilters is not supported by the current SDK."));
            }
            await v.setFilters(filters);
            return { success: true, scope: "visual", visual: v.name, applied: filters.length };
        }
        if (typeof rep.setFilters !== "function") {
            throw new Error(cloudTr("当前 SDK 不支持 report.setFilters。", "report.setFilters is not supported by the current SDK."));
        }
        await rep.setFilters(filters);
        return { success: true, scope: "report", applied: filters.length };
    }

    async function cloudToolSetPbiSlicer(args) {
        const rep = cloudRequireReport();
        const a = args || {};
        const name = a.visual_name || a.visualName || "";
        if (!name) throw new Error(cloudTr("缺少 visual_name 参数。", "Missing visual_name argument."));
        if (a.values === undefined || a.values === null) {
            throw new Error(cloudTr("缺少 values 参数（应为数组，空数组表示清空）。", "Missing values argument (expected an array; empty array clears)."));
        }
        // 兼容模型传对象形式的值（如 {value:"2026"}）：统一取出原始值再写入 slicerState
        const rawValues = Array.isArray(a.values) ? a.values : [a.values];
        const values = rawValues.map(function (val) {
            if (val && typeof val === "object") {
                if (val.value !== undefined) return val.value;
                if (val.displayValue !== undefined) return val.displayValue;
            }
            return val;
        });
        const hit = await cloudRequireVisual(rep, name);
        const v = hit.visual;
        if (typeof v.getSlicerState !== "function" || typeof v.setSlicerState !== "function") {
            throw new Error(cloudTr("该图表不是切片器或不支持 setSlicerState。", "This visual is not a slicer or does not support setSlicerState."));
        }
        const st = await v.getSlicerState();
        if (!st || !Array.isArray(st.targets) || !st.targets.length) {
            throw new Error(cloudTr("无法读取切片器「" + name + "」的筛选目标。", "Cannot read the filter targets of slicer \"" + name + "\"."));
        }
        // 保留原有 slicerState 模板（targets 等），只替换选中值
        const next = JSON.parse(JSON.stringify(st));
        if (!Array.isArray(next.filters) || !next.filters.length) {
            next.filters = [{ filterType: 1, values: values.slice(), targets: JSON.parse(JSON.stringify(st.targets)) }];
        } else {
            const f = next.filters[0];
            if (f.filterType === 0 && Array.isArray(f.conditions)) {
                // 高级筛选（条件式）：按值重写为 Is 条件
                f.conditions = values.map(function (val) { return { operator: "Is", value: val }; });
            } else {
                if (f.filterType === undefined) f.filterType = 1;
                f.values = values.slice();
                if (Array.isArray(f.conditions)) delete f.conditions;
            }
        }
        await v.setSlicerState(next);
        try { await cloudSyncContext(); } catch (_) {}
        const visName = String(v.name || hit.name || name || "");
        // 返回明确字段（ok / visual / values 均为字符串），前端与模型都直接可读
        return { ok: true, success: true, visual: visName, values: values.map(cloudSlicerValueText) };
    }

    async function cloudToolGetBookmarks() {
        const rep = cloudRequireReport();
        // powerbi-client 2.22.3：书签 API 在 report.bookmarksManager 上（Report 本身没有 getBookmarks）
        const bm = rep.bookmarksManager;
        if (!bm || typeof bm.getBookmarks !== "function") {
            throw new Error(cloudTr("当前 SDK 不支持 bookmarksManager.getBookmarks。", "bookmarksManager.getBookmarks is not supported by the current SDK."));
        }
        const raw = (await bm.getBookmarks()) || [];
        const list = Array.isArray(raw) ? raw : (Array.isArray(raw.bookmarks) ? raw.bookmarks : []);
        return {
            bookmarks: list.map(function (b) {
                return { name: (b && b.name) || "", displayName: (b && (b.displayName || b.name)) || "", state: b && b.state };
            }),
        };
    }

    async function cloudToolApplyBookmark(args) {
        const rep = cloudRequireReport();
        const a = args || {};
        const name = a.bookmark_name || a.bookmarkName || a.name || "";
        if (!name) throw new Error(cloudTr("缺少 bookmark_name 参数。", "Missing bookmark_name argument."));
        const bm = rep.bookmarksManager;
        if (!bm || typeof bm.apply !== "function") {
            throw new Error(cloudTr("当前 SDK 不支持 bookmarksManager.apply 应用书签。", "bookmarksManager.apply is not supported by the current SDK."));
        }
        await bm.apply(name);
        try { await cloudSyncContext(); } catch (_) {}
        return { success: true, bookmark: name };
    }

    // 解析 "Table.Field" / "Table[Field]" / "[Field]" 形态的列名
    function cloudSplitQualifiedColumn(raw) {
        const s = String(raw == null ? "" : raw).trim();
        let m = /^(.+?)\[([^\[\]]+)\]$/.exec(s);
        if (m) return { table: m[1].trim(), field: m[2].trim() };
        m = /^([^\.\[\]]+)\.(.+)$/.exec(s);
        if (m) return { table: m[1].trim(), field: m[2].trim() };
        return null;
    }
    // 把 sort_by / table 参数规整为 { table, field, kind }（kind: measure / column / ""）
    function cloudSortTarget(sortBy, tableArg) {
        let field = "";
        let table = String(tableArg || "").trim();
        let kind = "";
        if (sortBy && typeof sortBy === "object") {
            field = String(sortBy.field || sortBy.column || sortBy.measure || sortBy.name || "").trim();
            if (!table && sortBy.table) table = String(sortBy.table).trim();
            if (sortBy.measure) kind = "measure";
            else if (sortBy.column) kind = "column";
            else if (sortBy.kind === "measure" || sortBy.kind === "column") kind = sortBy.kind;
        } else {
            field = String(sortBy == null ? "" : sortBy).trim();
        }
        if (field) {
            const bracket = /^(.+?)\[([^\[\]]+)\]$/.exec(field);
            if (bracket) {
                if (!table) table = bracket[1].trim();
                field = bracket[2].trim();
            } else if (!table) {
                const dotted = /^([^\.\[\]]+)\.(.+)$/.exec(field);
                if (dotted) { table = dotted[1].trim(); field = dotted[2].trim(); }
            } else if (field.indexOf(table + ".") === 0) {
                field = field.slice(table.length + 1).trim();
            }
            if (/^\[.+\]$/.test(field)) field = field.slice(1, -1).trim();
        }
        return { table: table, field: field, kind: kind };
    }
    // 读取图表导出列的表头（"Table.Field" / "Table[Field]" 形态），用于反推排序字段所属的表
    async function cloudSortHeaders(v) {
        if (!v || typeof v.exportData !== "function") return [];
        const models = cloudPbiSdk().models;
        const exportType = (models && models.ExportDataType && models.ExportDataType.Summarized !== undefined)
            ? models.ExportDataType.Summarized : 0;
        try {
            const raw = await v.exportData(exportType, 1);
            if (typeof raw === "string") return (cloudParseCsv(raw)[0] || []).map(String);
            if (raw && typeof raw.data === "string") return (cloudParseCsv(raw.data)[0] || []).map(String);
            if (raw && Array.isArray(raw.columns)) {
                return raw.columns.map(function (c) {
                    if (!c) return "";
                    return typeof c === "string" ? c : String(c.name || c.displayName || "");
                });
            }
        } catch (_) {}
        return [];
    }
    function cloudTableFromHeaders(headers, field) {
        const want = cloudNorm(field);
        for (const h of headers) {
            const parsed = cloudSplitQualifiedColumn(h);
            if (parsed && cloudNorm(parsed.field) === want) return parsed.table;
        }
        return "";
    }

    async function cloudToolSortVisual(args) {
        const rep = cloudRequireReport();
        const a = args || {};
        const name = a.visual_name || a.visualName || "";
        const sortBy = a.sort_by || a.sortBy || "";
        if (!name || !sortBy) {
            throw new Error(cloudTr("缺少 visual_name 或 sort_by 参数。", "Missing visual_name or sort_by argument."));
        }
        const hit = await cloudRequireVisual(rep, name);
        const v = hit.visual;
        const target = cloudSortTarget(sortBy, a.table || a.table_name || a.tableName || "");
        if (!target.field) throw new Error(cloudTr("sort_by 不能为空。", "sort_by must not be empty."));
        if (typeof v.sortBy !== "function") {
            throw new Error(cloudTr("当前 SDK 不支持图表排序（缺少 sortBy / setSorting）。", "Visual sorting is not supported by the current SDK (no sortBy / setSorting)."));
        }
        let table = target.table;
        let headers = null;
        if (!table) {
            headers = await cloudSortHeaders(v);
            table = cloudTableFromHeaders(headers, target.field);
        }
        if (!table) {
            // 把图表实际可用的列名回给模型，便于它按「表名.字段名」重试
            const hint = (headers && headers.length) ? cloudTr(" 可用列：" + headers.slice(0, 20).join("、"), " Available columns: " + headers.slice(0, 20).join(", ")) : "";
            throw new Error(cloudTr(
                "无法确定排序字段「" + target.field + "」所属的表：请把 sort_by 写成「表名.字段名」或「表名[字段名]」，或额外传 table 参数。" + hint,
                "Cannot determine the table of sort field \"" + target.field + "\": pass sort_by as \"Table.Field\" / \"Table[Field]\" or add the table argument." + hint));
        }
        const dirRaw = String(a.direction || "desc").toLowerCase();
        const descending = dirRaw === "desc" || dirRaw === "descending";
        const models = cloudPbiSdk().models;
        const dirName = descending ? "Descending" : "Ascending";
        // powerbi-models SortDirection：Ascending = 1，Descending = 2
        const dirEnum = (models && models.SortDirection && models.SortDirection[dirName] !== undefined)
            ? models.SortDirection[dirName] : (descending ? 2 : 1);
        // ISortByVisualRequest = { orderBy: { table, measure | column }, direction }
        // 未指明字段类型时先按度量值（measure）尝试，服务端拒绝后再按列（column）重试
        const kinds = target.kind ? [target.kind] : ["measure", "column"];
        let lastErr = null;
        let usedKind = "";
        for (const k of kinds) {
            const orderBy = { table: table };
            orderBy[k] = target.field;
            try {
                await v.sortBy({ orderBy: orderBy, direction: dirEnum });
                lastErr = null;
                usedKind = k;
                break;
            } catch (e) { lastErr = e; }
        }
        if (lastErr) throw lastErr;
        return {
            ok: true, success: true, visual: String(v.name || ""), table: table,
            sort_by: target.field, field_type: usedKind, direction: descending ? "desc" : "asc",
        };
    }

    // 消息平台匹配：AI 传来的 platform 可能是用户起的名字、平台类型或 id。
    // 顺序：名称精确 → 名称包含 → id 精确 → 平台类型（唯一或仅一个可用时）。
    // 返回 { platform } 或 { error }；已停用的平台直接报错，不发送。
    function cloudMatchPlatform(platforms, query) {
        const list = Array.isArray(platforms) ? platforms.filter(function (p) { return p && typeof p === "object"; }) : [];
        const fmtList = function (arr) {
            return arr.map(function (p) { return (p.name || p.id || "") + "(" + (p.platform || "") + ")"; }).join("、");
        };
        if (!list.length) {
            return { error: cloudTr("用户尚未配置任何消息平台，请先在「设置 → 集成 → Message Platforms」添加。",
                "No message platforms are configured. Add one in Settings → Integration → Message Platforms first.") };
        }
        const q = cloudNorm(query);
        if (!q) return { error: cloudTr("未指定目标消息平台。可用平台：" + fmtList(list), "No target platform specified. Available: " + fmtList(list)) };
        let cands = list.filter(function (p) { return cloudNorm(p.name) === q; });
        if (!cands.length) cands = list.filter(function (p) { return cloudNorm(p.name) && cloudNorm(p.name).indexOf(q) >= 0; });
        if (!cands.length) cands = list.filter(function (p) { return cloudNorm(p.id) === q; });
        if (!cands.length) cands = list.filter(function (p) { return cloudNorm(p.platform) === q; });
        if (!cands.length) {
            return { error: cloudToolFmt(cloudTr("未找到匹配的消息平台「{q}」。可用平台：{list}", "No message platform matches \"{q}\". Available: {list}"),
                { q: String(query == null ? "" : query), list: fmtList(list) }) };
        }
        if (cands.length > 1) {
            const en = cands.filter(function (p) { return p.enabled !== false; });
            if (en.length === 1) cands = en;
            else {
                return { error: cloudToolFmt(cloudTr("消息平台「{q}」匹配到多个，请说明具体是哪一个：{list}", "Platform \"{q}\" is ambiguous; specify one of: {list}"),
                    { q: String(query == null ? "" : query), list: fmtList(cands) }) };
            }
        }
        const hit = cands[0];
        if (hit.enabled === false) {
            return { error: cloudToolFmt(cloudTr("消息平台「{name}」已停用，请先在设置中启用。", "Message platform \"{name}\" is disabled; enable it in Settings first."),
                { name: hit.name || hit.id || hit.platform || "" }) };
        }
        return { platform: hit };
    }

    // 第 11 个工具 send_message：把 Markdown 内容（可选图片）发到已配置的消息平台
    async function cloudToolSendMessage(args) {
        const a = args || {};
        const content = String(a.content == null ? "" : a.content).trim();
        const image = a.image ? String(a.image).trim() : "";
        if (!content && !image) {
            return { success: false, error: cloudTr("消息内容不能为空。", "Message content is empty.") };
        }
        const br = api();
        if (typeof br.get_msg_platforms !== "function" || typeof br.msg_send !== "function") {
            return { success: false, error: cloudTr("当前环境不支持消息平台发送。", "Message sending is not available in this environment.") };
        }
        let listRes = null;
        try { listRes = await br.get_msg_platforms(); } catch (e) {
            return { success: false, error: errText(e) };
        }
        const platforms = (listRes && Array.isArray(listRes.platforms)) ? listRes.platforms : [];
        const m = cloudMatchPlatform(platforms, a.platform);
        if (!m.platform) {
            return {
                success: false, error: m.error,
                available: platforms.filter(function (p) { return p && p.enabled !== false; })
                    .map(function (p) { return { id: p.id, name: p.name || "", platform: p.platform || "" }; }),
            };
        }
        const target = m.platform;
        const label = target.name || target.id || target.platform || "";
        let r = null;
        try { r = await br.msg_send(target.id, content, image || null); } catch (e) {
            return { success: false, platform: label, platform_id: target.id, error: errText(e) };
        }
        if (r && r.success) {
            const out = { success: true, platform: label, platform_id: target.id, platform_type: target.platform || "" };
            if (r.message_id) out.message_id = r.message_id;
            if (image) out.image = image;
            return out;
        }
        return {
            success: false, platform: label, platform_id: target.id,
            error: (r && (r.error || r.msg || r.message)) || cloudTr("发送失败（未返回原因）", "Send failed (no reason given)"),
        };
    }

    // 第二条取数通道（Power BI REST executeQueries）：当前报表未关联数据集时给出明确错误
    function cloudRequireDataset() {
        const info = state.currentReport || {};
        const datasetId = String(info.datasetId || "").trim();
        if (!datasetId) {
            throw new Error(cloudT("cloud.err_no_dataset"));
        }
        return { workspaceId: String(info.workspaceId || ""), datasetId: datasetId };
    }

    // query_model_dax：对语义模型执行只读 DAX，最多返回 200 行（rowCount 为总行数）
    async function cloudToolQueryModelDax(args) {
        const a = args || {};
        const dax = String(a.dax == null ? "" : a.dax).trim();
        if (!dax) throw new Error(cloudT("cloud.err_missing_dax"));
        const br = api();
        if (!br || typeof br.cloudQueryDax !== "function") {
            throw new Error(cloudT("cloud.err_dax_unavailable"));
        }
        const ds = cloudRequireDataset();
        const res = await br.cloudQueryDax({ workspaceId: ds.workspaceId, datasetId: ds.datasetId, dax: dax });
        const out = res && typeof res === "object" ? res : {};
        const rows = Array.isArray(out.rows) ? out.rows : [];
        return {
            columns: Array.isArray(out.columns) ? out.columns : [],
            rows: rows,
            rowCount: typeof out.rowCount === "number" ? out.rowCount : rows.length,
            truncated: !!out.truncated,
        };
    }

    // get_model_schema：读取模型紧凑结构（表 / 列 / 度量值），可选按表过滤
    async function cloudToolGetModelSchema(args) {
        const a = args || {};
        const table = String(a.table == null ? "" : a.table).trim();
        const br = api();
        if (!br || typeof br.cloudModelSchema !== "function") {
            throw new Error(cloudT("cloud.err_schema_unavailable"));
        }
        const ds = cloudRequireDataset();
        const res = await br.cloudModelSchema({ workspaceId: ds.workspaceId, datasetId: ds.datasetId, table: table, lang: cloudLang() });
        const out = res && typeof res === "object" ? res : {};
        const counts = out.counts && typeof out.counts === "object" ? out.counts : {};
        return {
            model_facing: String(out.schema || ""),
            human: (out.human && typeof out.human === "object")
                ? {
                    tables: Array.isArray(out.human.tables) ? out.human.tables : [],
                    columns: Number(out.human.columns) || 0,
                    measures: Number(out.human.measures) || 0,
                    truncated: !!out.human.truncated,
                }
                : { tables: [], columns: 0, measures: 0, truncated: false },
            counts: { tables: counts.tables || 0, columns: counts.columns || 0, measures: counts.measures || 0 },
            truncated: !!out.truncated,
        };
    }

    const CLOUD_TOOL_HANDLERS = {
        get_current_pbi_context: cloudToolGetCurrentPbiContext,
        get_report_pages: cloudToolGetReportPages,
        navigate_to_page: cloudToolNavigateToPage,
        get_visuals_data: cloudToolGetVisualsData,
        get_filter_state: cloudToolGetFilterState,
        set_pbi_filter: cloudToolSetPbiFilter,
        set_pbi_slicer: cloudToolSetPbiSlicer,
        get_bookmarks: cloudToolGetBookmarks,
        apply_bookmark: cloudToolApplyBookmark,
        sort_visual: cloudToolSortVisual,
        send_message: cloudToolSendMessage,
        query_model_dax: cloudToolQueryModelDax,
        get_model_schema: cloudToolGetModelSchema,
    };

    // 执行单个工具调用；args 可为对象或 JSON 字符串。返回纯 JSON 可序列化的结果。
    async function cloudExecuteTool(name, args) {
        const fn = CLOUD_TOOL_HANDLERS[name];
        if (!fn) throw new Error(cloudTr("未知工具：" + name, "Unknown tool: " + name));
        let a = args;
        if (typeof a === "string") {
            try { a = JSON.parse(a); } catch (_) { a = {}; }
        }
        return await fn(a && typeof a === "object" ? a : {});
    }

    // 把一条工具结果裁剪为可回传模型的字符串：超长时优先减少各图表的行数（保持 JSON 合法），
    // 而不是从字符串中间截断（半截 JSON 会让模型读错数据）
    function cloudToolResultText(out, maxLen) {
        const limit = maxLen || 24000;
        let s = "";
        try { s = JSON.stringify(out); } catch (_) { s = JSON.stringify({ error: String(out) }); }
        if (s.length <= limit) return s;
        // DAX 查询结果（columns + rows）：超长时减半行数并标注截断，保持 JSON 合法
        if (out && Array.isArray(out.rows) && Array.isArray(out.columns)) {
            try {
                const copy = { columns: out.columns, rows: out.rows.slice(), rowCount: out.rowCount, truncated: true };
                let guard = 0;
                while (JSON.stringify(copy).length > limit && copy.rows.length > 1 && guard < 32) {
                    guard++;
                    copy.rows = copy.rows.slice(0, Math.max(1, Math.floor(copy.rows.length / 2)));
                }
                copy.rowsShown = copy.rows.length;
                s = JSON.stringify(copy);
                if (s.length <= limit) return s;
            } catch (_) { /* 回退摘要 */ }
        }
        if (out && Array.isArray(out.visuals)) {
            try {
                const copy = JSON.parse(JSON.stringify({ visuals: out.visuals }));
                const vis = copy.visuals;
                let guard = 0;
                while (JSON.stringify(copy).length > limit && guard < 64) {
                    guard++;
                    // 每次把行数最多的图表行数减半，并标注已截断
                    let best = null;
                    let bestRows = 1;
                    vis.forEach(function (v) {
                        if (v && Array.isArray(v.rows) && v.rows.length > bestRows) { best = v; bestRows = v.rows.length; }
                    });
                    if (!best) break;
                    best.rows = best.rows.slice(0, Math.floor(best.rows.length / 2));
                    best.truncated = true;
                    best.rowsShown = best.rows.length;
                }
                s = JSON.stringify(copy);
                if (s.length <= limit) return s;
            } catch (_) { /* 回退摘要 */ }
        }
        // 仍然超长：返回合法的 JSON 摘要，保留开头预览
        return JSON.stringify({ truncated: true, preview: s.slice(0, Math.max(0, limit - 80)) });
    }

    // 监听后端流式事件 cloud-ai-delta：按 request_id 匹配当前轮次，把增量文本拼进占位消息并重渲染
    let _aiDeltaBound = false;
    function cloudBindAiStreamEvents() {
        if (_aiDeltaBound) return;
        const ev = (window.__TAURI__ && window.__TAURI__.event) || null;
        if (!ev || typeof ev.listen !== "function") return;
        _aiDeltaBound = true;
        try {
            const p = ev.listen("cloud-ai-delta", function (e) {
                const payload = (e && e.payload) || {};
                if (!payload.request_id || payload.request_id !== state.aiStreamId) return;
                const m = state.chat[state.chat.length - 1];
                if (!m || m.role !== "assistant" || !m.streaming) return;
                m.content = (m.content || "") + (payload.delta || "");
                cloudRenderChat();
            });
            if (p && typeof p.catch === "function") p.catch(function () { _aiDeltaBound = false; });
        } catch (_) { _aiDeltaBound = false; }
    }

    async function cloudAiSend() {
        if (state.busy) return;
        const ta = $("cloud-ai-text");
        const text = (ta && ta.value.trim()) || "";
        if (!text) return;
        if (ta) { ta.value = ""; ta.style.height = ""; }
        cloudMentionClose();
        cloudMentionRender();
        state.busy = true;
        const send = $("cloud-ai-send");
        if (send) send.disabled = true;
        cloudBindAiStreamEvents();
        cloudAppendMessage("user", text, false);
        const userMsgIdx = state.chat.length - 1;
        // 解析 @[标题]：把对应图表的实时数据附到发给 AI 的用户消息里（取不到数据时不阻塞发送）
        if (cloudParseMentions(text, cloudMentionVisuals()).length) {
            try { state.chat[userMsgIdx].aiContent = await cloudEnrichMentions(text); } catch (_) {}
        }
        state.chat.push({ role: "assistant", content: "", error: false, streaming: true, toolCalls: [] });
        const placeholderIdx = state.chat.length - 1;
        const allToolCalls = [];
        let toolsUnsupported = false;
        try {
            const msgs = state.chat.filter(function (m, i) {
                return m.role !== "assistant" || (i !== placeholderIdx && !m.error);
            }).filter(function (m) { return m.role === "user" || m.role === "assistant"; })
              .map(function (m) {
                  return { role: m.role, content: (m.role === "user" && m.aiContent) ? m.aiContent : m.content };
              });
            let finalText = "";
            let stoppedNote = "";
            let prevRoundSig = "";
            for (let round = 0; round < CLOUD_AI_MAX_ROUNDS; round++) {
                const reqId = "cai-" + Date.now().toString(36) + "-" + round + "-" + Math.random().toString(36).slice(2, 8);
                state.aiStreamId = reqId;
                const res = await api().cloudAiChat({
                    messages: msgs, context: state.context, profileId: state.profileId || "",
                    stream: true, requestId: reqId,
                });
                state.aiStreamId = "";
                if (res && res.tools_unsupported) toolsUnsupported = true;
                const calls = (res && Array.isArray(res.tool_calls)) ? res.tool_calls : [];
                if (!calls.length) { finalText = (res && res.content) || state.chat[placeholderIdx].content || ""; break; }
                // 重复调用检测：同一工具 + 相同参数连续出现 2 次（本轮与上一轮完全相同，或同一轮内相邻重复）→ 直接停止
                const sigs = calls.map(cloudToolCallSig);
                const roundSig = sigs.join(" || ");
                let repeated = roundSig === prevRoundSig;
                if (!repeated) {
                    for (let i = 1; i < sigs.length; i++) {
                        if (sigs[i] === sigs[i - 1]) { repeated = true; break; }
                    }
                }
                if (repeated) {
                    stoppedNote = cloudToolFmt(cloudTr(
                        "检测到同一工具以相同参数连续调用 {n} 次，已停止以避免死循环。",
                        "The same tool was called {n} times in a row with identical arguments; stopped to avoid an infinite loop."),
                        { n: CLOUD_AI_REPEAT_LIMIT });
                    break;
                }
                prevRoundSig = roundSig;
                // 记录 assistant 的 tool_calls 消息，再追加每个工具的真实结果
                msgs.push({ role: "assistant", content: (res && res.content) || "", tool_calls: calls });
                state.chat[placeholderIdx].content = "";
                for (const tc of calls) {
                    const fn = (tc && tc.function) || {};
                    const name = fn.name || "";
                    let args = {};
                    let argsText = "{}";
                    try {
                        if (fn.arguments) {
                            argsText = typeof fn.arguments === "string" ? fn.arguments : JSON.stringify(fn.arguments);
                            args = typeof fn.arguments === "string" ? JSON.parse(fn.arguments) : fn.arguments;
                        }
                    } catch (_) { args = {}; }
                    if (argsText.length > 600) argsText = argsText.slice(0, 600) + "...";
                    const rec = { name: name, argsText: argsText, status: "running" };
                    allToolCalls.push(rec);
                    state.chat[placeholderIdx].toolCalls = allToolCalls.slice();
                    cloudRenderChat();
                    let out;
                    try {
                        out = await cloudExecuteTool(name, args);
                        // send_message 返回 {success:false} 时也标记为失败，便于摘要行显示「失败」
                        rec.status = (name === "send_message" && out && out.success === false) ? "error" : "done";
                    } catch (e) {
                        out = { error: errText(e) };
                        rec.status = "error";
                        rec.error = errText(e);
                    }
                    rec.result = out;
                    state.chat[placeholderIdx].toolCalls = allToolCalls.slice();
                    cloudRenderChat();
                    const payload = (name === "get_model_schema" && out && out.model_facing !== undefined)
                        ? { schema: out.model_facing, counts: out.counts, truncated: out.truncated }
                        : out;
                    msgs.push({ role: "tool", tool_call_id: (tc && tc.id) || "", name: name, content: cloudToolResultText(payload) });
                }
                finalText = (res && res.content) || "";
                if (round === CLOUD_AI_MAX_ROUNDS - 1) {
                    stoppedNote = cloudToolFmt(
                        cloudTr("工具调用已达到安全上限（{n} 轮），已停止。", "Tool calls reached the safety limit ({n} rounds); stopped."),
                        { n: CLOUD_AI_MAX_ROUNDS });
                }
            }
            if (stoppedNote) finalText = finalText ? (finalText + "\n\n" + stoppedNote) : stoppedNote;
            state.aiStreamId = "";
            state.chat[placeholderIdx] = {
                role: "assistant",
                content: finalText,
                error: false,
                streaming: false,
                toolCalls: allToolCalls.length ? allToolCalls.slice() : undefined,
                notice: toolsUnsupported ? cloudTr(
                    "当前模型接口未接受工具调用，本次回答未读取实时报表数据（已退回纯上下文模式）。",
                    "The model endpoint did not accept tool calls; this answer used context only and did not read live report data.") : undefined,
            };
        } catch (e) {
            state.aiStreamId = "";
            state.chat[placeholderIdx] = {
                role: "assistant",
                content: errText(e),
                error: true,
                streaming: false,
                toolCalls: allToolCalls.length ? allToolCalls.slice() : undefined,
            };
        } finally {
            state.aiStreamId = "";
            state.busy = false;
            if (send) send.disabled = false;
            // 溯源标签随最终消息记录一起保存（重渲染 / 重载后直接复用）
            cloudAttachProvenance(state.chat[placeholderIdx]);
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
    window.cloudSetAiPanelWidth = cloudSetAiPanelWidth;
    window.cloudInitAiResizer = cloudInitAiResizer;
    window.cloudClearChat = cloudClearChat;
    window.cloudAiKeyDown = cloudAiKeyDown;
    window.cloudAiAutoGrow = cloudAiAutoGrow;
    window.cloudAiInput = cloudAiInput;
    window.cloudMentionPick = cloudMentionPick;
    window.cloudPickRemembered = cloudPickRemembered;
    window.cloudDeleteRemembered = cloudDeleteRemembered;
    window.cloudAiSend = cloudAiSend;
    window.cloudExecuteTool = cloudExecuteTool;
    cloudBindAiStreamEvents();
    window.NexusCloud = {
        state: state,
        cloudSyncContext: cloudSyncContext,
        cloudRenderChat: cloudRenderChat,
        cloudExecuteTool: cloudExecuteTool,
        cloudCollectContext: cloudCollectContext,
        cloudToolResultText: cloudToolResultText,
        cloudRenderMarkdown: cloudRenderMarkdown,
        cloudParseCsv: cloudParseCsv,
        cloudExportDataToTable: cloudExportDataToTable,
        cloudClampPanelWidth: cloudClampPanelWidth,
        cloudSetAiPanelWidth: cloudSetAiPanelWidth,
        cloudInitAiResizer: cloudInitAiResizer,
        cloudMatchPlatform: cloudMatchPlatform,
        cloudMentionTrigger: cloudMentionTrigger,
        cloudMentionCandidates: cloudMentionCandidates,
        cloudMentionInsert: cloudMentionInsert,
        cloudParseMentions: cloudParseMentions,
        cloudEnrichMentions: cloudEnrichMentions,
        cloudProvenanceDerive: cloudProvenanceDerive,
        cloudProvenanceFor: cloudProvenanceFor,
        cloudProvenanceTip: cloudProvenanceTip,
        cloudProvenanceBadgeHtml: cloudProvenanceBadgeHtml,
        cloudAttachProvenance: cloudAttachProvenance,
    };
})();
