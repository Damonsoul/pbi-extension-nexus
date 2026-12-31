/* 侧边栏左下角 Power BI 连接筛选框（#port-select）宽度回归测试。
 *
 * 缺陷：NexusSelect 把原生 select 视觉隐藏后，.nx-select 包裹层在
 *       .input-group 里不命中 Bootstrap 的 flex 规则，宽度按内容收缩；
 *       未连接（空选项）时只剩占位符，下拉被压得极窄。
 * 修复：nexus-select.css 给 .input-group > .nx-select 补回 flex 规则，
 *       index.html 给 #port-select 加 data-nx-placeholder（中英都有词条）。
 *
 * 运行：node --test tests/connection_filter_width.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

test('侧边栏连接筛选框：DOM 结构保持 input-group + select + 刷新按钮', () => {
  const html = read('frontend', 'index.html');
  const dom = new JSDOM(html);
  const doc = dom.window.document;
  const select = doc.getElementById('port-select');
  assert.ok(select, '存在 #port-select');
  assert.ok(select.classList.contains('form-select'));
  const group = select.closest('.input-group');
  assert.ok(group, '#port-select 在 .input-group 内');
  assert.ok(group.classList.contains('input-group-sm'));
  assert.ok(group.querySelector('#btn-scan-ports'), '同行有刷新按钮');
  assert.strictEqual(select.getAttribute('data-nx-placeholder'), 'Not connected', '未连接占位文案');
  // 占位文案中英词条都在
  const i18n = read('frontend', 'nexus-i18n.js');
  assert.match(i18n, /"Not connected":\s*"未连接"/, '英文 → 中文词条');
  assert.match(i18n, /"未连接":\s*"Not connected"/, '中文 → 英文词条');
});

test('两种连接状态渲染：空选项走占位符，有实例时走选项文本，触发器同一结构', () => {
  const html = read('frontend', 'index.html');
  const selectJs = read('frontend', 'js', 'nexus_select.js');
  const dom = new JSDOM(html, { runScripts: 'outside-only' });
  dom.window.nexusT = (t) => t;
  dom.window.eval(selectJs);
  const doc = dom.window.document;
  const select = doc.getElementById('port-select');
  const inst = dom.window.NexusSelect.get(select);
  assert.ok(inst, '#port-select 被增强');

  // 未连接：scanPorts 后没有任何 option
  assert.strictEqual(select.options.length, 0);
  const value = inst.trigger.querySelector('.nx-select-value');
  assert.strictEqual(value.textContent, 'Not connected');
  assert.ok(inst.trigger.classList.contains('is-empty'));

  // 已连接：scanPorts 写入实例选项
  const opt = doc.createElement('option');
  opt.value = '51234';
  opt.text = 'Sales Model (51234)';
  select.add(opt);
  select.value = '51234';
  assert.strictEqual(value.textContent, 'Sales Model (51234)');
  assert.ok(!inst.trigger.classList.contains('is-empty'));

  // 两种状态共用同一个 .nx-select 包裹层与触发器（宽度规则一致）
  const wrap = select.nextElementSibling;
  assert.ok(wrap.classList.contains('nx-select'));
  assert.strictEqual(wrap.querySelectorAll('.nx-select-trigger').length, 1);
  assert.strictEqual(inst.trigger.parentNode, wrap);
});

test('宽度来源：nexus-select.css 为 input-group 包裹层补回 flex 规则，深色主题不覆盖尺寸', () => {
  const css = read('frontend', 'css', 'nexus-select.css');
  assert.match(css, /\.input-group > \.nx-select\s*\{[^}]*flex:\s*1 1 auto/);
  assert.match(css, /\.input-group > \.nx-select\s*\{[^}]*width:\s*1%/);
  assert.match(css, /\.input-group > \.nx-select\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /\.input-group > \.nx-select > \.nx-select-trigger\s*\{[^}]*flex:\s*1 1 auto/);
  assert.match(css, /\.input-group > \.nx-select > \.nx-select-trigger\s*\{[^}]*width:\s*100%/);

  // 深色主题只改颜色，不改这两条尺寸规则
  const dark = read('frontend', 'css', 'theme-dark-core.css');
  assert.ok(!/\.nx-select\s*\{/.test(dark), '深色主题不应重写 .nx-select 尺寸');
  assert.ok(!/nx-select-trigger\s*\{[^}]*width/.test(dark));

  // 侧栏折叠时整个底部区块隐藏（原有行为保持不变）
  const style = read('frontend', 'css', 'style.css');
  assert.match(style, /#sidebar\.collapsed \.sidebar-bottom\s*\{\s*display:\s*none !important/);
});
