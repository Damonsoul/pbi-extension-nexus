/* ============================================================================
 * theme.js — Nexus 三模式外观切换（自动 / 白天 / 夜间）
 * ----------------------------------------------------------------------------
 * 模式语义：
 *   auto  = 跟随系统（prefers-color-scheme），系统切换时实时跟随
 *   light = 强制白天
 *   dark  = 强制夜间
 *
 * 落地方式：只改 <html data-bs-theme="light|dark">（Bootstrap 5.3 原生深色
 * 变量体系），因此所有 Bootstrap 组件自动跟随；自定义样式通过
 * css/theme-dark-*.css 里 `html[data-bs-theme="dark"]` 前缀的规则覆盖。
 *
 * 持久化（双通道）：
 *   1) localStorage['nexus_theme_mode'] —— 秒开镜像，首帧由 <head> 内联脚本读取；
 *   2) 后端 config.json 的 theme_mode —— 唯一持久来源（GUI 端口每次启动随机，
 *      origin 会变，localStorage 不可靠，故必须落盘到后端）。
 *
 * 首帧防闪烁：main.py 启动时把当前模式拼到 URL（?theme_mode=auto|light|dark），
 * <head> 内联脚本优先读它，避免夜间用户启动时闪一下白屏。
 *
 * 对外契约（全局函数，供 index.html 内联 onclick / 其它模块调用）：
 *   themeMode()            -> 'auto' | 'light' | 'dark'
 *   resolvedTheme()        -> 'light' | 'dark'
 *   setThemeMode(mode)     -> 设置并持久化
 *   cycleThemeMode()       -> 自动 → 白天 → 夜间 → 自动
 *   applyThemeMode()       -> 按当前模式重绘 DOM（配置载入后同步 UI 用）
 *   initThemeMode()        -> 初始化（幂等）
 * ========================================================================== */
(function (global) {
    'use strict';

    var STORAGE_KEY = 'nexus_theme_mode';
    var ORDER = ['auto', 'light', 'dark'];
    var VALID = { auto: 1, light: 1, dark: 1 };
    var META = {
        auto: { icon: 'bi-circle-half', label: 'Auto', full: 'Auto (follows system)' },
        light: { icon: 'bi-sun-fill', label: 'Light', full: 'Light' },
        dark: { icon: 'bi-moon-stars-fill', label: 'Dark', full: 'Dark' }
    };

    var _mode = 'auto';
    var _mq = null;
    var _inited = false;

    function byId(id) { return global.document ? global.document.getElementById(id) : null; }

    function normalize(m) {
        m = String(m == null ? '' : m).trim().toLowerCase();
        return VALID[m] ? m : '';
    }

    function mediaQuery() {
        if (!_mq && global.matchMedia) {
            try { _mq = global.matchMedia('(prefers-color-scheme: dark)'); } catch (e) { _mq = null; }
        }
        return _mq;
    }

    function systemDark() {
        var mq = mediaQuery();
        return !!(mq && mq.matches);
    }

    function resolved(mode) {
        var m = normalize(mode) || _mode || 'auto';
        if (m === 'dark') return 'dark';
        if (m === 'light') return 'light';
        return systemDark() ? 'dark' : 'light';
    }

    function readStored() {
        try {
            return normalize(global.localStorage && global.localStorage.getItem(STORAGE_KEY));
        } catch (e) { return ''; }
    }

    function writeStored(m) {
        try { if (global.localStorage) global.localStorage.setItem(STORAGE_KEY, m); } catch (e) { /* 忽略隐私模式 */ }
    }

    function readFromUrl() {
        try {
            var search = (global.location && global.location.search) || '';
            if (!search) return '';
            var sp = new URLSearchParams(search);
            return normalize(sp.get('theme_mode'));
        } catch (e) { return ''; }
    }

    function setText(id, text) {
        var el = byId(id);
        if (el && el.textContent !== text) el.textContent = text;
    }

    function setClass(el, cls, on) {
        if (!el || !el.classList) return;
        if (on) el.classList.add(cls); else el.classList.remove(cls);
    }

    /* 把当前模式画到 DOM 上：<html> 属性 + 侧边栏按钮 + 设置页三分段 */
    function paint() {
        var m = _mode;
        var r = resolved(m);
        var doc = global.document;
        var html = doc && doc.documentElement;
        if (html) {
            if (html.getAttribute('data-bs-theme') !== r) html.setAttribute('data-bs-theme', r);
            if (html.getAttribute('data-theme-mode') !== m) html.setAttribute('data-theme-mode', m);
            try { html.style.colorScheme = r; } catch (e) { }
        }

        var meta = META[m];

        /* --- 侧边栏入口（始终显示） --- */
        var nav = byId('nav-theme');
        if (nav) {
            nav.setAttribute('data-theme-mode', m);
            nav.setAttribute('title', 'Appearance: ' + meta.full + ' (click to switch)');
            nav.setAttribute('aria-label', 'Switch appearance mode, current: ' + meta.full);
        }
        var navIcon = byId('theme-mode-icon');
        if (navIcon) navIcon.className = 'bi ' + meta.icon;
        setText('theme-mode-label', meta.label);

        /* --- 设置页三分段按钮 --- */
        var opts = doc ? doc.querySelectorAll('button.theme-opt[data-theme-mode]') : [];
        for (var i = 0; i < opts.length; i++) {
            var on = opts[i].getAttribute('data-theme-mode') === m;
            setClass(opts[i], 'active', on);
            opts[i].setAttribute('aria-pressed', on ? 'true' : 'false');
        }

        /* --- 设置页说明文字 --- */
        var hint = byId('theme-mode-hint');
        if (hint) {
            var txt = 'Current: ' + meta.full;
            if (m === 'auto') txt += ' (system is currently ' + (systemDark() ? 'dark' : 'light') + ')';
            hint.textContent = txt;
        }
    }

    function notifyBackend(m) {
        try {
            var api = global.appBridge && global.appBridge.api;
            if (api && typeof api.save_config === 'function') {
                var p = api.save_config('theme_mode', m);
                if (p && typeof p.catch === 'function') p.catch(function () { });
            }
        } catch (e) { /* 后端不可用时仅本地生效 */ }
    }

    /* ------------------------------------------------------------------ API */

    function themeMode() { return _mode; }

    function resolvedTheme() { return resolved(_mode); }

    function setThemeMode(mode, options) {
        var m = normalize(mode);
        if (!m) return _mode;
        var changed = (m !== _mode);
        _mode = m;
        writeStored(m);
        paint();
        var persist = !(options && options.persist === false);
        if (persist && changed) notifyBackend(m);
        try {
            global.document.dispatchEvent(new CustomEvent('themechange', {
                detail: { mode: _mode, resolved: resolved(_mode), changed: changed }
            }));
        } catch (e) { }
        return _mode;
    }

    function cycleThemeMode() {
        var idx = ORDER.indexOf(_mode);
        if (idx < 0) idx = 0;
        return setThemeMode(ORDER[(idx + 1) % ORDER.length]);
    }

    function applyThemeMode() { paint(); return _mode; }

    /* 从后端 config 读取真实模式（config.json 才是持久来源） */
    function syncFromBackend() {
        try {
            var api = global.appBridge && global.appBridge.api;
            if (!api || typeof api.get_config !== 'function') return;
            var res = api.get_config();
            if (!res || typeof res.then !== 'function') return;
            res.then(function (cfg) {
                var m = normalize(cfg && cfg.theme_mode);
                if (!m) return;
                if (m === _mode) { paint(); return; }
                _mode = m;
                writeStored(m);
                paint();   /* 不写回后端，避免无意义写盘 */
            }).catch(function () { /* 忽略 */ });
        } catch (e) { /* 忽略 */ }
    }

    function bindSystemListener() {
        var mq = mediaQuery();
        if (!mq) return;
        var handler = function () { if (_mode === 'auto') paint(); };
        if (typeof mq.addEventListener === 'function') mq.addEventListener('change', handler);
        else if (typeof mq.addListener === 'function') mq.addListener(handler);   /* 老 WebView */
    }

    function initThemeMode() {
        if (_inited) { paint(); return _mode; }

        /* 初值优先级：URL（main.py 注入）> localStorage > 自动 */
        var initial = readFromUrl() || readStored();
        if (initial) _mode = initial;

        _inited = true;
        paint();
        bindSystemListener();
        syncFromBackend();

        /* appBridge 的 api 可能晚于脚本就绪，再补一次同步 */
        if (global.appBridge && global.appBridge.api) {
            syncFromBackend();
        } else {
            global.addEventListener('appBridgeready', syncFromBackend);
        }
        return _mode;
    }

    /* 暴露到全局 */
    global.themeMode = themeMode;
    global.resolvedTheme = resolvedTheme;
    global.setThemeMode = setThemeMode;
    global.cycleThemeMode = cycleThemeMode;
    global.applyThemeMode = applyThemeMode;
    global.initThemeMode = initThemeMode;

    /* 暴露内部工具便于测试 */
    global.__themeInternals = {
        STORAGE_KEY: STORAGE_KEY,
        normalize: normalize,
        resolved: resolved,
        readFromUrl: readFromUrl,
        readStored: readStored,
        ORDER: ORDER
    };

    if (global.document) {
        if (global.document.readyState === 'loading') {
            global.document.addEventListener('DOMContentLoaded', function () { initThemeMode(); });
        } else {
            initThemeMode();
        }
    }
})(window);
