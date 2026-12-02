/* Nexus · 关于页
 *
 * 还原旧版结构：logo + 标题 + 简介 +（可选）推广卡 + 二维码卡片网格 + 页脚版本。
 * 数据全部来自远程 about.json：
 *   { version, pageTitle, intro, promotion{title,highlight,desc,btnText}, cards[{image,title,text}] }
 *
 * NEW 徽章：about.version > about_last_version 时，侧栏「关于」显示红点；
 * 打开本页读完自动 mark。
 *
 * 纯逻辑（parseAbout / buildCards / shouldShowBadge）不碰 DOM，可单测。
 */
(function (global) {
  'use strict';

  var DEFAULT_TITLE = 'Nexus';
  var FALLBACK_LOGO = 'https://cdn.jsdelivr.net/gh/nexus-app/nexus-content@main/logo.svg';

  /* ------------------------------ 纯逻辑 ------------------------------ */

  /**
   * 归一化 about.json。
   * 容错：version 可能是数字或字符串；promotion/cards 可能缺失或类型不对。
   */
  function parseAbout(raw) {
    var src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    // 注意：typeof [] === 'object'，必须显式排除数组，否则 promotion: [] 会被当成有效推广
    var promoRaw = src.promotion;
    var promo =
      promoRaw && typeof promoRaw === 'object' && !Array.isArray(promoRaw) ? promoRaw : null;
    var cardsRaw = Array.isArray(src.cards) ? src.cards : [];
    var cards = [];
    for (var i = 0; i < cardsRaw.length; i++) {
      var c = cardsRaw[i] || {};
      var image = String(c.image == null ? '' : c.image).trim();
      var title = String(c.title == null ? '' : c.title).trim();
      var text = String(c.text == null ? '' : c.text).trim();
      // 没有图片也没有标题的卡片没意义，直接跳过
      if (!image && !title) continue;
      cards.push({ image: image, title: title, text: text });
    }
    return {
      version: toVersion(src.version),
      pageTitle: String(src.pageTitle == null || src.pageTitle === '' ? DEFAULT_TITLE : src.pageTitle),
      intro: String(src.intro == null ? '' : src.intro),
      promotion: promo
        ? {
            title: String(promo.title == null ? '' : promo.title),
            highlight: String(promo.highlight == null ? '' : promo.highlight),
            desc: String(promo.desc == null ? '' : promo.desc),
            btnText: String(promo.btnText == null || promo.btnText === '' ? '查看详情' : promo.btnText),
          }
        : null,
      cards: cards,
      hasContent: !!(src.pageTitle || src.intro || promo || cards.length),
    };
  }

  /** version 统一成整数（后端 about_last_version 是 i64）。非数字返回 0。 */
  function toVersion(v) {
    var n = Number(v);
    if (!isFinite(n) || n < 0) return 0;
    return Math.floor(n);
  }

  /** 是否需要显示 NEW 徽章：远程版本比本地记录的新。 */
  function shouldShowBadge(remoteVersion, lastReadVersion) {
    return toVersion(remoteVersion) > toVersion(lastReadVersion);
  }

  /** 兜底 logo：本地资源缺失时用 CDN。 */
  function logoCandidates() {
    return ['assets/logo.svg', 'logo.svg', FALLBACK_LOGO];
  }

  /* ------------------------------ DOM 层 ------------------------------ */

  function t(key, vars) {
    if (global.nexusT) return global.nexusT(key);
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

  var state = { data: null, lastRead: 0, mounted: false, appVersion: '' };

  function tKey(key) {
    var keys = {
      'about.qr.title': 'Scan to follow and support',
      'about.meta.title': 'About Nexus',
      'about.desc': 'Nexus is a local-first Power BI semantic model workbench: DAX editing, model lineage, PBIP/TMDL offline editing, field parameters, MCP server, and AI chat in one desktop app.',
      'about.stack': 'Rust · Tauri 2 · Local-first · MCP',
      'about.version': 'Version',
      'about.empty': '暂无在线内容',
      'about.loadfail': '无法加载在线内容，请检查网络连接。',
      'about.pageTitle': 'Nexus',
    };
    return t(keys[key] || key);
  }

  function renderCards(cards) {
    if (!cards.length) return '';
    return (
      '<div class="about-cards">' +
      cards.map(function (c) {
        var img = c.image
          ? '<img class="about-qr" src="' + esc(c.image) + '" alt="' + esc(c.title) + '" loading="lazy" />'
          : '';
        return (
          '<div class="about-card">' + img +
          '<div class="about-card-title">' + esc(c.title) + '</div>' +
          (c.text ? '<div class="about-card-text">' + esc(c.text) + '</div>' : '') +
          '</div>'
        );
      }).join('') +
      '</div>'
    );
  }

  function renderPromotion(promo) {
    if (!promo || (!promo.title && !promo.desc && !promo.highlight)) return '';
    return (
      '<div class="about-promo" id="aboutPromo">' +
      (promo.title ? '<h4>' + esc(promo.title) + '</h4>' : '') +
      (promo.highlight ? '<p class="about-promo-hl">' + esc(promo.highlight) + '</p>' : '') +
      (promo.desc ? '<p class="about-promo-desc">' + esc(promo.desc) + '</p>' : '') +
      '<button type="button" class="ghost small" id="aboutPromoBtn">' + esc(promo.btnText) + '</button>' +
      '</div>'
    );
  }

  function render(data) {
    var host = $('page-about');
    if (!host) return;
    var d = data || parseAbout(null);

    host.innerHTML =
      '<div class="about-page">' +
      '<header class="about-head">' +
      '<img class="about-logo" id="aboutLogo" alt="Nexus Logo" src="' + esc(FALLBACK_LOGO) + '" />' +
      '<h2>' + esc(d.pageTitle) + '</h2>' +
      (d.intro ? '<p class="about-intro">' + esc(d.intro) + '</p>' : '') +
      '</header>' +
      renderPromotion(d.promotion) +
      (d.cards.length
        ? '<div class="about-section-title">' + esc(tKey('about.qr.title')) + '</div>' + renderCards(d.cards)
        : '') +
      '<section class="about-meta">' +
      '<h4>' + esc(tKey('about.meta.title')) + '</h4>' +
      '<p class="muted">' + esc(tKey('about.desc')) + '</p>' +
      '<p class="muted">' + esc(tKey('about.stack')) + '</p>' +
      (state.appVersion ? '<p class="muted">' + esc(tKey('about.version')) + ': ' + esc(state.appVersion) + '</p>' : '') +
      '</section>' +
      '<footer class="about-foot">Nexus' + (state.appVersion ? ' · Version ' + esc(state.appVersion) : '') + '</footer>' +
      '</div>';

    // logo 三级回退：本地 → 同目录 → CDN
    var logo = $('aboutLogo');
    if (logo) {
      var cands = logoCandidates();
      var idx = 0;
      logo.onerror = function () {
        idx += 1;
        if (idx < cands.length) logo.src = cands[idx];
        else logo.style.display = 'none';
      };
      logo.src = cands[0];
    }

    var btn = $('aboutPromoBtn');
    if (btn) {
      btn.addEventListener('click', function () {
        var cards = host.querySelector('.about-cards');
        if (cards && cards.scrollIntoView) {
          try { cards.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
          catch (_) { cards.scrollIntoView(); }
        }
      });
    }
  }

  function updateSidebarBadge(show) {
    if (!global.document) return;
    var nav = global.document.querySelector('.nav-item[data-page="about"]');
    if (!nav) return;
    var badge = nav.querySelector('.nav-badge');
    if (!badge) {
      if (!show) return;
      badge = global.document.createElement('span');
      badge.className = 'nav-badge';
      badge.textContent = 'NEW';
      nav.appendChild(badge);
      return;
    }
    badge.style.display = show ? '' : 'none';
  }

  async function load() {
    if (!state.mounted) {
      state.mounted = true;
      render(null); // 先渲染骨架，避免空白
    }
    try {
      var results = await Promise.all([
        invokeCmd('remote_about'),
        invokeCmd('remote_about_status').catch(function () { return 0; }),
        invokeCmd('app_info').catch(function () { return null; }),
      ]);
      state.data = parseAbout(results[0]);
      state.lastRead = toVersion(results[1]);
      if (results[2] && results[2].version) state.appVersion = String(results[2].version);

      if (!state.data.hasContent) {
        var host = $('page-about');
        if (host) {
          host.innerHTML =
            '<div class="about-page"><p class="muted about-empty">' +
            esc(tKey('about.empty')) + '</p></div>';
        }
        return;
      }

      render(state.data);
      updateSidebarBadge(shouldShowBadge(state.data.version, state.lastRead));

      // 读完标记（只有更新版本才写，避免每次进页面都落盘）
      if (shouldShowBadge(state.data.version, state.lastRead)) {
        await invokeCmd('remote_about_mark', { version: state.data.version }).catch(function () {});
        state.lastRead = state.data.version;
        updateSidebarBadge(false);
      }
    } catch (e) {
      var h = $('page-about');
      if (h) {
        h.innerHTML =
          '<div class="about-page"><p class="muted about-empty">' +
          esc(tKey('about.loadfail')) + '</p></div>';
      }
      if (global.NexusErrorDialog) global.NexusErrorDialog.show(e, { title: tKey('about.pageTitle') });
    }
  }

  global.NexusAbout = {
    load: load,
    state: state,
    // 纯逻辑导出（测试用）
    _parseAbout: parseAbout,
    _toVersion: toVersion,
    _shouldShowBadge: shouldShowBadge,
    _render: render,
  };
})(typeof window !== 'undefined' ? window : globalThis);
