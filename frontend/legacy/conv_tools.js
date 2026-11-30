/* Nexus · 会话记录 与 工具权限
 *
 * 两页共用「分组勾选 + 计数」的交互模式，放同一文件避免碎片化。
 *
 * 会话记录：列表 + 搜索 + 重命名 + 删除 + 打开（跳到聊天页）
 * 工具权限：按分组列出工具，勾选后保存到 config.allowed_tools
 *
 * 纯逻辑（sortConversations / filterConversations / groupTools / countSelected）
 * 不碰 DOM，可单测。
 */
(function (global) {
  'use strict';

  /* ============================ 纯逻辑 ============================ */

  /** 会话按 updated_at 倒序（新的在前），缺失时间排后。 */
  function sortConversations(list) {
    return (list || []).slice().sort(function (a, b) {
      var ta = Number(a && a.updated_at) || 0;
      var tb = Number(b && b.updated_at) || 0;
      return tb - ta;
    });
  }

  /** 关键词过滤：匹配标题或 id，大小写不敏感。 */
  function filterConversations(list, query) {
    var q = String(query == null ? '' : query).trim().toLowerCase();
    if (!q) return sortConversations(list);
    return sortConversations(
      (list || []).filter(function (c) {
        var title = String((c && c.title) || '').toLowerCase();
        var id = String((c && c.id) || '').toLowerCase();
        return title.indexOf(q) !== -1 || id.indexOf(q) !== -1;
      })
    );
  }

  /**
   * 工具分组归一化。兼容两种后端形态：
   *   ① 已分组：{ groups: [{ name, tools: [{ name, doc }] }] }
   *   ② 扁平：  { tools: [{ name, description, group? }] }
   * 统一输出 [{ name, tools: [{ name, description, optional }] }]。
   */
  function groupTools(registry) {
    var reg = registry || {};
    var out = [];

    if (Array.isArray(reg.groups) && reg.groups.length) {
      reg.groups.forEach(function (g) {
        var name = String((g && g.name) || '其他');
        var tools = ((g && g.tools) || []).map(function (tool) {
          return {
            name: String((tool && tool.name) || ''),
            // 后端用 doc 字段；兼容 description
            description: String((tool && (tool.doc || tool.description)) || ''),
            optional: tool && tool.optional === true,
          };
        }).filter(function (tool) { return !!tool.name; });
        if (tools.length) out.push({ name: name, tools: tools });
      });
      return out;
    }

    var tools = reg.tools || [];
    var map = {};
    var order = [];
    tools.forEach(function (tool) {
      var name = String((tool && tool.name) || '');
      if (!name) return;
      var g = String(tool.group || '其他');
      if (!map[g]) {
        map[g] = [];
        order.push(g);
      }
      map[g].push({
        name: name,
        description: String(tool.doc || tool.description || ''),
        optional: tool.optional === true,
      });
    });
    order.sort(function (a, b) {
      if (a === '核心') return -1;
      if (b === '核心') return 1;
      return a.localeCompare(b, 'zh-Hans-CN');
    });
    return order.map(function (name) { return { name: name, tools: map[name] }; });
  }

  /** 统计已选数量与总数，供「已选 N / M」展示。 */
  function countSelected(groups, selected) {
    var set = {};
    (selected || []).forEach(function (n) { set[n] = true; });
    var total = 0;
    var picked = 0;
    (groups || []).forEach(function (g) {
      (g.tools || []).forEach(function (tool) {
        total += 1;
        if (set[tool.name]) picked += 1;
      });
    });
    return { picked: picked, total: total };
  }

  /* ============================ 通用 ============================ */

  function t(key, vars) {
    return global.I18n ? global.I18n.t(key, vars) : key;
  }

  function invokeCmd(cmd, args) {
    var IN = global.__TAURI_INTERNALS__ || {};
    if (!IN.invoke) return Promise.reject(new Error('tauri unavailable'));
    return IN.invoke(cmd, args || {});
  }

  function $(id) {
    return global.document ? global.document.getElementById(id) : null;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtTime(ts) {
    var n = Number(ts);
    if (!n) return '';
    try {
      var d = new Date(n < 1e12 ? n * 1000 : n);
      if (isNaN(d.getTime())) return '';
      var pad = function (x) { return (x < 10 ? '0' : '') + x; };
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
        ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    } catch (_) {
      return '';
    }
  }

  /* ============================ 会话记录 ============================ */

  var convState = { list: [], query: '', mounted: false, editingId: '' };

  function renderConvList() {
    var box = $('convList');
    if (!box) return;
    var items = filterConversations(convState.list, convState.query);
    if (!items.length) {
      box.innerHTML = '<p class="muted conv-empty">' +
        esc(convState.query ? t('conv.nomatch') : t('conv.empty')) + '</p>';
      return;
    }
    box.innerHTML = items.map(function (c) {
      var id = esc(c.id);
      var isEditing = convState.editingId === c.id;
      var titleHtml = isEditing
        ? '<input class="conv-rename" data-rename-for="' + id + '" value="' + esc(c.title || '') + '" />'
        : '<span class="conv-title">' + esc(c.title || t('conv.untitled')) + '</span>';
      return (
        '<div class="conv-row" data-conv-id="' + id + '">' +
        '<div class="conv-main">' + titleHtml +
        '<span class="conv-meta">' + esc(fmtTime(c.updated_at)) +
        (c.turns ? ' · ' + Number(c.turns) + ' ' + esc(t('conv.turns')) : '') + '</span></div>' +
        '<div class="conv-actions">' +
        (isEditing
          ? '<button type="button" class="ghost small" data-conv-act="save">' + esc(t('conv.save')) + '</button>' +
            '<button type="button" class="ghost small" data-conv-act="cancel">' + esc(t('conv.cancel')) + '</button>'
          : '<button type="button" class="ghost small" data-conv-act="open">' + esc(t('conv.open')) + '</button>' +
            '<button type="button" class="ghost small" data-conv-act="rename">' + esc(t('conv.rename')) + '</button>' +
            '<button type="button" class="ghost small danger" data-conv-act="delete">' + esc(t('conv.delete')) + '</button>') +
        '</div></div>'
      );
    }).join('');
  }

  async function reloadConversations() {
    try {
      var list = await invokeCmd('conv_list');
      convState.list = Array.isArray(list) ? list : [];
      renderConvList();
    } catch (e) {
      var box = $('convList');
      if (box) box.innerHTML = '<p class="muted conv-empty">' + esc(String(e && e.message || e)) + '</p>';
      if (global.NexusErrorDialog) global.NexusErrorDialog.show(e, { title: t('conv.pageTitle') });
    }
  }

  async function handleConvAction(act, id, row) {
    if (act === 'open') {
      // 跳到聊天页并载入该会话
      if (global.NexusChatOpenConversation) {
        global.NexusChatOpenConversation(id);
      } else {
        var sel = $('convSelect');
        if (sel) {
          sel.value = id;
          sel.dispatchEvent(new global.Event('change', { bubbles: true }));
        }
        var nav = global.document.querySelector('.nav-item[data-page="chat"]');
        if (nav) nav.click();
      }
      return;
    }
    if (act === 'rename') {
      convState.editingId = id;
      renderConvList();
      var input = global.document.querySelector('[data-rename-for="' + id + '"]');
      if (input) { input.focus(); input.select(); }
      return;
    }
    if (act === 'cancel') {
      convState.editingId = '';
      renderConvList();
      return;
    }
    if (act === 'save') {
      var el = global.document.querySelector('[data-rename-for="' + id + '"]');
      var title = el ? String(el.value || '').trim() : '';
      if (!title) { convState.editingId = ''; renderConvList(); return; }
      try {
        await invokeCmd('conv_rename', { id: id, title: title });
        convState.editingId = '';
        await reloadConversations();
      } catch (e) {
        if (global.NexusErrorDialog) global.NexusErrorDialog.show(e, { title: t('conv.rename') });
      }
      return;
    }
    if (act === 'delete') {
      var ok = global.confirm ? global.confirm(t('conv.confirmDelete')) : true;
      if (!ok) return;
      try {
        await invokeCmd('conv_delete', { id: id });
        await reloadConversations();
      } catch (e) {
        if (global.NexusErrorDialog) global.NexusErrorDialog.show(e, { title: t('conv.delete') });
      }
    }
  }

  function mountConversations() {
    if (convState.mounted || !global.document) return;
    var page = $('page-conversations');
    if (!page) return;
    convState.mounted = true;

    // 页面骨架（由 JS 建，避免 HTML 里堆静态结构）
    page.innerHTML =
      '<div class="conv-page">' +
      '<div class="conv-toolbar">' +
      '<input id="convSearch" data-i18n-ph="conv.search.ph" placeholder="搜索会话标题…" autocomplete="off" />' +
      '<button id="btnConvNew" class="primary-btn" data-i18n="conv.new">新建会话</button>' +
      '<button id="btnConvReload" class="ghost small" data-i18n-title="action.reload" title="刷新">⟳</button>' +
      '</div>' +
      '<div class="conv-list" id="convList"></div>' +
      '</div>';

    $('btnConvNew').addEventListener('click', async function () {
      try {
        var id = await invokeCmd('conv_new', {});
        await reloadConversations();
        if (id && global.NexusChatOpenConversation) global.NexusChatOpenConversation(id);
      } catch (e) {
        if (global.NexusErrorDialog) global.NexusErrorDialog.show(e, { title: t('conv.new') });
      }
    });
    $('btnConvReload').addEventListener('click', reloadConversations);
    $('convSearch').addEventListener('input', function (ev) {
      convState.query = ev.target.value;
      renderConvList();
    });

    page.addEventListener('click', function (ev) {
      var btn = ev.target.closest && ev.target.closest('[data-conv-act]');
      if (!btn) return;
      var row = btn.closest('.conv-row');
      var id = row && row.dataset.convId;
      if (!id) return;
      handleConvAction(btn.dataset.convAct, id, row);
    });
    page.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && ev.target && ev.target.dataset && ev.target.dataset.renameFor) {
        handleConvAction('save', ev.target.dataset.renameFor, null);
      } else if (ev.key === 'Escape' && ev.target && ev.target.dataset && ev.target.dataset.renameFor) {
        handleConvAction('cancel', ev.target.dataset.renameFor, null);
      }
    });
  }

  async function loadConversations() {
    mountConversations();
    await reloadConversations();
  }

  /* ============================ 工具权限 ============================ */

  var toolState = { groups: [], selected: [], mounted: false };

  function renderToolGroups() {
    var box = $('toolGroups');
    if (!box) return;
    if (!toolState.groups.length) {
      box.innerHTML = '<p class="muted">' + esc(t('tools.empty')) + '</p>';
      return;
    }
    var selectedSet = {};
    toolState.selected.forEach(function (n) { selectedSet[n] = true; });

    box.innerHTML = toolState.groups.map(function (g) {
      var rows = g.tools.map(function (tool) {
        var checked = selectedSet[tool.name] ? ' checked' : '';
        return (
          '<label class="tool-row">' +
          '<input type="checkbox" data-tool-name="' + esc(tool.name) + '"' + checked + ' />' +
          '<span class="tool-info"><code class="tool-name">' + esc(tool.name) + '</code>' +
          (tool.optional ? '<span class="tool-tag">' + esc(t('tools.optional')) + '</span>' : '') +
          '<span class="tool-desc">' + esc(tool.description) + '</span></span></label>'
        );
      }).join('');
      return (
        '<div class="tool-group">' +
        '<div class="tool-group-head"><strong>' + esc(g.name) + '</strong>' +
        '<button type="button" class="ghost small" data-tool-toggle="' + esc(g.name) + '">' +
        esc(t('tools.toggle')) + '</button></div>' + rows + '</div>'
      );
    }).join('');

    updateToolCount();
  }

  function updateToolCount() {
    var el = $('toolCount');
    if (!el) return;
    var c = countSelected(toolState.groups, toolState.selected);
    el.textContent = c.picked + ' / ' + c.total;
  }

  function collectSelected() {
    var names = [];
    Array.prototype.forEach.call(
      global.document.querySelectorAll('[data-tool-name]'),
      function (cb) { if (cb.checked) names.push(cb.dataset.toolName); }
    );
    return names;
  }

  function mountTools() {
    if (toolState.mounted || !global.document) return;
    var page = $('page-tools');
    if (!page) return;
    toolState.mounted = true;

    page.innerHTML =
      '<div class="panel">' +
      '<div class="row between"><h3 data-i18n="tools.title">工具权限</h3>' +
      '<span class="tool-count" id="toolCount">0 / 0</span></div>' +
      '<p class="muted" data-i18n="tools.desc">勾选允许 AI 在对话中使用的工具；启用后聊天将走 OpenAI function-calling 多轮调度。</p>' +
      '<div class="tool-groups" id="toolGroups"></div>' +
      '<div class="row end"><button id="btnToolSave" class="primary-btn" data-i18n="tools.save">保存权限</button></div>' +
      '</div>';

    page.addEventListener('change', function (ev) {
      if (ev.target && ev.target.dataset && ev.target.dataset.toolName) {
        toolState.selected = collectSelected();
        updateToolCount();
      }
    });
    page.addEventListener('click', function (ev) {
      var btn = ev.target.closest && ev.target.closest('[data-tool-toggle]');
      if (!btn) return;
      var group = btn.dataset.toolToggle;
      var g = toolState.groups.filter(function (x) { return x.name === group; })[0];
      if (!g) return;
      var boxes = Array.prototype.slice.call(
        global.document.querySelectorAll('[data-tool-name]')
      ).filter(function (cb) {
        return g.tools.some(function (x) { return x.name === cb.dataset.toolName; });
      });
      var allOn = boxes.every(function (cb) { return cb.checked; });
      boxes.forEach(function (cb) { cb.checked = !allOn; });
      toolState.selected = collectSelected();
      updateToolCount();
    });
    $('btnToolSave').addEventListener('click', async function () {
      try {
        await invokeCmd('tool_registry_save', { allowed: collectSelected() });
        toolState.selected = collectSelected();
        if (global.toast) global.toast(t('tools.saved'));
      } catch (e) {
        if (global.NexusErrorDialog) global.NexusErrorDialog.show(e, { title: t('tools.save') });
      }
    });
  }

  async function loadTools() {
    mountTools();
    try {
      var reg = await invokeCmd('tool_registry_get');
      toolState.groups = groupTools(reg);
      // 已选：后端返回的 allowed；兼容没有该字段时用「全部已启用」
      var allowed = (reg && reg.allowed) || [];
      toolState.selected = Array.isArray(allowed) && allowed.length
        ? allowed
        : (reg && reg.tools || []).filter(function (x) { return x && x.enabled !== false; })
            .map(function (x) { return x.name; });
      renderToolGroups();
    } catch (e) {
      var box = $('toolGroups');
      if (box) box.innerHTML = '<p class="muted">' + esc(String(e && e.message || e)) + '</p>';
      if (global.NexusErrorDialog) global.NexusErrorDialog.show(e, { title: t('tools.title') });
    }
  }

  global.NexusConvTools = {
    loadConversations: loadConversations,
    loadTools: loadTools,
    convState: convState,
    toolState: toolState,
    // 纯逻辑导出
    _sortConversations: sortConversations,
    _filterConversations: filterConversations,
    _groupTools: groupTools,
    _countSelected: countSelected,
    _fmtTime: fmtTime,
  };
})(typeof window !== 'undefined' ? window : globalThis);
