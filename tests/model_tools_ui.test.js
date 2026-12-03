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

test('日期表 Quarter 列不再使用 \Q0 格式', () => {
  const tmdl = fs.readFileSync(path.join(ROOT, 'src', 'core', 'date_table_tmdl.rs'), 'utf8');
  assert.ok(!tmdl.includes('\\Q0'), 'TMDL 不应包含 \Q0 格式');
  assert.ok(tmdl.includes('" Q" & FORMAT ( __QuarterNumber, "0", "zh" )'), 'Quarter VALUES 应为 2026 Q1');
});

test('可复制弹窗与模型工具提示不暴露内部实现术语', () => {
  assert.ok(!modelFuncs.includes('已通过原生 TOM'));
  const rust = fs.readFileSync(path.join(ROOT, 'src', 'core', 'model_ops.rs'), 'utf8');
  assert.ok(!rust.includes('已通过原生 TOM'));
  assert.ok(!rust.includes('原生 .NET TOM 桥接不可用'));
});

test('HTML 编辑器深色模式覆盖源码和 diff 区', () => {
  const dark = fs.readFileSync(path.join(ROOT, 'frontend', 'css', 'theme-dark-chat.css'), 'utf8');
  assert.ok(dark.includes('html[data-bs-theme="dark"] .html-source-ta'));
  assert.ok(dark.includes('html[data-bs-theme="dark"] .html-diff'));
  const html = fs.readFileSync(path.join(ROOT, 'frontend', 'index.html'), 'utf8');
  assert.ok(!html.includes('style="background:#fff;"></iframe>'), '预览 iframe 不应写死白底');
  assert.ok(!html.includes('</iframe> class='), 'HTML 预览 iframe 标签不应畸形');
  assert.ok(html.includes('<details class="border-top bg-body"'), 'HTML 工具区不应写死白底');
});
