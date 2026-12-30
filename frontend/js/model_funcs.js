// ==================== FILE: src/dax_cli/gui/js/model_funcs.js ====================


// 注意：Mermaid 的初始化不再在文件顶部无条件执行，而是集中在 ensureMermaid()
// 中按需完成（静态引入可用时复用全局对象，否则动态注入并初始化），详见该函数。

// 全局变量
let currentZoomLevel = 1.0;
let isPanning = false;
let startX = 0, startY = 0;
let scrollLeftStart = 0, scrollTopStart = 0;
// 画布平移偏移（屏幕像素），替代 scrollLeft/Top，避开 flex 居中导致的滚动受限
let panX = 0, panY = 0;
let panXStart = 0, panYStart = 0;

// 记录图tables原始尺寸
let originalGraphWidth = 0;
let originalGraphHeight = 0;

// --- Tab 1: Overview (编辑与自动补全增强版) ---
let isOverviewEditMode = false;
// ============ DAX 代码补全引擎（方法对齐 DAX Studio：行状态解析 + 元数据驱动候选） ============
// 全局状态
let currentDaxContext = null;        // parseDaxLine 的结果
let currentAutocompleteItems = [];    // 当前候选列tables
let autocompleteActiveIndex = -1;     // 键盘高亮项
let currentDaxTextarea = null;        // 当前触发补全的输入框（概览或新增弹窗）
let currentDaxMenu = null;            // 当前补全浮窗元素（与输入框配对）

// 行状态枚举（对应 DAX Studio DaxLineParser.LineState）
const DAX_STATE = {
  STRING: 'String', TABLE: 'Table', TABLE_CLOSED: 'TableClosed',
  COLUMN: 'Column', COLUMN_CLOSED: 'ColumnClosed',
  MEASURE: 'Measure', MEASURE_CLOSED: 'MeasureClosed',
  LETTER: 'Letter', DIGIT: 'Digit', OTHER: 'Other', NOTSET: 'NotSet', DMV: 'Dmv'
};

const DAX_DELIMS = " =(+-*/<>^%&|,:;)\t";

// 解析光标前的一行，判断当前补全上下文（复刻 DAX Studio 的逐字符状态机）
function parseDaxLine(text, caret) {
  // 当前行的起始偏移：必须取「光标之前最近的换行」，而不是全文最后一个换行。
  // 旧实现用 text.lastIndexOf('\n')，在多行tables达式里会指向最后一行，导致：
  //   ① substring(lineStart, caret) 因参数交换取到错误片段；
  //   ② col = caret - lineStart 变成负数 → 行状态机一次都不跑 → state 恒为 NotSet
  //      → 除最后一行外，补全永远不触发（tables现为「有时候不弹」）。
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1;
  const line = text.substring(lineStart, caret);
  const col = caret - lineStart;

  let state = DAX_STATE.NOTSET;
  let inString = false;
  let tableName = '';
  let stringStart = -1;        // 当前字符串字面量开引号的位置（用于"值上下文"补全）
  let i = 0;

  for (i = 0; i < col; i++) {
    const c = line[i];
    if (inString) { if (c === '"') inString = false; continue; }
    if (c === '"') { inString = true; state = DAX_STATE.STRING; stringStart = i; continue; }

    if (c === '[') {
      const prev = state;
      if (prev === DAX_STATE.LETTER || prev === DAX_STATE.DIGIT || prev === DAX_STATE.TABLE || prev === DAX_STATE.TABLE_CLOSED) {
        tableName = _daxPrecedingTableName(line, i);
        state = DAX_STATE.COLUMN;
      } else {
        state = DAX_STATE.MEASURE;
      }
      continue;
    }
    if (c === ']') {
      if (state === DAX_STATE.COLUMN) state = DAX_STATE.COLUMN_CLOSED;
      else if (state === DAX_STATE.MEASURE) state = DAX_STATE.MEASURE_CLOSED;
      continue;
    }
    if (c === "'") {
      if (state !== DAX_STATE.TABLE) { state = DAX_STATE.TABLE; }
      else { state = DAX_STATE.TABLE_CLOSED; }
      continue;
    }
    if (DAX_DELIMS.indexOf(c) >= 0) {
      if (state !== DAX_STATE.TABLE && state !== DAX_STATE.COLUMN && state !== DAX_STATE.MEASURE) {
        state = DAX_STATE.OTHER;
      }
      continue;
    }
    if (c === '.') {
      const w = _daxPrecedingWord(line, i);
      if (w.toUpperCase() === '$SYSTEM') { state = DAX_STATE.DMV; continue; }
      if (state !== DAX_STATE.TABLE && state !== DAX_STATE.COLUMN && state !== DAX_STATE.MEASURE) state = DAX_STATE.OTHER;
      continue;
    }
    if (/[A-Za-z0-9_]/.test(c)) {
      if (state === DAX_STATE.TABLE_CLOSED || state === DAX_STATE.COLUMN_CLOSED || state === DAX_STATE.MEASURE_CLOSED) {
        state = /[0-9]/.test(c) ? DAX_STATE.DIGIT : DAX_STATE.LETTER; // 闭合后再输入 → 新词
      } else if (state !== DAX_STATE.TABLE && state !== DAX_STATE.COLUMN && state !== DAX_STATE.MEASURE) {
        state = /[0-9]/.test(c) ? DAX_STATE.DIGIT : DAX_STATE.LETTER;
      }
      continue;
    }
    if (state !== DAX_STATE.TABLE && state !== DAX_STATE.COLUMN && state !== DAX_STATE.MEASURE) state = DAX_STATE.OTHER;
  }

  // 计算Replace起点（绝对位置）与正在输入的词前缀
  let startOffset = caret;
  let prefix = '';
  if (state === DAX_STATE.TABLE) {
    const q = line.lastIndexOf("'", col - 1);
    startOffset = lineStart + q + 1;
    prefix = line.substring(q + 1, col);
  } else if (state === DAX_STATE.TABLE_CLOSED) {
    const q = line.lastIndexOf("'", col - 1);
    startOffset = lineStart + q;
    prefix = line.substring(q, col);
  } else if (state === DAX_STATE.COLUMN || state === DAX_STATE.MEASURE ||
             state === DAX_STATE.COLUMN_CLOSED || state === DAX_STATE.MEASURE_CLOSED) {
    const b = line.lastIndexOf("[", col - 1);
    startOffset = lineStart + b;          // 含 '['
    prefix = line.substring(b + 1, col);  // 不含 '['
  } else if (state === DAX_STATE.LETTER || state === DAX_STATE.DIGIT || state === DAX_STATE.OTHER) {
    let s = col;
    // 含 '.'：支持 INFO.TABLES 这类带命名空间的函数补全（输入 info. 后仍能继续补全）
    while (s > 0 && /[A-Za-z0-9_.]/.test(line[s - 1])) s--;
    startOffset = lineStart + s;
    prefix = line.substring(s, col);
  } else if (state === DAX_STATE.STRING) {
    // 字符串字面量内部：startOffset 为开引号之后、caret 之前（即正在输入的部分值）
    startOffset = (stringStart >= 0 ? lineStart + stringStart + 1 : caret);
    prefix = (stringStart >= 0 ? line.substring(stringStart + 1, col) : '');
  }

  // 光标是否真正处于「未闭合」的字符串字面量内部（闭合后 inString=false，不应触发补全）
  const insideString = inString;

  // 值上下文：光标位于未闭合字符串内、且左侧是 `列 = "` 或 `列 IN { "` 形态
  let valueCtx = null;
  if (insideString && stringStart >= 0) {
    valueCtx = _daxColumnRefBeforeValue(text, lineStart + stringStart);
  }

  return { state, tableName: tableName.trim(), startOffset, endOffset: caret, prefix: prefix.toLowerCase(), quotePos: (stringStart >= 0 ? lineStart + stringStart : -1), insideString, valueCtx, text, caret };
}

// ============ DAX 注释扫描（用于把注释作为 VAR 变量的补全说明） ============
// 建立行起始偏移索引，便于 O(log n) 定位「某个位置属于第几行」。
function _daxBuildLineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return starts;
}

// 二分查找 pos 所在的行号（0 基）
function _daxLineOf(starts, pos) {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= pos) lo = mid; else hi = mid - 1;
  }
  return lo;
}

// 取第 line 行内容的结束偏移（不含换行符本身）
function _daxLineEnd(text, starts, line) {
  return (line + 1 < starts.length) ? starts[line + 1] - 1 : text.length;
}

// 扫描 DAX 源码中的注释与字符串字面量（两者都会干扰 VAR 识别，必须先剥离）。
// 返回 { comments, strings }：
//   comments: [{ start, end, text, kind, startLine, endLine, pure }]
//     kind='line' tables示 // 行注释；kind='block' tables示 /* */ 块注释（可能是多行）。
//     text 为去掉注释标记后的正文（多行折叠为单行空格分隔）。
//     pure=true tables示该注释独占一行（前面只有空白），用于区分「整行注释」与「行尾注释」。
//   strings: [{ start, end }] 字符串字面量区间（不含引号）。
function _daxScanText(text, starts) {
  const comments = [];
  const strings = [];
  const n = text.length;
  let i = 0;
  let inStr = false;
  while (i < n) {
    const c = text[i];
    if (inStr) {
      if (c === '"') {
        // DAX 用 "" tables示字符串内的引号
        if (text[i + 1] === '"') { i += 2; continue; }
        inStr = false;
        // 闭合「最近的未闭合」区间，而不是再 push 一个新区间：
        // 旧实现 push {start:开引号后, end:闭引号前} 的新条目，而开引号时已 push
        // 过 {start, end:-1} 的占位条目，占位条目在末尾被统一补成 end=n —— 结果
        // 是第一个字符串字面量之后的整个尾部都被当成「字符串内部」，VAR 提取
        // 把其后所有 VAR 声明全部误判丢弃（补全候选丢失）。
        if (strings.length && strings[strings.length - 1].end < 0) {
          strings[strings.length - 1].end = i;
        } else {
          strings.push({ start: i, end: i });
        }
      }
      i++;
      continue;
    }
    if (c === '"') {
      inStr = true;
      strings.push({ start: i + 1, end: -1 });
      i++;
      continue;
    }
    if (c === '/' && text[i + 1] === '/') {
      const s = i;
      let e = i + 2;
      while (e < n && text[e] !== '\n') e++;
      let te = e;
      while (te > s + 2 && (text[te - 1] === '\r')) te--;
      const sl = _daxLineOf(starts, s);
      comments.push({
        start: s, end: e, kind: 'line',
        text: text.substring(s + 2, te).trim(),
        startLine: sl, endLine: sl,
        pure: text.substring(starts[sl], s).trim() === '',
      });
      i = e;
      continue;
    }
    // DAX 也允许 -- 行注释（与 // 等价）：不识别会把注释掉的 VAR 当成真实声明
    if (c === '-' && text[i + 1] === '-') {
      const s = i;
      let e = i + 2;
      while (e < n && text[e] !== '\n') e++;
      let te = e;
      while (te > s + 2 && (text[te - 1] === '\r')) te--;
      const sl = _daxLineOf(starts, s);
      comments.push({
        start: s, end: e, kind: 'line',
        text: text.substring(s + 2, te).trim(),
        startLine: sl, endLine: sl,
        pure: text.substring(starts[sl], s).trim() === '',
      });
      i = e;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const s = i;
      const close = text.indexOf('*/', i + 2);
      const e = close < 0 ? n : close + 2;
      const inner = close < 0 ? text.substring(i + 2) : text.substring(i + 2, close);
      const sl = _daxLineOf(starts, s);
      comments.push({
        start: s, end: e, kind: 'block',
        text: inner.replace(/\s+/g, ' ').trim(),
        startLine: sl, endLine: _daxLineOf(starts, Math.max(s, e - 1)),
        pure: text.substring(starts[sl], s).trim() === '',
      });
      i = e;
      continue;
    }
    i++;
  }
  // 修正字符串区间（未闭合时 end 保持 -1，视为延伸到结尾）
  for (const st of strings) if (st.end < 0) st.end = n;
  return { comments, strings };
}

// 判断 pos 是否落在某个区间集合内
function _daxInRanges(ranges, pos) {
  for (const r of ranges) if (pos >= r.start && pos < r.end) return true;
  return false;
}

// 从 fromLine 起（沿 dir 方向）收集连续的「独占整行」的注释。
// dir=1 向下收集（VAR 的 "=" 行之后紧跟的注释行）；dir=-1 向上收集（VAR 上一行的文档注释）。
// free 为可选的占用过滤函数（返回 false tables示该注释已被别的 VAR 占用）。
// 返回命中的注释对象数组（可能为空）。
function _daxCollectPureComments(comments, fromLine, dir, free) {
  if (fromLine < 0) return [];
  const ok = free || (() => true);
  const out = [];
  let expect = fromLine;
  if (dir > 0) {
    for (const b of comments) {
      if (b.startLine < expect) continue;
      if (b.startLine > expect) break;
      if (!b.pure) break;
      if (!ok(b)) break;
      out.push(b);
      expect = b.endLine + 1;
    }
  } else {
    for (let k = comments.length - 1; k >= 0; k--) {
      const b = comments[k];
      if (b.endLine > expect) continue;
      if (b.endLine < expect) break;
      if (!b.pure) break;
      if (!ok(b)) break;
      out.unshift(b);
      expect = b.startLine - 1;
    }
  }
  return out;
}

// 取某个 VAR 声明对应的注释说明（作为补全候选的描述文字）。
// 规则（按优先级）：
//   1) 同一行的行尾注释：VAR x = 1 // 说明
//   2) 若 "=" 之后本行没有内容（值tables达式换行续写），则紧随其后的整行注释属于该 VAR
//      —— 形如：
//         VAR __base =
//         // 一些说明
//   3) 紧邻上一行的整行注释（文档注释风格）：// 说明 \n VAR x = 1
// used 为已被其他 VAR 占用的注释集合（按注释 start 记录），保证一条注释只归属一个变量。
function _daxVarComment(text, starts, comments, varStart, eqPos, used) {
  const varLine = _daxLineOf(starts, varStart);
  const eqLine = _daxLineOf(starts, eqPos);
  const varLineEnd = _daxLineEnd(text, starts, varLine);
  const free = (b) => !used.has(b.start);

  // 规则 1：同一行的行尾注释
  for (const b of comments) {
    if (b.start >= varStart && b.start < varLineEnd) {
      used.add(b.start);
      return b.text;
    }
  }

  // 规则 2："=" 行之后紧跟的整行注释
  const eqLineEnd = _daxLineEnd(text, starts, eqLine);
  if (text.substring(eqPos + 1, eqLineEnd).replace(/\r/g, '').trim() === '') {
    const picked = _daxCollectPureComments(comments, eqLine + 1, 1, free);
    if (picked) {
      picked.forEach((b) => used.add(b.start));
      return picked.map((b) => b.text).join(' ').trim();
    }
  }

  // 规则 3：上一行的文档注释
  const picked = _daxCollectPureComments(comments, varLine - 1, -1, free);
  if (picked) {
    picked.forEach((b) => used.add(b.start));
    return picked.map((b) => b.text).join(' ').trim();
  }

  return '';
}

// 从 DAX tables达式中提取「当前光标之前」已定义的 VAR 变量（供补全使用）。
// 仅收集 caret 之前的声明：DAX 变量作用域为「声明点之后」，光标前的 VAR 才可被引用；
// 收集全文会引入前向引用（invalid DAX），故严格按 caret 截断。
// 变量名遵循标识符规则（字母/数字/下划线，不能以数字开头），不支持带引号的tables名式写法。
// 返回 [{ name, desc }]：desc 为该变量附近/内部的 DAX 注释正文，可为空串。
// 注释查找使用完整文本（而非 caret 截断），因为注释可能位于 caret 之后（例如刚敲完 "=" 换行写注释）。
function _daxExtractVars(text, caret) {
  const src = (typeof text === 'string') ? text : '';
  const limit = (caret == null) ? src.length : Math.max(0, Math.min(caret, src.length));
  const starts = _daxBuildLineIndex(src);
  const scan = _daxScanText(src, starts);
  const out = [];
  const seen = {};
  const used = new Set();   // 已被占用的注释（一条注释只归属一个 VAR）
  const re = /\bVAR\s+([A-Za-z_][A-Za-z0-9_]*)\s*=/g;
  const head = src.substring(0, limit);
  let m;
  while ((m = re.exec(head)) !== null) {
    // 跳过位于注释或字符串字面量内部的 "VAR"（如被注释掉的 VAR 行、字符串里的 VAR 文本）
    if (_daxInRanges(scan.comments, m.index) || _daxInRanges(scan.strings, m.index)) continue;
    const name = m[1];
    const key = name.toLowerCase();
    if (seen[key]) continue;
    seen[key] = true;
    const eqPos = m.index + m[0].length - 1;   // '=' 的位置
    out.push({ name, desc: _daxVarComment(src, starts, scan.comments, m.index, eqPos, used) });
  }
  return out;
}

// ============ 保存前结构语法校验（离线、即时，镜像后端 html_charts.validate_dax） ============
// 把字符串字面量Replace成 ""，避免字面量内部的引号/括号干扰配平统计。
function _daxMaskStringLiterals(expr) {
  const out = [];
  let i = 0;
  const n = expr.length;
  while (i < n) {
    const ch = expr[i];
    if (ch === '"') {
      i++;
      let closed = false;
      while (i < n) {
        if (expr[i] === '"') {
          if (i + 1 < n && expr[i + 1] === '"') { i += 2; continue; }  // 转义引号 ""
          i++; closed = true; break;
        }
        if (expr[i] === '\r' || expr[i] === '\n') throw new Error('Newline inside a string literal (not allowed in DAX)');
        i++;
      }
      if (!closed) throw new Error('Unclosed string literal');
      out.push('""');
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join('');
}

// 结构语法校验：引号闭合 + 括号配平 + VAR/RETURN 搭配 + 方括号套函数 lint。
// 返回错误字符串数组；空数组tables示通过。与后端 validate_dax 保持同等判定，便于前端离线即时提示。
function _daxStructuralValidate(expr) {
  const errs = [];
  const s = expr == null ? '' : String(expr);
  const qcount = (s.match(/"/g) || []).length;
  if (qcount % 2) errs.push('Odd number of double quotes: there is an unclosed string literal');

  let masked;
  try { masked = _daxMaskStringLiterals(s); }
  catch (e) { return errs.concat([e.message]); }

  const pair = (op, cl, name) => {
    const co = masked.split(op).length - 1;
    const cc = masked.split(cl).length - 1;
    if (co !== cc) errs.push(`${name} unbalanced: ${co} × ${op} / ${cc} × ${cl}`);
  };
  pair('(', ')', 'parentheses');
  pair('[', ']', 'square brackets');

  if (/\[\s*(ABS|FORMAT|IF|SWITCH|MAXX|MINX|SUMX|COUNTROWS|DIVIDE|RANKX|CALCULATE|CONCATENATEX|ADDCOLUMNS|ROUND)\s*\(/i.test(masked)) {
    errs.push('Function expression inside square brackets ([...] can only reference columns/measures, not wrap expressions)');
  }
  if (/\bVAR\s+/.test(masked) && !/\bRETURN\b/.test(masked)) {
    errs.push('VAR declared without RETURN');
  }
  return errs;
}

// 对外入口：捕获异常，永不因校验器自身出错而阻断保存。返回错误数组（空=通过）。
function daxSyntaxErrors(expr) {
  try { return _daxStructuralValidate(expr); }
  catch (e) { return [String((e && e.message) || e)]; }
}

// 回溯 [ 之前的tables名（支持 '带空格的tables' 与普通标识符）
function _daxPrecedingTableName(line, bracketIdx) {
  let s = bracketIdx - 1;
  while (s >= 0 && line[s] === ' ') s--;
  if (s < 0) return '';
  if (line[s] === "'") {
    let st = s - 1;
    while (st >= 0 && line[st] !== "'") st--;
    return st < 0 ? '' : line.substring(st + 1, s);
  }
  let st = s;
  while (st >= 0 && /[A-Za-z0-9_]/.test(line[st])) st--;
  return line.substring(st + 1, s + 1);
}

// 回溯 . 之前的单词
function _daxPrecedingWord(line, idx) {
  let s = idx - 1;
  while (s >= 0 && /[A-Za-z0-9_]/.test(line[s])) s--;
  return line.substring(s + 1, idx);
}

// tables名含空格/特殊字符时加引号（与 DAX Studio 的 DaxName 规则一致）
function _daxQuoteIfNeeded(name) {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return name;
  return "'" + name + "'";
}

// 把字符串值编码为 DAX 字符串字面量的「尾部」（不含开引号，含闭引号，内部 " 转义为 ""）
function _daxQuoteStringLiteral(v) {
  const escaped = String(v == null ? '' : v).replace(/"/g, '""');
  return escaped + '"';
}

// 回溯开引号左侧，判断它是否处于"值上下文"：列 = " 或 列 IN { "
// 返回 { table, column } 或 null。table 可能为 null（需用 _daxResolveTableByColumn 反查）。
function _daxColumnRefBeforeValue(text, quotePos) {
  if (quotePos < 0) return null;
  const lineStart = text.lastIndexOf('\n', quotePos - 1) + 1;
  const left = text.substring(lineStart, quotePos);
  // 匹配 '[Col] =' / '[Col] IN {' / "'Table'[Col] = / IN {"
  const m = left.match(/(?:'([^']+)')?\[([^\]]+)\]\s*(?:in|IN|=)\s*\{?\s*$/);
  if (!m) return null;
  return { table: m[1] || null, column: m[2] };
}

// 已知列名但不知道tables名时，从模型元数据反查所属tables（取第一个匹配；无连接模型时返回 null）
function _daxResolveTableByColumn(column) {
  const tables = (typeof modelData !== 'undefined' && modelData) || [];
  const lower = String(column).toLowerCase();
  for (const t of tables) {
    const kids = (t.children || []);
    if (kids.some(c => (c.type === 'column' || c.type === 'Column') && c.name && c.name.toLowerCase() === lower)) {
      return t.name;
    }
  }
  return null;
}

// 列唯一值补全缓存（键 table|column），避免每次按键都打后端；top_n 限制防止卡顿
const _colValuesCache = {};
let _colValuesReqToken = 0;
const _COL_VALUES_TOPN = 50;

// 值上下文补全：异步拉取列唯一值并弹出菜单（带请求令牌防止上下文切换后旧结果误覆盖）
function fetchColumnValuesAndShow(ta, ctx) {
  const ref = ctx.valueCtx;
  const table = ref.table || _daxResolveTableByColumn(ref.column);
  if (!table) { hideDaxMenu(); return; }
  const key = table + '|' + ref.column;
  const prefix = (ctx.prefix || '').toLowerCase();
  const token = ++_colValuesReqToken;
  currentDaxTextarea = ta;
  currentDaxMenu = document.getElementById(ta.dataset.acMenu || 'dax-autocomplete-menu');
  currentDaxContext = ctx;

  const cached = _colValuesCache[key];
  if (cached) { showValueMenu(ta, ctx, cached, prefix); return; }

  hideDaxMenu();
  if (typeof appBridge !== 'undefined' && appBridge.api && typeof appBridge.api.get_column_values === 'function') {
    Promise.resolve(appBridge.api.get_column_values(table, ref.column, _COL_VALUES_TOPN))
      .then(r => {
        if (token !== _colValuesReqToken) return; // 上下文已变，丢弃过期结果
        if (r && r.success) {
          _colValuesCache[key] = { values: r.values || [], total: r.total || 0, truncated: !!r.truncated };
          showValueMenu(ta, ctx, _colValuesCache[key], prefix);
        } else {
          hideDaxMenu();
        }
      })
      .catch(() => { if (token === _colValuesReqToken) hideDaxMenu(); });
  } else {
    hideDaxMenu();
  }
}

// 用已取到的列唯一值渲染补全菜单（按 prefix 过滤，最多 50 条）
function showValueMenu(ta, ctx, cache, prefix) {
  const p = (prefix || '').toLowerCase();
  let vals = (cache.values || []).filter(v => String(v).toLowerCase().indexOf(p) === 0);
  // 空字符串也作为候选（部分列允许空值）
  if (p === '' && cache.values && cache.values.indexOf('') < 0) {
    // 不主动加空串，保持与模型一致
  }
  vals = vals.slice(0, _COL_VALUES_TOPN);
  if (vals.length === 0) { hideDaxMenu(); return; }
  const items = vals.map(v => ({
    insert: _daxQuoteStringLiteral(v),
    display: (v === '' ? ' (empty string)' : v),
    type: 'value',
    category: 'value',
    description: cache.truncated ? 'Distinct column values (truncated; type to filter)' : 'Distinct column values'
  }));
  showDaxMenu(ta, items);
}

// 根据上下文收集补全候选项（对齐 DAX Studio PopulateCompletionData 的过滤规则）
function gatherDaxCandidates(ctx) {
  const p = ctx.prefix;
  const has = (s) => s && s.toLowerCase().indexOf(p) === 0; // startsWith
  const items = [];
  const tables = (typeof modelData !== 'undefined' && modelData) || [];
  const tableByName = (name) => tables.find(t => t.name.toLowerCase() === name.toLowerCase());

  const columnsOf = (tblName) => {
    const t = tableByName(tblName);
    if (!t || !t.children) return [];
    return t.children.filter(c => c.type === 'column' || c.type === 'Column');
  };
  const eachChild = (pred) => {
    const out = [];
    tables.forEach(t => (t.children || []).forEach(c => { if (pred(c)) out.push({ table: t.name, name: c.name, description: (c && c.description) || '' }); }));
    return out;
  };
  // 补全项副文本：优先用模型自带的描述；无描述时回退为tables名（徽标已显示类型，避免重复“度量值·度量值”）
  const subText = (child, fallback) => ((child && child.description && String(child.description).trim()) ? child.description : fallback);

  const isTableCtx = ctx.state === DAX_STATE.TABLE || ctx.state === DAX_STATE.TABLE_CLOSED;
  const isColumnCtx = ctx.state === DAX_STATE.COLUMN || ctx.state === DAX_STATE.COLUMN_CLOSED;
  const isMeasureCtx = ctx.state === DAX_STATE.MEASURE || ctx.state === DAX_STATE.MEASURE_CLOSED;
  const isWordCtx = ctx.state === DAX_STATE.LETTER || ctx.state === DAX_STATE.DIGIT || ctx.state === DAX_STATE.OTHER;

  if (isTableCtx) {
    // 在 ' 内补全（已输入开引号）时只插名称但需补上闭引号；否则插入带引号引用
    const insideQuote = ctx.state === DAX_STATE.TABLE;
    tables.forEach(t => {
      if (has(t.name)) items.push({ insert: insideQuote ? (t.name + "'") : _daxQuoteIfNeeded(t.name), display: t.name, type: 'table', category: 'table', description: subText(t, '') });
    });
  } else if (isColumnCtx) {
    const cols = ctx.tableName ? columnsOf(ctx.tableName) : eachChild(c => c.type === 'column' || c.type === 'Column');
    cols.forEach(c => { if (has(c.name)) items.push({ insert: '[' + c.name + ']', display: c.name, type: 'column', category: 'column', description: subText(c, '') }); });
  } else if (isMeasureCtx) {
    eachChild(c => c.type === 'measure' || c.type === 'Measure').forEach(m => { if (has(m.name)) items.push({ insert: '[' + m.name + ']', display: m.name, type: 'measure', category: 'measure', description: subText(m, '') }); });
  } else if (isWordCtx) {
    // 默认态：函数 + tables + 关键字（不含列/度量，与 DAX Studio 一致）
    (window.DAX_FUNCTION_LIBRARY || []).forEach(f => {
      if (has(f.name)) items.push({
        insert: f.name, display: f.name,
        type: (f.category === 'Query' ? 'keyword' : 'function'),
        category: f.category,
        description: f.description || '',
        params: f.params || '',
        example: f.example || '',
        docs: f.docs || ''
      });
    });
    tables.forEach(t => { if (has(t.name)) items.push({ insert: _daxQuoteIfNeeded(t.name), display: t.name, type: 'table', category: 'table', description: subText(t, '') }); });
    // 本度量值内用 VAR 定义的局部变量：在标识符位置同样可补全（对齐 DAX Studio 变量建议）
    // 变量的说明文字优先取该 VAR 声明附近/内部的 DAX 注释（// 或 /* */），无注释时用默认文案
    _daxExtractVars(ctx.text, ctx.caret).forEach(v => {
      if (has(v.name)) items.push({
        insert: v.name, display: v.name, type: 'variable', category: 'variable',
        description: v.desc || 'local variable defined by VAR',
      });
    });
  }

  // 纯字母序排序（DAX Studio 同为字母序，无打分）
  items.sort((a, b) => a.display.toLowerCase() < b.display.toLowerCase() ? -1 : (a.display.toLowerCase() > b.display.toLowerCase() ? 1 : 0));
  return items.slice(0, 60);
}

function renderOverview(node) {
    // 记录当前选中的度量值，供「HTML 编辑」tab 使用
    window.currentHtmlMeasureNode = (node && node.type === 'measure') ? node : null;
    // 若 HTML 编辑 tab 当前正处于激活状态，选中度量值后立即加载预览
    if (node && node.type === 'measure') {
        const tp = document.getElementById('tab-html');
        if (tp && tp.classList.contains('active') && window.htmlEditor) window.htmlEditor.load(node);
    }

    const emptyState = document.getElementById('overview-empty');
    const contentState = document.getElementById('overview-content');

    // 每次点击新节点，强制退出编辑模式
    toggleOverviewEdit(false, true);

    if (!node) {
        if (emptyState) emptyState.classList.remove('d-none');
        if (contentState) contentState.classList.add('d-none');
        return;
    }

    if (emptyState) emptyState.classList.add('d-none');
    if (contentState) contentState.classList.remove('d-none');

    const setText = (id, txt) => {
        const el = document.getElementById(id);
        if (!el) return;
        // DAX tables达式展示（prop-expr）走语法高亮
        if (id === 'prop-expr' && typeof window.applyDaxHighlight === 'function') {
            window.applyDaxHighlight(el, txt || '', 'light');
        } else {
            el.innerText = txt;
        }
    };

    setText('prop-name', node.name);
    setText('prop-type', node.type ? node.type.toUpperCase() : 'UNKNOWN');
    setText('prop-table', node.table);
    setText('prop-desc', node.description || "(no description)");
    setText('prop-folder', node.displayFolder || "(none)");
    setText('prop-format', node.formatString || "(default)");

    const descGroup = document.getElementById('prop-desc') ? document.getElementById('prop-desc').closest('.mb-3') : null;
    const folderGroup = document.getElementById('prop-folder') ? document.getElementById('prop-folder').closest('.row.mb-3') : null;
    const exprContainer = document.getElementById('prop-expr-container');

    if (node.type === "folder") {
        if (descGroup) descGroup.classList.add('d-none');
        if (folderGroup) folderGroup.classList.add('d-none');
        if (exprContainer) exprContainer.classList.add('d-none');
    } else if (node.type === "table") {
        if (descGroup) descGroup.classList.remove('d-none');
        if (folderGroup) folderGroup.classList.add('d-none');
        if (exprContainer) exprContainer.classList.add('d-none');
    } else {
        if (descGroup) descGroup.classList.remove('d-none');
        if (folderGroup) folderGroup.classList.remove('d-none');
        if (exprContainer) {
            if (node.type === 'measure' || (node.type === 'column' && node.expression)) {
                exprContainer.classList.remove('d-none');
                setText('prop-expr', node.expression || "");
            } else {
                exprContainer.classList.add('d-none');
            }
        }
    }

    // 删除按钮仅在选中「度量值」时可用
    const delBtn = document.getElementById('btn-delete-measure');
    if (delBtn) {
        if (node.type === 'measure') delBtn.classList.remove('d-none');
        else delBtn.classList.add('d-none');
    }
    // 「封装为库函数」同样只在度量值上出现
    const saveAsFnBtn = document.getElementById('btn-save-as-fn');
    if (saveAsFnBtn) {
        if (node.type === 'measure') saveAsFnBtn.classList.remove('d-none');
        else saveAsFnBtn.classList.add('d-none');
    }
    // 供「函数市场 → 本地库 → 从度量值封装」取当前选中的节点
    window.__activeModelNode = node;
}

function toggleOverviewEdit(forceState = null, suppressRender = false) {
    if (!activeNode) return;

    if (forceState !== null) {
        isOverviewEditMode = forceState;
    } else {
        isOverviewEditMode = !isOverviewEditMode;
    }

    const els = {
        nameTxt: document.getElementById('prop-name'),
        nameInput: document.getElementById('prop-name-edit'),
        descTxt: document.getElementById('prop-desc'),
        descInput: document.getElementById('prop-desc-edit'),
        folderTxt: document.getElementById('prop-folder'),
        folderInput: document.getElementById('prop-folder-edit'),
        formatTxt: document.getElementById('prop-format'),
        formatInput: document.getElementById('prop-format-edit'),
        exprTxt: document.getElementById('prop-expr'),
        exprContainer: document.getElementById('prop-expr-edit-container'),
        exprInput: document.getElementById('prop-expr-edit'),
        btnEdit: document.getElementById('btn-edit-prop'),
        btnActions: document.getElementById('edit-actions'),
        btnDelete: document.getElementById('btn-delete-measure'),
        btnCopy: document.getElementById('btn-copy-prop')
    };

    if (isOverviewEditMode) {
        // 候选项在输入时由 parseDaxLine + gatherDaxCandidates 实时从 modelData / DAX_FUNCTION_LIBRARY 构建

        els.nameInput.value = activeNode.name;
        els.descInput.value = activeNode.description || "";
        els.folderInput.value = activeNode.displayFolder || "";
        els.formatInput.value = activeNode.formatString || "";
        populateOverviewFolderList();

        els.nameTxt.classList.add('d-none');
        els.nameInput.classList.remove('d-none');
        els.btnEdit.classList.add('d-none');
        els.btnActions.classList.remove('d-none');
        els.btnActions.classList.add('d-flex');
        // 编辑模式下隐藏删除按钮，避免与保存/取消挤在一起
        if (els.btnDelete) els.btnDelete.classList.add('d-none');

        if (activeNode.type !== "folder") {
            els.descTxt.classList.add('d-none');
            els.descInput.classList.remove('d-none');
        }

        if (activeNode.type === "measure" || activeNode.type === "column") {
            els.folderTxt.classList.add('d-none');
            els.folderInput.classList.remove('d-none');
            els.formatTxt.classList.add('d-none');
            els.formatInput.classList.remove('d-none');
        }

        if (!els.exprTxt.closest('#prop-expr-container').classList.contains('d-none')) {
            els.exprInput.value = activeNode.expression || "";
            els.exprTxt.classList.add('d-none');
            els.exprContainer.classList.remove('d-none');
            els.btnCopy.classList.add('d-none');
            // 进入编辑模式后强制刷新语法高亮 overlay（textarea 由隐藏变可见，需重绘并重新对齐字符度量）
            if (typeof window.refreshDaxHighlight === 'function') {
                requestAnimationFrame(function () { window.refreshDaxHighlight(els.exprInput); });
            }
        }
    } else {
        els.nameTxt.classList.remove('d-none');
        els.nameInput.classList.add('d-none');

        if (activeNode) {
            if (activeNode.type !== "folder") {
                els.descTxt.classList.remove('d-none');
                els.descInput.classList.add('d-none');
            }
            if (activeNode.type === "measure" || activeNode.type === "column") {
                els.folderTxt.classList.remove('d-none');
                els.folderInput.classList.add('d-none');
                els.formatTxt.classList.remove('d-none');
                els.formatInput.classList.add('d-none');
            }
        }

        els.btnEdit.classList.remove('d-none');
        els.btnActions.classList.add('d-none');
        els.btnActions.classList.remove('d-flex');
        // 退出编辑后，仅当选中度量值时恢复删除按钮
        if (activeNode && activeNode.type === 'measure') {
            if (els.btnDelete) els.btnDelete.classList.remove('d-none');
        } else {
            if (els.btnDelete) els.btnDelete.classList.add('d-none');
        }
        els.exprTxt.classList.remove('d-none');
        els.exprContainer.classList.add('d-none');
        els.btnCopy.classList.remove('d-none');

        hideDaxMenu();
        if (!suppressRender) renderOverview(activeNode);
    }
}

// 双击概览内的字段（描述/tables达式/名称/文件夹/格式）→ 直接进入编辑模式并聚焦对应输入框
function dblclickField(field) {
    if (!activeNode) return;
    const inputMap = {
        name: 'prop-name-edit',
        desc: 'prop-desc-edit',
        folder: 'prop-folder-edit',
        format: 'prop-format-edit',
        expr: 'prop-expr-edit'
    };
    const inputId = inputMap[field];
    if (!inputId) return;

    // 文件夹/tables类型下部分字段在编辑模式也不会显示对应输入框，双击这些隐藏字段时跳过
    if (!isOverviewEditMode) toggleOverviewEdit(true);

    const input = document.getElementById(inputId);
    if (!input || input.classList.contains('d-none')) return;

    // 等一帧让元素显示、高亮 overlay 重绘后再聚焦并把光标移到末尾
    requestAnimationFrame(function () {
        input.focus();
        try {
            const pos = input.value.length;
            input.setSelectionRange(pos, pos);
        } catch (_) { /* 部分 input 不支持 setSelectionRange，忽略 */ }
        if (field === 'expr' && typeof window.refreshDaxHighlight === 'function') {
            window.refreshDaxHighlight(input);
        }
    });
}

async function saveOverviewEdit() {
    if (!activeNode) return;

    const newName = document.getElementById('prop-name-edit').value.trim();
    if (!newName) return alert("Name is required");

    const btn = document.getElementById('btn-save-prop');
    const originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<i class="spinner-border spinner-border-sm"></i>';

    let res;
    if (activeNode.type === "folder") {
        const oldFullPath = activeNode.displayFolder;
        const parts = oldFullPath.split('\\');
        parts[parts.length - 1] = newName;
        const newFullPath = parts.join('\\');
        if (newFullPath === oldFullPath) {
            toggleOverviewEdit(false, true);
            btn.disabled = false;
            btn.innerHTML = originalHtml;
            return;
        }

        res = await appBridge.api.update_model_item(
            activeNode.table,
            "folder",
            oldFullPath,
            newFullPath,
            null,
            null,
            null,
            null
        );
    } else {
        const newFolder = document.getElementById('prop-folder-edit').value.trim();
        const newFormat = document.getElementById('prop-format-edit').value.trim();
        const newDesc = document.getElementById('prop-desc-edit').value.trim();
        let newExpr = null;

        if (!document.getElementById('prop-expr-edit-container').classList.contains('d-none')) {
            newExpr = document.getElementById('prop-expr-edit').value;
            // 保存时自动Format DAX（开启后；离线/网络失败则跳过，保留原文本）
            if (daxEditorSettings.autoFormatOnSave && newExpr && newExpr.trim()) {
                try {
                    const fr = await appBridge.api.format_dax_code(newExpr, false);
                    if (fr && fr.success && fr.data) {
                        newExpr = fr.data;
                        document.getElementById('prop-expr-edit').value = newExpr;
                    }
                } catch (_) {}
            }
            // 保存前结构语法校验：识别明显语法问题并提示，但允许用户在确认后继续保存
            if (newExpr && newExpr.trim()) {
                const syntaxErrs = daxSyntaxErrors(newExpr);
                if (syntaxErrs.length) {
                    const go = await nexusConfirm(
                        'The DAX expression may have a syntax issue:\n· ' + syntaxErrs.join('\n· ') +
                        '\n\nClick OK to save anyway or Cancel to go back.'
                    );
                    if (!go) {
                        btn.disabled = false;
                        btn.innerHTML = originalHtml;
                        return;
                    }
                }
            }
        }

        res = await appBridge.api.update_model_item(
            activeNode.table,
            activeNode.type,
            activeNode.name,
            newName,
            newExpr,
            newDesc,
            newFormat,
            newFolder
        );
    }

    btn.disabled = false;
    btn.innerHTML = originalHtml;

    if (res.success) {
        const focusTable = activeNode.table;
        const focusName = newName;
        toggleOverviewEdit(false, true);
        // 走统一刷新通道：initModelView + 树定位到刚改名的度量值；
        // 血缘 tab 激活时同步重抓；HTML tab 激活时按同度量值 refresh()（不重置编辑栈）。
        // 改造：从「直接 await initModelView() + selectTreeItemByRef()」改成Total享入口，避免
        // chat 触发的形态与本路径分叉。
        if (typeof window.Nexus_onModelChanged === 'function') {
            await window.Nexus_onModelChanged({ source: 'overview-edit', table: focusTable, name: focusName });
        } else {
            // 兜底：极端情况下 core.js 还没加载完（不应发生）
            await initModelView();
            if (typeof selectTreeItemByRef === 'function') selectTreeItemByRef(focusTable, focusName, 'measure');
        }
    } else {
        alert("Save failed: " + res.msg);
    }
}

// ================= DAX 自动补全 UI / 触发 =================

function _daxEscapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ============ DAX 编辑器偏好设置（可勾选） ============
// 全局状态：由 initDaxEditorSettings() 从 config.json 读取填充
let daxEditorSettings = { autoFullwidth: true, autoFormatOnSave: false };

// 全角标点 → 英文标点 映射（仅映射有半角对应物的常见中文标点 + 全角空格）
const FULLWIDTH_PUNCT_MAP = {
  '\uFF0C': ',', // ，
  '\u3002': '.', // 。
  '\uFF1B': ';', // ；
  '\uFF1A': ':', // ：
  '\uFF08': '(', // （
  '\uFF09': ')', // ）
  '\uFF3B': '[', // ［
  '\uFF3D': ']', // ］
  '\uFF5B': '{', // ｛
  '\uFF5D': '}', // ｝
  '\uFF02': '"', // ＂
  '\uFF07': "'", // ＇
  '\uFF1C': '<', // ＜
  '\uFF1E': '>', // ＞
  '\uFF1F': '?', // ？
  '\uFF01': '!', // ！
  '\u3000': ' ', // 全角空格
  '\uFF40': '`', // ｀
  '\u2018': "'", // ‘ 左单引号
  '\u2019': "'", // ’ 右单引号
  '\u201C': '"', // “ 左双引号
  '\u201D': '"', // ” 右双引号
  '\u3010': '[', // 【 左方头括号
  '\u3011': ']', // 】 右方头括号
};

function convertFullwidthToAscii(s) {
  if (!s) return s;
  let out = '';
  for (const ch of s) out += FULLWIDTH_PUNCT_MAP[ch] || ch;
  return out;
}

// 从 config 读取两个开关并初始化 UI（页面Ready时调用一次）
async function initDaxEditorSettings() {
  let cfg = {};
  try { cfg = (await appBridge.api.get_config()) || {}; } catch (e) {}
  // 自动转英文标点默认开启：仅当用户显式存过 false 才关闭；未设置过（含 config 被重置）按默认开启
  daxEditorSettings.autoFullwidth = (cfg && cfg.dax_auto_fullwidth_to_ascii) !== false;
  daxEditorSettings.autoFormatOnSave = !!(cfg && cfg.dax_auto_format_on_save);
  const c1 = document.getElementById('cfg-dax-auto-fullwidth');
  if (c1) c1.checked = daxEditorSettings.autoFullwidth;
  const c2 = document.getElementById('cfg-dax-auto-format');
  if (c2) c2.checked = daxEditorSettings.autoFormatOnSave;
}

async function onDaxAutoFullwidthChange() {
  const c = document.getElementById('cfg-dax-auto-fullwidth');
  if (!c) return;
  daxEditorSettings.autoFullwidth = c.checked;
  try { await appBridge.api.save_config('dax_auto_fullwidth_to_ascii', c.checked); } catch (e) {}
}

async function onDaxAutoFormatChange() {
  const c = document.getElementById('cfg-dax-auto-format');
  if (!c) return;
  daxEditorSettings.autoFormatOnSave = c.checked;
  try { await appBridge.api.save_config('dax_auto_format_on_save', c.checked); } catch (e) {}
}

// 统一处理「值变化后」的逻辑：全角→英文标点转换 + 触发自动补全
function processDaxChange(ta) {
  // 编辑时自动把全角标点转成英文标点（开启后）。1:1 映射，Replace后光标位置不变。
  if (daxEditorSettings.autoFullwidth) {
    const src = ta.value;
    const caret = ta.selectionStart;
    const converted = convertFullwidthToAscii(src);
    if (converted !== src) {
      ta.value = converted;
      const pos = Math.min(caret, converted.length);
      try { ta.setSelectionRange(pos, pos); } catch (_) {}
      // 程序改 value 不会触发 overlay 的 input 重绘，必须手动刷新语法高亮层，
      // 否则界面仍显示旧的中文标点（底层值已转好），且补全/提示锚点错位。
      if (typeof window.refreshDaxHighlight === 'function') window.refreshDaxHighlight(ta);
    }
  }

  currentDaxTextarea = ta;
  currentDaxMenu = document.getElementById(ta.dataset.acMenu || 'dax-autocomplete-menu');
  const ctx = parseDaxLine(ta.value, ta.selectionStart);
  currentDaxContext = ctx;

  // 触发条件对齐 DAX Studio：仅在 ' / [ / 字母数字 时弹出（其它态隐藏）
  // 额外：字符串内的"值上下文"（列 = "" / 列 IN { ""）触发列唯一值补全
  const triggerable =
    ctx.state === DAX_STATE.TABLE || ctx.state === DAX_STATE.COLUMN || ctx.state === DAX_STATE.MEASURE ||
    ((ctx.state === DAX_STATE.LETTER || ctx.state === DAX_STATE.DIGIT || ctx.state === DAX_STATE.OTHER) && ctx.prefix !== '') ||
    (ctx.insideString && ctx.valueCtx);

  if (!triggerable) { hideDaxMenu(); return; }

  // 值上下文：列唯一值需异步从模型拉取
  if (ctx.insideString && ctx.valueCtx) {
    fetchColumnValuesAndShow(ta, ctx);
    return;
  }

  const items = gatherDaxCandidates(ctx);
  if (items.length === 0) { hideDaxMenu(); return; }
  showDaxMenu(ta, items);
}

// 判断元素是否为 DAX 补全编辑器（仅这些输入框才响应 Ctrl+I 强制补全）。
// 已知三处：概览/度量值编辑器、新增度量值tables单、DAX 查询框；此外任何显式声明了
// data-ac-menu 的输入框（含未来扩展）也视为 DAX 编辑器。
function isDaxEditorTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  if (tag !== 'TEXTAREA' && tag !== 'INPUT') return false;
  if (el.id === 'prop-expr-edit' || el.id === 'new-measure-expr' || el.id === 'dax-query-input') return true;
  return !!el.dataset.acMenu;
}

// 强制触发 DAX 自动补全（Ctrl+I）：无视 processDaxChange 的 triggerable 门槛，
// 始终尝试弹出候选（含 VAR 局部变量），为「重新编辑某些度量值时补全不自动弹出」
// 的场景提供手动兜底。值上下文（列 = ""）仍走异步列值补全。
function forceDaxAutocomplete(ta) {
  if (!ta) return;
  currentDaxTextarea = ta;
  currentDaxMenu = document.getElementById(ta.dataset.acMenu || 'dax-autocomplete-menu');
  const ctx = parseDaxLine(ta.value, ta.selectionStart);
  currentDaxContext = ctx;

  if (ctx.insideString && ctx.valueCtx) {
    fetchColumnValuesAndShow(ta, ctx);
    return;
  }
  const items = gatherDaxCandidates(ctx);
  if (items.length === 0) { hideDaxMenu(); return; }
  showDaxMenu(ta, items);
}

// 追踪组合输入状态（比 e.isComposing 更可靠，覆盖部分 IME 不触发 compositionend 的情况）
let _daxComposing = false;
let _daxConvertTimer = null;
let _daxConvertTries = 0;

function handleDaxCompositionStart(e) {
  _daxComposing = true;
}

function handleDaxCompositionEnd(e) {
  _daxComposing = false;
  if (_daxConvertTimer) { clearTimeout(_daxConvertTimer); _daxConvertTimer = null; }
  _daxConvertTries = 0;
  processDaxChange(e.target);
}

// 组合中输入：不立即改 value（会破坏输入法缓冲区导致重复/乱码），延后到组合结束后再转换。
// 部分 IME 的 input 始终带 isComposing=true 且不发 compositionend，这里用定时器兜底：
// 组合一结束（_daxComposing 变 false）就转换；极端情况最多重试若干次后强制转换一次。
function scheduleDaxConvert(ta) {
  if (_daxConvertTimer) clearTimeout(_daxConvertTimer);
  _daxConvertTimer = setTimeout(() => {
    _daxConvertTimer = null;
    if (!ta || document.activeElement !== ta) return;
    if (_daxComposing && _daxConvertTries < 12) { _daxConvertTries++; scheduleDaxConvert(ta); return; }
    _daxConvertTries = 0;
    processDaxChange(ta);
  }, 40);
}

function handleDaxInput(e) {
  const ta = e.target;
  // 组合输入进行中：延后转换（见 scheduleDaxConvert）。真正提交的那次 input（isComposing=false）立即转换。
  if (e && e.isComposing) { scheduleDaxConvert(ta); return; }
  processDaxChange(ta);
}

// ===================== DAX 行注释切换（Ctrl + ?） =====================
// 纯函数：对给定的tables达式文本与选区，计算「切换注释」后的结果。
// 规则：
//   - 选区为空（无选中）→ 只处理光标所在的那一行
//   - 选区非空 → 处理选区首行到末行的所有行
//   - 若这些行「全部已注释」→ 取消注释；否则 → 全部加注释
//   - 注释写在行首（保留原有缩进），格式为 "// " + 原内容
//   - 取消注释时移除行首的 "// "（含紧随的一个空格），保留缩进
//   - 空行不参与注释（保持为空），避免产生无意义的 "//"
// 返回：
//   text        变换后的完整文本
//   selStart/selEnd  变换后的选区（仍覆盖同一批行，便于连续按快捷键反复切换）
//   changed     是否有实际变更
//   replaceStart/replaceEnd  原文本中需要被Replace的区间 [start, end)
//   newRegion   Replace进去的新内容
function _daxToggleLineComment(text, selStart, selEnd) {
  const src = (typeof text === 'string') ? text : '';
  const len = src.length;
  const empty = { text: src, selStart: 0, selEnd: 0, changed: false, replaceStart: 0, replaceEnd: 0, newRegion: '' };
  if (!src) return empty;

  let s = Math.max(0, Math.min(selStart == null ? 0 : selStart, len));
  let e = Math.max(0, Math.min(selEnd == null ? s : selEnd, len));
  if (e < s) { const t = s; s = e; e = t; }

  // 定位首行行首（光标前一字符是 \n 时，行首就是光标处）
  const lineStart = src.lastIndexOf('\n', s - 1) + 1;
  // 定位末行行尾：若选区正好结束在某行行首（e 紧跟 \n 之后），该行不计入
  let lineEnd = src.indexOf('\n', e);
  if (lineEnd < 0) lineEnd = len;
  else if (e > 0 && src[e - 1] === '\n' && e < len) {
    // 选区结束在下一行行首 → 上一行才是最后一行
    lineEnd = src.lastIndexOf('\n', e - 1);
    if (lineEnd < 0) lineEnd = 0;
  }
  if (lineEnd < lineStart) lineEnd = lineStart;

  const region = src.substring(lineStart, lineEnd);
  const lines = region.split('\n');

  // 判定：所有「非空行」是否都已注释（空行不参与判定）
  const meaningful = lines.filter(ln => ln.trim() !== '');
  const allCommented = meaningful.length > 0 && meaningful.every(ln => /^\s*\/\//.test(ln));

  const outLines = [];
  let changed = false;
  for (const ln of lines) {
    if (ln.trim() === '') { outLines.push(ln); continue; }   // 空行保持原样
    if (allCommented) {
      // 取消注释：去掉行首的 "//" 及紧随的一个空格，保留缩进
      const m = /^(\s*)\/\/\s?/.exec(ln);
      const nw = m ? m[1] + ln.substring(m[0].length) : ln;
      if (nw !== ln) changed = true;
      outLines.push(nw);
    } else {
      // 加注释：在行首（保留缩进）插入 "// "
      const m = /^(\s*)/.exec(ln);
      const indent = m ? m[1] : '';
      const body = ln.substring(indent.length);
      if (/^\/\//.test(body)) { outLines.push(ln); continue; }   // 已注释则跳过，避免 "// //"
      changed = true;
      outLines.push(indent + '// ' + body);
    }
  }
  if (!changed) {
    return { text: src, selStart: s, selEnd: e, changed: false, replaceStart: lineStart, replaceEnd: lineEnd, newRegion: region };
  }

  const newRegion = outLines.join('\n');
  return {
    text: src.substring(0, lineStart) + newRegion + src.substring(lineEnd),
    selStart: lineStart,
    selEnd: lineStart + newRegion.length,
    changed: true,
    replaceStart: lineStart,
    replaceEnd: lineEnd,
    newRegion,
  };
}

// 在 DAX 编辑器中执行行注释切换（Ctrl + ?）。
// 走 execCommand('insertText') 以复用原生撤销栈，Ctrl+Z 可撤销。
function toggleDaxLineComment(ta) {
  if (!ta) return false;
  const res = _daxToggleLineComment(ta.value, ta.selectionStart, ta.selectionEnd);
  if (!res.changed) return false;

  ta.focus();
  let inserted = false;
  try {
    if (typeof document.execCommand === 'function') {
      ta.setSelectionRange(res.replaceStart, res.replaceEnd);
      inserted = document.execCommand('insertText', false, res.newRegion);
    }
  } catch (_) { inserted = false; }
  if (!inserted) {
    ta.value = ta.value.substring(0, res.replaceStart) + res.newRegion + ta.value.substring(res.replaceEnd);
  }
  // 恢复选区（覆盖变换后的同一批行）
  try { ta.setSelectionRange(res.selStart, res.selEnd); } catch (_) { /* noop */ }
  if (typeof window.refreshDaxHighlight === 'function') window.refreshDaxHighlight(ta);
  return true;
}

// Ctrl+Shift+F：就地格式化当前 DAX 编辑框内容（帮助页登记的「Format DAX」快捷键）。
// 走 execCommand 撤销栈，Ctrl+Z 可还原；离线/服务失败时保留原文并 toast 提示。
async function formatDaxEditorInPlace(ta) {
  if (!ta) return;
  const code = ta.value;
  if (!code || !code.trim()) return;
  try {
    const fr = await appBridge.api.format_dax_code(code, false);
    if (fr && fr.success && fr.data) {
      if (fr.data !== code) replaceDaxRangeUndoable(ta, 0, ta.value.length, fr.data);
    } else if (fr && fr.msg) {
      toast('Format failed: ' + fr.msg);
    }
  } catch (e) {
    toast('Format failed: ' + e);
  }
}

function handleDaxKeydown(e) {
  // 补全菜单 / 函数提示卡的打开状态。
  // 注意：menuOpen 必须在使用前声明。此前只声明了 menuOpen0（查找Replace分支内），
  // menuOpen 处于未定义状态 → 读取时抛 ReferenceError → 整个方向键 / Enter / Tab / Esc 处理全部失效
  // （tables现为：只能靠浏览器默认行为把焦点 Tab 进菜单，上下键无法移动选择）。
  const menu = currentDaxMenu || document.getElementById('dax-autocomplete-menu');
  const menuOpen = !!(menu && !menu.classList.contains('d-none'));
  const fnHint = document.getElementById('dax-fn-hint');
  const hintOpen = !!(fnHint && !fnHint.classList.contains('d-none'));

  // Ctrl/Cmd + I：强制触发自动补全（无视常规触发门槛，始终尝试弹出候选，含 VAR 变量）
  if ((e.ctrlKey || e.metaKey) && (e.key === 'i' || e.key === 'I')) {
    if (isDaxEditorTarget(e.target)) {
      e.preventDefault();
      forceDaxAutocomplete(e.target);
    }
    return;
  }

  // Ctrl/Cmd + Space：触发补全（帮助页登记的快捷键；与 Ctrl+I 等价）。
  // 必须放在 Ctrl+F/Ctrl+H 之前：查找分支不判 Shift，Ctrl+Shift+F 会被误当成查找。
  if ((e.ctrlKey || e.metaKey) && (e.key === ' ' || e.code === 'Space')) {
    if (isDaxEditorTarget(e.target)) {
      e.preventDefault();
      forceDaxAutocomplete(e.target);
    }
    return;
  }

  // Ctrl/Cmd + Shift + F：格式化当前编辑框的 DAX（帮助页登记的「Format DAX」）。
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'f' || e.key === 'F')) {
    if (isDaxEditorTarget(e.target)) {
      e.preventDefault();
      formatDaxEditorInPlace(e.target);
    }
    return;
  }

  // Ctrl/Cmd + ?：切换选中行的注释（再按一次取消注释）
  // 兼容两种按法：Ctrl+?（Shift+/ 的结果字符）与 Ctrl+/（部分键盘/输入法下 ? 需 Shift）
  if ((e.ctrlKey || e.metaKey) && (e.key === '?' || e.key === '/' || e.code === 'Slash')) {
    if (isDaxEditorTarget(e.target)) {
      e.preventDefault();
      toggleDaxLineComment(e.target);
    }
    return;
  }

  // 查找 / Replace：面板打开时优先处理其快捷键（唤起/导航/关闭）
  if (isFindReplaceOpen()) {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
      e.preventDefault(); openFindReplace(e.target, false); return;
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'h' || e.key === 'H')) {
      e.preventDefault(); openFindReplace(e.target, true); return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFindReplace(); return; }
    // 面板打开且补全菜单未开：Enter / F3 在结果间导航
    if (!menuOpen) {
      if (e.key === 'F3') { e.preventDefault(); frFindNext(); return; }
      if (e.key === 'Enter' && !e.altKey) { e.preventDefault(); e.shiftKey ? frFindPrev() : frFindNext(); return; }
    }
  } else if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F' || e.key === 'h' || e.key === 'H')) {
    // 面板未开：首次 Ctrl+F / Ctrl+H 唤起，仅当焦点在 DAX 编辑框内
    if (isDaxFindEditor(e.target)) {
      e.preventDefault();
      openFindReplace(e.target, (e.key === 'h' || e.key === 'H'));
      return;
    }
  }
  // ESC / ]：先关闭补全菜单或函数提示卡（已消费则阻止冒泡，避免误触发tables单退出）
  if (e.key === 'Escape' || e.key === ']') {
    if (menuOpen || hintOpen) {
      hideDaxMenu();
      hideFnHint();
      e.preventDefault();
      e.stopPropagation();
    }
    // 无菜单/提示卡时交给 document 级处理（退出新增tables单）
    return;
  }

  if (!menuOpen) return;
  const items = menu.querySelectorAll('.list-group-item');
  if (items.length === 0) return;

  // 候选列tables刷新后高亮项可能越界，先收敛到合法范围（默认第 1 项）
  if (autocompleteActiveIndex < 0 || autocompleteActiveIndex >= items.length) {
    autocompleteActiveIndex = 0;
  }

  if (e.key === 'ArrowDown') {
    // 上下键在候选列tables中移动高亮（默认已选中第 1 项，按下即到下一项）
    e.preventDefault();
    autocompleteActiveIndex = (autocompleteActiveIndex + 1) % items.length;
    updateActiveMenu(items);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    autocompleteActiveIndex = (autocompleteActiveIndex - 1 + items.length) % items.length;
    updateActiveMenu(items);
  } else if (e.key === 'Enter' || e.key === 'Tab') {
    // 无需先按 Tab 选中：默认即选中第 1 项，直接插入当前高亮项
    const idx = autocompleteActiveIndex >= 0 ? autocompleteActiveIndex : 0;
    const pick = currentAutocompleteItems[idx];
    if (pick) {
      e.preventDefault();
      insertDaxKeyword(pick);
    }
  }
}

// 补全插入函数后，在输入框下方浮出「参数 + 示例」提示卡（仅函数类型）。
// 补全下拉列tables本身不展示参数/示例（保持精简，只有函数名+说明），Tab 补全后才弹出此卡。
function showFnHint(item) {
  if (!item || item.type !== 'function') { hideFnHint(); return; }
  let hint = document.getElementById('dax-fn-hint');
  if (!hint) {
    hint = document.createElement('div');
    hint.id = 'dax-fn-hint';
    hint.className = 'dax-fn-hint d-none';
    // 点击面板不要夺取焦点，避免输入框 blur 把提示关掉
    hint.addEventListener('mousedown', function (e) { e.preventDefault(); });
    document.body.appendChild(hint);
  }
  const exampleText = item.example
    ? (typeof formatDaxExample === 'function' ? formatDaxExample(item.example) : item.example)
    : '';
  // 示例块走 DAX 语法高亮（light 主题 token，夜间由 theme-dark-chat.css 重映射为 Dark 组亮色）；tokenizeDax 内部已转义
  const exampleHtml = (exampleText && typeof window.tokenizeDax === 'function')
    ? window.tokenizeDax(exampleText)
    : _daxEscapeHtml(exampleText);
  hint.innerHTML =
    '<div class="fn-hint-header">' +
      '<span class="fn-hint-title"><code>' + _daxEscapeHtml(item.display) + '</code></span>' +
      '<button type="button" class="fn-hint-close" title="Close" onclick="hideFnHint()">&times;</button>' +
    '</div>' +
    '<div class="fn-hint-body">' +
      (item.description ? '<div class="fn-hint-desc">' + _daxEscapeHtml(item.description) + '</div>' : '') +
      (item.params ? '<div class="fn-hint-row"><span class="fn-hint-label">Syntax</span><code class="fn-hint-syntax">' + _daxEscapeHtml(item.params) + '</code></div>' : '') +
      (exampleText ? '<div class="fn-hint-row"><span class="fn-hint-label">Example</span><pre class="fn-hint-example dax-hl-light">' + exampleHtml + '</pre></div>' : '') +
    '</div>';

  const ta = currentDaxTextarea;
  if (ta) {
    const r = ta.getBoundingClientRect();
    hint.classList.remove('d-none'); // 先显示以便测量高度
    const h = hint.offsetHeight || 200;
    const vw = window.innerHeight || document.documentElement.clientHeight;
    let top = r.bottom + 6;
    if (top + h > vw - 8) top = Math.max(8, r.top - h - 6); // 下方空间不足则翻到输入框上方
    hint.style.left = Math.max(8, r.left) + 'px';
    hint.style.top = top + 'px';
    hint.style.maxWidth = Math.min(Math.max(r.width, 280), 480) + 'px';
  } else {
    hint.classList.remove('d-none');
  }
}

function hideFnHint() {
  const hint = document.getElementById('dax-fn-hint');
  if (hint) hint.classList.add('d-none');
}

function showDaxMenu(ta, items) {
  const menu = currentDaxMenu || document.getElementById('dax-autocomplete-menu');
  if (!menu) return;
  // 继续输入触发新的补全时，收起上一步的「参数+示例」提示卡
  hideFnHint();
  currentAutocompleteItems = items;

  menu.innerHTML = items.map((it, i) => {
    const icon = it.type === 'function' ? 'bi-braces-asterisk text-primary'
      : it.type === 'keyword' ? 'bi-code-square text-dark'
      : it.type === 'measure' ? 'bi-calculator text-warning'
      : it.type === 'column' ? 'bi-layout-three-columns text-secondary'
      : it.type === 'value' ? 'bi-list-ul text-success'
      : it.type === 'variable' ? 'bi-tag text-info'
      : 'bi-table text-info';
    // 所属tables名内联到第一行（名称后、pill 前）；第二行只放真实描述，无描述则不显示第二行
    const tableInline = (it.type === 'measure' || it.type === 'column') && it.table
      ? `<span class="dax-ac-table-inline text-muted ms-1">${_daxEscapeHtml(it.table)}</span>` : '';
    // 第二行只放真实描述，无描述则不显示第二行
    // title：描述默认单行省略（激活时才换行展开），较长说明（如 VAR 的 DAX 注释）悬停可看全文
    const desc = it.description
      ? `<div class="dax-ac-desc" title="${_daxEscapeHtml(it.description)}">${_daxEscapeHtml(it.description)}</div>`
      : '';
    // tabindex=-1：菜单项不参与浏览器 Tab 焦点链（键盘导航统一由 handleDaxKeydown 接管，避免"按 Tab 才选中第一项"的错觉）
    // onmousedown preventDefault：点击候选项时不移走输入框焦点/光标，保证插入位置正确
    return `<button type="button" tabindex="-1" class="list-group-item list-group-item-action py-1 px-2 small ac-item" data-idx="${i}" onmousedown="event.preventDefault()" onclick="insertDaxKeyword(currentAutocompleteItems[${i}])" onmouseenter="setAcActive(${i})">
        <div class="d-flex align-items-center"><i class="bi ${icon} me-2"></i>
          <span class="fw-semibold">${_daxEscapeHtml(it.display)}</span>
          ${tableInline}
          <span class="badge rounded-pill text-bg-light border ms-2">${_daxEscapeHtml(it.category)}</span>
        </div>${desc}
      </button>`;
  }).join('');

  // 默认选中第 1 项：先显示菜单再刷新高亮，保证显示时高亮已生效（scrollIntoView 也需要元素可见）
  autocompleteActiveIndex = 0;
  menu.classList.remove('d-none');
  updateActiveMenu(menu.querySelectorAll('.list-group-item'));
  menu.style.top = (ta.offsetTop + ta.offsetHeight) + 'px';
  menu.style.left = ta.offsetLeft + 'px';
}

function hideDaxMenu() {
  const menu = currentDaxMenu || document.getElementById('dax-autocomplete-menu');
  if (menu) menu.classList.add('d-none');
  autocompleteActiveIndex = -1;
}

function updateActiveMenu(items) {
  items.forEach((item, index) => {
    if (index === autocompleteActiveIndex) {
      item.classList.add('active');
      item.scrollIntoView({ block: "nearest" });
    } else {
      item.classList.remove('active');
    }
  });
}

// 鼠标悬停某候选项时，将其设为高亮项并展开其详情
function setAcActive(i) {
  const list = currentAutocompleteItems || [];
  if (i < 0 || i >= list.length) return;
  autocompleteActiveIndex = i;
  const menu = currentDaxMenu;
  if (!menu) return;
  updateActiveMenu(menu.querySelectorAll('.list-group-item'));
}

// 可撤销地Replace textarea 的 [start, end] 区间为 text（用 execCommand 让 Ctrl+Z 能撤销程序化插入）
// 与原生输入Total用撤销栈；execCommand 不可用时回退到直接赋值（不可撤销但功能正常），并刷新语法高亮。
function replaceDaxRangeUndoable(ta, start, end, text) {
    if (!ta) return;
    ta.focus();
    let inserted = false;
    try {
        if (typeof document.execCommand === 'function') {
            ta.setSelectionRange(start, end);
            inserted = document.execCommand('insertText', false, text);
        }
    } catch (_) { inserted = false; }
    if (!inserted) {
        ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
    }
    const pos = start + text.length;
    ta.setSelectionRange(pos, pos);
    if (typeof window.refreshDaxHighlight === 'function') window.refreshDaxHighlight(ta);
}

// 插入候选项并智能定位光标（依据 parseDaxLine 计算的Replace区间）
function insertDaxKeyword(item) {
  const ta = currentDaxTextarea || document.getElementById('prop-expr-edit');
  if (!ta || !currentDaxContext) return;
  const val = ta.value;
  const replaceStart = currentDaxContext.startOffset;
  const replaceEnd = currentDaxContext.endOffset;

  let insertText = item.insert;
  let cursorOffset = insertText.length;

  // 函数：自动加括号并把光标放在括号内
  if (item.type === 'function') {
    insertText += '(';
    cursorOffset += 1;
  }

  replaceDaxRangeUndoable(ta, replaceStart, replaceEnd, insertText);

  hideDaxMenu();

  // 补全到函数（如 SUM(）后，浮出该函数的「参数 + 示例」提示卡
  if (item.type === 'function') showFnHint(item);
  else hideFnHint();
}

function copyPropExpr() {
    const el = document.getElementById('prop-expr');
    if (el) {
        navigator.clipboard.writeText(el.innerText).then(() => toast('Copied'));
    }
}

// ================= DAX 查询（类 DAX Studio） =================

// 函数名 -> 示例 DAX 代码（由补全详情 / DAX 函数参考页写入），供「试一试」跳转使用
window.__daxExamples = window.__daxExamples || {};

// 从 DAX 函数参考页 / 补全详情点击「试一试」：切到模型视图的 DAX 查询 tab 并填充示例
function tryDaxExampleByName(name) {
    const code = (window.__daxExamples && window.__daxExamples[name]) || '';
    tryDaxExample(code);
}

function tryDaxExample(code) {
    if (!code) return;
    if (typeof showPage === 'function') showPage('model');
    // 激活 DAX 查询 tab（模型视图内的 Bootstrap tab）
    const tabBtn = document.querySelector('[data-bs-target="#tab-query"]');
    if (tabBtn && window.bootstrap && bootstrap.Tab) {
        try { bootstrap.Tab.getOrCreateInstance(tabBtn).show(); } catch (_) { tabBtn.click(); }
    }
    const ta = document.getElementById('dax-query-input');
    if (ta) {
        replaceDaxRangeUndoable(ta, 0, ta.value.length, code);
        if (typeof handleDaxInput === 'function') handleDaxInput({ target: ta });
    }
}

// 缓存最近一次查询结果，供「导出 CSV」与分页使用
let _lastDaxResult = null;
let _daxPageSize = 100;
let _daxCurrentPage = 1;

function handleDaxQueryKeydown(e) {
    // Ctrl+Enter 运行（即便补全菜单打开也优先运行）
    if (e.ctrlKey && e.key === 'Enter') {
        e.preventDefault();
        executeDaxQuery();
        return;
    }
    // 其余按键交给通用 DAX 补全键盘处理（方向键 / Enter 选择 / Esc 关闭）
    handleDaxKeydown(e);
}

// ================= HTML 度量值可视化编辑器（参考 ClickDeck 的浏览器内可视化编辑思路） =================
// 从度量值 DAX tables达式中提取「以 < 开头的字符串字面量」作为可编辑的 HTML 片段。
// 处理 DAX 字符串字面量中 "" 转义引号：遇到连续两个 "" 视为一个字面量引号。
// 提取tables达式里的 HTML 字面量（预览兜底：未连模型时渲染静态片段）。
// 取**最长的**一个以 < 开头的字面量，而不是第一个 —— 保存过位置型规则的tables达式开头是
// 锚点容器的字面量 `"<div id='hce-root-…' style='display:contents'>" & (…`，
// 按「第一个」取会渲染出一个空 div，预览变白。
function _extractHtmlLiteral(expr) {
  if (!expr) return null;
  let best = null;
  for (let i = 0; i < expr.length; i++) {
    if (expr[i] !== '"') continue;
    let j = i + 1, inner = '';
    while (j < expr.length) {
      if (expr[j] === '"') {
        if (expr[j + 1] === '"') { inner += '"'; j += 2; continue; } // 转义引号
        break; // 真正的闭引号
      }
      inner += expr[j];
      j++;
    }
    if (inner.trim().startsWith('<') && (!best || inner.length > best.html.length)) {
      best = { html: inner, start: i, end: j + 1 }; // [start, end) 含两侧引号
    }
    i = j;
  }
  return best;
}

// ---- HTML 编辑器辅助（纯函数，便于单元测试） ----
// 覆盖块固定使用单引号包属性；DAX 字符串字面量里避免出现裸双引号，故统一把 " 换成 '
function _htmlSanitizeCss(s) {
  return String(s == null ? '' : s).replace(/"/g, "'");
}
// camelCase → kebab-case：面板传的是 fontSize/backgroundColor，而 CSSStyleDeclaration.setProperty
// 只认 'font-size'/'background-color'（传 camelCase 会被静默忽略，导致"改了样式却没反应"）
function _htmlToCssProp(p) {
  return String(p == null ? '' : p).replace(/[A-Z]/g, function (m) { return '-' + m.toLowerCase(); });
}
const HTML_OVERRIDE_ID = 'hce-overrides';

// ---- 位置型选择器的作用域锚点（三轮线上报障后的收敛）----
// 前两版锚点都栽在「依赖了 HTML 度量值输出之外的实现细节」：
//   v1  body > div:nth-of-type(1) > div:nth-of-type(1){display:none}
//       从预览 <body> 起算的绝对路径。预览里 <body> 的直接子元素就是度量值输出的顶层
//       元素，报tables里输出被视觉对象容器多包了一层 → 整条路径错位一格，命中的往往是
//       「承载整块内容的外层容器」—— 用户报障：删一个元素，整个 HTML 全不渲染了。
//   v2  :has(> style[data-hce-scope='sXXX']) > div:nth-of-type(1) > …
//       改锚到「覆盖块 <style> 所在的那一层容器」。这一层确实是承载输出的容器，但它
//       依赖「覆盖块与内容必须是同一个父元素的兄弟节点」这个细节 —— 报tables侧的 HTML 重排
//       （把 <style> 提到 <head>、按视觉对象重新包裹、内核不支持 :has() 等）会让整条规则
//       静默失配。用户报障：删了元素，界面上还在。
//   v3（当前）不再依赖 <style> 落在哪，也不依赖 :has()：保存时把度量值输出**自己**包进
//       一个只作锚点的容器（display:contents 不产生盒子，不影响原有布局），规则挂在它的
//       id 上。id 是所有 HTML 处理管线都会保留的属性，路径只在本度量值内部计数：
//         "<div id='hce-root-sXXX' style='display:contents'>" & (原tables达式) & "</div>"
//         #hce-root-sXXX > div:nth-of-type(1) > div:nth-of-type(1) > span:nth-of-type(1){…}
//       于是包裹层数、<style> 的最终归属、内核是否支持 :has() 都不再影响结果。
// 令牌由 tables名.度量值名 哈希而来：同一度量值每次保存都一致（diff 稳定、重复保存幂等），
// 且规则被限定在本度量值内，不会误伤同页结构相同的另一个度量值。
const HTML_SCOPE_ROOT_PREFIX = 'hce-root-';

// 锚点容器的 id（令牌里的非法字符一律剥离，绝不会写出破属性）
function _htmlScopeRootId(token) {
  const t = String(token == null ? '' : token).replace(/[^A-Za-z0-9_-]/g, '');
  return HTML_SCOPE_ROOT_PREFIX + (t || 'default');
}

// 作用域锚点选择器：挂在本度量值自己的锚点容器上
function _htmlScopeSelector(token) {
  return '#' + _htmlScopeRootId(token);
}

// 该元素是不是「锚点容器」（它只作定位用，不属于用户内容 → 不可选中/不可编辑）
function _htmlIsScopeRootEl(el) {
  return !!(el && el.nodeType === 1 && el.id && String(el.id).indexOf(HTML_SCOPE_ROOT_PREFIX) === 0);
}

// tables名.度量值名 → 稳定的短令牌（djb2 变体）
function _htmlScopeTokenFor(table, name) {
  const s = String(table == null ? '' : table) + '.' + String(name == null ? '' : name);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (((h * 33) ^ s.charCodeAt(i)) >>> 0);
  return 's' + h.toString(36);
}

// ---- 锚点容器在 DAX 里的字面量形态 ----
// 包起来后仍是一段合法的 DAX 字符串拼接tables达式（VAR/RETURN 放进括号里即可）：
//   "<div id='hce-root-sXXX' style='display:contents'>" & (
//   VAR … RETURN "…"
//   ) & "</div>"
function _htmlScopeRootOpen(token) {
  return '"<div id=\'' + _htmlScopeRootId(token) + '\' style=\'display:contents\'>" & (';
}
function _htmlScopeRootClose() { return ') & "</div>"'; }

// 拆出锚点容器：返回 {expr, had}。had=true tables示确实是我们上次写入的容器（可安全剥离）。
// 正则容忍空格/换行/尾部 ; 的差异 —— tables达式经过 TOM/DAX 编辑器往返后格式可能被规整。
function _htmlSplitScopeRoot(expr) {
  const s = String(expr == null ? '' : expr);
  const open = /^\s*"<div id='hce-root-[A-Za-z0-9_-]+' style='display:\s*contents;?'>"\s*&\s*\(\s*\n?/.exec(s);
  if (!open) return { expr: s, had: false };
  const rest = s.slice(open[0].length);
  // 闭合位置取**最后一个** `) & "</div>"`：容器闭合永远在末尾那一段（其后只可能跟覆盖块），
  // 而tables达式内部（用户自己的字面量拼接）也可能出现同样的片段。
  const closeRe = /\)\s*&\s*"<\/div>"/g;
  let close = null, m;
  while ((m = closeRe.exec(rest)) !== null) close = m;
  if (!close) return { expr: s, had: false };
  const inner = rest.slice(0, close.index);
  const tail = rest.slice(close.index + close[0].length);   // 覆盖块等（原样保留，绝不静默丢掉）
  return { expr: inner + tail, had: true };
}

// 去掉锚点容器（没包过就原样返回）
function _htmlStripScopeRoot(expr) { return _htmlSplitScopeRoot(expr).expr; }
function _htmlHasScopeRoot(expr) { return _htmlSplitScopeRoot(expr).had; }

// 位置路径 = 以标签名起算（相对锚点容器的直接子级计数）；class/id 开头的不是
function _htmlIsPositionalSelector(sel) {
  return !/^\s*[.#]/.test(String(sel == null ? '' : sel));
}

// 把任意历史版本的选择器统一成当前锚点形式。旧锚点一律先剥掉再按当前容器重挂 ——
// 纯字符串变换、不依赖 DOM，所以规则不会因为「预览里恰好找不到那个元素」而被丢弃。
function _htmlNormalizeSelector(sel, scope) {
  let s = String(sel == null ? '' : sel).trim();
  if (!s) return '';
  s = s.replace(/^:has\(\s*>\s*style\[data-hce-scope=[^\]]*\]\s*\)\s*>\s*/, '');           // v2 锚点（带/不带引号都认）
  s = s.replace(/^:has\(\s*>\s*style#hce-overrides\s*\)\s*>\s*/, '');                       // v2 无令牌形态
  s = s.replace(/^(?:body|html)\s*>\s*/, '');                                              // v1 锚点
  s = s.replace(/^#hce-root-[A-Za-z0-9_-]+\s*>\s*/, '');                                    // 旧令牌的 v3 锚点
  s = s.replace(/^#hce-root-[A-Za-z0-9_-]+\s+/, '');
  s = s.trim();
  if (!s) return '';
  // 纯 class/id 规则与包裹层级无关，保持原样（旧块重写不产生无意义差异）
  if (/^[.#]/.test(s) && s.indexOf(':nth-of-type') < 0) return s;
  return _htmlIsPositionalSelector(s)
    ? _htmlScopeSelector(scope) + ' > ' + s     // 相对锚点容器的直接子级
    : _htmlScopeSelector(scope) + ' ' + s;      // 以 class/id 为锚点：后代关系
}

// 该选择器是否需要升级成当前的锚点形式（载入时用它提示用户「保存后报tables里才生效」）
function _htmlSelectorNeedsUpgrade(sel, scope) {
  const s = String(sel == null ? '' : sel).trim();
  return !!s && _htmlNormalizeSelector(s, scope) !== s;
}

// class / id 写进 CSS 选择器前的转义（含中文、空格、数字开头的都不该裸写）
function _htmlCssIdent(v) {
  const t = String(v == null ? '' : v);
  if (/^-?[A-Za-z_][A-Za-z0-9_-]*$/.test(t)) return t;
  try { if (typeof CSS !== 'undefined' && CSS && CSS.escape) return CSS.escape(t); } catch (_) {}
  return t.replace(/[^A-Za-z0-9_-]/g, function (m) { return '\\' + m; });
}

// 从tables达式中移除上一次追加的覆盖块（含前面的 & 连接符）
// [^>]* 同时兼容带 data-hce-scope 的新版块与不带属性的旧版块
function _htmlStripOverrideBlock(expr) {
  const re = new RegExp("\\s*&?\\s*\"<style id='" + HTML_OVERRIDE_ID + "'[^>]*>[\\s\\S]*?<\\/style>\"", 'g');
  return String(expr == null ? '' : expr).replace(re, '');
}

// 解析tables达式里已有的覆盖块 → {rules, scope}
// 用途：载入度量值时把「上次保存过的规则」还原进编辑态。否则下一次保存会整块丢掉
// 上一次的改动（删掉的元素又冒出来），也没机会把旧版位置规则迁移成安全作用域。
function _htmlParseOverrideBlock(expr) {
  const out = { rules: {}, scope: '' };
  const re = new RegExp("<style id='" + HTML_OVERRIDE_ID + "'([^>]*)>([\\s\\S]*?)<\\/style>");
  const m = re.exec(String(expr == null ? '' : expr));
  if (!m) return out;
  const sm = /data-hce-scope='([^']*)'/.exec(m[1] || '');
  if (sm) out.scope = sm[1];
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  let r;
  while ((r = ruleRe.exec(m[2] || '')) !== null) {
    const sel = String(r[1]).trim();
    const props = {};
    String(r[2]).split(';').forEach(function (d) {
      const i = d.indexOf(':');
      if (i < 0) return;
      const p = d.slice(0, i).trim();
      const v = d.slice(i + 1).replace(/!\s*important/gi, '').trim();
      if (p && v) props[p] = v;
    });
    if (sel && Object.keys(props).length) out.rules[sel] = props;
  }
  return out;
}

// 由 {选择器: {属性: 值}} 生成覆盖块。每个选择器先归一化成当前锚点形式（旧版规则
// 顺手升级，见 _htmlNormalizeSelector）；值为空tables示移除该属性。
// 值里的 " 一律转成 '（覆盖块最终要塞进 DAX 字符串字面量，双引号会破坏字面量）。
function _htmlBuildOverrideParts(rules, scope) {
  const parts = [];
  const root = _htmlScopeSelector(scope);
  let needsRoot = false;
  Object.keys(rules || {}).forEach(function (sel) {
    const props = rules[sel] || {};
    const decls = Object.keys(props)
      .filter(function (p) { return props[p] !== '' && props[p] != null; })
      .map(function (p) { return p + ':' + _htmlSanitizeCss(props[p]) + ' !important'; });
    if (!decls.length) return;
    const norm = _htmlNormalizeSelector(sel, scope);
    if (!norm) return;
    // 位置型规则挂在锚点容器上 → 保存时要确保容器被写进tables达式（见 _htmlComposeSave）
    if (norm.indexOf(root) === 0) needsRoot = true;
    parts.push(norm + '{' + decls.join(';') + '}');
  });
  return { parts: parts, needsRoot: needsRoot };
}

function _htmlRenderOverrideBlock(built, scope) {
  if (!built || !built.parts.length) return '';
  // 只有存在「位置型选择器」（锚定在锚点容器上）时才带令牌属性 —— 纯 class 规则不需要，
  // 带上反而会让一条没改动的旧块每次保存都产生无意义差异。
  const token = String(scope == null ? '' : scope).replace(/[^A-Za-z0-9_-]/g, '');
  const attr = (token && built.needsRoot) ? ' data-hce-scope=\'' + token + '\'' : '';
  return '<style id=\'' + HTML_OVERRIDE_ID + '\'' + attr + '>' + built.parts.join('') + '</style>';
}

function _htmlBuildOverrideBlock(rules, scope) {
  return _htmlRenderOverrideBlock(_htmlBuildOverrideParts(rules, scope), scope);
}

// 构造度量值引用 'table'[度量值]；tables名含 ' 转义为 ''、含非标识符字符加引号；名称含 ] 转义为 ]]
function _daxMeasureRef(table, name) {
  const nm = String(name == null ? '' : name).replace(/\]/g, ']]');
  let tbl = '';
  if (table) {
    const t = String(table).replace(/'/g, "''");
    tbl = /^[A-Za-z_][A-Za-z0-9_]*$/.test(t) ? t : "'" + t + "'";
  }
  return tbl ? tbl + '[' + nm + ']' : '[' + nm + ']';
}

// 从 execute_dax_query 的返回里取「第一行第一列」的值。
// 关键：ADOMD 对 DAX 查询返回的列名是**带方括号**的 —— ROW("html", …) 得到的键是 "[html]" 而不是 "html"
// （后端 tom_handler.execute_dax 用 row[reader.GetName(i)] 建键，GetName 自带方括号）。
// 所以绝不能硬编码字段名，必须优先用后端回传的 columns[0]，再退化为行对象的第一个键。
function _daxFirstValue(res) {
  if (!res || !res.success) return null;
  const rows = res.data;
  if (!rows || !rows.length) return null;
  const row = rows[0];
  if (!row || typeof row !== 'object') return null;
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const cols = res.columns;
  if (cols && cols.length) {
    const k = cols[0];
    if (has(row, k)) return row[k];
    // 容错：列名带括号 / 不带括号两种形态都试一遍（后端实现可能不同）
    const bare = String(k).replace(/^\[|\]$/g, '');
    if (has(row, bare)) return row[bare];
    if (has(row, '[' + bare + ']')) return row['[' + bare + ']'];
  }
  const keys = Object.keys(row);
  return keys.length ? row[keys[0]] : null;
}

// 组合保存结果：移除旧覆盖块与旧锚点容器 → 应用静态文本Replace →
// 需要时把tables达式包进锚点容器 → 追加新覆盖块（幂等，可反复保存）。
// 返回 {expr, block, textMissed, scopeRoot}：textMissed 为在源码中匹配不到（DAX 动态生成）的文本。
function _htmlComposeSave(baseExpr, rules, textEdits, scope) {
  // 先剥掉上次写入的覆盖块与锚点容器，再按本次规则重新拼 —— 保证重复保存幂等
  let expr = _htmlStripScopeRoot(_htmlStripOverrideBlock(String(baseExpr == null ? '' : baseExpr)));
  const missed = [];
  (textEdits || []).forEach(function (t) {
    if (!t || !t.from) { missed.push(t ? t.from : ''); return; }
    // 必须与候选判定同源：只Replace「落在字符串字面量里」的那一次出现。
    // 用裸 replace 会Replace第一次出现，而第一次出现可能正好在 `[Total Revenue]` 里 → 改坏模型。
    const at = _daxFirstSafeIndex(expr, t.from);
    if (at >= 0) expr = expr.slice(0, at) + (t.to == null ? '' : t.to) + expr.slice(at + t.from.length);
    else missed.push(t.from);
  });
  const built = _htmlBuildOverrideParts(rules, scope);
  const block = _htmlRenderOverrideBlock(built, scope);
  let next = expr.replace(/\s+$/, '');
  let scopeRoot = false;
  if (built.needsRoot && next) {
    next = _htmlScopeRootOpen(scope) + '\n' + next + '\n' + _htmlScopeRootClose();
    scopeRoot = true;
  }
  if (block) next += '\n& "' + _htmlSanitizeCss(block) + '"';
  return { expr: next, block: block, textMissed: missed, scopeRoot: scopeRoot };
}

// ================= 源码区：行级 diff（git diff 效果） =================
// 用途：源码面板默认以「差异」视图展示「调整前（模型里的原tables达式）」与
// 「调整后（Ctrl+S 将要写入的tables达式）」的变化，一眼看清改了哪几行。
// 为什么行级 LCS 而非逐字符：DAX 的改动要么是某行字面量里的文字Replace，
// 要么是末尾追加的一整行覆盖块 —— 行粒度足够精确，且结果读起来就是 diff。
//
// 返回行数组，每行 {type: 'eq'|'add'|'del', text, aNo, bNo}
// aNo = 左侧（调整前）行号，bNo = 右侧（调整后）行号，缺失侧为 null。
function _htmlLineDiff(before, after) {
  // 空tables达式视为「0 行」而不是「1 个空行」，否则空 → 有内容会被算成「删 1 空行 + 增 N 行」
  const split = function (t) {
    const s = String(t == null ? '' : t).replace(/\r\n?/g, '\n');
    return s === '' ? [] : s.split('\n');
  };
  const a = split(before), b = split(after);
  const n = a.length, m = b.length;

  // 公Total前后缀裁剪：本场景两侧通常只在末尾追加一行 <style> 覆盖块，前面 99% 行完全相同。
  // 只对中间窗口建 DP，O(n·m) → O(k·m)（k 一般 1~3）；滑块拖动时每帧都要重算 diff，
  // 这是长度量值下最实在的一处热点。裁剪不改变 LCS 结果（公Total前后缀必在 LCS 中）。
  let pre = 0;
  while (pre < n && pre < m && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < n - pre && suf < m - pre && a[n - 1 - suf] === b[m - 1 - suf]) suf++;
  const ca = a.slice(pre, n - suf), cb = b.slice(pre, m - suf);
  const cn = ca.length, cm = cb.length;

  // 规模保护：O(n·m) 的 DP tables在超大tables达式上会吃掉几十 MB。DAX 度量值通常几十行，
  // 真超了就退化为「整块删除 + 整块新增」（仍然可读，且不会卡死 UI）。
  if (cn * cm > 400000) {
    const fallback = [];
    a.forEach((t, i) => fallback.push({ type: 'del', text: t, aNo: i + 1, bNo: null }));
    b.forEach((t, j) => fallback.push({ type: 'add', text: t, aNo: null, bNo: j + 1 }));
    return fallback;
  }

  const W = cm + 1;
  const dp = new Int32Array((cn + 1) * W);
  for (let i = cn - 1; i >= 0; i--) {
    for (let j = cm - 1; j >= 0; j--) {
      dp[i * W + j] = (ca[i] === cb[j])
        ? dp[(i + 1) * W + (j + 1)] + 1
        : Math.max(dp[(i + 1) * W + j], dp[i * W + (j + 1)]);
    }
  }
  const rows = [];
  for (let k = 0; k < pre; k++) rows.push({ type: 'eq', text: a[k], aNo: k + 1, bNo: k + 1 });
  let i = 0, j = 0;
  while (i < cn && j < cm) {
    if (ca[i] === cb[j]) { rows.push({ type: 'eq', text: ca[i], aNo: pre + i + 1, bNo: pre + j + 1 }); i++; j++; }
    // 平局时优先「删除」：让新增行紧跟在对应删除行之后，读起来是「旧 → 新」而不是反的
    else if (dp[(i + 1) * W + j] >= dp[i * W + (j + 1)]) { rows.push({ type: 'del', text: ca[i], aNo: pre + i + 1, bNo: null }); i++; }
    else { rows.push({ type: 'add', text: cb[j], aNo: null, bNo: pre + j + 1 }); j++; }
  }
  while (i < cn) { rows.push({ type: 'del', text: ca[i], aNo: pre + i + 1, bNo: null }); i++; }
  while (j < cm) { rows.push({ type: 'add', text: cb[j], aNo: null, bNo: pre + j + 1 }); j++; }
  for (let k = 0; k < suf; k++) {
    const ai = n - suf + k, bi = m - suf + k;
    rows.push({ type: 'eq', text: a[ai], aNo: ai + 1, bNo: bi + 1 });
  }
  return rows;
}

function _htmlDiffStat(rows) {
  const st = { add: 0, del: 0, same: 0, changed: 0 };
  (rows || []).forEach(function (r) {
    if (r.type === 'add') st.add++;
    else if (r.type === 'del') st.del++;
    else st.same++;
  });
  st.changed = st.add + st.del;
  return st;
}

// 把行数组渲染成 diff 的 HTML。collapse=true 时把「较长的未改动区段」折叠成一行提示，
// 让改动在长tables达式里也能一眼看到（点折叠行即可展开全部）。
// mode = 'side' 时输出 side-by-side（左 = 旧、右 = 新）；单列时省略中间分隔列。
function _htmlDiffHtml(rows, opts) {
  const o = opts || {};
  const collapse = o.collapse !== false;
  const ctx = (o.context == null) ? 2 : o.context;   // 折叠时上下保留的上下文行数
  const minRun = 8;                                   // 少于这么多行的未改动区段不折叠
  const side = o.mode === 'side';                     // side-by-side 模式：每行两栏
  const esc = _daxEscapeHtml;
  // 一行单列模式（默认）
  const lineUnified = function (r, isFold) {
    const cls = isFold ? 'df-fold'
      : (r.type === 'add' ? 'df-add' : (r.type === 'del' ? 'df-del' : 'df-eq'));
    const sign = isFold ? '⋯' : (r.type === 'add' ? '+' : (r.type === 'del' ? '−' : ' '));
    const foldAttr = isFold ? ' data-df-expand="1" title="Click to expand these unchanged lines"' : '';
    return '<div class="df-line ' + cls + '"' + foldAttr + '>' +
      '<span class="df-no">' + (isFold ? '' : (r.aNo == null ? '' : r.aNo)) + '</span>' +
      '<span class="df-no">' + (isFold ? '' : (r.bNo == null ? '' : r.bNo)) + '</span>' +
      '<span class="df-sign">' + sign + '</span>' +
      '<span class="df-text">' + (isFold ? 'Expand ' + isFold + ' lines unchanged' : (esc(r.text) || '&nbsp;')) + '</span>' +
      '</div>';
  };
  // 一行 side 模式（每行是一行 .df-row，含左右两 .df-cell + 中间一条灰分隔）
  const lineSide = function (r) {
    const leftCls = r.type === 'del' ? 'df-del' : 'df-eq';
    const rightCls = r.type === 'add' ? 'df-add' : 'df-eq';
    const leftSign = r.type === 'del' ? '−' : ' ';
    const rightSign = r.type === 'add' ? '+' : ' ';
    const leftNo = r.aNo == null ? '' : r.aNo;
    const rightNo = r.bNo == null ? '' : r.bNo;
    // 对齐侧用空字符串占位：保持 row 高度，否则左右长度不一致会让 diff 看起来错位
    return '<div class="df-row ' + (r.type === 'eq' ? 'df-eq' : '') + '">' +
      '<div class="df-cell ' + leftCls + '">' +
        '<span class="df-no">' + leftNo + '</span>' +
        '<span class="df-no"></span>' +
        '<span class="df-sign">' + leftSign + '</span>' +
        '<span class="df-text">' + (esc(r.text) || '&nbsp;') + '</span>' +
      '</div>' +
      '<div class="df-mid"></div>' +
      '<div class="df-cell ' + rightCls + '">' +
        '<span class="df-no"></span>' +
        '<span class="df-no">' + rightNo + '</span>' +
        '<span class="df-sign">' + rightSign + '</span>' +
        '<span class="df-text">' + (esc(r.text) || '&nbsp;') + '</span>' +
      '</div>' +
      '</div>';
  };
  const foldSide = function (n) {
    return '<div class="df-row df-fold" data-df-expand="1" title="Click to expand these unchanged lines">' +
      '<div class="df-cell"><span class="df-no"></span><span class="df-no"></span><span class="df-sign">⋯</span>' +
      '<span class="df-text">Expand ' + n + ' lines unchanged</span></div>' +
      '</div>';
  };

  const emit = side ? lineSide : lineUnified;
  const out = [];

  // 先按类型切段，便于折叠连续未改动区段
  const segs = [];
  (rows || []).forEach(function (r) {
    const last = segs[segs.length - 1];
    if (last && last.type === r.type) last.items.push(r);
    else segs.push({ type: r.type, items: [r] });
  });

  segs.forEach(function (s) {
    const isEq = (s.type === 'eq');
    if (!collapse || !isEq || s.items.length < minRun) { s.items.forEach(function (r) { out.push(emit(r)); }); return; }
    const head = Math.max(1, ctx), tail = Math.max(1, ctx);
    s.items.slice(0, head).forEach(function (r) { out.push(emit(r)); });
    const hidden = s.items.length - head - tail;
    if (hidden > 0) {
      out.push(side ? foldSide(hidden) : lineUnified({}, hidden));
    }
    s.items.slice(s.items.length - tail).forEach(function (r) { out.push(emit(r)); });
  });

  if (!out.length) {
    return '<div class="df-empty">No changes yet; adjust style or text to see before → after line changes here</div>';
  }
  return out.join('');
}

// 源码区高度的钳制：往下拖到底也要留得住几行（min），往上拖到顶也要给预览区留出空间（reserved）。
function _htmlClampSourceHeight(px, total, min, reserved) {
  const lo = (min == null) ? 72 : min;
  const keep = (reserved == null) ? 200 : reserved;
  const hi = Math.max(lo + 40, (total || 620) - keep);
  const v = Number(px);
  if (!isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

// 由已渲染 DOM 中的元素推导稳定的 CSS 选择器：
//   1) 元素自身有 class → 用第一个 class（模板本身以 .hc-glass/.hc-card-title 等类组织，同类元素统一生效）
//   2) 无 class → 以最近的有 class 祖先为锚点，向下用 > tag:nth-of-type(n) 组合
//   3) 完全无 class 祖先 → 退化为 body 起的路径
// 编辑器往 DOM 上加的标记类，生成选择器 / 描述时必须排除 ——
// 否则「无 class 的元素」被选中后会生成 `.html-sel`，覆盖块只在自己被选中时才生效。
const HTML_MARKER_CLASSES = ['html-sel', 'html-hov', 'html-edit'];
function _htmlOwnClasses(el) {
  const raw = (el && el.classList) ? Array.prototype.slice.call(el.classList) : [];
  return raw.filter(function (c) { return HTML_MARKER_CLASSES.indexOf(c) < 0; });
}

// 元素的可读描述：div.hc-card / span / div#x
function _htmlDescribeEl(el) {
  if (!el || !el.tagName) return '';
  const tag = String(el.tagName).toLowerCase();
  const own = _htmlOwnClasses(el);
  const id = (el.id && String(el.id).indexOf('html-') !== 0) ? '#' + el.id : '';
  return tag + id + (own.length ? '.' + own[0] : '');
}

// 两段文本的最小差异片段：保留公Total前缀/后缀，返回中间变化的部分。
// 用途：DOM 文本是「静态片段 + DAX 动态值」拼接后的结果（如 `利润率 46.95% - 优秀`），
// 整串在源码里必然匹配不到；取其差异片段（`优秀` → `极佳`）才有可能唯一命中源码里的静态字面量。
function _htmlDiffChunk(before, after) {
  const a = String(before == null ? '' : before);
  const b = String(after == null ? '' : after);
  if (a === b) return null;
  let s = 0;
  while (s < a.length && s < b.length && a.charAt(s) === b.charAt(s)) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a.charAt(a.length - 1 - e) === b.charAt(b.length - 1 - e)) e++;
  const from = a.slice(s, a.length - e);
  if (!from) return null;                       // 纯新增文字：无法定位到源码片段
  return { from: from, to: b.slice(s, b.length - e) };
}

// ================= 改文字的安全边界：只允许落在 DAX 字符串字面量里 =================
// 线上报障：卡片标题 `Total Revenue` 与度量值引用 `[Total Revenue]` 同名时，写回变成了
// `VAR Rev = [营收]` —— 引用被破坏、模型直接报错。旧实现只判断「这段文字在源码里是否唯一」，
// 从不看那次出现**落在哪**，所以引用、函数名、关键字都可能被误改。
//
// 真正的安全边界只有一条：**展示文字一定在 DAX 字符串字面量（"..."）里，DAX 代码结构一定在外面**。
//   源码:  VAR Rev = [Total Revenue]              ← 代码（模型引用）
//          RETURN "<div>Total Revenue</div>"     ← 字面量（可编辑的展示文字）
// 于是候选必须落在某个字符串字面量内；代码里的 `[X]` / `'table'[列]` / `SUM(` / `RETURN` 天然被排除。
// 字面量里若正好写着 `[X]`（当普通文本用）也保守避开。
//
// 正向扫描（而非从 `[` 往回找引号）实现，避免 `""` / `''` / `]]` 转义的歧义；注释内容一并跳过。
function _daxScan(src) {
  const s = String(src == null ? '' : src);
  const strings = [];          // 字符串字面量 "..." 的区间
  const refs = [];             // 代码里的结构引用 [X] / 'table'[X] / tables[X]（字面量里的不算）
  // 标识符字符：ASCII + CJK/假名/拉丁扩展（DAX tables列名允许 Unicode，裸tables名 销售tables[金额] 也要能并入）
  const isWord = function (ch) { return /[A-Za-z0-9_\u00c0-\u024f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/.test(ch); };
  const isSpace = function (ch) { return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r'; };
  let i = 0, prev = null;      // prev = 紧邻左侧的 token（用来识别tables限定紧贴在 [ 之前）
  while (i < s.length) {
    const c = s.charAt(i);
    if (c === '/' && s.charAt(i + 1) === '/') {              // 行注释
      const e = s.indexOf('\n', i);
      i = (e < 0) ? s.length : e + 1; prev = null; continue;
    }
    if (c === '/' && s.charAt(i + 1) === '*') {              // 块注释
      const e = s.indexOf('*/', i + 2);
      i = (e < 0) ? s.length : e + 2; prev = null; continue;
    }
    if (c === '"') {
      let j = i + 1, end = -1;
      while (j < s.length) {
        if (s.charAt(j) === '"') {
          if (s.charAt(j + 1) === '"') { j += 2; continue; }   // "" = 转义的 "
          end = j; break;
        }
        j++;
      }
      if (end < 0) { prev = null; i++; continue; }             // 没有闭引号 → 当普通字符看
      strings.push([i, end + 1]);
      prev = { type: 'str', start: i, end: end + 1 };
      i = end + 1;
      continue;
    }
    if (c === '[') {
      let j = i + 1, end = -1;
      while (j < s.length) {
        if (s.charAt(j) === ']') {
          if (s.charAt(j + 1) === ']') { j += 2; continue; }   // ]] = 转义的 ]
          end = j; break;
        }
        j++;
      }
      if (end < 0) { prev = null; i++; continue; }            // 没有闭括号 → 当普通字符看
      let start = i;
      if (prev && prev.end === i && (prev.type === 'quoted' || prev.type === 'word')) start = prev.start;
      refs.push([start, end + 1]);
      prev = { type: 'ref', start: start, end: end + 1 };
      i = end + 1;
      continue;
    }
    if (c === "'") {
      let j = i + 1, end = -1;
      while (j < s.length) {
        if (s.charAt(j) === "'") {
          if (s.charAt(j + 1) === "'") { j += 2; continue; }   // '' = 转义的 '
          end = j; break;
        }
        j++;
      }
      if (end < 0) { prev = null; i++; continue; }
      prev = { type: 'quoted', start: i, end: end + 1 };
      i = end + 1;
      continue;
    }
    if (isWord(c)) {
      let j = i;
      while (j < s.length && isWord(s.charAt(j))) j++;
      prev = { type: 'word', start: i, end: j };
      i = j;
      continue;
    }
    if (isSpace(c)) { i++; continue; }                        // 空白断开「tables[列]」的紧邻关系
    prev = null;
    i++;
  }
  return { strings: strings, refs: refs };
}

function _daxRefSpans(src) { return _daxScan(src).refs; }
function _daxStringSpans(src) { return _daxScan(src).strings; }

// [pos, pos+len) 是否与任一区间相交
function _daxInSpans(spans, pos, len) {
  const end = pos + len;
  for (let i = 0; i < (spans || []).length; i++) {
    if (pos < spans[i][1] && spans[i][0] < end) return true;
  }
  return false;
}

function _daxIndexOfAll(src, needle) {
  const out = [];
  if (!needle) return out;
  let i = src.indexOf(needle);
  while (i >= 0) { out.push(i); i = src.indexOf(needle, i + 1); }
  return out;
}

// 某次出现是否「安全」= 落在字符串字面量内，且不压在字面量里的 `[X]` 上
function _daxHitSafe(scan, pos, len) {
  return _daxInSpans(scan.strings, pos, len) && !_daxInSpans(scan.refs, pos, len);
}

// 第一个**安全**的出现位置；没有则 -1。
// plan（算候选）与 compose（真写回）Total用同一个判定，避免出现「预览说要改这里、实际改了那里」。
function _daxFirstSafeIndex(src, needle) {
  const scan = _daxScan(src);
  const hits = _daxIndexOfAll(src, needle);
  for (let i = 0; i < hits.length; i++) {
    if (_daxHitSafe(scan, hits[i], needle.length)) return hits[i];
  }
  return -1;
}

// 把 DOM 文本改动映射成可写回 DAX 的Replace对。候选按「精确度」排序，取第一个在源码中
// **落在字符串字面量里、且恰好出现一次**者：
//   1) `>文字<` / `>文字` / `文字<`           —— 带上元素边界，把匹配钉在「标签之间的文本节点」上
//                                               （HTML 卡片里标签常与 DAX 引用同名，如
//                                                `<div>Total Revenue</div>` 与 `[Total Revenue]`）
//   2) 整串                                   —— 兜底
//   3) 差异片段（common prefix/suffix 之外的部分）—— 应对「静态片段 + DAX 动态值」拼接
//   4) 都不唯一 / 只落在代码结构里 → 不写回（宁可不动，也不改坏模型引用、不改错 SWITCH 分支）
// 返回 { plan, reason }：reason ∈ ''（成功）/ 'none'（没改动）/ 'code'（只落在 DAX 代码结构里）
//                            / 'ambiguous'（多处同名）/ 'dynamic'（源码里根本没这段文字）。
function _htmlPlanTextEditInfo(before, after, source) {
  const src = String(source == null ? '' : source);
  const a = String(before == null ? '' : before);
  const b = String(after == null ? '' : after);
  if (a === b) return { plan: null, reason: 'none' };
  const scan = _daxScan(src);
  // 候选按「定位精确度」排序 —— 带元素边界的写法把匹配钉在「两个标签之间的文本节点」上，
  // 比裸串更精确（裸串可能命中属性值、或别处的字面量），所以边界优先、裸串兜底。
  const cands = [];
  const push4 = function (x, y) {
    if (!x) return;
    cands.push({ from: '>' + x + '<', to: '>' + y + '<' });
    cands.push({ from: '>' + x, to: '>' + y });
    cands.push({ from: x + '<', to: y + '<' });
    cands.push({ from: x, to: y });
  };
  push4(a, b);
  const d = _htmlDiffChunk(a, b);
  if (d && d.from) push4(d.from, d.to);
  let sawAny = false, sawAmbiguous = false;
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    if (!c.from) continue;
    const hits = _daxIndexOfAll(src, c.from);
    if (!hits.length) continue;
    sawAny = true;
    const safe = hits.filter(function (p) { return _daxHitSafe(scan, p, c.from.length); });
    if (!safe.length) continue;                                 // 只落在代码结构里 → 这个候选不可用
    if (safe.length === 1) return { plan: c, reason: '' };
    sawAmbiguous = true;
  }
  if (!sawAny) return { plan: null, reason: 'dynamic' };
  return { plan: null, reason: sawAmbiguous ? 'ambiguous' : 'code' };
}

function _htmlPlanTextEdit(before, after, source) {
  return _htmlPlanTextEditInfo(before, after, source).plan;
}

// 边框属性名：dir ∈ all/top/right/bottom/left，sub ∈ width/style/color
function _htmlBorderProp(dir, sub) {
  const d = ['top', 'right', 'bottom', 'left'].indexOf(dir) >= 0 ? dir : '';
  return (d ? 'border-' + d : 'border') + '-' + sub;
}

// 由已渲染 DOM 中的元素推导稳定的 CSS 选择器：
//   1) 元素自身有 id → 用 #id（最稳定，且与包裹层级无关）
//   2) 元素自身有 class（排除编辑器标记类）→ 用第一个 class（模板以 .hc-glass/.hc-card-title 等类组织，同类元素统一生效）
//   3) 无 id/class → 以最近的有 id/class 祖先为锚点，向下用 > tag:nth-of-type(n) 组合
//   4) 完全没有锚点 → 用「本度量值自己的锚点容器」作作用域，向下拼位置路径
//      （绝不从 body 起算 —— 预览与报tables的包裹层级不同，会错位命中外层容器／整块内容）
function _htmlBuildSelector(el, doc, scope) {
  if (!el || !el.tagName) return '';
  if (_htmlIsScopeRootEl(el)) return '';   // 锚点容器只作定位用，不参与选择器生成
  const ownId = (el.id && String(el.id).indexOf('html-') !== 0) ? String(el.id) : '';
  if (ownId) return '#' + _htmlCssIdent(ownId);
  const own = _htmlOwnClasses(el);
  if (own.length) return '.' + _htmlCssIdent(own[0]);
  const docBody = (doc && doc.body) || null;
  const segs = [];
  let cur = el, anchored = false;
  while (cur && cur !== docBody && cur !== (doc && doc.documentElement)) {
    const tag = String(cur.tagName || '').toLowerCase();
    if (!tag) break;
    let nth = 1;
    let sib = cur.previousElementSibling;
    while (sib) {
      if (sib.tagName === cur.tagName) nth++;
      sib = sib.previousElementSibling;
    }
    if (_htmlIsScopeRootEl(cur)) {
      // 走到锚点容器 → 到此为止：上面的段本就是相对它的直接子级，直接挂它的 id
      anchored = true;
      segs.unshift(_htmlScopeSelector(scope));
      break;
    }
    const cls = _htmlOwnClasses(cur);
    const id = (cur.id && String(cur.id).indexOf('html-') !== 0) ? String(cur.id) : '';
    if (id) { segs.unshift('#' + _htmlCssIdent(id)); anchored = true; break; }
    if (cls.length) { segs.unshift('.' + _htmlCssIdent(cls[0])); anchored = true; break; }
    segs.unshift(tag + ':nth-of-type(' + nth + ')');
    cur = cur.parentElement;
  }
  if (!segs.length) return '';
  // 锚点是 class / id → 天然与包裹层级无关，直接用；
  // 否则挂在本度量值自己的锚点容器上（保存时会把它写进tables达式）
  if (anchored) return segs.join(' > ');
  return _htmlScopeSelector(scope) + ' > ' + segs.join(' > ');
}

// 滑块拖动时实时回显右侧数值（applyStyle/applyBorder 已改样式，但右侧数字需单独同步，
// 因为右侧 span 只在 syncPanel 选中元素时刷新）。直接取滑块原始 value，对小数（行距/不透明）也精确。
function htmlLiveLabel(input) {
  if (!input) return;
  const s = document.getElementById(input.id + '-v');
  if (s) s.textContent = input.value;
}

let _htmlEditor = (function () {
  let iframe = null, doc = null;
  let selectedEl = null, editingEl = null, editBefore = '';
  let undoStack = [], redoStack = [];
  let node = null, renderedByDax = false;
  let edits = {};          // {选择器: {css属性: 值}} —— 保存时生成覆盖块
  let texts = [];          // [{from, to}] —— 能写回 DAX 的文本改动
  let dynamicTexts = 0;    // 由 DAX 动态生成、无法写回的文本改动次数（仅用于提示）
  let clearedOverrides = false;   // 用户点了「清除改动」→ 允许保存以移除已有覆盖块
  let scopeToken = '';            // 当前度量值的位置型选择器作用域令牌（见 _htmlScopeSelector）
  let upgradeHint = '';            // 载入时升级了旧版锚点 → 渲染完成后在状态栏提示一次
  let borderDir = 'all';          // 边框面板当前编辑的边
  let adjusting = false;          // 滑块手势中：撤销快照只在手势开始时取一次
  let pendingReselect = null;     // 重新渲染后尝试恢复的选中选择器
  let originalSource = '';        // 载入时的原始tables达式 —— diff 的「调整前」一侧
  let sourceMode = 'diff';        // 'diff' | 'code' —— 源码区两种视图
  let diffCollapse = true;        // diff 是否折叠未改动的长区段
  let sourceTimer = null;         // diff 重绘节流句柄（滑块拖动时避免每帧重建 DOM）
  let resizerBound = false;
  let diffClickBound = false;
  let windowResizedBound = false; // 宽窄切换的 resize 是否挂过（避免重复挂载）
  let resizeTimer = null;         // resize 节流到 rAF（多次 resize 只取一帧）
  let docEpoch = 0;               // iframe 文档世代：撤销快照只对同一世代的 DOM 有效
  let renderSeq = 0;              // 渲染序号：只接受最新一次 DAX 查询的结果
  let renderPending = false;      // 是否有渲染在飞（防止重复发查询）
  let saving = false;             // 保存中：防止长按 Ctrl+S 重复提交
  let sourceEdited = false;       // 用户在「源码」视图手工编辑过 textarea
  let panelBound = false;         // 样式面板事件委托只绑一次
  const DEFAULT_SOURCE_H = 220;   // 源码区默认高度（px）
  const MIN_SOURCE_H = 72;
  const LS_SOURCE_H = 'nexus.htmlSourceHeight';
  const LS_SOURCE_HIDDEN = 'nexus.htmlSourceHidden';
  const LS_SOURCE_MODE = 'nexus.htmlSourceMode';
  function darkPreviewCss() {
    const dark = document.documentElement.getAttribute('data-bs-theme') === 'dark';
    return dark ? 'html,body{background:#1c1f26 !important;color:#e6e8eb !important;}' : '';
  }
  const BASE_CSS = '<style>html,body{margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Microsoft YaHei",sans-serif;color:#222;line-height:1.5;}' +
    '.html-sel{outline:2px solid #0d6efd !important;outline-offset:1px;}' +
    '.html-hov{outline:1px dashed #0d6efd !important;outline-offset:1px;cursor:pointer;}' +
    '.html-edit{outline:2px dashed #198754 !important;outline-offset:1px;cursor:text;}' +
    '</style>';

  const $ = (id) => document.getElementById(id);
  function setStatus(t, isErr) { const el = $('html-measure-status'); if (el) { el.textContent = t || ''; el.className = 'small ms-auto ' + (isErr ? 'text-danger' : 'text-muted'); } }
  const UI_MARK_CLASSES = ['html-sel', 'html-hov', 'html-edit', 'html-deleted'];
  // 撤销快照里不能带编辑器自己注入的标记类：恢复后会留下「幽灵选中」蓝框、
  // hover 虚线与删除态（逻辑上 selectedEl 已是 null，applyStyle 会报「先选中元素」）。
  function snapshot() {
    if (!doc || !doc.body) return '';
    return String(doc.body.innerHTML || '').replace(/\sclass="([^"]*)"/g, function (full, cls) {
      const kept = String(cls).split(/\s+/).filter(function (c) {
        return c && UI_MARK_CLASSES.indexOf(c) < 0;
      }).join(' ');
      return kept ? ' class="' + kept + '"' : '';
    });
  }
  // diff 的「调整前」与 save() 的护栏基准必须是同一个：模型里当前tables达式，
  // 而不是刚被用户编辑过的 textarea。
  function baselineSource() { return String(originalSource || '').replace(/\s+$/, ''); }
  function currentSel() { return selectedEl ? selFor(selectedEl) : null; }
  function markDirty(on) { const b = $('html-dirty-badge'); if (b) b.classList.toggle('d-none', !on); }
  // 统一的选择器入口：位置型选择器必须带上本度量值的作用域令牌
  function selFor(el) { return _htmlBuildSelector(el, doc, scopeToken); }
  // 位置型选择器需要作用域锚点；这里给一致性提示（拒绝写入而不是写坏规则）
  // 预览里统计规则命中数：规则可能挂在「本次保存后才会写入的锚点容器」上（旧度量值首次
  // 编辑时），直接查会得到 0 —— 这时按锚点内部路径再数一次，避免用「匹配 0 个元素」误导用户。
  function countMatches(sel) {
    if (!doc || !doc.querySelectorAll || !sel) return 0;
    let n = 0;
    try { n = doc.querySelectorAll(sel).length; } catch (_) { n = 0; }
    if (n) return n;
    const rel = String(sel).replace(/^#hce-root-[A-Za-z0-9_-]+\s*>\s*/, '');
    if (rel !== sel) { try { n = doc.querySelectorAll(rel).length; } catch (_) { n = 0; } }
    return n;
  }
  // 已保存的规则在预览里一条都匹配不到 → 大概率已随 HTML 改动失效。**不丢弃**（丢了用户
  // 就再也看不到这条规则、删除效果也会莫名消失），只如实提示，是否清空交给用户决定。
  function warnStaleRules() {
    if (upgradeHint || !doc || !doc.querySelectorAll) return;
    let miss = 0;
    Object.keys(edits).forEach(function (sel) { if (!countMatches(sel)) miss++; });
    if (miss) {
      setStatus('has ' + miss + ' saved rule(s) no longer match any element (they may be stale after HTML edits); use Clear all changes to remove them', true);
    }
  }
  function syncDesc(el) {
    const d = $('html-sel-desc');
    if (!d) return;
    if (!el) { d.textContent = 'No element selected'; d.title = ''; return; }
    d.textContent = _htmlDescribeEl(el) || '(element)';
    d.title = 'Selector: ' + (selFor(el) || '(cannot generate selector; changes will not be written)');
  }
  function setEmptyText(t) {
    const empty = $('html-measure-empty');
    if (!empty) return;
    empty.classList.remove('d-none');
    const p = empty.querySelector('p');
    if (p) p.textContent = t;
  }
  function hidePanel() { selectedEl = null; const p = $('html-style-panel'); if (p) p.classList.add('d-none'); syncDesc(null); }
  function setBusy(b) {
    const btns = document.querySelectorAll('#tab-html button');
    btns.forEach(function (x) { x.disabled = !!b; });
  }

  // 载入时把模型里已有的覆盖块还原成编辑态：
  //   · 上次保存过的规则必须继续留在 edits 里，否则下一次保存会把它们整块丢掉
  //     （tables现：删掉的元素过一会儿又冒出来）
  //   · 旧版锚点（body 起点 / :has(> style…) 容器）在这里统一升级成当前的「锚点容器」
  //     形式 —— 纯字符串变换，规则不会丢；保存时再把锚点容器写进tables达式（见 _htmlComposeSave）
  function seedFromExpression(expr) {
    upgradeHint = '';
    scopeToken = _htmlScopeTokenFor(node && node.table, node && node.name);
    const parsed = _htmlParseOverrideBlock(expr);
    edits = {};
    let upgraded = 0, empty = 0;
    Object.keys(parsed.rules || {}).forEach(function (sel) {
      const norm = _htmlNormalizeSelector(sel, scopeToken);
      if (!norm) { empty++; return; }
      if (norm !== sel) upgraded++;
      edits[norm] = Object.assign({}, edits[norm] || {}, parsed.rules[sel]);
    });
    if (upgraded) {
      markDirty(true);
      upgradeHint = 'Turned ' + upgraded + ' legacy position rule(s) upgraded to anchor-container form' +
        ' · press Ctrl+S to apply in the report';
    } else if (empty) {
      markDirty(true);
      upgradeHint = 'has ' + empty + ' rule(s) are stale (element not found); press Ctrl+S to remove them from the model';
    }
  }

  function load(n) {
    renderSeq++;              // 作废上一次度量值仍在飞的 DAX 查询结果
    renderPending = false;
    saving = false;
    sourceEdited = false;
    node = n || window.currentHtmlMeasureNode;
    edits = {}; texts = []; undoStack = []; redoStack = [];
    clearedOverrides = false; dynamicTexts = 0;
    editingEl = null; adjusting = false; borderDir = 'all'; pendingReselect = null;
    originalSource = ''; upgradeHint = ''; scopeToken = '';
    hidePanel(); markDirty(false);
    initSourcePanel();
    const dirSel = $('html-bdir'); if (dirSel) dirSel.value = 'all';
    const title = $('html-measure-title');
    if (!node) {
      if (title) title.textContent = '';
      const s0 = $('html-measure-source'); if (s0) s0.value = '';
      renderSource();
      setStatus('');
      setEmptyText('Select an HTML measure on the left to render its visual preview here');
      return;
    }
    if (title) title.textContent = (node.table ? node.table + '.' : '') + node.name;
    const expr = node.expression || '';
    const src = $('html-measure-source');
    if (src) src.value = expr;
    originalSource = expr;      // diff 的「调整前」= 模型里当前的tables达式（含上次写入的覆盖块）
    seedFromExpression(expr);
    renderSource();
    render();
  }

  // 渲染预览：优先用 DAX 真正求值该度量值（拿到含 [HTML 主题] 样式与动态值的最终 HTML）；
  // 未连接模型 / 求值失败时，退化为仅渲染tables达式里的静态 HTML 片段并明确提示。
  function render() {
    if (!node) return;
    const seq = ++renderSeq;   // 每次渲染作废旧请求：切换度量值 / 连点刷新 / 双渲染都不会串台
    const api = (typeof appBridge !== 'undefined' && appBridge.api) ? appBridge.api : null;
    if (api && typeof api.execute_dax_query === 'function' && node.table && node.name) {
      setStatus('Rendering from the model…');
      setBusy(true);
      renderPending = true;
      let settled = false;
      const done = function () {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        // 只有最新一次渲染才解禁按钮：否则第一次完成就把第二次查询期间的按钮放开了
        if (seq === renderSeq) { renderPending = false; setBusy(false); }
      };
      const timer = setTimeout(done, 20000);   // 兜底：桥接异常时不至于让按钮一直禁用
      const q = 'EVALUATE ROW("html", ' + _daxMeasureRef(node.table, node.name) + ')';
      Promise.resolve(api.execute_dax_query(q, 1)).then(function (r) {
        done();
        if (seq !== renderSeq) return;   // 过期结果：直接丢弃，不覆盖新预览
        const val = _daxFirstValue(r);   // 列名可能带方括号（[html]），不能硬编码 .html
        if (val && String(val).indexOf('<') >= 0) {
          renderedByDax = true;
          renderFragment(String(val));
          setStatus('Rendered live from the model (including theme styles and dynamic values)');
        } else if (val) {
          // 不是 HTML 度量值：直接展示返回值，避免把普通度量值渲染成空白
          renderedByDax = true;
          renderFragment('<div style="padding:12px;color:#666;font-size:12px;">This measure does not return HTML:</div>' +
            '<pre style="margin:0;padding:0 12px 12px;font-size:13px;white-space:pre-wrap;">' + _daxEscapeHtml(String(val)) + '</pre>');
          setStatus('This measure does not return HTML (expand Source to inspect)', true);
        } else {
          renderFromLiteral((r && r.msg) ? ('Model evaluation failed (' + r.msg + '), rendering only static snippets') : 'The model returned nothing; rendering only static snippets');
        }
      }).catch(function () {
        done();
        if (seq !== renderSeq) return;
        renderFromLiteral('Model evaluation error; rendering only static snippets');
      });
      return;
    }
    renderFromLiteral('No model connected; rendering only static HTML snippets from the expression');
  }

  function renderFromLiteral(statusText) {
    renderedByDax = false;
    const src = $('html-measure-source');
    const expr = (src && src.value) ? src.value : (node ? (node.expression || '') : '');
    const lit = _extractHtmlLiteral(expr);
    if (!lit) {
      setEmptyText('This measure has no complete HTML string literal to preview (expand Source to inspect)');
      setStatus(statusText || 'No HTML snippet found', true);
      return;
    }
    renderFragment(lit.html);
    setStatus(statusText || 'Rendered a static snippet');
  }

  function renderFragment(html) {
    iframe = $('html-measure-preview');
    if (!iframe) return;
    // srcdoc 每次生成全新 document。撤销快照里记下文档世代，restoreState 只对同世代回写
    // innerHTML —— 既不会把旧画布内容写进新画布，也不必清空整条撤销栈（保存后仍可撤销）。
    docEpoch++;
    // 先记下当前选择：重新渲染后按同一选择器恢复（保存后的确认渲染不该丢掉编辑上下文）
    const keep = pendingReselect || (selectedEl ? selFor(selectedEl) : null);
    pendingReselect = null;
    editingEl = null;
    hidePanel();   // 重新渲染后旧的选中元素已失效
    iframe.srcdoc = '<!doctype html><html><head>' + BASE_CSS + '<style>' + darkPreviewCss() + '</style></head><body>' + (html || '') + '</body></html>';
    iframe.onload = function () {
      renderPending = false;
      doc = iframe.contentDocument;
      if (doc && doc.body) doc.body.classList.add('html-canvas');
      attachListeners();
      const empty = $('html-measure-empty'); if (empty) empty.classList.add('d-none');
      warnStaleRules();   // 已保存的规则可能已随 HTML 改动失效 → 如实提示（不丢弃）
      // 载入时升级过旧版锚点 → 这里补一次提示（渲染流程里的「已按模型实时渲染」会把它盖掉）
      if (upgradeHint) setStatus(upgradeHint, true);
      if (keep && doc && doc.querySelector) {
        let again = null;
        try { again = doc.querySelector(keep); } catch (_) { again = null; }
        if (again) selectEl(again);
      }
    };
  }

  // ---- 命中判定：点大块背景容器时逐层下沉到内部元素，避免"永远只能选到最外层" ----
  // 锚点容器（hce-root-*）是我们自己插入的定位用元素，不属于用户内容 → 视同画布根，不可选中
  function isCanvasRoot(el) {
    return !el || el === doc.body || el === doc.documentElement || _htmlIsScopeRootEl(el);
  }
  function firstChildEl(el) {
    if (!el || !el.children) return null;
    for (let i = 0; i < el.children.length; i++) {
      const c = el.children[i];
      if (c && c.nodeType === 1) return c;
    }
    return null;
  }
  function isLargeContainer(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = String(el.tagName || '').toLowerCase();
    if (['img', 'svg', 'canvas', 'video', 'button', 'input', 'select', 'textarea', 'a', 'label', 'table', 'nav', 'form'].indexOf(tag) >= 0) return false;
    const win = (iframe && iframe.contentWindow) || null;
    if (!win || typeof win.getComputedStyle !== 'function') return false;
    if (typeof el.getBoundingClientRect !== 'function') return false;
    let cs = null;
    try { cs = win.getComputedStyle(el); } catch (_) { return false; }
    if (!cs) return false;
    if (cs.position === 'fixed' || cs.position === 'sticky') return false;
    const r = el.getBoundingClientRect();
    if (!r) return false;
    const vw = win.innerWidth || 1000, vh = win.innerHeight || 700;
    return r.width * r.height > vw * vh * 0.4;
  }
  // 解析点击目标：容器下沉；点到「已选中」的元素则上浮一级（文字 → 卡片容器）
  function resolveClickTarget(t) {
    if (!t || t.nodeType !== 1 || isCanvasRoot(t)) return null;
    if (t === selectedEl) {
      const p = t.parentElement;
      return (p && !isCanvasRoot(p)) ? p : t;
    }
    let el = t, guard = 0;
    while (el && isLargeContainer(el) && guard++ < 8) {
      const c = firstChildEl(el);
      if (!c) break;
      el = c;
    }
    return el;
  }

  function attachListeners() {
    if (!doc) return;
    doc.addEventListener('mouseover', function (e) {
      if (editingEl) return;
      const el = e.target;
      if (isCanvasRoot(el)) return;
      clearHover();
      if (el.classList) el.classList.add('html-hov');
    });
    doc.addEventListener('mouseout', function () { if (!editingEl) clearHover(); });
    doc.addEventListener('click', function (e) {
      if (editingEl) return;        // 编辑中：交给浏览器处理光标
      if (e.detail > 1) return;     // 双击的第二击留给 dblclick，不参与选择
      const el = resolveClickTarget(e.target);
      if (!el) return;
      e.preventDefault(); e.stopPropagation();
      selectEl(el);
    }, true);
    doc.addEventListener('dblclick', function (e) {
      // 双击必须编辑「光标下的那个元素」本身，不能再走"再点一次上浮父级"（否则双击文字会去改父容器）
      const raw = e.target;
      const el = (raw && raw.nodeType === 1 && !isCanvasRoot(raw)) ? raw : selectedEl;
      if (!el) return;
      e.preventDefault(); e.stopPropagation();
      if (el !== selectedEl) selectEl(el);
      startEdit(el);
    }, true);
    doc.addEventListener('keydown', function (e) { onShortcut(e); }, true);
  }
  function clearHover() { if (doc) doc.querySelectorAll('.html-hov').forEach(function (x) { x.classList.remove('html-hov'); }); }

  // 选中时把边框方向自动定位到「唯一有边框的那条边」——
  // 本项目 HTML 度量值里 `border-left:5px solid " & Color & "`（卡片左侧重点色）是常见写法，
  // 自动定位到「左边」后，颜色/粗细面板回显的才是这一条边，而不是误导性的 border-top。
  function autoBorderDir(el) {
    let dir = 'all';
    try {
      const win = iframe && iframe.contentWindow;
      if (!win || !win.getComputedStyle) return dir;
      const cs = win.getComputedStyle(el);
      const w = (p) => parseFloat(cs.getPropertyValue(p)) || 0;
      const sides = [
        ['top', w('border-top-width')], ['right', w('border-right-width')],
        ['bottom', w('border-bottom-width')], ['left', w('border-left-width')]
      ];
      const on = sides.filter(function (s) { return s[1] > 0; });
      if (on.length === 1) dir = on[0][0];
    } catch (_) {}
    return dir;
  }

  function selectEl(el) {
    if (!el) return;
    if (selectedEl && selectedEl !== el && selectedEl.classList) selectedEl.classList.remove('html-sel');
    selectedEl = el;
    if (el.classList) el.classList.add('html-sel');
    borderDir = autoBorderDir(el);
    const dirSel = $('html-bdir'); if (dirSel) dirSel.value = borderDir;
    const panel = $('html-style-panel'); if (panel) panel.classList.remove('d-none');
    syncDesc(el);
    syncPanel(el);
    refreshDeleteBtn();
  }
  function deselect() {
    if (selectedEl && selectedEl.classList) selectedEl.classList.remove('html-sel');
    selectedEl = null; editingEl = null;
    const p = $('html-style-panel'); if (p) p.classList.add('d-none');
    syncDesc(null);
    refreshDeleteBtn();
    setStatus('Deselected · click an element in the preview to select it again');
  }
  function selectParent() {
    if (!selectedEl) { setStatus('Click an element in the preview first', true); return; }
    const p = selectedEl.parentElement;
    if (!p || isCanvasRoot(p)) { setStatus('This is already the outermost element in the preview', true); return; }
    clearHover(); selectEl(p);
    setStatus('Selected parent: ' + _htmlDescribeEl(p));
  }
  function selectChild() {
    if (!selectedEl) { setStatus('Click an element in the preview first', true); return; }
    const c = firstChildEl(selectedEl);
    if (!c) { setStatus('This element has no children', true); return; }
    clearHover(); selectEl(c);
    setStatus('Selected child: ' + _htmlDescribeEl(c));
  }

  // 计算样式里取第一个数值（'14px 20px' → 14；'normal' → null）
  function firstPx(v) {
    const m = String(v == null ? '' : v).match(/-?\d*\.?\d+/);
    return m ? Math.round(parseFloat(m[0])) : null;
  }
  function numOrNull(v) {
    const n = parseFloat(v);
    return isFinite(n) ? Math.round(n * 100) / 100 : null;
  }
  function rgbToHex(c) {
    if (!c || c.charAt(0) !== 'r') return '#000000';
    const m = c.match(/\d+/g); if (!m || m.length < 3) return '#000000';
    return '#' + m.slice(0, 3).map(x => (+x).toString(16).padStart(2, '0')).join('');
  }
  function syncPanel(el) {
    if (!el) return;
    // 用 iframe 自己的窗口取计算样式（跨文档场景更可靠）
    const win = (iframe && iframe.contentWindow) ? iframe.contentWindow : null;
    let cs = null;
    try { cs = (win && win.getComputedStyle) ? win.getComputedStyle(el) : null; } catch (_) { cs = null; }
    if (!cs) return;
    const set = (id, v) => { const x = $(id); if (x && v != null && v !== '') x.value = v; };
    // 滑块 + 右侧数值回显；无该属性（如 line-height:normal）时显示 – 并把滑块归到 0（在范围内时）
    const setSlider = (id, v) => {
      const x = $(id), s = $(id + '-v');
      if (v == null || v === '') {
        if (s) s.textContent = '–';
        if (x) {
          const lo = parseFloat(x.min), hi = parseFloat(x.max);
          if (isFinite(lo) && isFinite(hi) && lo <= 0 && hi >= 0) x.value = 0;
          else if (isFinite(lo)) x.value = lo;
        }
        return;
      }
      if (x) x.value = v;
      if (s) s.textContent = String(v);
    };
    const prop = (p) => (cs.getPropertyValue ? (cs.getPropertyValue(p) || '') : '');

    setSlider('html-fs', firstPx(cs.fontSize));
    set('html-fw', cs.fontWeight || '');
    const fsN = parseFloat(cs.fontSize) || 16;
    setSlider('html-lh', cs.lineHeight === 'normal' ? null : numOrNull(parseFloat(cs.lineHeight) / fsN));
    setSlider('html-ls', cs.letterSpacing === 'normal' ? null : numOrNull(cs.letterSpacing));
    set('html-ta', cs.textAlign === 'start' ? 'left' : (cs.textAlign || ''));
    const colEl = $('html-color'); if (colEl && cs.color && cs.color.charAt(0) === 'r') colEl.value = rgbToHex(cs.color);
    const bgEl = $('html-bg');
    if (bgEl && cs.backgroundColor && cs.backgroundColor.charAt(0) === 'r' && cs.backgroundColor.indexOf('rgba(0, 0, 0, 0)') !== 0) {
      bgEl.value = rgbToHex(cs.backgroundColor);
    }
    setSlider('html-pad', firstPx(cs.padding));
    setSlider('html-mar', firstPx(cs.margin));
    setSlider('html-radius', firstPx(cs.borderRadius));

    // 边框：读当前 borderDir 对应的那条边（all → 取上边做代tables，避免 border-width 简写串）
    const wProp = borderDir === 'all' ? 'border-top-width' : _htmlBorderProp(borderDir, 'width');
    const sProp = borderDir === 'all' ? 'border-top-style' : _htmlBorderProp(borderDir, 'style');
    const cProp = borderDir === 'all' ? 'border-top-color' : _htmlBorderProp(borderDir, 'color');
    const bw = firstPx(prop(wProp));
    setSlider('html-bw', bw == null ? 0 : bw);
    const bs = prop(sProp);
    const bsEl = $('html-bs'); if (bsEl) bsEl.value = (bs === 'none' || bs === 'hidden') ? '' : bs;
    const bc = prop(cProp);
    const bcEl = $('html-bc'); if (bcEl && bc.charAt(0) === 'r') bcEl.value = rgbToHex(bc);

    setSlider('html-op', numOrNull(cs.opacity));
  }

  function pushUndo() {
    const s = snapshot();
    if (!s) return;
    const top = undoStack[undoStack.length - 1];
    if (top && top.html === s) return;      // 状态没变（例如只是聚焦了滑块）→ 不产生空快照
    undoStack.push({ html: s, edits: JSON.parse(JSON.stringify(edits)), texts: texts.slice(), sel: currentSel(), epoch: docEpoch });
    if (undoStack.length > 100) undoStack.shift();
    redoStack = [];
  }
  // 滑块手势开始：撤销快照只在手势第一次生效时取一次（拖动中 oninput 会触发几十次）
  function beginAdjust() { if (adjusting) return; adjusting = true; pushUndo(); }
  // 手势只在 blur / pointerup 时收尾：原先 onchange 立刻复位 adjusting，
  // 键盘方向键每次 change 都会重新 pushUndo 一条，一次手势被拆成 N 条历史。
  function endAdjust() {
    if (!adjusting) return;
    adjusting = false;
    cancelSourceTimer();
    renderSource();
  }
  function currentState() {
    return { html: snapshot(), edits: JSON.parse(JSON.stringify(edits)), texts: texts.slice(), sel: currentSel(), epoch: docEpoch };
  }
  function restoreState(st) {
    edits = st.edits || {};
    texts = st.texts || [];
    // 跨世代的快照只恢复规则/文字状态，不把旧 document 的 HTML 写进新 document
    if (doc && doc.body && (st.epoch == null || st.epoch === docEpoch)) doc.body.innerHTML = st.html || '';
    selectedEl = null; editingEl = null;
    const p = $('html-style-panel'); if (p) p.classList.add('d-none');
    syncDesc(null);
    // 快照已剥掉 UI 标记类 → 按原选择器重选，撤销/重做后仍能继续微调
    const sel = st.sel || null;
    if (sel && doc && doc.querySelector) {
      let again = null;
      try { again = doc.querySelector(sel); } catch (_) { again = null; }
      if (again) selectEl(again);
    }
    refreshDeleteBtn();
    renderSource();
  }
  function sourceText() {
    const src = $('html-measure-source');
    return (src && src.value) ? src.value : (node ? (node.expression || '') : '');
  }

  // 应用样式。live=true tables示滑块拖动中的实时预览：不再取撤销快照、不刷状态栏（避免刷屏）
  function applyStyle(propRaw, val, live) {
    if (!selectedEl || !doc) { setStatus('Click an element in the preview first (single-click selects; double-click edits text)', true); return; }
    const prop = _htmlToCssProp(propRaw);
    if (!prop) return;
    if (!live && !adjusting) pushUndo();
    if (val === '' || val == null) selectedEl.style.removeProperty(prop);
    else selectedEl.style.setProperty(prop, val);
    rememberProp(prop, val, live);
  }

  // 记录进「覆盖块」规则tables：同一元素重复调整会合并，而不是无限追加规则
  function rememberProp(prop, val, live) {
    if (!selectedEl || !doc) return;
    const sel = selFor(selectedEl);
    if (!sel) { setStatus('Style changed but no selector could be generated; it will not be saved', true); return; }
    if (!edits[sel]) edits[sel] = {};
    if (val === '' || val == null) delete edits[sel][prop];
    else edits[sel][prop] = val;
    if (!Object.keys(edits[sel]).length) delete edits[sel];
    markDirty(true);
    scheduleSource();          // 源码区 diff 跟着更新（拖动滑块时按帧节流）
    if (live) return;
    const n = countMatches(sel);
    setStatus('Recorded ' + sel + ' → ' + prop + ':' + val + ' (matching ' + n + ' items) · press Ctrl+S to save');
  }

  // ---- 边框：位置(方向) + 粗细 / 线型 / 颜色 ----
  function setBorderDir(dir) {
    borderDir = ['all', 'top', 'right', 'bottom', 'left'].indexOf(dir) >= 0 ? dir : 'all';
    if (selectedEl) syncPanel(selectedEl);
  }
  function applyBorder(sub, val, live) {
    if (!selectedEl || !doc) { setStatus('Click an element in the preview first', true); return; }
    const prop = _htmlBorderProp(borderDir, sub);
    if (!live && !adjusting) pushUndo();
    const has = (val !== '' && val != null);
    if (has) selectedEl.style.setProperty(prop, val);
    else selectedEl.style.removeProperty(prop);
    rememberProp(prop, val, live);
    // 只调粗细时元素可能仍看不见边框（border-style 默认 none）→ 顺手补 solid，否则会被当成"改了没反应"
    if (sub === 'width' && has && parseFloat(val) > 0) {
      const sp = _htmlBorderProp(borderDir, 'style');
      let inline = '', computed = '';
      try { inline = selectedEl.style.getPropertyValue ? (selectedEl.style.getPropertyValue(sp) || '') : ''; } catch (_) {}
      try {
        const win = iframe && iframe.contentWindow;
        computed = win ? (win.getComputedStyle(selectedEl).getPropertyValue(sp) || '') : '';
      } catch (_) {}
      if (!inline && (!computed || computed === 'none' || computed === 'hidden')) {
        selectedEl.style.setProperty(sp, 'solid');
        rememberProp(sp, 'solid', live);
      }
    }
    if (sub === 'style' && has && val !== 'none' && firstPx(readWidth()) === 0) {
      setStatus('Line style set to ' + val + ', but thickness is 0; drag the Thickness slider to see the border', true);
    }
    // 选「无边框」(style=none) → 顺手把粗细也归 0，否则宽度残留会留着不可见像素、再次切回实线还会出现。
    // 切回非 none 时反过来由「只调粗细自动补 solid」逻辑恢复（见上）。
    if (sub === 'style' && has && val === 'none') {
      const wp = _htmlBorderProp(borderDir, 'width');
      let wHas = false;
      try { wHas = !!selectedEl.style.getPropertyValue(wp); } catch (_) {}
      if (wHas) {
        // 单位必须带 px，否则 `border-left-width: 0` 在很多渲染管线里被忽略、宽度残留 1px 不消失。
        selectedEl.style.setProperty(wp, '0px');
        rememberProp(wp, '0px', live);
      }
      setStatus('Set to No border (width 0); switch back to solid/dashed and adjust thickness to restore', true);
    }
  }
  function readWidth() {
    if (!selectedEl) return '0';
    try {
      const win = iframe && iframe.contentWindow;
      if (!win) return '0';
      const cs = win.getComputedStyle(selectedEl);
      const wProp = borderDir === 'all' ? 'border-top-width' : _htmlBorderProp(borderDir, 'width');
      return cs.getPropertyValue(wProp) || '0';
    } catch (_) { return '0'; }
  }

  // ---- 删除 / 隐藏元素 ----
  // 用样式覆盖块里的 display:none !important，**不动 VAR/RETURN 结构**：
  //   · 与「追加样式覆盖块」的哲学一致 —— 一切可逆（清空覆盖块 = 还原）
  //   · SWITCH 分支 / 字面量拼接的形态都不会被破坏
  // 再点一次同一元素 = 取消删除（toggle），便于微调"先全删，再恢复"的操作
  function deleteSelected() {
    if (!selectedEl || !doc) { setStatus('Click the element to delete in the preview first', true); return; }
    // 根元素不允许整片删（会让用户失去选中与重选参考）—— 用「清空全部改动」做兜底
    if (!isCanvasRoot(selectedEl) && selectedEl.parentElement && selectedEl.parentElement.tagName === 'HTML') {
      setStatus('The whole card cannot be deleted directly; use Clear all changes to remove existing style overrides in this measure', true);
      return;
    }
    pushUndo();
    const sel = selFor(selectedEl);
    if (!sel) { setStatus('No selector could be generated; deletion did not take effect', true); return; }
    // 删除态以规则tables为准（class 标记只在本次会话里有效，重开编辑器/保存后就没了）
    const was = !!(edits[sel] && edits[sel]['display'] === 'none');
    if (was) {
      // 取消删除：删掉 display 规则、清掉标记类（其他规则保留）
      if (edits[sel]) { delete edits[sel]['display']; if (!Object.keys(edits[sel]).length) delete edits[sel]; }
      if (selectedEl.classList) selectedEl.classList.remove('html-deleted');
      selectedEl.style.removeProperty('display');
      setStatus('Restored display of ' + _htmlDescribeEl(selectedEl) + ' · press Ctrl+S to save');
    } else {
      if (!edits[sel]) edits[sel] = {};
      edits[sel]['display'] = 'none';
      if (selectedEl.classList) selectedEl.classList.add('html-deleted');
      selectedEl.style.setProperty('display', 'none');
      setStatus('Marked for deletion: ' + _htmlDescribeEl(selectedEl) + ' (click it again or press Delete to restore) · press Ctrl+S to save');
    }
    markDirty(true);
    refreshDeleteBtn();
    scheduleSource();
  }
  function refreshDeleteBtn() {
    const btn = $('html-delete-btn');
    if (!btn) return;
    // 删除态以规则tables为准（class 标记只在本次会话有效；已保存的删除规则重开后也要认得）
    const sel = selectedEl ? selFor(selectedEl) : '';
    const del = !!(sel && edits[sel] && edits[sel]['display'] === 'none');
    if (selectedEl && selectedEl.classList) selectedEl.classList.toggle('html-deleted', del);
    btn.textContent = del ? '↺ Restore this element' : '✕ Delete this element';
    btn.title = del
      ? 'Click again or press Delete to cancel deletion (other styles are kept)'
      : 'Press Delete or click to hide the selected element (writes a display:none rule without touching DAX structure)';
    btn.disabled = !selectedEl || (isCanvasRoot(selectedEl) || (selectedEl.parentElement && selectedEl.parentElement.tagName === 'HTML'));
  }

  // ---- 双击原位编辑文字 ----
  function startEdit(el) {
    if (!el || !doc) return;
    if (editingEl && editingEl !== el) endEdit();
    editingEl = el;
    editBefore = el.textContent;
    if (el.setAttribute) el.setAttribute('contenteditable', 'true');
    if (el.classList) el.classList.add('html-edit');
    clearHover();
    try { el.focus(); } catch (_) {}
    if (el.addEventListener) el.addEventListener('blur', onEditBlur);
    setStatus('Editing in place: press Esc or click elsewhere to finish (Ctrl+Enter finishes and saves)');
  }
  function onEditBlur() { endEdit(); }
  function endEdit() {
    const el = editingEl;
    if (!el) return;
    editingEl = null;
    if (el.removeAttribute) el.removeAttribute('contenteditable');
    if (el.classList) el.classList.remove('html-edit');
    if (el.removeEventListener) el.removeEventListener('blur', onEditBlur);
    const after = el.textContent;
    if (after === editBefore) { setStatus('Text unchanged'); return; }
    const info = _htmlPlanTextEditInfo(editBefore, after, sourceText());
    const plan = info.plan;
    if (!plan) {
      dynamicTexts++;
      markDirty(true);
      renderSource();
      if (info.reason === 'code') {
        setStatus('This text only occurs in DAX code structure in the source (model reference [measure] / \'tables\'columns, function names or keywords); it will not be written back, to avoid breaking the model', true);
      } else if (info.reason === 'ambiguous') {
        setStatus('The same text appears multiple times in the source and cannot be located safely; not written back (switch to Source view to edit directly)', true);
      } else {
        setStatus('Text changed, but it is generated dynamically by DAX and has no static source text to replace; it will not be written back', true);
      }
      return;
    }
    pushUndo();             // 文字改动也进撤销栈：否则 Ctrl+Z 会退到更早的样式快照
    texts.push(plan);
    markDirty(true);
    renderSource();
    setStatus('Recorded text change: ' + plan.from + '」→「' + plan.to + ' · press Ctrl+S to save');
  }
  // 兼容按钮调用（面板已不再需要它，双击即可）
  function editText() {
    if (!selectedEl) { setStatus('Click an element in the preview first (or double-click it to edit text)', true); return; }
    startEdit(selectedEl);
  }

  function undo() {
    if (!undoStack.length) { setStatus('Nothing to undo'); return; }
    redoStack.push(currentState());
    restoreState(undoStack.pop());
    setStatus('Undone');
  }
  function redo() {
    if (!redoStack.length) { setStatus('Nothing to redo'); return; }
    undoStack.push(currentState());
    restoreState(redoStack.pop());
    setStatus('Redone');
  }

  // ---- 快捷键（iframe 内与主文档Total用） ----
  function onShortcut(e) {
    if (!e || !e.key) return;
    const tag = (e.target && e.target.tagName) ? String(e.target.tagName).toUpperCase() : '';
    const inField = (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT');
    const mod = e.ctrlKey || e.metaKey;
    const k = String(e.key).toLowerCase();
    if (mod && k === 's') { e.preventDefault(); e.stopPropagation(); if (editingEl) endEdit(); save(); return; }
    if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); undo(); return; }
    if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); e.stopPropagation(); redo(); return; }
    if (mod && k === 'enter' && editingEl) { e.preventDefault(); e.stopPropagation(); endEdit(); save(); return; }
    if (k === 'escape') {
      if (editingEl) { e.preventDefault(); e.stopPropagation(); endEdit(); return; }
      if (selectedEl && !inField) { e.preventDefault(); e.stopPropagation(); deselect(); return; }
      return;
    }
    if (k === 'tab' && selectedEl && !editingEl && !inField) {
      e.preventDefault(); e.stopPropagation();
      if (e.shiftKey) selectChild(); else selectParent();
    }
    // Delete / Backspace 触发删除/恢复选中元素。
    // 不拦输入字段（inField）、不拦正在改文字（editingEl）—— 否则用户改字时"按一下退格就触发删除"。
    // 也不再按 e.target 的 tagName 白名单过滤：键盘事件的 target 可能是 document /
    // 主文档焦点元素 / iframe 内元素，形态太多，白名单一定会漏（真浏览器探针实测漏过）。
    // 只要「有选中元素 + 不在输入态」就接管；Backspace 必须 preventDefault，否则会触发浏览器后退。
    if ((k === 'delete' || k === 'backspace') && selectedEl && !editingEl && !inField) {
      e.preventDefault(); e.stopPropagation(); deleteSelected(); return;
    }
  }

  function refresh() { render(); }

  // 切到该 tab 时校验一次：iframe 若在隐藏容器里被推迟 load，这里补一次渲染
  // （直接重设 srcdoc 触发加载，避免再打一次模型查询）
  function ensureRendered() {
    if (doc && doc.body) return;
    if (renderPending) return;   // 已有渲染在飞：等它完成，别再发一次查询
    // 不再用 srcdoc='' → srcdoc=s 中转：那会先加载一次 about:blank，
    // 让 onload 多跑一遍并把 doc 指向即将废弃的文档。
    render();
  }

  // ================= 源码区：默认展开 + 拖拽调高 + git diff =================
  // 布局约定（对应 index.html 的 #html-source-panel）：
  //   [ resizer 拖拽条 ]   ← 在最上面，上下拖动改源码区高度（双击恢复默认）
  //   [ body: 差异 / 源码 ]
  //   [ footer: 视图切换 + 显示/隐藏源码 ]  ← 永远可见，否则折叠后没法再打开
  function lsGet(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (_) {} }

  function clampSourceHeight(px) {
    const pane = $('tab-html');
    const total = (pane && pane.clientHeight) ? pane.clientHeight : 620;
    return _htmlClampSourceHeight(px, total, MIN_SOURCE_H, 200);
  }
  function setSourceHeight(px) {
    const body = $('html-source-body');
    if (!body) return;
    body.style.height = clampSourceHeight(px) + 'px';
  }
  function saveSourceHeight() {
    const body = $('html-source-body');
    if (body) lsSet(LS_SOURCE_H, String(body.style.height || ''));
  }
  function initSourcePanel() {
    const body = $('html-source-body');
    const rz = $('html-source-resizer');
    // 默认展开：localStorage 只用来记住用户上次的手动折叠，没记录过就是展开
    const hidden = lsGet(LS_SOURCE_HIDDEN) === '1';
    if (body) body.classList.toggle('d-none', hidden);
    if (rz) rz.classList.toggle('d-none', hidden);
    syncSourceToggleLabel(hidden);
    // 记住上次选的视图（默认「差异」；用户偏好源码就一直是源码，不用每次再点）
    const mode = lsGet(LS_SOURCE_MODE);
    if (mode === 'code' || mode === 'diff') sourceMode = mode;
    const rb = $('html-src-mode-' + sourceMode);
    if (rb) { try { rb.checked = true; } catch (_) {} }
    if (body) {
      const h = parseFloat(lsGet(LS_SOURCE_H));
      body.style.height = clampSourceHeight(isFinite(h) && h > 0 ? h : DEFAULT_SOURCE_H) + 'px';
    }
    if (rz && !resizerBound) bindResizer(rz);
    const view = $('html-diff-view');
    if (view && !diffClickBound && view.addEventListener) { diffClickBound = true; view.addEventListener('click', onDiffClick); }
    // 宽窄切换：监听主窗口 resize，并把决策后置到下一帧（等布局完成再量 clientWidth）
    if (typeof window !== 'undefined' && window.addEventListener && !windowResizedBound) {
      windowResizedBound = true;
      window.addEventListener('resize', function () { if (resizeTimer) return; resizeTimer = requestAnimationFrame(function () { resizeTimer = null; updateDiffMode(); }); });
    }
    updateDiffMode();
    bindStylePanel($('html-style-panel'));
  }
  // 8 个滑杆原先各有 5 个内联 on* 绑定（Total 40 处样板）。统一在面板上做事件委托：
  // data-css / data-border 指定目标，data-unit 指定单位；改属性或加控件只需改 HTML 的 data-*。
  function bindStylePanel(root) {
    if (!root || panelBound || !root.addEventListener) return;
    panelBound = true;
    const ctl = function (e) {
      const t = e && e.target;
      return (t && t.dataset && (t.dataset.css || t.dataset.border)) ? t : null;
    };
    const fire = function (t, live) {
      const val = t.value + (t.dataset.unit || '');
      if (t.dataset.css) applyStyle(t.dataset.css, val, live);
      else if (t.dataset.border) applyBorder(t.dataset.border, val, live);
      if (live && typeof htmlLiveLabel === 'function') htmlLiveLabel(t);
    };
    root.addEventListener('pointerdown', function (e) { if (ctl(e)) beginAdjust(); });
    root.addEventListener('focusin', function (e) { if (ctl(e)) beginAdjust(); });
    root.addEventListener('input', function (e) { const t = ctl(e); if (t) fire(t, true); });
    root.addEventListener('change', function (e) {
      const t = ctl(e);
      if (!t) return;
      // input 已实时应用过值；change 只做一次 live 补写（不产生撤销快照）并收尾手势，
      // 否则 endAdjust 先复位 adjusting 后会多 pushUndo 一条，把一次手势拆成两条历史。
      fire(t, true);
      endAdjust();
    });
    root.addEventListener('focusout', function (e) { if (ctl(e)) endAdjust(); });
    // 鼠标松手但焦点仍在滑杆上 → 也要收尾（否则 adjusting 一直挂着）
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('pointerup', function () { if (adjusting) endAdjust(); });
    }
  }
  function bindResizer(rz) {
    resizerBound = true;
    let startY = 0, startH = 0, dragging = false;
    const onMove = function (ev) {
      if (!dragging) return;
      // 往上拖 = 源码区变高（拖拽条在源码区上方，方向与直觉一致）
      setSourceHeight(startH + (startY - (ev.clientY || 0)));
    };
    const onUp = function () {
      if (!dragging) return;
      dragging = false;
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      saveSourceHeight();
    };
    rz.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      const body = $('html-source-body');
      dragging = true;
      startY = e.clientY || 0;
      startH = (body && body.offsetHeight) ? body.offsetHeight : DEFAULT_SOURCE_H;
      document.body.style.cursor = 'ns-resize';
      document.body.style.userSelect = 'none';
      if (rz.setPointerCapture && e.pointerId != null) { try { rz.setPointerCapture(e.pointerId); } catch (_) {} }
      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
    });
    rz.addEventListener('dblclick', function () { setSourceHeight(DEFAULT_SOURCE_H); saveSourceHeight(); });
  }
  function syncSourceToggleLabel(hidden) {
    const btn = $('html-source-toggle');
    if (!btn) return;
    const isHidden = (hidden === undefined) ? isSourceHidden() : !!hidden;
    btn.textContent = isHidden ? 'Show source / diff' : 'Hide source / diff';
    btn.title = isHidden ? 'Expand the source / diff panel below' : 'Collapse the source / diff panel below (drag the divider to resize)';
  }
  function isSourceHidden() {
    const body = $('html-source-body');
    return !!(body && body.classList && body.classList.contains('d-none'));
  }
  function setSourceMode(mode) {
    const want = (mode === 'code') ? 'code' : 'diff';
    if (want === 'code' && sourceMode !== 'code' && !sourceEdited) {
      // 切到「源码」时同步成「调整后」tables达式，避免与「差异」的右侧不同文
      const ta = $('html-measure-source');
      if (ta) ta.value = previewSaveExpr();
    }
    sourceMode = want;
    lsSet(LS_SOURCE_MODE, sourceMode);
    renderSource();
  }
  // 计算「将要写入的tables达式」——diff 的右侧。不依赖后端，纯函数组合。
  // 关键：护栏必须和 save() 完全一致 —— save() 在没有可写改动时直接返回、不落盘，
  // 那 diff 就不该显示「将要发生的变化」。否则一打开一个带旧覆盖块的度量值，
  // 差异区就会显示「要把这一行删掉」，而实际上按 Ctrl+S 什么都不会发生（纯误导）。
  function previewSaveExpr() {
    const base = sourceText();
    if (sourceEdited) return base;   // 源码手工编辑 → textarea 是唯一事实来源
    try {
      // 必须与 save() 用同一个组合函数：否则 diff 显示「新增覆盖块」，
      // 实际保存却把用户手工写的块剥掉。
      return _htmlComposeSave(base, edits, texts, scopeToken).expr;
    } catch (_) { return base; }
  }
  function renderSource() {
    const ta = $('html-measure-source');
    const view = $('html-diff-view');
    const diffOn = (sourceMode !== 'code');
    if (ta) ta.classList.toggle('d-none', diffOn);
    if (view) view.classList.toggle('d-none', !diffOn);
    const cnt = $('html-diff-count');
    const hint = $('html-diff-hint');
    // 按容器宽自动选模式：≥1100px 走 side-by-side（左旧 / 右新），否则单列 +/- 号
    const side = useSideDiff();
    if (view) view.classList.toggle('df-side', !!side);
    if (!diffOn) {
      if (cnt) { cnt.textContent = '0'; cnt.className = 'badge bg-secondary ms-1'; }
      if (hint) hint.textContent = 'You can edit the expression and press Ctrl+S to save';
      return;
    }
    if (!view) return;
    if (adjusting) {
      // 滑块拖动中：每帧重算整篇 diff 是主要热点（400 行 ≈ 1.6×10^5 次 DP 比较/帧）。
      // 这里只留一句提示，松手由 endAdjust() 做一次全量。
      view.innerHTML = '<div class="df-empty">Adjusting style…release to see line-by-line changes</div>';
      if (cnt) { cnt.textContent = '…'; cnt.className = 'badge bg-secondary ms-1'; }
      if (hint) hint.textContent = 'Diff recalculation paused while dragging';
      return;
    }
    const before = baselineSource();
    const after = previewSaveExpr();
    const rows = _htmlLineDiff(before, after);
    const st = _htmlDiffStat(rows);
    // 无改动时不铺满整篇「未改动」行 —— 像 git diff 一样什么都不显示，只留一句说明
    view.innerHTML = st.changed
      ? _htmlDiffHtml(rows, { collapse: diffCollapse, mode: side ? 'side' : 'unified' })
      : '<div class="df-empty">Matches the existing model expression; adjust style or text to see before → after line changes here</div>';
    if (cnt) {
      cnt.textContent = st.changed ? ('+' + st.add + ' −' + st.del) : '0';
      cnt.className = 'badge ms-1 ' + (st.changed ? 'bg-warning-subtle text-warning-emphasis border' : 'bg-secondary');
    }
    if (hint) {
      hint.textContent = st.changed
        ? (side
            ? ('Side-by-side: old → new · automatic on wide screens (≥1100px) · ' + st.add + ' added · ' + st.del + ' Delete')
            : ('Before → After: ' + st.add + ' line(s) added · ' + st.del + ' line(s) deleted · ' + st.same + ' lines unchanged'))
        : 'Matches the existing model expression (no changes)';
    }
  }
  // 决定是否切到 side-by-side：以源码面板可见宽度为依据。
  // 1100px 是手测的合理门槛：再窄就一栏勉强能放下右侧的「处理后」等列宽。
  function useSideDiff() {
    const panel = $('html-source-body');
    if (!panel) return false;
    return (panel.clientWidth || 0) >= 1100;
  }
  // 窗口尺寸 / 源码区高度变化时再决定一次，避免宽窄切换需要刷新。
// ⚠️ side 与非 side 的 **DOM 结构不同**（.df-row vs .df-line），只切 class 会在
// 切换瞬间留下「结构错了、样式没跟上」的脏状态（真浏览器探针实测过：窄屏里还留着 5 个 .df-row），
// 因此真正发生切换时必须重渲染。
  function updateDiffMode() {
    const v = $('html-diff-view');
    if (!v) return;
    const want = !!useSideDiff();
    if (want === v.classList.contains('df-side')) return;   // 没变化 → 不重画（拖动窗口时别狂刷）
    v.classList.toggle('df-side', want);
    if (sourceMode !== 'code') renderSource();
  }
  // 滑块拖动中会高频触发 → 用 rAF/定时器节流，避免每帧重建整块 diff DOM
  function scheduleSource() {
    if (sourceTimer) return;
    const run = function () { sourceTimer = null; renderSource(); };
    if (typeof requestAnimationFrame === 'function') sourceTimer = requestAnimationFrame(run);
    else sourceTimer = setTimeout(run, 16);
  }
  function cancelSourceTimer() {
    if (!sourceTimer) return;
    if (typeof requestAnimationFrame === 'function' && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(sourceTimer);
    else clearTimeout(sourceTimer);
    sourceTimer = null;
  }
  // textarea 只在「源码」视图可见（renderSource 用 d-none 控制），旧的 !== 'code'
  // 判断让它全程空转；用户键入时脏标记也不亮。
  function onSourceInput() {
    sourceEdited = true;       // 保存时以 textarea 为唯一事实来源，不再重建覆盖块
    markDirty(true);
    scheduleSource();
  }
  function toggleDiffCollapse() {
    diffCollapse = !diffCollapse;
    // 文案 = 「点下去会发生什么」：当前折叠着 → 提示可展开
    const btn = $('html-source-collapse');
    if (btn) {
      btn.textContent = diffCollapse ? 'Expand unchanged' : 'Fold unchanged';
      btn.title = diffCollapse ? 'Expand unchanged lines folded in the diff' : 'Fold unchanged lines, keeping only lines near changes';
    }
    renderSource();
  }
  // 点击 diff 里的「⋯ 展开 N 行未改动」→ 一次性展开全部
  function onDiffClick(e) {
    const t = e && e.target;
    if (t && t.getAttribute && t.getAttribute('data-df-expand')) {
      diffCollapse = false;
      const btn = $('html-source-collapse');
      if (btn) {
        btn.textContent = 'Fold unchanged';
        btn.title = 'Fold unchanged lines, keeping only lines near changes';
      }
      renderSource();
    }
  }
  function toggleSource() {
    const body = $('html-source-body');
    const rz = $('html-source-resizer');
    const hide = !isSourceHidden();
    if (body) body.classList.toggle('d-none', hide);
    if (rz) rz.classList.toggle('d-none', hide);
    syncSourceToggleLabel(hide);
    lsSet(LS_SOURCE_HIDDEN, hide ? '1' : '0');
    if (!hide) renderSource();
  }

  function clearOverrides() {
    pushUndo();              // 可撤销：Ctrl+Z 恢复清空前的规则与文本改动
    edits = {}; texts = []; clearedOverrides = true; dynamicTexts = 0;
    sourceEdited = false;
    const s = $('html-measure-source');
    // 覆盖块 + 锚点容器一起清（顺序不能反：容器正则需要块已被移除才能匹配到尾部 </div>）
    if (s) s.value = _htmlStripScopeRoot(_htmlStripOverrideBlock(s.value));
    // 这里刻意不重渲染 iframe：renderFragment 会重建 document 并失效化撤销栈，
    // 刚 pushUndo 的快照会被清掉。预览里的 inline 样式在保存后重渲染时自然还原。
    markDirty(true);         // 仍有「从模型里移除已有覆盖块」这个待写入动作
    renderSource();
    setStatus('Cleared pending changes · press Ctrl+S to remove existing overrides and anchor containers from the model');
  }

  async function save() {
    if (saving) return;              // 长按 Ctrl+S / 连点按钮只提交一次
    if (!node) { setStatus('No measures to save', true); return; }
    const base = sourceText();
    if (!base.trim()) { setStatus('DAX expression is empty; cannot save', true); return; }

    // 1) 静态文本改动按原文写回（匹配不到 = 动态值，跳过并计数）
    // 2) 样式改动 → 覆盖块追加到 RETURN 末尾（先移除旧覆盖块与锚点容器，重复保存幂等）
    // 3) 位置型规则 → 顺带把「锚点容器」包进tables达式（没有位置规则时会自动去掉）
    // 源码视图手工编辑过则以 textarea 为唯一事实来源：_htmlComposeSave 会剥掉旧覆盖块
    // 再按 edits 重建，会把用户手工写/改的 <style id='hce-overrides'> 静默丢弃。
    const built = sourceEdited
      ? { expr: base.replace(/\s+$/, ''), textMissed: [] }
      : _htmlComposeSave(base, edits, texts, scopeToken);
    const next = built.expr, textMissed = built.textMissed;

    // 护栏基准必须是「模型里当前tables达式」，不能是刚被用户编辑过的 textarea 自比：
    // 用 next === base 会把源码手工编辑、clearOverrides 的剥离结果全判成「无改动」，
    // 编辑丢失 / 模型里的旧覆盖块永远删不掉。
    if (next === baselineSource()) { setStatus('No changes to save', true); return; }

    const api = (typeof appBridge !== 'undefined' && appBridge.api) ? appBridge.api : null;
    if (!api || typeof api.add_measure !== 'function') { setStatus('Not connected to the backend; cannot save', true); return; }
    const snapshotWarning = 'Preview may differ from actual Power BI rendering. Please back up important measures before saving. No measure snapshot is created automatically. Continue?';
    const confirmSave = (typeof nexusConfirm === 'function')
      ? await nexusConfirm((typeof nexusT === 'function') ? nexusT(snapshotWarning) : snapshotWarning)
      : window.confirm(snapshotWarning);
    if (!confirmSave) return;
    saving = true;
    setStatus('Saving…');
    setBusy(true);
    // 位置参数顺序：table, name, expr, desc, displayFolder, formatString, isHidden, forceUpdate
    // （前四项传 null 让后端保留原有的描述/文件夹/格式/隐藏状态；force_update=true 覆盖同名度量值）
    Promise.resolve(api.add_measure(node.table, node.name, next, null, null, null, null, true)).then(function (r) {
      saving = false;
      setBusy(false);
      if (r && r.success) {
        const missed = textMissed.length + dynamicTexts;
        node.expression = next;
        const s = $('html-measure-source'); if (s) s.value = next;
        originalSource = next;        // 已写入模型 → diff 基准跟着前移（差异清零）
        // texts 是一次性的Replace计划：写回后必须清空，否则下次保存会在已Replace的tables达式上
        // 重放同一 from→to（from 是 to 的子串时会二次Replace），并误报「N 处动态文字未写回」。
        texts = []; dynamicTexts = 0;
        clearedOverrides = false;
        upgradeHint = '';             // 旧锚点已随本次保存升级完，提示不必再留
        // 源码手工编辑过 → edits 与写入的tables达式已不同步，重新解析一次规则
        if (sourceEdited) seedFromExpression(next);
        sourceEdited = false;
        markDirty(false);
        renderSource();
        setStatus('Saved: ' + node.name + (missed ? '（' + missed + ' dynamic text spot(s) not written back)' : ''));
        if (typeof window.toast === 'function') window.toast('HTML measure saved');
        pendingReselect = currentSel();   // 保存后按同一选择器恢复选中
        // 不再自己 render()：统一交给全局钩子（core.js → htmlEditor.refresh()）刷新一次；
        // 钩子不存在时（沙箱 / 旧版本）兜底自己渲染，避免预览不刷新。
        if (typeof window.Nexus_onModelChanged === 'function') {
          window.Nexus_onModelChanged({
            source: 'html-editor',
            table: node.table,
            name: node.name,
            type: 'measure',
          });
        } else {
          render();
        }
      } else {
        setStatus('Save failed: ' + ((r && r.msg) || 'Unknown error'), true);
      }
    }).catch(function (e) { saving = false; setBusy(false); setStatus('Save error: ' + e, true); });
  }

  return {
    load, refresh, ensureRendered, applyStyle, applyBorder, setBorderDir, beginAdjust, endAdjust,
    selectParent, selectChild, deselect, snapshot, onShortcut, editText, undo, redo, save, toggleSource, clearOverrides,
    setSourceMode, toggleDiffCollapse, onSourceInput, renderSource, initSourcePanel, setSourceHeight, previewSaveExpr,
    deleteSelected, refreshDeleteBtn, updateDiffMode,
    // 暴露纯函数供单元测试（tests/test_dax_autocomplete.js）
    __internals: {
      stripOverride: _htmlStripOverrideBlock,
      buildBlock: _htmlBuildOverrideBlock,
      composeSave: _htmlComposeSave,
      parseOverride: _htmlParseOverrideBlock,
      normalizeSelector: _htmlNormalizeSelector,
      needsUpgrade: _htmlSelectorNeedsUpgrade,
      isPositionalSelector: _htmlIsPositionalSelector,
      scopeSelector: _htmlScopeSelector,
      scopeRootId: _htmlScopeRootId,
      scopeTokenFor: _htmlScopeTokenFor,
      scopeRootOpen: _htmlScopeRootOpen,
      scopeRootClose: _htmlScopeRootClose,
      hasScopeRoot: _htmlHasScopeRoot,
      stripScopeRoot: _htmlStripScopeRoot,
      cssIdent: _htmlCssIdent,
      buildSelector: _htmlBuildSelector,
      describeEl: _htmlDescribeEl,
      diffChunk: _htmlDiffChunk,
      planTextEdit: _htmlPlanTextEdit,
      planTextEditInfo: _htmlPlanTextEditInfo,
      refSpans: _daxRefSpans,
      stringSpans: _daxStringSpans,
      firstSafeIndex: _daxFirstSafeIndex,
      borderProp: _htmlBorderProp,
      measureRef: _daxMeasureRef,
      daxFirstValue: _daxFirstValue,
      extractLiteral: _extractHtmlLiteral,
      lineDiff: _htmlLineDiff,
      diffStat: _htmlDiffStat,
      diffHtml: _htmlDiffHtml,
      clampSourceHeight: _htmlClampSourceHeight,
      isCanvasRoot: isCanvasRoot,
    },
  };
})();
window.htmlEditor = _htmlEditor;

// HTML 编辑器快捷键：只在「HTML 编辑」tab 处于激活时接管，避免影响其它页面
// （iframe 内部的按键由编辑器自己绑定，这里负责焦点在主文档滑块/下拉上时的情况）
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('keydown', function (e) {
    const ed = window.htmlEditor;
    if (!ed || typeof ed.onShortcut !== 'function') return;
    const pane = document.getElementById('tab-html');
    if (!pane || !pane.classList || !pane.classList.contains('active')) return;
    ed.onShortcut(e);
  });
}

// 模型视图切到 HTML 编辑 tab 时加载当前选中的度量值
function onHtmlTabShown() {
  if (window.htmlEditor) window.htmlEditor.load(window.currentHtmlMeasureNode);
}
window.onHtmlTabShown = onHtmlTabShown;

// 面板分组标题旁的「?」图标 —— 鼠标悬停弹出说明文本
// 不依赖 Bootstrap.Tooltip（避免把整个 bootstrap 行为层带进来），自己写一个 mini 提示：
//   · 用 `.tooltip-inner` 的样式规则保持视觉一致
//   · 支持 <code>…</code> 标签（来自 data-bs-title 属性里允许 innerHTML）
//   · 移动到 icon 边缘自动 fade-out，避免悬停到提示框上时反复闪
(function wireHtmlHelpTooltips() {
  if (typeof document === 'undefined' || !document.body) return;
  let tip = null;
  let hideTimer = null;
  function ensureTip() {
    if (tip) return tip;
    tip = document.createElement('div');
    tip.className = 'tooltip show position-absolute';
    tip.style.position = 'fixed';
    tip.style.zIndex = '1080';
    tip.style.opacity = '0';
    tip.style.transition = 'opacity .12s ease';
    tip.style.pointerEvents = 'none';
    const inner = document.createElement('div');
    inner.className = 'tooltip-inner';
    tip.appendChild(inner);
    document.body.appendChild(tip);
    return tip;
  }
  function show(el) {
    const text = el.getAttribute('data-bs-title') || el.getAttribute('title') || '';
    if (!text) return;
    const t = ensureTip();
    const inner = t.querySelector('.tooltip-inner');
    inner.innerHTML = text;
    // 长说明（「使用说明」入口）单独放宽行宽并左对齐，否则会被压成一条窄柱、读不动
    const wide = !!(el.hasAttribute && el.hasAttribute('data-help-wide'));
    inner.classList.toggle('html-tip-wide', wide);
    t.style.opacity = '1';
    const r = el.getBoundingClientRect();
    // 默认显示在右侧偏上 + 8px，溢出屏幕则改显示在下方
    let left = r.right + 8;
    let top = r.top;
    t.style.left = '0px'; t.style.top = '0px';
    const tr = t.getBoundingClientRect();
    if (left + tr.width > window.innerWidth - 8) left = Math.max(8, r.left - tr.width - 8);
    if (top + tr.height > window.innerHeight - 8) top = window.innerHeight - tr.height - 8;
    t.style.left = left + 'px';
    t.style.top = top + 'px';
  }
  function scheduleHide() { if (hideTimer) clearTimeout(hideTimer); hideTimer = setTimeout(function () { if (tip) tip.style.opacity = '0'; hideTimer = null; }, 180); }
  function cancelHide() { if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; } }
  // .html-group-help = 分组标题旁的小 ?；.html-help-trigger = 包住图标+文案的整行入口
  const HELP_TRIGGER = '.html-group-help, .html-help-trigger';
  document.body.addEventListener('mouseover', function (e) {
    const ic = e.target && e.target.closest && e.target.closest(HELP_TRIGGER);
    if (ic) { cancelHide(); show(ic); }
  });
  document.body.addEventListener('mouseout', function (e) {
    const ic = e.target && e.target.closest && e.target.closest(HELP_TRIGGER);
    if (ic) scheduleHide();
  });
  // 提示框被 hover 时取消隐藏（这样鼠标移到提示框也保持可见）
  document.body.addEventListener('mouseover', function (e) { if (tip && e.target === tip) cancelHide(); });
  document.body.addEventListener('mouseout', function (e) { if (tip && e.target === tip) scheduleHide(); });
})();

// 切到该 tab 后（面板已可见）再校验一次渲染：
// iframe 处于 display:none 容器时浏览器可能推迟 load，导致预览停留在未渲染状态。
document.addEventListener('shown.bs.tab', function (e) {
  const t = e.target;
  if (!t || typeof t.getAttribute !== 'function') return;
  if (t.getAttribute('data-bs-target') === '#tab-html' && window.htmlEditor && window.htmlEditor.ensureRendered) {
    window.htmlEditor.ensureRendered();
  }
});

// ===================== DAX 编辑器内查找 / Replace（Ctrl+F / Ctrl+H） =====================
// 覆盖三处 DAX 文本编辑框：度量值tables达式编辑、新增度量值tables达式、DAX 查询编辑。
const DAX_FIND_EDITORS = ['prop-expr-edit', 'new-measure-expr', 'dax-query-input'];
let _frState = null; // { ta, panel, findInput, replaceInput, statusEl, opts, matches, idx }

function isDaxFindEditor(el) {
  return !!el && el.tagName === 'TEXTAREA' && DAX_FIND_EDITORS.indexOf(el.id) >= 0;
}

function isFindReplaceOpen() {
  return !!(_frState && _frState.panel && !_frState.panel.classList.contains('d-none'));
}

function buildDaxFindRegex(term, caseSensitive, useRegex, wholeWord) {
  let pattern = term;
  if (!useRegex) {
    pattern = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  if (wholeWord) pattern = '\\b' + pattern + '\\b';
  let flags = 'g';
  if (!caseSensitive) flags += 'i';
  return new RegExp(pattern, flags);
}

function computeDaxFindMatches(ta, term, opts) {
  const text = ta.value || '';
  if (!term) return [];
  let re;
  try {
    re = buildDaxFindRegex(term, opts.caseSensitive, opts.useRegex, opts.wholeWord);
  } catch (e) {
    return [];
  }
  const matches = [];
  let m;
  re.lastIndex = 0;
  while ((m = re.exec(text)) !== null) {
    matches.push({ start: m.index, end: m.index + m[0].length });
    if (m.index === re.lastIndex) re.lastIndex++; // 防止零宽匹配死循环
  }
  return matches;
}

function daxFindEnsurePanel() {
  if (_frState && _frState.panel) return _frState.panel;
  const panel = document.createElement('div');
  panel.className = 'dax-find-panel d-none';
  panel.innerHTML =
    '<div class="fp-head">' +
      '<span class="fp-title"><i class="bi bi-search"></i> Find</span>' +
      '<button type="button" class="fp-close" title="Close (Esc)">&times;</button>' +
    '</div>' +
    '<div class="fp-body">' +
      '<div class="fp-row">' +
        '<i class="bi bi-search text-muted"></i>' +
        '<input type="text" class="form-control form-control-sm fp-text" id="fp-find" placeholder="Find">' +
        '<span class="fp-status" id="fp-status"></span>' +
      '</div>' +
      '<div class="fp-row fp-replace-row d-none" id="fp-replace-row">' +
        '<i class="bi bi-arrow-repeat text-muted"></i>' +
        '<input type="text" class="form-control form-control-sm fp-text" id="fp-replace" placeholder="Replace with">' +
      '</div>' +
      '<div class="fp-opts">' +
        '<label><input type="checkbox" id="fp-case"> Match case</label>' +
        '<label><input type="checkbox" id="fp-regex"> Regex</label>' +
        '<label><input type="checkbox" id="fp-word"> Whole word</label>' +
      '</div>' +
      '<div class="fp-actions">' +
        '<button type="button" class="btn btn-sm btn-outline-secondary" id="fp-prev"><i class="bi bi-chevron-up"></i> Previous</button>' +
        '<button type="button" class="btn btn-sm btn-outline-secondary" id="fp-next"><i class="bi bi-chevron-down"></i> Next</button>' +
        '<button type="button" class="btn btn-sm btn-outline-primary d-none" id="fp-replace-one"><i class="bi bi-arrow-right"></i> Replace</button>' +
        '<button type="button" class="btn btn-sm btn-outline-primary d-none" id="fp-replace-all"><i class="bi bi-arrow-down-up"></i> Replace all</button>' +
      '</div>' +
    '</div>';
  document.body.appendChild(panel);

  const findInput = panel.querySelector('#fp-find');
  const replaceInput = panel.querySelector('#fp-replace');
  _frState = { ta: null, panel: panel, findInput: findInput, replaceInput: replaceInput, statusEl: panel.querySelector('#fp-status'), opts: { caseSensitive: false, useRegex: false, wholeWord: false }, matches: [], idx: -1 };

  const reOpts = () => {
    _frState.opts = {
      caseSensitive: panel.querySelector('#fp-case').checked,
      useRegex: panel.querySelector('#fp-regex').checked,
      wholeWord: panel.querySelector('#fp-word').checked,
    };
  };

  findInput.addEventListener('input', () => { reOpts(); frRecompute(true); });
  findInput.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && (ev.key === 'f' || ev.key === 'F')) { ev.preventDefault(); openFindReplace(_frState.ta, false); return; }
    if ((ev.ctrlKey || ev.metaKey) && (ev.key === 'h' || ev.key === 'H')) { ev.preventDefault(); openFindReplace(_frState.ta, true); return; }
    if (ev.key === 'Enter') { ev.preventDefault(); frFindNext(); return; }
    if (ev.key === 'F3') { ev.preventDefault(); frFindNext(); return; }
    if (ev.key === 'Escape') { ev.preventDefault(); closeFindReplace(); return; }
  });
  replaceInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); frReplaceOne(); return; }
    if (ev.key === 'Escape') { ev.preventDefault(); closeFindReplace(); return; }
  });
  panel.querySelector('#fp-case').addEventListener('change', () => { reOpts(); frRecompute(false); });
  panel.querySelector('#fp-regex').addEventListener('change', () => { reOpts(); frRecompute(false); });
  panel.querySelector('#fp-word').addEventListener('change', () => { reOpts(); frRecompute(false); });
  panel.querySelector('#fp-prev').addEventListener('click', frFindPrev);
  panel.querySelector('#fp-next').addEventListener('click', frFindNext);
  panel.querySelector('#fp-replace-one').addEventListener('click', frReplaceOne);
  panel.querySelector('#fp-replace-all').addEventListener('click', frReplaceAll);
  panel.querySelector('.fp-close').addEventListener('click', closeFindReplace);
  // 点击面板内部不夺取编辑框焦点以外的逻辑
  panel.addEventListener('mousedown', (ev) => {
    const tag = ev.target.tagName;
    if (tag !== 'INPUT' && tag !== 'BUTTON' && tag !== 'LABEL' && tag !== 'I') ev.preventDefault();
  });
  return panel;
}

function openFindReplace(ta, withReplace) {
  // 调用来源不是 DAX 编辑框（如面板内输入框）时，复用当前编辑器
  if (!isDaxFindEditor(ta)) {
    if (_frState && _frState.ta) ta = _frState.ta; else return;
  }
  const panel = daxFindEnsurePanel();
  _frState.ta = ta;
  panel.querySelector('#fp-replace-row').classList.toggle('d-none', !withReplace);
  panel.querySelector('#fp-replace-one').classList.toggle('d-none', !withReplace);
  panel.querySelector('#fp-replace-all').classList.toggle('d-none', !withReplace);
  panel.querySelector('.fp-title').innerHTML = withReplace
    ? '<i class="bi bi-search"></i> Find / Replace'
    : '<i class="bi bi-search"></i> Find';
  panel.classList.remove('d-none');

  const findInput = _frState.findInput;
  const sel = (ta.value || '').substring(ta.selectionStart, ta.selectionEnd);
  if (sel) findInput.value = sel;
  _frState.opts = {
    caseSensitive: panel.querySelector('#fp-case').checked,
    useRegex: panel.querySelector('#fp-regex').checked,
    wholeWord: panel.querySelector('#fp-word').checked,
  };
  frRecompute(true);
  findInput.focus();
  findInput.select();
}

function closeFindReplace() {
  if (!_frState || !_frState.panel) return;
  _frState.panel.classList.add('d-none');
  try { _frState.ta.focus(); } catch (e) { /* noop */ }
}

function updateFrStatus() {
  if (!_frState || !_frState.statusEl) return;
  const n = _frState.matches ? _frState.matches.length : 0;
  if (n === 0) { _frState.statusEl.textContent = _frState.findInput.value ? 'No match' : ''; return; }
  if (_frState.idx < 0) { _frState.statusEl.textContent = n + ' spot(s)'; return; }
  _frState.statusEl.textContent = (_frState.idx + 1) + ' / ' + n;
}

function frRecompute(selectFirst) {
  if (!_frState || !_frState.ta) return;
  const term = _frState.findInput.value;
  if (_frState.opts.useRegex) {
    try {
      buildDaxFindRegex(term, _frState.opts.caseSensitive, true, _frState.opts.wholeWord);
    } catch (e) {
      _frState.matches = []; _frState.idx = -1; _frState.statusEl.textContent = 'Regex error'; return;
    }
  }
  _frState.matches = computeDaxFindMatches(_frState.ta, term, _frState.opts);
  if (!_frState.matches.length) {
    _frState.idx = -1;
    updateFrStatus();
    return;
  }
  if (selectFirst) {
    _frState.idx = -1; // 输入时仅预览首个位置，不抢焦点；Enter 后再正式选中
  } else if (_frState.idx < 0 || _frState.idx >= _frState.matches.length) {
    _frState.idx = 0;
  }
  const preview = _frState.matches[_frState.idx < 0 ? 0 : _frState.idx];
  // 仅在编辑框上设置选区（此时焦点在查找框，高亮不可见属正常）；导航时由 selectMatch 聚焦显示
  try { _frState.ta.setSelectionRange(preview.start, preview.end); } catch (e) { /* noop */ }
  updateFrStatus();
}

function selectMatch(i) {
  if (!_frState || !_frState.ta) return;
  const ms = _frState.matches;
  if (!ms || !ms.length) return;
  _frState.idx = i;
  const m = ms[i];
  const ta = _frState.ta;
  ta.focus();
  ta.setSelectionRange(m.start, m.end);
  updateFrStatus();
}

function frFindNext() {
  if (!_frState || !_frState.ta) return;
  const ms = _frState.matches;
  if (!ms || !ms.length) return;
  const ta = _frState.ta;
  const onCur = _frState.idx >= 0 && ms[_frState.idx] && ms[_frState.idx].start === ta.selectionStart;
  const from = onCur ? ta.selectionStart + 1 : ta.selectionStart;
  let ni = ms.findIndex((mm) => mm.start >= from);
  if (ni === -1) ni = 0; // 到达末尾回绕到开头
  selectMatch(ni);
}

function frFindPrev() {
  if (!_frState || !_frState.ta) return;
  const ms = _frState.matches;
  if (!ms || !ms.length) return;
  const ta = _frState.ta;
  const onCur = _frState.idx >= 0 && ms[_frState.idx] && ms[_frState.idx].end === ta.selectionEnd;
  const from = onCur ? ta.selectionStart - 1 : ta.selectionStart;
  let pi = -1;
  for (let i = ms.length - 1; i >= 0; i--) {
    if (ms[i].end <= from) { pi = i; break; }
  }
  if (pi === -1) pi = ms.length - 1; // 回绕到末尾
  selectMatch(pi);
}

function frReplaceOne() {
  if (!_frState || !_frState.ta) return;
  const ms = _frState.matches;
  if (!ms || _frState.idx < 0 || _frState.idx >= ms.length) return;
  const m = ms[_frState.idx];
  const ta = _frState.ta;
  const rep = _frState.replaceInput.value;
  const oldStart = m.start;
  ta.value = ta.value.slice(0, m.start) + rep + ta.value.slice(m.end);
  // 程序化改 value 不会触发 overlay 的 input 重绘，必须手动刷新语法高亮层，
  // 否则界面仍显示被Replace前的旧文本，直到手动再编辑一次才刷新。
  if (typeof window.refreshDaxHighlight === 'function') window.refreshDaxHighlight(ta);
  frRecompute(false);
  if (_frState.matches.length) {
    // Replace后自动跳到Next命中：严格大于旧起点，天然跳过刚Replace插入的文本
    // （避免「Replace为相同片段」时原地重选），后面没有则回绕到第一个匹配。
    let ni = _frState.matches.findIndex((x) => x.start > oldStart);
    if (ni === -1) ni = 0;
    selectMatch(ni);
  } else {
    updateFrStatus();
  }
}

function frReplaceAll() {
  if (!_frState || !_frState.ta) return;
  const ta = _frState.ta;
  const term = _frState.findInput.value;
  if (!term) return;
  let re;
  try {
    re = buildDaxFindRegex(term, _frState.opts.caseSensitive, _frState.opts.useRegex, _frState.opts.wholeWord);
  } catch (e) {
    _frState.statusEl.textContent = 'Regex error';
    return;
  }
  const before = (_frState.matches || []).length;
  if (before === 0) { _frState.statusEl.textContent = 'No match'; return; }
  ta.value = ta.value.replace(re, _frState.replaceInput.value);
  // 同Replace单处：程序化改 value 后手动刷新语法高亮层，避免界面显示旧文本。
  if (typeof window.refreshDaxHighlight === 'function') window.refreshDaxHighlight(ta);
  _frState.matches = [];
  _frState.idx = -1;
  _frState.statusEl.textContent = 'Replaced ' + before + ' spot(s)';
}

async function executeDaxQuery() {
    const ta = document.getElementById('dax-query-input');
    const query = (ta.value || '').trim();
    const statusEl = document.getElementById('dax-query-status');
    const btn = document.getElementById('btn-run-dax');
    if (!query) {
        statusEl.textContent = 'Enter a query';
        return;
    }
    btn.disabled = true;
    statusEl.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Running...';
    const t0 = performance.now();
    try {
        let topn = parseInt(document.getElementById('dax-topn').value, 10);
        if (!Number.isFinite(topn) || topn < 1) topn = 1000;
        const res = await appBridge.api.execute_dax_query(query, topn);
        const elapsed = Math.round(performance.now() - t0);
        if (!res || !res.success) {
            showDaxQueryError(res && res.msg ? res.msg : 'Unknown error');
            statusEl.textContent = 'failed · ' + elapsed + ' ms';
            return;
        }
        renderDaxQueryResult(res, elapsed);
        statusEl.textContent = `Done · ${elapsed} ms`;
    } catch (e) {
        showDaxQueryError('Call failed: ' + e);
        statusEl.textContent = 'failed';
    } finally {
        btn.disabled = false;
    }
}

function renderDaxQueryResult(res, elapsed) {
    const empty = document.getElementById('dax-query-empty');
    const errEl = document.getElementById('dax-query-error');
    const resEl = document.getElementById('dax-query-result');
    const statusEl = document.getElementById('dax-query-status');
    const exportBtn = document.getElementById('btn-export-dax');
    errEl.classList.add('d-none');
    errEl.textContent = '';

    _lastDaxResult = res;
    _daxCurrentPage = 1;
    const data = res.data || [];
    const columns = res.columns && res.columns.length
        ? res.columns
        : (data.length ? Object.keys(data[0]) : []);

    if (!columns.length) {
        empty.classList.remove('d-none');
        resEl.classList.add('d-none');
        const wrap = document.getElementById('dax-query-table-wrap');
        const pager = document.getElementById('dax-query-pager');
        if (wrap) wrap.innerHTML = '';
        if (pager) pager.innerHTML = '';
        statusEl.textContent = `Done · ${elapsed} ms · 0 rows`;
        exportBtn.disabled = true;
        return;
    }

    resEl.classList.remove('d-none');
    empty.classList.add('d-none');
    _renderDaxPage();
    statusEl.textContent = `Done · ${elapsed} ms · ${data.length} rows · ${columns.length} columns`;
    exportBtn.disabled = false;
}

// 仅渲染当前页行 + 分页条（供初次渲染与翻页复用）
function _renderDaxPage() {
    const wrap = document.getElementById('dax-query-table-wrap');
    const pager = document.getElementById('dax-query-pager');
    if (!wrap || !pager) return;
    const res = _lastDaxResult;
    if (!res) return;
    const data = res.data || [];
    const columns = res.columns && res.columns.length
        ? res.columns
        : (data.length ? Object.keys(data[0]) : []);
    if (!columns.length) { wrap.innerHTML = ''; pager.innerHTML = ''; return; }

    const total = data.length;
    const pageSize = _daxPageSize;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    if (_daxCurrentPage > totalPages) _daxCurrentPage = totalPages;
    if (_daxCurrentPage < 1) _daxCurrentPage = 1;
    const startIdx = (_daxCurrentPage - 1) * pageSize;
    const pageRows = data.slice(startIdx, startIdx + pageSize);

    let html = '<table class="table table-sm table-bordered table-hover mb-0 dax-query-grid"><thead><tr>';
    columns.forEach(c => {
        html += `<th class="sticky-top bg-light" style="top:0; z-index:1;">${_daxEscapeHtml(String(c))}</th>`;
    });
    html += '</tr></thead><tbody>';
    pageRows.forEach(row => {
        html += '<tr>';
        columns.forEach(c => {
            let v = row[c];
            if (v === null || v === undefined) v = '';
            html += `<td>${_daxEscapeHtml(String(v))}</td>`;
        });
        html += '</tr>';
    });
    html += '</tbody></table>';
    wrap.innerHTML = html;

    const from = total === 0 ? 0 : startIdx + 1;
    const to = startIdx + pageRows.length;
    let pagerHtml = `<span class="text-muted">${total} rows · page ${_daxCurrentPage}/${totalPages} (${from}-${to})</span>`;
    pagerHtml += `<button class="btn btn-sm btn-outline-secondary py-0" onclick="changeDaxPage(-1)" ${_daxCurrentPage <= 1 ? 'disabled' : ''} title="Previous page"><i class="bi bi-chevron-left"></i></button>`;
    pagerHtml += `<button class="btn btn-sm btn-outline-secondary py-0" onclick="changeDaxPage(1)" ${_daxCurrentPage >= totalPages ? 'disabled' : ''} title="Next page"><i class="bi bi-chevron-right"></i></button>`;
    pagerHtml += `<span class="text-muted ms-2">Go to</span>`;
    pagerHtml += `<input type="number" class="form-control form-control-sm py-0" style="width:64px;" min="1" max="${totalPages}" value="${_daxCurrentPage}" onchange="gotoDaxPage(this.value)">`;
    pagerHtml += `<span class="text-muted ms-2">Rows per page</span>`;
    pagerHtml += `<select class="form-select form-select-sm py-0" style="width:auto;" onchange="changeDaxPageSize(this.value)">`;
    [50, 100, 200, 500].forEach(sz => {
        pagerHtml += `<option value="${sz}" ${sz === pageSize ? 'selected' : ''}>${sz}</option>`;
    });
    pagerHtml += `</select>`;
    pager.innerHTML = pagerHtml;
}

function changeDaxPage(delta) {
    _daxCurrentPage += delta;
    _renderDaxPage();
}

function gotoDaxPage(val) {
    const n = parseInt(val, 10);
    if (Number.isFinite(n)) { _daxCurrentPage = n; _renderDaxPage(); }
}

function changeDaxPageSize(val) {
    const n = parseInt(val, 10);
    if (Number.isFinite(n) && n > 0) { _daxPageSize = n; _daxCurrentPage = 1; _renderDaxPage(); }
}

function showDaxQueryError(msg) {
    const errEl = document.getElementById('dax-query-error');
    const resEl = document.getElementById('dax-query-result');
    const empty = document.getElementById('dax-query-empty');
    const wrap = document.getElementById('dax-query-table-wrap');
    const pager = document.getElementById('dax-query-pager');
    if (wrap) wrap.innerHTML = '';
    if (pager) pager.innerHTML = '';
    resEl.classList.add('d-none');
    empty.classList.add('d-none');
    errEl.textContent = msg;
    errEl.classList.remove('d-none');
    document.getElementById('btn-export-dax').disabled = true;
    _lastDaxResult = null;
    _daxCurrentPage = 1;
}

function clearDaxQuery() {
    const cq = document.getElementById('dax-query-input');
    replaceDaxRangeUndoable(cq, 0, cq.value.length, '');
    const resEl = document.getElementById('dax-query-result');
    resEl.classList.add('d-none');
    const wrap = document.getElementById('dax-query-table-wrap');
    const pager = document.getElementById('dax-query-pager');
    if (wrap) wrap.innerHTML = '';
    if (pager) pager.innerHTML = '';
    document.getElementById('dax-query-empty').classList.remove('d-none');
    document.getElementById('dax-query-error').classList.add('d-none');
    document.getElementById('btn-export-dax').disabled = true;
    document.getElementById('dax-query-status').textContent = 'Ready';
    _lastDaxResult = null;
    _daxCurrentPage = 1;
    hideDaxMenu();
}

async function exportDaxQueryCsv() {
    const res = _lastDaxResult;
    if (!res || !res.data || !res.data.length) return;
    const data = res.data;
    const columns = (res.columns && res.columns.length)
        ? res.columns
        : Object.keys(data[0]);
    const esc = (v) => {
        if (v === null || v === undefined) return '';
        const s = String(v);
        return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lines = [columns.map(esc).join(',')];
    data.forEach(row => {
        lines.push(columns.map(c => esc(row[c])).join(','));
    });
    // 加 BOM 以便 Excel 正确识别 UTF-8
    const csv = '﻿' + lines.join('\r\n');
    // appBridge 环境不处理 <a download> 的 blob 下载，改用后端保存对话框写文件
    if (!window.appBridge || !window.appBridge.api) {
        alert('File export is not supported in this build');
        return;
    }
    try {
        const sel = await appBridge.api.select_save_path('csv');
        if (!sel || !sel.success) return;  // 用户取消
        const saveRes = await appBridge.api.save_text_file(csv, sel.path);
        if (saveRes && saveRes.success) {
            toast('CSV exported to: ' + sel.path);
        } else {
            alert('Export failed: ' + (saveRes && saveRes.msg ? saveRes.msg : 'Unknown error'));
        }
    } catch (e) {
        alert('Export failed: ' + e);
    }
}

function insertDaxSample() {
    const ta = document.getElementById('dax-query-input');
    if (!ta) return;
    let tableName = 'YourTable';
    // 优先用模型树中的第一张tables名
    if (typeof modelData !== 'undefined' && Array.isArray(modelData) && modelData.length) {
        const t = modelData.find(n => n && n.type === 'table');
        if (t && t.name) tableName = t.name;
    }
    const sample =
        `DEFINE\n` +
        `    MEASURE '${tableName}'[__Sample] = COUNTROWS('${tableName}')\n` +
        `EVALUATE\n` +
        `TOPN(100, '${tableName}', '${tableName}'[__Sample], DESC)`;
    replaceDaxRangeUndoable(ta, 0, ta.value.length, sample);
}

// ================= 新增度量值（概览区内联tables单，替代原弹窗） =================

// 切换到「概览」并显示内联新增tables单
function startNewMeasure() {
    const tabBtn = document.querySelector('button[data-bs-target="#tab-overview"]');
    if (tabBtn && !tabBtn.classList.contains('active')) tabBtn.click();

    const empty = document.getElementById('overview-empty');
    const content = document.getElementById('overview-content');
    const form = document.getElementById('new-measure-form');
    if (empty) empty.classList.add('d-none');
    if (content) content.classList.add('d-none');
    if (form) form.classList.remove('d-none');

    populateNewMeasureTables();
    const tableSel = document.getElementById('new-measure-table');
    if (activeNode && activeNode.table && tableSel) tableSel.value = activeNode.table;
    populateNewMeasureFolders();
    if (activeNode) {
        const f = activeNode.type === 'folder' ? activeNode.displayFolder : (activeNode.displayFolder || '');
        if (f) {
            const folderEl = document.getElementById('new-measure-folder');
            if (folderEl) folderEl.value = f;
        }
    }

    document.getElementById('new-measure-name').value = '';
    document.getElementById('new-measure-expr').value = '';
    if (typeof window.refreshDaxHighlight === 'function') window.refreshDaxHighlight(document.getElementById('new-measure-expr'));
    document.getElementById('new-measure-format').value = '';
    document.getElementById('new-measure-desc').value = '';

    hideDaxMenu();
    document.getElementById('new-measure-name').focus();
}

function cancelNewMeasure() {
    const form = document.getElementById('new-measure-form');
    if (form) form.classList.add('d-none');
    const empty = document.getElementById('overview-empty');
    const content = document.getElementById('overview-content');
    if (empty) empty.classList.remove('d-none');
    if (content) content.classList.add('d-none');
    hideDaxMenu();
}

// 填充「文件夹」下拉：列出当前tables下已存在的 displayFolder 路径（可下拉选也可自定义输入）
function populateNewMeasureFolders() {
    const list = document.getElementById('new-measure-folder-list');
    const sel = document.getElementById('new-measure-table');
    if (!list || !sel) return;
    list.innerHTML = '';
    const table = sel.value;
    if (!table || typeof modelData === 'undefined') return;
    const t = modelData.find(x => x.type === 'table' && x.name === table);
    if (!t) return;
    const folders = new Set();
    (t.children || []).forEach(item => {
        let f = item.displayFolder ? String(item.displayFolder).trim() : '';
        f = f.replace(/\//g, '\\');
        if (f) folders.add(f);
    });
    [...folders].sort().forEach(f => {
        const opt = document.createElement('option');
        opt.value = f;
        list.appendChild(opt);
    });
}

function populateNewMeasureTables() {
    const sel = document.getElementById('new-measure-table');
    if (!sel) return;
    sel.innerHTML = '';
    let count = 0;
    (typeof modelData !== 'undefined' ? modelData : []).forEach(t => {
        if (t && t.type === 'table') {
            const opt = document.createElement('option');
            opt.value = t.name;
            opt.textContent = t.name;
            sel.appendChild(opt);
            count++;
        }
    });
    if (activeNode && activeNode.table) {
        sel.value = activeNode.table;
    }
    if (count === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = ' (no tables available; connect and refresh the model first)';
        sel.appendChild(opt);
    }
}

async function submitNewMeasure() {
    const table = document.getElementById('new-measure-table').value;
    const name = document.getElementById('new-measure-name').value.trim();
    const expr = document.getElementById('new-measure-expr').value;
    const desc = document.getElementById('new-measure-desc').value.trim();
    const folder = document.getElementById('new-measure-folder').value.trim();
    const fmt = document.getElementById('new-measure-format').value.trim();

    // 保存时自动Format DAX（开启后；离线/网络失败则跳过，保留原文本）
    let finalExpr = expr;
    if (daxEditorSettings.autoFormatOnSave && expr && expr.trim()) {
        try {
            const fr = await appBridge.api.format_dax_code(expr, false);
            if (fr && fr.success && fr.data) finalExpr = fr.data;
        } catch (_) {}
    }

    // 保存前结构语法校验：识别明显语法问题并提示，但允许用户在确认后继续保存
    if (finalExpr && finalExpr.trim()) {
        const syntaxErrs = daxSyntaxErrors(finalExpr);
        if (syntaxErrs.length) {
            const go = await nexusConfirm(
                'The DAX expression may have a syntax issue:\n· ' + syntaxErrs.join('\n· ') +
                '\n\nClick OK to save anyway or Cancel to go back.'
            );
            if (!go) return;
        }
    }

    if (!table) return alert('Connect to a Power BI model and refresh the structure first');
    if (!name) return alert('Measure name is required');
    if (!expr.trim()) return alert('DAX expression is required');

    // 同名预检：目标tables已存在该度量值则询问是否覆盖，避免「静默改写前面新增的」数据丢失
    let forceUpdate = false;
    try {
        const tNode = (typeof modelData !== 'undefined' && modelData)
            ? modelData.find(x => x.type === 'table' && x.name === table)
            : null;
        const dup = tNode && (tNode.children || []).some(
            c => c.type === 'measure' && c.name.toLowerCase() === name.toLowerCase()
        );
        if (dup) {
            const ok = await nexusConfirm(
                `Measure "${name}" already exists in table "${table}".\n` +
                `Click OK to overwrite its expression/properties; Cancel returns to renaming.`
            );
            if (!ok) return;
            forceUpdate = true;
        }
    } catch (_) { /* 预检失败不影响正常提交 */ }

    const btn = document.getElementById('btn-new-measure-submit');
    const original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<i class="spinner-border spinner-border-sm"></i> Creating...';
    try {
        const res = await appBridge.api.add_measure(table, name, finalExpr, desc, folder, fmt, false, forceUpdate);
        if (res.success) {
            cancelNewMeasure();
            await initModelView();
            // 新增后保持概览聚焦到刚创建的度量值
            if (typeof selectTreeItemByRef === 'function') selectTreeItemByRef(table, name, 'measure');
        } else {
            alert('Creation failed: ' + res.msg);
        }
    } catch (e) {
        alert('Call failed: ' + e);
    } finally {
        btn.disabled = false;
        btn.innerHTML = original;
    }
}

// ================= 从模型树拖拽引用到 DAX 输入框 =================

// 将拖入的树项 payload 转换为 DAX 引用文本
function buildDaxReference(payload) {
    if (!payload) return '';
    if (payload.kind === 'table') return _daxQuoteIfNeeded(payload.name);
    if (payload.kind === 'measure') return '[' + payload.name + ']';
    if (payload.kind === 'column') return _daxQuoteIfNeeded(payload.table) + '[' + payload.name + ']';
    return '';
}

// 在文本框光标处插入文本（拖放 / 粘贴引用）
function insertDaxReferenceAtCaret(ta, text) {
    if (!ta || !text) return;
    const start = ta.selectionStart != null ? ta.selectionStart : ta.value.length;
    const end = ta.selectionEnd != null ? ta.selectionEnd : ta.value.length;
    replaceDaxRangeUndoable(ta, start, end, text);
    hideDaxMenu();
}

// 为 DAX 输入框绑定拖放（接受模型树拖来的tables/列/度量值引用）
function attachDaxDrop(targetId) {
    const ta = document.getElementById(targetId);
    if (!ta) return;
    ta.addEventListener('dragover', (e) => {
        if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('application/json')) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            ta.classList.add('dax-drop-target');
        }
    });
    ta.addEventListener('dragleave', () => ta.classList.remove('dax-drop-target'));
    ta.addEventListener('drop', (e) => {
        ta.classList.remove('dax-drop-target');
        let json = '';
        try { json = e.dataTransfer.getData('application/json'); } catch (_) { }
        if (!json) return;
        e.preventDefault();
        let payload;
        try { payload = JSON.parse(json); } catch (_) { return; }
        const ref = buildDaxReference(payload);
        if (ref) insertDaxReferenceAtCaret(ta, ref);
    });
    // 输入框失焦时收起「参数 + 示例」提示卡（面板自身 mousedown 已 preventDefault，点击面板不会触发）
    ta.addEventListener('blur', hideFnHint);
}

// 初始化所有 DAX 输入框的拖放支持
function initDaxDropTargets() {
    attachDaxDrop('prop-expr-edit');     // 概览编辑模式
    attachDaxDrop('new-measure-expr');   // 新增度量值内联tables单
    attachDaxDrop('dax-query-input');    // DAX 查询
}
initDaxDropTargets();

// 为三个 DAX 输入框创建语法高亮 overlay（参考 DaxStudio DAX.xshd 配色）
function initDaxHighlight() {
    if (typeof window.attachDaxHighlight !== 'function') return;
    window.attachDaxHighlight(document.getElementById('prop-expr-edit'), { theme: 'light' });
    window.attachDaxHighlight(document.getElementById('new-measure-expr'), { theme: 'light' });
    window.attachDaxHighlight(document.getElementById('dax-query-input'), { theme: 'light' });
}
initDaxHighlight();

// ================= 文件夹 / 格式字符串的 Tab 补全 =================
// 在输入框按 Tab 时，用 datalist 候选项补全当前值（前缀匹配优先，其次包含匹配）。
// 用于「新增度量值」与「概览编辑」的文件夹 / 格式字符串输入框。

function attachTabComplete(inputId, datalistId) {
    const input = document.getElementById(inputId);
    const list = document.getElementById(datalistId);
    if (!input || !list) return;
    input.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
        const val = input.value.trim().toLowerCase();
        if (!val) return; // 没有输入则不拦截 Tab，照常切走焦点
        const opts = Array.from(list.querySelectorAll('option')).map(o => o.value);
        if (!opts.length) return;
        let match = opts.find(v => v.toLowerCase().startsWith(val));
        if (!match) match = opts.find(v => v.toLowerCase().includes(val));
        if (match && match.toLowerCase() !== val) {
            e.preventDefault();
            input.value = match;
            try { input.setSelectionRange(input.value.length, input.value.length); } catch (_) { }
        }
    });
}

function initTabCompleteTargets() {
    attachTabComplete('new-measure-folder', 'new-measure-folder-list');
    attachTabComplete('new-measure-format', 'new-measure-format-list');
    attachTabComplete('prop-folder-edit', 'prop-folder-edit-list');
    attachTabComplete('prop-format-edit', 'prop-format-edit-list');
}
initTabCompleteTargets();

// ================= 文件夹 / 格式字符串 自定义下拉补全 =================
function highlightMatch(text, v) {
    const esc = _daxEscapeHtml(text);
    if (!v) return esc;
    const idx = text.toLowerCase().indexOf(v.toLowerCase());
    if (idx === -1) return esc;
    return _daxEscapeHtml(text.slice(0, idx))
        + '<mark class="ff-ac-hl">' + _daxEscapeHtml(text.slice(idx, idx + v.length)) + '</mark>'
        + _daxEscapeHtml(text.slice(idx + v.length));
}

function ffUpdateActive(menu) {
    const items = menu.querySelectorAll('.list-group-item');
    items.forEach((el, idx) => {
        if (idx === menu._ffActive) { el.classList.add('active'); el.scrollIntoView({ block: 'nearest' }); }
        else el.classList.remove('active');
    });
}

function ffSelectOption(menuId, i) {
    const menu = document.getElementById(menuId);
    if (!menu) return;
    const input = document.getElementById(menu._ffInputId);
    const items = menu._ffItems || [];
    if (input && items[i] !== undefined) input.value = items[i];
    // 选项 mousedown 已 preventDefault 保持焦点在 input，此处无需 refocus；直接收起即可
    menu.classList.add('d-none');
    menu._ffActive = -1;
}

function ffSetActive(menuId, i) {
    const menu = document.getElementById(menuId);
    if (!menu) return;
    menu._ffActive = i;
    ffUpdateActive(menu);
}

function bindFolderFormatAc(inputId, datalistId, menuId, kindLabel) {
    const input = document.getElementById(inputId);
    const datalist = document.getElementById(datalistId);
    const menu = document.getElementById(menuId);
    if (!input || !datalist || !menu) return;
    menu._ffInputId = inputId;
    menu._ffKind = kindLabel;
    menu._ffActive = -1;
    const icon = kindLabel === 'Folder' ? 'bi-folder2' : 'bi-card-text';

    function getOptions() {
        const opts = Array.from(datalist.querySelectorAll('option')).map(o => String(o.value)).filter(v => v.length);
        const seen = new Set(), uniq = [];
        opts.forEach(o => { if (!seen.has(o)) { seen.add(o); uniq.push(o); } });
        return uniq;
    }

    function renderMenu() {
        const v = input.value.trim();
        const opts = getOptions();
        let items;
        if (!v) {
            items = opts;
        } else {
            const lv = v.toLowerCase();
            const score = (s) => {
                const s2 = s.toLowerCase();
                if (s2 === lv) return 0;
                if (s2.startsWith(lv)) return 1;
                if (s2.includes(lv)) return 2;
                return 3;
            };
            items = opts.slice().sort((a, b) => { const d = score(a) - score(b); return d !== 0 ? d : 0; });
        }
        menu._ffItems = items;
        menu.innerHTML = items.map((name, i) => {
            const label = highlightMatch(name, v);
            return `<button type="button" class="list-group-item list-group-item-action py-1 px-2 small ac-item" data-idx="${i}"`
                + ` onmousedown="event.preventDefault();ffSelectOption('${menuId}',${i})"`
                + ` onmouseenter="ffSetActive('${menuId}',${i})">`
                + `<div class="d-flex align-items-center"><i class="bi ${icon} me-2 text-secondary"></i>`
                + `<span class="fw-semibold">${label}</span></div></button>`;
        }).join('');
        menu._ffActive = 0;
        ffUpdateActive(menu);
    }

    function position() {
        const r = input.getBoundingClientRect();
        menu.style.position = 'fixed';
        menu.style.left = r.left + 'px';
        menu.style.width = Math.max(r.width, 180) + 'px';
        const mh = Math.min(260, menu.scrollHeight || 240);
        if (r.bottom + mh > window.innerHeight && r.top - mh > 0) {
            menu.style.top = (r.top - mh - 4) + 'px';
        } else {
            menu.style.top = (r.bottom + 4) + 'px';
        }
        menu.style.maxHeight = mh + 'px';
        menu.style.overflowY = 'auto';
    }

    function open() {
        renderMenu();
        if (!menu._ffItems.length) { menu.classList.add('d-none'); return; }
        menu.classList.remove('d-none');
        position();
    }
    function hide() { menu.classList.add('d-none'); menu._ffActive = -1; }

    input.addEventListener('focus', open);
    input.addEventListener('click', open);
    input.addEventListener('input', () => {
        if (menu.classList.contains('d-none')) open();
        else { renderMenu(); position(); }
    });
    input.addEventListener('keydown', (e) => {
        if (menu.classList.contains('d-none')) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); }
            return;
        }
        if (e.key === 'ArrowDown') { e.preventDefault(); menu._ffActive = Math.min(menu._ffItems.length - 1, menu._ffActive + 1); ffUpdateActive(menu); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); menu._ffActive = Math.max(0, menu._ffActive - 1); ffUpdateActive(menu); }
        else if (e.key === 'Enter') { e.preventDefault(); ffSelectOption(menuId, menu._ffActive); }
        else if (e.key === 'Escape') { e.preventDefault(); hide(); }
        else if (e.key === 'Tab') { hide(); }
    });
    input.addEventListener('blur', () => { setTimeout(hide, 120); });
}

function initFolderFormatAutocomplete() {
    bindFolderFormatAc('prop-folder-edit', 'prop-folder-edit-list', 'prop-folder-edit-ac', 'Folder');
    bindFolderFormatAc('prop-format-edit', 'prop-format-edit-list', 'prop-format-edit-ac', 'Format');
    bindFolderFormatAc('new-measure-folder', 'new-measure-folder-list', 'new-measure-folder-ac', 'Folder');
    bindFolderFormatAc('new-measure-format', 'new-measure-format-list', 'new-measure-format-ac', 'Format');
}

let _ffGlobalBound = false;
function initFfGlobalClose() {
    if (_ffGlobalBound) return;
    _ffGlobalBound = true;
    document.addEventListener('click', (e) => {
        document.querySelectorAll('.ff-ac-menu').forEach(m => {
            if (m.classList.contains('d-none')) return;
            const input = document.getElementById(m._ffInputId);
            if (m.contains(e.target)) return;
            if (input && (input === e.target || input.contains(e.target))) return;
            m.classList.add('d-none');
        });
        hideLineageTooltip();
    });
    window.addEventListener('scroll', (e) => {
        // 菜单自身（或内部）滚动时 e.target 是菜单，不要收起它，否则滚轮翻选项会直接消失
        if (e.target instanceof Element && e.target.closest('.ff-ac-menu')) return;
        document.querySelectorAll('.ff-ac-menu').forEach(m => { if (!m.classList.contains('d-none')) m.classList.add('d-none'); });
        hideLineageTooltip();
    }, true);
}

// ================= 血缘关系自定义工具提示 =================
function ensureLineageTooltip() {
    let el = document.getElementById('lineage-tooltip');
    if (!el) {
        el = document.createElement('div');
        el.id = 'lineage-tooltip';
        el.className = 'lineage-tooltip d-none';
        document.body.appendChild(el);
    }
    return el;
}
function positionLineageTooltip(g, tip) {
    const r = g.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = r.right + 12;
    if (left + tw > window.innerWidth - 8) left = r.left - tw - 12;
    if (left < 8) left = Math.min(r.left, window.innerWidth - tw - 8);
    let top = r.top;
    if (top + th > window.innerHeight - 8) top = Math.max(8, window.innerHeight - th - 8);
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
}
function showLineageTooltip(g, details) {
    const tip = ensureLineageTooltip();
    const name = _daxEscapeHtml(details.name || '');
    const table = _daxEscapeHtml(details.table || '');
    const desc = (details.description && String(details.description).trim()) ? _daxEscapeHtml(details.description) : '';
    const expr = details.expression ? _daxEscapeHtml(details.expression) : '';
    // 表节点的 name 就是表名，不重复显示；列/表都标注类型，方便区分。
    const isTable = details.type === 'table';
    const isColumn = details.type === 'column';
    const kind = isTable ? 'Table' : (isColumn ? 'Column' : 'Measure');
    tip.innerHTML =
        `<div class="lt-head"><i class="bi bi-diagram-3 me-1"></i>${name}</div>`
        + `<div class="lt-sub">${kind}${(table && !isTable) ? ' · ' + table : ''}</div>`
        + (desc ? `<div class="lt-sec"><span class="lt-label">Description</span><div class="lt-desc">${desc}</div></div>` : '')
        + (expr ? `<div class="lt-sec"><span class="lt-label">DAX</span><pre class="lt-code">${expr}</pre></div>` : '');
    tip.classList.remove('d-none');
    positionLineageTooltip(g, tip);
}
function hideLineageTooltip() {
    const tip = document.getElementById('lineage-tooltip');
    if (tip) tip.classList.add('d-none');
}

initFolderFormatAutocomplete();
initFfGlobalClose();

// 填充概览编辑「文件夹」下拉（随当前tables文件夹动态变化），供 Tab 补全与下拉选择
function populateOverviewFolderList() {
    const list = document.getElementById('prop-folder-edit-list');
    if (!list || !activeNode || !activeNode.table) return;
    list.innerHTML = '';
    const t = (typeof modelData !== 'undefined' && modelData)
        ? modelData.find(x => x.type === 'table' && x.name === activeNode.table) : null;
    if (!t) return;
    const folders = new Set();
    (t.children || []).forEach(item => {
        let f = item.displayFolder ? String(item.displayFolder).trim() : '';
        f = f.replace(/\//g, '\\');
        if (f) folders.add(f);
    });
    [...folders].sort().forEach(f => {
        const opt = document.createElement('option');
        opt.value = f;
        list.appendChild(opt);
    });
}

async function deleteActiveMeasure() {
    if (!activeNode || activeNode.type !== 'measure') return;
    const table = activeNode.table;
    const name = activeNode.name;

    // 1. 删除前先检查血缘依赖：是否有其它度量值引用了它
    let dependents = [];
    try {
        const dep = await appBridge.api.get_measure_dependents(table, name);
        if (dep && dep.success && Array.isArray(dep.dependents)) {
            dependents = dep.dependents;
        }
    } catch (e) {
        console.warn('Dependency check failed; continuing deletion anyway', e);
    }

    // 2. 构造确认文案（若有依赖则给出醒目警告）
    let msg;
    if (dependents.length > 0) {
        const list = dependents.slice(0, 20)
            .map(d => `  • [${d.table}].[${d.name}]`)
            .join('\n');
        const more = dependents.length > 20
            ? `\n  …and ${dependents.length} other measure(s)` : '';
        msg = `⚠️ Warning: the following ${dependents.length} measures depend on [${name}] and will break after deletion:\n${list}${more}\n\nForce delete [${table}].[${name}] anyway?\nThis cannot be undone and requires a connected Power BI model.`;
    } else {
        msg = `Delete measure [${table}].[${name}]?\nThis cannot be undone and requires a connected Power BI model.`;
    }
    if (!await nexusConfirm(msg)) return;

    const btn = document.getElementById('btn-delete-measure');
    const original = btn.innerHTML;
    btn.disabled = true;
    try {
        const res = await appBridge.api.delete_measure(table, name);
        if (res.success) {
            await initModelView();
            renderOverview(null);
        } else {
            alert('Delete failed: ' + res.msg);
        }
    } catch (e) {
        alert('Call failed: ' + e);
    } finally {
        btn.disabled = false;
        btn.innerHTML = original;
    }
}


// --- Tab 2: Lineage (缩放 & 交互核心逻辑) ---

// 1. 应用变换（平移 translate + 缩放 scale，统一在 transform 上处理）
function applyTransform() {
    const container = document.getElementById('mermaid-container');
    const slider = document.getElementById('lineage-zoom-slider');
    const text = document.getElementById('lineage-zoom-text');

    if (container && originalGraphWidth > 0) {
        // translate 负责平移（屏幕像素），scale 负责缩放；原点固定左上角，避免 flex 居中导致滚动受限
        container.style.transform = `translate(${panX}px, ${panY}px) scale(${currentZoomLevel})`;
        container.style.transformOrigin = "0 0";

        // 显式设置容器物理尺寸（= 原始尺寸 × 缩放）
        container.style.width = `${originalGraphWidth * currentZoomLevel}px`;
        container.style.height = `${originalGraphHeight * currentZoomLevel}px`;
    }

    // 同步 UI
    if (slider) slider.value = currentZoomLevel;
    if (text) text.innerText = Math.round(currentZoomLevel * 100) + "%";
}

// 以视口内锚点 (cx, cy) 为中心缩放，保持锚点对应的内容点不动
function zoomAt(cx, cy, newLevel) {
    if (newLevel < 0.2) newLevel = 0.2;
    if (newLevel > 5.0) newLevel = 5.0;
    newLevel = parseFloat(newLevel.toFixed(1));

    const oldZoom = currentZoomLevel;
    currentZoomLevel = newLevel;

    if (originalGraphWidth > 0) {
        panX = cx - ((cx - panX) / oldZoom) * currentZoomLevel;
        panY = cy - ((cy - panY) / oldZoom) * currentZoomLevel;
    }
    applyTransform();
}

function applyZoom(newLevel) {
    // 按钮 / 滑块等无明确锚点时，以视口中心缩放
    const scrollArea = document.getElementById('lineage-scroll-area');
    const cx = scrollArea ? scrollArea.clientWidth / 2 : 0;
    const cy = scrollArea ? scrollArea.clientHeight / 2 : 0;
    zoomAt(cx, cy, newLevel);
}

function stepZoom(delta) {
    applyZoom(currentZoomLevel + delta);
}

function sliderZoom(val) {
    applyZoom(parseFloat(val));
}

// 将画布在视口内居中（图小于视口时居中，大于视口时贴左上角）
function centerLineage() {
    const scrollArea = document.getElementById('lineage-scroll-area');
    if (!scrollArea || !originalGraphWidth) return;
    const cw = originalGraphWidth * currentZoomLevel;
    const ch = originalGraphHeight * currentZoomLevel;
    panX = Math.max(0, (scrollArea.clientWidth - cw) / 2);
    panY = Math.max(0, (scrollArea.clientHeight - ch) / 2);
    applyTransform();
}

function resetLineageZoom() {
    currentZoomLevel = 1.0;
    panX = 0;
    panY = 0;
    applyTransform();
    centerLineage();
}

// 2. 初始化交互
function initLineageInteractions() {
    const scrollArea = document.getElementById('lineage-scroll-area');
    if (!scrollArea || scrollArea.dataset.interactionsInitialized) return;
    scrollArea.dataset.interactionsInitialized = "true";

    // --- 拖拽 (Pan)：用 translate 偏移移动画布 ---
    let panMoved = false;
    scrollArea.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        isPanning = true;
        panMoved = false;
        startX = e.clientX;
        startY = e.clientY;
        panXStart = panX;
        panYStart = panY;
        scrollArea.style.cursor = 'grabbing';
        e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
        if (!isPanning) return;
        e.preventDefault();
        const walkX = (e.clientX - startX);
        const walkY = (e.clientY - startY);
        if (Math.abs(walkX) + Math.abs(walkY) > 4) panMoved = true;
        // 抓手跟随：画布内容随鼠标移动方向一致（拖向右 → 内容向右）
        panX = panXStart + walkX;
        panY = panYStart + walkY;
        applyTransform();
    });

    const stopDragging = () => {
        if (isPanning) {
            isPanning = false;
            if (scrollArea) scrollArea.style.cursor = 'grab';
            // 拖拽结束后短暂抑制本次 click，避免误触节点跳转
            if (panMoved) {
                setTimeout(() => { panMoved = false; }, 0);
            }
        }
    };
    document.addEventListener('mouseup', stopDragging);
    document.addEventListener('mouseleave', stopDragging);

    // 拖拽（平移）结束后拦截误触发的节点点击
    scrollArea.addEventListener('click', (e) => {
        if (panMoved) {
            e.preventDefault();
            e.stopPropagation();
        }
    }, true);

    // --- 滚轮缩放（以光标为中心） ---
    scrollArea.addEventListener('wheel', (e) => {
        e.preventDefault();
        const rect = scrollArea.getBoundingClientRect();
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        const delta = e.deltaY > 0 ? -0.1 : 0.1;
        zoomAt(cx, cy, currentZoomLevel + delta);
    }, { passive: false });

    // --- 双击放大（以点击点为中心） ---
    scrollArea.addEventListener('dblclick', (e) => {
        const rect = scrollArea.getBoundingClientRect();
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        zoomAt(cx, cy, currentZoomLevel + 0.3);
    });
}

// 3. 核心入口
let lineageShowAll = false;   // 显式「显示全部度量值血缘」开关（工具栏按钮切换）

// 合并「Ctrl/Shift 多选高亮」与「勾选框」两种选择，去重后返回 [{table, name}]
function getLineageSelectedMeasures() {
    const map = new Map();
    const add = (t, n) => { if (t && n) map.set(t + '\u0000' + n, { table: t, name: n }); };
    if (typeof treeSelection !== 'undefined') {
        treeSelection.forEach(s => { if (s.type === 'measure') add(s.table, s.name); });
    }
    if (typeof checkedMeasures !== 'undefined') {
        checkedMeasures.forEach(s => add(s.table, s.name));
    }
    return Array.from(map.values());
}

async function handleLineageTab() {
    initLineageInteractions();
    bindLineageCtxListeners();

    const container = document.getElementById('mermaid-container');
    const status = document.getElementById('lineage-target');
    syncLineageShowAllBtn();

    // 判定展示范围（优先级从高到低）：
    //  1. 显式开启 lineageShowAll（工具栏「全部度量值」按钮）
    //  2. 选中了 >=2 个度量值 → 多选血缘（多个度量值子图并集）
    //  3. 当前 activeNode 是列/表 → 以该列/表为中心（点模型树的列、表时立即切换中心）
    //  4. 选中了 1 个度量值（treeSelection/勾选框）或当前 activeNode 是度量值 → 单度量值
    //  5. 其它 → 全部度量值
    const selected = getLineageSelectedMeasures();
    const multi = selected.length >= 2;
    const singleFromSel = selected.length === 1 ? selected[0] : null;
    const activeType = activeNode && activeNode.type;
    let mode, node = null;
    if (lineageShowAll) {
        mode = 'all';
    } else if (multi) {
        mode = 'multi';
    } else if (activeType === 'column' || activeType === 'table') {
        // 列/表为中心优先于树选择：点击列或表就是要看它的上下游。
        node = activeNode;
        mode = activeType === 'column' ? 'column' : 'table';
    } else {
        node = singleFromSel || (activeType === 'measure' ? activeNode : null);
        mode = node ? 'single' : 'all';
    }

    if (status) {
        status.innerText = mode === 'all' ? 'All measures'
            : mode === 'multi' ? `Selected ${selected.length} measures`
            : mode === 'column' ? `[${node.table}].[${node.name}]`
            : mode === 'table' ? `${node.name} (table)`
            : `[${node.name}]`;
    }

    // 重置状态
    currentZoomLevel = 1.0;
    originalGraphWidth = 0;
    originalGraphHeight = 0;
    if (container) {
        container.innerHTML = '<div class="spinner-border text-primary mt-5"></div>';
        container.style.width = 'auto';
        container.style.height = 'auto';
        container.style.transform = 'scale(1)';
    }

    try {
        const showColsEl = document.getElementById('cfg-lineage-show-cols');
        const includeCols = showColsEl ? showColsEl.checked : true;

        const targetsArg = () => selected.map(s => ({ table: s.table, name: s.name }));
        let res;
        if (mode === 'all') res = await appBridge.api.get_all_measures_lineage(includeCols);
        else if (mode === 'multi') res = await appBridge.api.get_measures_lineage(targetsArg(), includeCols);
        else if (mode === 'column') res = await appBridge.api.get_column_lineage(node.table, node.name, includeCols);
        else if (mode === 'table') res = await appBridge.api.get_table_lineage(node.name, includeCols);
        else res = await appBridge.api.get_measure_lineage(node.table, node.name, includeCols);

        // 渲染失败时的回退闭包：去掉列节点重新获取（避免全量/多选 + 列导致图过大渲染失败）
        const getNoColsRes = async () => {
            if (mode === 'all') return await appBridge.api.get_all_measures_lineage(false);
            if (mode === 'multi') return await appBridge.api.get_measures_lineage(targetsArg(), false);
            if (mode === 'column') return await appBridge.api.get_column_lineage(node.table, node.name, false);
            if (mode === 'table') return await appBridge.api.get_table_lineage(node.name, false);
            return await appBridge.api.get_measure_lineage(node.table, node.name, false);
        };

        hideLineageNote();
        await renderLineageResult(res, container, { includeCols, getNoColsRes });
    } catch (e) {
        console.error(e);
        if (container) container.innerHTML = `<div class="text-danger mt-5">System error: ${e}</div>`;
    }
}

// 显示 / 隐藏血缘区顶部提示条
function showLineageNote(msg) {
    const note = document.getElementById('lineage-note');
    if (!note) return;
    note.textContent = msg;
    note.classList.remove('d-none');
}
function hideLineageNote() {
    const note = document.getElementById('lineage-note');
    if (note) note.classList.add('d-none');
}

// 确保 Mermaid 可用：优先复用已加载的全局对象；若因故（脚本被跳过 / 加载失败 /
// WebView 引擎未按预期执行该 script）导致全局 mermaid 缺失，则按相对路径动态注入
// lib/js/mermaid.min.js 并初始化，避免血缘图渲染时直接报 “Mermaid library not loaded”。
let _mermaidInitDone = false;
let _mermaidThemeKey = '';

// Mermaid 的 themeVariables：白天沿用原有浅色品牌配色，夜间换成深色一套，
// 否则节点填充色是 mermaid 内联在 SVG 里的，CSS 覆盖不到，深色背景上会出现发白的浅色块。
function _mermaidThemeVars(dark) {
    if (!dark) {
        return {
            primaryColor: '#e7f1ff',
            primaryTextColor: '#0d6efd',
            primaryBorderColor: '#0d6efd',
            lineColor: '#6c757d',
            secondaryColor: '#f8f9fa',
            tertiaryColor: '#fff'
        };
    }
    return {
        darkMode: true,
        background: '#1e2126',
        mainBkg: '#1b3b60',
        nodeBorder: '#4d94ff',
        primaryColor: '#1b3b60',
        primaryTextColor: '#e6e9ee',
        primaryBorderColor: '#4d94ff',
        secondaryColor: '#24282e',
        tertiaryColor: '#1e2126',
        lineColor: '#8b95a1',
        textColor: '#e6e9ee',
        titleColor: '#e6e9ee',
        edgeLabelBackground: '#24282e',
        clusterBkg: '#1e2126',
        clusterBorder: '#343a42',
        nodeTextColor: '#e6e9ee',
        actorBkg: '#1b3b60',
        actorBorder: '#4d94ff',
        actorTextColor: '#e6e9ee',
        signalColor: '#8b95a1',
        signalTextColor: '#e6e9ee'
    };
}

function _currentResolvedTheme() {
    try {
        if (typeof window.resolvedTheme === 'function') return window.resolvedTheme();
    } catch (e) { /* ignore */ }
    var attr = document.documentElement.getAttribute('data-bs-theme');
    return attr === 'dark' ? 'dark' : 'light';
}

function _initMermaidOnce(m) {
    // 主题切换后必须重新 initialize（mermaid 允许重复调用，后者覆盖前者），
    // 否则已经渲染的图仍是旧配色的内联样式。
    var dark = _currentResolvedTheme() === 'dark';
    var key = dark ? 'dark' : 'light';
    if (_mermaidInitDone && _mermaidThemeKey === key) return;
    try {
        m.initialize({
            startOnLoad: false,
            theme: 'base',
            themeVariables: _mermaidThemeVars(dark)
        });
        _mermaidThemeKey = key;
    } catch (e) { /* 已初始化则忽略 */ }
    _mermaidInitDone = true;
}
// 供外部（如聊天区 mermaid）在主题切换后强制下一次 initialize 使用新配色
window.__resetMermaidTheme = function () { _mermaidThemeKey = ''; };

async function ensureMermaid() {
    if (typeof mermaid !== 'undefined' && mermaid && typeof mermaid.run === 'function') {
        _initMermaidOnce(mermaid);
        return mermaid;
    }
    // 静态引入未生效，尝试动态加载
    return await new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'lib/js/mermaid.min.js';
        s.onload = () => {
            if (typeof mermaid !== 'undefined' && mermaid && typeof mermaid.run === 'function') {
                _initMermaidOnce(mermaid);
                resolve(mermaid);
            } else {
                reject(new Error('mermaid global is not defined after script load'));
            }
        };
        s.onerror = () => reject(new Error('lib/js/mermaid.min.js failed to load (404 or network/CORS restriction)'));
        document.head.appendChild(s);
    });
}

// 将血缘分析结果（mermaid + node_details）渲染进容器并绑定交互
// 记住最后一次渲染，供主题切换时按新配色原地重绘（避免重新请求后端）
let _lastLineageRender = null;

async function renderLineageResult(res, container, opts = {}) {
    if (!container) return;
    if (res.success) {
        await new Promise(r => setTimeout(r, 200));

        if (container.offsetParent === null) {
            await new Promise(r => setTimeout(r, 200));
        }

        _lastLineageRender = { res: res, container: container, opts: opts };

        container.innerHTML = res.mermaid;
        container.removeAttribute('data-processed');

        // 静态引入不可用时按需动态加载 mermaid，避免直接报 “library not loaded”
        let mermaidLib = null;
        try {
            mermaidLib = await ensureMermaid();
        } catch (e) {
            console.error('[lineage] ensureMermaid failed:', e);
        }

        if (mermaidLib) {
            // Mermaid 渲染（全量度量值 + 依赖列时图可能过大而失败）
            let renderErr = null;
            try {
                await mermaidLib.run({ nodes: [container] });
            } catch (merr) {
                renderErr = merr;
            }
            // 非抛错但 mermaid 仅显示错误文本（未生成 svg）的情况
            if (!renderErr && !container.querySelector('svg')) {
                renderErr = new Error('Mermaid produced no diagram (perhaps too large or unsupported syntax)');
            }

            if (renderErr) {
                console.error('[lineage] mermaid.render failed:', renderErr);
                // 依赖列节点常使全量/多选血缘图过大而渲染失败 → 自动回退到不含列
                if (opts.includeCols && typeof opts.getNoColsRes === 'function') {
                    try {
                        const res2 = await opts.getNoColsRes();
                        showLineageNote('Dependent columns made the lineage graph too large; column nodes were hidden to show measure relationships.');
                        await renderLineageResult(res2, container, { includeCols: false, getNoColsRes: opts.getNoColsRes });
                        return;
                    } catch (e2) {
                        console.error('[lineage] fallback without columns also failed:', e2);
                    }
                }
                container.innerHTML = `<div class="text-danger mt-5">Lineage render failed: ${renderErr && renderErr.message ? renderErr.message : renderErr}</div>`;
                return;
            }

            if (res.node_details) {
                for (const [nodeId, details] of Object.entries(res.node_details)) {
                    const gNodes = container.querySelectorAll(`g.node`);
                    gNodes.forEach(g => {
                        if (g.id === nodeId || g.id.includes('-' + nodeId + '-') || g.id.endsWith('-' + nodeId)) {

                            // 点击图上的节点：度量值/列/表都切换血缘中心
                            //（列和表此前不可点，现在它们本身也是有效的分析起点）
                            g.onclick = () => {
                                if (details.type === 'column') {
                                    window.switchLineageCenterNative({ type: 'column', table: details.table, name: details.name });
                                } else if (details.type === 'table') {
                                    window.switchLineageCenterNative({ type: 'table', table: details.table, name: details.name });
                                } else {
                                    window.switchLineageTargetNative(details.table, details.name);
                                }
                            };

                            // 右键菜单：跳转到该度量值的编辑页面 / 设为血缘目标（列/表无编辑页，仅度量值）
                            if (details.type !== 'column' && details.type !== 'table') {
                                g.oncontextmenu = (ev) => {
                                    ev.preventDefault();
                                    ev.stopPropagation();
                                    showLineageContextMenu(ev, details);
                                };
                            }

                            // 自定义工具提示（Replace原生的 SVG <title> 默认 tooltip）
                            g.onmouseenter = () => showLineageTooltip(g, details);
                            g.onmouseleave = hideLineageTooltip;
                            g.onmousemove = () => {
                                const tip = document.getElementById('lineage-tooltip');
                                if (tip && !tip.classList.contains('d-none')) positionLineageTooltip(g, tip);
                            };
                        }
                    });
                }
            }

            const svg = container.querySelector('svg');
            if (svg) {
                let bbox = { width: 0, height: 0 };
                try { bbox = svg.getBBox(); } catch (e) { }

                let w = bbox.width || svg.clientWidth || svg.getBoundingClientRect().width;
                let h = bbox.height || svg.clientHeight || svg.getBoundingClientRect().height;

                w += 50;
                h += 50;

                originalGraphWidth = Math.max(w, 400);
                originalGraphHeight = Math.max(h, 300);

                container.style.width = `${originalGraphWidth}px`;
                container.style.height = `${originalGraphHeight}px`;

                // 渲染完成后居中并应用初始变换
                centerLineage();
            }
        } else {
            container.innerHTML += '<div class="text-danger small mt-2">Mermaid failed to load: check that lib/js/mermaid.min.js exists and is accessible (encrypted packages must include it).</div>';
        }
    } else {
        container.innerHTML = `<div class="text-danger mt-5">Analysis failed: ${res.msg}</div>`;
    }
}

// 工具栏「全部度量值」按钮：切换展示全部 / 单一选中度量值
function toggleLineageShowAll() {
    lineageShowAll = !lineageShowAll;
    syncLineageShowAllBtn();
    handleLineageTab();
}

// 同步按钮按下态
function syncLineageShowAllBtn() {
    const btn = document.getElementById('btn-lineage-show-all');
    if (btn) btn.classList.toggle('active', lineageShowAll);
}

// 血缘节点右键菜单：跳转到度量值编辑页 / 设为血缘分析目标
window.currentCtxTarget = window.currentCtxTarget || null;
let lineageCtxListenersBound = false;

function showLineageContextMenu(ev, details) {
    const menu = document.getElementById('lineage-ctx-menu');
    if (!menu || !details) return;
    window.currentCtxTarget = { table: details.table, name: details.name };
    // 在右键菜单顶部展示度量值描述（与悬浮工具提示一致）
    const descEl = document.getElementById('lineage-ctx-desc');
    if (descEl) {
        const d = (details.description && String(details.description).trim()) ? details.description : '';
        descEl.textContent = d;
        descEl.style.display = d ? '' : 'none';
    }
    menu.classList.remove('d-none');
    // 先显示以测量尺寸，再定位避免溢出视口
    const mw = menu.offsetWidth || 200;
    const mh = menu.offsetHeight || 90;
    let x = ev.clientX, y = ev.clientY;
    if (x + mw > window.innerWidth) x = Math.max(8, window.innerWidth - mw - 8);
    if (y + mh > window.innerHeight) y = Math.max(8, window.innerHeight - mh - 8);
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
}

function hideLineageContextMenu() {
    const menu = document.getElementById('lineage-ctx-menu');
    if (menu) menu.classList.add('d-none');
    window.currentCtxTarget = null;
}

function editMeasureFromLineage(table, name) {
    hideLineageContextMenu();
    if (typeof selectTreeItemByRef === 'function') selectTreeItemByRef(table, name, 'measure');
    // 切换/渲染概览后进入编辑模式（与模型树双击进入编辑一致）
    setTimeout(() => {
        if (typeof toggleOverviewEdit === 'function') toggleOverviewEdit(true);
    }, 140);
}

function setLineageTargetFromCtx(table, name) {
    hideLineageContextMenu();
    if (typeof window.switchLineageTargetNative === 'function') window.switchLineageTargetNative(table, name);
}

// 绑定一次性关闭监听（点击别处 / Esc / 滚动 / 缩放）
function bindLineageCtxListeners() {
    if (lineageCtxListenersBound) return;
    lineageCtxListenersBound = true;
    document.addEventListener('click', (e) => {
        const menu = document.getElementById('lineage-ctx-menu');
        if (menu && !menu.contains(e.target)) hideLineageContextMenu();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideLineageContextMenu(); });
    const sa = document.getElementById('lineage-scroll-area');
    if (sa) sa.addEventListener('scroll', hideLineageContextMenu, true);
    window.addEventListener('resize', hideLineageContextMenu);
}

// --- Tab 3: Batch 操作 ---
function initBatchTab() {
    const container = document.getElementById('batch-rules-container');
    if (container && container.children.length === 0) {
        addBatchRule();
    }
}

function addBatchRule() {
    const container = document.getElementById('batch-rules-container');
    const tpl = document.getElementById('tpl-batch-rule');
    if (container && tpl) {
        const clone = tpl.content.cloneNode(true);
        container.appendChild(clone);
    }
}

function removeBatchRule(el) {
    const row = el.closest('.batch-rule-item');
    if (row) row.remove();
}

function updateBatchStatus() {
    const countSpan = document.getElementById('batch-count-display');
    const btnExec = document.getElementById('btn-batch-exec');
    const count = (typeof checkedMeasures !== 'undefined') ? checkedMeasures.length : 0;
    if (countSpan) countSpan.innerText = count;
    if (btnExec) btnExec.disabled = (count === 0);
    initBatchTab();
}

async function executeBatchReplace() {
    if (typeof checkedMeasures === 'undefined' || checkedMeasures.length === 0) return alert("Select measures on the left first");
    const ruleRows = document.querySelectorAll('.batch-rule-item');
    const rules = [];
    ruleRows.forEach(row => {
        const findVal = row.querySelector('.rule-find').value;
        const replaceRaw = row.querySelector('.rule-replace').value;
        // Replace为：按换行拆成多个目标词（每行一个），用于「另存为新度量值」模式的一键多生成
        const replaceTargets = replaceRaw.split('\n')
            .map(s => s.replace(/\r$/, ''))
            .filter(s => s !== '');
        if (findVal) rules.push({ find: findVal, replace: replaceTargets.length ? replaceTargets : [''] });
    });

    if (rules.length === 0) return alert("Enter at least one valid search term");
    const modeEl = document.querySelector('input[name="batch-mode"]:checked');
    const mode = modeEl ? modeEl.value : 'inplace';
    const createNew = (mode === 'create');
    const scopeName = document.getElementById('cb-batch-name').checked;
    const scopeExpr = document.getElementById('cb-batch-expr').checked;
    const scopeDesc = document.getElementById('cb-batch-desc').checked;
    const scopeFolder = document.getElementById('cb-batch-folder').checked;

    if (!scopeName && !scopeExpr && !scopeDesc && !scopeFolder) return alert("Select at least one match scope (name / expression / description / folder)");

    // 原地修改模式只支持单个Replace目标：若某规则出现多行目标词，明确提示并中止
    if (!createNew) {
        const multi = rules.some(r => Array.isArray(r.replace) && r.replace.length > 1);
        if (multi) return alert("Edit in place supports a single replacement target.\nA rule has a multi-line replacement: merge it into one line, or switch to Save as new measure to generate separate measures.");
    }

    // 预计生成的度量值数量（另存为新度量值时 = 勾选数 × 各规则目标词数量的笛卡尔积）
    let genCount = checkedMeasures.length;
    if (createNew) {
        genCount = checkedMeasures.length * batchPerMeasureVariants(rules, true);
    }

    const scopeLabels = [];
    if (scopeName) scopeLabels.push('Name');
    if (scopeExpr) scopeLabels.push('Expression');
    if (scopeDesc) scopeLabels.push('Description');
    if (scopeFolder) scopeLabels.push('Measure folder');
    const modeLabel = createNew ? 'Save as new measure' : 'Edit in place';
    const genHint = createNew ? `\nExpected new measures: ${genCount}` : '';
    if (!await nexusConfirm(`Run ${rules.length} replacements on ${checkedMeasures.length} measures?\n\nMode: ${modeLabel}\nScope: ${scopeLabels.join(' / ')}${genHint}`)) return;

    const btn = document.getElementById('btn-batch-exec');
    const originalText = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Processing...';

    // 记录操作前的勾选，便于执行后保持左侧选中状态
    const prevChecked = (typeof checkedMeasures !== 'undefined')
        ? checkedMeasures.map(m => ({ table: m.table, name: m.name }))
        : [];

    const res = await appBridge.api.batch_replace(checkedMeasures, rules, createNew, scopeName, scopeExpr, scopeDesc, scopeFolder);
    btn.innerHTML = originalText;
    btn.disabled = false;
    toast(res.msg);
    if (res.success && typeof initModelView === 'function') {
        await initModelView();
        // 重新勾选执行前选中的度量值（原地改名时用相同Replace推算出新名称）
        reapplyBatchChecked(prevChecked, rules, scopeName, createNew);
    }
}

// 纯函数：给定规则列tables，返回「每个源度量值会生成多少个目标度量值」。
// 计算各规则目标词数量的笛卡尔积（单目标规则乘 1，不影响结果）。
// 仅当 createNew 为 true 时才展开多目标；原地修改模式恒为 1。
function batchPerMeasureVariants(rules, createNew) {
    if (!createNew) return 1;
    let per = 1;
    (rules || []).forEach(r => {
        const t = Array.isArray(r.replace) ? r.replace : [r.replace];
        per *= Math.max(1, t.length);
    });
    return per;
}

// 执行批量Replace后，将之前勾选的度量值在重新渲染的模型树中重新勾选，保持左侧选中状态
function reapplyBatchChecked(prevList, rules, scopeName, createNew) {
    if (!prevList || !prevList.length) return;
    const boxes = document.querySelectorAll('.measure-cb');
    if (!boxes.length) return;
    prevList.forEach(sel => {
        let name = sel.name;
        // 原地修改且涉及名称Replace时，按相同规则推算改名后的名称再回勾
        if (!createNew && scopeName) {
            rules.forEach(r => {
                const t = Array.isArray(r.replace) ? (r.replace[0] || '') : r.replace;
                if (r.find) name = name.split(r.find).join(t);
            });
        }
        boxes.forEach(cb => {
            if (cb.dataset.tableName === sel.table && cb.dataset.measureName === name) cb.checked = true;
        });
    });
    if (typeof updateCheckedList === 'function') updateCheckedList();
    if (typeof updateBatchStatus === 'function') updateBatchStatus();
    if (typeof updateBatchStatusUI === 'function') updateBatchStatusUI();
}


// --- Tab 4: Tools ---
async function addLastRefresh() {
    if (!await nexusConfirm("This creates/updates the [Last Updated] table in the model.\nBack up before continuing.\nProceed?")) return;
    const res = await appBridge.api.add_last_refresh();
    alert(res.msg);
    if (res.success && typeof initModelView === 'function') initModelView();
}

async function updateHolidays(ev) {
    const startEl = document.getElementById('holiday-start');
    const endEl = document.getElementById('holiday-end');

    if (!startEl || !endEl) return;

    const start = startEl.value;
    const end = endEl.value;

    if (!await nexusConfirm(`Fetch holiday data for ${start}-${end} and update the table.\nContinue?`)) return;

    const btn = (ev && ev.currentTarget) || document.querySelector('[onclick="updateHolidays(event)"]');
    const orgText = btn ? btn.innerText : "";
    if (btn) { btn.disabled = true; btn.innerText = "Updating..."; }

    const res = await appBridge.api.update_holidays(start, end);

    if (btn) { btn.disabled = false; btn.innerText = orgText; }

    alert(res.msg);
    if (res.success && typeof initModelView === 'function') initModelView();
}

// --- 新增：DAX 格式化 ---

async function formatSelectedMeasures(ev) {
    const selected = []
        .concat((typeof checkedMeasures !== 'undefined') ? checkedMeasures : [])
        .concat((typeof checkedColumns !== 'undefined') ? checkedColumns : []);
    if (selected.length === 0) {
        return alert("Select measures or calculated columns in the model tree on the left");
    }

    const shortMode = document.getElementById('fmt-short-mode').checked;

    if (!await nexusConfirm(`Format ${selected.length} selected object(s) (measures/calculated columns)?\nMode: ${shortMode ? 'compact' : 'expanded'}\n\nContinue?`)) return;

    const btn = (ev && ev.currentTarget) || document.querySelector('[onclick="formatSelectedMeasures(event)"]');
    const originalText = btn ? btn.innerHTML : "";
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Processing...'; }

    const res = await appBridge.api.batch_format(selected, shortMode, false);

    if (btn) { btn.disabled = false; btn.innerHTML = originalText; }

    toast(res.msg);
    if (res.success && typeof initModelView === 'function') initModelView();
}

async function formatAllMeasures(ev) {
    const shortMode = document.getElementById('fmt-short-mode').checked;

    if (!await nexusConfirm(`Warning: this formats **all** measures and calculated columns in the model!\nThis may take a while.\n\nMode: ${shortMode ? 'compact' : 'expanded'}\n\nContinue?`)) return;

    const btn = (ev && ev.currentTarget) || document.querySelector('[onclick="formatAllMeasures(event)"]');
    const originalText = btn ? btn.innerHTML : "";
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Processing all...'; }

    const res = await appBridge.api.batch_format([], shortMode, true);

    if (btn) { btn.disabled = false; btn.innerHTML = originalText; }

    toast(res.msg);
    if (res.success && typeof initModelView === 'function') initModelView();
}


// --- 时间智能度量值：从模型树(modelData)填充Date column/度量值/存放tables选项 ---
// 直接复用左侧模型树已加载的数据，不依赖实时 TOM 连接（PBIP 模式下也能正常显示），
// 因此刷新、空列tables等问题一并解决。
//
// 度量值选择器：按「tables › 显示文件夹」分组 + 关键词搜索 + 三态分组勾选。
//   · 分组标题前的复选框是三态的，且**只作用于该组当前可见（未被搜索隐藏）的项**，
//     所以搜索状态下勾它 = 「选中本组匹配到的度量值」，不会连带勾上被隐藏的项。
//   · 搜索同时匹配 度量值名 / tables名 / 文件夹名，多个词空格分隔取交集；Esc 清空。
//   · 「全选匹配 / 清空匹配」作用于全部当前匹配项；分组折叠在搜索时临时忽略。
// 重建列tables会保留：已勾选项、搜索词、分组折叠状态（刷新模型不再丢选择）。
// items/groups 是最近一次渲染所用的结构，过滤时按它重算视图（不再回读 DOM 结构）。
const TI_MEASURE_UI = { query: '', collapsed: Object.create(null), items: [] };

function _tiEscHtml(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// 分组键：同tables + 同显示文件夹归一组；没有文件夹的就按tables名成组
function _tiMeasureGroupKey(table, folder) {
    return folder ? (table + ' › ' + folder) : table;
}

function _tiMeasureHaystack(it) {
    return (it.table + ' ' + (it.folder || '') + ' ' + it.name).toLowerCase();
}

// 搜索词 → 词元数组（空格分隔取交集）；空串 → []（= 不过滤）
function _tiMeasureTokens(query) {
    const q = String(query == null ? '' : query).trim().toLowerCase();
    return q ? q.split(/\s+/) : [];
}

// 三态：total 个可见项里有 checked 个已选
function _tiTriState(total, checked) {
    return { checked: total > 0 && checked === total, indeterminate: checked > 0 && checked < total };
}

// 纯函数：按 分组/搜索/折叠/已选 算出一次渲染或一次过滤所需要的全部视图数据。
// selected 传 null tables示只关心「可见性」，不计算三态与计数。
function _tiMeasureViewModel(items, selected, query, collapsed) {
    const toks = _tiMeasureTokens(query);
    const groups = [];
    const byKey = Object.create(null);
    const tableOrder = Object.create(null);   // tables名 → 在模型里首次出现的序号
    let tableSeen = 0;

    items.forEach(it => {
        const key = _tiMeasureGroupKey(it.table, it.folder);
        let g = byKey[key];
        if (!g) {
            g = { key: key, table: it.table, folder: it.folder, items: [] };
            byKey[key] = g;
            groups.push(g);
        }
        g.items.push(it);
        if (!(it.table in tableOrder)) tableOrder[it.table] = tableSeen++;
    });

    // 组顺序：先按tables在模型里出现的顺序；tables内「带文件夹的组」在前（文件夹名排序），
    // 该tables下没有文件夹的度量值排在最后 —— 与左侧模型树里「文件夹在tables下」的阅读顺序一致。
    groups.sort((a, b) => {
        const dt = tableOrder[a.table] - tableOrder[b.table];
        if (dt !== 0) return dt;
        const fa = a.folder ? 0 : 1, fb = b.folder ? 0 : 1;
        if (fa !== fb) return fa - fb;
        return String(a.folder).localeCompare(String(b.folder), 'zh');
    });

    const flat = [];
    let visibleCount = 0;
    let selectedCount = 0;

    // 组内按名称排序（组之间的顺序沿用模型顺序，方便对照左侧模型树）
    const out = groups.map(g => {
        g.items.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh'));
        const vis = [];
        // visibleFlags 与 g.items 一一对应，渲染/过滤时直接按下标取，避免再回读 DOM 判断
        const visibleFlags = g.items.map(it => {
            const visible = toks.every(t => _tiMeasureHaystack(it).indexOf(t) >= 0);
            const checked = !!(selected && selected.has(it.value));
            if (checked) selectedCount++;
            if (visible) vis.push(it.value);
            flat.push({ value: it.value, visible: visible, checked: checked });
            return visible;
        });
        visibleCount += vis.length;
        // 三态只按「可见项」统计：搜索时勾分组 = 选中本组匹配到的度量值
        const checkedVisible = vis.filter(v => selected && selected.has(v)).length;
        const tri = _tiTriState(vis.length, checkedVisible);
        return {
            key: g.key,
            table: g.table,
            folder: g.folder,
            collapsed: !!(collapsed && collapsed[g.key]),
            total: g.items.length,
            items: g.items,
            visible: vis.length,
            visibleFlags: visibleFlags,
            checkedVisible: checkedVisible,
            triChecked: tri.checked,
            triIndeterminate: tri.indeterminate,
            values: g.items.map(it => it.value),
        };
    });

    return { tokens: toks, groups: out, flat: flat, visibleCount: visibleCount, selectedCount: selectedCount };
}

function _populateToolSelects() {
    const dateSel = document.getElementById('ti-date-column');
    const tableSel = document.getElementById('ti-table');
    const menu = document.getElementById('tiMeasuresMenu');
    if (!dateSel || !tableSel || !menu) return;

    if (!modelData || modelData.length === 0) {
        TI_MEASURE_UI.items = [];
        dateSel.innerHTML = '<option value="">(model not loaded)</option>';
        tableSel.innerHTML = '<option value="">(model not loaded)</option>';
        menu.innerHTML = '<div class="text-muted small px-2 py-1">(refresh the model structure on the left first)</div>';
        updateMeasureButton();
        return;
    }

    const dateOpts = [];
    const tableOpts = ['<option value="">(Keep each measure’s original table)</option>'];
    const items = [];

    modelData.forEach(t => {
        tableOpts.push(`<option value="${t.name}">${t.name}</option>`);
        (t.children || []).forEach(c => {
            if (c.type === 'column') {
                const dtype = (c.dataType || c.description || '').toString().toLowerCase();
                if (dtype.includes('datetime') || dtype.includes('date')) {
                    dateOpts.push(`<option value="${t.name}.${c.name}">${t.name} › ${c.name}</option>`);
                }
            } else if (c.type === 'measure') {
                if (c.name && !c.name.startsWith('_')) {
                    items.push({
                        table: t.name,
                        folder: (c.displayFolder || '').trim(),
                        name: c.name,
                        value: t.name + '.' + c.name,
                    });
                }
            }
        });
    });

    dateSel.innerHTML = dateOpts.length
        ? dateOpts.join('')
        : '<option value="">(No date/time columns found)</option>';
    tableSel.innerHTML = tableOpts.join('');

    if (items.length === 0) {
        TI_MEASURE_UI.items = [];
        menu.innerHTML = '<div class="text-muted small px-2 py-1">(no visible measures found)</div>';
        updateMeasureButton();
        return;
    }

    // 先取旧选择（此时 DOM 还是重建前的），重建后按 value 还原
    _tiRenderMeasureMenu(items, new Set(_selectedMeasureRefs()));
    updateMeasureButton();
}

// 渲染「搜索框 + 工具栏 + 分组列tables」；组顺序沿用模型顺序，组内按名称排序
function _tiRenderMeasureMenu(items, selected) {
    const menu = document.getElementById('tiMeasuresMenu');
    if (!menu) return;

    TI_MEASURE_UI.items = items;
    if (!selected) selected = new Set();

    const vm = _tiMeasureViewModel(items, selected, TI_MEASURE_UI.query, TI_MEASURE_UI.collapsed);
    const searching = vm.tokens.length > 0;

    let html = ''
        + '<div class="ti-mm-search">'
        + '  <div class="input-group input-group-sm">'
        + '    <span class="input-group-text"><i class="bi bi-search"></i></span>'
        + '    <input type="text" class="form-control" id="tiMeasureSearch" placeholder="Search measures / tables / folders"'
        + '           autocomplete="off" spellcheck="false" oninput="tiFilterMeasureMenu(this.value)"'
        + '           onkeydown="tiMeasureSearchKey(event)">'
        + '    <button type="button" class="btn btn-outline-secondary' + (searching ? '' : ' d-none') + '" id="tiMeasureSearchClear"'
        + '            tabindex="-1" title="Clear search" onclick="tiClearMeasureSearch()"><i class="bi bi-x-lg"></i></button>'
        + '  </div>'
        + '</div>'
        + '<div class="ti-mm-bar">'
        + '  <span class="ti-mm-count" id="tiMeasureCount"></span>'
        + '  <span class="ti-mm-actions">'
        + '    <button type="button" class="ti-mm-link" onclick="tiSelectAllMatched(true)">Select all matches</button>'
        + '    <button type="button" class="ti-mm-link" onclick="tiSelectAllMatched(false)">Clear matches</button>'
        + '  </span>'
        + '</div>'
        + '<div class="ti-mm-list' + (searching ? ' ti-mm-searching' : '') + '" id="tiMeasureList">';

    let n = 0;
    vm.groups.forEach((g, gi) => {
        const gk = 'g' + gi;
        html += '<div class="ti-mm-group' + (g.collapsed ? ' ti-mm-collapsed' : '') + (g.visible ? '' : ' d-none') + '"'
            + ' data-group="' + gk + '" data-gkey="' + _tiEscHtml(g.key) + '">'
            + '<div class="ti-mm-group-head">'
            + '  <input class="form-check-input ti-mm-group-cb" type="checkbox" data-group="' + gk + '"'
            + '         title="Select the measures matched in this group" aria-label="Select ' + _tiEscHtml(g.key) + ' measures of '
            + '         onclick="tiToggleGroupCheckbox(this)">'
            + '  <span class="ti-mm-group-name" onclick="tiToggleGroupCollapse(\'' + gk + '\')">'
            + '    <i class="bi bi-chevron-right ti-mm-caret"></i>'
            + '    <span class="ti-mm-table">' + _tiEscHtml(g.table) + '</span>'
            + (g.folder ? '<span class="ti-mm-folder">› ' + _tiEscHtml(g.folder) + '</span>' : '')
            + '  </span>'
            + '  <span class="ti-mm-badge" data-group="' + gk + '">' + g.checkedVisible + '/' + g.visible + '</span>'
            + '</div>'
            + '<div class="ti-mm-items">';
        g.items.forEach((it, ii) => {
            const id = 'ti-meas-' + (n++);
            const checked = selected.has(it.value) ? ' checked' : '';
            const vis = g.visibleFlags[ii] !== false;
            html += '<label class="ti-mm-item' + (vis ? '' : ' d-none') + '"'
                + ' data-value="' + _tiEscHtml(it.value) + '">'
                + '<input class="form-check-input ti-measure-cb" type="checkbox" value="' + _tiEscHtml(it.value) + '"'
                + '       id="' + id + '"' + checked + ' onchange="updateMeasureButton()">'
                + '<span class="ti-mm-item-name" title="' + _tiEscHtml(it.table + ' › ' + it.name) + '">' + _tiEscHtml(it.name) + '</span>'
                + '</label>';
        });
        html += '</div></div>';
    });

    html += '</div>';
    html += '<div class="ti-mm-empty' + (vm.visibleCount ? ' d-none' : '') + '" id="tiMeasureEmpty">No matching measures</div>';
    menu.innerHTML = html;

    // 三态没法写成 HTML 属性，渲染后补一次
    const list = document.getElementById('tiMeasureList');
    if (list) {
        Array.from(list.querySelectorAll('.ti-mm-group')).forEach((gEl, gi) => {
            const gcb = gEl.querySelector('.ti-mm-group-cb');
            if (gcb) gcb.indeterminate = !!(vm.groups[gi] && vm.groups[gi].triIndeterminate);
        });
    }
    const inp = document.getElementById('tiMeasureSearch');
    if (inp) inp.value = TI_MEASURE_UI.query || '';
    _tiSyncGroupStates();
    _tiUpdateCounts();
}

// 当前可见（未被搜索过滤掉）的度量值条目
function _tiMatchedItems() {
    const list = document.getElementById('tiMeasureList');
    if (!list) return [];
    return Array.from(list.querySelectorAll('.ti-mm-item')).filter(el => !el.classList.contains('d-none'));
}

// 搜索：多词取交集；分组整组无命中则隐藏；命中数为 0 时出空态。
// 已选状态以 DOM 为准（复选框就是唯一真相源），这里只重算「哪些项可见」。
function tiFilterMeasureMenu(raw) {
    const list = document.getElementById('tiMeasureList');
    if (!list) return;
    TI_MEASURE_UI.query = String(raw == null ? '' : raw).trim();
    if (!TI_MEASURE_UI.items.length) return;   // 列tables还没建（模型未加载）

    const vm = _tiMeasureViewModel(
        TI_MEASURE_UI.items,
        new Set(_selectedMeasureRefs()),
        TI_MEASURE_UI.query,
        TI_MEASURE_UI.collapsed
    );
    const searching = vm.tokens.length > 0;
    list.classList.toggle('ti-mm-searching', searching);

    // 按 value 定位条目元素（同名度量值在不同tables下不冲突：value 已带tables名前缀）
    const flagByValue = new Map();
    vm.flat.forEach(f => flagByValue.set(f.value, f.visible));
    list.querySelectorAll('.ti-mm-item').forEach(el => {
        const cb = el.querySelector('.ti-measure-cb');
        const key = cb ? cb.value : '';
        const vis = flagByValue.has(key) ? flagByValue.get(key) : true;
        el.classList.toggle('d-none', !vis);
    });
    // 分组元素与 vm.groups 同序，直接按序应用
    Array.from(list.querySelectorAll('.ti-mm-group')).forEach((gEl, gi) => {
        const g = vm.groups[gi];
        gEl.classList.toggle('d-none', !!g && g.visible === 0);
    });

    const empty = document.getElementById('tiMeasureEmpty');
    if (empty) empty.classList.toggle('d-none', vm.visibleCount > 0);
    const clear = document.getElementById('tiMeasureSearchClear');
    if (clear) clear.classList.toggle('d-none', !searching);

    _tiSyncGroupStates();
    _tiUpdateCounts();
}

function tiClearMeasureSearch() {
    const inp = document.getElementById('tiMeasureSearch');
    if (inp) inp.value = '';
    tiFilterMeasureMenu('');
    if (inp) inp.focus();
}

// 搜索框键盘：Esc 清空搜索（有词时不让事件冒泡去关下拉），Enter 全选匹配（有词时）
function tiMeasureSearchKey(e) {
    const val = (e && e.target && e.target.value) || '';
    if (e.key === 'Escape' && val) {
        e.preventDefault();
        e.stopPropagation();
        tiClearMeasureSearch();
    } else if (e.key === 'Enter' && val) {
        e.preventDefault();
        e.stopPropagation();
        tiSelectAllMatched(true);
    }
}

// 分组复选框：只勾/取消该组当前可见的项
function tiToggleGroupCheckbox(cb) {
    const list = document.getElementById('tiMeasureList');
    if (!list || !cb) return;
    const gEl = list.querySelector('.ti-mm-group[data-group="' + cb.getAttribute('data-group') + '"]');
    if (!gEl) return;
    const on = !!cb.checked;
    gEl.querySelectorAll('.ti-mm-item').forEach(itEl => {
        if (itEl.classList.contains('d-none')) return;
        const c = itEl.querySelector('.ti-measure-cb');
        if (c) c.checked = on;
    });
    updateMeasureButton();
}

// 折叠 / 展开某个分组（搜索态下 CSS 会强制展开，折叠只影响空搜索时）
function tiToggleGroupCollapse(gk) {
    const list = document.getElementById('tiMeasureList');
    if (!list) return;
    const gEl = list.querySelector('.ti-mm-group[data-group="' + gk + '"]');
    if (!gEl) return;
    const key = gEl.getAttribute('data-gkey') || gk;
    if (gEl.classList.toggle('ti-mm-collapsed')) TI_MEASURE_UI.collapsed[key] = true;
    else delete TI_MEASURE_UI.collapsed[key];
}

// 全选 / 清空「当前匹配到的」度量值
function tiSelectAllMatched(on) {
    _tiMatchedItems().forEach(itEl => {
        const c = itEl.querySelector('.ti-measure-cb');
        if (c) c.checked = !!on;
    });
    updateMeasureButton();
}

// 同步分组三态 + 组徽章（按当前可见项计算，所以搜索时也能反映「本组匹配项的选中情况」）
function _tiSyncGroupStates() {
    const list = document.getElementById('tiMeasureList');
    if (!list) return;
    list.querySelectorAll('.ti-mm-group').forEach(gEl => {
        const vis = Array.from(gEl.querySelectorAll('.ti-mm-item')).filter(el => !el.classList.contains('d-none'));
        const checked = vis.filter(el => {
            const c = el.querySelector('.ti-measure-cb');
            return c && c.checked;
        }).length;

        const tri = _tiTriState(vis.length, checked);
        const gcb = gEl.querySelector('.ti-mm-group-cb');
        if (gcb) {
            gcb.checked = tri.checked;
            gcb.indeterminate = tri.indeterminate;
        }
        const badge = gEl.querySelector('.ti-mm-badge');
        if (badge) {
            badge.textContent = checked + '/' + vis.length;
            badge.classList.toggle('ti-mm-badge-on', checked > 0);
        }
    });
}

function _tiUpdateCounts() {
    const el = document.getElementById('tiMeasureCount');
    if (!el) return;
    const all = document.querySelectorAll('.ti-measure-cb').length;
    const sel = document.querySelectorAll('.ti-measure-cb:checked').length;
    if (TI_MEASURE_UI.query) {
        el.textContent = 'Selected ' + sel + ' · match ' + _tiMatchedItems().length + '/' + all;
    } else {
        el.textContent = 'Selected ' + sel + ' / Total ' + all;
    }
}

function updateMeasureButton() {
    const btn = document.getElementById('tiMeasuresBtn');
    if (!btn) return;
    const cbs = document.querySelectorAll('.ti-measure-cb:checked');
    if (cbs.length === 0) {
        btn.textContent = 'Selected 0 measures';
    } else if (cbs.length <= 2) {
        // value 形如「tables.度量值」：取第一个点之后的部分（度量值名自己可能带点）
        btn.textContent = 'Selected: ' + Array.from(cbs).map(c => _tiMeasureNameOf(c.value)).join('、');
    } else {
        btn.textContent = `Selected ${cbs.length} measures`;
    }
    _tiSyncGroupStates();
    _tiUpdateCounts();
}

// 「tables.度量值」→ 度量值名（按第一个点切，避免名称自带点时被截断）
function _tiMeasureNameOf(value) {
    const s = String(value == null ? '' : value);
    const i = s.indexOf('.');
    return i >= 0 ? s.slice(i + 1) : s;
}

function _selectedMeasureRefs() {
    return Array.from(document.querySelectorAll('.ti-measure-cb:checked')).map(c => c.value);
}

// 刷新按钮：重新加载模型树（会同步刷新左侧结构 + 本卡选项）
async function loadModelToolData() {
    try {
        if (typeof initModelView === 'function') {
            await initModelView();
        } else {
            _populateToolSelects();
        }
    } catch (e) {
        console.warn("Error refreshing model tools data:", e);
    }
}

// 读取分组复选框，返回选中的分组名数组（空数组=全部）
function _selectedGroups(className) {
    const boxes = document.querySelectorAll('.' + className + ':checked');
    return Array.from(boxes).map(b => b.value);
}

// --- 生成日期tables（仅建tables） ---
async function generateDateTable(ev) {
    const startEl = document.getElementById('date-start-year');
    const endEl = document.getElementById('date-end-year');
    if (!startEl) return;
    const start = startEl.value;
    const end = endEl.value;
    if (!start) return alert("Enter the start year");

    if (!await nexusConfirm(`This creates/overwrites the 'Date' table.\n\nRange: ${start} - ${end ? end : 'present'}\n\nContinue?`)) return;

    const btn = (ev && ev.currentTarget) || document.querySelector('[onclick="generateDateTable(event)"]');
    const originalText = btn ? btn.innerHTML : "";
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Generating...'; }

    const res = await appBridge.api.create_date_table(start, end);

    if (btn) { btn.disabled = false; btn.innerHTML = originalText; }

    if (res && res.success) {
        alert("Date table created!\n" + (res.msg || ""));
        if (typeof initModelView === 'function') initModelView();
    } else {
        alert("Operation failed: " + (res && res.msg ? res.msg : "Unknown error"));
    }
}

// --- 生成时间智能度量值（选度量值 + 选Date column + 选存放tables + 选项） ---
async function generateTimeIntelligence(ev) {
    const measures = _selectedMeasureRefs();
    if (measures.length === 0) return alert("Select at least one item in the Measures dropdown first.");

    const colSel = document.getElementById('ti-date-column');
    const dateColumn = colSel ? colSel.value : "";
    if (!dateColumn) return alert("Select a date column first (if empty, connect or create a model with a date column).");

    const tableSel = document.getElementById('ti-table');
    const targetTable = tableSel ? tableSel.value : "";

    const groups = _selectedGroups('ti-group');

    if (!await nexusConfirm(`Generate time intelligence variants for ${measures.length} measures?\nDate column: ${dateColumn}\nTarget table: ${targetTable || '(Keep each measure’s original table)'}\n\nContinue?`)) return;

    const btn = (ev && ev.currentTarget) || document.querySelector('[onclick="generateTimeIntelligence(event)"]');
    const originalText = btn ? btn.innerHTML : "";
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Generating...'; }

    const res = await appBridge.api.generate_time_intelligence(
        measures, dateColumn, groups, "Time Intelligence", targetTable
    );

    btn.disabled = false;
    btn.innerHTML = originalText;

    if (res && res.success) {
        alert("Operation complete!\n" + (res.msg || ""));
        if (typeof initModelView === 'function') initModelView();
    } else {
        alert("Operation failed: " + (res && res.msg ? res.msg : "Unknown error"));
    }
}

// 模型工具面板加载时自动拉取度量值与Date column
window.addEventListener('appBridgeready', function () {
    loadModelToolData();
    initDaxEditorSettings();
});

window.switchLineageTargetNative = function (tableName, measureName) {
    // 早退仅用于「同一目标重复点击」；若正处于「全部度量值」/多选模式，
    // 点击节点应退出这些模式并聚焦到该度量值，不能无响应（2026-12-26）。
    const sameTarget = activeNode && activeNode.type === 'measure'
        && activeNode.table === tableName && activeNode.name === measureName;
    if (sameTarget && !lineageShowAll
        && !(typeof treeSelection !== 'undefined' && treeSelection.filter(s => s.type === 'measure').length >= 2)) {
        return;
    }

    let foundItem = null;
    for (let t of modelData) {
        if (t.name === tableName) {
            for (let c of t.children) {
                if (c.type === 'measure' && c.name === measureName) {
                    foundItem = c;
                    break;
                }
            }
        }
        if (foundItem) break;
    }

    if (!foundItem) return alert(`Measure not found: [${measureName}]`);

    // 点击血缘节点 = 明确查看该度量值血缘：强制退出「全部度量值」与「多选」残留，
    // 否则 mode 判定优先 all/multi，高亮焦点不会随点击切换。
    lineageShowAll = false;
    document.querySelectorAll('.measure-cb:checked, .column-cb:checked').forEach(cb => { cb.checked = false; });
    if (typeof updateCheckedList === 'function') updateCheckedList();
    // treeSelection 也必须对齐到该度量值：handleLineageTab 的 mode 判定里
    // multi/singleFromSel 优先于 activeNode，不同步的话「已选中 A 时点击图中
    // 另一个度量值节点 B」仍会画 A 的血缘（看似没反应）（2026-12-26）。
    treeSelection = [{ table: tableName, name: measureName, type: 'measure' }];

    activeNode = { ...foundItem, table: tableName };

    document.querySelectorAll('.tree-item, .tree-toggler').forEach(el => {
        el.classList.remove('active');
        el.style.backgroundColor = '';
        el.style.color = '';
    });

    const targetLi = document.querySelector(`.tree-item[data-table="${tableName}"][data-name="${measureName}"]`);
    if (targetLi) {
        const childrenContainer = targetLi.closest('.tree-children');
        if (childrenContainer && childrenContainer.classList.contains('d-none')) {
            childrenContainer.classList.remove('d-none');
            const header = childrenContainer.previousElementSibling;
            if (header) {
                const icon = header.querySelector('.bi-caret-down-fill');
                if (icon) icon.style.transform = 'rotate(0deg)';
            }
        }
        targetLi.classList.add('active');
        targetLi.scrollIntoView({ behavior: "smooth", block: "center" });
    }

    if (typeof renderOverview === 'function') {
        renderOverview(activeNode);
    }

    handleLineageTab();
};

/**
 * 把血缘中心切到列或表（点击血缘图上的列/表节点时调用）。
 * 与 switchLineageTargetNative 的区别：不要求节点是度量值，也不需要打开编辑页。
 */
window.switchLineageCenterNative = function (target) {
    if (!target || !target.name) return;
    const type = target.type === 'table' ? 'table' : 'column';
    const tableName = target.table || target.name;
    // 同上：同节点重复点击才早退；「全部度量值」/多选模式下点击应切换中心（2026-12-26）。
    const sameTarget = activeNode && activeNode.type === type
        && activeNode.table === tableName && activeNode.name === target.name;
    if (sameTarget && !lineageShowAll
        && !(typeof treeSelection !== 'undefined' && treeSelection.filter(s => s.type === 'measure').length >= 2)) {
        return;
    }
    // 明确的单点血缘：退出「全部」与批量勾选，避免 mode 判定被覆盖。
    lineageShowAll = false;
    document.querySelectorAll('.measure-cb:checked, .column-cb:checked').forEach(cb => { cb.checked = false; });
    if (typeof updateCheckedList === 'function') updateCheckedList();
    // 清空 Ctrl/Shift 多选：handleLineageTab 里 multi（>=2 个选中度量值）优先于
    // activeNode，不同步的话「多选后点击图上的列/表节点」仍画多选并集（2026-12-26）。
    treeSelection = [];

    activeNode = type === 'table'
        ? { type: 'table', name: target.name, table: target.name }
        : { type: 'column', name: target.name, table: tableName };

    // 在模型树里定位并高亮对应节点（表用表头，列用列项）。
    document.querySelectorAll('.tree-item, .tree-toggler').forEach(el => {
        el.classList.remove('active');
        el.style.backgroundColor = '';
        el.style.color = '';
    });
    const sel = type === 'table'
        ? `.tree-toggler[data-table="${tableName}"]`
        : `.tree-item[data-table="${tableName}"][data-name="${target.name}"]`;
    let targetEl = null;
    try { targetEl = document.querySelector(sel); } catch (_) { targetEl = null; }
    if (targetEl) {
        const childrenContainer = targetEl.closest('.tree-children');
        if (childrenContainer && childrenContainer.classList.contains('d-none')) {
            childrenContainer.classList.remove('d-none');
            const header = childrenContainer.previousElementSibling;
            const icon = header && header.querySelector('.bi-caret-down-fill');
            if (icon) icon.style.transform = 'rotate(0deg)';
        }
        targetEl.classList.add('active');
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    if (typeof renderOverview === 'function') renderOverview(activeNode);
    handleLineageTab();
};

window.exportLineageSVG = async function () {
    const svgNode = document.querySelector('#mermaid-container svg');
    if (!svgNode) return alert("No chart to export");

    const res = await appBridge.api.select_save_path("svg");
    if (!res || !res.success) return;

    const clonedSvg = svgNode.cloneNode(true);
    clonedSvg.style.transform = '';
    clonedSvg.style.width = '100%';
    clonedSvg.style.height = '100%';
    if (!clonedSvg.getAttribute('xmlns')) {
        clonedSvg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    }

    const svgData = new XMLSerializer().serializeToString(clonedSvg);

    const saveRes = await appBridge.api.save_text_file(svgData, res.path);
    if (saveRes.success) {
        toast("SVG exported to: " + res.path);
    } else {
        alert("Export failed: " + saveRes.msg);
    }
};

// ================= 模型视图快捷键 =================
// Alt+1：新建度量值；Ctrl/Cmd+S：编辑（或新建）度量值时保存。
// 仅在「模型视图」页面（page-model 可见）内生效，避免影响其它页面或误触发浏览器保存。
let _mvShortcutsBound = false;

function onModelViewKeydown(e) {
    const page = document.getElementById('page-model');
    if (!page || page.classList.contains('d-none')) return; // 仅在模型视图页面内生效

    // ESC：新增度量值tables单打开时退出（还原，不保存）。补全菜单/函数提示卡的 ESC 已在
    // handleDaxKeydown 中消费并阻止冒泡，故此处只在「无浮层」时退出tables单。
    if (e.key === 'Escape') {
        const nf = document.getElementById('new-measure-form');
        if (nf && !nf.classList.contains('d-none')) {
            e.preventDefault();
            cancelNewMeasure();
            return;
        }
        // 概览编辑模式（双击度量值/列/文件夹进入，或点「编辑」按钮进入）：Esc 退出编辑并还原（不保存）。
        // 仅当无 DAX 补全菜单/函数提示卡浮层时触发（菜单的 Esc 已在 handleDaxKeydown 消费并阻止冒泡）。
        if (isOverviewEditMode) {
            e.preventDefault();
            hideDaxMenu();
            if (typeof hideFnHint === 'function') hideFnHint();
            toggleOverviewEdit(false);
        }
        return;
    }

    // Ctrl/Cmd + S：编辑度量值时保存（新建tables单打开时也支持）
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
        if (isOverviewEditMode) {
            e.preventDefault();
            hideDaxMenu();
            saveOverviewEdit();
            return;
        }
        const nf = document.getElementById('new-measure-form');
        if (nf && !nf.classList.contains('d-none')) {
            e.preventDefault();
            hideDaxMenu();
            submitNewMeasure();
        }
        return;
    }

    // Alt + 1：新增度量值
    if (e.altKey && (e.key === '1' || e.code === 'Digit1')) {
        e.preventDefault();
        startNewMeasure();
    }
}

function bindModelViewShortcuts() {
    if (_mvShortcutsBound) return;
    _mvShortcutsBound = true;
    document.addEventListener('keydown', onModelViewKeydown);
}

// 页面Ready即注册（模型视图相关函数均为全局，调用时早已定义）
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindModelViewShortcuts);
} else {
    bindModelViewShortcuts();
}

// 主题切换后按新配色重绘血缘图：
// Mermaid 的节点填充色是内联在 SVG 里的，CSS 覆盖不到，必须用新 themeVariables 重新 render。
let _lineageThemeTimer = null;
document.addEventListener('themechange', function () {
    // HTML 预览 iframe 是独立 document，需要随主题重新渲染背景。
    var htmlFrame = document.getElementById('html-measure-preview');
    if (htmlFrame && htmlFrame.srcdoc) {
        var prevSrc = htmlFrame.srcdoc;
        htmlFrame.srcdoc = '';
        setTimeout(function () { htmlFrame.srcdoc = prevSrc; }, 0);
    }
    if (!_lastLineageRender) return;
    if (_lineageThemeTimer) clearTimeout(_lineageThemeTimer);
    _lineageThemeTimer = setTimeout(async function () {
        _lineageThemeTimer = null;
        var last = _lastLineageRender;
        if (!last) return;
        // 先让 mermaid 用新主题重新 initialize，再原地重绘
        _mermaidThemeKey = '';
        try {
            await renderLineageResult(last.res, last.container, last.opts || {});
        } catch (e) {
            if (window.console) console.warn('[lineage] re-render after theme change failed:', e);
        }
    }, 150);
});