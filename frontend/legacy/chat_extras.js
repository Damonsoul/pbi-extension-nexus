/* =============================================================================
 * chat_extras.js — 智能对话交互增强（纯前端 / 零依赖）
 *
 * 从旧版 src/dax_cli/gui/js/chat.js 移植四组自写交互：
 *   1. 消息内本地绝对路径 → 可点击链接（nexus-file-link）
 *   2. 每个气泡的 token 徽章（token-per-bubble）
 *   3. 斜杠命令菜单（#nx-slash-menu）
 *   4. 附件选择器 / 粘贴图片 / 拖放（data URL + chip）
 *
 * 只依赖宿主的 DOM（chat_render.js 生成的 .cr-root/.cr-msg 结构），不修改
 * 任何其它文件、不引第三方库。所有用户可见文案均通过 opts.t(key, vars) 获取。
 *
 * 用法：
 *   const ctl = window.NexusChatExtras.attach({ container: '#chatMessages', ... });
 *   ctl.linkify(); ctl.renderBubbleTokens(); ctl.setupFilePicker(btn, chips, input);
 *   const off = ctl.handleSlashInput(inputEl);
 * ============================================================================= */
(function (global) {
  'use strict';

  var DOC = typeof document !== 'undefined' ? document : null;

  /* ------------------------------------------------------------------ 常量 */

  // 匹配绝对路径：Windows 盘符(C:\ 或 C:/) 或 Unix 绝对路径(/...)，
  // 结尾为常见文档/媒体扩展名；负向后顾避免在 http(s):// 这类 URL 上误触发。
  var FILE_PATH_RE = /(?<![\w:/.])((?:[A-Za-z]:[\\/][\w\-./ \\（）()【】%&+\u4e00-\u9fa5]+?\.(?:html?|md|markdown|csv|pdf|txt|png|jpe?g|gif|xlsx?|docx?|pptx?|json|svg|zip))|(?:\/(?:[\w\-./ ]+\/)+[\w\-.]+\.(?:html?|md|markdown|csv|pdf|txt|png|jpe?g|gif|xlsx?|docx?|pptx?|json|svg|zip)))/g;

  // 内置斜杠命令。文案键全部走 opts.t，本文件不硬编码中英文。
  var SLASH_COMMANDS = [
    { name: 'help', descKey: 'chat.extras.slash.help' },
    { name: 'context', descKey: 'chat.extras.slash.context' },
    { name: 'search', descKey: 'chat.extras.slash.search' },
    { name: 'report', descKey: 'chat.extras.slash.report' },
    { name: 'clear', descKey: 'chat.extras.slash.clear' },
    { name: 'compact', descKey: 'chat.extras.slash.compact' }
  ];

  var ATTACH_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'txt', 'csv', 'md', 'json'];

  var IMAGE_EXT_MIME = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml'
  };

  /* ------------------------------------------------------------------ 工具 */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function num(v) {
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }

  function formatTokens(n) {
    n = num(n);
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
    return String(n);
  }

  function formatFileSize(bytes) {
    if (bytes == null || bytes === '') return '';
    bytes = num(bytes);
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }

  /** 从文本中找出所有绝对路径（供外部测试与调用方使用） */
  function findFilePaths(text) {
    var s = String(text == null ? '' : text);
    var out = [];
    FILE_PATH_RE.lastIndex = 0;
    var m;
    while ((m = FILE_PATH_RE.exec(s)) !== null) {
      var p = m[1] || m[2] || m[0];
      if (m.index > 0 && /[:./]/.test(s.charAt(m.index - 1))) continue;
      if (p) out.push(p);
      if (!m[0]) FILE_PATH_RE.lastIndex++;
    }
    return out;
  }

  function makeT(opts) {
    var fn = opts && typeof opts.t === 'function' ? opts.t : null;
    return function t(key, vars) {
      if (!key) return '';
      var out = null;
      if (fn) { try { out = fn(key, vars); } catch (e) { out = null; } }
      if (out == null || out === '') return key;
      return String(out);
    };
  }

  function resolveContainer(ref) {
    if (!ref || !DOC) return null;
    if (typeof ref === 'string') {
      try { return DOC.querySelector(ref); } catch (e) { return null; }
    }
    return ref.nodeType ? ref : null;
  }

  function normRole(role) {
    var r = String(role == null ? '' : role).toLowerCase();
    if (r === 'user' || r === 'human') return 'user';
    if (r === 'assistant' || r === 'ai' || r === 'model' || r === 'bot') return 'assistant';
    return '';
  }

  function sniffMime(name, dataUrl) {
    var m = /^data:([^;,]+)/i.exec(String(dataUrl || ''));
    if (m && m[1]) return m[1];
    var ext = String(name || '').toLowerCase().split('.').pop();
    return IMAGE_EXT_MIME[ext] || (ext === 'pdf' ? 'application/pdf' : '') || 'application/octet-stream';
  }

  function isImage(att) {
    return /^image\//i.test(String(att && (att.mime || (att.att && att.att.mime)) || '')) ||
      /^data:image\//i.test(String(att && (att.data_url || (att.att && att.att.data_url)) || ''));
  }

  /* -------------------------------------------------------- 1. 文件链接化 */

  function makeLinkifier(ctx) {
    /**
     * 对 rootEl（缺省为 opts.container）内的文本节点做链接化。
     * 只处理文本节点；TreeWalker 跳过 a/code/pre/script/style 及其后代，
     * 不破坏 chat_render.js 的 markdown / mermaid 结构。dataset 标记保证幂等。
     */
    return function linkify(rootEl) {
      var root = rootEl ? resolveContainer(rootEl) : ctx.container();
      if (!root || !DOC || typeof DOC.createTreeWalker !== 'function') return 0;

      var walker = DOC.createTreeWalker(root, 4 /* SHOW_TEXT */, {
        acceptNode: function (node) {
          if (!node.nodeValue || !node.nodeValue.trim()) return 2; /* REJECT */
          var p = node.parentNode;
          while (p && p !== root) {
            var tag = String(p.tagName || '').toLowerCase();
            if (tag === 'a' || tag === 'code' || tag === 'pre' || tag === 'script' || tag === 'style') return 2;
            if (p.dataset && p.dataset.nxFileLinkDone === '1') return 2;
            p = p.parentNode;
          }
          FILE_PATH_RE.lastIndex = 0;
          return FILE_PATH_RE.test(node.nodeValue) ? 1 /* ACCEPT */ : 2;
        }
      }, false);

      var nodes = [];
      var n;
      while ((n = walker.nextNode())) nodes.push(n);

      var marked = [];
      var count = 0;
      nodes.forEach(function (node) {
        var hit = linkTextNode(node, ctx);
        if (hit > 0) {
          count += hit;
          if (node.parentNode && node.parentNode.dataset) marked.push(node.parentNode);
        }
      });
      marked.forEach(function (el) { el.dataset.nxFileLinkDone = '1'; });
      return count;
    };
  }

  function linkTextNode(textNode, ctx) {
    var text = String(textNode.nodeValue || '');
    FILE_PATH_RE.lastIndex = 0;
    if (!FILE_PATH_RE.test(text)) return 0;

    var frag = DOC.createDocumentFragment();
    var last = 0, m, count = 0;
    FILE_PATH_RE.lastIndex = 0;
    while ((m = FILE_PATH_RE.exec(text)) !== null) {
      var path = m[1] || m[2] || m[0];
      // 与旧版一致：位于 URL 内部的片段原样保留。
      if (m.index > 0 && /[:./]/.test(text.charAt(m.index - 1))) {
        if (m.index > last) frag.appendChild(DOC.createTextNode(text.slice(last, m.index)));
        frag.appendChild(DOC.createTextNode(path));
        last = m.index + path.length;
        continue;
      }
      if (m.index > last) frag.appendChild(DOC.createTextNode(text.slice(last, m.index)));
      var a = DOC.createElement('a');
      a.href = 'javascript:void(0)';
      a.className = 'nexus-file-link';
      a.dataset.nxFilePath = path;
      a.textContent = path;
      a.title = ctx.t('chat.extras.file.openTitle', { path: path });
      a.addEventListener('click', (function (p) {
        return function (ev) { ev.preventDefault(); ctx.openFile(p); };
      })(path));
      frag.appendChild(a);
      last = m.index + path.length;
      count++;
    }
    if (last < text.length) frag.appendChild(DOC.createTextNode(text.slice(last)));
    if (count > 0 && textNode.parentNode) textNode.parentNode.replaceChild(frag, textNode);
    return count;
  }

  /* ------------------------------------------------------ 2. 每气泡 token */

  function normalizeTurns(perTurn) {
    if (!Array.isArray(perTurn)) return [];
    var out = [];
    perTurn.forEach(function (turn) {
      if (!turn) return;
      var cached = num(turn.tokens_cached != null ? turn.tokens_cached : turn.cached);
      var role = normRole(turn.role);
      if (role) {
        var raw = turn.tokens_total != null ? turn.tokens_total
          : (turn.tokensTotal != null ? turn.tokensTotal
          : (turn.tokens != null ? turn.tokens : turn.disp));
        var disp = num(raw);
        if (disp > 0) out.push({ role: role, disp: disp, cached: cached });
        return;
      }
      // 新版后端 perTurn = [{ input, output, tokensTotal }]：一轮拆成两条虚拟记录。
      var input = num(turn.input != null ? turn.input : turn.prompt_tokens);
      var output = num(turn.output != null ? turn.output : turn.completion_tokens);
      if (input > 0) out.push({ role: 'user', disp: input, cached: cached });
      if (output > 0) out.push({ role: 'assistant', disp: output, cached: 0 });
    });
    return out;
  }

  function messagePairs(ctx) {
    var container = ctx.container();
    if (!container || !container.querySelector) return [];
    var root = container.querySelector('.cr-root') || container;
    var all = root.querySelectorAll('.cr-msg, .shiny-chat-user-message, .shiny-chat-message');
    var msgs = [];
    try { msgs = (typeof ctx.opts.getMessages === 'function' ? ctx.opts.getMessages() : []) || []; } catch (e) {}
    var pairs = [];
    var i = 0;
    Array.prototype.forEach.call(all, function (el) {
      if (el.querySelector && el.querySelector('[class*="greeting"]')) return;
      var cls = String(el.className || '');
      var role = /cr-msg--user|shiny-chat-user-message/.test(cls) ? 'user'
        : /cr-msg--ai|shiny-chat-message/.test(cls) ? 'assistant'
        : normRole(msgs[i] && msgs[i].role);
      i++;
      if (role) pairs.push({ role: role, el: el });
    });
    return pairs;
  }

  function makeTokenRenderer(ctx) {
    /** 双指针按 role 匹配 usage.perTurn 与 DOM 气泡，注入 .token-per-bubble 徽章 */
    return function renderBubbleTokens(usage) {
      var info = usage;
      if (info == null && typeof ctx.opts.getUsage === 'function') {
        try { info = ctx.opts.getUsage(); } catch (e) {}
      }
      var perTurn = Array.isArray(info) ? info : (info && (info.perTurn || info.per_turn));
      if (!perTurn || !perTurn.length || !DOC) return 0;

      var container = ctx.container();
      if (!container) return 0;
      Array.prototype.forEach.call(container.querySelectorAll('.token-per-bubble'), function (el) {
        if (el.parentNode) el.parentNode.removeChild(el);
      });

      var pairs = messagePairs(ctx);
      if (!pairs.length) return 0;
      var turns = normalizeTurns(perTurn);
      var ti = 0, di = 0, rendered = 0;
      while (ti < turns.length && di < pairs.length) {
        var turn = turns[ti];
        if (turn.role !== pairs[di].role) { di++; continue; }
        var badge = DOC.createElement('span');
        badge.className = 'token-per-bubble';
        badge.style.cssText = 'display:block;text-align:right;margin-top:3px;font-size:0.7em;line-height:1.2;opacity:0.55;color:#6c757d;user-select:none;pointer-events:none;';
        badge.textContent = (turn.role === 'user' ? '↑' : '↓') + formatTokens(turn.disp) +
          ' ' + ctx.t('chat.extras.token.unit');
        badge.title = ctx.t(turn.role === 'user' ? 'chat.extras.token.inputTitle' : 'chat.extras.token.outputTitle', { n: turn.disp }) +
          (turn.cached > 0 ? ' ' + ctx.t('chat.extras.token.cached', { n: formatTokens(turn.cached) }) : '');
        var host = pairs[di].el.querySelector('.cr-msg-body') || pairs[di].el;
        host.appendChild(badge);
        rendered++;
        ti++; di++;
      }
      return rendered;
    };
  }

  /* ---------------------------------------------------------- 3. 斜杠命令 */

  function makeSlashHandler(ctx) {
    return function handleSlashInput(inputEl) {
      if (!inputEl || !DOC) return function () {};
      var menu = null, items = [], index = 0, currentArgs = '', disposed = false;

      function ensureMenu() {
        if (menu) return menu;
        menu = DOC.createElement('div');
        menu.id = 'nx-slash-menu';
        menu.className = 'nx-slash-menu';
        menu.setAttribute('role', 'listbox');
        menu.style.cssText = 'position:fixed;z-index:9999;display:none;min-width:260px;max-height:280px;overflow:auto;' +
          'background:var(--nx-slash-bg,#fff);color:var(--nx-slash-fg,#212529);border:1px solid rgba(128,128,128,.35);' +
          'border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.18);padding:4px;font-size:0.85rem;';
        (DOC.body || DOC.documentElement).appendChild(menu);
        menu.addEventListener('mousedown', function (ev) { ev.preventDefault(); });
        menu.addEventListener('click', function (ev) {
          var el = ev.target && ev.target.closest ? ev.target.closest('.nx-slash-item') : null;
          if (!el) return;
          var item = items[Number(el.getAttribute('data-i'))];
          if (item) choose(item);
        });
        return menu;
      }

      function hideMenu() { if (menu) menu.style.display = 'none'; }

      function paint() {
        if (!menu) return;
        Array.prototype.forEach.call(menu.querySelectorAll('.nx-slash-item'), function (el, i) {
          el.className = 'nx-slash-item' + (i === index ? ' is-active' : '');
        });
      }

      function showFor(value) {
        var m = /^\/([A-Za-z0-9_-]*)(?:\s+([\s\S]*))?$/.exec(String(value || ''));
        if (!m) { hideMenu(); return; }
        var q = (m[1] || '').toLowerCase();
        currentArgs = m[2] || '';
        var filtered = SLASH_COMMANDS.filter(function (c) { return c.name.indexOf(q) === 0; }).slice(0, 8);
        if (!filtered.length) { hideMenu(); return; }
        items = filtered;
        index = 0;
        var el = ensureMenu();
        el.innerHTML = items.map(function (c, i) {
          return '<div class="nx-slash-item' + (i === index ? ' is-active' : '') + '" data-i="' + i +
            '" data-cmd="' + esc(c.name) + '" role="option">' +
            '<b>/' + esc(c.name) + '</b><small>' + esc(ctx.t(c.descKey)) + '</small></div>';
        }).join('');
        var rect = inputEl.getBoundingClientRect ? inputEl.getBoundingClientRect() : { left: 0, bottom: 0 };
        el.style.left = Math.max(4, rect.left) + 'px';
        el.style.top = Math.max(4, rect.bottom + 4) + 'px';
        el.style.display = 'block';
      }

      function choose(item) {
        hideMenu();
        try { inputEl.value = ''; } catch (e) {}
        try { inputEl.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
        ctx.command(item.name, currentArgs);
        try { inputEl.focus(); } catch (e) {}
      }

      function onInput(ev) { showFor(ev.target && ev.target.value); }
      function onKeydown(ev) {
        if (disposed || !menu || menu.style.display === 'none' || !items.length) return;
        var key = ev.key;
        if (key === 'ArrowDown') { ev.preventDefault(); index = (index + 1) % items.length; paint(); }
        else if (key === 'ArrowUp') { ev.preventDefault(); index = (index - 1 + items.length) % items.length; paint(); }
        else if (key === 'Enter') { ev.preventDefault(); choose(items[index]); }
        else if (key === 'Escape') { ev.preventDefault(); hideMenu(); }
      }

      inputEl.addEventListener('input', onInput, true);
      inputEl.addEventListener('keydown', onKeydown, true);

      var off = function unsubscribe() {
        if (disposed) return;
        disposed = true;
        inputEl.removeEventListener('input', onInput, true);
        inputEl.removeEventListener('keydown', onKeydown, true);
        if (menu && menu.parentNode) menu.parentNode.removeChild(menu);
        menu = null; items = [];
        var i = ctx.slashUnsubs.indexOf(off);
        if (i >= 0) ctx.slashUnsubs.splice(i, 1);
      };
      ctx.slashUnsubs.push(off);
      return off;
    };
  }

  /* ------------------------------------------------------------ 4. 附件 */

  function normalizeAttachment(raw) {
    var name = String((raw && raw.name) || ctxName(raw));
    var dataUrl = String((raw && raw.data_url) || '');
    var mime = String((raw && raw.mime) || '').split(';')[0].trim();
    if (!mime || mime === 'application/octet-stream') mime = sniffMime(name, dataUrl);
    var a = {
      name: name,
      mime: mime,
      data_url: dataUrl,
      size: num(raw && raw.size)
    };
    if (raw && raw.path) a.path = raw.path;
    // 兼容主程序现有 pendingAttachments 结构：{ name, att:{name,mime,size,data_url} }
    a.att = { name: a.name, mime: a.mime, size: a.size, data_url: a.data_url };
    return a;
  }

  function ctxName(raw) {
    return raw && raw.path ? String(raw.path).split(/[\\/]/).pop() : 'attachment';
  }

  function makeAttachments(ctx) {
    var attachments = [];
    var pickerBtn = null, chipsEl = null, fileInput = null, ownedInput = null;
    var listeners = [];

    function listen(target, type, fn, opts) {
      if (!target || !target.addEventListener) return;
      target.addEventListener(type, fn, opts);
      listeners.push({ target: target, type: type, fn: fn, opts: opts });
    }

    function notify() {
      if (typeof ctx.opts.onAttachmentsChanged !== 'function') return;
      try { ctx.opts.onAttachmentsChanged(getAttachments()); } catch (e) { console.error('chat_extras: onAttachmentsChanged', e); }
    }

    function getAttachments() {
      return attachments.map(function (a) {
        var copy = {};
        Object.keys(a).forEach(function (k) { copy[k] = a[k]; });
        copy.att = {};
        Object.keys(a.att || {}).forEach(function (k) { copy.att[k] = a.att[k]; });
        return copy;
      });
    }

    function renderChips() {
      if (!chipsEl) return;
      chipsEl.innerHTML = '';
      attachments.forEach(function (att, idx) {
        var chip = DOC.createElement('div');
        chip.className = 'nexus-attach-chip';
        if (isImage(att)) {
          var img = DOC.createElement('img');
          img.className = 'nexus-attach-thumb';
          img.src = att.data_url || '';
          img.alt = att.name;
          chip.appendChild(img);
        } else {
          var icon = DOC.createElement('i');
          icon.className = 'bi bi-file-earmark-text nexus-attach-fileicon';
          chip.appendChild(icon);
        }
        var nameSpan = DOC.createElement('span');
        nameSpan.className = 'nexus-attach-name';
        nameSpan.textContent = att.name + (att.size ? ' (' + formatFileSize(att.size) + ')' : '');
        nameSpan.title = att.name;
        chip.appendChild(nameSpan);
        var rm = DOC.createElement('button');
        rm.type = 'button';
        rm.className = 'nexus-attach-remove';
        rm.innerHTML = '&times;';
        rm.title = ctx.t('chat.extras.attach.remove');
        rm.addEventListener('click', function () { removeAt(idx); });
        chip.appendChild(rm);
        chipsEl.appendChild(chip);
      });
    }

    function removeAt(idx) {
      if (attachments[idx]) {
        attachments.splice(idx, 1);
        renderChips();
        notify();
      }
    }

    function addFile(file) {
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function (ev) {
        attachments.push(normalizeAttachment({
          name: file.name || ctx.t('chat.extras.attach.unnamed', { n: Date.now() }),
          mime: file.type || '',
          data_url: String((ev.target && ev.target.result) || ''),
          size: typeof file.size === 'number' ? file.size : 0
        }));
        renderChips();
        notify();
      };
      reader.onerror = function () { console.error('chat_extras: FileReader failed'); };
      try { reader.readAsDataURL(file); } catch (e) { console.error('chat_extras: readAsDataURL', e); }
    }

    function invoke() {
      var IN = global.__TAURI_INTERNALS__;
      return IN && typeof IN.invoke === 'function' ? IN.invoke : null;
    }

    function addPaths(paths) {
      var inv = invoke();
      (Array.isArray(paths) ? paths : [paths]).forEach(function (raw) {
        var path = typeof raw === 'string' ? raw : (raw && raw.path);
        if (!path) return;
        var name = path.split(/[\\/]/).pop() || path;
        if (!inv) {
          attachments.push(normalizeAttachment({ name: name, path: path }));
          renderChips(); notify();
          return;
        }
        // 后端已有 chat_attachment_from_path 命令：直接从路径构造 data URL。
        Promise.resolve(inv('chat_attachment_from_path', { path: path, mime: null, name: name }))
          .then(function (att) {
            attachments.push(normalizeAttachment({
              name: (att && att.name) || name,
              mime: (att && att.mime) || '',
              data_url: (att && att.data_url) || '',
              size: (att && att.size) || 0,
              path: path
            }));
            renderChips(); notify();
          })
          .catch(function () {
            attachments.push(normalizeAttachment({ name: name, path: path }));
            renderChips(); notify();
          });
      });
    }

    function onInputChange(ev) {
      var input = ev.target;
      if (input.files && input.files.length) {
        Array.prototype.forEach.call(input.files, addFile);
        input.value = '';
      }
    }

    function onPickerClick() {
      var inv = invoke();
      if (inv) {
        Promise.resolve(inv('plugin:dialog|open', {
          options: {
            multiple: true,
            filters: [{ name: ctx.t('chat.extras.attach.filterName'), extensions: ATTACH_EXTENSIONS }]
          }
        })).then(function (paths) { addPaths(paths); })
          .catch(function (e) { console.error('chat_extras: dialog|open', e); });
        return;
      }
      var target = fileInput || ownedInput;
      if (target) target.click();
    }

    function isChatTarget(target) {
      if (!target) return true;
      if (fileInput && (target === fileInput || (fileInput.contains && fileInput.contains(target)))) return true;
      if (chipsEl && (target === chipsEl || (chipsEl.contains && chipsEl.contains(target)))) return true;
      if (pickerBtn && (target === pickerBtn || (pickerBtn.contains && pickerBtn.contains(target)))) return true;
      var container = ctx.container();
      if (container && (target === container || (container.contains && container.contains(target)))) return true;
      return !container && !fileInput && !pickerBtn;
    }

    function onPaste(ev) {
      if (!isChatTarget(ev.target)) return;
      var dt = ev.clipboardData || (ev.originalEvent && ev.originalEvent.clipboardData);
      if (!dt || !dt.items) return;
      var added = 0;
      Array.prototype.forEach.call(dt.items, function (item) {
        if (item.kind === 'file' && /^image\//i.test(String(item.type || ''))) {
          var f = item.getAsFile && item.getAsFile();
          if (f) { addFile(f); added++; }
        }
      });
      if (added) ev.preventDefault();
    }

    function onDragOver(ev) { ev.preventDefault(); if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy'; }
    function onDrop(ev) {
      ev.preventDefault();
      var files = ev.dataTransfer && ev.dataTransfer.files;
      if (files && files.length) Array.prototype.forEach.call(files, addFile);
    }

    function setupFilePicker(pickerBtnEl, chipsElArg, inputEl) {
      pickerBtn = pickerBtnEl || null;
      chipsEl = chipsElArg || null;
      fileInput = inputEl || null;
      if (fileInput) listen(fileInput, 'change', onInputChange, false);
      if (pickerBtn) listen(pickerBtn, 'click', onPickerClick, false);
      if (!fileInput && DOC && !invoke()) {
        ownedInput = DOC.createElement('input');
        ownedInput.type = 'file';
        ownedInput.multiple = true;
        ownedInput.accept = 'image/*,.pdf,.txt,.csv,.md,.json';
        ownedInput.style.display = 'none';
        (DOC.body || DOC.documentElement).appendChild(ownedInput);
        listen(ownedInput, 'change', onInputChange, false);
      }
      if (DOC) listen(DOC, 'paste', onPaste, true);
      var dropTarget = ctx.container() || chipsEl || pickerBtn;
      if (dropTarget) {
        listen(dropTarget, 'dragover', onDragOver, false);
        listen(dropTarget, 'drop', onDrop, false);
      }
      renderChips();
    }

    function destroy() {
      listeners.forEach(function (l) {
        try { l.target.removeEventListener(l.type, l.fn, l.opts); } catch (e) {}
      });
      listeners = [];
      if (ownedInput && ownedInput.parentNode) ownedInput.parentNode.removeChild(ownedInput);
      attachments = [];
      pickerBtn = chipsEl = fileInput = ownedInput = null;
    }

    return {
      setup: setupFilePicker,
      get: getAttachments,
      clear: function () { attachments = []; renderChips(); notify(); },
      destroy: destroy
    };
  }

  /* ------------------------------------------------------------- 公共 API */

  function attach(opts) {
    opts = opts || {};
    var ctx = {
      opts: opts,
      t: makeT(opts),
      slashUnsubs: [],
      container: function () { return resolveContainer(opts.container); },
      openFile: function (path) {
        if (!path) return;
        if (typeof opts.onOpenFile === 'function') {
          try { opts.onOpenFile(path); return; } catch (e) { console.error('chat_extras: onOpenFile', e); }
        }
        // 回退：旧版 appBridge 桥
        try {
          if (global.appBridge && global.appBridge.api && global.appBridge.api.open_file) {
            global.appBridge.api.open_file(path);
          }
        } catch (e) { console.error('chat_extras: open_file fallback', e); }
      },
      command: function (cmd, args) {
        if (typeof opts.onCommand === 'function') {
          try { opts.onCommand(cmd, args); } catch (e) { console.error('chat_extras: onCommand', e); }
        }
      }
    };

    var files = makeAttachments(ctx);
    var linkify = makeLinkifier(ctx);
    var renderBubbleTokens = makeTokenRenderer(ctx);
    var handleSlashInput = makeSlashHandler(ctx);
    var destroyed = false;

    var controller = {
      linkify: linkify,
      renderBubbleTokens: renderBubbleTokens,
      handleSlashInput: handleSlashInput,
      setupFilePicker: files.setup,
      getAttachments: files.get,
      clearAttachments: files.clear,
      destroy: function () {
        if (destroyed) return;
        destroyed = true;
        ctx.slashUnsubs.slice().forEach(function (off) { try { off(); } catch (e) {} });
        ctx.slashUnsubs = [];
        files.destroy();
      }
    };
    return controller;
  }

  var api = {
    version: '1.0.0',
    attach: attach,
    FILE_PATH_RE: FILE_PATH_RE,
    formatTokens: formatTokens,
    findFilePaths: findFilePaths,
    formatFileSize: formatFileSize,
    SLASH_COMMANDS: SLASH_COMMANDS
  };

  global.NexusChatExtras = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
