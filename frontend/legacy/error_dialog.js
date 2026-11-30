/* Nexus · 错误详情弹窗
 *
 * 设计目标：
 * 1. 连接类失败（PBI/ADOMD）必须能一键复制完整信息给支持人员，而不是截断的 toast；
 * 2. 弹窗自身零依赖，不引第三方库，样式由 styles.css 的 .err-* 提供；
 * 3. 后端返回结构化 JSON 时展示「摘要 + 建议 + 环境 + 日志」四段，
 *    返回纯字符串时退化为纯文本展示，保证任何错误都能弹。
 *
 * 对外接口：
 *   NexusErrorDialog.show(errLike, options)   显示弹窗
 *   NexusErrorDialog.format(errLike, options) 只生成可复制的纯文本（供其他位置复用）
 */
(function (global) {
  'use strict';

  /** Tauri 错误可能是：Error 对象、字符串、或「JSON 字符串」（后端 build_failure 序列化结果）。 */
  function unwrap(errLike) {
    if (errLike === null || errLike === undefined) return { raw: '', detail: null };
    if (typeof errLike === 'object') {
      // 已是结构化对象
      if (errLike.error || errLike.suggestions) return { raw: String(errLike.error || ''), detail: errLike };
      const msg = errLike.message !== undefined ? String(errLike.message) : '';
      return unwrapText(msg);
    }
    return unwrapText(String(errLike));
  }

  function unwrapText(text) {
    const trimmed = text.trim();
    // Tauri 把 Result::Err(String) 原样抛出，因此后端 JSON 会包在错误消息里。
    // 兼容被再包一层引号/前后缀文本的情况：截取第一个 { 到最后一个 }。
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const obj = JSON.parse(trimmed);
        if (obj && (obj.error || obj.suggestions || obj.success === false)) {
          return { raw: String(obj.error || ''), detail: obj };
        }
      } catch (_) { /* 不是合法 JSON，按纯文本处理 */ }
    }
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const obj = JSON.parse(trimmed.slice(start, end + 1));
        if (obj && (obj.error || obj.suggestions)) {
          const prefix = trimmed.slice(0, start).trim();
          return { raw: String(obj.error || ''), detail: obj, prefix };
        }
      } catch (_) { /* 忽略 */ }
    }
    return { raw: trimmed, detail: null };
  }

  const t = (...args) => (global.I18n ? global.I18n.t(...args) : (args[0] || ''));

  /** 生成可整段复制到聊天/工单的纯文本。 */
  function format(errLike, options) {
    const opts = options || {};
    const { raw, detail } = unwrap(errLike);
    const lines = [];
    lines.push('===== Nexus ' + t('err.title') + ' =====');
    lines.push(t('err.time') + ': ' + new Date().toLocaleString());
    if (opts.title) lines.push(t('err.scene') + ': ' + opts.title);
    if (detail) {
      if (detail.port !== undefined && detail.port !== null) lines.push(t('err.port') + ': ' + detail.port);
      lines.push('');
      lines.push('[' + t('err.message') + ']');
      lines.push(raw || '(空)');
      const env = detail.environment || {};
      if (Object.keys(env).length) {
        lines.push('');
        lines.push('[' + t('err.environment') + ']');
        Object.keys(env).forEach(k => { lines.push('  ' + k + ': ' + env[k]); });
      }
      const sug = Array.isArray(detail.suggestions) ? detail.suggestions : [];
      if (sug.length) {
        lines.push('');
        lines.push('[' + t('err.suggestions') + ']');
        sug.forEach((s, i) => lines.push('  ' + (i + 1) + '. ' + s));
      }
      if (detail.log_file) {
        lines.push('');
        lines.push(t('err.logfile') + ': ' + detail.log_file);
      }
    } else {
      lines.push('');
      lines.push(raw || '(空)');
    }
    const logText = (options && options.logText) || '';
    if (logText.trim()) {
      lines.push('');
      lines.push('[' + t('err.logtail') + ']');
      lines.push(logText.trim());
    }
    lines.push('===== ' + t('err.end') + ' =====');
    return lines.join('\n');
  }

  /* -------- 复制：三级兜底，Tauri WebView 中 clipboard API 有时不可用 -------- */
  function copyViaTextarea(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    let ok = false;
    try {
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      ok = document.execCommand('copy');
    } catch (_) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  async function copy(text) {
    // 1) 标准剪贴板 API（需要用户手势/权限，WebView2 中通常会拒绝）
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) { /* 落到下一级 */ }
    // 2) execCommand 兜底（WebView2 中通常有效）
    if (copyViaTextarea(text)) return true;
    // 3) 后端 Set-Clipboard（前两级都不可用时的最后兜底）
    try {
      const r = await invokeCmd('util_copy_text', { text });
      if (r && r.success) return true;
    } catch (_) { /* 三级全失败 */ }
    return false;
  }

  function invokeCmd(cmd, args) {
    const IN = global.__TAURI_INTERNALS__ || {};
    if (!IN.invoke) return Promise.reject(new Error('no tauri'));
    return IN.invoke(cmd, args || {});
  }

  /* ---------------------------- 弹窗渲染 ---------------------------- */
  let overlay = null;
  let lastPayload = null;

  function ensureOverlay() {
    if (overlay && document.body.contains(overlay)) return overlay;
    overlay = document.createElement('div');
    overlay.className = 'err-overlay';
    overlay.innerHTML =
      '<div class="err-dialog" role="dialog" aria-modal="true" aria-labelledby="errTitle">' +
      '  <div class="err-head">' +
      '    <span class="err-icon">!</span>' +
      '    <div class="err-head-text">' +
      '      <strong id="errTitle"></strong>' +
      '      <span class="err-sub" id="errSub"></span>' +
      '    </div>' +
      '    <button class="err-x" id="errClose" type="button" aria-label="close">×</button>' +
      '  </div>' +
      '  <div class="err-body">' +
      '    <div class="err-section err-section-msg">' +
      '      <div class="err-label" id="errMsgLabel"></div>' +
      '      <pre class="err-pre" id="errMsg"></pre>' +
      '    </div>' +
      '    <div class="err-section" id="errSugWrap" hidden>' +
      '      <div class="err-label" id="errSugLabel"></div>' +
      '      <ol class="err-sug" id="errSug"></ol>' +
      '    </div>' +
      '    <div class="err-section" id="errEnvWrap" hidden>' +
      '      <div class="err-label" id="errEnvLabel"></div>' +
      '      <table class="err-env" id="errEnv"></table>' +
      '    </div>' +
      '    <details class="err-section err-log" id="errLogWrap">' +
      '      <summary id="errLogLabel"></summary>' +
      '      <pre class="err-pre err-log-pre" id="errLog"></pre>' +
      '    </details>' +
      '  </div>' +
      '  <div class="err-foot">' +
      '    <span class="err-copy-hint" id="errCopyHint"></span>' +
      '    <button class="err-btn ghost" id="errOpenLog" type="button"></button>' +
      '    <button class="err-btn ghost" id="errExport" type="button"></button>' +
      '    <button class="err-btn primary" id="errCopyAll" type="button"></button>' +
      '    <button class="err-btn" id="errOk" type="button"></button>' +
      '  </div>' +
      '</div>';
    document.body.appendChild(overlay);
    overlay.querySelector('#errClose').addEventListener('click', close);
    overlay.querySelector('#errOk').addEventListener('click', close);
    overlay.addEventListener('mousedown', ev => { if (ev.target === overlay) close(); });
    document.addEventListener('keydown', ev => {
      if (ev.key === 'Escape' && overlay && overlay.classList.contains('show')) close();
    });
    return overlay;
  }

  function fillText(root, map) {
    Object.keys(map).forEach(id => {
      const el = root.querySelector('#' + id);
      if (el) el.textContent = map[id];
    });
  }

  function escLocal(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function render(root, payload) {
    const { raw, detail } = unwrap(payload.err);
    const opts = payload.options || {};
    const title = opts.title || t('err.title');
    const subParts = [];
    if (detail && detail.port !== undefined && detail.port !== null) {
      subParts.push(t('err.port') + ' ' + detail.port);
    }
    subParts.push(new Date().toLocaleTimeString());

    fillText(root, {
      errTitle: title,
      errSub: subParts.join(' · '),
      errMsgLabel: t('err.message'),
      errMsg: raw || '(空)',
      errSugLabel: t('err.suggestions'),
      errEnvLabel: t('err.environment'),
      errLogLabel: t('err.logtail') + (payload.logText ? '' : ' (空)'),
      errLog: payload.logText || '',
      errOpenLog: t('err.openlog'),
      errExport: t('err.export'),
      errCopyAll: t('err.copyall'),
      errOk: t('err.ok'),
    });

    const sug = (detail && Array.isArray(detail.suggestions)) ? detail.suggestions : [];
    const sugWrap = root.querySelector('#errSugWrap');
    const sugList = root.querySelector('#errSug');
    sugList.innerHTML = sug.map(s => '<li>' + escLocal(s) + '</li>').join('');
    sugWrap.hidden = sug.length === 0;

    const env = (detail && detail.environment) ? detail.environment : null;
    const envWrap = root.querySelector('#errEnvWrap');
    const envTable = root.querySelector('#errEnv');
    if (env && Object.keys(env).length) {
      envTable.innerHTML = Object.keys(env)
        .map(k => '<tr><th>' + escLocal(k) + '</th><td>' + escLocal(env[k]) + '</td></tr>')
        .join('');
      envWrap.hidden = false;
    } else {
      envWrap.hidden = true;
    }

    const logWrap = root.querySelector('#errLogWrap');
    logWrap.open = !payload.logText; // 没有日志时也展开提示「空」
    if (!payload.logText) logWrap.open = false;

    const hint = root.querySelector('#errCopyHint');
    hint.textContent = '';

    // 复制全部
    root.querySelector('#errCopyAll').onclick = async () => {
      const text = format(payload.err, Object.assign({}, opts, { logText: payload.logText }));
      const ok = await copy(text);
      hint.textContent = ok ? t('err.copied') : t('err.copyfail');
      hint.className = 'err-copy-hint' + (ok ? ' ok' : ' bad');
      if (!ok) {
        // 复制彻底失败：把文本全选，用户可手动 Ctrl+C
        const pre = root.querySelector('#errMsg');
        const range = document.createRange();
        range.selectNodeContents(pre);
        const sel = global.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }
      setTimeout(() => { hint.textContent = ''; hint.className = 'err-copy-hint'; }, 2600);
    };

    root.querySelector('#errOpenLog').onclick = async () => {
      try {
        const r = await invokeCmd('log_open');
        if (r && r.path) {
          hint.textContent = t('err.logopened') + ': ' + r.path;
          hint.className = 'err-copy-hint ok';
        }
      } catch (e) {
        hint.textContent = t('err.logopenfail') + ': ' + String(e && e.message || e);
        hint.className = 'err-copy-hint bad';
      }
    };

    root.querySelector('#errExport').onclick = async () => {
      try {
        const pick = await invokeCmd('plugin:dialog|save', {
          options: {
            defaultPath: 'nexus-diagnostics-' + new Date().toISOString().slice(0, 10) + '.log',
            filters: [{ name: 'Log', extensions: ['log', 'txt'] }],
          },
        });
        if (!pick) return;
        const r = await invokeCmd('log_export', { path: pick, lines: 2000 });
        hint.textContent = t('err.exported') + ': ' + (r && r.path ? r.path : pick);
        hint.className = 'err-copy-hint ok';
      } catch (e) {
        hint.textContent = t('err.exportfail') + ': ' + String(e && e.message || e);
        hint.className = 'err-copy-hint bad';
      }
    };
  }

  function close() {
    if (overlay) overlay.classList.remove('show');
    lastPayload = null;
  }

  /**
   * 显示错误弹窗。
   * @param {*} errLike 后端错误（字符串/JSON 字符串/对象）
   * @param {object} options { title, autoLog:boolean, logLines:number }
   */
  async function show(errLike, options) {
    const opts = options || {};
    const root = ensureOverlay();
    const payload = { err: errLike, options: opts, logText: '' };
    lastPayload = payload;
    render(root, payload);
    root.classList.add('show');

    // 异步补日志尾部，不阻塞弹窗出现
    try {
      const lines = opts.logLines || 80;
      const bundle = await invokeCmd('log_tail', { lines });
      if (lastPayload === payload && bundle && bundle.text) {
        payload.logText = bundle.text;
        const pre = root.querySelector('#errLog');
        const summary = root.querySelector('#errLogLabel');
        if (pre) pre.textContent = payload.logText;
        if (summary) summary.textContent = t('err.logtail') + ' (' + (bundle.log_file || '') + ')';
      }
    } catch (_) { /* 日志不可用不影响弹窗 */ }
    return payload;
  }

  global.NexusErrorDialog = { show, close, format, _unwrap: unwrap, _copy: copy };
})(window);
