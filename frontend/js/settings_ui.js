/* settings_ui.js — 设置页交互增强
 *
 * 1) 两段式胶囊开关：把 .form-check.form-switch 里的 checkbox 换成「关闭 / 开启」
 *    两段按钮，原 checkbox 仍在 DOM 里（.checked / change 事件照旧），onchange 内联
 *    处理器照常触发。
 * 2) 分段按钮：select[data-nx-segmented] → 一排分段按钮（如阈值 60/70/80/90%），
 *    原 select 保留并同步 value / change。
 * 3) 顶部面包屑「Settings / 当前页签」+「查找设置」输入框：在当前页签内按行过滤。
 *
 * 公开 API：window.NexusSettingsUI = { init, applySearch, setBreadcrumb, enhanceSwitch, enhanceSegmented }
 */
(function () {
    'use strict';

    function T(s) {
        try { return (window.nexusT && window.nexusT(s)) || s; } catch (e) { return s; }
    }

    function dispatchChange(el) {
        try {
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
        } catch (e) { /* jsdom 老版本 */ }
    }

    /* 给元素实例挂一个 checked / value 的 setter 拦截，程序赋值后同步 UI */
    function patchProp(el, prop, ctor, after) {
        try {
            var proto = ctor && ctor.prototype;
            var desc = proto && Object.getOwnPropertyDescriptor(proto, prop);
            if (!desc || !desc.set || !desc.get) return;
            Object.defineProperty(el, prop, {
                configurable: true,
                get: function () { return desc.get.call(this); },
                set: function (v) { desc.set.call(this, v); after(); }
            });
        } catch (e) { /* 只读环境跳过 */ }
    }

    /* ================= 1. 两段式开关 ================= */
    function enhanceSwitch(check) {
        if (!check || check.__nxToggle) return check && check.__nxToggle || null;
        var host = check.closest ? check.closest('.form-check') : null;
        if (!host) return null;
        var label = host.querySelector('.form-check-label');
        var labelText = label ? (label.textContent || '').replace(/\s+/g, ' ').trim() : '';

        var group = document.createElement('span');
        group.className = 'nx-toggle';
        group.setAttribute('data-nx-toggle', '');
        group.setAttribute('role', 'group');
        if (labelText) group.setAttribute('aria-label', labelText);

        function makeSeg(kind) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'nx-toggle-seg';
            b.setAttribute('data-value', kind);
            b.addEventListener('click', function (e) {
                e.preventDefault();
                var want = kind === 'on';
                if (!!check.checked !== want) {
                    check.checked = want;
                    dispatchChange(check);
                } else {
                    sync();
                }
            });
            return b;
        }

        var offBtn = makeSeg('off');
        var onBtn = makeSeg('on');
        group.appendChild(offBtn);
        group.appendChild(onBtn);

        function sync() {
            var on = !!check.checked;
            var offText = T('Off');
            var onText = T('On');
            if (offBtn.textContent !== offText) offBtn.textContent = offText;
            if (onBtn.textContent !== onText) onBtn.textContent = onText;
            offBtn.setAttribute('aria-pressed', on ? 'false' : 'true');
            onBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
            group.classList.toggle('is-on', on);
            offBtn.disabled = !!check.disabled;
            onBtn.disabled = !!check.disabled;
        }

        host.appendChild(group);
        check.addEventListener('change', sync);
        patchProp(check, 'checked', window.HTMLInputElement, sync);

        if (typeof window.MutationObserver === 'function') {
            new MutationObserver(sync).observe(check, { attributes: true, attributeFilter: ['disabled'] });
        }
        sync();

        var api = { group: group, offBtn: offBtn, onBtn: onBtn, sync: sync };
        check.__nxToggle = api;
        return api;
    }

    /* ================= 2. 分段按钮 ================= */
    function enhanceSegmented(select) {
        if (!select || select.__nxSeg) return select && select.__nxSeg || null;
        var seg = document.createElement('div');
        seg.className = 'nx-segmented';
        seg.setAttribute('role', 'group');
        var title = select.getAttribute('aria-label') || '';
        if (title) seg.setAttribute('aria-label', title);

        var buttons = [];
        Array.prototype.forEach.call(select.options || [], function (opt, i) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'nx-segmented-btn';
            b.setAttribute('data-value', opt.value);
            b.textContent = (opt.textContent || '').trim();
            b.addEventListener('click', function () {
                if (select.selectedIndex === i) return;
                select.selectedIndex = i;
                sync();
                dispatchChange(select);
            });
            buttons.push(b);
            seg.appendChild(b);
        });

        function sync() {
            var idx = select.selectedIndex;
            buttons.forEach(function (b, i) {
                b.setAttribute('aria-pressed', i === idx ? 'true' : 'false');
                b.disabled = !!select.disabled;
            });
        }

        select.parentNode.insertBefore(seg, select.nextSibling);
        select.classList.add('nx-segmented-native');
        select.setAttribute('tabindex', '-1');
        select.setAttribute('aria-hidden', 'true');
        select.addEventListener('change', sync);
        patchProp(select, 'value', window.HTMLSelectElement, sync);
        if (typeof window.MutationObserver === 'function') {
            new MutationObserver(sync).observe(select, { attributes: true, attributeFilter: ['disabled'] });
        }
        sync();

        var api = { group: seg, buttons: buttons, sync: sync };
        select.__nxSeg = api;
        return api;
    }

    /* ================= 3. 面包屑 + 查找设置 ================= */
    function settingsRoot() { return document.getElementById('page-settings'); }

    function activePane() {
        var root = settingsRoot();
        if (!root) return null;
        return root.querySelector('.tab-pane.active') || root.querySelector('.tab-pane.show');
    }

    function setBreadcrumb() {
        var cur = document.getElementById('settings-breadcrumb-current');
        if (!cur) return;
        var pane = activePane();
        if (!pane) return;
        var btn = pane.id ? document.getElementById(pane.id + '-tab') : null;
        if (!btn) {
            var root = settingsRoot();
            btn = root && root.querySelector('.settings-nav-item.active');
        }
        if (!btn) return;
        var text = (btn.textContent || '').trim();
        if (!text) return;
        cur.textContent = text;
        if (window.nexusTranslate) {
            try { window.nexusTranslate(cur); } catch (e) { /* ignore */ }
        }
    }

    /* 克隆一份去掉 select / 浮层 / 脚本后的文本，避免下拉选项名污染匹配 */
    function textOfSection(sec) {
        var c = sec.cloneNode(true);
        Array.prototype.forEach.call(c.querySelectorAll('select, .nx-select-panel, script, style'), function (n) {
            if (n.parentNode) n.parentNode.removeChild(n);
        });
        return (c.textContent || '').toLowerCase();
    }

    function searchUnits(pane) {
        var rows = Array.prototype.slice.call(pane.querySelectorAll('.nx-row'));
        if (rows.length) {
            return {
                mode: 'rows',
                items: rows.map(function (r) {
                    var lab = r.querySelector('.nx-row-label');
                    return { el: r, text: ((lab || r).textContent || '').toLowerCase() };
                })
            };
        }
        var secs = Array.prototype.slice.call(pane.querySelectorAll('.settings-section, .card'));
        return {
            mode: 'sections',
            items: secs.map(function (s) { return { el: s, text: textOfSection(s) }; })
        };
    }

    function applySearch(q) {
        var pane = activePane();
        if (!pane) return { shown: 0, total: 0 };
        var query = String(q == null ? '' : q).trim().toLowerCase();
        var units = searchUnits(pane);
        var shown = 0;
        units.items.forEach(function (it) {
            var hit = !query || it.text.indexOf(query) !== -1;
            it.el.classList.toggle('nx-search-hidden', !hit);
            if (hit) shown++;
        });

        if (units.mode === 'rows') {
            Array.prototype.forEach.call(pane.querySelectorAll('.settings-section, .card'), function (sec) {
                var secRows = sec.querySelectorAll('.nx-row');
                if (secRows.length) {
                    var any = false;
                    Array.prototype.forEach.call(secRows, function (r) {
                        if (!r.classList.contains('nx-search-hidden')) any = true;
                    });
                    sec.classList.toggle('nx-search-hidden', !any);
                } else {
                    var hit = !query || textOfSection(sec).indexOf(query) !== -1;
                    sec.classList.toggle('nx-search-hidden', !hit);
                }
            });
        }

        var anyVisible = !!pane.querySelector(
            '.nx-row:not(.nx-search-hidden), .settings-section:not(.nx-search-hidden), .card:not(.nx-search-hidden)'
        );
        var emptyEl = document.getElementById('settings-search-empty');
        if (emptyEl) emptyEl.classList.toggle('d-none', !(query && !anyVisible));
        var clearBtn = document.getElementById('settings-search-clear');
        if (clearBtn) clearBtn.classList.toggle('d-none', !query);
        return { shown: shown, total: units.items.length };
    }

    function onTabChanged() {
        var input = document.getElementById('settings-search-input');
        if (input && input.value) input.value = '';
        applySearch('');
        setBreadcrumb();
    }

    function initTopbar() {
        var input = document.getElementById('settings-search-input');
        var clearBtn = document.getElementById('settings-search-clear');
        if (input && !input.__nxWired) {
            input.__nxWired = true;
            input.addEventListener('input', function () { applySearch(input.value); });
            input.addEventListener('keydown', function (e) {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    input.value = '';
                    applySearch('');
                }
            });
        }
        if (clearBtn && !clearBtn.__nxWired) {
            clearBtn.__nxWired = true;
            clearBtn.addEventListener('click', function () {
                if (input) { input.value = ''; applySearch(''); input.focus(); }
            });
        }
        Array.prototype.forEach.call(document.querySelectorAll('#settingsTabs .settings-nav-item'), function (btn) {
            if (btn.__nxWired) return;
            btn.__nxWired = true;
            btn.addEventListener('shown.bs.tab', onTabChanged);
            btn.addEventListener('click', function () { setTimeout(onTabChanged, 0); });
        });
        setBreadcrumb();
    }

    function wireTree(node) {
        if (!node || node.nodeType !== 1) return;
        if (node.matches && node.matches('.form-check.form-switch')) {
            var chk = node.querySelector('input[type="checkbox"]');
            if (chk) enhanceSwitch(chk);
        }
        if (node.matches && node.matches('select[data-nx-segmented]')) enhanceSegmented(node);
        if (node.querySelectorAll) {
            Array.prototype.forEach.call(node.querySelectorAll('.form-check.form-switch'), function (fc) {
                var c = fc.querySelector('input[type="checkbox"]');
                if (c) enhanceSwitch(c);
            });
            Array.prototype.forEach.call(node.querySelectorAll('select[data-nx-segmented]'), enhanceSegmented);
        }
    }

    function observe(root) {
        if (root.__nxObserved || typeof window.MutationObserver !== 'function') return;
        root.__nxObserved = true;
        new MutationObserver(function (records) {
            records.forEach(function (r) {
                (r.addedNodes || []).forEach(function (n) { wireTree(n); });
            });
        }).observe(root, { childList: true, subtree: true });
    }

    function init() {
        var root = settingsRoot();
        if (!root) return false;
        wireTree(root);
        initTopbar();
        observe(root);
        return true;
    }

    window.NexusSettingsUI = {
        init: init,
        applySearch: applySearch,
        setBreadcrumb: setBreadcrumb,
        enhanceSwitch: enhanceSwitch,
        enhanceSegmented: enhanceSegmented
    };

    function boot() {
        init();
        window.addEventListener('nexus:langchange', function () {
            var root = settingsRoot();
            if (!root) return;
            Array.prototype.forEach.call(root.querySelectorAll('.form-check.form-switch input[type="checkbox"]'), function (chk) {
                if (chk.__nxToggle) chk.__nxToggle.sync();
            });
            setBreadcrumb();
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
