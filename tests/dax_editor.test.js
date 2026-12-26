/* DAX 编辑器补全 / 快捷键回归测试（2026-12-27 夜检）
 *
 * 修复的真实缺陷：
 * ① _daxScanText 闭合字符串字面量时 push 了第二个区间，而开引号时的占位区间
 *    {end:-1} 在末尾被统一补成 end=n → 第一个字符串之后的全部文本都被判成
 *    「字符串内部」，VAR 提取丢弃其后的所有 VAR 声明（补全候选丢失）；
 * ② _daxScanText 不识别 DAX 的 `--` 行注释 → 注释里的 VAR 被当成真实声明；
 * ③ 帮助页登记的 Ctrl+Shift+F「Format DAX」被查找面板的 Ctrl+F 分支吞掉，
 *    Ctrl+Space 触发补全也未实现。
 *
 * 运行：node --test tests/dax_editor.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const FRONTEND = path.join(__dirname, '..', 'frontend');
const modelFuncs = fs.readFileSync(path.join(FRONTEND, 'js', 'model_funcs.js'), 'utf8');

function runVm(code, sandbox) {
  const ctx = { console, Array, Object, String, Number, Boolean, JSON, Set, Map, RegExp, Math, Promise, ...sandbox };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return ctx;
}

function loadVarExtractor() {
  const start = modelFuncs.indexOf('function _daxBuildLineIndex');
  const end = modelFuncs.indexOf('// ============ 保存前结构语法校验');
  assert.ok(start > 0 && end > start, '无法定位 _daxBuildLineIndex..校验 区间');
  const api = runVm(
    modelFuncs.slice(start, end) + '\n;globalThis.__api = { _daxExtractVars, _daxScanText };',
    {}
  ).__api;
  // vm 里返回的是沙箱 Realm 的数组，deepStrictEqual 比原型会失败 → 统一拷回宿主数组
  return {
    _daxScanText: (t, s) => JSON.parse(JSON.stringify(api._daxScanText(t, s))),
    _daxExtractVars: (t, c) => Array.from(api._daxExtractVars(t, c), (v) => ({ name: v.name, desc: v.desc })),
  };
}

test('字符串字面量之后的 VAR 声明仍能被提取（补全候选不丢）', () => {
  const api = loadVarExtractor();
  const expr = 'VAR a = "hello"\nVAR b = a & "x"\nVAR c = 1\nRETURN c';
  const names = api._daxExtractVars(expr, expr.length).map((v) => v.name);
  assert.deepStrictEqual(names, ['a', 'b', 'c']);
});

test('字符串区间正确闭合：不覆盖后续文本', () => {
  const api = loadVarExtractor();
  const text = 'VAR a = "hello"\nVAR b = 1';
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  const scan = api._daxScanText(text, starts);
  assert.strictEqual(scan.strings.length, 1, '一个字符串字面量只应产生一个区间');
  assert.strictEqual(scan.strings[0].start, text.indexOf('hello'));
  assert.strictEqual(scan.strings[0].end, text.indexOf('hello') + 'hello'.length);
});

test('字符串内 "" 转义与未闭合字符串的区间仍正确', () => {
  const api = loadVarExtractor();
  const e1 = 'VAR a = "he said ""x"" ok"\nVAR b = 1\nRETURN b';
  assert.deepStrictEqual(api._daxExtractVars(e1, e1.length).map((v) => v.name), ['a', 'b']);
  // 未闭合字符串：延伸到结尾，其后的 "VAR" 不算声明
  const e2 = 'VAR a = 1\nVAR b = "unclosed VAR c = 2';
  assert.deepStrictEqual(api._daxExtractVars(e2, e2.length).map((v) => v.name), ['a', 'b']);
});

test('-- 行注释里的 VAR 不算声明；注释可作为 VAR 说明', () => {
  const api = loadVarExtractor();
  const expr = '-- VAR hidden = 1\nVAR real = 2 // 说明\nRETURN real';
  const vars = api._daxExtractVars(expr, expr.length);
  assert.deepStrictEqual(vars.map((v) => v.name), ['real']);
  assert.strictEqual(vars[0].desc, '说明');
});

test('Ctrl+Shift+F / Ctrl+Space 分支位于查找面板 Ctrl+F 之前', () => {
  const keyStart = modelFuncs.indexOf('function handleDaxKeydown(e)');
  assert.ok(keyStart > 0);
  const body = modelFuncs.slice(keyStart, keyStart + 4000);
  const iFormat = body.indexOf("e.shiftKey && (e.key === 'f' || e.key === 'F')");
  const iSpace = body.indexOf("e.key === ' ' || e.code === 'Space'");
  const iFind = body.indexOf('isFindReplaceOpen()');
  assert.ok(iFormat > 0, '缺少 Ctrl+Shift+F 格式化分支');
  assert.ok(iSpace > 0, '缺少 Ctrl+Space 补全分支');
  assert.ok(iFormat < iFind, 'Ctrl+Shift+F 必须在查找分支之前，否则被 Ctrl+F 吞掉');
  assert.ok(iSpace < iFind, 'Ctrl+Space 必须在查找分支之前');
  assert.ok(body.includes('formatDaxEditorInPlace(e.target)'));
});

test('formatDaxEditorInPlace 成功时整段替换并刷新高亮，失败保留原文', async () => {
  const start = modelFuncs.indexOf('async function formatDaxEditorInPlace');
  const end = modelFuncs.indexOf('function handleDaxKeydown');
  assert.ok(start > 0 && end > start);
  let replaced = null;
  const ta = { value: 'SUM( 1 )', selectionStart: 8, selectionEnd: 8 };
  let failMode = false;
  const sandbox = {
    appBridge: { api: { format_dax_code: async (code) => (failMode ? { success: false, msg: 'offline' } : { success: true, data: 'SUM ( 1 )' }) } },
    replaceDaxRangeUndoable: (el, s, e, text) => { replaced = { s, e, text }; el.value = text; },
    toast: (m) => { sandbox._toast = m; },
  };
  const api = runVm(modelFuncs.slice(start, end) + '\n;globalThis.__api = { formatDaxEditorInPlace };', sandbox).__api;
  await api.formatDaxEditorInPlace(ta);
  assert.deepStrictEqual(replaced, { s: 0, e: 8, text: 'SUM ( 1 )' });
  assert.strictEqual(ta.value, 'SUM ( 1 )');
  // 失败：不替换、toast 报错
  replaced = null; failMode = true; ta.value = 'ORIGINAL';
  await api.formatDaxEditorInPlace(ta);
  assert.strictEqual(replaced, null);
  assert.strictEqual(ta.value, 'ORIGINAL');
  assert.match(String(sandbox._toast), /Format failed/);
});
