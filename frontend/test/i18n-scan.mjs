// ============================================================
// i18n-scan.mjs — i18n 门禁共享扫描工具（零 npm 依赖）
// ------------------------------------------------------------
// 被 i18n-check.mjs（全量检查）与 i18n-staged.mjs（提交前检查）共用：
//   · scanJs    ：JS 源码 → 翻译 key 引用 + 裸中文字符串字面量
//   · scanHtml  ：HTML → 文本节点/属性里的裸中文 + 内联脚本
//   · scanRust  ：Rust 源码 → 错误码 key（nx_err/nx_errp/classified）+ 裸中文字符串
// 排除规则：注释、正则字面量、console.* 调用参数、测试代码（tests/、#[cfg(test)]）、
//           Rust 里带错误码的 fallback 原文（nx_err/nx_errp/marked_error/classified）、
//           显式豁免块（源码注释 `// i18n-exempt-begin: <理由>` 到 `// i18n-exempt-end`，
//           仅用于不面向界面语言的内部数据/提示词，须在注释里写明理由）。
// ============================================================
import fs from 'node:fs';
import path from 'node:path';

export const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
export const KEY_RE = /^(errors|chat|settings|updater|model_health|cloud)\.[a-z0-9_]+(\.[a-z0-9_]+)*$/;

export function hasCJK(s) { return CJK_RE.test(String(s || '')); }

export function decodeJsEscapes(raw) {
  return raw.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|\r?\n|[nrtbfv0'"\\`$])/g, (m, e) => {
    if (e === 'n') return '\n';
    if (e === 'r') return '\r';
    if (e === 't') return '\t';
    if (e === 'b') return '\b';
    if (e === 'f') return '\f';
    if (e === 'v') return '\v';
    if (e === '0') return '\0';
    if (e === '\n' || e === '\r\n') return '';
    if (e[0] === 'u' && e[1] === '{') {
      try { return String.fromCodePoint(parseInt(e.slice(2, -1), 16)); } catch (_) { return m; }
    }
    if (e[0] === 'u' || e[0] === 'x') {
      try { return String.fromCharCode(parseInt(e.slice(1), 16)); } catch (_) { return m; }
    }
    return e;
  });
}

function decodeRustEscapes(raw) {
  return raw.replace(/\\(u\{[0-9a-fA-F]+\}|x[0-9a-fA-F]{2}|\r?\n|[nrt0'"\\])/g, (m, e) => {
    if (e === 'n') return '\n';
    if (e === 'r') return '\r';
    if (e === 't') return '\t';
    if (e === '0') return '\0';
    if (e === '\n' || e === '\r\n') return '';
    if (e[0] === 'u' && e[1] === '{') {
      try { return String.fromCodePoint(parseInt(e.slice(2, -1), 16)); } catch (_) { return m; }
    }
    if (e[0] === 'x') {
      try { return String.fromCharCode(parseInt(e.slice(1), 16)); } catch (_) { return m; }
    }
    return e;
  });
}

const REGEX_PREV = new Set(['', '(', '[', '{', ',', ';', ':', '=', '!', '&', '|', '?', '+', '-', '*', '%', '^', '~', '<', '>']);
const REGEX_KEYWORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

// ------------------------------------------------------------
// JS 扫描
// ------------------------------------------------------------
export function scanJs(src, opts = {}) {
  const baseLine = opts.baseLine || 0;
  const file = opts.file || '';
  const out = { keys: [], chinese: [] };
  const n = src.length;
  let i = 0;
  let line = baseLine + 1;
  let lastSig = '';
  let lastWord = '';
  const parenStack = [];
  let pendingConsole = false;
  let exempt = false;
  const inConsole = () => parenStack.some((p) => p.console);

  const addLiteral = (value, startLine) => {
    if (KEY_RE.test(value)) out.keys.push({ key: value, line: startLine, file });
    if (hasCJK(value) && !inConsole() && !exempt) out.chinese.push({ text: value, line: startLine, file });
  };

  const skipTemplateExpr = () => {
    // i 指向 `${` 之后的第一个字符；跳到匹配的 `}`
    let depth = 1;
    while (i < n && depth > 0) {
      const c = src[i];
      if (c === '\n') { line++; i++; continue; }
      if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '/' && src[i + 1] === '*') { i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; } i += 2; continue; }
      if (c === "'" || c === '"') { i = skipQuoted(src, i, c, () => line++); continue; }
      if (c === '`') { i = skipTemplateRaw(src, i, () => line++); continue; }
      if (c === '{') depth++;
      else if (c === '}') depth--;
      i++;
    }
  };

  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') { i++; continue; }
    // 注释（同时识别显式豁免块标记）
    if (c === '/' && src[i + 1] === '/') {
      let j = i;
      while (j < n && src[j] !== '\n') j++;
      const comment = src.slice(i, j);
      if (comment.includes('i18n-exempt-begin')) exempt = true;
      else if (comment.includes('i18n-exempt-end')) exempt = false;
      i = j;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; }
      i += 2;
      continue;
    }
    // 字符串
    if (c === "'" || c === '"') {
      const startLine = line;
      const start = i;
      i++;
      let raw = '';
      while (i < n && src[i] !== c) {
        if (src[i] === '\\') {
          if (src[i + 1] === '\n') { line++; i += 2; raw += '\\\n'; continue; }
          raw += src[i] + (src[i + 1] || '');
          i += 2;
          continue;
        }
        if (src[i] === '\n') line++;
        raw += src[i];
        i++;
      }
      i++; // closing quote
      if (start >= 0) addLiteral(decodeJsEscapes(raw), startLine);
      lastSig = 'w'; lastWord = '';
      continue;
    }
    // 模板字符串
    if (c === '`') {
      const startLine = line;
      i++;
      let chunk = '';
      while (i < n && src[i] !== '`') {
        if (src[i] === '\\') {
          if (src[i + 1] === '\n') { line++; i += 2; continue; }
          chunk += src[i] + (src[i + 1] || '');
          i += 2;
          continue;
        }
        if (src[i] === '$' && src[i + 1] === '{') {
          if (hasCJK(decodeJsEscapes(chunk)) && !inConsole() && !exempt) out.chinese.push({ text: decodeJsEscapes(chunk), line: startLine, file });
          chunk = '';
          i += 2;
          skipTemplateExpr();
          continue;
        }
        if (src[i] === '\n') line++;
        chunk += src[i];
        i++;
      }
      i++; // closing backtick
      const val = decodeJsEscapes(chunk);
      if (KEY_RE.test(val)) out.keys.push({ key: val, line: startLine, file });
      if (hasCJK(val) && !inConsole() && !exempt) out.chinese.push({ text: val, line: startLine, file });
      lastSig = 'w'; lastWord = '';
      continue;
    }
    // 正则字面量
    if (c === '/' && (REGEX_PREV.has(lastSig) || REGEX_KEYWORDS.has(lastWord))) {
      i++;
      let inClass = false;
      while (i < n && src[i] !== '\n') {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === '[') inClass = true;
        else if (src[i] === ']') inClass = false;
        else if (src[i] === '/' && !inClass) { i++; break; }
        i++;
      }
      while (i < n && /[a-z]/i.test(src[i])) i++;
      lastSig = 'w'; lastWord = '';
      continue;
    }
    // 标识符 / 关键字
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < n && /[\w$]/.test(src[j])) j++;
      const word = src.slice(i, j);
      if (word === 'console') {
        const m = /^\s*\.\s*(log|warn|error|info|debug|trace)\s*\(/.exec(src.slice(j));
        if (m) {
          i = j + m[0].length;
          pendingConsole = true;
          lastSig = ''; lastWord = '';
          continue;
        }
      }
      lastWord = word; lastSig = 'w';
      i = j;
      continue;
    }
    if (c === '(') {
      parenStack.push({ console: pendingConsole });
      pendingConsole = false;
      lastSig = '('; lastWord = '';
      i++;
      continue;
    }
    if (c === ')') {
      parenStack.pop();
      lastSig = ')'; lastWord = '';
      i++;
      continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < n && /[\w.]/.test(src[j])) j++;
      i = j;
      lastSig = 'w'; lastWord = '';
      continue;
    }
    lastSig = c; lastWord = '';
    i++;
  }
  return out;
}

function skipQuoted(src, i, q, onNewline) {
  const n = src.length;
  i++;
  while (i < n && src[i] !== q) {
    if (src[i] === '\\') { if (src[i + 1] === '\n') onNewline(); i += 2; continue; }
    if (src[i] === '\n') onNewline();
    i++;
  }
  return i + 1;
}

function skipTemplateRaw(src, i, onNewline) {
  const n = src.length;
  i++;
  while (i < n && src[i] !== '`') {
    if (src[i] === '\\') { if (src[i + 1] === '\n') onNewline(); i += 2; continue; }
    if (src[i] === '$' && src[i + 1] === '{') {
      i += 2;
      let depth = 1;
      while (i < n && depth > 0) {
        const c = src[i];
        if (c === '\n') { onNewline(); i++; continue; }
        if (c === "'" || c === '"') { i = skipQuoted(src, i, c, onNewline); continue; }
        if (c === '`') { i = skipTemplateRaw(src, i, onNewline); continue; }
        if (c === '{') depth++;
        else if (c === '}') depth--;
        i++;
      }
      continue;
    }
    if (src[i] === '\n') onNewline();
    i++;
  }
  return i + 1;
}

// ------------------------------------------------------------
// HTML 扫描（文本节点 + 属性值 + 内联 <script>；忽略注释与 <style>）
// ------------------------------------------------------------
export function scanHtml(html, opts = {}) {
  const file = opts.file || '';
  const out = { keys: [], chinese: [] };
  const n = html.length;
  // 预计算行首偏移，lineAt 用二分查找（避免 O(n^2)）
  const lineStarts = [0];
  for (let k = 0; k < n; k++) if (html[k] === '\n') lineStarts.push(k + 1);
  const lineAt = (pos) => {
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= pos) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  };
  let i = 0;
  let textStart = 0;
  const flushText = (end) => {
    const raw = html.slice(textStart, end);
    if (!raw) return;
    // 逐行记录含中文的文本段（按行拆分，避免把整段 HTML 空白算进去）
    const startLine = lineAt(textStart);
    raw.split('\n').forEach((seg, idx) => {
      const t = seg.trim();
      if (t && hasCJK(t)) out.chinese.push({ text: t, line: startLine + idx, file });
    });
  };
  while (i < n) {
    if (html[i] === '<') {
      // 注释
      if (html.startsWith('<!--', i)) {
        flushText(i);
        const end = html.indexOf('-->', i + 4);
        i = end < 0 ? n : end + 3;
        textStart = i;
        continue;
      }
      // style / script
      if (/^<style\b/i.test(html.slice(i, i + 6))) {
        flushText(i);
        const relEnd = html.slice(i).search(/<\/style\s*>/i);
        const end = relEnd < 0 ? -1 : i + relEnd;
        i = end < 0 ? n : end + 1;
        // 跳过 </style>
        const close = html.indexOf('>', i);
        i = close < 0 ? n : close + 1;
        textStart = i;
        continue;
      }
      if (/^<script\b/i.test(html.slice(i, i + 7))) {
        flushText(i);
        const openEnd = html.indexOf('>', i);
        const contentStart = openEnd < 0 ? n : openEnd + 1;
        const close = html.slice(contentStart).search(/<\/script\s*>/i);
        const contentEnd = close < 0 ? n : contentStart + close;
        const inline = html.slice(contentStart, contentEnd);
        const baseLine = lineAt(contentStart) - 1;
        const js = scanJs(inline, { file, baseLine });
        out.keys.push(...js.keys);
        out.chinese.push(...js.chinese);
        const afterClose = close < 0 ? n : html.indexOf('>', contentEnd);
        i = afterClose < 0 ? n : afterClose + 1;
        textStart = i;
        continue;
      }
      // 普通标签：扫描属性
      flushText(i);
      const tagEnd = findTagEnd(html, i);
      const tag = html.slice(i, tagEnd + 1);
      const attrRe = /([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let m;
      while ((m = attrRe.exec(tag))) {
        const val = m[2] !== undefined ? m[2] : m[3];
        if (val && hasCJK(val)) {
          const pos = i + m.index;
          out.chinese.push({ text: val.trim(), line: lineAt(pos), file });
        }
      }
      i = tagEnd + 1;
      textStart = i;
      continue;
    }
    i++;
  }
  flushText(n);
  return out;
}

function findTagEnd(html, i) {
  const n = html.length;
  let q = '';
  i++;
  while (i < n) {
    const c = html[i];
    if (q) { if (c === q) q = ''; i++; continue; }
    if (c === '"' || c === "'") { q = c; i++; continue; }
    if (c === '>') return i;
    i++;
  }
  return n - 1;
}

// ------------------------------------------------------------
// Rust 扫描
// ------------------------------------------------------------
function rustSkipBalanced(src, openIdx, openCh, closeCh) {
  const n = src.length;
  let depth = 0;
  let i = openIdx;
  while (i < n) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      let d = 1; i += 2;
      while (i < n && d > 0) {
        if (src[i] === '/' && src[i + 1] === '*') { d++; i += 2; continue; }
        if (src[i] === '*' && src[i + 1] === '/') { d--; i += 2; continue; }
        i++;
      }
      continue;
    }
    if (c === 'r' && (src[i + 1] === '"' || src[i + 1] === '#')) {
      const m = /^r(#*)"/.exec(src.slice(i));
      if (m) {
        const close = '"' + m[1];
        const end = src.indexOf(close, i + m[0].length);
        i = end < 0 ? n : end + close.length;
        continue;
      }
    }
    if (c === '"') { i = rustSkipString(src, i); continue; }
    if (c === "'") {
      // 字符字面量 vs 生命周期
      const m = /^'(?:\\(?:u\{[0-9a-fA-F]+\}|x[0-9a-fA-F]{2}|.)|[^'\\\n])'/.exec(src.slice(i));
      if (m) { i += m[0].length; continue; }
      i++; continue;
    }
    if (c === openCh) depth++;
    else if (c === closeCh) { depth--; if (depth === 0) return i; }
    i++;
  }
  return n - 1;
}

function rustSkipString(src, i) {
  // i 指向开头的双引号
  const n = src.length;
  i++;
  while (i < n) {
    if (src[i] === '\\') { i += 2; continue; }
    if (src[i] === '"') return i + 1;
    i++;
  }
  return n;
}

function buildRustRanges(src) {
  // 测试模块范围
  const tests = [];
  const testRe = /#\[\s*cfg\s*\(\s*test\s*\)\s*\]/g;
  let m;
  while ((m = testRe.exec(src))) {
    let k = m.index + m[0].length;
    // 跳过后续属性与空白
    for (;;) {
      while (k < src.length && /\s/.test(src[k])) k++;
      if (src[k] === '#') {
        const b = src.indexOf('[', k);
        if (b < 0) break;
        const e = rustSkipBalanced(src, b, '[', ']');
        k = e + 1;
        continue;
      }
      break;
    }
    const brace = src.indexOf('{', k);
    if (brace < 0) continue;
    const end = rustSkipBalanced(src, brace, '{', '}');
    tests.push([m.index, end + 1]);
    testRe.lastIndex = end + 1;
  }
  // 带错误码 fallback 的调用范围
  const keyed = [];
  const callRe = /\b(?:nx_errp?|marked_error|classified)\s*\(/g;
  while ((m = callRe.exec(src))) {
    const open = src.indexOf('(', m.index);
    const end = rustSkipBalanced(src, open, '(', ')');
    keyed.push([m.index, end + 1]);
  }
  return { tests, keyed };
}

export function scanRust(src, opts = {}) {
  const file = opts.file || '';
  const out = { keys: [], chinese: [] };
  const { tests, keyed } = buildRustRanges(src);
  const inRanges = (ranges, pos) => ranges.some(([a, b]) => pos >= a && pos < b);
  // 错误码 key（注释里的不算：先粗略去掉行注释/块注释再匹配）
  const codeSrc = stripRustComments(src);
  const errRe = /\bnx_errp?\(\s*"([A-Z][A-Z0-9_]+)"/g;
  let m;
  while ((m = errRe.exec(codeSrc))) {
    const code = m[1];
    const key = code.startsWith('CHAT_') ? 'chat.' + code.slice(5).toLowerCase() : 'errors.' + code.toLowerCase();
    out.keys.push({ key, line: 0, file });
  }
  const classRe = /\bclassified\(\s*"([a-z_]+)"/g;
  while ((m = classRe.exec(codeSrc))) {
    out.keys.push({ key: 'chat.error.' + m[1], line: 0, file });
  }

  // 裸中文字符串字面量
  const n = src.length;
  let i = 0;
  let line = 1;
  let exempt = false;
  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === '/' && src[i + 1] === '/') {
      let j = i;
      while (j < n && src[j] !== '\n') j++;
      const comment = src.slice(i, j);
      if (comment.includes('i18n-exempt-begin')) exempt = true;
      else if (comment.includes('i18n-exempt-end')) exempt = false;
      i = j;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      let d = 1; i += 2;
      while (i < n && d > 0) {
        if (src[i] === '\n') line++;
        if (src[i] === '/' && src[i + 1] === '*') { d++; i += 2; continue; }
        if (src[i] === '*' && src[i + 1] === '/') { d--; i += 2; continue; }
        i++;
      }
      continue;
    }
    // raw string
    if (c === 'r' && (src[i + 1] === '"' || src[i + 1] === '#') && !/[A-Za-z0-9_]/.test(src[i - 1] || '')) {
      const rm = /^r(#*)"/.exec(src.slice(i));
      if (rm) {
        const startLine = line;
        const startPos = i;
        const close = '"' + rm[1];
        const bodyStart = i + rm[0].length;
        const end = src.indexOf(close, bodyStart);
        const body = src.slice(bodyStart, end < 0 ? n : end);
        for (const ch of body) if (ch === '\n') line++;
        if (hasCJK(body) && !exempt && !inRanges(tests, startPos) && !inRanges(keyed, startPos)) {
          out.chinese.push({ text: body, line: startLine, file });
        }
        i = end < 0 ? n : end + close.length;
        continue;
      }
    }
    // 普通字符串（含 b"..."）
    if (c === '"') {
      const startLine = line;
      const startPos = i;
      let raw = '';
      i++;
      while (i < n) {
        if (src[i] === '\\') {
          if (src[i + 1] === '\n') { line++; i += 2; raw += '\\\n'; continue; }
          raw += src[i] + (src[i + 1] || '');
          i += 2;
          continue;
        }
        if (src[i] === '\n') line++;
        if (src[i] === '"') { i++; break; }
        raw += src[i];
        i++;
      }
      const val = decodeRustEscapes(raw);
      // 错误码字面量（含 AAD 错误表这类以变量传入 nx_errp 的码）→ 字典 key
      if (/^(CMD|CLOUD|CHAT|AGENT|FP)_[A-Z0-9_]+$/.test(val)) {
        const key = val.startsWith('CHAT_') ? 'chat.' + val.slice(5).toLowerCase() : 'errors.' + val.toLowerCase();
        out.keys.push({ key, line: startLine, file });
      }
      if (hasCJK(val) && !exempt && !inRanges(tests, startPos) && !inRanges(keyed, startPos)) {
        out.chinese.push({ text: val, line: startLine, file });
      }
      continue;
    }
    if (c === "'") {
      const cm = /^'(?:\\(?:u\{[0-9a-fA-F]+\}|x[0-9a-fA-F]{2}|.)|[^'\\\n])'/.exec(src.slice(i));
      if (cm) { i += cm[0].length; continue; }
    }
    i++;
  }
  return out;
}

function stripRustComments(src) {
  const n = src.length;
  let out = '';
  let i = 0;
  while (i < n) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      let d = 1; i += 2;
      while (i < n && d > 0) {
        if (src[i] === '/' && src[i + 1] === '*') { d++; i += 2; continue; }
        if (src[i] === '*' && src[i + 1] === '/') { d--; i += 2; continue; }
        i++;
      }
      continue;
    }
    if (c === '"') { const e = rustSkipString(src, i); out += src.slice(i, e); i = e; continue; }
    out += c; i++;
  }
  return out;
}

// ------------------------------------------------------------
// 文件遍历
// ------------------------------------------------------------
export function walkFiles(root, dirRel, filter) {
  const out = [];
  const walk = (rel) => {
    const full = path.join(root, rel);
    let entries;
    try { entries = fs.readdirSync(full, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      const childRel = rel ? path.join(rel, e.name) : e.name;
      if (e.isDirectory()) {
        if (e.name === 'node_modules' || e.name === 'target' || e.name === '.git') continue;
        walk(childRel);
      } else if (!filter || filter(childRel, e.name)) {
        out.push(childRel.replace(/\\/g, '/'));
      }
    }
  };
  walk(dirRel);
  return out.sort();
}
