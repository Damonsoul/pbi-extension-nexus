/* 案例看板（dashboard）纯逻辑单测
 *
 * 覆盖：看板列表归一化、未读判定、tab 构建、默认选中下标。
 * 这些是页面行为的地基——错了会导致「tab 不出现」「红点永不消失」「点 tab 白屏」。
 *
 * 运行：node --test tests/dashboard.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/** 在最小 window 桩中加载 dashboard.js，返回模块。 */
function loadModule() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'legacy', 'dashboard.js'), 'utf8');
  const window = {};
  const sandbox = { window, globalThis: window, console, Date, Number, String, Array, Object, JSON, Infinity, isFinite };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return window.NexusDashboard;
}

const { _normalizeDashboards: normalize, _isUnread: isUnread, _buildTabs: buildTabs, _pickInitialIndex: pickInitial } = loadModule();

test('归一化：过滤无 url 的项并补齐名称', () => {
  const out = normalize([
    { id: 'a', name: '看板A', url: 'https://x/a', updated_at: '2026-11-01' },
    { id: 'b', name: '无链接' },                       // 无 url → 丢弃
    { id: 'c', url: '  https://x/c  ', updated_at: '' }, // 无 name 且有空白 url → 保留并 trim
  ]);
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0].name, '看板A');
  assert.strictEqual(out[1].url, 'https://x/c', 'url 应被 trim');
  assert.strictEqual(out[1].name, '看板 2', '缺名字时按下标生成默认名');
});

test('归一化：非数组输入返回空数组而不是抛错', () => {
  // 注意：模块在 vm 沙箱里执行，返回的数组原型来自沙箱上下文，
  // 与测试上下文的 Array 不同源，deepStrictEqual 会因原型不等而误报。
  // 这里断言「长度 + 是数组」即可，语义等价且不受上下文影响。
  for (const input of [null, undefined, {}, 'x', []]) {
    const out = normalize(input);
    assert.ok(Array.isArray(out), '应返回数组: ' + String(input));
    assert.strictEqual(out.length, 0, '应为空数组: ' + String(input));
  }
});

test('归一化：缺 id 时生成稳定兜底 id', () => {
  const out = normalize([{ url: 'https://x/1' }, { url: 'https://x/2' }]);
  assert.strictEqual(out[0].id, 'dash-0');
  assert.strictEqual(out[1].id, 'dash-1');
});

test('未读判定：无记录算未读，有记录且不早于算已读', () => {
  const item = { id: 'a', updated_at: '2026-11-20T10:00:00Z' };
  assert.strictEqual(isUnread(item, {}), true, '从没看过 → 未读');
  assert.strictEqual(isUnread(item, { a: '2026-11-20T10:00:00Z' }), false, '看过同一版本 → 已读');
  assert.strictEqual(isUnread(item, { a: '2026-11-25T00:00:00Z' }), false, '看过的更新 → 已读');
  assert.strictEqual(isUnread(item, { a: '2026-11-01T00:00:00Z' }), true, '内容比记录新 → 未读');
});

test('未读判定：无 updated_at 一律视为已读（避免永远挂红点）', () => {
  assert.strictEqual(isUnread({ id: 'a', updated_at: '' }, {}), false);
  assert.strictEqual(isUnread({ id: 'a' }, {}), false);
  assert.strictEqual(isUnread(null, {}), false);
});

test('未读判定：status 为 null/undefined 不抛错', () => {
  const item = { id: 'a', updated_at: '2026-11-20' };
  assert.strictEqual(isUnread(item, null), true);
  assert.strictEqual(isUnread(item, undefined), true);
});

test('tab 构建：domId 用下标而非 JSON id（防止 id 重复冲突）', () => {
  const tabs = buildTabs(
    [
      { id: 'same', name: 'A', url: 'https://x/a', updated_at: '2026-11-01' },
      { id: 'same', name: 'B', url: 'https://x/b', updated_at: '2026-11-02' },
    ],
    {}
  );
  assert.strictEqual(tabs.length, 2);
  assert.strictEqual(tabs[0].domId, 'dash-tab-0');
  assert.strictEqual(tabs[1].domId, 'dash-tab-1');
  assert.notStrictEqual(tabs[0].domId, tabs[1].domId, '两个 domId 必须不同');
  assert.strictEqual(tabs[0].id, 'same', '原始 id 仍保留供标记已读');
});

test('tab 构建：正确标记未读', () => {
  const tabs = buildTabs(
    [
      { id: 'a', name: 'A', url: 'https://x/a', updated_at: '2026-11-05' },
      { id: 'b', name: 'B', url: 'https://x/b', updated_at: '2026-11-01' },
    ],
    { b: '2026-11-02' }
  );
  assert.strictEqual(tabs[0].unread, true, 'a 从没看过 → 未读');
  assert.strictEqual(tabs[1].unread, false, 'b 看过的更新 → 已读');
});

test('默认选中：优先第一个未读', () => {
  const tabs = buildTabs(
    [
      { id: 'a', name: 'A', url: 'https://x/a', updated_at: '2026-11-01' },
      { id: 'b', name: 'B', url: 'https://x/b', updated_at: '2026-11-05' },
    ],
    { a: '2026-11-02' }
  );
  assert.strictEqual(pickInitial(tabs), 1, '应跳到未读的第 2 个');
});

test('默认选中：全已读时回到第一个；空列表返回 -1', () => {
  const tabs = buildTabs(
    [
      { id: 'a', name: 'A', url: 'https://x/a', updated_at: '2026-11-01' },
      { id: 'b', name: 'B', url: 'https://x/b', updated_at: '2026-11-01' },
    ],
    { a: '2026-11-02', b: '2026-11-02' }
  );
  assert.strictEqual(pickInitial(tabs), 0);
  assert.strictEqual(pickInitial([]), -1);
  assert.strictEqual(pickInitial(null), -1);
});

test('真实 dashboard.json 形态可用', () => {
  const payload = {
    intro: '这里是案例看板说明',
    dashboards: [
      { id: 'board-1', name: '门店运营', url: 'https://cdn/x/1.html', updated_at: '2026-11-20T08:00:00Z' },
      { id: 'board-2', name: '财务分析', url: 'https://cdn/x/2.html', updated_at: '2026-11-18T08:00:00Z' },
    ],
  };
  const tabs = buildTabs(payload.dashboards, { 'board-1': '2026-11-19T00:00:00Z' });
  assert.strictEqual(tabs.length, 2);
  assert.strictEqual(tabs[0].unread, true, 'board-1 有更新');
  assert.strictEqual(tabs[1].unread, true, 'board-2 从没看过');
  assert.strictEqual(pickInitial(tabs), 0);
});

test('文章列表归一化：桥接失败对象不会污染排序', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'js', 'dashboard.js'), 'utf8');
  const sandbox = { appBridge: { api: {} }, document: {}, bootstrap: { Modal: function () {} }, QRCode: function () {}, console };
  vm.createContext(sandbox);
  // 只取纯函数定义，避免执行底部的 DOM 初始化。
  vm.runInContext(src.slice(src.indexOf('function _normalizeArticles'), src.indexOf('async function initArticles')), sandbox);
  const normalizeArticles = sandbox._normalizeArticles;
  const list = normalizeArticles({ success: false, msg: 'Tauri backend not ready' });
  assert.ok(Array.isArray(list), '失败对象必须变成数组');
  assert.strictEqual(list.length, 0);
  const items = [{ title: 'a' }, { title: 'b' }];
  assert.notStrictEqual(normalizeArticles(items), items, '应返回副本，避免原地修改上游数据');
  assert.strictEqual(normalizeArticles(items).length, 2);
});


test('远端文章字段渲染时做 HTML 转义，封面 URL 只允许 http(s)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'js', 'dashboard.js'), 'utf8');
  const sandbox = { console };
  vm.createContext(sandbox);
  vm.runInContext(src.slice(src.indexOf('function escapeHtml'), src.indexOf('async function initDashboard')), sandbox);
  assert.strictEqual(sandbox.escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.strictEqual(sandbox.safeUrl('javascript:alert(1)'), '');
  assert.strictEqual(sandbox.safeUrl('//cdn.example.com/cover.png'), '//cdn.example.com/cover.png');
  assert.strictEqual(sandbox.safeUrl('https://cdn.example.com/cover.png'), 'https://cdn.example.com/cover.png');
});

test('文章列表 innerHTML 不直接插入原始 title/digest/date', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'js', 'dashboard.js'), 'utf8');
  const start = src.indexOf('function renderArticlesList(dataList)');
  const end = src.indexOf('async function refreshArticles()');
  const body = src.slice(start, end);
  assert.match(body, /escapeHtml\(article\.title\)/);
  assert.match(body, /escapeHtml\(article\.digest\)/);
  assert.match(body, /escapeHtml\(article\.date\)/);
  assert.match(body, /safeUrl\(article\.cover\)/);
});
