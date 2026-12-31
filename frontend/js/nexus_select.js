/* nexus_select.js — 全应用可搜索下拉组件
 *
 * 做法：渐进增强原生 <select>。原生 select 仍留在 DOM 里（id / value / options
 * 不变），所有既有代码 document.getElementById('cfg-model').value 与 onchange
 * 照常工作；只是被视觉隐藏，由 .nx-select 触发器 + 浮层面板代替。
 *
 * 面板：顶部搜索框（输入即时过滤）+ 可滚动列表 + 当前选中项 ✓ + 无匹配提示。
 * 键盘：↑↓ 移动、Enter 确认、Esc 关闭、Tab 关闭；触发器上 ↑↓ / Enter / 空格 打开，
 *       直接打字则打开并按该字符预过滤。
 *
 * 公开 API（window.NexusSelect）：
 *   enhance(select)        增强单个 select（幂等）
 *   enhanceAll(root)       增强 root 下所有 select（默认 document）
 *   get(select)            取增强实例（open/close/setQuery/move/commit/…）
 *   refresh()              重新扫描动态插入的 select
 */
(function () {
    'use strict';

    var OPEN = null;          // 当前打开的面板实例
    var seq = 0;

    function T(s) {
        try { return (window.nexusT && window.nexusT(s)) || s; } catch (e) { return s; }
    }

    function textOf(el) { return (el && el.textContent || '').trim(); }

    function supportsObserver() { return typeof window.MutationObserver === 'function'; }

    /* 读取 select 的全部选项（optgroup 扁平化） */
    function readOptions(select) {
        var out = [];
        var opts = select.options || [];
        for (var i = 0; i < opts.length; i++) {
            var o = opts[i];
            out.push({
                value: o.value,
                label: textOf(o) || o.value,
                disabled: !!o.disabled,
                option: o
            });
        }
        return out;
    }

    function fieldLabel(select) {
        if (select.getAttribute('data-nx-title')) return select.getAttribute('data-nx-title');
        if (select.getAttribute('aria-label')) return select.getAttribute('aria-label');
        var id = select.id;
        if (id) {
            var lab = document.querySelector('label[for="' + id + '"]');
            if (lab) {
                var c = lab.cloneNode(true);
                var t = c.querySelector('.form-text');
                if (t) t.remove();
                var s = textOf(c);
                if (s) return s;
            }
        }
        var wrap = select.closest('label');
        if (wrap) {
            var c2 = wrap.cloneNode(true);
            var t2 = c2.querySelector('.form-text');
            if (t2) t2.remove();
            var s2 = textOf(c2);
            if (s2) return s2;
        }
        return '';
    }

    function enhance(select) {
        if (!select || select.tagName !== 'SELECT') return null;
        if (select.__nxSelect) return select.__nxSelect;
        if (select.multiple) return null;               // 多选保持原生
        if (select.hasAttribute('data-nx-segmented')) return null; // 分段按钮另行处理
        if (select.hasAttribute('data-nx-no-search')) return null;

        var inst = create(select);
        select.__nxSelect = inst;
        return inst;
    }

    function create(select) {
        var id = select.id || ('nx-sel-' + (++seq));
        var listId = id + '-nx-listbox';
        var panelId = id + '-nx-panel';

        /* ---- 触发器 ---- */
        var wrap = document.createElement('div');
        wrap.className = 'nx-select' + (select.classList.contains('form-select-sm') ? ' nx-select-sm' : '');
        if (select.classList.contains('flex-grow-1')) wrap.classList.add('flex-grow-1');
        if (select.style && select.style.cssText) wrap.style.cssText = select.style.cssText;

        var trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'nx-select-trigger' + (select.classList.contains('form-select-sm') ? ' form-select-sm' : '');
        trigger.id = id + '-nx-trigger';
        trigger.setAttribute('role', 'combobox');
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-expanded', 'false');
        trigger.setAttribute('aria-controls', listId);
        trigger.setAttribute('data-nx-for', id);
        trigger.innerHTML = '<span class="nx-select-value"></span><span class="nx-select-caret" aria-hidden="true"><i class="bi bi-chevron-down"></i></span>';
        var valueEl = trigger.querySelector('.nx-select-value');

        wrap.appendChild(trigger);
        select.parentNode.insertBefore(wrap, select.nextSibling);
        select.classList.add('nx-select-native');
        select.setAttribute('tabindex', '-1');
        select.setAttribute('aria-hidden', 'true');

        /* ---- 浮层面板（挂到 body，避免被滚动容器裁切） ---- */
        var panel = document.createElement('div');
        panel.className = 'nx-select-panel';
        panel.id = panelId;
        panel.hidden = true;
        panel.innerHTML =
            '<div class="nx-select-panel-head" hidden><span class="nx-select-panel-title"></span></div>' +
            '<div class="nx-select-search-wrap">' +
                '<input type="text" class="nx-select-search" role="searchbox" autocomplete="off" spellcheck="false" aria-label="' + T('Search...') + '">' +
            '</div>' +
            '<div class="nx-select-list" role="listbox" id="' + listId + '"></div>' +
            '<div class="nx-select-empty" hidden>' + T('No matches') + '</div>';
        document.body.appendChild(panel);

        var head = panel.querySelector('.nx-select-panel-head');
        var headTitle = panel.querySelector('.nx-select-panel-title');
        var search = panel.querySelector('.nx-select-search');
        var list = panel.querySelector('.nx-select-list');
        var empty = panel.querySelector('.nx-select-empty');
        search.placeholder = T('Search...');

        var state = {
            open: false,
            items: [],        // 全部选项 {value,label,disabled}
            visible: [],      // 过滤后的下标数组
            active: -1,       // visible 中的位置
            query: ''
        };

        function setPanelLabels() {
            var lab = fieldLabel(select);
            head.hidden = !lab;
            headTitle.textContent = lab;
            search.placeholder = T('Search...');
            search.setAttribute('aria-label', T('Search...'));
            empty.textContent = T('No matches');
        }

        function currentLabel() {
            var opts = readOptions(select);
            var idx = select.selectedIndex;
            if (idx < 0 || !opts[idx]) {
                var ph = select.getAttribute('data-nx-placeholder');
                return { text: T(ph || '—'), empty: true };
            }
            return { text: opts[idx].label, empty: false };
        }

        function updateTrigger() {
            var cur = currentLabel();
            valueEl.textContent = cur.text;
            trigger.classList.toggle('is-empty', !!cur.empty);
            trigger.disabled = !!select.disabled;
            trigger.setAttribute('aria-disabled', select.disabled ? 'true' : 'false');
            var sel = readOptions(select)[select.selectedIndex];
            trigger.title = sel ? sel.label : '';
            syncVisibility();
        }

        function syncVisibility() {
            var hidden = select.classList.contains('d-none') || select.hidden ||
                (select.style && select.style.display === 'none');
            wrap.style.display = hidden ? 'none' : '';
            wrap.classList.toggle('d-none', hidden);
        }

        /* ---- 过滤 / 渲染 ---- */
        function applyFilter() {
            var q = (state.query || '').trim().toLowerCase();
            state.visible = [];
            for (var i = 0; i < state.items.length; i++) {
                var it = state.items[i];
                if (!q || it.label.toLowerCase().indexOf(q) !== -1 || String(it.value).toLowerCase().indexOf(q) !== -1) {
                    state.visible.push(i);
                }
            }
            // 高亮当前项；没有选中项时落在第一个可选上
            state.active = -1;
            if (state.visible.length) {
                var selIdx = select.selectedIndex;
                var pos = state.visible.indexOf(selIdx);
                state.active = pos >= 0 ? pos : 0;
                // 跳过禁用项
                var guard = 0;
                while (state.items[state.visible[state.active]].disabled && guard < state.visible.length) {
                    state.active = (state.active + 1) % state.visible.length;
                    guard++;
                }
                if (guard >= state.visible.length) state.active = -1;
            }
            render();
        }

        function render() {
            var selIdx = select.selectedIndex;
            var frag = document.createDocumentFragment();
            state.visible.forEach(function (itemIdx, pos) {
                var it = state.items[itemIdx];
                var row = document.createElement('div');
                row.className = 'nx-select-option';
                row.setAttribute('role', 'option');
                row.setAttribute('data-value', it.value);
                row.setAttribute('data-nx-index', String(itemIdx));
                row.id = listId + '-opt-' + itemIdx;
                var isSel = itemIdx === selIdx;
                row.classList.toggle('is-selected', isSel);
                row.classList.toggle('is-active', pos === state.active);
                row.classList.toggle('is-disabled', it.disabled);
                row.setAttribute('aria-selected', isSel ? 'true' : 'false');
                row.setAttribute('aria-disabled', it.disabled ? 'true' : 'false');
                var chk = document.createElement('span');
                chk.className = 'nx-select-check';
                chk.setAttribute('aria-hidden', 'true');
                chk.textContent = isSel ? '✓' : '';
                var txt = document.createElement('span');
                txt.className = 'nx-select-text';
                txt.textContent = it.label;
                row.appendChild(chk);
                row.appendChild(txt);
                row.addEventListener('mousedown', function (e) { e.preventDefault(); }); // 保持搜索框焦点
                row.addEventListener('click', function () {
                    if (it.disabled) return;
                    commitItem(itemIdx);
                });
                row.addEventListener('mousemove', function () {
                    if (state.active === pos) return;
                    state.active = pos;
                    highlight();
                });
                frag.appendChild(row);
            });
            list.innerHTML = '';
            list.appendChild(frag);
            empty.hidden = state.visible.length > 0;
            list.hidden = state.visible.length === 0;
            highlight(false);
        }

        function highlight(scroll) {
            var rows = list.querySelectorAll('.nx-select-option');
            for (var i = 0; i < rows.length; i++) {
                rows[i].classList.toggle('is-active', i === state.active);
            }
            var cur = rows[state.active];
            if (cur) {
                search.setAttribute('aria-activedescendant', cur.id);
                if (scroll !== false && typeof cur.scrollIntoView === 'function') {
                    try { cur.scrollIntoView({ block: 'nearest' }); } catch (e) { /* jsdom */ }
                }
            } else {
                search.removeAttribute('aria-activedescendant');
            }
        }

        /* ---- 位置 ---- */
        function position() {
            var r = trigger.getBoundingClientRect();
            var vw = window.innerWidth || 1024;
            var vh = window.innerHeight || 768;
            var width = Math.max(r.width, 240);
            if (width > vw - 16) width = vw - 16;
            var left = r.left;
            if (left + width > vw - 8) left = Math.max(8, vw - 8 - width);
            panel.style.width = width + 'px';
            panel.style.left = Math.max(8, left) + 'px';
            // 默认向下；空间不足且上方更宽裕时翻到上方
            var below = vh - r.bottom - 8;
            var above = r.top - 8;
            var maxH = Math.min(340, Math.max(160, Math.max(below, above)));
            panel.style.maxHeight = maxH + 'px';
            if (below < 200 && above > below) {
                panel.style.top = 'auto';
                panel.style.bottom = Math.max(8, vh - r.top + 4) + 'px';
                panel.classList.add('opens-up');
            } else {
                panel.style.bottom = 'auto';
                panel.style.top = (r.bottom + 4) + 'px';
                panel.classList.remove('opens-up');
            }
        }

        /* ---- 打开 / 关闭 ---- */
        function open(initialQuery) {
            if (select.disabled) return;
            if (OPEN && OPEN !== inst) OPEN.close();
            setPanelLabels();
            state.items = readOptions(select);
            state.query = initialQuery || '';
            search.value = state.query;
            panel.hidden = false;
            state.open = true;
            OPEN = inst;
            trigger.setAttribute('aria-expanded', 'true');
            wrap.classList.add('is-open');
            position();
            applyFilter();
            try { search.focus(); search.select(); } catch (e) { /* jsdom */ }
        }

        function close(refocus) {
            if (!state.open) return;
            panel.hidden = true;
            state.open = false;
            if (OPEN === inst) OPEN = null;
            trigger.setAttribute('aria-expanded', 'false');
            wrap.classList.remove('is-open');
            if (refocus) { try { trigger.focus(); } catch (e) { /* jsdom */ } }
        }

        /* ---- 提交选择 ---- */
        function commitItem(itemIdx) {
            var it = state.items[itemIdx];
            if (!it || it.disabled) return;
            var changed = select.selectedIndex !== itemIdx;
            select.selectedIndex = itemIdx;
            updateTrigger();
            close(true);
            if (changed) {
                try {
                    select.dispatchEvent(new Event('input', { bubbles: true }));
                    select.dispatchEvent(new Event('change', { bubbles: true }));
                } catch (e) { /* jsdom 老版本 */ }
            }
        }

        function commit() {
            if (state.active < 0 || !state.visible.length) return;
            commitItem(state.visible[state.active]);
        }

        function move(delta) {
            var n = state.visible.length;
            if (!n) return;
            var start = state.active;
            if (start < 0) start = delta > 0 ? -1 : 0;
            for (var step = 1; step <= n; step++) {
                var next = ((start + delta * step) % n + n) % n;
                if (!state.items[state.visible[next]].disabled) { state.active = next; break; }
            }
            highlight();
        }

        function setQuery(q) {
            state.query = q || '';
            if (search.value !== state.query) search.value = state.query;
            applyFilter();
        }

        /* ---- 事件 ---- */
        trigger.addEventListener('click', function (e) {
            e.preventDefault();
            if (state.open) close(); else open();
        });
        trigger.addEventListener('keydown', function (e) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); return; }
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (state.open) close(); else open(); return; }
            if (e.key === 'Escape' && state.open) { e.preventDefault(); close(); return; }
            if (e.key === 'Tab' && state.open) { close(); return; }
            if (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
                e.preventDefault();
                open(e.key);
            }
        });
        search.addEventListener('input', function () { setQuery(search.value); });
        search.addEventListener('keydown', function (e) {
            if (e.key === 'ArrowDown') { e.preventDefault(); move(1); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); return; }
            if (e.key === 'Enter') { e.preventDefault(); commit(); return; }
            if (e.key === 'Escape') { e.preventDefault(); close(true); return; }
            if (e.key === 'Tab') { close(); return; }
            if (e.key === 'Home' || e.key === 'End') {
                e.preventDefault();
                var n = state.visible.length;
                if (!n) return;
                state.active = e.key === 'Home' ? 0 : n - 1;
                highlight();
            }
        });

        function onDocPointer(e) {
            if (!state.open) return;
            if (panel.contains(e.target) || wrap.contains(e.target)) return;
            close();
        }
        function onDocKey(e) {
            if (!state.open) return;
            if (e.key === 'Escape') { close(true); }
        }
        function onWinChange() { if (state.open) position(); }
        document.addEventListener('mousedown', onDocPointer, true);
        document.addEventListener('keydown', onDocKey, true);
        window.addEventListener('resize', onWinChange);
        window.addEventListener('scroll', onWinChange, true);

        /* ---- 与原生 select 同步 ---- */
        select.addEventListener('change', updateTrigger);
        try {
            var proto = window.HTMLSelectElement && window.HTMLSelectElement.prototype;
            var desc = proto && Object.getOwnPropertyDescriptor(proto, 'value');
            if (desc && desc.set) {
                Object.defineProperty(select, 'value', {
                    configurable: true,
                    get: function () { return desc.get.call(this); },
                    set: function (v) { desc.set.call(this, v); updateTrigger(); }
                });
            }
        } catch (e) { /* 只读环境跳过 */ }

        if (supportsObserver()) {
            new MutationObserver(function () {
                state.items = readOptions(select);
                updateTrigger();
                if (state.open) applyFilter();
            }).observe(select, {
                childList: true, subtree: true, characterData: true,
                attributes: true, attributeFilter: ['disabled', 'class', 'style', 'hidden']
            });
        }

        var inst = {
            select: select,
            wrap: wrap,
            trigger: trigger,
            panel: panel,
            search: search,
            list: list,
            empty: empty,
            open: open,
            close: close,
            setQuery: setQuery,
            move: move,
            commit: commit,
            commitItem: commitItem,
            isOpen: function () { return state.open; },
            getActiveIndex: function () { return state.active; },
            getQuery: function () { return state.query; },
            getItems: function () { return state.items.slice(); },
            getVisible: function () { return state.visible.slice(); },
            setQuerySync: function (q) { setQuery(q); },
            refresh: updateTrigger,
            destroy: function () {
                close();
                document.removeEventListener('mousedown', onDocPointer, true);
                document.removeEventListener('keydown', onDocKey, true);
                window.removeEventListener('resize', onWinChange);
                window.removeEventListener('scroll', onWinChange, true);
                if (panel.parentNode) panel.parentNode.removeChild(panel);
                if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
                select.classList.remove('nx-select-native');
                select.removeAttribute('tabindex');
                select.removeAttribute('aria-hidden');
                delete select.__nxSelect;
            }
        };

        updateTrigger();
        return inst;
    }

    function enhanceAll(root) {
        var scope = root || document;
        var list = [];
        if (scope.tagName === 'SELECT') list = [scope];
        else if (scope.querySelectorAll) list = Array.prototype.slice.call(scope.querySelectorAll('select'));
        list.forEach(function (s) { enhance(s); });
        return list.length;
    }

    /* 动态插入的 select 自动增强（如预览版本选择、日期列等） */
    function autoObserve() {
        if (!supportsObserver() || !document.body) return;
        new MutationObserver(function (records) {
            records.forEach(function (r) {
                (r.addedNodes || []).forEach(function (n) {
                    if (n.nodeType !== 1) return;
                    if (n.tagName === 'SELECT') enhance(n);
                    else if (n.querySelectorAll) enhanceAll(n);
                });
            });
        }).observe(document.body, { childList: true, subtree: true });
    }

    function boot() {
        enhanceAll(document);
        autoObserve();
    }

    window.NexusSelect = {
        enhance: enhance,
        enhanceAll: enhanceAll,
        get: function (select) { return select && select.__nxSelect || null; },
        refresh: boot,
        closeOpen: function () { if (OPEN) OPEN.close(); }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
