/* 模型树 / DAX 编辑器 / 查询构建器的拖放链路回归测试。
 *
 * 用户反馈「没法从模型结构用鼠标拖动度量值，移动度量值的文件夹，没法拖动
 * 度量值或者列到 DAX 编辑器和 DAX 查询构建器中」。这里在 VM 沙箱里直接
 * 触发各文件的 dragstart / dragover / drop handler，断言结构化 payload
 * 与后端调用，避免将来改动再次打断链路。
 *
 * 运行：node --test tests/dragdrop.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const FRONTEND = path.join(__dirname, '..', 'frontend');
const ROOT = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(FRONTEND, name), 'utf8');

/* Tauri 2 在 Windows 上默认 dragDropEnabled=true，原生拖放处理器会拦走
 * WebView2 内的 HTML5 dragstart/dragover/drop，光标显示禁止符号。
 * 必须显式关闭，页面里的模型树拖拽才能真正工作。 */
test('Tauri 配置禁用原生拖放，保留页面内 HTML5 拖放', () => {
  const conf = JSON.parse(fs.readFileSync(path.join(ROOT, 'tauri.conf.json'), 'utf8'));
  assert.strictEqual(conf.app.windows[0].dragDropEnabled, false,
    'app.windows[0].dragDropEnabled 必须为 false，否则 Tauri 原生拖放会拦截模型树拖拽');
});

function makeDataTransfer() {
  const store = Object.create(null);
  return {
    effectAllowed: '',
    dropEffect: '',
    get types() { return Object.keys(store); },
    setData(type, value) { store[type] = String(value); },
    getData(type) { return store[type] || ''; },
  };
}
function dragEvent(dataTransfer, extra = {}) {
  return { dataTransfer, preventDefault() {}, currentTarget: null, ...extra };
}
function el() {
  const listeners = Object.create(null);
  return {
    draggable: false,
    value: '',
    selectionStart: null,
    selectionEnd: null,
    classList: { add() {}, remove() {} },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    fire(type, e) {
      e.currentTarget = this;
      (listeners[type] || []).forEach((fn) => fn(e));
    },
  };
}
function runVm(code, sandbox) {
  const defaults = {
    console, Array, Object, String, Number, Boolean, JSON, Set, Map, Date,
    setTimeout, clearTimeout, Promise, RegExp, Math,
    alert() {}, toast() {}, document: { getElementById: () => null, addEventListener() {}, readyState: 'complete' },
    window: { addEventListener() {}, toast() {} },
  };
  const ctx = { ...defaults, ...sandbox };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return ctx;
}

/* ---------- model_tree.js: 度量值拖动与文件夹 drop ---------- */

test('度量值 dragstart 写入 kind/name/moveItems，允许 copyMove', () => {
  const code = read('js/model_tree.js');
  // 只取拖放相关的纯函数，避免执行整个模型页脚本。
  const slice = code.slice(code.indexOf('function attachTreeDrag'), code.indexOf('async function onTreeFolderDrop'));
  const ctx = runVm(slice + '\n;globalThis.__api = { attachMeasureDrag, attachTreeDrag };', {
    treeSelection: [],
  });
  const li = el();
  ctx.__api.attachMeasureDrag(li, 'Sales', { name: 'Total Sales', displayFolder: 'Old' });
  assert.strictEqual(li.draggable, true);
  const dt = makeDataTransfer();
  li.fire('dragstart', dragEvent(dt));
  assert.strictEqual(dt.effectAllowed, 'copyMove');
  assert.strictEqual(dt.getData('text/plain'), 'Total Sales');
  const payload = JSON.parse(dt.getData('application/json'));
  assert.deepStrictEqual(payload, {
    kind: 'measure',
    table: 'Sales',
    name: 'Total Sales',
    displayFolder: 'Old',
    moveItems: [{ table: 'Sales', name: 'Total Sales' }],
  });

  // 多选时整组拖动
  ctx.treeSelection = [
    { table: 'Sales', name: 'A' },
    { table: 'Sales', name: 'B' },
  ];
  const li2 = el();
  ctx.__api.attachMeasureDrag(li2, 'Sales', { name: 'A' });
  const dt2 = makeDataTransfer();
  li2.fire('dragstart', dragEvent(dt2));
  assert.deepStrictEqual(JSON.parse(dt2.getData('application/json')).moveItems, [
    { table: 'Sales', name: 'A' },
    { table: 'Sales', name: 'B' },
  ]);
});

test('列/表 dragstart 写入正确 payload 且只允许 copy', () => {
  const code = read('js/model_tree.js');
  const slice = code.slice(code.indexOf('function attachTreeDrag'), code.indexOf('// 度量值拖拽'));
  const ctx = runVm(slice + '\n;globalThis.__api = { attachTreeDrag };');
  const li = el();
  ctx.__api.attachTreeDrag(li, { type: 'column', table: 'Sales', name: 'Region' });
  const dt = makeDataTransfer();
  li.fire('dragstart', dragEvent(dt));
  assert.strictEqual(dt.effectAllowed, 'copy');
  assert.deepStrictEqual(JSON.parse(dt.getData('application/json')), {
    kind: 'column', table: 'Sales', name: 'Region',
  });
});

test('文件夹 drop 把 moveItems 交给 set_measures_folder', async () => {
  const code = read('js/model_tree.js');
  const slice = code.slice(code.indexOf('async function onTreeFolderDrop'), code.indexOf('// 从 modelData 查找某度量值完整数据'));
  let called = null;
  const ctx = runVm(slice + '\n;globalThis.__api = { onTreeFolderDrop };', {
    appBridge: { api: { set_measures_folder: async (items, table, folder) => {
      called = { items, table, folder };
      return { success: true };
    } } },
    expandedState: new Set(),
    initModelView: async () => {},
    toast() {},
  });
  const header = el();
  const dt = makeDataTransfer();
  dt.setData('application/json', JSON.stringify({
    kind: 'measure', table: 'Sales', name: 'M1',
    moveItems: [{ table: 'Sales', name: 'M1' }, { table: 'Other', name: 'M2' }],
  }));
  await ctx.__api.onTreeFolderDrop(dragEvent(dt), 'Sales', 'KPI', header);
  assert.ok(called, '必须调用 set_measures_folder');
  assert.deepStrictEqual(called.items, [{ table: 'Sales', name: 'M1' }], '跨表项必须被过滤');
  assert.strictEqual(called.table, 'Sales');
  assert.strictEqual(called.folder, 'KPI');
});

/* ---------- model_funcs.js: DAX 编辑器 drop ---------- */

test('buildDaxReference 把表/列/度量值 payload 转成 DAX 引用', () => {
  const code = read('js/model_funcs.js');
  const start = code.indexOf('function buildDaxReference');
  const end = code.indexOf('function insertDaxReferenceAtCaret');
  const ctx = runVm(code.slice(start, end) + '\n;globalThis.__api = { buildDaxReference };', {
    _daxQuoteIfNeeded: (s) => (/\s/.test(s) ? `'${s}'` : s),
  });
  assert.strictEqual(ctx.__api.buildDaxReference({ kind: 'table', name: 'Sales' }), 'Sales');
  assert.strictEqual(ctx.__api.buildDaxReference({ kind: 'table', name: 'Sales Data' }), "'Sales Data'");
  assert.strictEqual(ctx.__api.buildDaxReference({ kind: 'measure', name: 'Total Sales' }), '[Total Sales]');
  assert.strictEqual(ctx.__api.buildDaxReference({ kind: 'column', table: 'Sales', name: 'Region' }), 'Sales[Region]');
  assert.strictEqual(ctx.__api.buildDaxReference({ kind: 'column', table: 'Sales Data', name: 'Region' }), "'Sales Data'[Region]");
  assert.strictEqual(ctx.__api.buildDaxReference({ kind: 'unknown', name: 'x' }), '');
});

test('attachDaxDrop 在 textarea 上接受列/度量值 drop 并插入引用', () => {
  const code = read('js/model_funcs.js');
  const start = code.indexOf('function attachDaxDrop');
  const end = code.indexOf('// 初始化所有 DAX 输入框的拖放支持');
  const ta = el();
  ta.value = 'CALCULATE(';
  ta.selectionStart = ta.value.length;
  ta.selectionEnd = ta.value.length;
  let inserted = '';
  const ctx = runVm(code.slice(start, end) + '\n;globalThis.__api = { attachDaxDrop };', {
    document: { getElementById: () => ta, addEventListener() {} },
    buildDaxReference: (p) => (p.kind === 'column' ? `${p.table}[${p.name}]` : `[${p.name}]`),
    insertDaxReferenceAtCaret: (target, text) => { inserted = text; },
    hideFnHint() {},
  });
  ctx.__api.attachDaxDrop('dax-query-input');
  const dt = makeDataTransfer();
  dt.setData('application/json', JSON.stringify({ kind: 'column', table: 'Sales', name: 'Region' }));
  ta.fire('dragover', dragEvent(dt));
  ta.fire('drop', dragEvent(dt));
  assert.strictEqual(inserted, 'Sales[Region]');

  dt.setData('application/json', JSON.stringify({ kind: 'measure', table: 'Sales', name: 'Total Sales' }));
  ta.fire('drop', dragEvent(dt));
  assert.strictEqual(inserted, '[Total Sales]');
});

/* ---------- query_builder.js: QB drop zone ---------- */

test('initQueryBuilder 绑定列/度量值放置区，按 accept 过滤 payload', () => {
  const code = read('js/query_builder.js');
  const zones = {
    'qb-columns-zone': el(),
    'qb-measures-zone': el(),
  };
  const injected = code.replace(
    /\n\}\)\(\);\s*$/,
    '\n    window.qbState = function () { return "columns=" + qb.columns.map(c => c.name).join(",") + ";measures=" + qb.measures.map(m => m.name).join(","); };\n})();\n'
  );
  const ctx = runVm(injected, {
    document: {
      getElementById: (id) => zones[id] || null,
      addEventListener() {},
      readyState: 'loading',
    },
    initQueryBuilder() {},
    modelData: [],
    toast() {},
    escapeHtml: (s) => s,
    window: { toast() {} },
  });
  assert.strictEqual(typeof ctx.window.initQueryBuilder, 'function');
  ctx.window.initQueryBuilder();

  const colDt = makeDataTransfer();
  colDt.setData('application/json', JSON.stringify({ kind: 'column', table: 'Sales', name: 'Region' }));
  zones['qb-columns-zone'].fire('drop', dragEvent(colDt));
  assert.strictEqual(ctx.window.qbState(), 'columns=Region;measures=');

  // 列不能放到度量值区
  const colDt2 = makeDataTransfer();
  colDt2.setData('application/json', JSON.stringify({ kind: 'column', table: 'Sales', name: 'Region' }));
  zones['qb-measures-zone'].fire('drop', dragEvent(colDt2));
  assert.strictEqual(ctx.window.qbState(), 'columns=Region;measures=');

  const measDt = makeDataTransfer();
  measDt.setData('application/json', JSON.stringify({ kind: 'measure', table: 'Sales', name: 'Total Sales' }));
  zones['qb-measures-zone'].fire('drop', dragEvent(measDt));
  assert.strictEqual(ctx.window.qbState(), 'columns=Region;measures=Total Sales');
});
