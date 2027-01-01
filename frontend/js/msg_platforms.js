/* msg_platforms.js — 设置页「Message Platforms」卡片控制器
 *
 * 负责：平台列表渲染、启用开关、添加/编辑/删除表单、平台字段联动。
 * 数据走 appBridge.api.get_msg_platforms / save_msg_platform /
 * delete_msg_platform / set_msg_platform_enabled（见 bridge.js）。
 * 密钥字段在表单里用 password 输入框；编辑时留空 = 保持原值（bridge 层处理）。
 */
(function () {
    'use strict';

    const T = (s) => (typeof window.nexusT === 'function' ? window.nexusT(s) : s);

    // 每个平台需要填的字段（值为 input id 后缀；key 为 config 字段名）
    const PLATFORM_FIELDS = {
        telegram: ['bot_token', 'chat_id'],
        discord: ['bot_token', 'chat_id'],
        feishu: ['app_id', 'app_secret', 'chat_id'],
        lark: ['app_id', 'app_secret', 'chat_id'],
        wecom: ['corp_id', 'corp_secret', 'agent_id'],
        dingtalk: ['webhook', 'secret'],
    };
    // 可留空的字段（钉钉加签密钥是可选的）
    const OPTIONAL_FIELDS = ['secret'];
    const ALL_FIELDS = ['bot_token', 'chat_id', 'app_id', 'app_secret', 'corp_id', 'corp_secret', 'agent_id', 'webhook', 'secret'];
    const SECRET_FIELDS = ['bot_token', 'app_secret', 'corp_secret', 'secret'];
    // 字段在哪些平台下显示（空格分隔，和 HTML data-platform 对应）
    const FIELD_PLATFORMS = {
        bot_token: 'telegram discord',
        chat_id: 'telegram discord feishu lark',
        app_id: 'feishu lark',
        app_secret: 'feishu lark',
        corp_id: 'wecom',
        corp_secret: 'wecom',
        agent_id: 'wecom',
        webhook: 'dingtalk',
        secret: 'dingtalk',
    };
    // chat_id 在不同平台下的标签文案
    const CHAT_ID_LABEL = { telegram: 'Chat ID', discord: 'Channel ID', feishu: 'Chat ID', lark: 'Chat ID' };
    const PLATFORM_LABEL = { telegram: 'Telegram', discord: 'Discord', feishu: 'Feishu', lark: 'Lark', wecom: 'WeCom', dingtalk: 'DingTalk' };

    let editingId = null; // null = 新增
    let cache = [];

    function $(sel) { return document.querySelector(sel); }
    function $all(sel) { return Array.from(document.querySelectorAll(sel)); }
    function inputId(f) { return 'msgplat-' + f.replace(/_/g, '-'); }
    function val(f) { const el = document.getElementById(inputId(f)); return el ? el.value.trim() : ''; }
    function setVal(f, v) { const el = document.getElementById(inputId(f)); if (el) el.value = v || ''; }

    function status(msg, isErr) {
        const el = $('#msgplat-status');
        if (!el) return;
        el.textContent = msg || '';
        el.className = 'small ' + (isErr ? 'text-danger' : 'text-success');
    }

    function normalize(p) {
        return Object.assign({
            id: '', platform: 'telegram', name: '', enabled: true,
            bot_token: '', chat_id: '', app_id: '', app_secret: '',
            corp_id: '', corp_secret: '', agent_id: '',
            webhook: '', secret: '',
        }, p || {});
    }

    /** 按当前所选平台显示/隐藏字段，并更新 chat_id 标签。 */
    function applyPlatformFields(platform) {
        $all('#msgplat-form .msgplat-field').forEach(el => {
            const owners = (el.dataset.platform || '').split(/\s+/);
            el.classList.toggle('d-none', !owners.includes(platform));
        });
        const lbl = $('#msgplat-chat-id-label');
        if (lbl) {
            lbl.textContent = T(CHAT_ID_LABEL[platform] || 'Chat ID');
            lbl.setAttribute('data-i18n', CHAT_ID_LABEL[platform] || 'Chat ID');
        }
    }

    async function refresh() {
        const r = await window.appBridge.api.get_msg_platforms();
        cache = (r && r.platforms) || [];
        renderList();
        return cache;
    }

    function renderList() {
        const list = $('#msgplat-list');
        const empty = $('#msgplat-empty');
        if (!list) return;
        list.innerHTML = '';
        if (empty) empty.classList.toggle('d-none', cache.length > 0);
        cache.forEach(p => list.appendChild(renderRow(p)));
        if (window.NexusSettingsUI && window.NexusSettingsUI.enhanceSwitch) {
            window.NexusSettingsUI.enhanceSwitch(list);
        }
    }

    function renderRow(p) {
        const row = document.createElement('div');
        row.className = 'nx-row';
        row.dataset.platformId = p.id;

        const label = document.createElement('div');
        label.className = 'nx-row-label';
        const title = document.createElement('label');
        title.className = 'nx-row-title';
        title.textContent = p.name || PLATFORM_LABEL[p.platform] || p.platform;
        const desc = document.createElement('div');
        desc.className = 'nx-row-desc';
        desc.textContent = (PLATFORM_LABEL[p.platform] || p.platform) + (p.enabled ? '' : ' · ' + T('Disabled'));
        label.appendChild(title);
        label.appendChild(desc);

        const ctrl = document.createElement('div');
        ctrl.className = 'nx-row-control d-flex align-items-center gap-2';

        const sw = document.createElement('div');
        sw.className = 'form-check form-switch nx-switch-only';
        const swId = 'msgplat-sw-' + p.id;
        sw.innerHTML = '<input class="form-check-input" type="checkbox" id="' + swId + '"'
            + (p.enabled ? ' checked' : '') + '><label class="form-check-label visually-hidden" for="' + swId + '">' + T('Enabled') + '</label>';
        sw.querySelector('input').addEventListener('change', async (ev) => {
            const r = await window.appBridge.api.set_msg_platform_enabled(p.id, ev.target.checked);
            if (!r || r.success === false) {
                status((r && (r.msg || r.error)) || T('Failed to update platform'), true);
                ev.target.checked = !ev.target.checked;
            } else {
                await refresh();
            }
        });
        ctrl.appendChild(sw);

        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'btn btn-sm btn-outline-secondary me-1';
        edit.textContent = T('Edit');
        edit.addEventListener('click', () => openForm(p));
        ctrl.appendChild(edit);

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'btn btn-sm btn-outline-danger';
        del.textContent = T('Delete');
        del.addEventListener('click', () => removePlatform(p));
        ctrl.appendChild(del);

        row.appendChild(label);
        row.appendChild(ctrl);
        return row;
    }

    function openForm(p) {
        editingId = p ? p.id : null;
        const platform = p ? p.platform : 'telegram';
        $('#msgplat-form').classList.remove('d-none');
        $('#msgplat-add-btn').classList.add('d-none');
        $('#msgplat-platform').value = platform;
        setVal('name', p ? p.name : '');
        ALL_FIELDS.forEach(f => {
            // 编辑时密钥字段留空（保持原值），其他字段回填
            setVal(f, p && !SECRET_FIELDS.includes(f) ? p[f] : '');
        });
        if (p) {
            SECRET_FIELDS.forEach(f => {
                const el = document.getElementById(inputId(f));
                if (el) el.placeholder = p[f] ? T('(unchanged)') : '';
            });
        } else {
            SECRET_FIELDS.forEach(f => { const el = document.getElementById(inputId(f)); if (el) el.placeholder = ''; });
        }
        status('');
        applyPlatformFields(platform);
    }

    function closeForm() {
        editingId = null;
        $('#msgplat-form').classList.add('d-none');
        $('#msgplat-add-btn').classList.remove('d-none');
    }

    function readForm() {
        const platform = $('#msgplat-platform').value;
        const out = normalize({ platform, name: val('name') });
        PLATFORM_FIELDS[platform].forEach(f => { out[f] = val(f); });
        return out;
    }

    async function saveForm() {
        const platform = $('#msgplat-platform').value;
        const name = val('name');
        if (!name) { status(T('Please enter a name'), true); return; }
        const missing = PLATFORM_FIELDS[platform].filter(f => !OPTIONAL_FIELDS.includes(f) && !val(f));
        if (missing.length) { status(T('Please fill in all fields'), true); return; }
        const p = readForm();
        if (editingId) p.id = editingId;
        const r = await window.appBridge.api.save_msg_platform(p);
        if (!r || r.success === false) {
            status((r && (r.msg || r.error)) || T('Failed to save platform'), true);
            return;
        }
        closeForm();
        await refresh();
        toast(T('Message platform saved'));
    }

    async function removePlatform(p) {
        const ok = await window.nexusConfirm(T('Delete the message platform "{name}"? This cannot be undone.').replace('{name}', p.name || p.id), T('Delete'));
        if (!ok) return;
        const r = await window.appBridge.api.delete_msg_platform(p.id);
        if (!r || r.success === false) {
            status((r && (r.msg || r.error)) || T('Failed to delete platform'), true);
            return;
        }
        if (editingId === p.id) closeForm();
        await refresh();
    }

    function bind() {
        const root = $('#msgplat-section');
        if (!root || root.dataset.bound) return;
        root.dataset.bound = '1';
        $('#msgplat-add-btn').addEventListener('click', () => openForm(null));
        $('#msgplat-cancel-btn').addEventListener('click', closeForm);
        $('#msgplat-save-btn').addEventListener('click', saveForm);
        $('#msgplat-platform').addEventListener('change', (ev) => applyPlatformFields(ev.target.value));
    }

    /** 供外部（如设置页刷新/语言切换）调用。 */
    async function init() {
        bind();
        await refresh();
    }

    window.NexusMsgPlatforms = { init, refresh, applyPlatformFields, PLATFORM_FIELDS, FIELD_PLATFORMS, OPTIONAL_FIELDS, SECRET_FIELDS };
    // 设置页加载后初始化（loadSettings 是 async，这里延迟到 DOM 就绪即可）
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
    // 语言切换时刷新列表文案
    window.addEventListener('nexus:langchange', () => { if (cache.length) renderList(); });
})();
