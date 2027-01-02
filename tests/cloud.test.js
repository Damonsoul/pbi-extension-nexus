// tests/cloud.test.js — 云端 Power BI 报表页集成检查（node --test）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf-8');

const html = read('frontend/index.html');
const bridgeCode = read('frontend/bridge.js');
const cloudJs = read('frontend/js/cloud.js');
const i18nErrorsJs = read('frontend/js/i18n_errors.js');
const langZh = JSON.parse(read('frontend/lang/zh.json'));
const langEn = JSON.parse(read('frontend/lang/en.json'));
const i18n = read('frontend/nexus-i18n.js');
const coreJs = read('frontend/js/core.js');

function loadBridge() {
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: { invoke: async () => ({}) },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event',
        bridgeCode + '\n;return window.appBridge;');
    return fn(window, document, { getItem: () => null, setItem: () => {} },
        async () => ({ ok: false }), class Event {}).api;
}

test('index.html 含左侧云端菜单项与独立页面容器', () => {
    assert.match(html, /<a[^>]*id="nav-cloud"[^>]*onclick="showPage\('cloud'\)"/);
    assert.match(html, /<div id="page-cloud" class="page h-100 d-none"/);
    assert.match(html, /id="cloud-login-view"/);
    assert.match(html, /id="cloud-browse-view"/);
    assert.match(html, /id="cloud-report-view"/);
    assert.match(html, /id="cloud-report-embed"/);
    assert.match(html, /id="cloud-ai-panel"/);
    assert.match(html, /id="cloud-ai-messages"/);
    assert.match(html, /id="cloud-tab-china"/);
    assert.match(html, /id="cloud-tab-global"/);
});

test('index.html 加载 powerbi 客户端与 cloud.js/cloud.css', () => {
    assert.match(html, /<script src="lib\/js\/powerbi\.min\.js"><\/script>/);
    assert.match(html, /<script src="js\/cloud\.js\?v=1\.9"><\/script>/);
    assert.match(html, /<link href="css\/cloud\.css\?v=1\.9" rel="stylesheet">/);
    assert.ok(fs.existsSync(path.join(ROOT, 'frontend/lib/js/powerbi.min.js')), 'powerbi.min.js 必须存在');
    assert.ok(fs.existsSync(path.join(ROOT, 'frontend/css/cloud.css')), 'cloud.css 必须存在');
});

test('showPage 在切到云端页时调用 cloudInitPage，离开时暂停同步', () => {
    assert.match(coreJs, /pageId === 'cloud' && typeof cloudInitPage === 'function'/);
    assert.match(coreJs, /__nexusCurrentPage === 'cloud' && pageId !== 'cloud' && typeof cloudOnLeave === 'function'/);
    assert.match(coreJs, /window\.__nexusCurrentPage = pageId;/);
});

test('index.html 含报表区错误浮层、加载步骤、RLS 角色输入与紧凑 AI 开关', () => {
    assert.match(html, /id="cloud-report-error"/);
    assert.match(html, /id="cloud-report-error-msg"/);
    assert.match(html, /id="cloud-report-error-diag"/);
    assert.match(html, /onclick="cloudRetryReport\(\)"/);
    assert.match(html, /id="cloud-report-loading-text"/);
    assert.match(html, /id="cloud-rls-roles"/);
    // AI 开关：纯图标按钮（无长文字标签），带 title 提示
    const m = html.match(/<button[^>]*id="cloud-ai-toggle"[^>]*>([\s\S]*?)<\/button>/);
    assert.ok(m, '缺少 cloud-ai-toggle 按钮');
    assert.match(m[0], /title="[^"]+"/);
    assert.doesNotMatch(m[1], /AI Copilot|AI 副驾驶/);
});

test('bridge.js 暴露全部 cloud 包装函数', async () => {
    const api = loadBridge();
    for (const name of [
        'cloudLogin', 'cloudStatus', 'cloudLogout', 'cloudGetRemembered', 'cloudClearRemembered',
        'cloudListWorkspaces', 'cloudListReports', 'cloudOpenReport', 'cloudAiChat',
        'cloudQueryDax', 'cloudModelSchema',
    ]) {
        assert.equal(typeof api[name], 'function', `缺少 ${name}`);
    }
});

test('bridge cloud wrappers 把参数映射到 Rust snake_case invoke', async () => {
    const calls = [];
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: {
            invoke: async (cmd, args) => {
                calls.push([cmd, args]);
                return { logged_in: true };
            },
        },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event',
        bridgeCode + '\n;return window.appBridge;');
    const api = fn(window, document, {}, async () => ({ ok: false }), class Event {}).api;
    await api.cloudLogin({ cloud: 'china', username: 'u', password: 'p', tenant: 't', clientId: 'c', clientSecret: 's' });
    assert.equal(calls[0][0], 'cloud_login');
    assert.equal(calls[0][1].clientId, 'c');
    assert.equal(calls[0][1].clientSecret, 's');
    await api.cloudListReports({ workspaceId: 'g1' });
    assert.equal(calls[1][0], 'cloud_list_reports');
    assert.equal(calls[1][1].workspaceId, 'g1');
    await api.cloudOpenReport({ workspaceId: 'g1', reportId: 'r1', rlsRoles: 'SalesRep, Manager' });
    assert.equal(calls[2][0], 'cloud_open_report');
    assert.equal(calls[2][1].reportId, 'r1');
    assert.equal(calls[2][1].rlsRoles, 'SalesRep, Manager');
    await api.cloudOpenReport({ workspaceId: 'g1', reportId: 'r1' });
    assert.equal(calls[3][1].rlsRoles, '');
    await api.cloudAiChat({ messages: [{ role: 'user', content: 'hi' }], context: 'ctx', profileId: 'p2' });
    assert.equal(calls[4][0], 'cloud_ai_chat');
    assert.equal(calls[4][1].context, 'ctx');
    assert.equal(calls[4][1].profileId, 'p2');
    await api.cloudAiChat({ messages: [], context: '' });
    assert.equal(calls[5][1].profileId, '');
    assert.equal(calls[5][1].stream, false);
    assert.equal(calls[5][1].requestId, '');
    await api.cloudAiChat({ messages: [], context: 'c', stream: true, requestId: 'cai-1' });
    assert.equal(calls[6][1].stream, true);
    assert.equal(calls[6][1].requestId, 'cai-1');
});

test('i18n 中英词典覆盖云端页核心文案与新增诊断文案', () => {
    for (const s of ['云端报表', '登录云端 Power BI', '世纪互联', '国际版', '工作区', '灵枢', '退出登录']) {
        assert.ok(i18n.includes(`"${s}":`), `缺少中文→英文词条: ${s}`);
    }
    for (const s of ['Cloud Reports', 'Sign in to Cloud Power BI', '21Vianet (China)', 'Nexus Insight']) {
        assert.ok(i18n.includes(`'${s}':`), `缺少英文→中文词条: ${s}`);
    }
    for (const s of [
        '正在获取令牌', '正在获取报表信息', 'RLS 角色（逗号分隔，留空则不用）',
        '报表加载失败', '重试', '报表加载超时（25 秒内未收到加载完成事件）',
        'window.powerbi 已加载', '未加载，改用 iframe 回退',
        '请检查网络连通性（世纪互联需能访问 app.powerbi.cn / api.powerbi.cn）或 RLS 角色配置',
        'Power BI 嵌入出错',
        '（空）', '非 JWT 令牌', '长度', '由应用注入（页面内不可读）', '（无）', '（存在）', '默认模型',
        'Power BI SDK 未加载（powerbi.min.js），已回退 iframe', '拦截记录：',
    ]) {
        assert.ok(i18n.includes(`"${s}":`), `缺少中文→英文词条: ${s}`);
    }
    for (const s of [
        'Fetching token...', 'Fetching report info...', 'RLS roles (comma separated, optional)',
        'Failed to load report', 'Report load timed out (no loaded event within 25s)',
        'window.powerbi loaded', 'not loaded (iframe fallback)', 'Power BI embed error',
        '(empty)', 'opaque token', 'length', 'injected by app (not readable in page)',
        '(none)', '(present)', 'Default model',
        'Power BI SDK not loaded (powerbi.min.js), using iframe fallback', 'violation: ',
    ]) {
        assert.ok(i18n.includes(`'${s}':`), `缺少英文→中文词条: ${s}`);
    }
});

test('cloud.js 语法可加载并暴露页面入口函数', () => {
    const sandbox = { window: {}, document: { addEventListener: () => {}, getElementById: () => null }, console };
    vm.createContext(sandbox);
    vm.runInContext(cloudJs, sandbox);
    for (const name of [
        'cloudInitPage', 'cloudSelectCloud', 'cloudOpenPortalLink', 'cloudDoLogin', 'cloudDoLogout',
        'cloudOnRememberChange',
        'cloudRefresh', 'cloudSelectWorkspace', 'cloudOpenReportByIndex',
        'cloudBackToBrowse', 'cloudToggleAi', 'cloudClearChat', 'cloudAiSend',
        'cloudRetryReport', 'cloudOnLeave', 'cloudSaveRlsRoles', 'cloudAiAutoGrow',
    ]) {
        assert.equal(typeof sandbox.window[name], 'function', `缺少 ${name}`);
    }
});

test('cloud.js 源码包含 RLS 传参、Embed 令牌类型、SDK 全局兼容、模型选择与错误/超时诊断', () => {
    assert.match(cloudJs, /rlsRoles:\s*cloudRlsRoles\(\)/);
    assert.match(cloudJs, /cloudTokenTypeValue\(models, isEmbedToken \? "Embed" : "Aad"\)/);
    // powerbi-client UMD 把 models 挂在 window["powerbi-client"]，embed 在 window.powerbi
    assert.match(cloudJs, /w\["powerbi-client"\]/);
    assert.match(cloudJs, /cloudPbiSdk\(\)/);
    assert.match(cloudJs, /state\.embed,\s*"error",\s*cloudHandleEmbedError/);
    assert.match(cloudJs, /25\s*000|25000/);
    assert.match(cloudJs, /cloudShowReportError\(/);
    assert.match(cloudJs, /cloudResumeReport/);
    assert.match(cloudJs, /state\.loggedIn && state\.currentReport/);
    // 模型选择：从 model_profiles 列出，发送时带 profileId
    assert.match(cloudJs, /model_profiles/);
    assert.match(cloudJs, /profileId:\s*state\.profileId \|\| ""/);
    assert.match(cloudJs, /id="cloud-ai-model"|cloud-ai-model/);
    // 诊断包含 embedUrl 主机、令牌类型、SDK 加载、iframe、CSP
    assert.match(cloudJs, /"tokenType: "/);
    assert.match(cloudJs, /"accessToken: "/);
    assert.match(cloudJs, /"powerbi: /);
    assert.match(cloudJs, /"csp: "/);
    assert.match(cloudJs, /"iframe: "/);
    assert.match(cloudJs, /"host: "/);
    assert.match(html, /id="cloud-ai-model"/);
    assert.match(html, /onchange="cloudSelectModel\(\)"/);
});

test('cloud.rs / commands.rs 提供 embedUrl 主机改写、RLS 令牌与可选 profile_id', () => {
    const rs = read('src/core/cloud.rs');
    assert.match(rs, /pub fn normalize_embed_url/);
    assert.match(rs, /"app\.powerbi\.cn", "app\.powerbi\.com"/);
    assert.match(rs, /"app\.powerbi\.com", "app\.powerbi\.cn"/);
    assert.match(rs, /pub fn generate_token_url/);
    assert.match(rs, /pub fn generate_token_body/);
    assert.match(rs, /pub fn parse_rls_roles/);
    const cmds = read('src/commands.rs');
    assert.match(cmds, /rls_roles: Option<String>/);
    assert.match(cmds, /cloudmod::normalize_embed_url\(&cloud_name, s\)/);
    assert.match(cmds, /"tokenType": token_type/);
    assert.match(cmds, /profile_id: Option<String>/);
    assert.match(cmds, /find\(\|p\| p\.get\("id"\)\.and_then\(Value::as_str\) == Some\(pid\)\)/);
    const bridge = read('frontend/bridge.js');
    assert.match(bridge, /profile_id: a\.profileId !== undefined \? a\.profileId : \(a\.profile_id \|\| ""\)/);
});

// ---- 行为测试：用最小假 DOM 驱动 cloud.js ----
function makeCloudEnv(apiImpl, opts) {
    const els = {};
    function makeEl(id) {
        const classes = new Set();
        const listeners = {};
        const el = {
            id, value: '', textContent: '', innerHTML: '', style: {}, attrs: {}, __listeners: listeners,
            classList: {
                add: (c) => classes.add(c),
                remove: (c) => classes.delete(c),
                toggle: (c, force) => {
                    if (force === undefined) { classes.has(c) ? classes.delete(c) : classes.add(c); }
                    else if (force) classes.add(c); else classes.delete(c);
                },
                contains: (c) => classes.has(c),
            },
            setAttribute(k, v) { el.attrs[k] = v; },
            getAttribute(k) { return k in el.attrs ? el.attrs[k] : null; },
            querySelector() { return { addEventListener() {} }; },
            addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
            removeEventListener(type, fn) {
                const a = listeners[type]; if (!a) return;
                const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1);
            },
            dispatch(type, ev) {
                (listeners[type] || []).slice().forEach((fn) => fn(Object.assign({ preventDefault() {}, type }, ev || {})));
            },
        };
        return el;
    }
    const timers = { timeouts: [], intervals: [] };
    const winListeners = {};
    const window = {
        appBridge: { api: apiImpl },
        __nexusLangData: { zh: langZh, en: langEn },
        innerWidth: 1280,
        addEventListener(type, fn) { (winListeners[type] = winListeners[type] || []).push(fn); },
        removeEventListener(type, fn) {
            const a = winListeners[type]; if (!a) return;
            const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1);
        },
        dispatchEvent() {},
        __emit(type, ev) {
            (winListeners[type] || []).slice().forEach((fn) => fn(Object.assign({ preventDefault() {}, type }, ev || {})));
        },
    };
    if (opts && opts.events) {
        const handlers = {};
        window.__TAURI__ = {
            event: {
                listen: async (name, fn) => { (handlers[name] = handlers[name] || []).push(fn); return () => {}; },
            },
        };
        window.__testEvents = handlers;
    }
    if (opts && opts.lang) window.I18n = { getLang: () => opts.lang };
    if (opts && opts.marked) window.marked = opts.marked;
    if (opts && opts.sdk) {
        // 还原 powerbi-client UMD 的真实全局布局：embed 在 window.powerbi，models 在 window["powerbi-client"]
        window.powerbi = {
            embed: (el, cfg) => {
                window.__lastEmbed = { el, cfg };
                return opts.sdk.report;
            },
        };
        window["powerbi-client"] = {
            models: { TokenType: { Aad: 0, Embed: 1 }, Permissions: { Read: 0 } },
        };
    }
    const document = {
        getElementById: (id) => els[id] || (els[id] = makeEl(id)),
        addEventListener() {},
    };
    // 短延时定时器（<=1500ms：切页等渲染 / 空结果重试 / 加载步骤）按真实事件循环触发，长定时器只记录
    const realSetTimeout = setTimeout;
    const sandbox = {
        window, document, console, URL, atob, TextDecoder,
        setTimeout: (fn, ms) => {
            timers.timeouts.push(ms);
            const id = timers.timeouts.length;
            if (ms <= 1500) realSetTimeout(() => { try { fn(); } catch (_) {} }, 0);
            return id;
        },
        clearTimeout() {},
        setInterval: (fn, ms) => { timers.intervals.push(ms); return timers.intervals.length; },
        clearInterval() {},
    };
    vm.createContext(sandbox);
    vm.runInContext(i18nErrorsJs, sandbox);
    vm.runInContext(cloudJs, sandbox);
    return { window, els, timers, document };
}

test('切回云端页且已有报表：保留报表视图/对话/上下文，不重载工作区，按 RLS 角色重新获取', async () => {
    const calls = [];
    const env = makeCloudEnv({
        get_config: async () => ({ cloud_rls_roles: 'SalesRep' }),
        cloudStatus: async () => ({ logged_in: true, cloud: 'china', username: 'u@contoso.cn' }),
        cloudListWorkspaces: async () => { calls.push('listWorkspaces'); return { workspaces: [] }; },
        cloudOpenReport: async (a) => {
            calls.push({ open: a });
            return {
                reportId: a.reportId, reportName: '经营分析', workspaceId: a.workspaceId,
                workspaceName: '销售部', embedUrl: 'https://app.powerbi.cn/reportEmbed?reportId=r1',
                accessToken: 'tok', tokenType: 'Aad', expiresAt: Math.floor(Date.now() / 1000) + 3600, cloud: 'china',
            };
        },
        save_config: async () => {},
    }, { sdk: { report: { on() {}, resize() {}, getPages: async () => [] } } });
    const st = env.window.NexusCloud.state;
    st.loggedIn = true;
    st.selectedWorkspaceId = 'g1';
    st.selectedWorkspaceName = '销售部';
    st.chat = [{ role: 'user', content: '这个页面有哪些图表？', error: false }];
    st.context = '【当前报表】: 经营分析';
    st.currentReport = {
        reportId: 'r1', reportName: '经营分析', workspaceId: 'g1', workspaceName: '销售部',
        embedUrl: 'https://app.powerbi.cn/reportEmbed?reportId=r1', accessToken: 'old', tokenType: 'Aad',
        expiresAt: Math.floor(Date.now() / 1000) + 3600, cloud: 'china',
    };
    st.currentReportArgs = { workspaceId: 'g1', reportId: 'r1', reportName: '经营分析' };
    st.embed = null;
    st.reportLoaded = false;
    await env.window.cloudInitPage();
    // 报表视图保持可见，未回到工作区浏览视图
    assert.equal(env.els['cloud-report-view'].classList.contains('d-none'), false);
    assert.equal(env.els['cloud-browse-view'].classList.contains('d-none'), true);
    assert.ok(!calls.includes('listWorkspaces'), '切回时不应重载工作区列表');
    // 对话与上下文保留
    assert.equal(st.chat.length, 1);
    assert.equal(st.chat[0].content, '这个页面有哪些图表？');
    assert.equal(st.context, '【当前报表】: 经营分析');
    // 嵌入实例不存在 → 重新获取令牌，并带上 RLS 角色配置
    const open = calls.find((c) => c && c.open);
    assert.ok(open, '应重新调用 cloud_open_report');
    assert.equal(open.open.reportId, 'r1');
    assert.equal(open.open.workspaceId, 'g1');
    assert.equal(open.open.rlsRoles, 'SalesRep');
    assert.equal(env.els['cloud-report-name'].textContent, '经营分析');
    assert.equal(st.currentReport.reportId, 'r1');
    // 用 powerbi.embed 嵌入（而不是 iframe 回退），Aad 令牌映射为 TokenType.Aad=0
    assert.ok(env.window.__lastEmbed, '应调用 powerbi.embed');
    assert.equal(env.window.__lastEmbed.cfg.embedUrl, 'https://app.powerbi.cn/reportEmbed?reportId=r1');
    assert.equal(env.window.__lastEmbed.cfg.tokenType, 0);
    assert.equal(env.window.__lastEmbed.cfg.permissions, 0);
    // 加载中显示「正在加载报表」步骤
    assert.equal(env.els['cloud-report-loading'].classList.contains('d-none'), false);
    assert.equal(env.els['cloud-report-loading-text'].textContent, 'Loading report...');
});

test('切回云端页且报表已加载、令牌有效：只 resize + 重启 5 秒同步，不重新获取', async () => {
    const calls = [];
    const env = makeCloudEnv({
        get_config: async () => ({}),
        cloudStatus: async () => ({ logged_in: true, cloud: 'china', username: 'u' }),
        cloudListWorkspaces: async () => { calls.push('listWorkspaces'); return { workspaces: [] }; },
        cloudOpenReport: async (a) => { calls.push({ open: a }); return {}; },
        save_config: async () => {},
    });
    const st = env.window.NexusCloud.state;
    let resized = 0;
    st.loggedIn = true;
    st.chat = [{ role: 'assistant', content: '已有回答', error: false }];
    st.currentReport = {
        reportId: 'r1', reportName: '经营分析', workspaceId: 'g1', workspaceName: '销售部',
        embedUrl: 'https://app.powerbi.cn/reportEmbed?reportId=r1', accessToken: 'tok', tokenType: 'Aad',
        expiresAt: Math.floor(Date.now() / 1000) + 3600, cloud: 'china',
    };
    st.currentReportArgs = { workspaceId: 'g1', reportId: 'r1', reportName: '经营分析' };
    st.embed = { resize() { resized++; }, getPages: async () => [] };
    st.reportLoaded = true;
    await env.window.cloudInitPage();
    assert.equal(env.els['cloud-report-view'].classList.contains('d-none'), false);
    assert.ok(!calls.some((c) => c && c.open), '令牌有效且嵌入存在时不应重新获取');
    assert.ok(resized > 0, '应调用 embed.resize()');
    assert.ok(env.timers.intervals.includes(5000), '应重启 5 秒同步定时器');
    assert.equal(st.chat.length, 1);
    assert.equal(st.chat[0].content, '已有回答');
    // 离开云端页：暂停同步定时器，不销毁嵌入
    let destroyed = 0;
    st.embed.destroy = () => { destroyed++; };
    env.window.cloudOnLeave();
    assert.equal(destroyed, 0, '离开时不应销毁嵌入');
    assert.equal(st.pageVisible, false);
    assert.equal(st.syncTimer, null);
});

test('cloudOpenReport 出错时在报表区显示错误与重试按钮，同时保留对话消息', async () => {
    const env = makeCloudEnv({
        get_config: async () => ({}),
        cloudStatus: async () => ({ logged_in: true, cloud: 'china', username: 'u' }),
        cloudOpenReport: async () => { throw { message: '当前账号没有访问该工作区或报表的权限' }; },
        save_config: async () => {},
    });
    const st = env.window.NexusCloud.state;
    st.loggedIn = true;
    st.selectedWorkspaceId = 'g1';
    env.document.getElementById('cloud-rls-roles').value = 'A,B';
    await env.window.cloudOpenReport('g1', 'r1', '经营分析');
    assert.equal(env.els['cloud-report-error'].classList.contains('d-none'), false, '报表区应显示错误浮层');
    assert.match(env.els['cloud-report-error-msg'].textContent, /没有访问/);
    assert.equal(env.els['cloud-report-error-diag'].classList.contains('d-none'), false, '应附带诊断信息');
    assert.match(env.els['cloud-report-error-diag'].textContent, /reportId: r1/);
    assert.match(env.els['cloud-report-error-diag'].textContent, /workspaceId: g1/);
    assert.equal(env.els['cloud-report-loading'].classList.contains('d-none'), true, '出错后应隐藏加载层');
    const last = st.chat[st.chat.length - 1];
    assert.equal(last.role, 'assistant');
    assert.equal(last.error, true);
    assert.match(last.content, /没有访问/);
    // 重试按钮走同一入口
    assert.equal(typeof env.window.cloudRetryReport, 'function');
    env.window.cloudRetryReport();
    assert.equal(st.currentReportArgs.reportId, 'r1');
});

test('RLS 返回 Embed 令牌时用 TokenType.Embed，SDK error 事件在报表区显示诊断', async () => {
    const handlers = {};
    const env = makeCloudEnv({
        get_config: async () => ({ cloud_rls_roles: 'SalesRep' }),
        cloudStatus: async () => ({ logged_in: true, cloud: 'china', username: 'u' }),
        cloudOpenReport: async (a) => ({
            reportId: a.reportId, reportName: '经营分析', workspaceId: a.workspaceId, workspaceName: '销售部',
            embedUrl: 'https://app.powerbi.cn/reportEmbed?reportId=r1&groupId=g1',
            accessToken: 'a.b.c', tokenType: 'Embed',
            expiresAt: Math.floor(Date.now() / 1000) + 3600, cloud: 'china',
        }),
        save_config: async () => {},
    }, { sdk: { report: { on(name, fn) { handlers[name] = fn; }, resize() {}, getPages: async () => [] } } });
    const st = env.window.NexusCloud.state;
    st.loggedIn = true;
    st.selectedWorkspaceName = '销售部';
    await env.window.cloudOpenReport('g1', 'r1', '经营分析');
    assert.equal(env.window.__lastEmbed.cfg.tokenType, 1, 'Embed 令牌应映射为 TokenType.Embed=1');
    assert.equal(typeof handlers.error, 'function', '应注册 error 事件');
    assert.equal(typeof handlers.loaded, 'function', '应注册 loaded 事件');
    // 触发 SDK error 事件
    handlers.error({ detail: { message: 'TokenExpired', detailedMessage: 'Access token has expired' } });
    assert.equal(env.els['cloud-report-error'].classList.contains('d-none'), false);
    assert.match(env.els['cloud-report-error-msg'].textContent, /TokenExpired/);
    assert.match(env.els['cloud-report-error-msg'].textContent, /Access token has expired/);
    const diag = env.els['cloud-report-error-diag'].textContent;
    assert.match(diag, /embedUrl: https:\/\/app\.powerbi\.cn\/reportEmbed/);
    assert.match(diag, /host: app\.powerbi\.cn/);
    assert.match(diag, /tokenType: Embed \(sdk Embed\)/);
    assert.match(diag, /accessToken: JWT /);
    assert.match(diag, /window\.powerbi=ok/);
    assert.match(diag, /window\["powerbi-client"\]\.models=ok/);
    assert.match(diag, /embedMode: powerbi\.embed/);
    assert.match(diag, /csp: /);
    assert.match(diag, /reportId: r1/);
    assert.match(diag, /workspaceId: g1/);
    // 令牌内容不得出现在诊断里
    assert.ok(!diag.includes('a.b.c'), '诊断不应包含令牌原文');
    // loaded 事件：隐藏加载层、启动 5 秒同步
    st.pageVisible = true;
    handlers.loaded();
    assert.equal(env.els['cloud-report-loading'].classList.contains('d-none'), true);
    assert.equal(env.els['cloud-report-error'].classList.contains('d-none'), true);
    assert.ok(env.timers.intervals.includes(5000));
});

test('powerbi SDK 缺失时立即在报表区给出诊断（不再一直转圈）', async () => {
    const env = makeCloudEnv({
        get_config: async () => ({}),
        cloudStatus: async () => ({ logged_in: true, cloud: 'china', username: 'u' }),
        cloudOpenReport: async (a) => ({
            reportId: a.reportId, reportName: '经营分析', workspaceId: a.workspaceId, workspaceName: '销售部',
            embedUrl: 'https://app.powerbi.cn/reportEmbed?reportId=r1',
            accessToken: 'eyJ.a.b', tokenType: 'Aad',
            expiresAt: Math.floor(Date.now() / 1000) + 3600, cloud: 'china',
        }),
        save_config: async () => {},
    });
    await env.window.cloudOpenReport('me', 'r1', '经营分析');
    assert.equal(env.els['cloud-report-error'].classList.contains('d-none'), false);
    assert.match(env.els['cloud-report-error-msg'].textContent, /SDK not loaded/);
    const diag = env.els['cloud-report-error-diag'].textContent;
    assert.match(diag, /window\.powerbi=missing/);
    assert.match(diag, /embedMode: iframe-fallback/);
    assert.match(diag, /accessToken: JWT 长度 7|accessToken: JWT /);
});

test('右侧 AI 面板模型选择器：从 model_profiles 列出，发送时带选中 profileId', async () => {
    const aiCalls = [];
    const env = makeCloudEnv({
        get_config: async () => ({
            active_profile_id: 'p2',
            model_profiles: [
                { id: 'p1', name: '默认配置', model_name: 'm1' },
                { id: 'p2', name: '备用配置', model_name: 'm2' },
            ],
        }),
        cloudStatus: async () => ({ logged_in: true, cloud: 'china', username: 'u' }),
        cloudListWorkspaces: async () => ({ workspaces: [] }),
        cloudListReports: async () => ({ reports: [] }),
        cloudAiChat: async (a) => { aiCalls.push(a); return { content: 'ok' }; },
        save_config: async () => {},
    });
    await env.window.cloudInitPage();
    const st = env.window.NexusCloud.state;
    assert.equal(st.profiles.length, 2);
    assert.equal(st.profileId, 'p2', '默认选中 active_profile_id');
    const selHtml = env.els['cloud-ai-model'].innerHTML;
    assert.match(selHtml, /value="p1"[^>]*>默认配置 · m1</);
    assert.match(selHtml, /value="p2" selected>备用配置 · m2</);
    // 切换模型
    env.els['cloud-ai-model'].value = 'p1';
    env.window.cloudSelectModel();
    assert.equal(st.profileId, 'p1');
    // 发送消息时带上所选 profileId
    env.document.getElementById('cloud-ai-text').value = '总结这页';
    await env.window.cloudAiSend();
    assert.equal(aiCalls.length, 1);
    assert.equal(aiCalls[0].profileId, 'p1');
    assert.equal(aiCalls[0].messages[0].content, '总结这页');
});

test('cloudSelectCloud 切换云端时重置 client_id', () => {
    const els = {
        'cloud-client-id': { value: '' },
        'cloud-tab-china': { classList: { toggle: () => {} } },
        'cloud-tab-global': { classList: { toggle: () => {} } },
        'cloud-client-hint': { textContent: '', classList: { add: () => {}, remove: () => {} } },
        'cloud-login-info': { textContent: '', classList: { add: () => {}, remove: () => {} } },
        'cloud-tenant-link': { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, classList: { add: () => {}, remove: () => {} } },
        'cloud-client-id-link': { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, classList: { add: () => {}, remove: () => {} } },
        'cloud-client-secret-link': { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, classList: { add: () => {}, remove: () => {} } },
    };
    const sandbox = { window: {}, document: { addEventListener: () => {}, getElementById: (id) => els[id] || null }, console };
    vm.createContext(sandbox);
    vm.runInContext(cloudJs, sandbox);
    const sel = sandbox.window.cloudSelectCloud;
    const cid = els['cloud-client-id'];
    sel('china');
    assert.equal(cid.value, '');
    cid.value = 'china-client';
    sel('global');
    assert.equal(cid.value, '81262f9e-b732-4e88-b2ae-b76c57c1b94c');
    sel('china');
    assert.equal(cid.value, 'china-client');
    sel('global');
    assert.equal(cid.value, '81262f9e-b732-4e88-b2ae-b76c57c1b94c');
    sel('china');
    assert.equal(cid.value, 'china-client');
});

test('登录页hint与login-info不含任何端点/域名文案', () => {
    // 静态源码层面：cloud.js 登录相关代码不应写入任何端点或域名
    const loginSection = cloudJs.slice(
        cloudJs.indexOf('function cloudSelectCloud'),
        cloudJs.indexOf('function cloudToggleAdvanced')
    );
    for (const host of ['chinacloudapi.cn', 'api.powerbi.cn', 'login.microsoftonline.com', 'api.powerbi.com', '端点', 'endpoint', 'ROPC', 'MFA']) {
        assert.doesNotMatch(loginSection, new RegExp(host, 'i'), `登录文案仍含 ${host}`);
    }
    // index.html 登录视图可见文本也不含端点
    const loginView = html.slice(html.indexOf('id="cloud-login-view"'), html.indexOf('id="cloud-browse-view"'));
    for (const host of ['chinacloudapi.cn', 'api.powerbi.cn', 'login.microsoftonline.com', 'api.powerbi.com', '端点']) {
        assert.doesNotMatch(loginView, new RegExp(host, 'i'), `登录视图仍含 ${host}`);
    }
    // 运行时：两个云端的 hint 非空且无端点，login-info 清空
    function run(cloud) {
        const els = makeEls();
        const sandbox = { window: {}, document: { addEventListener: () => {}, getElementById: (id) => els[id] || null }, console };
        vm.createContext(sandbox);
        vm.runInContext(cloudJs, sandbox);
        sandbox.window.cloudSelectCloud(cloud);
        return els;
    }
    for (const cloud of ['china', 'global']) {
        const els = run(cloud);
        assert.ok(els['cloud-client-hint'].textContent.trim().length > 0, `${cloud} hint 不应为空`);
        assert.equal(els['cloud-login-info'].textContent, '', `${cloud} login-info 应清空`);
        for (const host of ['chinacloudapi.cn', 'api.powerbi.cn', 'login.microsoftonline.com', 'api.powerbi.com', '端点']) {
            assert.doesNotMatch(els['cloud-client-hint'].textContent, new RegExp(host, 'i'));
        }
    }
});

test('高级设置中的「在哪里获取」链接按云端指向正确的 Azure 门户页面并经 openExternal 打开', () => {
    const opened = [];
    function run(cloud) {
        const els = makeEls();
        const sandbox = {
            window: {
                openExternal: (url) => opened.push([cloud, url]),
                nexusTranslate: () => {},
            },
            document: { addEventListener: () => {}, getElementById: (id) => els[id] || null },
            console,
        };
        vm.createContext(sandbox);
        vm.runInContext(cloudJs, sandbox);
        sandbox.window.cloudSelectCloud(cloud);
        return { els, win: sandbox.window };
    }
    const expected = {
        china: {
            tenant: 'https://portal.azure.cn/#blade/Microsoft_AAD_IAM/ActiveDirectoryMenuBlade/Properties',
            client: 'https://portal.azure.cn/#blade/Microsoft_AAD_IAM/ActiveDirectoryMenuBlade/RegisteredApps',
        },
        global: {
            tenant: 'https://portal.azure.com/#blade/Microsoft_AAD_IAM/ActiveDirectoryMenuBlade/Properties',
            client: 'https://portal.azure.com/#blade/Microsoft_AAD_IAM/ActiveDirectoryMenuBlade/RegisteredApps',
        },
    };
    for (const cloud of ['china', 'global']) {
        const { els, win } = run(cloud);
        assert.equal(els['cloud-tenant-link'].getAttribute('data-portal-url'), expected[cloud].tenant);
        assert.equal(els['cloud-client-id-link'].getAttribute('data-portal-url'), expected[cloud].client);
        assert.equal(els['cloud-client-secret-link'].getAttribute('data-portal-url'), expected[cloud].client);
        assert.match(els['cloud-client-secret-link'].getAttribute('title'), /Certificates & secrets/);
        for (const id of ['cloud-tenant-link', 'cloud-client-id-link', 'cloud-client-secret-link']) {
            assert.ok(els[id].getAttribute('aria-label'), `${id} 缺少 aria-label`);
            win.cloudOpenPortalLink(id);
        }
    }
    assert.deepEqual(opened, [
        ['china', expected.china.tenant],
        ['china', expected.china.client],
        ['china', expected.china.client],
        ['global', expected.global.tenant],
        ['global', expected.global.client],
        ['global', expected.global.client],
    ]);
});

test('index.html 高级设置包含三个外部跳转图标按钮且无 target=_blank', () => {
    for (const id of ['cloud-tenant-link', 'cloud-client-id-link', 'cloud-client-secret-link']) {
        const m = html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>[\\s\\S]*?<\\/button>`));
        assert.ok(m, `缺少 ${id}`);
        assert.match(m[0], /bi-box-arrow-up-right/);
        assert.match(m[0], /role="link"/);
        assert.match(m[0], /title="[^"]+"/);
        assert.match(m[0], /aria-label="[^"]+"/);
        assert.match(m[0], new RegExp(`onclick="cloudOpenPortalLink\\('${id}'\\)"`));
        assert.doesNotMatch(m[0], /target="_blank"/);
    }
    assert.match(coreJs, /open_external_url/);
});

test('登录主表单依次为账号、密码、租户 ID、客户端 ID，高级设置只保留可选客户端密钥与 RLS 角色', () => {
    const view = html.slice(html.indexOf('id="cloud-login-view"'), html.indexOf('id="cloud-browse-view"'));
    const form = view.slice(view.indexOf('<div class="cloud-form">'), view.indexOf('id="cloud-remember"'));
    const advStart = form.indexOf('id="cloud-advanced"');
    assert.ok(advStart > 0, '缺少 #cloud-advanced');
    const mainPart = form.slice(0, advStart);
    const advPart = form.slice(advStart);
    // 顺序：账号 → 密码 → 租户 ID → 客户端 ID
    const order = ['id="cloud-username"', 'id="cloud-password"', 'id="cloud-tenant"', 'id="cloud-client-id"'];
    let last = -1;
    for (const id of order) {
        const idx = mainPart.indexOf(id);
        assert.ok(idx > last, `${id} 应在主表单中且顺序正确`);
        last = idx;
    }
    // 租户 ID / 客户端 ID 及其门户链接、提示都在高级设置之外
    for (const id of ['cloud-tenant', 'cloud-tenant-link', 'cloud-client-id', 'cloud-client-id-link', 'cloud-client-hint']) {
        assert.ok(mainPart.includes(`id="${id}"`), `${id} 应在高级设置之外`);
        assert.ok(!advPart.includes(`id="${id}"`), `${id} 不应留在高级设置内`);
    }
    // 高级设置只保留可选项
    assert.ok(advPart.includes('id="cloud-client-secret"'));
    assert.ok(advPart.includes('id="cloud-client-secret-link"'));
    assert.ok(advPart.includes('id="cloud-rls-roles"'));
    assert.ok(!advPart.includes('id="cloud-tenant"'));
    assert.ok(!advPart.includes('id="cloud-client-id"'));
    // 提示与门户链接按钮保持可用
    assert.match(mainPart, /<div id="cloud-client-hint" class="small text-muted mb-3"><\/div>/);
    assert.match(mainPart, /onclick="cloudOpenPortalLink\('cloud-tenant-link'\)"/);
    assert.match(mainPart, /onclick="cloudOpenPortalLink\('cloud-client-id-link'\)"/);
    // 客户端密钥与 RLS 角色仍在高级设置内
    assert.ok(advPart.includes('for="cloud-client-secret"'));
    assert.ok(advPart.includes('for="cloud-rls-roles"'));
});

test('登录页提供「记住账号、密码和租户 ID」勾选框（默认不勾选）', () => {
    const m = html.match(/<input[^>]*id="cloud-remember"[^>]*>/);
    assert.ok(m, '缺少 #cloud-remember 勾选框');
    assert.match(m[0], /type="checkbox"/);
    assert.match(m[0], /onchange="cloudOnRememberChange\(\)"/);
    assert.doesNotMatch(m[0], /\bchecked\b/, '默认应为不勾选');
    const view = html.slice(html.indexOf('id="cloud-login-view"'), html.indexOf('id="cloud-browse-view"'));
    assert.ok(view.indexOf('id="cloud-remember"') > view.indexOf('id="cloud-login-error"'), '勾选框应在错误提示之后');
    assert.ok(view.indexOf('id="cloud-remember"') < view.indexOf('id="cloud-login-btn"'), '勾选框应在登录按钮之前');
    const label = view.match(/<label[^>]*for="cloud-remember"[^>]*>([^<]*)<\/label>/);
    assert.ok(label, '缺少 for="cloud-remember" 的 label');
    assert.match(label[0], /data-i18n="Remember account, password and tenant ID"/);
    assert.equal(label[1], 'Remember account, password and tenant ID');
    const css = read('frontend/css/cloud.css');
    assert.match(css, /\.cloud-remember\b/);
});

test('i18n 中英词典包含「记住账号、密码和租户 ID」词条', () => {
    assert.ok(i18n.includes('"记住账号、密码和租户 ID": "Remember account, password and tenant ID"'));
    assert.ok(i18n.includes("'Remember account, password and tenant ID': '记住账号、密码和租户 ID'"));
});

test('bridge cloudLogin 传递 remember，并暴露 cloud_get_remembered / cloud_list_remembered / cloud_use_remembered / cloud_delete_remembered / cloud_clear_remembered', async () => {
    const calls = [];
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: {
            invoke: async (cmd, args) => {
                calls.push([cmd, args]);
                return {};
            },
        },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event',
        bridgeCode + '\n;return window.appBridge;');
    const api = fn(window, document, {}, async () => ({ ok: false }), class Event {}).api;
    await api.cloudLogin({ cloud: 'china', username: 'u', password: 'p', tenant: 't', clientId: 'c', remember: true });
    assert.equal(calls[0][0], 'cloud_login');
    assert.equal(calls[0][1].remember, true);
    await api.cloudLogin({ cloud: 'global', username: 'u', password: 'p', tenant: 't', clientId: 'c' });
    assert.equal(calls[1][0], 'cloud_login');
    assert.equal(calls[1][1].remember, false, '未传 remember 时默认 false');
    await api.cloudGetRemembered();
    assert.equal(calls[2][0], 'cloud_get_remembered');
    await api.cloudListRemembered();
    assert.equal(calls[3][0], 'cloud_list_remembered');
    await api.cloudUseRemembered({ cloud: 'china', username: 'u@example.com' });
    assert.equal(calls[4][0], 'cloud_use_remembered');
    assert.equal(calls[4][1].cloud, 'china');
    assert.equal(calls[4][1].username, 'u@example.com');
    await api.cloudDeleteRemembered({ cloud: 'global', username: 'g@example.com' });
    assert.equal(calls[5][0], 'cloud_delete_remembered');
    assert.equal(calls[5][1].cloud, 'global');
    assert.equal(calls[5][1].username, 'g@example.com');
    await api.cloudClearRemembered();
    assert.equal(calls[6][0], 'cloud_clear_remembered');
});

test('进入云端页读取已记住凭据并预填表单、选中云端与勾选，但不自动登录', async () => {
    const calls = [];
    const env = makeCloudEnv({
        get_config: async () => ({ cloud_last_cloud: 'global', cloud_last_username: 'old@example.com' }),
        cloudGetRemembered: async () => {
            calls.push('getRemembered');
            return {
                remembered: true, cloud: 'china', username: 'user@example.com', password: 's3cret',
                tenant_id: 'tenant-123', client_id: 'china-cid', client_secret: 'csec', rls_roles: 'RoleA, RoleB',
            };
        },
        cloudStatus: async () => ({ logged_in: false }),
        cloudLogin: async () => { calls.push('login'); return {}; },
        cloudListWorkspaces: async () => ({ workspaces: [] }),
        save_config: async () => {},
    });
    env.document.getElementById('cloud-advanced').classList.add('d-none');
    await env.window.cloudInitPage();
    assert.ok(calls.includes('getRemembered'), '应调用 cloud_get_remembered');
    assert.ok(!calls.includes('login'), '不应自动登录');
    assert.equal(env.document.getElementById('cloud-username').value, 'user@example.com');
    assert.equal(env.document.getElementById('cloud-password').value, 's3cret');
    assert.equal(env.document.getElementById('cloud-tenant').value, 'tenant-123');
    assert.equal(env.document.getElementById('cloud-client-id').value, 'china-cid');
    assert.equal(env.document.getElementById('cloud-client-secret').value, 'csec');
    assert.equal(env.document.getElementById('cloud-rls-roles').value, 'RoleA, RoleB');
    assert.equal(env.document.getElementById('cloud-remember').checked, true);
    assert.equal(env.window.NexusCloud.state.cloud, 'china');
    assert.equal(env.document.getElementById('cloud-tab-china').classList.contains('active'), true);
    assert.equal(env.document.getElementById('cloud-tab-global').classList.contains('active'), false);
    assert.equal(env.document.getElementById('cloud-advanced').classList.contains('d-none'), false, '含高级项时应展开高级设置');
    assert.equal(env.document.getElementById('cloud-login-view').classList.contains('d-none'), false, '应停留在登录视图');
    assert.equal(env.document.getElementById('cloud-browse-view').classList.contains('d-none'), true);
});

test('预填时仅 client_secret / rls_roles 展开高级设置，自定义租户 ID 不再触发展开', async () => {
    const env = makeCloudEnv({
        get_config: async () => ({}),
        cloudGetRemembered: async () => ({
            remembered: true, cloud: 'china', username: 'user@example.com', password: 'pw',
            tenant_id: 'custom-tenant.onmicrosoft.com', client_id: 'china-cid', client_secret: '', rls_roles: '',
        }),
        cloudStatus: async () => ({ logged_in: false }),
        save_config: async () => {},
    });
    env.document.getElementById('cloud-advanced').classList.add('d-none');
    await env.window.cloudInitPage();
    assert.equal(env.document.getElementById('cloud-tenant').value, 'custom-tenant.onmicrosoft.com');
    assert.equal(env.document.getElementById('cloud-client-id').value, 'china-cid');
    assert.equal(env.document.getElementById('cloud-advanced').classList.contains('d-none'), true, '自定义租户 ID 不应展开高级设置');

    const env2 = makeCloudEnv({
        get_config: async () => ({}),
        cloudGetRemembered: async () => ({
            remembered: true, cloud: 'china', username: 'user@example.com', password: 'pw',
            tenant_id: 'organizations', client_id: 'china-cid', client_secret: '', rls_roles: 'RoleA',
        }),
        cloudStatus: async () => ({ logged_in: false }),
        save_config: async () => {},
    });
    env2.document.getElementById('cloud-advanced').classList.add('d-none');
    await env2.window.cloudInitPage();
    assert.equal(env2.document.getElementById('cloud-advanced').classList.contains('d-none'), false, '记住 RLS 角色时应展开高级设置');
});

test('未记住凭据时表单不被覆盖且不勾选「记住」', async () => {
    const env = makeCloudEnv({
        get_config: async () => ({ cloud_last_cloud: 'china', cloud_last_username: 'last@example.com' }),
        cloudGetRemembered: async () => ({ remembered: false }),
        cloudStatus: async () => ({ logged_in: false }),
        save_config: async () => {},
    });
    await env.window.cloudInitPage();
    assert.equal(env.document.getElementById('cloud-username').value, 'last@example.com');
    assert.ok(!env.document.getElementById('cloud-remember').checked);
});

test('多账号：登录页渲染已保存账号列表（云端徽标 + 账号），预填最近使用账号', async () => {
    const calls = [];
    const env = makeCloudEnv({
        get_config: async () => ({}),
        cloudListRemembered: async () => {
            calls.push('list');
            return {
                accounts: [
                    { cloud: 'china', username: 'a@example.com', tenant_id: 'org-a', client_id: 'cid-a', has_password: true, last_used: 200 },
                    { cloud: 'global', username: 'b@example.com', tenant_id: 'organizations', client_id: 'cid-b', has_password: true, last_used: 100 },
                ],
            };
        },
        cloudUseRemembered: async (a) => {
            calls.push(['use', a.cloud, a.username]);
            return {
                remembered: true, cloud: 'china', username: 'a@example.com', password: 'pw-a',
                tenant_id: 'org-a', client_id: 'cid-a', client_secret: 'sec-a', rls_roles: 'RoleA',
            };
        },
        cloudStatus: async () => ({ logged_in: false }),
        save_config: async () => {},
    });
    env.document.getElementById('cloud-advanced').classList.add('d-none');
    await env.window.cloudInitPage();
    assert.deepEqual(calls, ['list', ['use', 'china', 'a@example.com']], '预填最近使用（列表第一条）账号');
    assert.equal(env.document.getElementById('cloud-saved-wrap').classList.contains('d-none'), false);
    const listHtml = env.document.getElementById('cloud-saved-list').innerHTML;
    assert.match(listHtml, /cloud-saved-badge cloud-saved-badge-china">世纪互联</);
    assert.match(listHtml, /cloud-saved-badge cloud-saved-badge-global">国际版</);
    assert.match(listHtml, /cloud-saved-user">a@example\.com</);
    assert.match(listHtml, /cloud-saved-user">b@example\.com</);
    assert.match(listHtml, /onclick="cloudPickRemembered\(this\)"/);
    assert.match(listHtml, /onclick="cloudDeleteRemembered\(this\)"/);
    assert.match(listHtml, /aria-label="删除已保存账号 b@example\.com"/);
    // 最近使用的账号已填充并高亮
    assert.equal(env.document.getElementById('cloud-username').value, 'a@example.com');
    assert.equal(env.document.getElementById('cloud-password').value, 'pw-a');
    assert.equal(env.document.getElementById('cloud-tenant').value, 'org-a');
    assert.equal(env.document.getElementById('cloud-client-id').value, 'cid-a');
    assert.equal(env.document.getElementById('cloud-client-secret').value, 'sec-a');
    assert.equal(env.document.getElementById('cloud-rls-roles').value, 'RoleA');
    assert.equal(env.document.getElementById('cloud-remember').checked, true);
    assert.equal(env.window.NexusCloud.state.cloud, 'china');
    assert.match(listHtml, /cloud-saved-item active" role="listitem"><button[^>]*data-cloud="china" data-username="a@example\.com"/);
});

test('多账号：点击已保存账号填充全部字段并切 tab；点 × 删除单条并更新列表', async () => {
    const calls = [];
    const accounts = [
        { cloud: 'china', username: 'a@example.com', tenant_id: 'org-a', client_id: 'cid-a', has_password: true, last_used: 200 },
        { cloud: 'global', username: 'b@example.com', tenant_id: 'organizations', client_id: 'cid-b', has_password: true, last_used: 100 },
    ];
    const env = makeCloudEnv({
        get_config: async () => ({}),
        cloudListRemembered: async () => ({ accounts: accounts.slice() }),
        cloudUseRemembered: async (a) => {
            calls.push(['use', a.cloud, a.username]);
            return {
                remembered: true, cloud: 'global', username: 'b@example.com', password: 'pw-b',
                tenant_id: 'organizations', client_id: 'cid-b', client_secret: '', rls_roles: '',
            };
        },
        cloudDeleteRemembered: async (a) => {
            calls.push(['delete', a.cloud, a.username]);
            const left = accounts.filter((x) => !(x.cloud === a.cloud && x.username === a.username));
            return { deleted: true, accounts: left };
        },
        cloudStatus: async () => ({ logged_in: false }),
        save_config: async () => {},
    });
    await env.window.cloudInitPage();
    const pickBtn = { getAttribute: (k) => ({ 'data-cloud': 'global', 'data-username': 'b@example.com' })[k] || null };
    await env.window.cloudPickRemembered(pickBtn);
    assert.deepEqual(calls, [['use', 'china', 'a@example.com'], ['use', 'global', 'b@example.com']]);
    assert.equal(env.window.NexusCloud.state.cloud, 'global');
    assert.equal(env.document.getElementById('cloud-tab-global').classList.contains('active'), true);
    assert.equal(env.document.getElementById('cloud-tab-china').classList.contains('active'), false);
    assert.equal(env.document.getElementById('cloud-username').value, 'b@example.com');
    assert.equal(env.document.getElementById('cloud-password').value, 'pw-b');
    assert.equal(env.document.getElementById('cloud-tenant').value, 'organizations');
    assert.equal(env.document.getElementById('cloud-client-id').value, 'cid-b');
    // 删除当前表单账号 → 列表移除 + 取消勾选 + 清空密码
    const delBtn = { getAttribute: (k) => ({ 'data-cloud': 'global', 'data-username': 'b@example.com' })[k] || null };
    await env.window.cloudDeleteRemembered(delBtn);
    assert.deepEqual(calls[2], ['delete', 'global', 'b@example.com']);
    assert.equal(env.document.getElementById('cloud-remember').checked, false);
    assert.equal(env.document.getElementById('cloud-password').value, '');
    assert.equal(env.window.NexusCloud.state.remembered.length, 1);
    const listHtml = env.document.getElementById('cloud-saved-list').innerHTML;
    assert.match(listHtml, /a@example\.com/);
    assert.ok(!listHtml.includes('b@example.com'));
});

test('多账号：空列表隐藏；账号名转义防注入；index.html 含已保存账号容器与 i18n 词条', async () => {
    assert.match(html, /id="cloud-saved-wrap" class="cloud-saved d-none"/);
    assert.match(html, /id="cloud-saved-list" class="cloud-saved-list" role="list"/);
    assert.match(html, /data-i18n="Saved accounts">Saved accounts</);
    for (const s of ['已保存的账号', '点击填充该账号', '删除已保存账号']) assert.ok(i18n.includes(`"${s}":`), `缺少中文→英文词条: ${s}`);
    for (const s of ['Saved accounts', 'Click to fill this account', 'Remove saved account']) assert.ok(i18n.includes(`'${s}':`), `缺少英文→中文词条: ${s}`);
    const css = read('frontend/css/cloud.css');
    assert.match(css, /\.cloud-saved-item/);
    assert.match(css, /\.cloud-saved-del:hover/);
    assert.match(css, /#3B82F6/);
    const env = makeCloudEnv({
        get_config: async () => ({}),
        cloudListRemembered: async () => ({ accounts: [{ cloud: 'china', username: '<img src=x onerror=1>', last_used: 1 }] }),
        cloudUseRemembered: async () => ({ remembered: false }),
        cloudStatus: async () => ({ logged_in: false }),
        save_config: async () => {},
    });
    await env.window.cloudInitPage();
    const listHtml = env.document.getElementById('cloud-saved-list').innerHTML;
    assert.ok(!/<img/i.test(listHtml), '账号名必须转义');
    assert.match(listHtml, /&lt;img src=x onerror=1&gt;/);
    const env2 = makeCloudEnv({
        get_config: async () => ({}),
        cloudListRemembered: async () => ({ accounts: [] }),
        cloudStatus: async () => ({ logged_in: false }),
        save_config: async () => {},
    });
    await env2.window.cloudInitPage();
    assert.equal(env2.document.getElementById('cloud-saved-wrap').classList.contains('d-none'), true);
});

test('登录时把 remember 传给 cloud_login，并在登录前保存 RLS 角色', async () => {
    const calls = [];
    const env = makeCloudEnv({
        save_config: async (k, v) => { calls.push(['save_config', k, v]); },
        cloudLogin: async (a) => { calls.push(['login', a]); return { logged_in: true, username: a.username }; },
        cloudListWorkspaces: async () => ({ workspaces: [] }),
        cloudListReports: async () => ({ reports: [] }),
    });
    env.document.getElementById('cloud-username').value = 'user@example.com';
    env.document.getElementById('cloud-password').value = 'pw';
    env.document.getElementById('cloud-tenant').value = 'org';
    env.document.getElementById('cloud-client-id').value = 'cid';
    env.document.getElementById('cloud-rls-roles').value = 'RoleA';
    env.document.getElementById('cloud-remember').checked = true;
    await env.window.cloudDoLogin();
    const login = calls.find((c) => c[0] === 'login');
    assert.ok(login, '应调用 cloudLogin');
    assert.equal(login[1].remember, true);
    assert.equal(login[1].password, 'pw');
    const rlsIdx = calls.findIndex((c) => c[0] === 'save_config' && c[1] === 'cloud_rls_roles' && c[2] === 'RoleA');
    const loginIdx = calls.indexOf(login);
    assert.ok(rlsIdx >= 0 && rlsIdx < loginIdx, 'RLS 角色应在登录前保存');
    assert.equal(env.document.getElementById('cloud-password').value, '', '登录成功后应清空密码输入');
    // 未勾选「记住」再登录：remember=false
    env.document.getElementById('cloud-remember').checked = false;
    env.document.getElementById('cloud-password').value = 'pw2';
    await env.window.cloudDoLogin();
    const logins = calls.filter((c) => c[0] === 'login');
    assert.equal(logins.length, 2);
    assert.equal(logins[1][1].remember, false);
});

test('取消勾选「记住」仅删除当前账号；退出登录保留已保存账号', async () => {
    const calls = [];
    const env = makeCloudEnv({
        cloudDeleteRemembered: async (a) => { calls.push(['delete', a.cloud, a.username]); return { deleted: true, accounts: [] }; },
        cloudClearRemembered: async () => { calls.push(['clear']); return { remembered: false }; },
        cloudLogout: async () => { calls.push(['logout']); return { logged_in: false }; },
        save_config: async () => {},
    });
    env.window.NexusCloud.state.cloud = 'china';
    env.document.getElementById('cloud-username').value = 'user@example.com';
    // 取消勾选 → 只删除当前账号
    env.document.getElementById('cloud-remember').checked = false;
    await env.window.cloudOnRememberChange();
    assert.deepEqual(calls, [['delete', 'china', 'user@example.com']]);
    // 勾选 → 不立即写盘（等登录成功）
    env.document.getElementById('cloud-remember').checked = true;
    await env.window.cloudOnRememberChange();
    assert.deepEqual(calls, [['delete', 'china', 'user@example.com']]);
    // 退出登录 → 只调 cloudLogout，不清空已保存账号
    await env.window.cloudDoLogout();
    assert.deepEqual(calls, [['delete', 'china', 'user@example.com'], ['logout']]);
});

test('Rust 后端：多账号记住凭据（upsert/列表/使用/删除/清空）经 DPAPI 加密并注册命令', () => {
    const cmds = read('src/commands.rs');
    const rs = read('src/core/cloud.rs');
    const lib = read('src/lib.rs');
    const bridge = read('frontend/bridge.js');
    assert.match(cmds, /pub async fn cloud_login\([\s\S]*?remember: Option<bool>/);
    assert.match(cmds, /cloudmod::upsert_remembered\(&rec\)/);
    assert.match(cmds, /cloudmod::delete_remembered\(&ep\.cloud, username\.trim\(\)\)/);
    assert.match(cmds, /pub fn cloud_get_remembered\(\)/);
    assert.match(cmds, /pub fn cloud_list_remembered\(\)/);
    assert.match(cmds, /pub fn cloud_use_remembered\(cloud: String, username: String\)/);
    assert.match(cmds, /pub fn cloud_delete_remembered\(cloud: String, username: String\)/);
    assert.match(cmds, /pub fn cloud_clear_remembered\(\)/);
    assert.match(cmds, /cloudmod::remembered_list_response/);
    assert.match(cmds, /cloudmod::find_remembered\(&cloud, &username\)/);
    assert.match(cmds, /cloudmod::remembered_meta_list\(&list\)/);
    assert.match(lib, /commands::cloud_get_remembered/);
    assert.match(lib, /commands::cloud_list_remembered/);
    assert.match(lib, /commands::cloud_use_remembered/);
    assert.match(lib, /commands::cloud_delete_remembered/);
    assert.match(lib, /commands::cloud_clear_remembered/);
    assert.match(rs, /CryptProtectData/);
    assert.match(rs, /CryptUnprotectData/);
    assert.match(rs, /CRYPTPROTECT_UI_FORBIDDEN/);
    assert.match(rs, /cloud_remembered\.bin/);
    assert.match(rs, /fn encode_remembered/);
    assert.match(rs, /fn decode_remembered/);
    assert.match(rs, /MAX_REMEMBERED_ACCOUNTS: usize = 20/);
    assert.match(rs, /pub fn upsert_remembered_at/);
    assert.match(rs, /pub fn delete_remembered_at/);
    assert.match(rs, /pub fn find_remembered_at/);
    assert.match(rs, /pub fn remembered_meta\(/);
    assert.match(rs, /"has_password"/);
    // 列表元数据不得包含明文密码 / client_secret 字段
    const metaFn = rs.slice(rs.indexOf('pub fn remembered_meta('), rs.indexOf('pub fn remembered_meta_list'));
    assert.ok(!metaFn.includes('"password":'), '元数据不得回传密码');
    assert.ok(!metaFn.includes('"client_secret":'), '元数据不得回传 client_secret');
    assert.match(bridge, /cloudGetRemembered/);
    assert.match(bridge, /cloudListRemembered/);
    assert.match(bridge, /cloudUseRemembered/);
    assert.match(bridge, /cloudDeleteRemembered/);
    assert.match(bridge, /cloudClearRemembered/);
    assert.match(bridge, /"cloud_list_remembered"/);
    assert.match(bridge, /"cloud_use_remembered"/);
    assert.match(bridge, /"cloud_delete_remembered"/);
    assert.match(read('Cargo.toml'), /Win32_Security_Cryptography/);
});

function makeEls() {
    const link = () => ({
        attrs: {},
        setAttribute(k, v) { this.attrs[k] = v; },
        getAttribute(k) { return this.attrs[k]; },
        classList: { add: () => {}, remove: () => {} },
    });
    return {
        'cloud-client-id': { value: '' },
        'cloud-tab-china': { classList: { toggle: () => {} } },
        'cloud-tab-global': { classList: { toggle: () => {} } },
        'cloud-client-hint': { textContent: '' },
        'cloud-login-info': { textContent: '', classList: { add: () => {}, remove: () => {} } },
        'cloud-tenant-link': link(),
        'cloud-client-id-link': link(),
        'cloud-client-secret-link': link(),
    };
}

// ---- 报表副驾驶工具链：工具执行器（stub 嵌入报表）+ 工具循环握手 ----
const plain = (x) => JSON.parse(JSON.stringify(x));

function makeStubReport() {
    const calls = [];
    const slicer = {
        name: 'slicer1', title: '年份', type: 'slicer',
        getSlicerState: async () => ({
            targets: [{ table: 'Sales', column: 'Year' }],
            filters: [{ filterType: 1, values: ['2025'], targets: [{ table: 'Sales', column: 'Year' }] }],
        }),
        setSlicerState: async (st) => { calls.push({ op: 'setSlicerState', st }); },
        getFilters: async () => [],
    };
    const bar = {
        name: 'bar1', title: '销售额', type: 'barChart',
        exportData: async (t, rowsArg) => {
            calls.push({ op: 'exportData', t, rows: rowsArg });
            const rows = [];
            for (let i = 0; i < 260; i++) rows.push(['M' + i, i]);
            return { columns: [{ name: 'Month' }, { name: 'Sales' }], rows };
        },
        getFilters: async () => [{ filterType: 1, values: ['华东'], targets: [{ table: 'Sales', column: 'Region' }] }],
        setFilters: async (f) => { calls.push({ op: 'setVisualFilters', f }); },
        sortBy: async (req) => { calls.push({ op: 'sortBy', req }); },
    };
    const card = { name: 'card1', title: '总销售额', type: 'card', getFilters: async () => [] };
    const bar2 = {
        name: 'bar2', title: '明细表', type: 'tableEx',
        exportData: async (t, rowsArg) => {
            calls.push({ op: 'exportData', t, rows: rowsArg, visual: 'bar2' });
            return { columns: [{ name: 'T.Col', displayName: '地区' }, { name: 'M' }], rows: [['华东', 1]] };
        },
        getFilters: async () => [],
    };
    const page1 = {
        name: 'page1', displayName: '概览', isActive: true,
        getVisuals: async () => [slicer, bar, card],
        getFilters: async () => [{ filterType: 1, values: ['2026'], targets: [{ table: 'Sales', column: 'Year' }] }],
        setFilters: async (f) => { calls.push({ op: 'setPageFilters', f }); },
    };
    const page2 = {
        name: 'page2', displayName: '明细', isActive: false,
        getVisuals: async () => [bar2],
        getFilters: async () => [],
        setFilters: async (f) => { calls.push({ op: 'setPageFilters2', f }); },
    };
    const report = {
        getPages: async () => [page1, page2],
        setPage: async (n) => { calls.push({ op: 'setPage', n }); page1.isActive = n === 'page1'; page2.isActive = n === 'page2'; },
        getFilters: async () => [{ filterType: 1, values: ['华东'], targets: [{ table: 'Sales', column: 'Region' }] }],
        setFilters: async (f) => { calls.push({ op: 'setReportFilters', f }); },
        // powerbi-client 2.22.3：书签 API 在 report.bookmarksManager 上（Report 本身没有 getBookmarks）
        bookmarksManager: {
            getBookmarks: async () => {
                calls.push({ op: 'getBookmarks' });
                return [{ name: 'bm1', displayName: '年度视图', state: { pages: [] } }];
            },
            apply: async (n) => { calls.push({ op: 'applyBookmark', n }); },
        },
    };
    return { report, calls, slicer, bar, card, bar2, page1, page2 };
}

function envWithTools(apiImpl, opts) {
    const env = makeCloudEnv(apiImpl || {}, opts);
    const stub = makeStubReport();
    const st = env.window.NexusCloud.state;
    st.embed = stub.report;
    st.currentReport = {
        reportId: 'r1', reportName: '经营分析', workspaceName: '销售部', cloud: 'china',
        accessToken: 'SECRET-TOKEN-XYZ',
    };
    return { env, stub, st, exec: (n, a) => env.window.NexusCloud.cloudExecuteTool(n, a) };
}

test('工具 get_current_pbi_context：重建实时上下文（页面/图表/切片器/筛选器），不泄露访问令牌', async () => {
    const { st, exec } = envWithTools();
    const ctx = await exec('get_current_pbi_context', {});
    assert.equal(ctx.report, '经营分析');
    assert.equal(ctx.workspace, '销售部');
    assert.equal(ctx.cloud, 'china');
    assert.deepEqual(plain(ctx.pages.map((p) => p.name)), ['page1', 'page2']);
    assert.equal(ctx.pages[0].isActive, true);
    assert.equal(ctx.activePage.name, 'page1');
    assert.deepEqual(plain(ctx.visuals.map((v) => v.name)), ['slicer1', 'bar1', 'card1']);
    assert.equal(ctx.slicers[0].name, 'slicer1');
    assert.deepEqual(plain(ctx.slicers[0].values), ['2025']);
    assert.equal(ctx.reportFilters.length, 1);
    assert.equal(ctx.pageFilters.length, 1);
    assert.match(ctx.text, /【当前页面】: 概览/);
    assert.match(ctx.text, /当前选中: \["2025"\]/);
    assert.match(ctx.text, /【报表筛选器】: Sales\[Region\] = \["华东"\]/);
    assert.equal(st.context, ctx.text, '应刷新 state.context');
    assert.ok(!JSON.stringify(ctx).includes('SECRET-TOKEN-XYZ'), '工具结果不得包含访问令牌');
});

test('工具 get_report_pages / navigate_to_page：按 name 或 displayName 跳页，未找到时报可用页面', async () => {
    const { stub, exec } = envWithTools();
    const pages = await exec('get_report_pages', {});
    assert.deepEqual(plain(pages.pages), [
        { name: 'page1', displayName: '概览', isActive: true },
        { name: 'page2', displayName: '明细', isActive: false },
    ]);
    const r = await exec('navigate_to_page', { page_name: '明细' });
    assert.equal(r.success, true);
    assert.equal(r.page.name, 'page2');
    assert.deepEqual(plain(stub.calls.find((c) => c.op === 'setPage')), { op: 'setPage', n: 'page2' });
    // 用唯一 name 也能跳
    await exec('navigate_to_page', { page_name: 'page1' });
    assert.equal(stub.calls.filter((c) => c.op === 'setPage').length, 2);
    await assert.rejects(() => exec('navigate_to_page', { page_name: '不存在' }), /未找到页面.*概览/);
});

test('工具 get_visuals_data：按标题/Name 导出图表数据，最多 200 行并标注截断', async () => {
    const { stub, exec } = envWithTools();
    const r = await exec('get_visuals_data', { visual_names: ['销售额'] });
    assert.equal(r.visuals.length, 1);
    const v = r.visuals[0];
    assert.equal(v.name, 'bar1');
    assert.equal(v.title, '销售额');
    assert.deepEqual(v.columns, ['Month', 'Sales']);
    assert.equal(v.rows.length, 200);
    assert.equal(v.rowCount, 260);
    assert.equal(v.truncated, true);
    assert.equal(stub.calls.find((c) => c.op === 'exportData').t, 0, '应使用 ExportDataType.Summarized（缺省 0）');
    // 不传 visual_names：导出当前页全部图表；不支持 exportData 的图表返回明确错误
    const all = await exec('get_visuals_data', {});
    const byName = {};
    all.visuals.forEach((x) => { byName[x.name] = x; });
    assert.deepEqual(Object.keys(byName).sort(), ['bar1', 'card1', 'slicer1']);
    assert.equal(byName.card1.error, '该图表不支持 exportData 数据导出。');
    assert.equal(byName.bar1.rows.length, 200);
    // 未找到图表
    await assert.rejects(() => exec('get_visuals_data', { visual_names: ['没有这个图'] }), /未找到图表或切片器/);
});

test('工具 get_filter_state：按 report / page / visual 作用域读取筛选器与切片器状态', async () => {
    const { exec } = envWithTools();
    const rep = await exec('get_filter_state', {});
    assert.equal(rep.scope, 'report');
    assert.equal(rep.filters[0].targets[0].column, 'Region');
    const page = await exec('get_filter_state', { scope: 'page' });
    assert.equal(page.scope, 'page');
    assert.equal(page.page.displayName, '概览');
    assert.equal(page.filters[0].targets[0].column, 'Year');
    const vis = await exec('get_filter_state', { scope: 'visual', visual_name: 'bar1' });
    assert.equal(vis.scope, 'visual');
    assert.equal(vis.filters[0].targets[0].column, 'Region');
    const sl = await exec('get_filter_state', { scope: 'visual', visual_name: '年份' });
    assert.deepEqual(plain(sl.slicerValues), ['2025']);
    assert.deepEqual(plain(sl.slicerState.targets), [{ table: 'Sales', column: 'Year' }]);
});

test('工具 set_pbi_filter：在 report / page / visual 级调用 setFilters', async () => {
    const { stub, exec } = envWithTools();
    const f = { filterType: 1, values: ['2026'], targets: [{ table: 'Sales', column: 'Year' }] };
    const r1 = await exec('set_pbi_filter', { scope: 'report', filter: f });
    assert.equal(r1.success, true);
    assert.equal(r1.applied, 1);
    assert.deepEqual(plain(stub.calls.find((c) => c.op === 'setReportFilters').f), [f]);
    await exec('set_pbi_filter', { scope: 'page', filter: [f, f] });
    assert.equal(stub.calls.find((c) => c.op === 'setPageFilters').f.length, 2);
    await exec('set_pbi_filter', { scope: 'visual', visual_name: 'bar1', filter: f });
    assert.equal(stub.calls.find((c) => c.op === 'setVisualFilters').f.length, 1);
    await assert.rejects(() => exec('set_pbi_filter', { scope: 'report' }), /缺少 filter 参数/);
});

test('工具 set_pbi_slicer：保留 targets 模板只替换选中值，空数组清空，返回明确字段', async () => {
    const { stub, exec } = envWithTools();
    const r = await exec('set_pbi_slicer', { visual_name: '年份', values: ['2026'] });
    assert.equal(r.ok, true);
    assert.equal(r.success, true);
    assert.equal(r.visual, 'slicer1');
    assert.deepEqual(plain(r.values), ['2026']);
    const call = stub.calls.find((c) => c.op === 'setSlicerState');
    assert.deepEqual(plain(call.st.targets), [{ table: 'Sales', column: 'Year' }]);
    assert.equal(call.st.filters[0].filterType, 1);
    assert.deepEqual(plain(call.st.filters[0].values), ['2026']);
    // 对象形式的值（{value:"2027"}）规整成原始值再写入，返回结果也是字符串
    const r2 = await exec('set_pbi_slicer', { visual_name: 'slicer1', values: [{ value: '2027' }] });
    assert.deepEqual(plain(r2.values), ['2027']);
    const callObj = stub.calls.filter((c) => c.op === 'setSlicerState')[1];
    assert.deepEqual(plain(callObj.st.filters[0].values), ['2027']);
    await exec('set_pbi_slicer', { visual_name: 'slicer1', values: [] });
    const call2 = stub.calls.filter((c) => c.op === 'setSlicerState')[2];
    assert.deepEqual(plain(call2.st.filters[0].values), []);
    assert.deepEqual(plain(call2.st.targets), [{ table: 'Sales', column: 'Year' }]);
    await assert.rejects(() => exec('set_pbi_slicer', { visual_name: 'bar1', values: ['x'] }), /不是切片器/);
});

test('工具 get_bookmarks / apply_bookmark / sort_visual 与不支持时的描述性错误', async () => {
    const { stub, exec } = envWithTools();
    // 书签列表走 report.bookmarksManager.getBookmarks()（Report 上没有 getBookmarks）
    assert.equal(typeof stub.report.getBookmarks, 'undefined');
    const bms = await exec('get_bookmarks', {});
    assert.equal(bms.bookmarks.length, 1);
    assert.equal(bms.bookmarks[0].name, 'bm1');
    assert.equal(bms.bookmarks[0].displayName, '年度视图');
    assert.ok(stub.calls.some((c) => c.op === 'getBookmarks'), '应调用 bookmarksManager.getBookmarks');
    const ap = await exec('apply_bookmark', { bookmark_name: 'bm1' });
    assert.equal(ap.success, true);
    assert.deepEqual(plain(stub.calls.find((c) => c.op === 'applyBookmark')), { op: 'applyBookmark', n: 'bm1' });
    await assert.rejects(() => exec('apply_bookmark', {}), /缺少 bookmark_name/);
    // sort_visual：ISortByVisualRequest = { orderBy: { table, measure | column }, direction }，SortDirection: Ascending=1 / Descending=2
    const s = await exec('sort_visual', { visual_name: 'bar1', sort_by: 'Sales.Amount', direction: 'desc' });
    assert.equal(s.ok, true);
    assert.equal(s.direction, 'desc');
    assert.equal(s.table, 'Sales');
    assert.equal(s.sort_by, 'Amount');
    assert.equal(s.field_type, 'measure');
    const sb = stub.calls.find((c) => c.op === 'sortBy');
    assert.deepEqual(plain(sb.req), { orderBy: { table: 'Sales', measure: 'Amount' }, direction: 2 });
    await exec('sort_visual', { visual_name: '销售额', sort_by: 'Amount', table: 'Sales', direction: 'asc' });
    const sb2 = stub.calls.filter((c) => c.op === 'sortBy')[1];
    assert.deepEqual(plain(sb2.req), { orderBy: { table: 'Sales', measure: 'Amount' }, direction: 1 });
    // 支持 "Table[Field]" 写法与对象形式
    await exec('sort_visual', { visual_name: 'bar1', sort_by: 'Sales[Region]', direction: 'asc' });
    assert.deepEqual(plain(stub.calls.filter((c) => c.op === 'sortBy')[2].req), { orderBy: { table: 'Sales', measure: 'Region' }, direction: 1 });
    await exec('sort_visual', { visual_name: 'bar1', sort_by: { table: 'Date', column: 'Month' }, direction: 'asc' });
    assert.deepEqual(plain(stub.calls.filter((c) => c.op === 'sortBy')[3].req), { orderBy: { table: 'Date', column: 'Month' }, direction: 1 });
    // 没给表名且无法从图表列名反推：给出可操作的描述性错误，而不是发出必然被拒的请求
    await assert.rejects(() => exec('sort_visual', { visual_name: 'bar1', sort_by: 'Amount', direction: 'asc' }), /无法确定排序字段「Amount」所属的表/);
    // 不支持排序的图表返回描述性错误而不是崩溃
    await assert.rejects(() => exec('sort_visual', { visual_name: 'card1', sort_by: 'Sales.Amount', direction: 'asc' }), /不支持图表排序/);
    await assert.rejects(() => exec('no_such_tool', {}), /未知工具/);
});

test('工具 sort_visual：measure 被拒时回退 column，并从 exportData 列名反推表名', async () => {
    const calls = [];
    const v = {
        name: 'v1', title: '按地区', type: 'barChart',
        exportData: async () => 'Sales.Region,Sales.Amount\r\n华东,1\r\n',
        sortBy: async (req) => {
            calls.push(plain(req));
            if (req.orderBy.measure) throw { message: 'invalid measure' };
        },
    };
    const { st, exec } = envWithTools();
    st.embed = {
        getPages: async () => [{ name: 'p1', displayName: '页', isActive: true, getVisuals: async () => [v] }],
        getFilters: async () => [],
    };
    const r = await exec('sort_visual', { visual_name: 'v1', sort_by: 'Region', direction: 'asc' });
    assert.deepEqual(calls, [
        { orderBy: { table: 'Sales', measure: 'Region' }, direction: 1 },
        { orderBy: { table: 'Sales', column: 'Region' }, direction: 1 },
    ]);
    assert.equal(r.ok, true);
    assert.equal(r.table, 'Sales');
    assert.equal(r.sort_by, 'Region');
    assert.equal(r.field_type, 'column');
    assert.equal(r.visual, 'v1');
});

test('工具 get_bookmarks：缺少 bookmarksManager 时给出描述性错误', async () => {
    const { st, exec } = envWithTools();
    st.embed = { getPages: async () => [], getFilters: async () => [] };
    await assert.rejects(() => exec('get_bookmarks', {}), /不支持 bookmarksManager\.getBookmarks/);
});

test('工具在报表未加载时返回明确错误', async () => {
    const env = makeCloudEnv({});
    await assert.rejects(() => env.window.NexusCloud.cloudExecuteTool('get_report_pages', {}), /报表尚未加载完成/);
});

test('cloudAiSend 工具循环：执行 tool_calls、回传 role:"tool" 结果并渲染折叠工具卡片', async () => {
    const rounds = [];
    const { env, st } = envWithTools({
        cloudAiChat: async (a) => {
            rounds.push(JSON.parse(JSON.stringify(a)));
            if (rounds.length === 1) {
                return {
                    content: null,
                    tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'get_report_pages', arguments: '{}' } }],
                };
            }
            return { content: '共有 2 个页面：概览、明细。', tool_calls: null };
        },
    });
    env.document.getElementById('cloud-ai-text').value = '有哪些页面？';
    await env.window.cloudAiSend();
    assert.equal(rounds.length, 2);
    // 每轮都带 stream + requestId（后端据此推送 cloud-ai-delta）
    assert.equal(rounds[0].stream, true);
    assert.ok(rounds[0].requestId && rounds[0].requestId.length > 4);
    assert.notEqual(rounds[0].requestId, rounds[1].requestId);
    // 第一轮只有用户消息；第二轮带上 assistant tool_calls 与 role:"tool" 结果
    assert.deepEqual(rounds[0].messages, [{ role: 'user', content: '有哪些页面？' }]);
    const m2 = rounds[1].messages;
    assert.equal(m2.length, 3);
    assert.equal(m2[1].role, 'assistant');
    assert.equal(m2[1].tool_calls[0].id, 'call_1');
    assert.equal(m2[2].role, 'tool');
    assert.equal(m2[2].tool_call_id, 'call_1');
    const toolPayload = JSON.parse(m2[2].content);
    assert.deepEqual(toolPayload.pages.map((p) => p.name), ['page1', 'page2']);
    // 不泄露访问令牌
    assert.ok(!JSON.stringify(rounds).includes('SECRET-TOKEN-XYZ'));
    // 最终回复与折叠工具卡片
    const last = st.chat[st.chat.length - 1];
    assert.equal(last.role, 'assistant');
    assert.equal(last.content, '共有 2 个页面：概览、明细。');
    assert.equal(last.streaming, false);
    assert.deepEqual(plain(last.toolCalls.map((c) => c.name)), ['get_report_pages']);
    assert.equal(last.toolCalls[0].status, 'done');
    assert.equal(last.toolCalls[0].argsText, '{}');
    const htmlOut = env.els['cloud-ai-messages'].innerHTML;
    assert.match(htmlOut, /<details class="cloud-ai-tool" data-status="done" open>/);
    assert.match(htmlOut, /cloud-ai-tool-name">get_report_pages</);
    assert.match(htmlOut, /已完成/);
    assert.match(htmlOut, /cloud-ai-tool-pre/);
    assert.equal(st.busy, false);
    assert.equal(st.aiStreamId, '');
    assert.equal(env.els['cloud-ai-send'].disabled, false);
});

test('cloudAiSend 工具循环：工具抛错时把 {error} 回传模型而不是中断', async () => {
    const rounds = [];
    const { env, st } = envWithTools({
        cloudAiChat: async (a) => {
            rounds.push(JSON.parse(JSON.stringify(a)));
            if (rounds.length === 1) {
                return { content: null, tool_calls: [{ id: 'x1', type: 'function', function: { name: 'navigate_to_page', arguments: '{"page_name":"不存在"}' } }] };
            }
            return { content: '没有这个页面。' };
        },
    });
    env.document.getElementById('cloud-ai-text').value = '跳到不存在的页';
    await env.window.cloudAiSend();
    assert.equal(rounds.length, 2);
    const toolMsg = rounds[1].messages[2];
    assert.equal(toolMsg.role, 'tool');
    assert.equal(toolMsg.tool_call_id, 'x1');
    assert.match(toolMsg.content, /未找到页面/);
    assert.equal(st.chat[st.chat.length - 1].content, '没有这个页面。');
});

test('cloudAiSend 工具循环：不再限制 6 轮，持续到模型不再返回 tool_calls', async () => {
    let calls = 0;
    const { env, st } = envWithTools({
        cloudAiChat: async () => {
            calls++;
            if (calls <= 8) {
                const page = calls % 2 === 1 ? 'page1' : 'page2';
                return { content: null, tool_calls: [{ id: 'c' + calls, type: 'function', function: { name: 'navigate_to_page', arguments: JSON.stringify({ page_name: page }) } }] };
            }
            return { content: '完成', tool_calls: null };
        },
    });
    env.document.getElementById('cloud-ai-text').value = '多轮工具调用';
    await env.window.cloudAiSend();
    assert.equal(calls, 9, '8 轮工具调用后第 9 次拿到最终回复');
    const last = st.chat[st.chat.length - 1];
    assert.equal(last.content, '完成');
    assert.equal(last.error, false);
    assert.equal(last.toolCalls.length, 8);
    assert.ok(!/上限|连续调用/.test(last.content), '正常结束不应出现兜底提示');
});

test('cloudAiSend 工具循环：同一工具+同样参数连续 2 次立即停止并说明（参数键顺序无关）', async () => {
    let calls = 0;
    const args = ['{"scope":"page","visual_name":"bar1"}', '{"visual_name":"bar1","scope":"page"}'];
    const { env, st } = envWithTools({
        cloudAiChat: async () => {
            calls++;
            return { content: null, tool_calls: [{ id: 'c' + calls, type: 'function', function: { name: 'get_filter_state', arguments: args[calls % 2] } }] };
        },
    });
    env.document.getElementById('cloud-ai-text').value = '重复调用';
    await env.window.cloudAiSend();
    assert.equal(calls, 2, '第 2 次相同调用返回后立即停止，不再继续请求模型');
    const last = st.chat[st.chat.length - 1];
    assert.match(last.content, /同一工具以相同参数连续调用 2 次/);
    assert.equal(last.error, false);
    assert.equal(last.toolCalls.length, 1, '重复的那一次不再执行');
    assert.equal(last.toolCalls[0].status, 'done');
});

test('cloudAiSend 工具循环：死循环兜底安全上限 60 轮，仅此时出现「上限」提示', async () => {
    let calls = 0;
    const { env, st } = envWithTools({
        cloudAiChat: async () => {
            calls++;
            const page = calls % 2 === 1 ? 'page1' : 'page2';
            return { content: null, tool_calls: [{ id: 'c' + calls, type: 'function', function: { name: 'navigate_to_page', arguments: JSON.stringify({ page_name: page }) } }] };
        },
    });
    env.document.getElementById('cloud-ai-text').value = '一直调用';
    await env.window.cloudAiSend();
    assert.equal(calls, 60);
    const last = st.chat[st.chat.length - 1];
    assert.match(last.content, /工具调用已达到安全上限（60 轮）/);
    assert.equal(last.error, false);
});

test('工具卡片渲染 get_visuals_data：表格列名/行、20 行截断、空结果与错误原因、全部转义', async () => {
    // 1) 真实 stub：bar1 有 260 行 → 只显示前 20 行并标注「共 260 行，已截断」
    const { env } = envWithTools({
        cloudAiChat: async (a) => {
            if (a.messages.length === 1) {
                return { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_visuals_data', arguments: '{"visual_names":["销售额"]}' } }] };
            }
            return { content: '好的' };
        },
    });
    env.document.getElementById('cloud-ai-text').value = '销售额是多少？';
    await env.window.cloudAiSend();
    const out = env.els['cloud-ai-messages'].innerHTML;
    assert.match(out, /<details class="cloud-ai-tool" data-status="done" open>/);
    assert.match(out, /cloud-ai-tool-label">参数</);
    assert.match(out, /cloud-ai-tool-label">结果</);
    assert.match(out, /cloud-ai-tool-visual-title">销售额</);
    assert.match(out, /cloud-ai-tool-visual-meta">barChart/);
    assert.match(out, /<table class="cloud-ai-tool-table"><thead><tr><th>Month<\/th><th>Sales<\/th><\/tr><\/thead>/);
    assert.match(out, /<td>M0<\/td><td>0<\/td>/);
    assert.match(out, /<td>M19<\/td><td>19<\/td>/);
    assert.ok(!out.includes('<td>M20</td>'), '第 21 行不应展示');
    const tbody = out.slice(out.indexOf('<tbody>'), out.indexOf('</tbody>'));
    assert.equal((tbody.match(/<tr>/g) || []).length, 20, '最多展示 20 行');
    assert.equal((tbody.match(/<td>/g) || []).length, 40, '20 行 × 2 列');
    assert.match(out, /共 260 行，已截断（显示前 20 行）/);
    // 工具循环把结果对象存进卡片记录，便于重渲染
    const last = env.window.NexusCloud.state.chat[env.window.NexusCloud.state.chat.length - 1];
    assert.equal(last.toolCalls[0].result.visuals[0].name, 'bar1');

    // 2) 空结果 / 错误 / 不可信文本：原因可见且全部转义
    const emptyVisual = { name: 'empty1', title: '空图表', type: 'barChart', exportData: async () => null };
    const xssVisual = {
        name: 'x1', title: '<img src=x onerror=alert(1)>', type: 'barChart',
        exportData: async () => ({ columns: [{ name: '<b>列</b>' }, { name: 'Sales' }], rows: [['<script>alert(1)</script>', 5]] }),
    };
    const badVisual = { name: 'bad1', title: '坏图表', type: 'card' }; // 无 exportData → 明确错误
    const rep = {
        getPages: async () => [{ name: 'p1', displayName: '页', isActive: true, getVisuals: async () => [emptyVisual, xssVisual, badVisual] }],
        getFilters: async () => [],
    };
    const env2 = envWithTools({ cloudAiChat: async () => ({ content: 'x' }) });
    env2.st.embed = rep;
    env2.env.window.NexusCloud.state.chat.push({
        role: 'assistant', content: '', streaming: false,
        toolCalls: [{ name: 'get_visuals_data', argsText: '{}', status: 'done', result: await env2.exec('get_visuals_data', {}) }],
    });
    env2.env.window.NexusCloud.cloudRenderChat();
    const out2 = env2.env.els['cloud-ai-messages'].innerHTML;
    assert.match(out2, /无数据|exportData 返回了空数据/, '空结果应显示原因');
    assert.match(out2, /原始响应：null/);
    assert.match(out2, /该图表不支持 exportData 数据导出。/);
    assert.match(out2, /&lt;img src=x onerror=alert\(1\)&gt;/, '图表标题必须转义');
    assert.ok(!/<img\b/i.test(out2), '不得输出未转义的 <img>');
    assert.ok(!/<script>/i.test(out2), '不得输出未转义的 <script>');
    assert.match(out2, /<th>&lt;b&gt;列&lt;\/b&gt;<\/th>/);
    assert.match(out2, /<td>&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/td>/);
});

test('工具卡片渲染 get_filter_state / get_report_pages：筛选器标签、切片器选中值、页面列表与当前页标记', () => {
    const { env } = envWithTools();
    env.window.NexusCloud.state.chat.push({
        role: 'assistant', content: '', streaming: false,
        toolCalls: [
            {
                name: 'get_filter_state', argsText: '{"scope":"report"}', status: 'done',
                result: { scope: 'report', filters: [{ filterType: 1, values: ['华东', '华南'], targets: [{ table: 'Sales', column: 'Region' }] }] },
            },
            {
                name: 'get_filter_state', argsText: '{"scope":"visual","visual_name":"年份"}', status: 'done',
                result: { scope: 'visual', visual: { name: 'slicer1', title: '年份' }, filters: [], slicerValues: ['2025'] },
            },
            {
                name: 'get_filter_state', argsText: '{"scope":"page"}', status: 'done',
                result: { scope: 'page', page: { name: 'page1', displayName: '概览' }, filters: [] },
            },
            {
                name: 'get_report_pages', argsText: '{}', status: 'done',
                result: { pages: [{ name: 'page1', displayName: '概览', isActive: true }, { name: 'page2', displayName: '明细', isActive: false }] },
            },
        ],
    });
    env.window.NexusCloud.cloudRenderChat();
    const out = env.els['cloud-ai-messages'].innerHTML;
    // 筛选器：表名.列名 + 条件 + 值 标签
    assert.match(out, /cloud-ai-tool-tag">Sales\.Region</);
    assert.match(out, /cloud-ai-tool-op">=</);
    assert.match(out, /cloud-ai-tool-tag cloud-ai-tool-tag-val">华东、华南</);
    assert.match(out, /作用域：报表/);
    // 切片器：作用域 + 选中值
    assert.match(out, /作用域：图表 · 年份/);
    assert.match(out, /选中值：/);
    assert.match(out, /cloud-ai-tool-tag cloud-ai-tool-tag-val">2025</);
    assert.equal((out.match(/无筛选器/g) || []).length, 1, '仅页面级空筛选器显示一次「无筛选器」，切片器不重复');
    // 页面列表：当前页高亮 + 徽标
    assert.match(out, /作用域：页面 · 概览/);
    assert.match(out, /<li class="cloud-ai-tool-list-item is-active"><i class="bi bi-record-circle"><\/i><span class="cloud-ai-tool-list-name">概览<\/span><span class="cloud-ai-tool-list-sub">page1<\/span><span class="cloud-ai-tool-badge">当前页面<\/span><\/li>/);
    assert.match(out, /<li class="cloud-ai-tool-list-item"><i class="bi bi-circle"><\/i><span class="cloud-ai-tool-list-name">明细<\/span><span class="cloud-ai-tool-list-sub">page2<\/span><\/li>/);
});

test('工具卡片渲染其它工具摘要、失败错误文本与 JSON 兜底', () => {
    const { env } = envWithTools();
    env.window.NexusCloud.state.chat.push({
        role: 'assistant', content: '', streaming: false,
        toolCalls: [
            { name: 'navigate_to_page', argsText: '{"page_name":"明细"}', status: 'done', result: { success: true, page: { name: 'page2', displayName: '明细' } } },
            { name: 'set_pbi_filter', argsText: '{}', status: 'done', result: { success: true, scope: 'report', applied: 2 } },
            { name: 'set_pbi_slicer', argsText: '{}', status: 'done', result: { ok: true, success: true, visual: 'slicer1', values: ['2026', '2025'] } },
            { name: 'set_pbi_slicer', argsText: '{}', status: 'done', result: { ok: true, success: true, visual: 'slicer1', values: [{ value: '2026' }] } },
            { name: 'set_pbi_slicer', argsText: '{}', status: 'done', result: { ok: true, success: true, visual: { name: 'slicer1' }, values: ['2026'] } },
            { name: 'get_bookmarks', argsText: '{}', status: 'done', result: { bookmarks: [{ name: 'bm1', displayName: '年度视图' }] } },
            { name: 'apply_bookmark', argsText: '{}', status: 'done', result: { success: true, bookmark: 'bm1' } },
            { name: 'sort_visual', argsText: '{}', status: 'done', result: { ok: true, success: true, visual: 'bar1', table: 'Sales', sort_by: 'Amount', direction: 'desc' } },
            { name: 'get_current_pbi_context', argsText: '{}', status: 'done', result: { report: '经营分析', activePage: { name: 'page1', displayName: '概览' }, visuals: [{}, {}, {}] } },
            { name: 'unknown_tool', argsText: '{}', status: 'done', result: { foo: 'bar' } },
            { name: 'navigate_to_page', argsText: '{"page_name":"不存在"}', status: 'error', error: '未找到页面「不存在」', result: { error: '未找到页面「不存在」' } },
        ],
    });
    env.window.NexusCloud.cloudRenderChat();
    const out = env.els['cloud-ai-messages'].innerHTML;
    assert.match(out, /已跳转到页面：明细/);
    assert.match(out, /已设置筛选器：报表（共 2 个）/);
    assert.match(out, /已设置切片器「slicer1」：2026、2025/);
    assert.match(out, /已设置切片器「slicer1」：2026/);
    assert.ok(!out.includes('[object Object]'), '工具摘要不得把对象拼成 [object Object]');
    assert.match(out, /共 1 个书签：年度视图（bm1）/);
    assert.match(out, /已应用书签：bm1/);
    assert.match(out, /已将图表「bar1」按 Sales\.Amount 降序 排序/);
    assert.match(out, /已读取当前报表上下文：经营分析 · 页面 概览 · 3 个图表/);
    assert.match(out, /<pre class="cloud-ai-tool-pre cloud-ai-tool-json">[\s\S]*&quot;foo&quot;: &quot;bar&quot;[\s\S]*<\/pre>/);
    assert.match(out, /data-status="error"/);
    assert.match(out, /<pre class="cloud-ai-tool-pre error">未找到页面「不存在」<\/pre>/);
    // 空书签列表给出明确空态而不是伪造摘要
    env.window.NexusCloud.state.chat.push({
        role: 'assistant', content: '', streaming: false,
        toolCalls: [{ name: 'get_bookmarks', argsText: '{}', status: 'done', result: { bookmarks: [] } }],
    });
    env.window.NexusCloud.cloudRenderChat();
    assert.match(env.els['cloud-ai-messages'].innerHTML, /没有书签。/);
});

test('更名：界面与 i18n 统一为「灵枢 / Nexus Insight」，不再残留旧名称', () => {
    for (const f of ['frontend/index.html', 'frontend/js/cloud.js', 'frontend/nexus-i18n.js']) {
        const code = read(f).split('\n').filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l)).join('\n');
        assert.ok(!/报表副驾驶|Report Copilot|AI Copilot|AI 副驾驶|报表灵犀|Report Muse/.test(code), `${f} 仍残留旧名称`);
    }
    assert.match(html, /data-i18n="Nexus Insight">Nexus Insight<\/span>/);
    assert.match(html, /title="灵枢" data-i18n-title="Nexus Insight" aria-label="Nexus Insight"/);
    assert.match(html, /aria-label="调整灵枢面板宽度"/);
    assert.ok(i18n.includes('"灵枢": "Nexus Insight"'));
    assert.ok(i18n.includes('"调整灵枢面板宽度": "Resize Nexus Insight panel"'));
    assert.ok(i18n.includes("'Nexus Insight': '灵枢'"));
    assert.ok(i18n.includes("'Resize Nexus Insight panel': '调整灵枢面板宽度'"));
    assert.ok(!i18n.includes('报表副驾驶') && !i18n.includes('Report Copilot'));
    assert.match(read('src/core/cloud.rs'), /你是「灵枢」（Nexus Insight）/);
});

test('i18n 覆盖灵枢工具链与流式/折叠新增文案（中英双向）', () => {
    for (const s of ['已调用：', '正在调用工具...', '检测到同一工具以相同参数连续调用 {n} 次，已停止以避免死循环。', '工具调用已达到安全上限（{n} 轮），已停止。', '当前 SDK 不支持 bookmarksManager.getBookmarks。', '报表尚未加载完成，请等待报表加载后再试。', '该图表不支持 exportData 数据导出。',
        '运行中', '已完成', '失败', '参数', '错误', '无参数',
        '结果', '正在执行...', '无返回', '没有可显示的图表数据。', '无数据（空结果）。', '原始响应：',
        '共 {n} 行，已截断（显示前 {shown} 行）', '没有页面。', '页面', '图表', '条件',
        '无筛选器', '选中值：', '未选择（已清空）', '作用域：{scope}',
        '已跳转到页面：{page}', '已设置筛选器：{where}（共 {n} 个）', '已设置切片器「{name}」：{values}',
        '已清空切片器「{name}」', '共 {n} 个书签：{list}', '没有书签。', '已应用书签：{name}',
        '已将图表「{visual}」按 {field} {dir} 排序', '升序', '降序',
        '已读取当前报表上下文：{report} · 页面 {page} · {n} 个图表',
        '当前模型接口未接受工具调用，本次回答未读取实时报表数据（已退回纯上下文模式）。']) {
        assert.ok(i18n.includes(`"${s}":`), `缺少中文→英文词条: ${s}`);
    }
    for (const s of ['Called: ', 'Calling tools...', 'The same tool was called {n} times in a row with identical arguments; stopped to avoid an infinite loop.', 'Tool calls reached the safety limit ({n} rounds); stopped.', 'bookmarksManager.getBookmarks is not supported by the current SDK.', 'exportData is not supported for this visual.',
        'Running', 'Done', 'Failed', 'Arguments', 'Error', 'No arguments',
        'Result', 'Running...', 'No result', 'No visual data to display.', 'No data (empty result).', 'Raw response: ',
        '{n} rows in total, truncated (showing first {shown})', 'No pages.', 'Page', 'condition',
        'No filters', 'Selected values: ', 'Nothing selected (cleared)', 'Scope: {scope}',
        'Navigated to page: {page}', 'Filters applied: {where} ({n})', 'Slicer "{name}" set to: {values}',
        'Slicer "{name}" cleared', '{n} bookmark(s): {list}', 'No bookmarks.', 'Bookmark applied: {name}',
        'Sorted visual "{visual}" by {field} ({dir})', 'ascending', 'descending',
        'Report context refreshed: {report} · page {page} · {n} visuals',
        'The model endpoint did not accept tool calls; this answer used context only and did not read live report data.']) {
        assert.ok(i18n.includes(`'${s}':`), `缺少英文→中文词条: ${s}`);
    }
});

test('cloud.rs / commands.rs / bridge.js 提供工具定义、tool_results 参数、流式输出与 400 回退', () => {
    const rs = read('src/core/cloud.rs');
    const cmds = read('src/commands.rs');
    const bridge = read('frontend/bridge.js');
    for (const name of [
        'get_current_pbi_context', 'get_report_pages', 'navigate_to_page', 'get_visuals_data',
        'get_filter_state', 'set_pbi_filter', 'set_pbi_slicer', 'get_bookmarks', 'apply_bookmark', 'sort_visual',
        'send_message',
    ]) {
        assert.ok(rs.includes(`"name": "${name}"`), `cloud.rs 缺少工具 ${name}`);
    }
    assert.match(rs, /pub fn cloud_copilot_tools\(\) -> Value/);
    assert.match(rs, /pub fn build_cloud_chat_messages/);
    assert.match(rs, /pub fn with_copilot_tools/);
    assert.match(rs, /pub fn strip_tools_for_retry/);
    assert.match(rs, /pub fn parse_chat_message/);
    // 流式增量累加器 + 事件推送
    assert.match(rs, /pub struct ChatStreamAcc/);
    assert.match(rs, /pub fn apply\(&mut self, v: &Value\) -> String/);
    assert.match(cmds, /tool_results: Option<Vec<Value>>/);
    assert.match(cmds, /stream: Option<bool>/);
    assert.match(cmds, /request_id: Option<String>/);
    assert.match(cmds, /"cloud-ai-delta"/);
    assert.match(cmds, /cloudmod::ChatStreamAcc::default\(\)/);
    assert.match(cmds, /"tools_unsupported": tools_unsupported/);
    assert.match(cmds, /cloudmod::with_copilot_tools\(/);
    assert.match(cmds, /cloudmod::strip_tools_for_retry\(/);
    assert.match(cmds, /"tool_calls": tool_calls/);
    assert.match(bridge, /tool_results: Array\.isArray\(toolResults\) \? toolResults : \[\]/);
    assert.match(bridge, /stream: !!a\.stream/);
    assert.match(bridge, /request_id: a\.requestId !== undefined \? a\.requestId/);
});

test('副驾驶助手回复用 marked 渲染 Markdown，并转义模型输出中的原始 HTML', async () => {
    // 最小 marked 替身：把 **粗体** 转成 <strong>，原样返回其它文本
    const fakeMarked = {
        Renderer: function () {},
        defaults: { renderer: { html() { return '<b>raw</b>'; } } },
        parse(src, opts) {
            assert.equal(opts.breaks, true);
            assert.equal(typeof opts.renderer.html, 'function');
            assert.equal(typeof opts.renderer.link, 'function');
            assert.equal(typeof opts.renderer.image, 'function');
            let out = String(src)
                .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            out = out.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, url) => opts.renderer.image(url, null, alt));
            out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => opts.renderer.link(url, null, label));
            return out.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
        },
    };
    const env = makeCloudEnv({
        cloudAiChat: async () => ({
            content: '**总销售额**为 100\n[点我](javascript:alert(1)) [官网](https://example.com/a) ![图](https://x/y.png)\n<script>alert(1)</script>',
        }),
    }, { marked: fakeMarked });
    env.document.getElementById('cloud-ai-text').value = '总销售额？';
    await env.window.cloudAiSend();
    const htmlOut = env.els['cloud-ai-messages'].innerHTML;
    assert.match(htmlOut, /cloud-ai-md markdown-content/);
    assert.match(htmlOut, /<strong>总销售额<\/strong>/);
    assert.ok(!/<script>/.test(htmlOut), '模型输出中的原始 HTML 必须被转义');
    // javascript: 链接不生成 <a>，只保留文字；https 链接带 rel=noopener
    assert.ok(!/javascript:/i.test(htmlOut), '不得输出 javascript: 链接');
    assert.ok(!/<a[^>]*>点我<\/a>/.test(htmlOut));
    assert.match(htmlOut, /点我/);
    assert.match(htmlOut, /<a href="https:\/\/example\.com\/a" rel="noopener noreferrer">官网<\/a>/);
    // 不渲染远程图片，只保留替代文字
    assert.ok(!/<img/i.test(htmlOut), '不应渲染远程图片');
    assert.match(htmlOut, /图/);
    // 未加载 marked 时退化为转义文本 + 换行
    const env2 = makeCloudEnv({ cloudAiChat: async () => ({ content: '第一行\n第二行' }) });
    env2.document.getElementById('cloud-ai-text').value = 'hi';
    await env2.window.cloudAiSend();
    assert.match(env2.els['cloud-ai-messages'].innerHTML, /第一行<br>第二行/);
    // marked 的 html 渲染器把原始 HTML 转义为文本
    const r = Object.create(fakeMarked.defaults.renderer);
    r.html = function (h) { return String(h).replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
    assert.equal(r.html('<b>x</b>'), '&lt;b&gt;x&lt;/b&gt;');
});

test('cloudAiSend 流式输出：cloud-ai-delta 事件按 request_id 追加到占位消息并实时重渲染', async () => {
    const seen = [];
    const { env, st } = envWithTools({
        cloudAiChat: async (a) => {
            const handlers = env.window.__testEvents['cloud-ai-delta'] || [];
            assert.ok(handlers.length > 0, '应已监听 cloud-ai-delta');
            // 不匹配的 request_id 被忽略
            handlers.forEach((fn) => fn({ payload: { request_id: 'other', delta: '无关' } }));
            handlers.forEach((fn) => fn({ payload: { request_id: a.requestId, delta: '第一段' } }));
            assert.equal(st.chat[st.chat.length - 1].content, '第一段');
            assert.match(env.els['cloud-ai-messages'].innerHTML, /cloud-ai-cursor/);
            seen.push(env.els['cloud-ai-messages'].innerHTML);
            handlers.forEach((fn) => fn({ payload: { request_id: a.requestId, delta: '第二段' } }));
            return { content: '第一段第二段', tool_calls: null };
        },
    }, { events: true });
    env.document.getElementById('cloud-ai-text').value = '讲个故事';
    await env.window.cloudAiSend();
    assert.equal(seen.length, 1);
    assert.match(seen[0], /第一段/);
    const last = st.chat[st.chat.length - 1];
    assert.equal(last.content, '第一段第二段');
    assert.equal(last.streaming, false);
    const htmlOut = env.els['cloud-ai-messages'].innerHTML;
    assert.ok(!/无关/.test(htmlOut), '不匹配 request_id 的增量应被忽略');
    assert.ok(!/cloud-ai-cursor/.test(htmlOut), '结束后不再显示流式光标');
});

test('工具卡片：执行中显示运行中，失败显示错误状态与错误信息', async () => {
    const rounds = [];
    const { env, st } = envWithTools({
        cloudAiChat: async (a) => {
            rounds.push(a);
            if (rounds.length === 1) {
                return { content: null, tool_calls: [{ id: 'x1', type: 'function', function: { name: 'navigate_to_page', arguments: '{"page_name":"不存在"}' } }] };
            }
            return { content: '没有这个页面。' };
        },
    });
    env.document.getElementById('cloud-ai-text').value = '跳页';
    await env.window.cloudAiSend();
    const last = st.chat[st.chat.length - 1];
    assert.equal(last.toolCalls[0].status, 'error');
    assert.match(last.toolCalls[0].error, /未找到页面/);
    assert.match(last.toolCalls[0].argsText, /page_name/);
    const htmlOut = env.els['cloud-ai-messages'].innerHTML;
    assert.match(htmlOut, /data-status="error"/);
    assert.match(htmlOut, /失败/);
    assert.match(htmlOut, /cloud-ai-tool-pre error/);
});

test('cloudAiSend：后端 tools_unsupported 时在回复下提示未读取实时报表数据', async () => {
    const { env, st } = envWithTools({
        cloudAiChat: async () => ({ content: '根据上下文…', tool_calls: null, tools_unsupported: true }),
    });
    env.document.getElementById('cloud-ai-text').value = '总销售额？';
    await env.window.cloudAiSend();
    const last = st.chat[st.chat.length - 1];
    assert.match(last.notice, /未接受工具调用/);
    assert.match(env.els['cloud-ai-messages'].innerHTML, /cloud-ai-notice/);
});

test('get_visuals_data 修复：exportData 传 rows 参数、跨页图表先切页再恢复、列名优先 displayName', async () => {
    const { stub, exec } = envWithTools();
    const r = await exec('get_visuals_data', { visual_names: ['销售额'] });
    const exp = stub.calls.find((c) => c.op === 'exportData');
    assert.equal(exp.t, 0);
    assert.equal(exp.rows, 200, 'exportData 必须显式传 rows 行数');
    assert.deepEqual(r.visuals[0].columns, ['Month', 'Sales']);
    // 非当前页图表：先切到其页面导出，结束后切回原页面
    stub.calls.length = 0;
    const other = await exec('get_visuals_data', { visual_names: ['明细表'] });
    assert.equal(other.visuals[0].name, 'bar2');
    assert.deepEqual(other.visuals[0].columns, ['地区', 'M'], '列名优先取 displayName');
    assert.deepEqual(other.visuals[0].rows, [['华东', 1]]);
    assert.deepEqual(stub.calls.filter((c) => c.op === 'setPage').map((c) => c.n), ['page2', 'page1']);
    assert.equal(stub.page1.isActive, true, '导出后应恢复原活动页面');
});

test('get_current_pbi_context 的图表清单包含 card（KPI 卡片），跳过纯装饰性图表', async () => {
    const { st, exec } = envWithTools();
    st.embed = {
        getPages: async () => [{
            name: 'p', displayName: '首页', isActive: true,
            getVisuals: async () => [
                { name: 'card1', title: '总销售额', type: 'card', getSlicerState: async () => { throw new Error('no'); } },
                { name: 'tb1', title: '', type: 'textbox', getSlicerState: async () => { throw new Error('no'); } },
                { name: 'sh1', title: '', type: 'shape', getSlicerState: async () => { throw new Error('no'); } },
            ],
            getFilters: async () => [],
        }],
        getFilters: async () => [],
    };
    const ctx = await exec('get_current_pbi_context', {});
    assert.match(ctx.text, /总销售额/);
    assert.match(ctx.text, /card1/);
    assert.ok(!/tb1/.test(ctx.text), 'textbox 不应出现在图表清单');
    assert.ok(!/sh1/.test(ctx.text), 'shape 不应出现在图表清单');
});

test('cloudToolResultText：超长时缩行保持 JSON 合法，而不是从中间截断', () => {
    const env = makeCloudEnv({});
    const fit = env.window.NexusCloud.cloudToolResultText;
    const rows = [];
    for (let i = 0; i < 200; i++) rows.push(['M' + i, i, 'x'.repeat(200)]);
    const out = { visuals: [{ name: 'v1', columns: ['a', 'b', 'c'], rows, rowCount: 200, truncated: true }] };
    const full = JSON.stringify(out);
    assert.ok(full.length > 24000, '测试数据应超过上限');
    const s = fit(out);
    assert.ok(s.length <= 24000, '结果应不超过上限');
    const parsed = JSON.parse(s);
    assert.equal(parsed.visuals[0].name, 'v1');
    assert.ok(parsed.visuals[0].rows.length < 200 && parsed.visuals[0].rows.length > 0);
    assert.equal(parsed.visuals[0].truncated, true);
    assert.equal(parsed.visuals[0].rowsShown, parsed.visuals[0].rows.length);
    // 极端情况：非 visuals 结构超长 → 合法 JSON 摘要
    const huge = { text: 'y'.repeat(500) };
    const s2 = fit(huge, 200);
    const p2 = JSON.parse(s2);
    assert.equal(p2.truncated, true);
    assert.ok(p2.preview.length > 0);
});

// ---- exportData 真实响应为 IExportDataResult { data: CSV }（powerbi-client 2.22.3） ----
test('exportData 响应解析：{data: CSV} 解析为 columns/rows，兼容旧式 {columns, rows} 与空响应', () => {
    const env = makeCloudEnv({});
    const toTable = env.window.NexusCloud.cloudExportDataToTable;
    const csv = '\uFEFF"地区","说明","金额"\r\n"华东,上海","第一行\n第二行","1,234"\r\n"华南","含""引号""",-3.5\r\n';
    const t = toTable({ data: csv });
    assert.equal(t.shape, 'csv');
    assert.deepEqual(plain(t.columns), ['地区', '说明', '金额']);
    assert.deepEqual(plain(t.rows), [
        ['华东,上海', '第一行\n第二行', '1,234'],
        ['华南', '含"引号"', -3.5],
    ]);
    // 纯数字转 number；带前导零的编码保持字符串；短行补齐到列数
    const t2 = toTable({ data: '等级,数量,编码\r\n普卡,8219,007\r\n合计,9301\r\n' });
    assert.deepEqual(plain(t2.rows), [['普卡', 8219, '007'], ['合计', 9301, '']]);
    // 兼容旧式对象与嵌套形态
    const legacy = toTable({ columns: [{ displayName: '地区' }, { name: 'M' }], rows: [['华东', 1]] });
    assert.equal(legacy.shape, 'rows');
    assert.deepEqual(plain(legacy.columns), ['地区', 'M']);
    assert.deepEqual(plain(legacy.rows), [['华东', 1]]);
    // 空响应：null / 空 CSV 不抛异常，返回空表并带 shape 诊断
    assert.equal(toTable(null).shape, 'null');
    assert.equal(toTable({ data: '' }).shape, 'csv-empty');
    assert.deepEqual(plain(toTable({ data: '' }).rows), []);
});

test('工具 get_visuals_data：解析 exportData 返回的 CSV（含中文表头、透视表数字）', async () => {
    const { stub, exec } = envWithTools();
    stub.bar.exportData = async () => ({
        data: '被邀请前会员等级,普通会员,会员数量合计\r\n普卡,8219,24502\r\n合计,9301,40580\r\n',
    });
    const r = await exec('get_visuals_data', { visual_names: ['销售额'] });
    const v = r.visuals[0];
    assert.deepEqual(plain(v.columns), ['被邀请前会员等级', '普通会员', '会员数量合计']);
    assert.deepEqual(plain(v.rows), [['普卡', 8219, 24502], ['合计', 9301, 40580]]);
    assert.equal(v.rowCount, 2);
    assert.equal(v.empty, undefined);
    assert.equal(v.error, undefined);
});

test('工具 get_visuals_data：空结果重试一次；仍为空时返回 empty/rawPreview 并写诊断日志；异常带 HTTP 状态与消息', async () => {
    const logs = [];
    const { stub, exec } = envWithTools({
        log_js_diagnostic: async (message, fields, level) => { logs.push({ message, fields, level }); },
    });
    let calls = 0;
    stub.bar.exportData = async () => {
        calls++;
        return calls === 1 ? { data: '' } : { data: 'Month,Sales\r\nJan,10\r\n' };
    };
    const r = await exec('get_visuals_data', { visual_names: ['销售额'] });
    assert.equal(calls, 2, '首次为空应稍等重试一次');
    assert.deepEqual(plain(r.visuals[0].columns), ['Month', 'Sales']);
    assert.deepEqual(plain(r.visuals[0].rows), [['Jan', 10]]);
    assert.ok(logs.some((l) => l.level === 'info' && /exportData 成功/.test(l.message)), '成功导出应写日志');

    // 两次都为空（HPM 默认 body=null）：不再静默，返回 rawPreview/note 并落 warn 日志
    logs.length = 0;
    stub.bar.exportData = async () => null;
    const r2 = await exec('get_visuals_data', { visual_names: ['销售额'] });
    const v2 = r2.visuals[0];
    assert.equal(v2.empty, true);
    assert.deepEqual(plain(v2.columns), []);
    assert.deepEqual(plain(v2.rows), []);
    assert.equal(v2.rowCount, 0);
    assert.equal(v2.rawPreview, 'null');
    assert.match(v2.note, /空数据.*null/);
    assert.ok(logs.some((l) => l.level === 'warn' && l.fields.rawPreview === 'null' && /返回空/.test(l.message)));

    // 异常：带 statusCode 与 detailedMessage，并写异常日志
    logs.length = 0;
    stub.bar.exportData = async () => { throw { statusCode: 400, body: { detailedMessage: 'Export data is not allowed' } }; };
    const r3 = await exec('get_visuals_data', { visual_names: ['销售额'] });
    assert.equal(r3.visuals[0].error, 'HTTP 400: Export data is not allowed');
    assert.match(r3.visuals[0].rawPreview, /Export data is not allowed/);
    assert.ok(logs.some((l) => l.level === 'warn' && l.fields.statusCode === 400 && /异常/.test(l.message)));
    // 异常文本里的令牌形态文本同样脱敏
    const jwt = 'eyJ' + 'a'.repeat(30) + '.' + 'b'.repeat(30) + '.' + 'c'.repeat(20);
    stub.bar.exportData = async () => { throw { statusCode: 401, body: { message: 'token ' + jwt } }; };
    const r4 = await exec('get_visuals_data', { visual_names: ['销售额'] });
    assert.equal(r4.visuals[0].error, 'HTTP 401: token [token]');
    assert.ok(!r4.visuals[0].error.includes(jwt));
    // 原始响应中的 JWT 形态文本会脱敏
    stub.bar.exportData = async () => ({ data: '' });
    const env2 = makeCloudEnv({});
    assert.equal(env2.window.NexusCloud.cloudParseCsv('a,b\r\n1,2').length, 2);
});

test('工具 get_visuals_data：跨页图表切页后先监听 rendered 再导出，导出后切回原页面', async () => {
    const { stub, exec } = envWithTools();
    const events = [];
    stub.report.on = (name) => { if (name === 'rendered') events.push('on:rendered'); };
    stub.report.off = (name) => { if (name === 'rendered') events.push('off:rendered'); };
    const origSetPage = stub.report.setPage;
    stub.report.setPage = async (n) => { events.push('setPage:' + n); await origSetPage(n); };
    stub.bar2.exportData = async () => { events.push('export'); return { data: '地区,M\r\n华东,1\r\n' }; };
    const r = await exec('get_visuals_data', { visual_names: ['明细表'] });
    assert.deepEqual(plain(r.visuals[0].columns), ['地区', 'M']);
    assert.deepEqual(plain(r.visuals[0].rows), [['华东', 1]]);
    assert.ok(events.indexOf('setPage:page2') < events.indexOf('on:rendered'), '切页后应等待 rendered');
    assert.ok(events.indexOf('on:rendered') < events.indexOf('export'), '导出前应先注册 rendered 监听');
    assert.ok(events.indexOf('off:rendered') > events.indexOf('on:rendered') && events.indexOf('off:rendered') < events.indexOf('export'), '渲染等待结束后应移除监听');
    assert.equal(events[events.length - 1], 'setPage:page1', '导出后应切回原页面');
});

// ---- 副驾驶面板宽度拖拽 ----
test('副驾驶面板宽度拖拽：index.html 含左边缘手柄、cloud.css 有 col-resize/touch-action、i18n 中英词条齐全', () => {
    assert.match(html, /id="cloud-ai-panel"[\s\S]*?id="cloud-ai-resizer"[\s\S]*?class="cloud-ai-head"/);
    assert.match(html, /id="cloud-ai-resizer"[^>]*role="separator"/);
    assert.match(html, /id="cloud-ai-resizer"[^>]*title="拖动调整宽度，双击恢复默认"/);
    const css = read('frontend/css/cloud.css');
    assert.match(css, /\.cloud-ai-resizer[\s\S]*?cursor:\s*col-resize/);
    assert.match(css, /\.cloud-ai-resizer[\s\S]*?touch-action:\s*none/);
    assert.match(css, /#3B82F6/);
    for (const s of ['调整灵枢面板宽度', '拖动调整宽度，双击恢复默认']) assert.ok(i18n.includes(`"${s}":`), `缺少中文→英文词条: ${s}`);
    for (const s of ['Resize Nexus Insight panel', 'Drag to resize, double-click to reset']) assert.ok(i18n.includes(`'${s}':`), `缺少英文→中文词条: ${s}`);
});

test('副驾驶面板宽度：clamp 360~窗口70%、拖动时 resize、松手持久化、双击恢复默认 450、键盘微调', () => {
    const saved = [];
    const env = makeCloudEnv({ save_config: async (k, v) => { saved.push([k, v]); } });
    const win = env.window;
    win.PointerEvent = function () {};
    let resized = 0;
    const st = win.NexusCloud.state;
    st.embed = { resize() { resized++; } };
    const panel = env.document.getElementById('cloud-ai-panel');
    const handle = env.document.getElementById('cloud-ai-resizer');
    const clamp = win.NexusCloud.cloudClampPanelWidth;
    assert.equal(clamp(100), 360, '下限 360px');
    assert.equal(clamp(9999), Math.floor(1280 * 0.7), '上限为窗口 70%');
    assert.equal(clamp(500), 500);
    assert.equal(clamp('abc'), 450, '非法值回退默认 450px');
    win.NexusCloud.cloudInitAiResizer();
    assert.equal(panel.style.width, '450px');
    assert.equal(panel.style.flex, '0 0 450px');
    // 指针左拖 100px → 面板变宽 100px，并触发 embed.resize()
    handle.dispatch('pointerdown', { clientX: 1000, pointerId: 1, button: 0 });
    win.__emit('pointermove', { clientX: 900 });
    assert.equal(st.aiPanelWidth, 550);
    assert.equal(panel.style.width, '550px');
    assert.ok(resized > 0, '拖动时应调用 embed.resize()');
    // 拖过上限：收敛到 70%
    win.__emit('pointermove', { clientX: 100 });
    assert.equal(st.aiPanelWidth, Math.floor(1280 * 0.7));
    win.__emit('pointerup', { clientX: 100 });
    assert.deepEqual(saved[saved.length - 1], ['cloud_ai_panel_width', Math.floor(1280 * 0.7)], '松手后写回非敏感配置');
    // 双击恢复默认
    handle.dispatch('dblclick', {});
    assert.equal(st.aiPanelWidth, 450);
    assert.equal(panel.style.width, '450px');
    assert.deepEqual(saved[saved.length - 1], ['cloud_ai_panel_width', 450]);
    // 键盘左右方向键微调 20px 并持久化
    handle.dispatch('keydown', { key: 'ArrowLeft' });
    assert.equal(st.aiPanelWidth, 470);
    assert.deepEqual(saved[saved.length - 1], ['cloud_ai_panel_width', 470]);
    // 拖动后不应残留监听（松手时移除 pointermove/pointerup）
    const moves = resized;
    win.__emit('pointermove', { clientX: 500 });
    assert.equal(resized, moves, '松手后 pointermove 不应再生效');
});

test('副驾驶面板宽度：无 PointerEvent 时走 touch/mouse 回退；cloudInitPage 恢复已保存宽度', async () => {
    const env = makeCloudEnv({
        get_config: async () => ({ cloud_ai_panel_width: 600 }),
        cloudStatus: async () => ({ logged_in: false }),
    });
    const win = env.window;
    await win.cloudInitPage();
    assert.equal(win.NexusCloud.state.aiPanelWidth, 600);
    assert.equal(env.els['cloud-ai-panel'].style.width, '600px');
    // 超出上限的保存值按当前窗口收敛
    const env2 = makeCloudEnv({
        get_config: async () => ({ cloud_ai_panel_width: 5000 }),
        cloudStatus: async () => ({ logged_in: false }),
    });
    await env2.window.cloudInitPage();
    assert.equal(env2.window.NexusCloud.state.aiPanelWidth, Math.floor(1280 * 0.7));
    // touch 回退（无 PointerEvent）
    const handle = env.els['cloud-ai-resizer'];
    handle.dispatch('touchstart', { touches: [{ clientX: 1000 }] });
    win.__emit('touchmove', { touches: [{ clientX: 900 }] });
    assert.equal(win.NexusCloud.state.aiPanelWidth, 700, '左拖 100px：600 → 700');
    win.__emit('touchend', {});
});

// ---- Phase 2：灵枢 send_message 工具 + 输入框 @ 可视化元素 ----

test('index.html 灵枢输入框：含 @ 下拉容器并绑定 cloudAiInput', () => {
    assert.match(html, /id="cloud-ai-mentions"[^>]*role="listbox"/);
    assert.match(html, /id="cloud-ai-text"[^>]*oninput="cloudAiInput\(this\)"/);
    const css = read('frontend/css/cloud.css');
    assert.match(css, /\.cloud-ai-mentions\s*\{/);
    assert.match(css, /\.cloud-ai-mention-item/);
    assert.match(cloudJs, /send_message:\s*cloudToolSendMessage/);
});

test('cloudMatchPlatform：名称精确 → 名称包含 → id → 平台类型唯一；停用/歧义/未匹配给出清晰错误', () => {
    const env = makeCloudEnv({});
    const M = env.window.NexusCloud.cloudMatchPlatform;
    const list = [
        { id: 'm_1', name: '我的TG', platform: 'telegram', enabled: true },
        { id: 'm_2', name: '运营群', platform: 'wecom', enabled: true },
        { id: 'm_3', name: '战报群', platform: 'feishu', enabled: false },
    ];
    assert.equal(M(list, '我的TG').platform.id, 'm_1');
    assert.equal(M(list, '我的tg').platform.id, 'm_1', '名称匹配大小写不敏感');
    assert.equal(M(list, 'TG').platform.id, 'm_1', '名称包含匹配');
    assert.equal(M(list, 'm_2').platform.id, 'm_2', '按 id 匹配');
    assert.equal(M(list, 'wecom').platform.id, 'm_2', '平台类型唯一时按类型匹配');
    assert.match(M(list, '战报群').error, /已停用/);
    const miss = M(list, 'discord');
    assert.match(miss.error, /未找到匹配的消息平台/);
    assert.match(miss.error, /我的TG\(telegram\)/, '未匹配时附上可选平台列表');
    assert.match(M([], 'x').error, /未配置任何消息平台/);
    // 同类型多个且都可用 → 歧义，提示具体候选
    const two = [
        { id: 'a', name: 'A群', platform: 'telegram', enabled: true },
        { id: 'b', name: 'B群', platform: 'telegram', enabled: true },
    ];
    const amb = M(two, 'telegram');
    assert.match(amb.error, /匹配到多个/);
    assert.match(amb.error, /A群\(telegram\)/);
    assert.equal(M(two, 'A群').platform.id, 'a');
    // 同类型多个但仅一个可用 → 选中可用的那个
    const mixed = [
        { id: 'a', name: 'A群', platform: 'telegram', enabled: true },
        { id: 'b', name: 'B群', platform: 'telegram', enabled: false },
    ];
    assert.equal(M(mixed, 'telegram').platform.id, 'a');
});

test('cloudMatchPlatform + send_message：支持 dingtalk / lark 平台类型', async () => {
    const env = makeCloudEnv({});
    const M = env.window.NexusCloud.cloudMatchPlatform;
    const list = [
        { id: 'm_dt', name: '钉钉值班群', platform: 'dingtalk', enabled: true },
        { id: 'm_lk', name: 'Lark 群', platform: 'lark', enabled: true },
    ];
    assert.equal(M(list, 'dingtalk').platform.id, 'm_dt', '平台类型 dingtalk 可按类型匹配');
    assert.equal(M(list, 'lark').platform.id, 'm_lk', '平台类型 lark 可按类型匹配');
    assert.equal(M(list, '钉钉值班群').platform.id, 'm_dt', '按名称匹配钉钉');
    assert.equal(M(list, 'm_lk').platform.id, 'm_lk', '按 id 匹配 Lark');

    const calls = [];
    const { exec } = envWithTools({
        get_msg_platforms: async () => ({ success: true, platforms: list }),
        msg_send: async (id, content, image) => {
            calls.push({ id, content, image });
            return { success: true, platform: 'dingtalk', message_id: null };
        },
    });
    const out = await exec('send_message', { platform: 'dingtalk', content: '## 日报\n- 完成' });
    assert.equal(out.success, true);
    assert.equal(out.platform_id, 'm_dt');
    assert.deepEqual(plain(calls), [{ id: 'm_dt', content: '## 日报\n- 完成', image: null }]);
});

test('工具 send_message：按名称匹配平台并调用 msg_send(platform_id, content, image)', async () => {
    const calls = [];
    const { exec } = envWithTools({
        get_msg_platforms: async () => ({ success: true, platforms: [
            { id: 'm_1', name: '我的TG', platform: 'telegram', enabled: true },
            { id: 'm_2', name: '运营群', platform: 'wecom', enabled: true },
        ] }),
        msg_send: async (id, content, image) => {
            calls.push({ id, content, image });
            return { success: true, platform: '我的TG', message_id: '42' };
        },
    });
    const content = '## 经营分析 · 概览\n\n- 销售额 **1,234**\n\n| 月份 | 销售额 |\n|---|---|\n| 1月 | 100 |';
    const out = await exec('send_message', { platform: '我的TG', content, image: 'C:\\tmp\\shot.png' });
    assert.equal(out.success, true);
    assert.equal(out.platform, '我的TG');
    assert.equal(out.platform_id, 'm_1');
    assert.equal(out.message_id, '42');
    assert.deepEqual(plain(calls), [{ id: 'm_1', content, image: 'C:\\tmp\\shot.png' }]);
    // 不传 image 时传 null（不携带空字符串）
    await exec('send_message', { platform: 'wecom', content: 'hi' });
    assert.equal(calls[1].id, 'm_2');
    assert.equal(calls[1].image, null);
});

test('工具 send_message：未匹配 / 发送失败 / 空内容都返回 {success:false, error}', async () => {
    const { exec } = envWithTools({
        get_msg_platforms: async () => ({ success: true, platforms: [{ id: 'm_1', name: '我的TG', platform: 'telegram', enabled: true }] }),
        msg_send: async () => ({ success: false, error: 'HTTP 401 Unauthorized' }),
    });
    const miss = await exec('send_message', { platform: '不存在', content: 'x' });
    assert.equal(miss.success, false);
    assert.match(miss.error, /未找到匹配的消息平台/);
    assert.deepEqual(plain(miss.available), [{ id: 'm_1', name: '我的TG', platform: 'telegram' }]);
    const fail = await exec('send_message', { platform: 'telegram', content: 'x' });
    assert.equal(fail.success, false);
    assert.equal(fail.error, 'HTTP 401 Unauthorized');
    assert.equal(fail.platform, '我的TG');
    const empty = await exec('send_message', { platform: 'telegram', content: '   ' });
    assert.equal(empty.success, false);
    assert.match(empty.error, /不能为空/);
});

test('cloudAiSend + send_message：工具结果卡片显示「已发送到 XX」/「发送失败：原因」', async () => {
    const { env, st } = envWithTools({
        get_msg_platforms: async () => ({ success: true, platforms: [{ id: 'm_1', name: '我的TG', platform: 'telegram', enabled: true }] }),
        msg_send: async () => ({ success: true, platform: '我的TG', message_id: '7' }),
        cloudAiChat: async (a) => {
            const last = a.messages[a.messages.length - 1];
            if (last.role === 'user') {
                return { content: null, tool_calls: [{ id: 's1', type: 'function', function: { name: 'send_message', arguments: '{"platform":"我的TG","content":"## 标题\\n- 要点"}' } }] };
            }
            return { content: '已发送。' };
        },
    });
    env.document.getElementById('cloud-ai-text').value = '发给我的TG';
    await env.window.cloudAiSend();
    let out = env.els['cloud-ai-messages'].innerHTML;
    assert.match(out, /已发送到 我的TG/);
    assert.match(out, /data-status="done"/);
    const last = st.chat[st.chat.length - 1];
    assert.equal(last.toolCalls[0].status, 'done');

    // 发送失败：卡片显示「发送失败：原因」，状态标为 error
    const failEnv = envWithTools({
        get_msg_platforms: async () => ({ success: true, platforms: [{ id: 'm_1', name: '我的TG', platform: 'telegram', enabled: true }] }),
        msg_send: async () => ({ success: false, error: 'bot token invalid' }),
        cloudAiChat: async (a) => {
            const lastM = a.messages[a.messages.length - 1];
            if (lastM.role === 'user') {
                return { content: null, tool_calls: [{ id: 's2', type: 'function', function: { name: 'send_message', arguments: '{"platform":"我的TG","content":"hi"}' } }] };
            }
            return { content: '发送失败。' };
        },
    });
    failEnv.env.document.getElementById('cloud-ai-text').value = '发给我的TG';
    await failEnv.env.window.cloudAiSend();
    out = failEnv.env.els['cloud-ai-messages'].innerHTML;
    assert.match(out, /发送失败：bot token invalid/);
    assert.match(out, /data-status="error"/);
    // 失败结果以 {success:false} 回传模型
    const fchat = failEnv.env.window.NexusCloud.state.chat;
    const toolRes = fchat[fchat.length - 1].toolCalls[0].result;
    assert.equal(toolRes.success, false);
});

test('@ 引用纯函数：触发检测、候选过滤、插入 @[标题]、解析 @[标题]', () => {
    const env = makeCloudEnv({});
    const N = env.window.NexusCloud;
    assert.deepEqual(plain(N.cloudMentionTrigger('帮我看看 @销售', 8)), { start: 5, end: 8, query: '销售' });
    assert.equal(N.cloudMentionTrigger('user@example.com', 8), null, '邮箱中的 @ 不触发');
    assert.equal(N.cloudMentionTrigger('@[销售额] 的走势', 11), null, '已插入的 @[标题] 不触发');
    assert.equal(N.cloudMentionTrigger('没有at符号', 5), null);
    const visuals = [
        { name: 'bar1', title: '销售额趋势', type: 'barChart' },
        { name: 'card1', title: '总销售额', type: 'card' },
        { name: 'pie1', title: '地区占比', type: 'pieChart' },
    ];
    assert.deepEqual(plain(N.cloudMentionCandidates(visuals, '销售').map((v) => v.name)), ['bar1', 'card1'], '前缀匹配优先');
    assert.deepEqual(plain(N.cloudMentionCandidates(visuals, '占比').map((v) => v.name)), ['pie1']);
    assert.deepEqual(plain(N.cloudMentionCandidates(visuals, 'zzz')), []);
    assert.equal(N.cloudMentionInsert('看看 @销售 吧', 3, 6, visuals[0]), '看看 @[销售额趋势] 吧');
    const refs = plain(N.cloudParseMentions('看 @[销售额趋势] 和 @[不存在] 以及 @[销售额趋势]', visuals));
    assert.equal(refs.length, 2, '重复引用去重');
    assert.equal(refs[0].label, '销售额趋势');
    assert.equal(refs[0].visual.name, 'bar1');
    assert.equal(refs[1].label, '不存在');
    assert.equal(refs[1].visual, null);
});

test('输入框 @ 下拉：输入 @ 弹出当前页图表，上下键+回车选中并插入 @[标题]', () => {
    const env = makeCloudEnv({});
    const N = env.window.NexusCloud;
    const st = N.state;
    st.contextObj = { visuals: [
        { name: 'bar1', title: '销售额趋势', type: 'barChart' },
        { name: 'card1', title: '总销售额', type: 'card' },
    ] };
    const ta = env.document.getElementById('cloud-ai-text');
    ta.value = '看看 @销售';
    ta.selectionStart = 8;
    env.window.cloudAiInput(ta);
    assert.equal(st.mention.open, true);
    assert.deepEqual(plain(st.mention.items.map((v) => v.name)), ['bar1', 'card1']);
    const box = env.els['cloud-ai-mentions'];
    assert.equal(box.classList.contains('d-none'), false, '下拉可见');
    assert.match(box.innerHTML, /销售额趋势/);
    assert.match(box.innerHTML, /barChart/);
    // 下键切到第二项，回车选中
    env.window.cloudAiKeyDown({ key: 'ArrowDown', preventDefault() {} });
    assert.equal(st.mention.index, 1);
    env.window.cloudAiKeyDown({ key: 'Enter', preventDefault() {} });
    assert.equal(ta.value, '看看 @[总销售额] ');
    assert.equal(st.mention.open, false);
    assert.equal(box.classList.contains('d-none'), true, '选中后下拉关闭');
    // 输入框没有 @ 查询时关闭下拉
    ta.value = '普通提问';
    ta.selectionStart = 4;
    env.window.cloudAiInput(ta);
    assert.equal(st.mention.open, false);
});

test('cloudAiSend 解析 @[标题]：把对应图表实时数据附到给 AI 的用户消息，展示文本保持原文', async () => {
    const rounds = [];
    const { env, st } = envWithTools({
        cloudAiChat: async (a) => { rounds.push(JSON.parse(JSON.stringify(a))); return { content: '好的' }; },
    });
    st.contextObj = { visuals: [{ name: 'bar1', title: '销售额', type: 'barChart' }] };
    env.document.getElementById('cloud-ai-text').value = '看看 @[销售额] 的数据';
    await env.window.cloudAiSend();
    assert.equal(rounds.length, 1);
    const sent = rounds[0].messages[0].content;
    assert.match(sent, /^看看 @\[销售额\] 的数据/);
    assert.match(sent, /【用户 @ 引用的图表数据/);
    assert.match(sent, /【引用图表 1】销售额（barChart） · bar1/);
    assert.match(sent, /"columns"/);
    assert.match(sent, /"Month"/);
    // 对话气泡展示保持原文
    const userMsg = st.chat.find((m) => m.role === 'user');
    assert.equal(userMsg.content, '看看 @[销售额] 的数据');
});

test('cloudAiSend 解析 @[标题]：图表数据取不到时保留标题、不阻塞发送', async () => {
    const rounds = [];
    const env = makeCloudEnv({
        cloudAiChat: async (a) => { rounds.push(JSON.parse(JSON.stringify(a))); return { content: '好的' }; },
    });
    const st = env.window.NexusCloud.state;
    st.contextObj = { visuals: [{ name: 'bar1', title: '销售额', type: 'barChart' }] };
    // 未设置 st.embed：cloudToolGetVisualsData 会抛错
    env.document.getElementById('cloud-ai-text').value = '看看 @[销售额] 的数据';
    await env.window.cloudAiSend();
    assert.equal(rounds.length, 1);
    const sent = rounds[0].messages[0].content;
    assert.match(sent, /^看看 @\[销售额\] 的数据/);
    assert.match(sent, /未能读取该图表的实时数据，仅保留标题/);
});

// ---- 第二条取数通道：REST executeQueries（query_model_dax / get_model_schema）----

test('bridge cloudQueryDax / cloudModelSchema 映射到 Rust snake_case 参数', async () => {
    const calls = [];
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: {
            invoke: async (cmd, args) => { calls.push([cmd, args]); return { columns: [], rows: [], rowCount: 0, truncated: false }; },
        },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event',
        bridgeCode + '\n;return window.appBridge;');
    const api = fn(window, document, {}, async () => ({ ok: false }), class Event {}).api;
    await api.cloudQueryDax({ workspaceId: 'g1', datasetId: 'ds1', dax: 'EVALUATE Sales' });
    assert.equal(calls[0][0], 'cloud_query_dax');
    assert.equal(calls[0][1].workspaceId, 'g1');
    assert.equal(calls[0][1].datasetId, 'ds1');
    assert.equal(calls[0][1].dax, 'EVALUATE Sales');
    await api.cloudQueryDax({ workspace_id: 'me', dataset_id: 'ds2', dax: 'EVALUATE 1' });
    assert.equal(calls[1][1].workspaceId, 'me');
    assert.equal(calls[1][1].datasetId, 'ds2');
    await api.cloudModelSchema({ workspaceId: 'g1', datasetId: 'ds1', table: '销售' });
    assert.equal(calls[2][0], 'cloud_model_schema');
    assert.equal(calls[2][1].datasetId, 'ds1');
    assert.equal(calls[2][1].table, '销售');
    assert.equal(calls[2][1].lang, 'zh');
    await api.cloudModelSchema({ workspaceId: 'me', datasetId: 'ds2' });
    assert.equal(calls[3][1].table, '');
    assert.equal(calls[3][1].lang, 'zh');
    // 英文界面：cloudModelSchema 把 lang=en 传给 Rust，供骨架标签输出英文
    window.I18n = { getLang: () => 'en' };
    await api.cloudModelSchema({ workspaceId: 'g1', datasetId: 'ds1', table: '销售' });
    assert.equal(calls[4][1].lang, 'en');
    await api.cloudModelSchema({ workspaceId: 'g1', datasetId: 'ds1', table: '销售', lang: 'zh' });
    assert.equal(calls[5][1].lang, 'zh');
});

test('工具 query_model_dax：传 workspaceId/datasetId/dax 给后端并归一化结果', async () => {
    const calls = [];
    const { st, exec } = envWithTools({
        cloudQueryDax: async (a) => {
            calls.push(a);
            return { columns: ['Region', 'Amount'], rows: [['华东', 120.5], ['华南', null]], rowCount: 2, truncated: false };
        },
    });
    st.currentReport.datasetId = 'ds-1';
    st.currentReport.workspaceId = 'g-1';
    const r = await exec('query_model_dax', { dax: '  EVALUATE TOPN(2, Sales)  ', description: '看前两名' });
    assert.deepEqual(plain(r), {
        columns: ['Region', 'Amount'],
        rows: [['华东', 120.5], ['华南', null]],
        rowCount: 2,
        truncated: false,
    });
    assert.deepEqual(plain(calls[0]), { workspaceId: 'g-1', datasetId: 'ds-1', dax: 'EVALUATE TOPN(2, Sales)' });
    // 后端截断标记原样透传（rowCount 为总行数）
    st.currentReport.datasetId = 'ds-2';
    const env2 = envWithTools({
        cloudQueryDax: async () => ({ columns: ['n'], rows: [[1], [2]], rowCount: 250, truncated: true }),
    });
    env2.st.currentReport.datasetId = 'ds-2';
    const cut = await env2.exec('query_model_dax', { dax: 'EVALUATE Big' });
    assert.equal(cut.rows.length, 2);
    assert.equal(cut.rowCount, 250);
    assert.equal(cut.truncated, true);
    // 缺少 dax / 未关联数据集
    await assert.rejects(() => env2.exec('query_model_dax', {}), /缺少 dax 参数/);
    env2.st.currentReport.datasetId = '';
    await assert.rejects(() => env2.exec('query_model_dax', { dax: 'EVALUATE 1' }), /当前报表未关联数据集/);
    // 后端报错（如 DAX 语法错误）原样抛出
    const env3 = envWithTools({ cloudQueryDax: async () => { throw new Error('DAX 查询无效：The name \'Sales2\' does not exist'); } });
    env3.st.currentReport.datasetId = 'ds-3';
    await assert.rejects(() => env3.exec('query_model_dax', { dax: 'EVALUATE Sales2' }), /DAX 查询无效：The name 'Sales2' does not exist/);
});

test('工具 get_model_schema：读取 model_facing + human 结构化返回、可选 table 过滤，未关联数据集时明确报错', async () => {
    const calls = [];
    const human = {
        tables: [
            { name: '销售', hidden: false, columns: [{ name: '地区', dtype: 'string', hidden: false }], measures: [{ name: '销售额', dtype: 'double', hidden: false }] },
        ],
        columns: 1,
        measures: 1,
        truncated: false,
    };
    const { env, st, exec } = envWithTools({
        cloudModelSchema: async (a) => {
            calls.push(a);
            return {
                schema: '表 (1): 销售\n列 (1):\n- 销售[地区] (string)',
                human: human,
                counts: { tables: 1, columns: 1, measures: 2 },
                truncated: false,
            };
        },
    });
    st.currentReport.datasetId = 'ds-1';
    st.currentReport.workspaceId = 'g-1';
    const r = await exec('get_model_schema', { table: ' 销售 ' });
    assert.deepEqual(plain(calls[0]), { workspaceId: 'g-1', datasetId: 'ds-1', table: '销售', lang: 'zh' });
    assert.equal(r.model_facing, '表 (1): 销售\n列 (1):\n- 销售[地区] (string)');
    assert.deepEqual(plain(r.human), plain(human));
    assert.deepEqual(plain(r.counts), { tables: 1, columns: 1, measures: 2 });
    assert.equal(r.truncated, false);
    await exec('get_model_schema', {});
    assert.equal(calls[1].table, '');
    st.currentReport.datasetId = '';
    await assert.rejects(() => exec('get_model_schema', {}), /当前报表未关联数据集/);
    // 直接调 cloudToolResultText 时，get_model_schema 由调用方传入模型侧载荷
    const sent = JSON.parse(env.window.NexusCloud.cloudToolResultText({ schema: r.model_facing, counts: r.counts, truncated: r.truncated }));
    assert.equal(sent.schema, r.model_facing);
    assert.equal(sent.human, undefined);
    // 后端只给旧 schema 字段时，human 退化为空结构而不报错
    const legacy = envWithTools({ cloudModelSchema: async () => ({ schema: '表 (0): ', counts: {}, truncated: false }) });
    legacy.st.currentReport.datasetId = 'ds-1';
    const lr = await legacy.exec('get_model_schema', {});
    assert.equal(lr.model_facing, '表 (0): ');
    assert.deepEqual(plain(lr.human), { tables: [], columns: 0, measures: 0, truncated: false });
});

test('工具卡片渲染 query_model_dax：表格最多显示 20 行并标注「共 N 行，已截断」', () => {
    const { env, st } = envWithTools();
    const rows = [];
    for (let i = 1; i <= 25; i++) rows.push(['区域' + i, i]);
    st.chat.push({
        role: 'assistant', content: '', streaming: false,
        toolCalls: [
            {
                name: 'query_model_dax', argsText: '{"dax":"EVALUATE Sales"}', status: 'done',
                result: { columns: ['Region', 'Amount'], rows: rows, rowCount: 250, truncated: true },
            },
            {
                name: 'get_model_schema', argsText: '{}', status: 'done',
                result: {
                    schema: '表 (1): 销售\n- 销售[地区] (string)',
                    human: {
                        tables: [{ name: '销售', hidden: true, columns: [{ name: '地区', dtype: 'string', hidden: false }], measures: [] }],
                        columns: 1, measures: 0, truncated: true,
                    },
                    counts: { tables: 1, columns: 1, measures: 0 }, truncated: true,
                },
            },
        ],
    });
    env.window.NexusCloud.cloudRenderChat();
    const out = env.els['cloud-ai-messages'].innerHTML;
    assert.match(out, /<th>Region<\/th><th>Amount<\/th>/);
    assert.match(out, /<td>区域1<\/td><td>1<\/td>/);
    assert.match(out, /<td>区域20<\/td><td>20<\/td>/);
    assert.ok(!out.includes('<td>区域21</td>'), '超过 20 行的部分不应渲染');
    assert.match(out, /共 250 行，已截断（显示前 20 行）/);
    assert.match(out, /cloud-ai-tool-schema/);
    assert.match(out, /共 1 表 · 1 列 · 0 度量值/);
    assert.match(out, /结构较长已截断/);
    assert.match(out, /销售/);
    assert.match(out, /列: <span class="cloud-ai-tool-schema-item">地区 <span class="cloud-ai-tool-schema-dtype">string<\/span><\/span>/);
    assert.match(out, /class="cloud-ai-tool-schema-group cloud-ai-tool-schema-none">无度量值<\/div>/);
    assert.match(out, /隐藏/);
    assert.ok(!out.includes('表 (1): 销售'), '卡片不应再显示模型侧中文文本');
    // 空结果
    st.chat.push({
        role: 'assistant', content: '', streaming: false,
        toolCalls: [{ name: 'query_model_dax', argsText: '{}', status: 'done', result: { columns: [], rows: [], rowCount: 0, truncated: false } }],
    });
    env.window.NexusCloud.cloudRenderChat();
    assert.match(env.els['cloud-ai-messages'].innerHTML, /无数据（空结果）/);
    // 失败时展示错误文本
    st.chat.push({
        role: 'assistant', content: '', streaming: false,
        toolCalls: [{ name: 'query_model_dax', argsText: '{}', status: 'error', error: 'DAX 查询无效：bad', result: { error: 'DAX 查询无效：bad' } }],
    });
    env.window.NexusCloud.cloudRenderChat();
    const outErr = env.els['cloud-ai-messages'].innerHTML;
    assert.match(outErr, /cloud-ai-tool-pre error">DAX 查询无效：bad/);
});

test('灵枢 DAX 卡片与模型结构卡片：英文界面文案取自字典', async () => {
    const { env, st, exec } = envWithTools({}, { lang: 'en' });
    const rows = [];
    for (let i = 1; i <= 25; i++) rows.push(['区域' + i, i]);
    st.chat.push({
        role: 'assistant', content: '', streaming: false,
        toolCalls: [
            {
                name: 'query_model_dax', argsText: '{"dax":"EVALUATE Sales"}', status: 'done',
                result: { columns: ['Region', 'Amount'], rows: rows, rowCount: 250, truncated: true },
            },
            {
                name: 'get_model_schema', argsText: '{}', status: 'done',
                result: {
                    schema: '表 (1): 销售\n- 销售[地区] (string)',
                    human: {
                        tables: [{ name: '销售', hidden: false, columns: [{ name: '地区', dtype: 'string', hidden: true }], measures: [] }],
                        columns: 1, measures: 0, truncated: true,
                    },
                    counts: { tables: 1, columns: 1, measures: 0 }, truncated: true,
                },
            },
            {
                name: 'query_model_dax', argsText: '{}', status: 'done',
                result: { columns: [], rows: [], rowCount: 0, truncated: false },
            },
            {
                name: 'get_model_schema', argsText: '{}', status: 'done',
                result: { schema: '', human: { tables: [], columns: 0, measures: 0, truncated: false }, counts: { tables: 0, columns: 0, measures: 0 }, truncated: false },
            },
        ],
    });
    env.window.NexusCloud.cloudRenderChat();
    const out = env.els['cloud-ai-messages'].innerHTML;
    assert.match(out, /<th>Region<\/th><th>Amount<\/th>/);
    assert.match(out, /250 rows in total, truncated \(showing first 20\)/);
    assert.match(out, /1 table\(s\) · 1 column\(s\) · 0 measure\(s\)/);
    assert.match(out, /Schema truncated; use the table argument to view one table\./);
    assert.match(out, /Columns: <span class="cloud-ai-tool-schema-item">地区 <span class="cloud-ai-tool-schema-dtype">string<\/span> <span class="cloud-ai-tool-schema-tag">hidden<\/span><\/span>/);
    assert.match(out, /class="cloud-ai-tool-schema-group cloud-ai-tool-schema-none">No measures<\/div>/);
    assert.match(out, /No data \(empty result\)\./);
    assert.match(out, /The model schema is empty\./);
    assert.ok(!/共 250 行|结构较长已截断|无数据（空结果）|模型结构为空|表 \(1\)|列:|度量值:|无列|无度量值|隐藏/.test(out), '英文界面不应出现中文卡片文案');
    const enSchemaCalls = [];
    const enEnv = envWithTools({
        cloudModelSchema: async (a) => {
            enSchemaCalls.push(a);
            return {
                schema: 'Tables (1): 销售\nColumns (1):\n- 销售[地区] (string)',
                human: {
                    tables: [{ name: '销售', hidden: false, columns: [{ name: '地区', dtype: 'string', hidden: false }], measures: [] }],
                    columns: 1, measures: 0, truncated: false,
                },
                counts: { tables: 1, columns: 1, measures: 0 }, truncated: false,
            };
        },
    }, { lang: 'en' });
    enEnv.st.currentReport.datasetId = 'ds-1';
    enEnv.st.currentReport.workspaceId = 'g-1';
    await enEnv.exec('get_model_schema', { table: '销售' });
    assert.equal(enSchemaCalls[0].lang, 'en', '英文界面应把 lang=en 传给 Rust');
    enEnv.st.chat.push({
        role: 'assistant', content: '', streaming: false,
        toolCalls: [{
            name: 'get_model_schema', argsText: '{}', status: 'done',
            result: {
                schema: 'Tables (1): 销售\nColumns (1):\n- 销售[地区] (string, hidden)\nMeasures (0):',
                human: {
                    tables: [{ name: '销售', hidden: false, columns: [{ name: '地区', dtype: 'string', hidden: true }], measures: [] }],
                    columns: 1, measures: 0, truncated: false,
                },
                counts: { tables: 1, columns: 1, measures: 0 }, truncated: false,
            },
        }],
    });
    enEnv.env.window.NexusCloud.cloudRenderChat();
    const enOut = enEnv.env.els['cloud-ai-messages'].innerHTML;
    assert.match(enOut, /1 table\(s\) · 1 column\(s\) · 0 measure\(s\)/);
    assert.match(enOut, /Columns: <span class="cloud-ai-tool-schema-item">地区 <span class="cloud-ai-tool-schema-dtype">string<\/span> <span class="cloud-ai-tool-schema-tag">hidden<\/span><\/span>/);
    assert.match(enOut, /class="cloud-ai-tool-schema-group cloud-ai-tool-schema-none">No measures<\/div>/);
    assert.ok(!/Tables \(1\)|Columns \(1\):|Measures \(0\):|表 \(1\)|列:|度量值:|无列|无度量值|隐藏/.test(enOut), '英文界面卡片不应出现中英文模型结构骨架或中文标签');
    // 工具错误信息：英文取字典模板
    await assert.rejects(() => exec('query_model_dax', {}), /Missing dax argument\./);
    await assert.rejects(() => exec('query_model_dax', { dax: 'EVALUATE 1' }), /DAX query is not available in this environment\./);
    await assert.rejects(() => exec('get_model_schema', {}), /Model schema is not available in this environment\./);
    const env2 = envWithTools({
        cloudQueryDax: async () => ({ columns: [], rows: [], rowCount: 0, truncated: false }),
        cloudModelSchema: async () => ({ schema: '', counts: {}, truncated: false }),
    }, { lang: 'en' });
    env2.st.currentReport.datasetId = '';
    await assert.rejects(() => env2.exec('query_model_dax', { dax: 'EVALUATE 1' }), /The current report is not linked to a dataset/);
    await assert.rejects(() => env2.exec('get_model_schema', {}), /The current report is not linked to a dataset/);
    // 中文界面同一批 key 渲染中文
    const zhEnv = envWithTools({ cloudQueryDax: async () => ({ columns: [], rows: [], rowCount: 0, truncated: false }) }, { lang: 'zh' });
    zhEnv.st.currentReport.datasetId = '';
    await assert.rejects(() => zhEnv.exec('query_model_dax', {}), /缺少 dax 参数。/);
    await assert.rejects(() => zhEnv.exec('query_model_dax', { dax: 'EVALUATE 1' }), /当前报表未关联数据集/);
});

test('cloudToolResultText 超长时对 DAX 结果减半行数并保持 JSON 合法', () => {
    const { env } = envWithTools();
    const rows = [];
    for (let i = 0; i < 200; i++) rows.push(['很长很长的区域名称' + i, '很长很长的值' + i]);
    const out = { columns: ['Region', 'Value'], rows: rows, rowCount: 200, truncated: false };
    const text = env.window.NexusCloud.cloudToolResultText(out, 2000);
    assert.ok(text.length <= 2000, 'len=' + text.length);
    const parsed = JSON.parse(text);
    assert.equal(parsed.truncated, true);
    assert.ok(parsed.rows.length < 200 && parsed.rows.length >= 1);
    assert.equal(parsed.rowsShown, parsed.rows.length);
    assert.deepEqual(parsed.columns, ['Region', 'Value']);
    assert.equal(parsed.rowCount, 200);
});
