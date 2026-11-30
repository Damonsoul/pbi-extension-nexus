/* Nexus · 案例看板
 *
 * 还原旧版结构：顶部 intro 提示条 + tab 条 + 单例 iframe。
 * 注意：**不是卡片网格**——切 tab 只改同一个 iframe 的 src。
 *
 * 数据 shape（来自 remote_dashboard）：
 *   { intro: string, dashboards: [{ id, name, url, updated_at }] }
 * 已读状态（来自 remote_dashboard_status）：{ [id]: number|string }
 *
 * 纯逻辑（buildTabs / isUnread / normalizeDashboards）不依赖 DOM，可在 node 下直接测。
 */
(function (global) {
  'use strict';

  /* ------------------------------ 纯逻辑 ------------------------------ */

  /** 归一化看板列表：过滤掉没有 url 的项，补齐字段类型。 */
  function normalizeDashboards(raw) {
    var list = Array.isArray(raw) ? raw : [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var d = list[i] || {};
      var url = String(d.url == null ? '' : d.url).trim();
      if (!url) continue;
      out.push({
        id: String(d.id == null ? ('dash-' + i) : d.id),
        name: String(d.name == null || d.name === '' ? ('看板 ' + (out.length + 1)) : d.name),
        url: url,
        updated_at: String(d.updated_at == null ? '' : d.updated_at),
      });
    }
    return out;
  }

  /**
   * 是否未读：比较 updated_at 与已读时间戳。
   * 旧版用字符串比较（ISO-8601 字典序等于时间序），这里保持一致；
   * 无 updated_at 视为已读（避免永远挂红点）。
   */
  function isUnread(item, status) {
    if (!item || !item.updated_at) return false;
    var seen = status && status[item.id];
    if (seen === undefined || seen === null || seen === '') return true;
    return String(item.updated_at) > String(seen);
  }

  /** 生成 tab 描述数据（不碰 DOM，便于测试）。DOM id 用下标，避免 JSON id 重复导致冲突。 */
  function buildTabs(dashboards, status) {
    return normalizeDashboards(dashboards).map(function (d, idx) {
      return {
        index: idx,
        domId: 'dash-tab-' + idx,
        id: d.id,
        name: d.name,
        url: d.url,
        updated_at: d.updated_at,
        unread: isUnread(d, status),
      };
    });
  }

  /** 从数据里挑出默认激活的下标：优先第一个未读，否则 0。空列表返回 -1。 */
  function pickInitialIndex(tabs) {
    if (!tabs || !tabs.length) return -1;
    for (var i = 0; i < tabs.length; i++) {
      if (tabs[i].unread) return i;
    }
    return 0;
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

  var state = {
    tabs: [],
    activeIndex: -1,
    status: {},
    mounted: false,
    loading: false,   // iframe 是否仍在加载（控制 loader 显隐）
    fetching: false,  // 是否正在拉取看板数据（防重入，与 loading 分离）
  };

  function renderTabs() {
    var bar = $('dashTabs');
    if (!bar) return;
    if (!state.tabs.length) {
      bar.innerHTML = '';
      return;
    }
    bar.innerHTML = state.tabs.map(function (tab) {
      var dot = tab.unread ? '<span class="dash-dot" title="有新内容"></span>' : '';
      var active = tab.index === state.activeIndex ? ' active' : '';
      return (
        '<button type="button" class="dash-tab' + active + '" id="' + tab.domId +
        '" data-dash-index="' + tab.index + '">' + esc(tab.name) + dot + '</button>'
      );
    }).join('');
    Array.prototype.forEach.call(bar.querySelectorAll('[data-dash-index]'), function (btn) {
      btn.addEventListener('click', function () {
        switchTo(Number(btn.dataset.dashIndex));
      });
    });
  }

  function setLoading(on) {
    state.loading = on;
    var loader = $('dashLoader');
    var frame = $('dashFrame');
    if (loader) loader.hidden = !on;
    if (frame) frame.style.visibility = on ? 'hidden' : 'visible';
  }

  function switchTo(index) {
    if (index < 0 || index >= state.tabs.length) return;
    if (index === state.activeIndex) return;
    var tab = state.tabs[index];
    state.activeIndex = index;
    renderTabs();
    setLoading(true);
    var frame = $('dashFrame');
    if (frame) {
      frame.dataset.pendingLoad = '1';
      // 远程看板加载失败或极慢时 onload 可能不触发，用超时兜底避免 loader 永久转圈。
      clearTimeout(switchTo._timer);
      switchTo._timer = setTimeout(function () {
        if (frame.dataset.pendingLoad === '1') {
          frame.dataset.pendingLoad = '0';
          setLoading(false);
        }
      }, 15000);
      frame.src = tab.url;
    }
    if (tab.unread) markRead(index);
  }

  function markRead(index) {
    var tab = state.tabs[index];
    if (!tab) return;
    tab.unread = false;
    state.status[tab.id] = tab.updated_at;
    renderTabs();
    // 时间戳统一按字符串存，后端接受 i64；非数字时用 0 兜底避免整次写入失败。
    var ts = Number(Date.parse(tab.updated_at));
    if (!isFinite(ts)) ts = 0;
    invokeCmd('remote_dashboard_mark', { id: tab.id, ts: ts }).catch(function () {
      /* 标记失败不影响浏览，下次进来会重新提示未读 */
    });
  }

  function bindFrameOnce() {
    var frame = $('dashFrame');
    if (!frame || frame.dataset.bound === '1') return;
    frame.dataset.bound = '1';
    frame.addEventListener('load', function () {
      if (frame.dataset.pendingLoad !== '1') return;
      frame.dataset.pendingLoad = '0';
      setLoading(false);
    });
  }

  /** 加载看板数据并渲染。force=true 时忽略缓存重新拉取。 */
  async function load(force) {
    // 防重入：用独立标志，不复用 setLoading 的 state.loading——
    // 后者在成功路径上要一直保持 true 直到 iframe onload，
    // 若拿它做守卫会导致「第二次进页面被自己挡住、tab 永远不渲染」。
    if (state.fetching && !force) return;
    state.fetching = true;
    setLoading(true);
    var empty = $('dashEmpty');
    if (empty) empty.hidden = true;
    try {
      var results = await Promise.all([
        invokeCmd('remote_dashboard'),
        invokeCmd('remote_dashboard_status').catch(function () { return {}; }),
      ]);
      var data = results[0] || {};
      state.status = results[1] || {};
      state.tabs = buildTabs(data.dashboards, state.status);

      var introBar = $('dashIntroBar');
      var introText = $('dashIntroText');
      var intro = String(data.intro == null ? '' : data.intro);
      if (introBar && introText) {
        introText.textContent = intro;
        introBar.hidden = !intro;
      }

      if (!state.tabs.length) {
        state.activeIndex = -1;
        renderTabs();
        if (empty) empty.hidden = false;
        setLoading(false);
        return;
      }

      var idx = pickInitialIndex(state.tabs);
      state.activeIndex = -1; // 强制 switchTo 生效
      switchTo(idx);
    } catch (e) {
      setLoading(false);
      if (empty) empty.hidden = false;
      if (global.NexusErrorDialog) {
        global.NexusErrorDialog.show(e, { title: t('dash.title') });
      }
    } finally {
      state.fetching = false;
    }
  }

  /** 挂载（只绑一次全局按钮），之后每次进页面调 load()。 */
  function mount() {
    if (state.mounted) return;
    state.mounted = true;
    bindFrameOnce();
    var reload = $('btnDashReload');
    if (reload) reload.addEventListener('click', function () { load(true); });
  }

  global.NexusDashboard = {
    mount: mount,
    load: load,
    state: state,
    // 纯逻辑导出（测试用）
    _normalizeDashboards: normalizeDashboards,
    _isUnread: isUnread,
    _buildTabs: buildTabs,
    _pickInitialIndex: pickInitialIndex,
  };
})(typeof window !== 'undefined' ? window : globalThis);
