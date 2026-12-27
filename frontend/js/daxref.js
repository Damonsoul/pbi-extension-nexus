/*
 * DAX function reference: searchable categories and localized examples.
 * Data comes from the Rust backend so the UI follows the current language.
 */
(function () {
  let ready = false;
  const state = { group: '__all__', search: '' };

  function escapeHtml(s) {
    return (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function escapeAttr(s) {
    return (s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  let lib = [];
  let meta = [];
  let counts = null;

  function getLib() { return lib; }
  function getMeta() { return meta; }
  function lang() {
    // I18n is exported by nexus-i18n.js; fall back to document.lang for
    // environments where that module has not initialized yet.
    var current = (window.I18n && (window.I18n.lang || (window.I18n.getLang && window.I18n.getLang())))
      || document.documentElement.lang;
    return current === 'en' || current === 'en-US' ? 'en' : 'zh-CN';
  }

  function groupCount(key) {
    if (key === '__new__') return counts ? counts.new : lib.filter(f => f.isNew).length;
    if (counts && counts.groups) return counts.groups[key] || 0;
    // Fallback: backend sends localized group names on functions; count those.
    return lib.filter(f => f.group === key || EN_GROUP[key] === f.group).length;
  }
  // English labels for the Chinese group keys (mirror of the backend map).
  const EN_GROUP = {
    '聚合函数': 'Aggregation', '日期和时间函数': 'Date and Time', '筛选器函数': 'Filter',
    '财务函数': 'Financial', 'INFO 函数': 'INFO', '信息函数': 'Information',
    '逻辑函数': 'Logical', '数学和三角函数': 'Math and Trig', '其他函数': 'Other',
    '父函数和子函数': 'Parent and Child', '关系函数': 'Relationship',
    '统计函数': 'Statistical', '表操作函数': 'Table Manipulation',
    '文本函数': 'Text', '时间智能函数': 'Time Intelligence',
  };

  function catItem(key, name, count, active) {
    const badge = active
      ? '<span class="badge bg-light text-dark rounded-pill">' + count + '</span>'
      : '<span class="badge bg-primary rounded-pill">' + count + '</span>';
    return '<a href="javascript:void(0)" data-cat="' + key + '" ' +
      'class="list-group-item list-group-item-action d-flex justify-content-between align-items-center ' +
      (active ? 'active' : '') + '">' +
      '<span>' + escapeHtml(name) + '</span>' + badge + '</a>';
  }

  function buildCats() {
    const meta = getMeta();
    const container = document.getElementById('daxref-cats');
    if (!container) return;
    let html = catItem('__all__', 'All functions', getLib().length, state.group === '__all__');
    meta.forEach(function (c) {
      if (c.key === '__new__' && groupCount('__new__') === 0) return;
      html += catItem(c.key, c.name, groupCount(c.key), state.group === c.key);
    });
    container.innerHTML = html;
    container.querySelectorAll('[data-cat]').forEach(function (el) {
      el.addEventListener('click', function () {
        state.group = el.getAttribute('data-cat');
        fetchList().catch(function () {});
      });
    });
  }

  function t(text) {
    return (typeof window.nexusT === 'function') ? window.nexusT(text) : text;
  }

  function cardHtml(f) {
    const newBadge = f.isNew ? '<span class="badge bg-success ms-1">' + escapeHtml(t('New')) + '</span>' : '';
    // 示例：优先使用多示例数组 f.examples，否则回退单示例 f.example
    const examples = (f.examples && f.examples.length)
      ? f.examples
      : (f.example ? [{ code: f.example, tryit: f.tryit, runnable: f.runnable }] : []);
    let example = '';
    if (examples.length) {
      example = '<div class="mt-2"><span class="small text-muted fw-bold">' + escapeHtml(t('Usage examples')) + '</span>';
      examples.forEach(function (ex, idx) {
        const code = ex.code || '';
        const exampleText = (typeof window.formatDaxExample === 'function')
          ? window.formatDaxExample(code) : code;
        // 仅当示例含 EVALUATE（可直接在 DAX 查询页运行的查询）或带 dax.guide 试用链接时才提供「试一试」。
        // runnable 显式为 false 的示例（需模型关系 / 特定存储模式 / 引擎版本等上下文）不显示按钮，仅保留示例文字。
        const showTry = (ex.runnable !== false) && (/EVALUATE/i.test(code) || !!ex.tryit);
        const tryBtn = showTry
          ? '<button class="btn btn-outline-secondary py-0 px-2" data-try-code="' + escapeAttr(code) + '" ' +
            'title="' + escapeAttr(t('Try this example on the DAX query page')) + '">' +
            '<i class="bi bi-play-fill"></i> ' + escapeHtml(t('Try it')) + '</button>'
          : '';
        example += '<div class="mt-2">' +
          (examples.length > 1 ? escapeHtml(t('Example')) + ' ' + (idx + 1) + '</div>' : '') +
          '<div class="d-flex justify-content-end mb-1">' +
            '<div class="btn-group btn-group-sm">' + tryBtn +
              '<button class="btn btn-outline-secondary py-0 px-2" data-copy="' + escapeAttr(code) + '">' +
                '<i class="bi bi-clipboard"></i> ' + escapeHtml(t('Copy')) + '</button>' +
            '</div>' +
          '</div>' +
          '<pre class="bg-light border rounded p-2 mb-0 dax-hl-light" style="white-space:pre-wrap;font-size:0.85rem;overflow-x:auto;">' +
            ((typeof window.tokenizeDax === 'function') ? window.tokenizeDax(exampleText) : escapeHtml(exampleText)) + '</pre>' +
        '</div>';
      });
      example += '</div>';
    }
    return '<div class="card mb-3 shadow-sm">' +
      '<div class="card-body py-3">' +
        '<div class="d-flex justify-content-between align-items-start">' +
          '<div>' +
            '<code class="fs-6 fw-bold text-primary">' + escapeHtml(f.name) + '</code>' + newBadge +
            ' <span class="badge bg-info text-dark ms-1">' + escapeHtml(f.group) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="mt-1"><code class="text-secondary small">' + escapeHtml(f.params) + '</code></div>' +
        '<div class="mt-1 small">' + escapeHtml(f.description) + '</div>' +
        example +
      '</div></div>';
  }

  function renderList() {
    const lib = getLib();
    const q = (state.search || '').trim().toLowerCase();
    let list = lib;
    if (state.group !== '__all__') {
      // state.group is the category key (Chinese group name or __new__).
      // In English mode backend-localized functions carry English group names,
      // so match either the key or its English label; the backend already
      // pre-filtered this group, this only re-filters the client copy.
      list = state.group === '__new__'
        ? list.filter(f => f.isNew)
        : list.filter(f => f.group === state.group || f.group === EN_GROUP[state.group]);
    }
    if (q) {
      list = list.filter(function (f) {
        return f.name.toLowerCase().indexOf(q) !== -1 || (f.description || '').toLowerCase().indexOf(q) !== -1;
      });
    }
    list = list.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });

    const countEl = document.getElementById('daxref-count');
    if (countEl) countEl.textContent = list.length;
    const container = document.getElementById('daxref-list');
    if (!container) return;
    if (!list.length) {
      container.innerHTML = '<div class="text-muted">' + escapeHtml(t('No matching functions.')) + '</div>';
      return;
    }
    container.innerHTML = list.map(cardHtml).join('');
    container.querySelectorAll('[data-try-code]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const code = btn.getAttribute('data-try-code');
        if (typeof tryDaxExample === 'function') tryDaxExample(code);
      });
    });
    container.querySelectorAll('[data-copy]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const text = btn.getAttribute('data-copy');
        const done = function () {
          const old = btn.innerHTML;
          btn.innerHTML = '<i class="bi bi-check2"></i> Copied';
          setTimeout(function () { btn.innerHTML = old; }, 1200);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
        } else {
          fallbackCopy(text); done();
        }
      });
    });
  }

  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
  }

  async function fetchList() {
    const res = await window.appBridge.api.dax_list_functions({
      group: state.group,
      query: state.search,
      limit: 600,
      lang: lang(),
    });
    // bridge unwraps value; tolerate both raw and wrapped shapes.
    const data = res && res.success !== undefined ? res : (res && res.data ? res.data : res);
    if (data && Array.isArray(data.functions)) lib = data.functions;
    if (data && data.counts) counts = data.counts;
    if (data && Array.isArray(data.categories)) meta = data.categories;
    else if (data && data.counts && data.counts.groups) {
      meta = Object.keys(data.counts.groups).map(k => ({ key: k, name: k }));
    }
    buildCats();
    renderList();
  }

  function init() {
    if (ready) return;
    ready = true;
    fetchList().catch(function (e) {
      console.error('DAX reference load failed', e);
    });
    const search = document.getElementById('daxref-search');
    const clear = document.getElementById('daxref-clear');
    // 语言切换后应立即重新取数：示例/分组来自后端本地化，不是 DOM 文本。
    window.addEventListener('nexus:langchange', function () {
      fetchList().catch(function () {});
    });
    if (search) {
      search.addEventListener('input', function () {
        state.search = search.value;
        fetchList().catch(function () {});
      });
    }
    if (clear) {
      clear.addEventListener('click', function () {
        if (search) search.value = '';
        state.search = '';
        fetchList().catch(function () {});
        if (search) search.focus();
      });
    }
  }

  // 数据由前面的 dax_functions.js 同步加载，这里直接初始化。
  if (document.readyState !== 'loading') init();
  else document.addEventListener('DOMContentLoaded', init);

  window.initDaxRef = init;
})();
