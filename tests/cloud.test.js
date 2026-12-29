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
    assert.match(html, /<script src="js\/cloud\.js\?v=1\.0"><\/script>/);
    assert.match(html, /<link href="css\/cloud\.css\?v=1\.0" rel="stylesheet">/);
    assert.ok(fs.existsSync(path.join(ROOT, 'frontend/lib/js/powerbi.min.js')), 'powerbi.min.js 必须存在');
    assert.ok(fs.existsSync(path.join(ROOT, 'frontend/css/cloud.css')), 'cloud.css 必须存在');
});

test('showPage 在切到云端页时调用 cloudInitPage', () => {
    assert.match(coreJs, /pageId === 'cloud' && typeof cloudInitPage === 'function'/);
});

test('bridge.js 暴露全部 cloud 包装函数', async () => {
    const api = loadBridge();
    for (const name of [
        'cloudLogin', 'cloudStatus', 'cloudLogout', 'cloudListWorkspaces',
        'cloudListReports', 'cloudOpenReport', 'cloudAiChat',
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
    await api.cloudOpenReport({ workspaceId: 'g1', reportId: 'r1' });
    assert.equal(calls[2][0], 'cloud_open_report');
    assert.equal(calls[2][1].reportId, 'r1');
    await api.cloudAiChat({ messages: [{ role: 'user', content: 'hi' }], context: 'ctx' });
    assert.equal(calls[3][0], 'cloud_ai_chat');
    assert.equal(calls[3][1].context, 'ctx');
});

test('i18n 中英词典覆盖云端页核心文案', () => {
    for (const s of ['云端报表', '登录云端 Power BI', '世纪互联', '国际版', '工作区', '报表副驾驶', '退出登录']) {
        assert.ok(i18n.includes(`"${s}":`), `缺少中文→英文词条: ${s}`);
    }
    for (const s of ['Cloud Reports', 'Sign in to Cloud Power BI', '21Vianet (China)', 'Report Copilot']) {
        assert.ok(i18n.includes(`'${s}':`), `缺少英文→中文词条: ${s}`);
    }
});

test('cloud.js 语法可加载并暴露页面入口函数', () => {
    const sandbox = { window: {}, document: { addEventListener: () => {}, getElementById: () => null }, console };
    vm.createContext(sandbox);
    vm.runInContext(cloudJs, sandbox);
    for (const name of [
        'cloudInitPage', 'cloudSelectCloud', 'cloudDoLogin', 'cloudDoLogout',
        'cloudRefresh', 'cloudSelectWorkspace', 'cloudOpenReportByIndex',
        'cloudBackToBrowse', 'cloudToggleAi', 'cloudClearChat', 'cloudAiSend',
    ]) {
        assert.equal(typeof sandbox.window[name], 'function', `缺少 ${name}`);
    }
});

test('cloudSelectCloud 切换云端时重置 client_id', () => {
    const els = {
        'cloud-client-id': { value: '' },
        'cloud-tab-china': { classList: { toggle: () => {} } },
        'cloud-tab-global': { classList: { toggle: () => {} } },
        'cloud-client-hint': { textContent: '' },
        'cloud-login-info': { textContent: '' },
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
