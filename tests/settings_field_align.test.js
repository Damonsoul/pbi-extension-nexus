/* 设置页字段列对齐回归测试（Model View 下拉与同列控件不对齐）。
 *
 * 缺陷：NexusSelect 把原生 select 视觉隐藏后，.input-group 里参与布局的
 *       .nx-select 包裹层不命中 Bootstrap 的 flex 规则，「下拉 + 刷新按钮」
 *       组合按内容收缩、铺不满整组；同时各行控件行内宽度五花八门
 *       （260 / 220 / 280 / 300 / 240），左右边缘都对不齐。
 * 修复：① nexus-select.css 给 .input-group > .nx-select 补回 flex 规则，
 *          并处理 sm 等高、边角拼接与「视觉第一个」的 -1px 外边距；
 *       ② settings-ui.css 用 --nx-field-width 统一字段列宽度；
 *       ③ index.html 去掉字段行内宽度，堆叠容器标 .nx-control-stack。
 *
 * 运行：node --test tests/settings_field_align.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

test('设置页字段列：输入框/下拉不再写死行内宽度，都是 .nx-row-control 直接子元素', () => {
  const dom = new JSDOM(read('frontend', 'index.html'));
  const doc = dom.window.document;
  const directFields = [
    'cfg-profile-name', 'cfg-apibase', 'cfg-extra-body',
    'cfg-provider', 'sb-sync-kind',
    'sb-passphrase', 'sb-auto-dir', 'sb-sync-target', 'sb-sync-username',
    'sb-sync-password', 'sb-sync-token', 'sb-sync-branch', 'sb-sync-path', 'sb-sync-passphrase',
  ];
  for (const id of directFields) {
    const el = doc.getElementById(id);
    assert.ok(el, `存在 #${id}`);
    assert.ok(el.parentElement.classList.contains('nx-row-control'),
      `#${id} 是 .nx-row-control 直接子元素（统一宽度规则才能命中）`);
    assert.ok(!/width/i.test(el.getAttribute('style') || ''),
      `#${id} 不应再有行内 width/min-width（交给 --nx-field-width）`);
  }
});

test('设置页字段列：「字段+按钮」堆叠标 .nx-control-stack 且无行内宽度', () => {
  const dom = new JSDOM(read('frontend', 'index.html'));
  const doc = dom.window.document;
  // Model View 行：下拉 + 刷新按钮；API Key 行：输入 + 眼睛 + 测试连接；Pricing 行：三个 addon 输入
  for (const innerId of ['cfg-model', 'cfg-apikey', 'cfg-price-input']) {
    const inner = doc.getElementById(innerId);
    assert.ok(inner, `存在 #${innerId}`);
    const stack = inner.closest('.nx-control-stack');
    assert.ok(stack, `#${innerId} 所在堆叠有 .nx-control-stack`);
    assert.ok(stack.parentElement.classList.contains('nx-row-control'),
      `#${innerId} 堆叠是 .nx-row-control 直接子元素`);
    assert.ok(!/width/i.test(stack.getAttribute('style') || ''),
      `#${innerId} 堆叠不应有行内 width`);
  }
  // Model View 组合仍是 input-group-sm：select 在前、刷新按钮紧随其后
  const model = doc.getElementById('cfg-model');
  const group = model.closest('.input-group');
  assert.ok(group && group.classList.contains('input-group-sm'));
  assert.ok(group.querySelector('#btn-refresh-models'), '同行有刷新按钮');
  assert.strictEqual(group.firstElementChild, model, '原生 select 是组内第一个子元素');
  assert.strictEqual(group.lastElementChild.id, 'btn-refresh-models', '刷新按钮是组内最后一个子元素');
});

test('增强后包裹层位置：Provider 包裹层落在字段列，Model 包裹层落在 input-group 内', () => {
  const dom = new JSDOM(read('frontend', 'index.html'), { runScripts: 'outside-only' });
  dom.window.nexusT = (t) => t;
  dom.window.eval(read('frontend', 'js', 'nexus_select.js'));
  const doc = dom.window.document;

  const provider = doc.getElementById('cfg-provider');
  const providerInst = dom.window.NexusSelect.get(provider);
  assert.ok(providerInst, '#cfg-provider 被增强');
  const providerWrap = provider.nextElementSibling;
  assert.ok(providerWrap.classList.contains('nx-select'));
  assert.ok(providerWrap.parentElement.classList.contains('nx-row-control'),
    'Provider 包裹层是 .nx-row-control 直接子元素（统一宽度规则命中包裹层而非隐藏 select）');

  const model = doc.getElementById('cfg-model');
  const modelInst = dom.window.NexusSelect.get(model);
  assert.ok(modelInst, '#cfg-model 被增强');
  const modelWrap = model.nextElementSibling;
  assert.ok(modelWrap.classList.contains('nx-select'));
  const group = modelWrap.parentElement;
  assert.ok(group.classList.contains('input-group'), 'Model 包裹层在 .input-group 内');
  // 包裹层永远紧跟隐藏的原生 select → 永远不是 :first-child，
  // 「视觉第一个」必须靠 .nx-select-native:first-child + .nx-select 判定
  assert.strictEqual(group.firstElementChild, model);
  assert.ok(model.classList.contains('nx-select-native'));
  assert.notStrictEqual(group.firstElementChild, modelWrap);
  assert.strictEqual(modelInst.trigger.parentNode, modelWrap);
});

test('宽度来源：settings-ui.css 统一字段列宽，nexus-select.css 补回 input-group flex', () => {
  const settings = read('frontend', 'css', 'settings-ui.css');
  assert.match(settings, /--nx-field-width:\s*300px/, '字段列统一宽度变量');
  assert.match(settings,
    /#page-settings \.nx-row-control > \.form-control,\s*#page-settings \.nx-row-control > \.nx-select,\s*#page-settings \.nx-row-control > \.nx-control-stack\s*\{[^}]*width:\s*var\(--nx-field-width\)[^}]*max-width:\s*100%/s,
    '三类字段控件共用统一宽度（含增强下拉包裹层与堆叠）');

  const css = read('frontend', 'css', 'nexus-select.css');
  assert.match(css, /\.input-group > \.nx-select\s*\{[^}]*flex:\s*1 1 auto/);
  assert.match(css, /\.input-group > \.nx-select\s*\{[^}]*width:\s*1%/);
  assert.match(css, /\.input-group > \.nx-select\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /\.input-group > \.nx-select > \.nx-select-trigger\s*\{[^}]*width:\s*100%/);
  assert.match(css, /\.input-group > \.nx-select > \.nx-select-trigger\s*\{[^}]*border-radius:\s*0/);
  // sm 组里与 Bootstrap sm 按钮等高（31px）
  assert.match(css, /\.input-group-sm > \.nx-select > \.nx-select-trigger\s*\{[^}]*min-height:\s*31px/);
  // 边角：视觉最后保留右圆角；视觉第一（跨过隐藏 select）保留左圆角
  assert.match(css, /\.input-group > \.nx-select:last-child > \.nx-select-trigger\s*\{[^}]*border-top-right-radius:\s*8px/);
  assert.match(css, /\.input-group > \.nx-select-native:first-child \+ \.nx-select > \.nx-select-trigger\s*\{[^}]*border-top-left-radius:\s*8px/);
});

test('视觉第一个的 -1px 外边距抵消：特异性必须压过 Bootstrap 的 :not 链', () => {
  const css = read('frontend', 'css', 'nexus-select.css');
  const m = css.match(/\.input-group > \.nx-select-native:first-child \+ \.nx-select([^{}]*)\{[^}]*margin-left:\s*0/);
  assert.ok(m, '存在视觉第一个包裹层的 margin-left:0 规则');
  // Bootstrap 的 .input-group>:not(:first-child):not(.dropdown-menu)…（5 个 :not(.class)）
  // 特异性 0,7,0；本规则基础 0,4,0，需至少 4 个 :not(.class) 才能不依赖加载顺序压过它
  const notClasses = (m[1].match(/:not\(\./g) || []).length;
  assert.ok(notClasses >= 4, `margin 抵消规则带 ${notClasses} 个 :not(.class)，需 ≥4`);

  const bootstrap = read('frontend', 'lib', 'css', 'bootstrap.min.css');
  assert.match(bootstrap,
    /\.input-group>:not\(:first-child\):not\(\.dropdown-menu\)[^{}]*\{margin-left:calc\(var\(--bs-border-width\) \* -1\)/,
    'Bootstrap 确实给非首子元素 -1px 外边距（本修复的前提）');
});

test('刻意紧凑的小字段保留行内宽度（不被统一列宽吞掉）', () => {
  const dom = new JSDOM(read('frontend', 'index.html'));
  const doc = dom.window.document;
  const compact = {
    'cfg-context-window': '140px',
    'sb-auto-hours': '110px',
    'sb-auto-keep': '110px',
    'sb-sync-auto-minutes': '110px',
  };
  for (const [id, w] of Object.entries(compact)) {
    const el = doc.getElementById(id);
    assert.ok(el, `存在 #${id}`);
    assert.ok((el.getAttribute('style') || '').includes(`width: ${w}`),
      `#${id} 保留紧凑行内宽度 ${w}`);
  }
});

test('深色主题只改颜色，不覆盖字段列与下拉尺寸', () => {
  const dark = read('frontend', 'css', 'theme-dark-core.css');
  assert.ok(!/\.nx-select\s*\{/.test(dark), '深色主题不应重写 .nx-select 尺寸');
  assert.ok(!/nx-select-trigger\s*\{[^}]*width/.test(dark));
  assert.ok(!/--nx-field-width/.test(dark), '深色主题不改字段列宽');
  assert.ok(!/\.nx-control-stack\s*\{[^}]*width/.test(dark));
});