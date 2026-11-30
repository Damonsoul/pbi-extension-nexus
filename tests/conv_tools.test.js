/* 会话记录 + 工具权限（conv_tools）单测
 *
 * 覆盖：会话排序/过滤/时间格式、工具分组（两种后端形态）、已选计数、jsdom 交互。
 *
 * 运行：node --test tests/conv_tools.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function readFrontend(name) {
  return fs.readFileSync(path.join(__dirname, '..', 'frontend', name), 'utf8');
}

function loadModule() {
  const window = {};
  const sandbox = {
    window, globalThis: window, console,
    Array, Object, String, Number, Boolean, JSON, Date, Math, isFinite, isNaN, setTimeout, clearTimeout,
  };
  vm.createContext(sandbox);
  vm.runInContext(readFrontend('legacy/conv_tools.js'), sandbox);
  return window.NexusConvTools;
}

const M = loadModule();
const { _sortConversations: sortConv, _filterConversations: filterConv, _groupTools: groupTools, _countSelected: countSel, _fmtTime: fmtTime } = M;

/* ------------------------------ 会话 ------------------------------ */

test('会话：按更新时间倒序', () => {
  const out = sortConv([
    { id: 'a', title: 'A', updated_at: 100 },
    { id: 'b', title: 'B', updated_at: 300 },
    { id: 'c', title: 'C', updated_at: 200 },
  ]);
  assert.deepStrictEqual([...out.map((x) => x.id)], ['b', 'c', 'a']);
});

test('会话：缺时间排最后，不改原数组', () => {
  const input = [{ id: 'a' }, { id: 'b', updated_at: 50 }];
  const out = sortConv(input);
  assert.strictEqual(out[0].id, 'b', '有时间应排前');
  assert.strictEqual(input[0].id, 'a', '原数组不应被改');
});

test('会话：空/null 输入返回数组', () => {
  assert.strictEqual(sortConv(null).length, 0);
  assert.strictEqual(sortConv([]).length, 0);
});

test('会话：按标题过滤，大小写不敏感', () => {
  const list = [
    { id: '1', title: 'DAX 优化' },
    { id: '2', title: '模型关系' },
  ];
  assert.strictEqual(filterConv(list, 'dax').length, 1);
  assert.strictEqual(filterConv(list, 'DAX').length, 1);
  assert.strictEqual(filterConv(list, '关系').length, 1);
});

test('会话：按 id 也能过滤', () => {
  const list = [{ id: 'abc123', title: 'X' }];
  assert.strictEqual(filterConv(list, 'abc1').length, 1);
});

test('会话：空查询返回全部（已排序）', () => {
  const list = [{ id: '1', updated_at: 1 }, { id: '2', updated_at: 2 }];
  assert.strictEqual(filterConv(list, '').length, 2);
  assert.strictEqual(filterConv(list, '   ').length, 2);
  assert.strictEqual(filterConv(list, null).length, 2);
});

test('会话：无匹配返回空', () => {
  assert.strictEqual(filterConv([{ id: '1', title: 'A' }], 'zzz').length, 0);
});

test('时间格式：秒级与毫秒级都能处理，非法返回空', () => {
  assert.match(fmtTime(1732000000), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, '秒级应格式化');
  assert.match(fmtTime(1732000000000), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, '毫秒级应格式化');
  assert.strictEqual(fmtTime(0), '');
  assert.strictEqual(fmtTime(null), '');
  assert.strictEqual(fmtTime('abc'), '');
});

/* ------------------------------ 工具分组 ------------------------------ */

test('工具分组：兼容后端已分组形态 {groups:[{name,tools:[{name,doc}]}]}', () => {
  const groups = groupTools({
    success: true,
    groups: [
      { name: 'TOM 语义模型', tools: [{ name: 'execute_dax', doc: '执行 DAX 查询' }] },
      { name: 'DAX 函数库', tools: [{ name: 'install_library_package', doc: '安装函数库包' }] },
    ],
    allowed: [],
  });
  assert.strictEqual(groups.length, 2);
  assert.strictEqual(groups[0].name, 'TOM 语义模型');
  assert.strictEqual(groups[0].tools[0].description, '执行 DAX 查询', 'doc 应映射到 description');
});

test('工具分组：兼容扁平形态 {tools:[{name,description,group}]}', () => {
  const groups = groupTools({
    tools: [
      { name: 'a', description: '描述A', group: '组一' },
      { name: 'b', description: '描述B', group: '组一' },
      { name: 'c', description: '描述C', group: '组二' },
    ],
  });
  assert.strictEqual(groups.length, 2);
  const g1 = groups.filter((g) => g.name === '组一')[0];
  assert.strictEqual(g1.tools.length, 2);
});

test('工具分组：缺 group 归到「其他」', () => {
  const groups = groupTools({ tools: [{ name: 'x', description: 'd' }] });
  assert.strictEqual(groups[0].name, '其他');
});

test('工具分组：空名工具被过滤，空分组不出现', () => {
  const groups = groupTools({
    groups: [
      { name: '空组', tools: [] },
      { name: '有组', tools: [{ name: '', doc: 'x' }, { name: 'ok', doc: 'y' }] },
    ],
  });
  assert.strictEqual(groups.length, 1, '空分组应被丢弃');
  assert.strictEqual(groups[0].tools.length, 1);
  assert.strictEqual(groups[0].tools[0].name, 'ok');
});

test('工具分组：空/null 输入返回空数组', () => {
  assert.strictEqual(groupTools(null).length, 0);
  assert.strictEqual(groupTools({}).length, 0);
  assert.strictEqual(groupTools({ groups: [] }).length, 0);
});

test('已选计数：正确统计 picked / total', () => {
  const groups = [
    { name: 'g1', tools: [{ name: 'a' }, { name: 'b' }] },
    { name: 'g2', tools: [{ name: 'c' }] },
  ];
  assert.deepStrictEqual({ ...countSel(groups, ['a', 'c']) }, { picked: 2, total: 3 });
  assert.deepStrictEqual({ ...countSel(groups, []) }, { picked: 0, total: 3 });
  assert.deepStrictEqual({ ...countSel(groups, ['a', 'b', 'c']) }, { picked: 3, total: 3 });
  // 未知名字不应误算
  assert.deepStrictEqual({ ...countSel(groups, ['zzz']) }, { picked: 0, total: 3 });
});

/* ------------------------------ jsdom 交互 ------------------------------ */

function mountPage(pageId, invokeImpl) {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM(
    '<!doctype html><body>' +
      '<button class="nav-item" data-page="chat"></button>' +
      '<section id="page-conversations" class="content"></section>' +
      '<section id="page-tools" class="content"></section>' +
      '</body>',
    { url: 'http://localhost' }
  );
  const w = dom.window;
  w.confirm = () => true;
  const sandbox = {
    window: w, globalThis: w, document: w.document, console, confirm: w.confirm,
    Array, Object, String, Number, Boolean, JSON, Date, Math, isFinite, isNaN, setTimeout, clearTimeout,
  };
  sandbox.window.I18n = {
    t: (k) => ({
      'conv.pageTitle': '会话记录', 'conv.untitled': '未命名', 'conv.turns': '条消息',
      'conv.empty': '暂无会话', 'conv.nomatch': '没有匹配', 'conv.open': '打开',
      'conv.rename': '重命名', 'conv.delete': '删除', 'conv.save': '保存', 'conv.cancel': '取消',
      'conv.confirmDelete': '确定删除？',
      'tools.title': '工具权限', 'tools.empty': '暂无工具', 'tools.optional': '可选',
      'tools.toggle': '全选 / 反选', 'tools.save': '保存权限', 'tools.saved': '已保存',
      'tools.desc': '说明',
    }[k] || k),
  };
  sandbox.window.__TAURI_INTERNALS__ = { invoke: invokeImpl };
  vm.createContext(sandbox);
  vm.runInContext(readFrontend('legacy/conv_tools.js'), sandbox);
  return { w, mod: w.NexusConvTools };
}

const CONVS = [
  { id: 'c1', title: 'DAX 优化', updated_at: 300 },
  { id: 'c2', title: '关系排查', updated_at: 200 },
];

test('jsdom：会话列表渲染并倒序', async () => {
  const { w, mod } = mountPage('conversations', async (cmd) => (cmd === 'conv_list' ? CONVS : {}));
  await mod.loadConversations();
  const rows = w.document.querySelectorAll('.conv-row');
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].querySelector('.conv-title').textContent, 'DAX 优化', '最新的应在前');
});

test('jsdom：会话搜索过滤', async () => {
  const { w, mod } = mountPage('conversations', async (cmd) => (cmd === 'conv_list' ? CONVS : {}));
  await mod.loadConversations();
  const input = w.document.querySelector('#convSearch');
  input.value = '关系';
  input.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.strictEqual(w.document.querySelectorAll('.conv-row').length, 1);
});

test('jsdom：重命名进入编辑态并可保存', async () => {
  const calls = [];
  const { w, mod } = mountPage('conversations', async (cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === 'conv_list') return CONVS;
    return { success: true };
  });
  await mod.loadConversations();
  const renameBtn = w.document.querySelector('[data-conv-act="rename"]');
  renameBtn.dispatchEvent(new w.Event('click', { bubbles: true }));
  const input = w.document.querySelector('.conv-rename');
  assert.ok(input, '应出现重命名输入框');
  input.value = '新标题';
  w.document.querySelector('[data-conv-act="save"]').dispatchEvent(new w.Event('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 30));
  const renameCall = calls.find((c) => c[0] === 'conv_rename');
  assert.ok(renameCall, '应调用 conv_rename');
  assert.strictEqual(renameCall[1].title, '新标题');
});

test('jsdom：删除会先确认再调用后端', async () => {
  const calls = [];
  const { w, mod } = mountPage('conversations', async (cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === 'conv_list') return CONVS;
    return { success: true };
  });
  await mod.loadConversations();
  w.document.querySelector('[data-conv-act="delete"]').dispatchEvent(new w.Event('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(calls.some((c) => c[0] === 'conv_delete'), '应调用 conv_delete');
});

test('jsdom：取消删除时不调用后端', async () => {
  const calls = [];
  const { w, mod } = mountPage('conversations', async (cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === 'conv_list') return CONVS;
    return { success: true };
  });
  w.confirm = () => false;
  await mod.loadConversations();
  w.document.querySelector('[data-conv-act="delete"]').dispatchEvent(new w.Event('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(!calls.some((c) => c[0] === 'conv_delete'), '取消后不应删除');
});

test('jsdom：工具页渲染分组与已选状态', async () => {
  const { w, mod } = mountPage('tools', async (cmd) => {
    if (cmd === 'tool_registry_get') {
      return {
        success: true,
        groups: [
          { name: 'TOM 语义模型', tools: [{ name: 'execute_dax', doc: '执行 DAX' }] },
          { name: 'DAX 函数库', tools: [{ name: 'install_library_package', doc: '安装包' }] },
        ],
        allowed: ['execute_dax'],
      };
    }
    return { success: true };
  });
  await mod.loadTools();
  const groups = w.document.querySelectorAll('.tool-group');
  assert.strictEqual(groups.length, 2);
  const boxes = w.document.querySelectorAll('[data-tool-name]');
  assert.strictEqual(boxes.length, 2);
  assert.strictEqual(boxes[0].checked, true, 'execute_dax 应已选');
  assert.strictEqual(boxes[1].checked, false);
  assert.strictEqual(w.document.querySelector('#toolCount').textContent, '1 / 2');
});

test('jsdom：勾选后计数更新并可保存', async () => {
  const calls = [];
  const { w, mod } = mountPage('tools', async (cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === 'tool_registry_get') {
      return {
        success: true,
        groups: [{ name: 'G', tools: [{ name: 'a', doc: 'A' }, { name: 'b', doc: 'B' }] }],
        allowed: [],
      };
    }
    return { success: true };
  });
  await mod.loadTools();
  const boxes = w.document.querySelectorAll('[data-tool-name]');
  boxes[0].checked = true;
  boxes[0].dispatchEvent(new w.Event('change', { bubbles: true }));
  assert.strictEqual(w.document.querySelector('#toolCount').textContent, '1 / 2');

  w.document.querySelector('#btnToolSave').dispatchEvent(new w.Event('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 30));
  const saveCall = calls.find((c) => c[0] === 'tool_registry_save');
  assert.ok(saveCall, '应调用 tool_registry_save');
  assert.deepStrictEqual([...saveCall[1].allowed], ['a']);
});

test('jsdom：分组全选/反选', async () => {
  const { w, mod } = mountPage('tools', async (cmd) => {
    if (cmd === 'tool_registry_get') {
      return {
        success: true,
        groups: [{ name: 'G', tools: [{ name: 'a', doc: 'A' }, { name: 'b', doc: 'B' }] }],
        allowed: [],
      };
    }
    return { success: true };
  });
  await mod.loadTools();
  const toggle = w.document.querySelector('[data-tool-toggle]');
  toggle.dispatchEvent(new w.Event('click', { bubbles: true }));
  assert.strictEqual(w.document.querySelector('#toolCount').textContent, '2 / 2', '全选');
  toggle.dispatchEvent(new w.Event('click', { bubbles: true }));
  assert.strictEqual(w.document.querySelector('#toolCount').textContent, '0 / 2', '反选');
});
