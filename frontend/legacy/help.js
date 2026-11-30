/* Nexus · 使用帮助页渲染
 *
 * 结构（还原旧版）：Hero 头 + 搜索 + 页内导航 + 5 个 section + FAQ 手风琴 + 页脚。
 * 内容来自 help_content.js（NexusHelpContent），过滤逻辑来自 NexusHelpLogic。
 *
 * 关键行为：
 * - 搜索过滤整页；某 section 内全部隐藏时整块隐藏（避免只剩空标题）。
 * - `/` 或 `F1` 在非输入态下聚焦搜索框。
 * - FAQ 手风琴手写，不依赖 Bootstrap。
 */
(function (global) {
  'use strict';

  function t(key, vars) {
    return global.I18n ? global.I18n.t(key, vars) : key;
  }

  function content() {
    return global.NexusHelpContent || {};
  }

  function logic() {
    return global.NexusHelpLogic || {};
  }

  function $(id) {
    return global.document ? global.document.getElementById(id) : null;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function keysHtml(keys) {
    return (keys || []).map(function (k) {
      return '<kbd class="help-kbd">' + esc(k) + '</kbd>';
    }).join('<span class="help-kbd-plus">+</span>');
  }

  /* ---------------------------- 各 section 渲染 ---------------------------- */

  function renderSteps(c) {
    return (c.steps || []).map(function (s, i) {
      return (
        '<div class="help-step" data-help-item="step" data-help-idx="' + i + '">' +
        '<span class="help-step-no">' + (i + 1) + '</span>' +
        '<h4>' + esc(s.title) + '</h4>' +
        '<p>' + esc(s.body) + '</p></div>'
      );
    }).join('');
  }

  function renderTasks(c) {
    return (c.tasks || []).map(function (x, i) {
      return (
        '<button type="button" class="help-tile" data-help-item="task" data-help-idx="' + i +
        '" data-goto-page="' + esc(x.page) + '">' +
        '<span class="help-tile-ico">' + esc(x.icon) + '</span>' +
        '<span class="help-tile-text"><strong>' + esc(x.title) + '</strong>' +
        '<span>' + esc(x.body) + '</span></span></button>'
      );
    }).join('');
  }

  function renderKeys(c) {
    return (c.keyGroups || []).map(function (g, gi) {
      var rows = (g.rows || []).map(function (r, ri) {
        return (
          '<div class="help-keyrow" data-help-item="keyrow" data-help-g="' + gi + '" data-help-idx="' + ri + '">' +
          '<span class="help-keydesc">' + esc(r.desc) + '</span>' +
          '<span class="help-keys">' + keysHtml(r.keys) + '</span></div>'
        );
      }).join('');
      return (
        '<div class="help-keycard" data-help-item="keygroup" data-help-idx="' + gi + '">' +
        '<div class="help-keycard-head"><span class="help-ico">' + esc(g.icon) + '</span>' +
        '<strong>' + esc(g.title) + '</strong></div>' + rows + '</div>'
      );
    }).join('');
  }

  function renderMap(c) {
    return (c.mapRows || []).map(function (m, i) {
      return (
        '<div class="help-map-row" data-help-item="map" data-help-idx="' + i + '">' +
        '<span class="help-ico">' + esc(m.icon) + '</span>' +
        '<span class="help-map-name">' + esc(m.name) + '</span>' +
        '<span class="help-map-desc">' + esc(m.desc) + '</span>' +
        '<button type="button" class="ghost small" data-goto-page="' + esc(m.page) + '">' +
        esc(t('help.goto')) + '</button></div>'
      );
    }).join('');
  }

  function renderFaq(c) {
    return (c.faqs || []).map(function (f, i) {
      return (
        '<div class="help-faq-item" data-help-item="faq" data-help-idx="' + i + '">' +
        '<button type="button" class="help-faq-q" aria-expanded="false">' +
        '<span>' + esc(f.q) + '</span><span class="help-faq-caret">›</span></button>' +
        '<div class="help-faq-a" hidden>' + esc(f.a) + '</div></div>'
      );
    }).join('');
  }

  /* ---------------------------- 页面骨架 ---------------------------- */

  function buildSkeleton() {
    var c = content();
    var hero = c.hero || {};
    var stats = (hero.stats || []).map(function (s) {
      return '<span class="help-stat"><strong>' + esc(s.value) + '</strong>' + esc(s.label) + '</span>';
    }).join('');

    return (
      '<div class="help-page">' +
      '<header class="help-hero">' +
      '<div class="help-hero-text"><h3>' + esc(hero.title || '') + '</h3>' +
      '<p class="muted">' + esc(hero.subtitle || '') + '</p></div>' +
      '<div class="help-stats">' + stats + '</div></header>' +

      '<div class="help-toolbar">' +
      '<input id="helpSearch" data-i18n-ph="help.search.ph" placeholder="' + esc(c.searchPlaceholder || '') + '" autocomplete="off" />' +
      '<kbd class="help-kbd">/</kbd></div>' +

      '<nav class="help-nav" id="helpNav">' +
      (c.nav || []).map(function (n, i) {
        return '<button type="button" class="help-nav-item' + (i === 0 ? ' active' : '') +
          '" data-target="' + esc(n.key) + '">' + esc(n.label) + '</button>';
      }).join('') + '</nav>' +

      '<div class="help-content" id="helpContent">' +
      section('help-start', c.sections.start, '<div class="help-steps">' + renderSteps(c) + '</div>') +
      section('help-tasks', c.sections.tasks, '<div class="help-tiles">' + renderTasks(c) + '</div>') +
      section('help-keys', c.sections.keys, '<div class="help-keys">' + renderKeys(c) + '</div>') +
      section('help-map', c.sections.map, '<div class="help-map">' + renderMap(c) + '</div>') +
      section('help-faq', c.sections.faq, '<div class="help-faq">' + renderFaq(c) + '</div>') +
      '<div class="help-empty" id="helpEmpty" hidden>' + esc(c.empty || '') + '</div>' +
      '</div>' +

      '<footer class="help-foot">' + esc(c.footer || '') +
      '<span class="help-foot-hint">' + esc(c.footerHint || '') + '</span></footer>' +
      '</div>'
    );
  }

  function section(id, meta, body) {
    var m = meta || {};
    return (
      '<section class="help-block" id="' + id + '">' +
      '<div class="help-block-head"><h4>' + esc(m.title || '') + '</h4>' +
      '<span class="help-hint">' + esc(m.hint || '') + '</span></div>' + body + '</section>'
    );
  }

  /* ---------------------------- 交互 ---------------------------- */

  var state = { query: '', mounted: false };

  function applyFilter() {
    if (!global.document) return;
    var res = logic().filterContent ? logic().filterContent(content(), state.query) : null;
    if (!res) return;

    var keep = {
      step: res.steps,
      task: res.tasks,
      map: res.mapRows,
      faq: res.faqs,
    };

    Array.prototype.forEach.call(global.document.querySelectorAll('[data-help-item]'), function (el) {
      var kind = el.dataset.helpItem;
      var idx = Number(el.dataset.helpIdx);
      var visible = true;
      if (kind === 'keyrow') {
        var gi = Number(el.dataset.helpG);
        visible = (res.keyRows[gi] || []).indexOf(idx) !== -1;
      } else if (kind === 'keygroup') {
        visible = res.keyGroups.indexOf(idx) !== -1;
      } else if (keep[kind]) {
        visible = keep[kind].indexOf(idx) !== -1;
      }
      el.hidden = !visible;
    });

    // section 级：整块无命中则隐藏
    var map = {
      'help-start': res.activeSections.start,
      'help-tasks': res.activeSections.tasks,
      'help-keys': res.activeSections.keys,
      'help-map': res.activeSections.map,
      'help-faq': res.activeSections.faq,
    };
    Object.keys(map).forEach(function (id) {
      var el = $(id);
      if (el) el.hidden = !map[id];
    });

    var empty = $('helpEmpty');
    if (empty) empty.hidden = !res.empty;
  }

  function jumpTo(id) {
    var el = $(id);
    if (el && el.scrollIntoView) {
      try { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      catch (_) { el.scrollIntoView(); }
    }
    Array.prototype.forEach.call(
      global.document.querySelectorAll('.help-nav-item'),
      function (btn) { btn.classList.toggle('active', btn.dataset.target === id); }
    );
  }

  function bindNavDelegation(root) {
    // 用事件委托，新增内容也自动生效
    root.addEventListener('click', function (ev) {
      var navBtn = ev.target.closest && ev.target.closest('.help-nav-item');
      if (navBtn) { jumpTo(navBtn.dataset.target); return; }

      var faqBtn = ev.target.closest && ev.target.closest('.help-faq-q');
      if (faqBtn) {
        var item = faqBtn.parentElement;
        var ans = item.querySelector('.help-faq-a');
        var open = faqBtn.getAttribute('aria-expanded') === 'true';
        faqBtn.setAttribute('aria-expanded', open ? 'false' : 'true');
        if (ans) ans.hidden = open;
        item.classList.toggle('open', !open);
        return;
      }

      var goBtn = ev.target.closest && ev.target.closest('[data-goto-page]');
      if (goBtn) {
        var page = goBtn.dataset.gotoPage;
        var target = global.document.querySelector('.nav-item[data-page="' + page + '"]');
        if (target) target.click();
      }
    });
  }

  function onGlobalKey(ev) {
    var page = $('page-help');
    if (!page || page.classList.contains('hidden')) return;
    var tag = (ev.target && ev.target.tagName) || '';
    var typing = tag === 'INPUT' || tag === 'TEXTAREA' || (ev.target && ev.target.isContentEditable);
    if (typing) return;
    if (ev.key === '/' || ev.key === 'F1') {
      var input = $('helpSearch');
      if (input) {
        ev.preventDefault();
        input.focus();
        input.select();
      }
    }
  }

  /* ---------------------------- 挂载 ---------------------------- */

  function mount() {
    if (state.mounted || !global.document) return;
    var host = $('page-help');
    if (!host) return;
    state.mounted = true;

    host.innerHTML = buildSkeleton();

    var root = host.querySelector('.help-page');
    if (root) bindNavDelegation(root);

    var input = $('helpSearch');
    if (input) {
      input.addEventListener('input', function () {
        state.query = input.value;
        applyFilter();
      });
    }

    global.document.addEventListener('keydown', onGlobalKey);
    applyFilter();
  }

  function load() {
    mount();
    applyFilter();
  }

  global.NexusHelpPage = {
    mount: mount,
    load: load,
    state: state,
    _applyFilter: applyFilter,
    _jumpTo: jumpTo,
    _buildSkeleton: buildSkeleton,
  };
})(typeof window !== 'undefined' ? window : globalThis);
