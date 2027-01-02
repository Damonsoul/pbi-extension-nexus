// ============================================================
// tests/bridge.test.js — bridge.js 完整性测试（node --test）
// ------------------------------------------------------------
// 保证 Python 原版 JS 用到的每个 appBridge.api 方法在 bridge.js
// 中都有实现，且关键返回形状与 api.py 一致。
// ============================================================
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FRONTEND = join(__dirname, '..', 'frontend');

// ---------- 1. 从 Python 原版 JS 提取全部 api 方法 ----------
function extractApiCalls() {
    const jsDir = join(FRONTEND, 'js');
    const used = new Map(); // name -> {file, sample}
    for (const f of readdirSync(jsDir)) {
        if (!f.endsWith('.js')) continue;
        const t = readFileSync(join(jsDir, f), 'utf-8');
        for (const m of t.matchAll(/appBridge\.api\.([A-Za-z0-9_]+)/g)) {
            if (!used.has(m[1])) used.set(m[1], { file: f, sample: m[0] });
        }
    }
    // index.html 内联脚本里可能也有
    const html = readFileSync(join(FRONTEND, 'index.html'), 'utf-8');
    for (const m of html.matchAll(/appBridge\.api\.([A-Za-z0-9_]+)/g)) {
        if (!used.has(m[1])) used.set(m[1], { file: 'index.html', sample: m[0] });
    }
    return used;
}

// ---------- 2. 加载 bridge.js，捕获 window.appBridge ----------
function loadBridge() {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const window = {
        dispatchEvent: () => {},
        addEventListener: () => {},
        __TAURI_INTERNALS__: { invoke: async () => ({}) },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = {
        readyState: 'complete',
        addEventListener: () => {},
        dispatchEvent: () => {},
    };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
    return fn(window, document, { getItem: () => null, setItem: () => {} }, async () => ({ ok: false }), class Event {});
}

test('bridge.js 语法可加载并暴露 window.appBridge.api', () => {
    const api = loadBridge();
    assert.ok(api && api.api, 'window.appBridge.api 必须存在');
});

test('Python 原版 JS 用到的每个 api 方法都有桥实现', () => {
    const used = extractApiCalls();
    const api = loadBridge().api;
    const missing = [];
    for (const [name, meta] of used) {
        if (typeof api[name] !== 'function') missing.push(`${name} (used in ${meta.file})`);
    }
    assert.deepEqual(missing, [], `缺失的桥方法: ${missing.join(', ')}`);
});

test('get_config 透传配置键且不含授权字段（开源版）', async () => {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const calls = [];
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: { invoke: async (cmd, args) => { calls.push([cmd, args]); return { provider: 'deepseek', api_key: 'k' }; } },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
    const api = fn(window, document, {}, async () => ({ ok: false }), class Event {}).api;
    const cfg = await api.get_config();
    assert.equal(cfg.provider, 'deepseek');
    assert.equal(cfg.api_key, 'k');
    assert.equal(cfg._license_info, undefined, '开源版不得含授权字段');
});

test('scan_ports 拍平 instances 为数组（Python 形状）', async () => {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: { invoke: async () => ({ success: true, instances: [{ port: 62144, name: 'Demo', pid: 1 }] }) },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
    const api = fn(window, document, {}, async () => ({ ok: false }), class Event {}).api;
    const list = await api.scan_ports();
    assert.ok(Array.isArray(list), '必须返回数组（Python 版语义）');
    assert.equal(list[0].port, 62144);
    assert.equal(list[0].name, 'Demo');
});

test('save_config 返回 {success,value}（Python 形状）', async () => {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const calls = [];
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: { invoke: async (cmd, args) => { calls.push([cmd, args]); return {}; } },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
    const api = fn(window, document, {}, async () => ({ ok: false }), class Event {}).api;
    const r = await api.save_config('http_timeout', 120);
    assert.equal(r.success, true);
    assert.equal(r.value, 120);
    assert.equal(calls[calls.length - 1][0], 'config_set');
    assert.deepEqual(calls[calls.length - 1][1].values, { http_timeout: 120 });
});

test('get_compact_prefs 夹取 ratio 到 [0.5,1.0]（Python 语义）', async () => {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: { invoke: async (cmd) => cmd === 'config_get' ? { auto_compact: false, auto_compact_ratio: 0.9, context_window: 128 } : {} },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
    const api = fn(window, document, {}, async () => ({ ok: false }), class Event {}).api;
    const r = await api.get_compact_prefs();
    assert.equal(r.success, true);
    assert.equal(r.auto_compact, false);
    assert.equal(r.auto_compact_ratio, 0.9);
    assert.equal(r.context_window, 128);
});

test('invoke 异常折叠为 {success:false,msg}（api.py try/except 语义）', async () => {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: { invoke: async () => { throw new Error('后端炸了'); } },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
    const api = fn(window, document, {}, async () => ({ ok: false }), class Event {}).api;
    const r = await api.sync_now('pw');
    assert.equal(r.success, false);
    assert.ok(String(r.msg).includes('后端炸了'));
});

test('get_model_profiles 空配置时回退默认 profile（Python 迁移语义）', async () => {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: { invoke: async (cmd) => cmd === 'config_get' ? {} : {} },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
    const api = fn(window, document, {}, async () => ({ ok: false }), class Event {}).api;
    const r = await api.get_model_profiles();
    assert.equal(r.success, true);
    assert.equal(r.profiles.length, 1);
    assert.equal(r.profiles[0].id, 'p_default');
    assert.equal(r.active_id, 'p_default');
});

test('toTreeTables 把 Rust 平面 tables 转 Python children 树', async () => {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: {
            invoke: async (cmd, args) => {
                if (cmd === 'pbi_conn_args') return { port: 1234, catalog: 'cat' };
                if (cmd === 'xmla_model_tree') return {
                    success: true, tables: [{
                        name: 'Sales',
                        columns: ['Qty', { name: 'Price', description: '单价' }],
                        measures: [{ name: 'Total', expression: '1', description: '', format_string: '', display_folder: 'KPI' }],
                    }],
                };
                return {};
            },
        },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
    const api = fn(window, document, {}, async () => ({ ok: false }), class Event {}).api;
    const r = await api.get_model_tree();
    assert.equal(r.success, true);
    const t = r.data[0];
    assert.equal(t.name, 'Sales');
    assert.equal(t.type, 'table');
    const cols = t.children.filter(c => c.type === 'column');
    const meas = t.children.filter(c => c.type === 'measure');
    assert.equal(cols.length, 2);
    assert.equal(cols[0].table, 'Sales');          // 字符串列也要带 table 字段
    assert.equal(cols[1].description, '单价');      // 对象列取 description
    assert.equal(meas[0].displayFolder, 'KPI');
});

test('connect_pbi 失败时解析结构化错误 JSON 的 error 字段', async () => {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const detail = JSON.stringify({ success: false, error: '连接超时', suggestions: ['把程序移到普通目录'] });
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: { invoke: async () => { throw detail; } },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
    const api = fn(window, document, {}, async () => ({ ok: false }), class Event {}).api;
    const r = await api.connect_pbi(1234);
    assert.equal(r.success, false);
    assert.ok(r.msg.includes('连接超时'), `msg 应含 error: ${r.msg}`);
    assert.ok(r.msg.includes('普通目录'), 'msg 应含首条建议');
});

test('bridge.js 在 index.html 中先于所有原版 JS 加载', () => {
    const html = readFileSync(join(FRONTEND, 'index.html'), 'utf-8');
    const bridgePos = html.indexOf('<script src="bridge.js">');
    assert.ok(bridgePos > 0, 'index.html 必须引用 bridge.js');
    for (const f of ['js/shinychat_shim.js', 'js/chat_bridge.js', 'js/core.js', 'js/chat.js', 'js/model_funcs.js', 'js/store.js', 'js/theme.js']) {
        const pos = html.indexOf(`<script src="${f}`);
        if (pos >= 0) assert.ok(bridgePos < pos, `bridge.js 必须在 ${f} 之前`);
    }
});

test('nexus-rust-theme.css 在 Python 全部样式之后加载', () => {
    const html = readFileSync(join(FRONTEND, 'index.html'), 'utf-8');
    const themePos = html.indexOf('nexus-rust-theme.css');
    assert.ok(themePos > 0, 'index.html 必须引用主题层');
    for (const f of ['css/style.css', 'css/theme-dark-tokens.css', 'css/theme-dark-core.css', 'css/theme-dark-chat.css', 'css/help.css']) {
        const pos = html.indexOf(f);
        if (pos >= 0) assert.ok(themePos > pos, `主题层必须晚于 ${f}`);
    }
});

test('设置页合并区块没有重复的可见标题', () => {
    const html = readFileSync(join(FRONTEND, 'index.html'), 'utf-8');
    const start = html.indexOf('<div class="tab-content flex-grow-1 overflow-auto pt-1"');
    const end = html.indexOf('<!-- Preview Modal -->');
    assert.ok(start > 0 && end > start, '找不到设置页内容区');
    const settings = html.slice(start, end);
    for (const title of ['Web Search', 'Agnes AI', 'DAX editor', 'MCP server']) {
        const asHead = new RegExp(`<h[56][^>]*>\s*${title}\s*</h[56]>`, 'g');
        assert.ok((settings.match(asHead) || []).length <= 1, `标题重复: ${title}`);
    }
    assert.equal((settings.match(/<h6[^>]*>MCP server setup<\/h6>/g) || []).length, 1, 'MCP 标题应只保留一个');
    assert.ok(!settings.includes('<h6>Web Search</h6>'), '不应保留 Web Search 旧标题');
    assert.ok(!settings.includes('<h6>DAX editor</h6>'), '不应保留 DAX editor 旧标题');
});

test('设置页每个 tab 有可挂载的右侧目录脚本', () => {
    const html = readFileSync(join(FRONTEND, 'index.html'), 'utf-8');
    assert.ok(html.includes('css/settings-outline.css'), '缺少目录样式');
    assert.ok(html.includes('js/settings_outline.js'), '缺少目录脚本');
    const script = readFileSync(join(FRONTEND, 'js', 'settings_outline.js'), 'utf-8');
    assert.ok(script.includes('shown.bs.tab'), '切换 tab 后应生成对应目录');
    assert.ok(script.includes('scrollIntoView'), '目录项应能定位到区块');
});

test('bridge 依赖的 Rust 命令都已注册（lib.rs）', () => {
    const lib = readFileSync(join(__dirname, '..', 'src', 'lib.rs'), 'utf-8');
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const needed = new Set();
    for (const m of code.matchAll(/ti\("([a-z_0-9]+)"/g)) needed.add(m[1]);
    const registered = new Set();
    for (const m of lib.matchAll(/(?:commands|commands_chat|commands_bpa|compat)::([a-z_0-9]+)/g)) registered.add(m[1]);
    const missing = [...needed].filter(n => !registered.has(n));
    assert.deepEqual(missing, [], `bridge 调用但未注册的命令: ${missing.join(', ')}`);
});


test('chat_stream_v2 返回 Python 形状（success + segments_count，空响应为空错误）', async () => {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const listeners = {};
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: {
            invoke: async (cmd, args) => {
                if (cmd === 'config_get') return { provider: 'deepseek', model_name: 'm', allowed_tools: [] };
                if (cmd === 'conv_get') return { root: { turns: [], ui: [] } };
                if (cmd === 'conv_save_record') return {};
                if (cmd === 'chat_stream') return { success: true, content: '', conv_id: (args && args.conv_id) || 'default' };
                return {};
            },
        },
        __TAURI__: { event: { listen: async (name, fn) => { listeners[name] = fn; return () => {}; } } },
        ShinyChatBridge: { updateCancel() {}, finishStream() {} },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
    const api = fn(window, document, {}, async () => ({ ok: false }), class Event {}).api;
    const empty = await api.chat_stream_v2('hi', 'default', false, null, 'model');
    assert.equal(empty.success, false);
    assert.equal(empty.empty, true);
    assert.equal(empty.code, 'empty');
    assert.ok(empty.msg.includes('The model returned nothing'));
});

test('chat_stream_v2 在会话尚未创建时也能落盘（默认会话首轮不丢历史）', async () => {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const listeners = {};
    let saved = null;
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: {
            invoke: async (cmd, args) => {
                if (cmd === 'config_get') return { auto_compact: false };
                if (cmd === 'conv_get') return null; // 尚未创建 record.json
                if (cmd === 'conv_save_record') { saved = args.record; return {}; }
                if (cmd === 'chat_stream') return { success: true, content: '回复', conv_id: 'default' };
                if (cmd === 'conv_auto_title') return {};
                return {};
            },
        },
        __TAURI__: { event: { listen: async (name, fn) => { listeners[name] = fn; return () => {}; } } },
        ShinyChatBridge: { updateCancel() {}, finishStream() {} },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
    const api = fn(window, document, {}, async () => ({ ok: false }), class Event {}).api;
    const res = await api.chat_stream_v2('你好', 'default', false, null, 'model');
    assert.equal(res.success, true);
    assert.ok(saved, '应写出 record.json');
    assert.equal(saved.meta.id, 'default');
    assert.equal(saved.root.turns.length, 2);
    assert.equal(saved.root.turns[0].content, '你好');
    assert.equal(saved.root.turns[1].content, '回复');
});

test('chat-tool-block / chat-siblings / chat-reload-conversation 事件桥接', async () => {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const listeners = {};
    const toolBlocks = [];
    const siblings = [];
    let reloaded = 0;
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: { invoke: async () => ({}) },
        __TAURI__: { event: { listen: async (name, fn) => { listeners[name] = fn; return () => {}; } } },
        ShinyChatBridge: {
            sendToolBlock: s => toolBlocks.push(JSON.parse(s)),
            sendSiblings: d => siblings.push(d),
        },
        loadConversation: () => { reloaded++; },
        refreshHistoryDrawer: () => {},
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const loadConversation = window.loadConversation;
    const refreshHistoryDrawer = window.refreshHistoryDrawer;
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', 'loadConversation', 'refreshHistoryDrawer', code + '\n;return window.appBridge;');
    fn(window, document, {}, async () => ({ ok: false }), class Event {}, loadConversation, refreshHistoryDrawer);
    const block = { type: 'tool_result', version: 1, request_id: 'c1', tool_name: 'web_search', status: 'ok', value: 'x' };
    listeners['chat-tool-block']({ payload: { conv_id: 'default', block } });
    assert.deepEqual(toolBlocks, [block]);
    listeners['chat-siblings']({ payload: { conv_id: 'default', siblings: [{ index: 2, active: 1, total: 3 }] } });
    assert.deepEqual(siblings, [{ 2: { index: 1, total: 3 } }]);
    listeners['chat-reload-conversation']({ payload: { conv_id: 'default' } });
    assert.equal(reloaded, 1);
});

test('log_js_diagnostic 把诊断信息写入 Rust 日志而非浏览器控制台', async () => {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const calls = [];
    const window = {
        dispatchEvent: () => {},
        addEventListener: () => {},
        __TAURI_INTERNALS__: { invoke: async (cmd, args) => { calls.push([cmd, args]); return {}; } },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
    const api = fn(window, document, { getItem: () => null, setItem: () => {} }, async () => ({ ok: false }), class Event {}).api;

    await api.log_js_diagnostic('initModelView started', { view: 'model-tree' }, 'debug');
    assert.equal(calls[calls.length - 1][0], 'log_write');
    assert.equal(calls[calls.length - 1][1].level, 'debug');
    assert.equal(calls[calls.length - 1][1].module, 'js.diagnostic');
    assert.equal(calls[calls.length - 1][1].message, 'initModelView started');
    assert.deepEqual(calls[calls.length - 1][1].fields, { view: 'model-tree' });

    await api.log_js_error('oops', 'app.js', 12, 3, 'TypeError');
    assert.equal(calls[1][0], 'log_write');
    assert.equal(calls[1][1].level, 'error');
    assert.equal(calls[1][1].module, 'js.exception');
    assert.equal(calls[1][1].fields.line, 12);
});

test('字段参数桥方法不再因 api TDZ 抛 api is not defined', async () => {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const calls = [];
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: {
            invoke: async (cmd, args) => {
                calls.push([cmd, args]);
                if (cmd === 'config_get') return { pbip_path: 'D:/fake-project', pbip_experimental: true };
                if (cmd === 'fp_parse') return { success: true, params: [] };
                if (cmd === 'pbi_conn_args') return { port: 62144, catalog: 'Demo' };
                if (cmd === 'xmla_model_tree') return { success: true, tables: [{ name: 'Sales', columns: [{ name: 'Region' }], measures: [{ name: 'Total Sales' }] }] };
                return {};
            },
        },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
    const api = fn(window, document, { getItem: () => null, setItem: () => {} }, async () => ({ ok: false }), class Event {}).api;

    const listed = await api.list_field_parameters();
    assert.deepEqual(listed, { success: true, data: [] });
    assert.ok(calls.some(c => c[0] === 'fp_parse'), '必须调用 fp_parse');

    const candidates = await api.get_field_parameter_candidates();
    assert.equal(candidates.success, true);
    assert.deepEqual(candidates.data, [
        { table: 'Sales', name: 'Region', type: 'column' },
        { table: 'Sales', name: 'Total Sales', type: 'measure' },
    ]);

    for (const run of [() => api.get_field_parameter('x'), () => api.create_field_parameter('x', []), () => api.delete_field_parameter('x')]) {
        const r = await run();
        assert.ok(r && typeof r === 'object' && !/api is not defined/.test(JSON.stringify(r)), '不能出现 api is not defined');
    }
});

// ---------- 函数市场 / 本地库回归测试 ----------
function loadBridgeWith(invoke) {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: { invoke },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
    return fn(window, document, { getItem: () => null, setItem: () => {} }, async () => ({ ok: false }), class Event {}).api;
}

test('get_package_detail 返回真实 meta 与 code（在线库描述不再丢失）', async () => {
    const api = loadBridgeWith(async (cmd) => {
        if (cmd === 'lib_market_package') return {
            success: true,
            info: { id: 'demo.math', name: 'Demo.Math', version: '1.0.0', description: '真实描述', authors: 'Alice' },
            code: "function 'Demo.Add' = (x : INT) => x + 1",
            functions: [{ name: 'Demo.Add', body: "function 'Demo.Add' = (x : INT) => x + 1" }],
        };
        return {};
    });
    const r = await api.get_package_detail('demo.math', 0, '');
    assert.equal(r.success, true);
    assert.equal(r.meta.description, '真实描述');
    assert.equal(r.meta.authors, 'Alice');
    assert.ok(r.code.includes('Demo.Add'));
});

test('get_local_function_code 兼容 Rust 的 body 字段', async () => {
    const api = loadBridgeWith(async (cmd) => {
        if (cmd === 'lib_read') return {
            success: true,
            functions: [{ name: 'HtmlKit.Foo', body: "function 'HtmlKit.Foo' = (x : INT) => x" }],
        };
        return {};
    });
    const r = await api.get_local_function_code('HtmlKit', 'HtmlKit.Foo');
    assert.equal(r.success, true);
    assert.ok(r.code.includes('HtmlKit.Foo'));
});

test('save/validate_local_function 识别小写 function 与带引号名称', async () => {
    const calls = [];
    const api = loadBridgeWith(async (cmd, args) => { calls.push([cmd, args]); return { success: true }; });
    const tmdl = "/// doc\nfunction 'MyLib.F' = (x : INT) =>\n    x + 1\n";
    const saved = await api.save_local_function('MyLib', tmdl);
    assert.equal(saved.success, true);
    const saveCall = calls.find(c => c[0] === 'lib_save_function');
    assert.equal(saveCall[1].name, 'MyLib.F');
    const v = await api.validate_local_function(tmdl);
    assert.equal(v.success, true, JSON.stringify(v.errors));
    const bad = await api.validate_local_function('function \'F\' = (x : INT) => x + )');
    assert.equal(bad.success, false);
    assert.ok(bad.errors.some(e => /paren/i.test(e)));
});

test('save_local / update_local_package_meta 真正写入 manifest', async () => {
    const calls = [];
    const api = loadBridgeWith(async (cmd, args) => {
        calls.push([cmd, args]);
        if (cmd === 'lib_update_meta') return { success: true, package: args.id, manifest: { id: args.id } };
        return { success: true };
    });
    await api.save_local('NewPkg', '描述', 'Bob', 'code', 'A, B');
    const metaCall = calls.find(c => c[0] === 'lib_update_meta');
    assert.ok(metaCall, '必须调用 lib_update_meta 写 manifest');
    assert.equal(metaCall[1].authors, 'Bob');
    assert.equal(metaCall[1].tags, 'A, B');

    const r = await api.update_local_package_meta('NewPkg', '新描述', 'Alice', ['X', 'Y'], '2.0');
    assert.equal(r.success, true);
    const upd = calls.filter(c => c[0] === 'lib_update_meta').pop();
    assert.equal(upd[1].tags, 'X, Y');
    assert.equal(upd[1].version, '2.0');
});

test('get_library_functions 返回 doc/signature/short_name', async () => {
    const api = loadBridgeWith(async (cmd) => {
        if (cmd === 'lib_market_tree') return { success: true, tree: { packages: { 'demo.math': {} } } };
        if (cmd === 'lib_market_package') return {
            success: true, info: { version: '1.0.0' },
            functions: [{ name: 'Demo.Add', doc: '说明', signature: 'function (x : INT) =>' }],
        };
        if (cmd === 'lib_packages') return { success: true, packages: [] };
        return {};
    });
    const r = await api.get_library_functions('online');
    assert.equal(r.success, true);
    assert.equal(r.functions[0].short_name, 'Add');
    assert.equal(r.functions[0].doc, '说明');
    assert.equal(r.functions[0].signature, 'function (x : INT) =>');
});

test('函数市场新增命令已注册（lib_update_meta / lib_delete_package）', () => {
    const lib = readFileSync(join(__dirname, '..', 'src', 'lib.rs'), 'utf-8');
    assert.ok(lib.includes('commands::lib_update_meta'), 'lib_update_meta 必须注册');
    assert.ok(lib.includes('commands::lib_delete_package'), 'lib_delete_package 必须注册');
});


test('create_date_table / update_holidays 把年份字符串转成 i32', async () => {
  const calls = [];
  const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
  const window = {
    dispatchEvent: () => {}, addEventListener: () => {},
    __TAURI_INTERNALS__: {
      invoke: async (cmd, args) => {
        calls.push([cmd, args]);
        if (cmd === 'pbi_conn_args') return { port: 62423, catalog: 'demo' };
        return { success: true, msg: 'ok' };
      },
    },
    __TAURI__: { event: { listen: async () => () => {} } },
    alert: () => {}, confirm: () => true,
  };
  const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {}, createElement: () => ({ style: {}, addEventListener: () => {} }), body: {} };
  const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
  const api = fn(window, document, { getItem: () => null, setItem: () => {} }, async () => ({ ok: false }), class Event {}).api;
  // connArgs 从配置读取 port/catalog；这里让 config_get 同时带连接信息。
  await api.create_date_table('2024', '2026');
  await api.update_holidays('2024', '2026');
  const c = calls.find(([cmd]) => cmd === 'model_create_date_table');
  const h = calls.find(([cmd]) => cmd === 'model_update_holidays');
  assert.equal(c[1].startYear, 2024);
  assert.equal(c[1].endYear, 2026);
  assert.equal(h[1].start, 2024);
  assert.equal(h[1].end, 2026);
  assert.equal(typeof c[1].startYear, 'number');
  assert.equal(typeof h[1].start, 'number');
});

test('alert 被替换为可复制弹窗并暴露一键复制', () => {
  const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
  assert.match(code, /window\.nexusAlert\s*=\s*copyableAlert/);
  assert.match(code, /window\.alert\s*=\s*copyableAlert/);
  assert.match(code, /copyable-alert-text/);
  assert.match(code, /util_copy_text/);
});

test('可复制弹窗文案走翻译且配色跟随主题变量', () => {
  const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
  // 文案不得写死中文，必须经 window.nexusT 取译
  assert.match(code, /window\.nexusT\(key\)/);
  assert.match(code, /tr\("Close"\)/);
  assert.match(code, /tr\("Copy content"\)/);
  assert.match(code, /tr\("Copied to clipboard\."\)/);
  assert.doesNotMatch(code, /close\.textContent = "关闭"/);
  assert.doesNotMatch(code, /copy\.textContent = "复制内容"/);
  // 配色必须使用 Bootstrap 主题变量，不能写死白底/黑字
  assert.match(code, /background:var\(--bs-body-bg/);
  assert.match(code, /color:var\(--bs-body-color/);
  assert.doesNotMatch(code, /background:#fff;color:#212529/);

  const i18n = readFileSync(join(FRONTEND, 'nexus-i18n.js'), 'utf-8');
  assert.match(i18n, /"Copy content": "复制内容"/);
  assert.match(i18n, /"Copied to clipboard\.": "已复制到剪贴板。"/);
});

test('chat-tool-approval-required 事件会打开审批弹窗并携带 request_id', async () => {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const listeners = {};
    const shown = [];
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: { invoke: async () => ({}) },
        __TAURI__: { event: { listen: async (name, fn) => { listeners[name] = fn; return () => {}; } } },
        ShinyChatBridge: {},
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', 'showToolApprovalModal', code + '\n;return window.appBridge;');
    fn(window, document, {}, async () => ({ ok: false }), class Event {}, (...args) => shown.push(args));
    listeners['chat-tool-approval-required']({
        payload: { request_id: 'req-1', tool_name: 'delete_table', args_b64: 'e30=' },
    });
    assert.equal(shown.length, 1);
    assert.equal(shown[0][0], 'delete_table');
    assert.equal(shown[0][1], 'e30=');
    assert.equal(shown[0][3], 'req-1');
});

// ---------- 模型编辑链路回归（2026-12-24 夜检）----------
// 三处真实缺陷：
// ① update_model_item("column") 被 bridge 丢弃 → 「Unsupported item type: column」
// ② update_model_item("folder") 误入度量值分支 → 空表达式必报「DAX 表达式不能为空」
// ③ add_measure 第 8 参 forceUpdate 被忽略 → 同名覆盖必报「度量值已存在」

function loadBridgeWithConn(invoke) {
    const code = readFileSync(join(FRONTEND, 'bridge.js'), 'utf-8');
    const window = {
        dispatchEvent: () => {}, addEventListener: () => {},
        __TAURI_INTERNALS__: { invoke },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
    const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
    return fn(window, document, {}, async () => ({ ok: false }), class Event {}).api;
}

test('update_model_item(column) 走 xmla_update_measure 并携带 kind=column', async () => {
    const calls = [];
    const api = loadBridgeWithConn(async (cmd, args) => {
        calls.push([cmd, args]);
        if (cmd === 'pbi_conn_args') return { port: 62144, catalog: 'Demo' };
        return { success: true };
    });
    const r = await api.update_model_item('Sales', 'column', 'Region', 'Region2', null, '新描述', null, null);
    assert.equal(r.success, true);
    assert.equal(calls[calls.length - 1][0], 'xmla_update_measure');
    assert.equal(calls[calls.length - 1][1].name, 'Region');
    assert.equal(calls[calls.length - 1][1].newName, 'Region2');
    assert.equal(calls[calls.length - 1][1].kind, 'column');
    assert.equal(calls[calls.length - 1][1].desc, '新描述');
});

test('update_model_item(column) 不改名时 new_name 等于原名', async () => {
    const calls = [];
    const api = loadBridgeWithConn(async (cmd, args) => {
        calls.push([cmd, args]);
        if (cmd === 'pbi_conn_args') return { port: 62144, catalog: 'Demo' };
        return { success: true };
    });
    await api.update_model_item('Sales', 'column', 'Region', 'Region', null, 'desc', null, null);
    assert.equal(calls[calls.length - 1][1].newName, 'Region');
    assert.equal(calls[calls.length - 1][1].kind, 'column');
});

test('update_model_item(folder) 沿用改名约定：name=旧路径 new_name=新路径 kind=folder', async () => {
    const calls = [];
    const api = loadBridgeWithConn(async (cmd, args) => {
        calls.push([cmd, args]);
        if (cmd === 'pbi_conn_args') return { port: 62144, catalog: 'Demo' };
        return { success: true };
    });
    const r = await api.update_model_item('Sales', 'folder', 'KPI', 'KPI2', null, null, null, null);
    assert.equal(r.success, true);
    assert.equal(calls[calls.length - 1][0], 'xmla_update_measure');
    assert.equal(calls[calls.length - 1][1].name, 'KPI');
    assert.equal(calls[calls.length - 1][1].newName, 'KPI2');
    assert.equal(calls[calls.length - 1][1].kind, 'folder');
});

test('update_model_item(folder) 新路径为空时直接拒绝，不调后端', async () => {
    const calls = [];
    const api = loadBridgeWithConn(async (cmd, args) => {
        calls.push([cmd, args]);
        if (cmd === 'pbi_conn_args') return { port: 62144, catalog: 'Demo' };
        return { success: true };
    });
    const r = await api.update_model_item('Sales', 'folder', 'KPI', '  ', null, null, null, null);
    assert.equal(r.success, false);
    assert.equal(calls.length, 1); // 只有 pbi_conn_args，无 xmla_update_measure
});

test('update_model_item(measure) 不携带 kind（度量值主路径保持原样）', async () => {
    const calls = [];
    const api = loadBridgeWithConn(async (cmd, args) => {
        calls.push([cmd, args]);
        if (cmd === 'pbi_conn_args') return { port: 62144, catalog: 'Demo' };
        return { success: true };
    });
    await api.update_model_item('Sales', 'measure', 'Total', 'Revenue', 'SUM(1)', null, null, null);
    assert.equal(calls[calls.length - 1][0], 'xmla_update_measure');
    assert.equal(calls[calls.length - 1][1].kind, undefined);
});

test('add_measure 透传 forceUpdate → xmla_add_measure 的 force_update', async () => {
    const calls = [];
    const api = loadBridgeWithConn(async (cmd, args) => {
        calls.push([cmd, args]);
        if (cmd === 'pbi_conn_args') return { port: 62144, catalog: 'Demo' };
        return { success: true };
    });
    // HTML 编辑器保存：forceUpdate=true → 同名覆盖
    await api.add_measure('Sales', 'HTML · 图表', '<div>x</div>', null, null, null, null, true);
    assert.equal(calls[calls.length - 1][0], 'xmla_add_measure');
    assert.equal(calls[calls.length - 1][1].forceUpdate, true);
    // 普通新增：forceUpdate 缺省 → false（同名报错，不静默覆盖）
    await api.add_measure('Sales', 'M1', '1', null, null, null, null, false);
    assert.equal(calls[calls.length - 1][1].forceUpdate, false);
});

// ---------- DAX 格式化链路回归（2026-12-27 夜检）----------
// 缺陷：batch_format 对齐 Python batch_format_objects 的三处语义在 Rust 桥里全丢了：
// ① process_all=true 被忽略（「Format all」对空 items 循环 = 什么都不做）；
// ② 勾选快照只有 {table,name,type} 没有 expression → 把空串发给 dax_format；
// ③ 格式化结果从不写回模型（没有 xmla_update_measure），也没有 msg 供 toast 展示。
function makeFormatBridge(opts = {}) {
    const calls = [];
    const tree = opts.tree || {
        success: true,
        tables: [
            { name: 'Sales', columns: ['Region'], measures: [
                { name: 'A', expression: 'SUM(Sales[Amount])', description: 'descA', display_folder: 'KPI', format_string: '#,0' },
                { name: 'B', expression: 'COUNTROWS(Sales)', description: '', display_folder: '', format_string: '' },
            ] },
            { name: 'Other', columns: [], measures: [
                { name: 'C', expression: '1+1', description: '', display_folder: '', format_string: '' },
            ] },
        ],
    };
    const api = loadBridgeWithConn(async (cmd, args) => {
        calls.push([cmd, args]);
        if (cmd === 'pbi_conn_args') return opts.conn || { port: 62144, catalog: 'Model' };
        if (cmd === 'xmla_model_tree') return tree;
        if (cmd === 'dax_format') {
            if (opts.formatFail) return { success: true, formatted: '', data: '' };
            if (opts.formatErrors) return { success: true, errors: [{ message: 'syntax' }], formatted: '' };
            return { success: true, formatted: 'FMT(' + args.code + ')', data: 'FMT(' + args.code + ')' };
        }
        if (cmd === 'xmla_update_measure') return opts.updateFail ? { success: false, msg: '写入被拒' } : { success: true };
        return {};
    });
    return { api, calls };
}

test('batch_format(选中) 从实时模型树补全表达式并写回模型（带原描述/文件夹/格式串）', async () => {
    const { api, calls } = makeFormatBridge();
    // 勾选快照只有 {table,name,type}（updateCheckedList 的真实形状）
    const r = await api.batch_format([{ table: 'Sales', name: 'A', type: 'measure' }], false, false);
    assert.equal(r.success, true);
    assert.match(r.msg, /已格式化 1 个对象/);
    const fmt = calls.filter(([c]) => c === 'dax_format');
    assert.equal(fmt.length, 1);
    assert.equal(fmt[0][1].code, 'SUM(Sales[Amount])', '必须从实时树取表达式，不能把空串发给格式化服务');
    const upd = calls.filter(([c]) => c === 'xmla_update_measure');
    assert.equal(upd.length, 1);
    assert.equal(upd[0][1].expr, 'FMT(SUM(Sales[Amount]))');
    assert.equal(upd[0][1].desc, 'descA');
    assert.equal(upd[0][1].displayFolder, 'KPI');
    assert.equal(upd[0][1].formatString, '#,0');
});

test('batch_format(process_all) 格式化模型中全部度量值，不再对空列表空转', async () => {
    const { api, calls } = makeFormatBridge();
    const r = await api.batch_format([], false, true);
    assert.equal(r.success, true);
    assert.match(r.msg, /已格式化 3 个对象/);
    assert.equal(calls.filter(([c]) => c === 'xmla_update_measure').length, 3);
});

test('batch_format 空勾选且非全量 → 返回失败与提示（Python 语义）', async () => {
    const { api, calls } = makeFormatBridge();
    const r = await api.batch_format([], false, false);
    assert.equal(r.success, false);
    assert.ok(r.msg);
    assert.equal(calls.filter(([c]) => c === 'dax_format').length, 0);
});

test('batch_format 透传 short_format（Compact mode）给 dax_format', async () => {
    const { api, calls } = makeFormatBridge();
    await api.batch_format([{ table: 'Sales', name: 'B', type: 'measure' }], true, false);
    const fmt = calls.filter(([c]) => c === 'dax_format');
    assert.equal(fmt[0][1].shortFormat, true);
});

test('batch_format 表达式无变化时不写回；格式化失败/写回失败计入错误数', async () => {
    // 无变化：dax_format 返回原文 → 不调用 xmla_update_measure
    {
        const calls = [];
        const api = loadBridgeWithConn(async (cmd, args) => {
            calls.push([cmd, args]);
            if (cmd === 'pbi_conn_args') return { port: 1, catalog: 'M' };
            if (cmd === 'xmla_model_tree') return { success: true, tables: [{ name: 'T', columns: [], measures: [{ name: 'M', expression: '1' }] }] };
            if (cmd === 'dax_format') return { success: true, formatted: '1', data: '1' };
            return { success: true };
        });
        const r = await api.batch_format([{ table: 'T', name: 'M', type: 'measure' }], false, false);
        assert.match(r.msg, /无需更改/);
        assert.equal(calls.filter(([c]) => c === 'xmla_update_measure').length, 0);
    }
    // 写回失败 → 错误计数 + 单项 success:false
    {
        const { api } = makeFormatBridge({ updateFail: true });
        const r = await api.batch_format([{ table: 'Sales', name: 'A', type: 'measure' }], false, false);
        assert.equal(r.success, true);
        assert.match(r.msg, /错误: 1/);
        assert.equal(r.results[0].success, false);
    }
    // 格式化服务返回空 → 不写回，计入错误
    {
        const { api, calls } = makeFormatBridge({ formatFail: true });
        const r = await api.batch_format([{ table: 'Sales', name: 'A', type: 'measure' }], false, false);
        assert.match(r.msg, /错误: 1/);
        assert.equal(calls.filter(([c]) => c === 'xmla_update_measure').length, 0);
    }
});

test('format_dax_code 透传 short_format 给 dax_format 命令', async () => {
    const calls = [];
    const api = loadBridgeWithConn(async (cmd, args) => {
        calls.push([cmd, args]);
        if (cmd === 'dax_format') return { success: true, formatted: 'X', data: 'X' };
        return {};
    });
    await api.format_dax_code('SUM(1)', true);
    assert.equal(calls[0][0], 'dax_format');
    assert.equal(calls[0][1].shortFormat, true);
});
