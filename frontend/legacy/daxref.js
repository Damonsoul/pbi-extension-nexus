/* Nexus · DAX 函数速查
 *
 * 还原旧版双栏结构：左栏分类（全部 + 各中文分组 + 新函数），右栏函数卡片。
 *
 * 卡片字段：name / isNew / group / params（签名）/ description / examples[]
 * 注意：**不展示 docs**（旧版也不展示，只放数据里备用）。
 *
 * 「试一试」显示条件（与旧版一致）：runnable !== false 且（含 EVALUATE 或有 tryit）。
 *
 * 纯逻辑（normalizeFunction / shouldShowTry / buildCats / filterFunctions）不碰 DOM，可单测。
 */
(function (global) {
  'use strict';

  /* ------------------------------ 纯逻辑 ------------------------------ */

  /** 取示例列表：优先 examples[]，回退单条 example。 */
  function examplesOf(f) {
    var out = [];
    var list = f && f.examples;
    if (Array.isArray(list)) {
      for (var i = 0; i < list.length; i++) {
        var ex = list[i];
        if (!ex) continue;
        var code = typeof ex === 'string' ? ex : ex.code;
        if (code == null || String(code).trim() === '') continue;
        out.push({
          code: String(code),
          tryit: typeof ex === 'object' && ex.tryit ? String(ex.tryit) : '',
          runnable: typeof ex === 'object' ? ex.runnable !== false : true,
        });
      }
    }
    if (!out.length && f && f.example != null && String(f.example).trim() !== '') {
      out.push({ code: String(f.example), tryit: '', runnable: true });
    }
    return out;
  }

  /** 归一化一个函数条目，补齐所有渲染所需字段。 */
  function normalizeFunction(f) {
    var src = f || {};
    return {
      name: String(src.name == null ? '' : src.name),
      group: String(src.group == null ? '' : src.group),
      params: String(src.params == null ? '' : src.params),
      description: String(src.description == null ? '' : src.description),
      isNew: src.isNew === true,
      examples: examplesOf(src),
    };
  }

  /** 「试一试」是否显示：可运行 且（含 EVALUATE 或有 tryit 链接）。 */
  function shouldShowTry(ex) {
    if (!ex) return false;
    var code = String(ex.code == null ? '' : ex.code);
    if (ex.runnable === false) return false;
    return /EVALUATE/i.test(code) || !!ex.tryit;
  }

  /**
   * 构建左栏分类项。
   * @param {{all:number,new:number,groups:Object}} counts 后端给的计数
   * @param {string} active 当前选中的 key
   * @returns {Array<{key,name,count,active}>}
   */
  function buildCats(counts, active) {
    var c = counts || {};
    var groups = c.groups || {};
    var out = [{ key: '__all__', name: '全部函数', count: Number(c.all) || 0 }];
    if (Number(c.new) > 0) {
      out.push({ key: '__new__', name: '新函数', count: Number(c.new) });
    }
    // 分组按名称排序，保证顺序稳定（后端用 BTreeMap，但前端不应依赖）
    Object.keys(groups).sort(function (a, b) {
      return a.localeCompare(b, 'zh-Hans-CN');
    }).forEach(function (name) {
      out.push({ key: name, name: name, count: Number(groups[name]) || 0 });
    });
    var act = active || '__all__';
    return out.map(function (item) {
      return { key: item.key, name: item.name, count: item.count, active: item.key === act };
    });
  }

  /** 按名称字母序排序，同名前缀时短名优先。 */
  function sortFunctions(list) {
    return (list || []).slice().sort(function (a, b) {
      var r = String(a.name).localeCompare(String(b.name), 'en', { sensitivity: 'base' });
      if (r !== 0) return r;
      return String(a.name).length - String(b.name).length;
    });
  }

  /* ------------------------------ DOM 层 ------------------------------ */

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

  function copyText(text) {
    if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
      return global.navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return false; });
    }
    return invokeCmd('util_copy_text', { text: text }).then(function (r) { return !!(r && r.success); }).catch(function () { return false; });
  }

  var state = {
    group: '__all__',
    query: '',
    counts: { all: 0, new: 0, groups: {} },
    functions: [],
    mounted: false,
    fetching: false,
  };

  function renderCats() {
    var box = $('daxRefCats');
    if (!box) return;
    var cats = buildCats(state.counts, state.group);
    box.innerHTML = cats.map(function (c) {
      return (
        '<button type="button" class="daxref-cat' + (c.active ? ' active' : '') +
        '" data-cat="' + esc(c.key) + '">' +
        '<span class="daxref-cat-name">' + esc(c.name) + '</span>' +
        '<span class="daxref-cat-count">' + c.count + '</span></button>'
      );
    }).join('');
    Array.prototype.forEach.call(box.querySelectorAll('[data-cat]'), function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.dataset.cat;
        if (key === state.group) return;
        state.group = key;
        renderCats();
        fetchList();
      });
    });
  }

  function cardHtml(raw) {
    var f = normalizeFunction(raw);
    var badgeNew = f.isNew ? '<span class="daxref-badge new">' + esc(t('daxref.badge.new')) + '</span>' : '';
    var badgeGroup = f.group ? '<span class="daxref-badge group">' + esc(f.group) + '</span>' : '';
    var sig = f.params ? '<div class="daxref-sig">' + esc(f.params) + '</div>' : '';
    var desc = f.description ? '<div class="daxref-desc">' + esc(f.description) + '</div>' : '';

    var exHtml = '';
    if (f.examples.length) {
      exHtml = f.examples.map(function (ex, i) {
        var label = f.examples.length > 1
          ? '<div class="daxref-ex-label">' + esc(t('daxref.example')) + ' ' + (i + 1) + '</div>'
          : '<div class="daxref-ex-label">' + esc(t('daxref.example')) + '</div>';
        var tryBtn = shouldShowTry(ex)
          ? '<button type="button" class="ghost small" data-try="' + esc(ex.code) + '">' + esc(t('daxref.try')) + '</button>'
          : '';
        return (
          label +
          '<div class="daxref-ex-actions">' + tryBtn +
          '<button type="button" class="ghost small" data-copy="' + esc(ex.code) + '">' + esc(t('daxref.copy')) + '</button></div>' +
          '<pre class="daxref-code">' + esc(ex.code) + '</pre>'
        );
      }).join('');
    }

    return (
      '<article class="daxref-card" data-fn="' + esc(f.name) + '">' +
      '<header class="daxref-card-head">' +
      '<code class="daxref-name">' + esc(f.name) + '</code>' + badgeNew + badgeGroup +
      '</header>' + sig + desc +
      (exHtml ? '<div class="daxref-ex">' + exHtml + '</div>' : '') +
      '</article>'
    );
  }

  function renderList() {
    var box = $('daxRefResults');
    var countEl = $('daxRefCount');
    if (countEl) countEl.textContent = String(state.functions.length);
    if (!box) return;
    if (!state.functions.length) {
      box.innerHTML = '<p class="muted daxref-empty">' + esc(t('daxref.nomatch')) + '</p>';
      return;
    }
    var list = sortFunctions(state.functions.map(normalizeFunction));
    box.innerHTML = list.map(cardHtml).join('');
    bindCardActions(box);
  }

  function bindCardActions(box) {
    Array.prototype.forEach.call(box.querySelectorAll('[data-copy]'), function (btn) {
      btn.addEventListener('click', function () {
        copyText(btn.dataset.copy).then(function (ok) {
          btn.textContent = ok ? t('daxref.copied') : t('daxref.copyfail');
          setTimeout(function () { btn.textContent = t('daxref.copy'); }, 1600);
        });
      });
    });
    Array.prototype.forEach.call(box.querySelectorAll('[data-try]'), function (btn) {
      btn.addEventListener('click', function () {
        // 「试一试」把示例塞进模型视图的 DAX 查询框，并切到该页
        if (global.NexusTryDax) {
          global.NexusTryDax(btn.dataset.try);
        } else if (global.document) {
          var input = global.document.getElementById('dax-query-input');
          if (input) input.value = btn.dataset.try;
          var nav = global.document.querySelector('[data-page="model"]');
          if (nav) nav.click();
        }
      });
    });
  }

  async function fetchList() {
    if (state.fetching) return;
    state.fetching = true;
    var box = $('daxRefResults');
    if (box) box.innerHTML = '<p class="muted daxref-empty">' + esc(t('daxref.loading')) + '</p>';
    try {
      var res = await invokeCmd('dax_list_functions', {
        group: state.group,
        query: state.query,
        limit: 600,
      });
      state.counts = res && res.counts ? res.counts : state.counts;
      state.functions = (res && res.functions) || [];
      renderCats();
      renderList();
      if (res && res.truncated) {
        var countEl = $('daxRefCount');
        if (countEl) countEl.textContent = String(res.returned) + ' / ' + String(res.total);
      }
    } catch (e) {
      if (box) box.innerHTML = '<p class="muted daxref-empty">' + esc(String(e && e.message || e)) + '</p>';
      if (global.NexusErrorDialog) global.NexusErrorDialog.show(e, { title: t('daxref.title') });
    } finally {
      state.fetching = false;
    }
  }

  /** 搜索防抖：输入时 220ms 后才请求，避免每个按键都打后端。 */
  var searchTimer = null;
  function onSearchInput(value) {
    state.query = String(value == null ? '' : value);
    clearTimeout(searchTimer);
    searchTimer = setTimeout(fetchList, 220);
  }

  function mount() {
    if (state.mounted) return;
    state.mounted = true;
    var input = $('daxRefQuery');
    if (input) {
      input.addEventListener('input', function () { onSearchInput(input.value); });
      input.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') { clearTimeout(searchTimer); fetchList(); }
      });
    }
    var clear = $('btnDaxRefClear');
    if (clear) {
      clear.addEventListener('click', function () {
        if (input) { input.value = ''; input.focus(); }
        state.query = '';
        clearTimeout(searchTimer);
        fetchList();
      });
    }
  }

  async function load() {
    mount();
    await fetchList();
  }

  global.NexusDaxRef = {
    mount: mount,
    load: load,
    state: state,
    // 纯逻辑导出（测试用）
    _examplesOf: examplesOf,
    _normalizeFunction: normalizeFunction,
    _shouldShowTry: shouldShowTry,
    _buildCats: buildCats,
    _sortFunctions: sortFunctions,
  };
})(typeof window !== 'undefined' ? window : globalThis);
