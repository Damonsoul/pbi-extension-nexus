import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const FRONTEND = join(ROOT, 'frontend');

const HTML = readFileSync(join(FRONTEND, 'index.html'), 'utf8');
const BRIDGE = readFileSync(join(FRONTEND, 'bridge.js'), 'utf8');
const UI = readFileSync(join(FRONTEND, 'js', 'msg_platforms.js'), 'utf8');
const I18N = readFileSync(join(FRONTEND, 'nexus-i18n.js'), 'utf8');

// 从 index.html 抠出 #tab-integration 片段，拼成可运行的最小 DOM
function integrationDom() {
    const start = HTML.indexOf('id="tab-integration"');
    assert.ok(start > 0, 'index.html should contain #tab-integration');
    const paneStart = HTML.lastIndexOf('<div', start);
    const end = HTML.indexOf('id="tab-about"', start);
    const pane = HTML.slice(paneStart, end > 0 ? end : undefined);
    return new JSDOM(`<!doctype html><html><body>${pane}</body></html>`, {
        runScripts: 'outside-only',
        pretendToBeVisual: true,
    });
}

function loadBridge(invoke) {
    const store = { msg_platforms: [] };
    const window = {
        dispatchEvent() {},
        addEventListener() {},
        __TAURI_INTERNALS__: {
            invoke: async (cmd, args) => {
                if (invoke) { const r = await invoke(cmd, args); if (r !== undefined) return r; }
                if (cmd === 'config_get') return { msg_platforms: JSON.parse(JSON.stringify(store.msg_platforms)) };
                if (cmd === 'config_set') { store.msg_platforms = JSON.parse(JSON.stringify(args.values.msg_platforms || [])); return { success: true }; }
                return {};
            },
        },
        __TAURI__: { event: { listen: async () => () => {} } },
    };
    const document = { readyState: 'complete', addEventListener() {}, dispatchEvent() {} };
    const app = new Function('window', 'document', 'localStorage', 'fetch', 'Event', BRIDGE + ';return window.appBridge;')(
        window, document, {}, async () => ({}), class Event {},
    );
    return { api: app.api, window, store };
}

function loadUi(window, api) {
    window.appBridge = { api };
    window.nexusT = (s) => s;
    window.NexusSettingsUI = { enhanceSwitch() {} };
    window.nexusConfirm = async () => true;
    let toastCalls = 0;
    window.toast = () => { toastCalls += 1; };
    window.eval(UI);
    return { toastCalls: () => toastCalls };
}

test('index.html: settings integration tab contains the Message Platforms card and form elements', () => {
    assert.match(HTML, /<div class="settings-section nx-settings-card" id="msgplat-section">/);
    assert.match(HTML, /data-i18n="Message Platforms"/);
    assert.match(HTML, /data-i18n="Configure Telegram, Feishu, WeCom or Discord accounts/);
    assert.match(HTML, /id="msgplat-list"/);
    assert.match(HTML, /id="msgplat-empty"/);
    assert.match(HTML, /id="msgplat-form"/);
    assert.match(HTML, /id="msgplat-add-btn"/);
    assert.match(HTML, /id="msgplat-save-btn"/);
    assert.match(HTML, /id="msgplat-cancel-btn"/);
    assert.match(HTML, /id="msgplat-platform"/);
    for (const opt of ['telegram', 'feishu', 'wecom', 'discord']) {
        assert.match(HTML, new RegExp(`<option value="${opt}">`), `platform option ${opt}`);
    }
    // 7 inputs: bot_token, chat_id, app_id, app_secret, corp_id, corp_secret, agent_id
    for (const f of ['bot-token', 'chat-id', 'app-id', 'app-secret', 'corp-id', 'corp-secret', 'agent-id']) {
        assert.match(HTML, new RegExp(`id="msgplat-${f}"`), `missing input msgplat-${f}`);
    }
    // secrets must be password inputs; non-secrets must not be
    for (const f of ['bot-token', 'app-secret', 'corp-secret']) {
        assert.match(HTML, new RegExp(`<input[^>]*type="password"[^>]*id="msgplat-${f}"`), `msgplat-${f} should be a password input`);
    }
    for (const f of ['chat-id', 'app-id', 'corp-id', 'agent-id']) {
        assert.match(HTML, new RegExp(`<input[^>]*type="text"[^>]*id="msgplat-${f}"`), `msgplat-${f} should be a text input`);
    }
    // bot_token is shared by telegram+discord; chat_id by telegram+discord+feishu
    assert.match(HTML, /data-platform="telegram discord"[^>]*>[\s\S]*?id="msgplat-bot-token"/);
    assert.match(HTML, /data-platform="telegram discord feishu"[^>]*>[\s\S]*?id="msgplat-chat-id"/);
    // script tag included
    assert.match(HTML, /<script src="js\/msg_platforms\.js/);
});

test('index.html: Message Platforms card lives inside #tab-integration and not in another tab', () => {
    const dom = integrationDom();
    const doc = dom.window.document;
    const card = doc.querySelector('#msgplat-section');
    assert.ok(card, 'card exists');
    assert.equal(card.closest('.tab-pane')?.id, 'tab-integration');
    assert.ok(card.classList.contains('settings-section') && card.classList.contains('nx-settings-card'));
    const h6 = card.querySelector('.settings-section-head h6');
    assert.equal(h6?.getAttribute('data-i18n'), 'Message Platforms');
    assert.equal(doc.querySelectorAll('#msgplat-form .msgplat-field').length, 7);
});

test('msg_platforms.js: applyPlatformFields toggles visibility and relabels chat_id per platform', () => {
    const dom = integrationDom();
    const win = dom.window;
    const { api } = loadBridge();
    loadUi(win, api);
    const doc = win.document;
    const ui = win.NexusMsgPlatforms;
    assert.ok(ui, 'window.NexusMsgPlatforms exported');

    const visibleInputs = () => Array.from(doc.querySelectorAll('#msgplat-form .msgplat-field:not(.d-none)'))
        .map(el => el.querySelector('input').id.replace(/^msgplat-/, '').replace(/-/g, '_')).sort();

    ui.applyPlatformFields('telegram');
    assert.deepEqual(visibleInputs(), ['bot_token', 'chat_id']);
    assert.equal(doc.getElementById('msgplat-chat-id-label').textContent, 'Chat ID');

    ui.applyPlatformFields('discord');
    assert.deepEqual(visibleInputs(), ['bot_token', 'chat_id']);
    assert.equal(doc.getElementById('msgplat-chat-id-label').textContent, 'Channel ID');

    ui.applyPlatformFields('feishu');
    assert.equal(doc.getElementById('msgplat-chat-id-label').textContent, 'Chat ID');
    assert.deepEqual(visibleInputs(), ['app_id', 'app_secret', 'chat_id']);

    ui.applyPlatformFields('wecom');
    assert.deepEqual(visibleInputs(), ['agent_id', 'corp_id', 'corp_secret']);
    // telegram-only fields hidden under wecom
    assert.ok(doc.getElementById('msgplat-bot-token').closest('.msgplat-field').classList.contains('d-none'));
});

test('msg_platforms.js: PLATFORM_FIELDS matches HTML data-platform visibility', () => {
    const dom = integrationDom();
    const win = dom.window;
    const { api } = loadBridge();
    loadUi(win, api);
    const doc = win.document;
    const ui = win.NexusMsgPlatforms;
    for (const platform of Object.keys(ui.PLATFORM_FIELDS)) {
        ui.applyPlatformFields(platform);
        const shown = Array.from(doc.querySelectorAll('#msgplat-form .msgplat-field:not(.d-none)'))
            .map(el => el.querySelector('input').id.replace(/^msgplat-/, '').replace(/-/g, '_'));
        assert.deepEqual(shown.sort(), [...ui.PLATFORM_FIELDS[platform]].sort(), platform);
    }
});

test('bridge.js: msg platform CRUD round-trips through config_get/config_set', async () => {
    const { api, store } = loadBridge();
    let r = await api.get_msg_platforms();
    assert.equal(r.success, true);
    assert.deepEqual(r.platforms, []);

    r = await api.save_msg_platform({ platform: 'telegram', name: 'Team alerts', bot_token: 'tok', chat_id: '-100' });
    assert.equal(r.success, true);
    const id = r.id;
    assert.match(id, /^m_/);
    assert.equal(store.msg_platforms.length, 1);
    assert.equal(store.msg_platforms[0].enabled, true);

    // secret kept when editing with blank token
    r = await api.save_msg_platform({ id, platform: 'telegram', name: 'Renamed', bot_token: '', chat_id: '-200' });
    assert.equal(r.success, true);
    assert.equal(store.msg_platforms.length, 1);
    assert.equal(store.msg_platforms[0].name, 'Renamed');
    assert.equal(store.msg_platforms[0].bot_token, 'tok');
    assert.equal(store.msg_platforms[0].chat_id, '-200');

    // invalid platform rejected
    r = await api.save_msg_platform({ platform: 'pager', name: 'x' });
    assert.equal(r.success, false);

    r = await api.set_msg_platform_enabled(id, false);
    assert.equal(r.success, true);
    assert.equal(store.msg_platforms[0].enabled, false);
    r = await api.set_msg_platform_enabled('nope', true);
    assert.equal(r.success, false);

    r = await api.delete_msg_platform(id);
    assert.equal(r.success, true);
    assert.deepEqual(store.msg_platforms, []);
});

test('bridge.js: msg_send invokes Rust msg_send and normalizes result', async () => {
    const calls = [];
    const { api } = loadBridge((cmd, args) => {
        if (cmd === 'msg_send') { calls.push(args); return { success: true, platform: 'telegram', message_id: 42 }; }
    });
    const r = await api.msg_send('m_abc', 'hello', null);
    assert.equal(r.success, true);
    assert.equal(r.message_id, 42);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].platformId, 'm_abc');
    assert.equal(calls[0].content, 'hello');
    assert.equal(calls[0].imagePath, null);

    const r2 = await api.msg_send('m_abc', 'hello');
    assert.equal(r2.success, true);
    assert.equal(calls[1].imagePath, null);
});

test('bridge.js: API object exports all msg platform functions', () => {
    const { api } = loadBridge();
    for (const fn of ['get_msg_platforms', 'save_msg_platform', 'delete_msg_platform', 'set_msg_platform_enabled', 'msg_send']) {
        assert.equal(typeof api[fn], 'function', fn);
    }
});

test('nexus-i18n.js: zh dictionary covers Message Platforms UI strings', () => {
    // source uses single-quoted keys in the trailing Object.assign(DICT.zh, {...}) block
    const q = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(I18N, new RegExp(`['"]Message Platforms['"]\\s*:\\s*['"]消息平台['"]`));
    for (const key of ['Add platform', 'Bot Token', 'Chat ID', 'Channel ID', 'App ID', 'App Secret', 'Corp ID', 'Corp Secret', 'Agent ID',
        'Please enter a name', 'Please fill in all fields', 'Message platform saved',
        'Delete the message platform "{name}"? This cannot be undone.']) {
        assert.match(I18N, new RegExp(`['"]${q(key)}['"]\\s*:`), `missing zh entry for ${key}`);
    }
});
