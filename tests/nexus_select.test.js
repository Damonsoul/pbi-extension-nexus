/* 全应用可搜索下拉组件（frontend/js/nexus_select.js）测试。
 *
 * 覆盖：渐进增强原生 select、浮层搜索过滤、无匹配提示、键盘 ↑↓ / Enter / Esc、
 *       选中项 ✓、程序赋值同步、跳过 multiple / data-nx-segmented。
 *
 * 运行：node --test tests/nexus_select.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const SELECT_JS = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'nexus_select.js'), 'utf8');

const FIXTURE = `
  <label for="model">Model</label>
  <select id="model" class="form-select">
    <option value="gpt">GPT-4o</option>
    <option value="claude" selected>Claude Sonnet</option>
    <option value="qwen">Qwen Max</option>
    <option value="deepseek" disabled>DeepSeek (offline)</option>
  </select>
  <select id="multi" multiple><option value="a">A</option><option value="b">B</option></select>
  <select id="seg" data-nx-segmented><option value="1">1</option><option value="2">2</option></select>
  <select id="off" disabled><option value="x">X</option></select>
`;

function boot(extra) {
  const dom = new JSDOM(`<!doctype html><html><body>${FIXTURE}${extra || ''}</body></html>`, {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  dom.window.eval(SELECT_JS);
  return dom;
}

function key(dom, target, k) {
  const ev = new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  target.dispatchEvent(ev);
  return ev;
}

function click(dom, target) {
  target.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
}

function visibleLabels(inst) {
  return Array.from(inst.list.querySelectorAll('.nx-select-option')).map((o) =>
    o.querySelector('.nx-select-text').textContent);
}

test('enhance: 原生 select 保留在 DOM，触发器与浮层就位', () => {
  const dom = boot();
  const select = dom.window.document.getElementById('model');
  const inst = dom.window.NexusSelect.get(select);
  assert.ok(inst, '应生成增强实例');
  assert.ok(select.classList.contains('nx-select-native'), '原生 select 被视觉隐藏');
  assert.ok(inst.trigger.classList.contains('nx-select-trigger'));
  assert.strictEqual(inst.trigger.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(inst.panel.hidden, true);
  // 触发器显示当前选中项
  assert.strictEqual(inst.trigger.querySelector('.nx-select-value').textContent, 'Claude Sonnet');
  // 浮层挂在 body 上，带搜索框
  assert.strictEqual(inst.panel.parentNode, dom.window.document.body);
  assert.ok(inst.search.classList.contains('nx-select-search'));
  // 面板标题取自关联 label（打开时写入）
  inst.open();
  assert.strictEqual(inst.panel.querySelector('.nx-select-panel-title').textContent, 'Model');
  assert.strictEqual(inst.panel.querySelector('.nx-select-panel-head').hidden, false);
  inst.close();
});

test('enhance: 幂等；multiple / data-nx-segmented 不增强', () => {
  const dom = boot();
  const doc = dom.window.document;
  const select = doc.getElementById('model');
  const first = dom.window.NexusSelect.get(select);
  const again = dom.window.NexusSelect.enhance(select);
  assert.strictEqual(again, first);
  assert.strictEqual(dom.window.NexusSelect.get(doc.getElementById('multi')), null);
  assert.strictEqual(dom.window.NexusSelect.get(doc.getElementById('seg')), null);
  // 页面上只生成一个触发器（没有被重复包裹）
  assert.strictEqual(doc.querySelectorAll('#model-nx-trigger').length, 1);
});

test('open: 点击触发器打开浮层并聚焦搜索框，选中项带 ✓', () => {
  const dom = boot();
  const doc = dom.window.document;
  const inst = dom.window.NexusSelect.get(doc.getElementById('model'));
  click(dom, inst.trigger);
  assert.strictEqual(inst.isOpen(), true);
  assert.strictEqual(inst.panel.hidden, false);
  assert.strictEqual(inst.trigger.getAttribute('aria-expanded'), 'true');
  assert.strictEqual(doc.activeElement, inst.search, '打开后焦点落在搜索框');

  const selected = inst.list.querySelectorAll('.nx-select-option.is-selected');
  assert.strictEqual(selected.length, 1);
  assert.strictEqual(selected[0].getAttribute('data-value'), 'claude');
  assert.strictEqual(selected[0].querySelector('.nx-select-check').textContent, '✓');
  assert.strictEqual(selected[0].getAttribute('aria-selected'), 'true');
  // 其它项没有 ✓
  const others = Array.from(inst.list.querySelectorAll('.nx-select-option')).filter((o) => o !== selected[0]);
  others.forEach((o) => assert.strictEqual(o.querySelector('.nx-select-check').textContent, ''));
  // 高亮落在当前选中项
  assert.strictEqual(inst.getActiveIndex(), 1);
});

test('search: 输入即时过滤，大小写无关，支持按 value 匹配', () => {
  const dom = boot();
  const doc = dom.window.document;
  const inst = dom.window.NexusSelect.get(doc.getElementById('model'));
  click(dom, inst.trigger);

  inst.search.value = 'QW';
  inst.search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.deepStrictEqual(visibleLabels(inst), ['Qwen Max']);
  assert.strictEqual(inst.empty.hidden, true);

  inst.setQuery('gpt');
  assert.deepStrictEqual(visibleLabels(inst), ['GPT-4o']);
  // 也匹配 value
  inst.setQuery('deepseek');
  assert.deepStrictEqual(visibleLabels(inst), ['DeepSeek (offline)']);

  inst.setQuery('');
  assert.strictEqual(visibleLabels(inst).length, 4);
});

test('search: 无匹配项时显示提示并隐藏列表', () => {
  const dom = boot();
  const doc = dom.window.document;
  const inst = dom.window.NexusSelect.get(doc.getElementById('model'));
  click(dom, inst.trigger);
  inst.setQuery('zzzz');
  assert.strictEqual(inst.empty.hidden, false);
  assert.strictEqual(inst.empty.textContent, 'No matches');
  assert.strictEqual(inst.list.hidden, true);
  assert.strictEqual(inst.getActiveIndex(), -1);
  // 清空后恢复
  inst.setQuery('claude');
  assert.strictEqual(inst.empty.hidden, true);
  assert.strictEqual(inst.list.hidden, false);
  assert.deepStrictEqual(visibleLabels(inst), ['Claude Sonnet']);
});

test('keyboard: ↑↓ 移动高亮，Enter 确认并触发 change', () => {
  const dom = boot();
  const doc = dom.window.document;
  const select = doc.getElementById('model');
  const inst = dom.window.NexusSelect.get(select);
  const changes = [];
  select.addEventListener('change', () => changes.push(select.value));

  click(dom, inst.trigger);
  // 初始高亮在选中项 claude（index 1）
  assert.strictEqual(inst.getActiveIndex(), 1);
  key(dom, inst.search, 'ArrowDown');
  assert.strictEqual(inst.getActiveIndex(), 2);
  assert.strictEqual(inst.list.querySelectorAll('.nx-select-option')[2].classList.contains('is-active'), true);
  // 向下到末尾会跳过禁用项（deepseek 是最后一个，禁用 → 回到 0）
  key(dom, inst.search, 'ArrowDown');
  assert.strictEqual(inst.getActiveIndex(), 0);
  key(dom, inst.search, 'ArrowUp');
  assert.strictEqual(inst.getActiveIndex(), 2);

  key(dom, inst.search, 'Enter');
  assert.strictEqual(select.value, 'qwen');
  assert.deepStrictEqual(changes, ['qwen']);
  assert.strictEqual(inst.isOpen(), false, '确认后关闭浮层');
  assert.strictEqual(inst.trigger.querySelector('.nx-select-value').textContent, 'Qwen Max');
  // 再打开时 ✓ 跟着新值走
  click(dom, inst.trigger);
  const sel = inst.list.querySelector('.nx-select-option.is-selected');
  assert.strictEqual(sel.getAttribute('data-value'), 'qwen');
  assert.strictEqual(sel.querySelector('.nx-select-check').textContent, '✓');
});

test('keyboard: 搜索后 Enter 选中过滤结果里的高亮项', () => {
  const dom = boot();
  const doc = dom.window.document;
  const select = doc.getElementById('model');
  const inst = dom.window.NexusSelect.get(select);
  click(dom, inst.trigger);
  inst.setQuery('qwen');
  assert.strictEqual(inst.getActiveIndex(), 0);
  key(dom, inst.search, 'Enter');
  assert.strictEqual(select.value, 'qwen');
  assert.strictEqual(inst.isOpen(), false);
});

test('keyboard: Esc 关闭浮层并回到触发器；Tab 也关闭', () => {
  const dom = boot();
  const doc = dom.window.document;
  const inst = dom.window.NexusSelect.get(doc.getElementById('model'));
  click(dom, inst.trigger);
  key(dom, inst.search, 'Escape');
  assert.strictEqual(inst.isOpen(), false);
  assert.strictEqual(inst.panel.hidden, true);
  assert.strictEqual(doc.activeElement, inst.trigger);

  click(dom, inst.trigger);
  key(dom, inst.search, 'Tab');
  assert.strictEqual(inst.isOpen(), false);
});

test('keyboard: 触发器上 ↓ / Enter 打开，直接打字按首字符预过滤', () => {
  const dom = boot();
  const doc = dom.window.document;
  const inst = dom.window.NexusSelect.get(doc.getElementById('model'));
  key(dom, inst.trigger, 'ArrowDown');
  assert.strictEqual(inst.isOpen(), true);
  inst.close(true);

  key(dom, inst.trigger, 'q');
  assert.strictEqual(inst.isOpen(), true);
  assert.strictEqual(inst.getQuery(), 'q');
  assert.deepStrictEqual(visibleLabels(inst), ['Qwen Max']);
});

test('click: 点击选项提交；点击浮层外关闭；禁用项不可选', () => {
  const dom = boot();
  const doc = dom.window.document;
  const select = doc.getElementById('model');
  const inst = dom.window.NexusSelect.get(select);
  let changed = 0;
  select.addEventListener('change', () => changed++);

  click(dom, inst.trigger);
  // 禁用项点击无效
  const disabledRow = inst.list.querySelector('.nx-select-option[data-value="deepseek"]');
  assert.ok(disabledRow.classList.contains('is-disabled'));
  click(dom, disabledRow);
  assert.strictEqual(inst.isOpen(), true);
  assert.strictEqual(select.value, 'claude');

  // 正常项
  const qwenRow = inst.list.querySelector('.nx-select-option[data-value="qwen"]');
  click(dom, qwenRow);
  assert.strictEqual(select.value, 'qwen');
  assert.strictEqual(changed, 1);
  assert.strictEqual(inst.isOpen(), false);

  // 点击外部关闭
  click(dom, inst.trigger);
  assert.strictEqual(inst.isOpen(), true);
  doc.body.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
  assert.strictEqual(inst.isOpen(), false);
});

test('sync: 程序设置 select.value / 修改选项后触发器同步', async () => {
  const dom = boot();
  const doc = dom.window.document;
  const select = doc.getElementById('model');
  const inst = dom.window.NexusSelect.get(select);
  select.value = 'gpt';
  assert.strictEqual(inst.trigger.querySelector('.nx-select-value').textContent, 'GPT-4o');

  const opt = doc.createElement('option');
  opt.value = 'gemini';
  opt.textContent = 'Gemini Pro';
  select.appendChild(opt);
  await new Promise((r) => setTimeout(r, 0));
  inst.open();
  assert.ok(visibleLabels(inst).includes('Gemini Pro'));
});

test('disabled: 触发器禁用，open 不生效', () => {
  const dom = boot();
  const doc = dom.window.document;
  const select = doc.getElementById('off');
  const inst = dom.window.NexusSelect.get(select);
  assert.strictEqual(inst.trigger.disabled, true);
  inst.open();
  assert.strictEqual(inst.isOpen(), false);
});

test('enhanceAll: 动态插入的 select 自动增强', async () => {
  const dom = boot();
  const doc = dom.window.document;
  const s = doc.createElement('select');
  s.id = 'late';
  s.innerHTML = '<option value="a">Alpha</option><option value="b">Beta</option>';
  doc.body.appendChild(s);
  await new Promise((r) => setTimeout(r, 0));
  const inst = dom.window.NexusSelect.get(s);
  assert.ok(inst, '动态插入的 select 应被自动增强');
  assert.strictEqual(inst.trigger.querySelector('.nx-select-value').textContent, 'Alpha');
});

test('i18n: 无匹配提示 / 搜索占位走 nexusT', () => {
  const dom = new JSDOM('<!doctype html><html><body><select id="s"><option value="1">One</option></select></body></html>', {
    runScripts: 'outside-only',
  });
  dom.window.nexusT = (t) => ({ 'No matches': '无匹配项', 'Search...': '搜索...' }[t] || t);
  dom.window.eval(SELECT_JS);
  const inst = dom.window.NexusSelect.get(dom.window.document.getElementById('s'));
  assert.strictEqual(inst.empty.textContent, '无匹配项');
  assert.strictEqual(inst.search.placeholder, '搜索...');
});
