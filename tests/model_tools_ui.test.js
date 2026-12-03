/* 模型工具按钮 / 可复制弹窗回归测试
 *
 * 用户反馈（2026-12）：点击「生成日期表」「更新节假日表」后模型里没有新表。
 * 根因：同步 confirm() 改为 await nexusConfirm() 后，window.event 在 await 之后
 * 已被浏览器清空，随后 `const btn = event.target` 抛 ReferenceError，API 根本没被调用。
 *
 * 运行：node --test tests/model_tools_ui.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'frontend', 'index.html'), 'utf8');
const modelFuncs = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'model_funcs.js'), 'utf8');

const TOOLS = [
  'updateHolidays',
  'formatSelectedMeasures',
  'formatAllMeasures',
  'generateDateTable',
  'generateTimeIntelligence',
];

/** 截取 `async function <name>(...) { ... }` 的顶层函数体（按列 0 的收尾大括号）。 */
function functionBody(src, name) {
  const start = src.indexOf('async function ' + name + '(');
  if (start < 0) return '';
  const end = src.indexOf('\n}\n', start);
  return end < 0 ? src.slice(start) : src.slice(start, end + 3);
}

test('模型工具不再在 await 之后读取全局 event', () => {
  assert.ok(
    !modelFuncs.includes('const btn = event.target'),
    'await nexusConfirm 之后 window.event 已失效，必须用 ev.currentTarget 或按 id 查询'
  );
});

for (const fn of TOOLS) {
  test(fn + ' 接收事件并用 ev.currentTarget 取按钮', () => {
    assert.ok(
      modelFuncs.includes('async function ' + fn + '(ev)'),
      fn + ' 必须接收 ev 参数'
    );
    const body = functionBody(modelFuncs, fn);
    assert.ok(body, fn + ' 函数体必须存在');
    assert.ok(body.includes('ev && ev.currentTarget'), fn + ' 必须优先用 ev.currentTarget');
  });

  test(fn + ' 的按钮事件传入了 event', () => {
    assert.ok(
      html.includes('onclick="' + fn + '(event)"'),
      'index.html 的 ' + fn + ' 必须传 event'
    );
  });
}

test('日期表/节假日表/刷新时间成功后刷新模型树', () => {
  for (const fn of ['generateDateTable', 'updateHolidays', 'addLastRefresh']) {
    const body = functionBody(modelFuncs, fn);
    assert.ok(body, fn + ' 必须存在');
    assert.ok(body.includes('initModelView()'), fn + ' 成功后必须重新拉取模型树');
  }
});
