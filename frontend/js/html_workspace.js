/*
 * Nexus HTML editor workspace.
 *
 * The legacy htmlEditor remains the model-measure visual editor. This module
 * provides the improved full-page workspace used by the HTML chart page:
 *   - synchronized source / live preview
 *   - device width presets
 *   - copy source, download HTML, open in new window
 *   - template gallery with DAX placeholders
 */
(function () {
  'use strict';

  var iframe = null;
  var source = null;
  var status = null;
  var timer = null;
  var lastGood = '';

  var TEMPLATES = {
    kpi: [
      '<div style="padding:24px;font-family:Segoe UI,Microsoft YaHei,sans-serif">',
      '  <div style="font-size:13px;color:#6b7280">Total Sales</div>',
      '  <div style="font-size:40px;font-weight:700;color:#111827">{Total Sales}</div>',
      '</div>'
    ].join('\n'),
    table: [
      '<table style="width:100%;border-collapse:collapse;font-family:Segoe UI,Microsoft YaHei,sans-serif">',
      '  <thead><tr><th style="text-align:left;padding:8px;border-bottom:2px solid #e5e7eb">Category</th><th style="text-align:right;padding:8px;border-bottom:2px solid #e5e7eb">Sales</th></tr></thead>',
      '  <tbody><tr><td style="padding:8px;border-bottom:1px solid #f3f4f6">{Category}</td><td style="padding:8px;text-align:right;border-bottom:1px solid #f3f4f6">{Sales}</td></tr></tbody>',
      '</table>'
    ].join('\n')
  };

  function $(id) { return document.getElementById(id); }

  function t(text) {
    return (typeof nexusT === 'function') ? nexusT(text) : text;
  }

  function setStatus(text, isError) {
    if (!status) return;
    status.textContent = t(text || '');
    status.className = 'small ms-auto ' + (isError ? 'text-danger' : 'text-muted');
  }

  function render() {
    if (!source || !iframe) return;
    var html = source.value || '';
    lastGood = html;
    var target = $('html-measure-preview') || iframe;
    if (!target) return;
    var head = '<!doctype html><html><head><meta charset="utf-8"><base target="_blank"></head><body>';
    var tail = '</body></html>';
    target.srcdoc = head + html + tail;
    var notice = $('nexus-html-preview-notice');
    if (notice) {
      notice.textContent = t('Preview may differ from actual Power BI rendering. If it fails, verify the measure in Power BI.');
    }
    setStatus('Preview updated');
  }

  function scheduleRender() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(render, 200);
  }

  function wrapSelection(before, after) {
    if (!source) return;
    var start = source.selectionStart;
    var end = source.selectionEnd;
    var value = source.value;
    source.value = value.slice(0, start) + before + value.slice(start, end) + after + value.slice(end);
    source.focus();
    source.setSelectionRange(start + before.length, end + before.length);
    scheduleRender();
  }

  function copySource() {
    if (!source) return;
    var text = source.value;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { setStatus('Copied'); }, function () { fallbackCopy(text); });
    } else {
      fallbackCopy(text);
    }
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); setStatus('Copied'); } catch (e) { setStatus('Copy failed', true); }
    document.body.removeChild(ta);
  }

  function download() {
    if (!source) return;
    var blob = new Blob([source.value], { type: 'text/html;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'nexus-html-measure.html';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function setWidth(width) {
    var frame = $('html-measure-preview');
    if (!frame) return;
    frame.style.width = width;
    frame.style.margin = '0 auto';
  }

  function applyTemplate(name) {
    if (!source || !TEMPLATES[name]) return;
    source.value = TEMPLATES[name];
    render();
  }

  function init() {
    if (window.__nexusHtmlWorkspaceReady) return;
    window.__nexusHtmlWorkspaceReady = true;
    iframe = $('nexus-html-preview');
    source = $('nexus-html-source');
    status = $('nexus-html-status');
    if (source) source.addEventListener('input', scheduleRender);
    render();
  }

  window.NexusHtmlWorkspace = {
    init: init,
    render: render,
    copySource: copySource,
    download: download,
    setWidth: setWidth,
    applyTemplate: applyTemplate,
    wrapSelection: wrapSelection,
    templates: TEMPLATES
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
