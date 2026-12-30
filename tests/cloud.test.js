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
    assert.match(html, /<script src="js\/cloud\.js\?v=1\.2"><\/script>/);
    assert.match(html, /<link href="css\/cloud\.css\?v=1\.2" rel="stylesheet">/);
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
});

test('i18n 中英词典覆盖云端页核心文案与新增诊断文案', () => {
    for (const s of ['云端报表', '登录云端 Power BI', '世纪互联', '国际版', '工作区', '报表副驾驶', '退出登录']) {
        assert.ok(i18n.includes(`"${s}":`), `缺少中文→英文词条: ${s}`);
    }
    for (const s of ['Cloud Reports', 'Sign in to Cloud Power BI', '21Vianet (China)', 'Report Copilot']) {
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
        return {
            id, value: '', textContent: '', innerHTML: '', style: {},
            classList: {
                add: (c) => classes.add(c),
                remove: (c) => classes.delete(c),
                toggle: (c, force) => {
                    if (force === undefined) { classes.has(c) ? classes.delete(c) : classes.add(c); }
                    else if (force) classes.add(c); else classes.delete(c);
                },
                contains: (c) => classes.has(c),
            },
            setAttribute() {}, getAttribute() { return null; },
            querySelector() { return { addEventListener() {} }; },
            addEventListener() {},
        };
    }
    const timers = { timeouts: [], intervals: [] };
    const window = {
        appBridge: { api: apiImpl },
        addEventListener() {},
        dispatchEvent() {},
    };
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
    const sandbox = {
        window, document, console, URL,
        setTimeout: (fn, ms) => { timers.timeouts.push(ms); return timers.timeouts.length; },
        clearTimeout() {},
        setInterval: (fn, ms) => { timers.intervals.push(ms); return timers.intervals.length; },
        clearInterval() {},
    };
    vm.createContext(sandbox);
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

test('bridge cloudLogin 传递 remember，并暴露 cloud_get_remembered / cloud_clear_remembered', async () => {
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
    await api.cloudClearRemembered();
    assert.equal(calls[3][0], 'cloud_clear_remembered');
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

test('取消勾选「记住」立即清除已记住凭据；退出登录也清除并取消勾选', async () => {
    const calls = [];
    const env = makeCloudEnv({
        cloudClearRemembered: async () => { calls.push('clear'); return { remembered: false }; },
        cloudLogout: async () => { calls.push('logout'); return { logged_in: false }; },
        save_config: async () => {},
    });
    // 取消勾选 → 清除
    env.document.getElementById('cloud-remember').checked = false;
    await env.window.cloudOnRememberChange();
    assert.deepEqual(calls, ['clear']);
    // 勾选 → 不立即写盘（等登录成功）
    env.document.getElementById('cloud-remember').checked = true;
    await env.window.cloudOnRememberChange();
    assert.deepEqual(calls, ['clear']);
    // 退出登录 → cloudLogout + 清除 + 取消勾选
    await env.window.cloudDoLogout();
    assert.deepEqual(calls, ['clear', 'logout', 'clear']);
    assert.equal(env.document.getElementById('cloud-remember').checked, false);
});

test('Rust 后端：cloud_login 支持 remember，提供 cloud_get_remembered / cloud_clear_remembered 并经 DPAPI 加密', () => {
    const cmds = read('src/commands.rs');
    const rs = read('src/core/cloud.rs');
    const lib = read('src/lib.rs');
    const bridge = read('frontend/bridge.js');
    assert.match(cmds, /pub async fn cloud_login\([\s\S]*?remember: Option<bool>/);
    assert.match(cmds, /cloudmod::save_remembered\(&rec\)/);
    assert.match(cmds, /cloudmod::clear_remembered\(\)/);
    assert.match(cmds, /pub fn cloud_get_remembered\(\)/);
    assert.match(cmds, /pub fn cloud_clear_remembered\(\)/);
    assert.match(lib, /commands::cloud_get_remembered/);
    assert.match(lib, /commands::cloud_clear_remembered/);
    assert.match(rs, /CryptProtectData/);
    assert.match(rs, /CryptUnprotectData/);
    assert.match(rs, /CRYPTPROTECT_UI_FORBIDDEN/);
    assert.match(rs, /cloud_remembered\.bin/);
    assert.match(rs, /fn encode_remembered/);
    assert.match(rs, /fn decode_remembered/);
    assert.match(bridge, /cloudGetRemembered/);
    assert.match(bridge, /cloudClearRemembered/);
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
