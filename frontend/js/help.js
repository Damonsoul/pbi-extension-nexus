/* ==============================================
   FILE: src/dax_cli/gui/js/help.js
   使用帮助页交互：搜索过滤 / 页内跳转 / 手风琴 / 快捷聚焦
   ============================================== */
(function () {
  'use strict';

  const PAGE_ID = 'page-help';

  function pageEl() {
    return document.getElementById(PAGE_ID);
  }

  function isVisible(el) {
    return !!el && !el.classList.contains('d-none');
  }

  /* ---------- 搜索过滤 ---------- */
  function filterableItems() {
    const page = pageEl();
    if (!page) return [];
    return Array.prototype.slice.call(page.querySelectorAll('[data-help-text]'));
  }

  function helpFilter(query) {
    const page = pageEl();
    if (!page) return;
    const q = String(query == null ? '' : query).trim().toLowerCase();
    const items = filterableItems();
    let visible = 0;

    items.forEach(function (el) {
      const hay = (el.getAttribute('data-help-text') || '') + ' ' + (el.textContent || '');
      const hit = !q || hay.toLowerCase().indexOf(q) !== -1;
      el.classList.toggle('d-none', !hit);
      if (hit) visible += 1;
    });

    // 整块都没有命中时把该小节隐藏，避免出现空标题
    Array.prototype.forEach.call(page.querySelectorAll('.help-block'), function (block) {
      const own = block.querySelectorAll('[data-help-text]');
      if (!own.length) return;
      let any = false;
      Array.prototype.forEach.call(own, function (el) {
        if (isVisible(el)) any = true;
      });
      block.classList.toggle('d-none', !any);
    });

    const empty = page.querySelector('.help-empty');
    if (empty) empty.style.display = (q && visible === 0) ? 'block' : 'none';
    return visible;
  }

  /* ---------- 页内跳转 ---------- */
  function helpJump(id) {
    const page = pageEl();
    if (!page || !id) return;
    const target = page.querySelector('#' + id) || document.getElementById(id);
    if (!target) return;
    if (typeof target.scrollIntoView === 'function') {
      try {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (e) {
        try { target.scrollIntoView(); } catch (e2) { /* 无滚动能力时忽略 */ }
      }
    }
    Array.prototype.forEach.call(page.querySelectorAll('.help-nav a'), function (a) {
      a.classList.toggle('active', a.getAttribute('data-target') === id);
    });
  }

  /* ---------- FAQ 手风琴 ---------- */
  function helpToggleFaq(btn) {
    if (!btn) return;
    const item = btn.closest ? btn.closest('.help-faq-item') : null;
    const answer = item ? item.querySelector('.help-faq-a') : null;
    const open = btn.getAttribute('aria-expanded') === 'true';
    btn.setAttribute('aria-expanded', open ? 'false' : 'true');
    if (answer) answer.style.display = open ? 'none' : 'block';
  }

  /* ---------- 初始化 ---------- */
  function helpInit() {
    const page = pageEl();
    if (!page) return;
    // 手风琴默认收起
    Array.prototype.forEach.call(page.querySelectorAll('.help-faq-a'), function (a) {
      a.style.display = 'none';
    });
    Array.prototype.forEach.call(page.querySelectorAll('.help-faq-q'), function (q) {
      if (!q.hasAttribute('aria-expanded')) q.setAttribute('aria-expanded', 'false');
      if (!q.getAttribute('type')) q.setAttribute('type', 'button');
    });
    // 导航 active 初始态
    const first = page.querySelector('.help-nav a');
    if (first) first.classList.add('active');
  }

  /* ---------- 快捷键：按 / 聚焦搜索 ---------- */
  function helpGlobalKey(e) {
    const page = pageEl();
    if (!page || page.classList.contains('d-none')) return;
    const tag = (e.target && e.target.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
    if (e.key === '/' || (e.key === 'F1')) {
      const input = page.querySelector('#help-search-input');
      if (input) {
        e.preventDefault();
        input.focus();
        input.select();
      }
    }
  }

  window.helpFilter = helpFilter;
  window.helpJump = helpJump;
  window.helpToggleFaq = helpToggleFaq;
  window.helpInit = helpInit;

  document.addEventListener('keydown', helpGlobalKey);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', helpInit);
  } else {
    helpInit();
  }
})();
