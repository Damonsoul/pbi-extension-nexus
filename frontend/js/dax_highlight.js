/*
 * DAX 语法高亮（参考 DaxStudio 的 DAX.xshd 配色与 token 分类）
 *
 * 对外接口：
 *   - tokenizeDax(code)            返回带 <span class="tok-*"> 的 HTML（已转义），纯文本原样保留
 *   - applyDaxHighlight(preEl, code, theme)   静态元素（<pre>）渲染高亮（theme: 'dark' | 'light'）
 *   - attachDaxHighlight(textarea, opts)      为可编辑 <textarea> 创建 overlay 高亮层（opts.theme）
 *
 * token 分类与配色对齐 DAX.xshd：
 *   comment / string / identifier / operator / parameter / function / kword / number / paren / xmla
 *
 * 实现说明：
 *   - 函数名集合复用 window.DAX_FUNCTION_LIBRARY（与函数参考页同源，自动同步）
 *   - 关键字（Kword 组 + 数据类型）硬编码自 DAX.xshd
 *   - overlay 方案：透明 textarea 保持为真正的输入层（补全/拖放/光标逻辑不变），
 *     下层 <pre> 渲染彩色 token 并随 textarea 滚动同步，无需第三方编辑器库
 */
(function () {
  'use strict';

  // ---- DAX 关键字（Kword 组 + 数据类型，直接取自 DAX.xshd）----
  var DAX_KEYWORDS = [
    '$SYSTEM', 'ALPHABETICAL', 'ASC', 'AT', 'BOTH', 'BY', 'COLUMN', 'COLUMNS', 'CREATE',
    'DEFINE', 'DENSE', 'DESC', 'EVALUATE', 'FROM', 'FUNCTION', 'IN', 'MEASURE', 'NONE', 'ON',
    'ORDER', 'REL', 'RETURN', 'ROWS', 'SELECT', 'SINGLE', 'SKIP', 'START', 'TABLE', 'VAR', 'WHERE',
    // 数据类型
    'BINARY', 'BOOLEAN', 'CURRENCY', 'DATETIME', 'DECIMAL', 'DOUBLE', 'INTEGER', 'STRING', 'VARIANT'
  ];
  var _kwSet = null;
  function kwSet() {
    if (!_kwSet) {
      _kwSet = {};
      for (var k = 0; k < DAX_KEYWORDS.length; k++) _kwSet[DAX_KEYWORDS[k].toLowerCase()] = true;
    }
    return _kwSet;
  }
  var _funcSet = null;
  function funcSet() {
    if (!_funcSet) {
      _funcSet = {};
      var lib = (typeof window !== 'undefined' && window.DAX_FUNCTION_LIBRARY) || [];
      for (var i = 0; i < lib.length; i++) {
        var nm = lib[i] && lib[i].name;
        if (nm) _funcSet[nm.toLowerCase()] = true;
      }
    }
    return _funcSet;
  }

  function escapeHtml(s) {
    return (s == null ? '' : String(s))
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
  function span(cls, text) {
    return '<span class="tok-' + cls + '">' + escapeHtml(text) + '</span>';
  }

  function tokenizeDax(code) {
    if (code == null) return '';
    var out = [];
    var kw = kwSet();
    var fn = funcSet();
    var i = 0;
    var n = code.length;
    var c, j, m, w, low;
    while (i < n) {
      c = code[i];

      // 行注释 // 或 --
      if ((c === '/' && code[i + 1] === '/') || (c === '-' && code[i + 1] === '-')) {
        j = i; while (j < n && code[j] !== '\n') j++;
        out.push(span('comment', code.slice(i, j))); i = j; continue;
      }
      // 块注释 /* */
      if (c === '/' && code[i + 1] === '*') {
        j = code.indexOf('*/', i + 2);
        j = (j === -1) ? n : j + 2;
        out.push(span('comment', code.slice(i, j))); i = j; continue;
      }
      // XMLA <Parameters> 块（简单整块高亮，DAX 查询中偶见）
      if (c === '<' && code.substr(i, 11).toLowerCase() === '<parameters') {
        var xm = /<parameters[\s\S]*?<\/parameters>/i.exec(code.slice(i));
        if (xm) { out.push(span('xmla', xm[0])); i += xm[0].length; continue; }
      }
      // 字符串 "..."（支持 \" 转义）
      if (c === '"') {
        j = i + 1;
        while (j < n) {
          if (code[j] === '\\') { j += 2; continue; }
          if (code[j] === '"') { j++; break; }
          j++;
        }
        out.push(span('string', code.slice(i, j))); i = j; continue;
      }
      // 表名标识符 '...'
      if (c === "'") {
        j = i + 1; while (j < n && code[j] !== "'") j++;
        if (j < n) j++;
        out.push(span('identifier', code.slice(i, j))); i = j; continue;
      }
      // 列 / 度量引用 [ ... ]（含可选前缀 Table[Col]）
      if (c === '[') {
        j = i + 1; while (j < n && code[j] !== ']') j++;
        if (j < n) j++;
        out.push(span('identifier', code.slice(i, j))); i = j; continue;
      }
      // 参数 @word
      if (c === '@') {
        j = i + 1; while (j < n && /[A-Za-z0-9_]/.test(code[j])) j++;
        out.push(span('parameter', code.slice(i, j))); i = j; continue;
      }
      // 圆括号
      if (c === '(' || c === ')') { out.push(span('paren', c)); i++; continue; }
      // 运算符 && || ==
      if ((c === '&' && code[i + 1] === '&') || (c === '|' && code[i + 1] === '|') || (c === '=' && code[i + 1] === '=')) {
        out.push(span('operator', code.slice(i, i + 2))); i += 2; continue;
      }
      // 数字（含十六进制 / 科学计数）
      m = /^(?:0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(code.slice(i));
      if (m) { out.push(span('number', m[0])); i += m[0].length; continue; }
      // 单词（函数 / 关键字 / 普通标识符，含点号如 BETA.DIST、T.DIST.2T）
      if (/[A-Za-z_$]/.test(c)) {
        j = i + 1; while (j < n && /[A-Za-z0-9_.]/.test(code[j])) j++;
        w = code.slice(i, j);
        low = w.toLowerCase();
        if (fn[low]) out.push(span('function', w));
        else if (kw[low]) out.push(span('kword', w));
        else out.push(escapeHtml(w));
        i = j; continue;
      }
      // 其余（空格 / 换行 / 普通标点 / 单字符运算符）原样输出
      out.push(escapeHtml(c)); i++;
    }
    return out.join('');
  }

  function applyDaxHighlight(el, code, theme) {
    if (!el) return;
    el.classList.add('dax-hl-' + (theme === 'light' ? 'light' : 'dark'));
    el.innerHTML = tokenizeDax(code);
  }

  function copyStyle(src, dst, props) {
    var cs = getComputedStyle(src);
    for (var p = 0; p < props.length; p++) {
      var v = cs[props[p]];
      if (v != null && v !== '') dst.style[props[p]] = v;
    }
  }

  function attachDaxHighlight(textarea, opts) {
    opts = opts || {};
    var theme = opts.theme === 'light' ? 'light' : 'dark';
    if (!textarea || textarea.__daxHlAttached) return;
    textarea.__daxHlAttached = true;

    var wrap = textarea.parentElement;
    if (wrap && getComputedStyle(wrap).position === 'static') wrap.style.position = 'relative';

    var backdrop = document.createElement('pre');
    backdrop.className = 'dax-hl-backdrop dax-hl-' + theme;
    // 精确复制关键样式以保证字符级对齐（textarea 隐藏时 computed 仍有效）
    copyStyle(textarea, backdrop, [
      'fontFamily', 'fontSize', 'fontWeight', 'lineHeight',
      'padding', 'border', 'boxSizing', 'letterSpacing', 'tabSize'
    ]);
    backdrop.style.whiteSpace = 'pre-wrap';
    backdrop.style.wordBreak = 'break-word';
    backdrop.style.overflowWrap = 'break-word';
    backdrop.style.margin = '0';

    if (wrap) wrap.insertBefore(backdrop, textarea);

    textarea.classList.add('dax-hl-input');

    // 暴露刷新钩子：程序化改动 textarea.value（补全插入 / 示例填充 / 清空）
    // 不会触发原生 input 事件，overlay 无法自动重绘；外部调用此钩子强制刷新。
    textarea.__daxHlUpdate = update;

    var raf = null;
    function update() {
      raf = null;
      // 重新同步关键样式：textarea 在初次 attach 时可能处于隐藏 tab（display:none），
      // 此时 getComputedStyle 拿到的是隐藏态度量；待面板可见后刷新时重新复制即可对齐字符。
      copyStyle(textarea, backdrop, [
        'fontFamily', 'fontSize', 'fontWeight', 'lineHeight',
        'padding', 'border', 'boxSizing', 'letterSpacing', 'tabSize'
      ]);
      backdrop.innerHTML = tokenizeDax(textarea.value);
      backdrop.scrollTop = textarea.scrollTop;
      backdrop.scrollLeft = textarea.scrollLeft;
    }
    function schedule() { if (raf == null) raf = requestAnimationFrame(update); }

    textarea.addEventListener('input', schedule);
    textarea.addEventListener('scroll', function () {
      backdrop.scrollTop = textarea.scrollTop;
      backdrop.scrollLeft = textarea.scrollLeft;
    });
    // 初始渲染（含已有内容）
    update();
  }

  // 浏览器全局接口
  if (typeof window !== 'undefined') {
    window.tokenizeDax = tokenizeDax;
    window.applyDaxHighlight = applyDaxHighlight;
    window.attachDaxHighlight = attachDaxHighlight;
    // 程序化改动 textarea.value 后强制重绘 overlay（见 attachDaxHighlight 内 __daxHlUpdate）
    window.refreshDaxHighlight = function (el) {
      if (el && typeof el.__daxHlUpdate === 'function') el.__daxHlUpdate();
    };
  }
  // 便于 node 单测
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { tokenizeDax: tokenizeDax };
  }
})();
