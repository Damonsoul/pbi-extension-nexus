/*
 * NexusShortcuts —— 旧版 dax-cli 键盘快捷键的迁移层（Rust / Tauri 2 原生 Web 前端）
 *
 * 设计原则：
 *   1. 本文件只负责「按键识别 + 作用域判定 + 阻止默认行为 / 冒泡」，所有业务动作通过
 *      install(opts) 传入的回调完成，不 import / 不 require 任何补全、查找、模型树模块。
 *   2. 绑定方式为「document 级委托 + 选择器命中」，因此对动态创建的元素同样生效；
 *      选择器可由 opts 覆盖，便于主 agent 在 app.js 里按真实 UI 接线。
 *   3. 元素解析一律走 document.getElementById 兜底。历史坑：曾把 getElementById 换成
 *      只查 els 映射，prop-expr-edit 等不在 els 里 → 判空 → 整段键盘处理失效。
 *
 * 用法：
 *   <script src="shortcuts.js"></script>
 *   window.NexusShortcuts.install({ onRunQuery: ..., onSave: ..., ... });
 *
 * 返回句柄：{ uninstall(), destroy(), config, handlers }，重复 install 会先卸载旧实例。
 */
(function (global) {
  'use strict';

  // 旧版 index.html 的 daxEditor / queryBox / htmlEditor / modelTree / searchBox 在
  // Rust 版 index.html 中并不存在，下面给出的是「就近映射 + 可覆盖」的默认选择器。
  // 主 agent 接线时：给真实元素加 data-nx-* 属性，或直接传对应的 xxxSelector。
  var DEFAULTS = {
    daxEditorSelector: '[data-nx-editor="dax"], #daxCode, #xmlaExpr, #pbipMeasureExpr',
    queryEditorSelector: '[data-nx-editor="query"], #xmlaQuery',
    htmlEditorSelector: '[data-nx-editor="html"], #htmlPreview',
    chatInputSelector: '#chatInput, [data-nx-chat-input]',
    helpSearchSelector: '#help-search-input, [data-nx-help-search]'
  };

  // 浮层探测用的选择器 / id，均可用同名 isXxxOpen 回调覆盖。
  var PROBES = {
    menu:    { sel: '#dax-autocomplete-menu, .dax-autocomplete-menu, [data-nx-autocomplete]', ids: ['dax-autocomplete-menu'] },
    hint:    { sel: '#dax-fn-hint, .dax-fn-hint, [data-nx-fn-hint]', ids: ['dax-fn-hint'] },
    find:    { sel: '#dax-find-replace, .dax-find-replace, [data-nx-find-panel]', ids: ['dax-find-replace', 'findReplacePanel'] },
    mention: { sel: '#nexus-mention-menu, .mention-menu, [data-nx-mention]', ids: ['nexus-mention-menu', 'mentionMenu'] },
    form:    { sel: '#new-measure-form, [data-nx-new-measure]', ids: ['new-measure-form'] }
  };

  var HANDLE_KEY = '__nexusShortcutsHandle';

  function isFn(v) { return typeof v === 'function'; }
  function call(cb) {
    if (!isFn(cb)) return undefined;
    return cb.apply(null, Array.prototype.slice.call(arguments, 1));
  }
  function keyOf(e) { return String((e && e.key) || '').toLowerCase(); }
  function hasMod(e) { return !!(e && (e.ctrlKey || e.metaKey)); }
  function isHidden(el) {
    return !el || el.classList.contains('hidden') || el.classList.contains('d-none') ||
      el.style.display === 'none' || el.getAttribute('aria-hidden') === 'true';
  }

  // 关键：document.getElementById 兜底，绝不再退化成只查 els 映射。
  function byId(id) {
    if (!id) return null;
    try { return document.getElementById(id) || null; } catch (_) { return null; }
  }

  function normSelector(v, fallback) {
    if (Array.isArray(v)) return v.join(',');
    if (typeof v === 'string' && v.trim()) return v;
    return fallback;
  }

  // 解析单个元素：先按 #id 用 getElementById，再 querySelector，最后按候选 id 兜底。
  function resolve(selector, ids) {
    var i, parts, s, el;
    if (typeof selector === 'string') {
      parts = selector.split(',');
      for (i = 0; i < parts.length; i++) {
        s = parts[i].trim();
        if (!s) continue;
        if (s.charAt(0) === '#') {
          el = byId(s.slice(1));
          if (el) return el;
        }
        try { el = document.querySelector(s); if (el) return el; } catch (_) { /* noop */ }
      }
    }
    for (i = 0; ids && i < ids.length; i++) {
      el = byId(ids[i]);
      if (el) return el;
    }
    return null;
  }

  // 事件是否与某个选择器作用域匹配（含子元素）。
  function matches(el, selector) {
    if (!el || el.nodeType !== 1 || !selector) return false;
    var parts = String(selector).split(',');
    for (var i = 0; i < parts.length; i++) {
      var s = parts[i].trim();
      if (!s) continue;
      if (s.charAt(0) === '#') {
        var target = byId(s.slice(1));
        if (target && (el === target || target.contains(el))) return true;
      }
      try { if (el.closest && el.closest(s)) return true; } catch (_) { /* noop */ }
    }
    return false;
  }

  function isEditable(el) {
    if (!el || el.nodeType !== 1) return false;
    var tag = String(el.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!el.isContentEditable;
  }

  // 浮层是否打开：优先用回调；否则用 DOM 探测（含 getElementById 兜底）。
  function probeOpen(opts, flagName, cfgProbe) {
    if (isFn(opts[flagName])) return !!opts[flagName]();
    var nodes = [];
    try { nodes = Array.prototype.slice.call(document.querySelectorAll(cfgProbe.sel)); } catch (_) { /* noop */ }
    for (var i = 0; i < cfgProbe.ids.length; i++) {
      var el = byId(cfgProbe.ids[i]);
      if (el && nodes.indexOf(el) < 0) nodes.push(el);
    }
    for (i = 0; i < nodes.length; i++) { if (!isHidden(nodes[i])) return true; }
    return false;
  }

  // 当前可见页：优先用 opts.activePage()；否则从 section#page-* 推断。
  function activePage(opts) {
    if (isFn(opts.activePage)) return opts.activePage();
    var sections = document.querySelectorAll('section.content[id^="page-"]');
    for (var i = 0; i < sections.length; i++) {
      if (!isHidden(sections[i])) return sections[i].id.slice(5);
    }
    return '';
  }

  // 可选闸门：未提供闸门回调时按 true 处理（保留旧版行为）。
  function permits(opts, name) {
    return !isFn(opts[name]) || !!opts[name]();
  }

  function consume(e, stop) {
    e.preventDefault();
    if (stop !== false) e.stopPropagation();
  }

  function install(options) {
    var opts = options || {};
    var cfg = {};
    var name;
    for (name in DEFAULTS) {
      if (Object.prototype.hasOwnProperty.call(DEFAULTS, name)) {
        cfg[name] = normSelector(opts[name], DEFAULTS[name]);
      }
    }

    // 重复 install：先卸载旧监听，避免同一按键被处理两次。
    var old = global[HANDLE_KEY];
    if (old && isFn(old.uninstall)) old.uninstall();

    function handler(e) {
      if (e.defaultPrevented) return;

      var t = e.target;
      var k = keyOf(e);
      var m = hasMod(e);
      var field = isEditable(t);
      var page = activePage(opts);
      var el, editing, hasSel, formOpen, overview;

      // ── 1. 聊天 @ 提及菜单（capture 阶段，先于 React 的 textarea 处理器）──
      // 旧版：chat.js:2440-2463，仅当 nexusMentionOpen 时接管 ↑/↓/Enter/Tab/Esc。
      if (matches(t, cfg.chatInputSelector) && probeOpen(opts, 'isMentionOpen', PROBES.mention)) {
        if (k === 'arrowdown' || k === 'arrowup') {
          consume(e);
          call(opts.onMention, 'move', k === 'arrowdown' ? 1 : -1, e);
          return;
        }
        if (k === 'enter' || k === 'tab') {
          consume(e);
          var idx = isFn(opts.getMentionIndex) ? opts.getMentionIndex() : 0;
          call(opts.onMention, 'select', (idx >= 0 ? idx : 0), e);
          return;
        }
        if (k === 'escape') {
          consume(e);
          call(opts.onMention, 'close', -1, e);
          return;
        }
      }

      // ── 2. DAX 编辑器 / 查询框 ──
      // 旧版：model_funcs.js:1194-1284 handleDaxKeydown + :1491-1500 handleDaxQueryKeydown。
      var inDax = matches(t, cfg.daxEditorSelector);
      var inQuery = matches(t, cfg.queryEditorSelector);
      if (inDax || inQuery) {
        el = t;
        // Ctrl+Enter 运行查询：旧版在 handleDaxQueryKeydown 里先于通用处理（菜单开着也优先运行）。
        if (m && k === 'enter') { consume(e); call(opts.onRunQuery, el, e); return; }
        // Ctrl+I 强制补全（含 VAR 变量），无视常规触发门槛。
        if (m && k === 'i') { consume(e); call(opts.onForceComplete, el, e); return; }
        // Ctrl+/ 或 Ctrl+? 切换行注释（兼容 Shift+/ 与部分输入法下的 code=Slash）。
        if (m && (k === '?' || k === '/' || e.code === 'Slash')) {
          consume(e); call(opts.onComment, el, e); return;
        }

        var menuOpen = probeOpen(opts, 'isMenuOpen', PROBES.menu);
        var hintOpen = probeOpen(opts, 'isHintOpen', PROBES.hint);
        var findOpen = probeOpen(opts, 'isFindOpen', PROBES.find);

        if (findOpen) {
          if (m && (k === 'f' || k === 'h')) { consume(e); call(opts.onFind, el, k === 'h', e); return; }
          if (k === 'escape') {
            consume(e);
            if (isFn(opts.onFindClose)) call(opts.onFindClose, e);
            else call(opts.onCancel, e, 'find');
            return;
          }
          if (!menuOpen) {
            if (k === 'f3') { consume(e); call(opts.onFindNext, e, false); return; }
            if (k === 'enter' && !e.altKey) { consume(e); call(opts.onFindNext, e, !!e.shiftKey); return; }
          }
        } else if (m && (k === 'f' || k === 'h')) {
          consume(e); call(opts.onFind, el, k === 'h', e); return;
        }

        // Esc / ]：有补全菜单或函数提示卡则消费，避免误触发表单退出；否则放行给 document 级。
        if (k === 'escape' || k === ']') {
          if (menuOpen || hintOpen) { consume(e); call(opts.onCancel, e, 'menu'); return; }
        }

        if (menuOpen) {
          if (k === 'arrowdown' || k === 'arrowup') {
            consume(e); call(opts.onMenuMove, k === 'arrowdown' ? 1 : -1, e); return;
          }
          if (k === 'enter' || k === 'tab') { consume(e); call(opts.onMenuAccept, e); return; }
        }
      }

      // ── 3. HTML 编辑器 ──
      // 旧版：model_funcs.js:2916-2943 onShortcut（原 iframe 内 document 级）。
      // Rust 版没有 iframe 可视化编辑器，默认落到 #htmlPreview；也可给真实容器加
      // data-nx-editor="html" 或传 opts.htmlEditorSelector。
      var inHtml = matches(t, cfg.htmlEditorSelector);
      var htmlPage = page === 'html';
      if (inHtml || (htmlPage && !field)) {
        el = inHtml ? t : (byId('htmlPreview') || byId('htmlDax'));
        editing = isFn(opts.isHtmlEditing) && !!opts.isHtmlEditing();
        hasSel = isFn(opts.hasHtmlSelection) && !!opts.hasHtmlSelection();

        if (m && k === 's') { consume(e); call(opts.onSave, el, 'html', e); return; }
        if (m && k === 'z' && !e.shiftKey) { consume(e); call(opts.onUndo, el, e); return; }
        if (m && (k === 'y' || (k === 'z' && e.shiftKey))) { consume(e); call(opts.onRedo, el, e); return; }
        if (m && k === 'enter' && editing) { consume(e); call(opts.onSave, el, 'html', e); return; }

        if (k === 'escape') {
          if (editing) { consume(e); call(opts.onCancel, e, 'html-edit'); return; }
          if (!field && hasSel) { consume(e); call(opts.onCancel, e, 'html-deselect'); return; }
        }
        if (k === 'tab' && hasSel && !editing && !field) {
          consume(e); call(e.shiftKey ? opts.onSelectChild : opts.onSelectParent, e); return;
        }
        // Delete / Backspace：仅「有选中 + 非输入态 + 非改字态」才删除；Backspace 必须
        // preventDefault，否则触发浏览器后退（旧版踩坑）。
        if ((k === 'delete' || k === 'backspace') && hasSel && !editing && !field) {
          consume(e); call(opts.onDelete, el, e); return;
        }
      }

      // ── 4. 模型树 ──
      // 旧版：model_tree.js:762-778，仅 page-model 可见、且焦点不在输入控件时生效。
      if (page === 'model' && !field) {
        if ((k === 'delete' || k === 'del') && permits(opts, 'hasTreeSelection')) {
          consume(e); call(opts.onDelete, t, e); return;
        }
        if (m && k === 'c' && permits(opts, 'hasTreeSelection')) {
          consume(e); call(opts.onCopy, t, e); return;
        }
        if (m && k === 'v' && permits(opts, 'hasCopiedMeasures')) {
          consume(e); call(opts.onPaste, t, e); return;
        }
      }

      // ── 5. 模型页 ──
      // 旧版：model_funcs.js:5802-5861，Esc 取消 / Ctrl+S 保存或提交 / Alt+1 新建度量值。
      if (page === 'model') {
        formOpen = probeOpen(opts, 'isNewMeasureFormOpen', PROBES.form);
        overview = isFn(opts.isOverviewEditMode) && !!opts.isOverviewEditMode();
        if (k === 'escape') {
          if (formOpen) { consume(e); call(opts.onCancel, e, 'model-form'); return; }
          if (overview) { consume(e); call(opts.onCancel, e, 'overview-edit'); return; }
        }
        if (m && k === 's' && (overview || formOpen)) {
          consume(e); call(opts.onSave, t, overview ? 'overview' : 'new-measure', e); return;
        }
        if (e.altKey && (k === '1' || e.code === 'Digit1')) {
          consume(e); call(opts.onNewMeasure, e); return;
        }
      }

      // ── 6. 帮助页 ──
      // 旧版：help.js:101-121，/ 或 F1 聚焦搜索框并全选（输入态不拦截）。
      if (page === 'help' && !field && (k === '/' || k === 'f1')) {
        el = resolve(cfg.helpSearchSelector, ['help-search-input', 'helpQuery']);
        if (el || isFn(opts.onHelpSearch)) {
          consume(e);
          if (el) { try { el.focus(); if (isFn(el.select)) el.select(); } catch (_) { /* noop */ } }
          call(opts.onHelpSearch, el, e);
          return;
        }
      }
    }

    // 用 capture 阶段：与旧版 chat.js 的 addEventListener('keydown', fn, true) 一致，
    // 保证 @ 提及菜单在 React / 其它 textarea 处理器之前拿到按键。
    document.addEventListener('keydown', handler, true);

    function uninstall() {
      document.removeEventListener('keydown', handler, true);
      if (global[HANDLE_KEY] === handle) delete global[HANDLE_KEY];
    }

    var handle = {
      uninstall: uninstall,
      destroy: uninstall,
      config: cfg,
      handlers: opts
    };
    global[HANDLE_KEY] = handle;
    return handle;
  }

  global.NexusShortcuts = {
    install: install,
    uninstall: function () {
      var h = global[HANDLE_KEY];
      if (h && isFn(h.uninstall)) h.uninstall();
    },
    defaults: DEFAULTS,
    probes: PROBES
  };
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
