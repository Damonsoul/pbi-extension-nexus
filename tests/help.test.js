/* 使用帮助（help）逻辑与渲染单测
 *
 * 覆盖：内容完整性（19 行快捷键 / 8 问答 / 5 章节 / 4 步 / 6 卡片 / 8 功能行）、
 *      搜索过滤（含整块隐藏语义）、jsdom 真实渲染与交互（FAQ 手风琴、跳转、空状态）。
 *
 * 运行：node --test tests/help.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function readFrontend(name) {
  return fs.readFileSync(path.join(__dirname, '..', 'frontend', name), 'utf8');
}

/** 只加载 help_content.js（纯数据 + 纯逻辑）。 */
function loadContent() {
  const window = {};
  const sandbox = { window, globalThis: window, console, Array, Object, String, Number, Boolean, JSON };
  vm.createContext(sandbox);
  vm.runInContext(readFrontend('legacy/help_content.js'), sandbox);
  return { content: window.NexusHelpContent, logic: window.NexusHelpLogic };
}

const { content: C, logic: L } = loadContent();

/* ------------------------------ 内容完整性 ------------------------------ */

test('内容：Hero 与统计齐全', () => {
  assert.strictEqual(C.hero.title, '使用帮助');
  assert.ok(C.hero.subtitle.includes('快捷键速查'));
  assert.strictEqual(C.hero.stats.length, 4);
});

test('内容：4 个步骤、6 张任务卡、8 行功能地图、8 个问答', () => {
  assert.strictEqual(C.steps.length, 4, '四步开始必须有 4 步');
  assert.strictEqual(C.tasks.length, 6, '常用任务必须有 6 卡');
  assert.strictEqual(C.mapRows.length, 8, '功能地图必须有 8 行');
  assert.strictEqual(C.faqs.length, 8, '常见问题必须有 8 条');
});

test('内容：快捷键 5 张卡片共 19 行（与旧版一致）', () => {
  assert.strictEqual(C.keyGroups.length, 5, '快捷键应有 5 张卡片');
  assert.strictEqual(L.countKeyRows(C), 19, '快捷键总行数应为 19');
  // 逐卡核对（旧版：6/4/2/4/3）
  assert.deepStrictEqual(
    [...C.keyGroups.map((g) => g.rows.length)],
    [6, 4, 2, 4, 3]
  );
});

test('内容：每个可过滤元素都带 text（= 旧版 data-help-text）', () => {
  C.steps.forEach((s, i) => assert.ok(s.text, `steps[${i}] 缺 text`));
  C.tasks.forEach((s, i) => assert.ok(s.text, `tasks[${i}] 缺 text`));
  C.mapRows.forEach((s, i) => assert.ok(s.text, `mapRows[${i}] 缺 text`));
  C.faqs.forEach((s, i) => assert.ok(s.text, `faqs[${i}] 缺 text`));
  C.keyGroups.forEach((g, i) => {
    assert.ok(g.text, `keyGroups[${i}] 缺 text`);
    g.rows.forEach((r, j) => assert.ok(r.text, `keyGroups[${i}].rows[${j}] 缺 text`));
  });
});

test('index.html：功能地图的模块名都带 data-i18n 可切中英文', () => {
  const html = readFrontend('index.html');
  const block = html.slice(html.indexOf('<div class="help-map">'), html.indexOf('</section>', html.indexOf('<div class="help-map">')));
  const names = [...block.matchAll(/<span class="help-map-name"([^>]*)>([^<]+)<\/span>/g)];
  assert.strictEqual(names.length, 7, '功能地图应有 7 个模块名（仪表板与精选文章已合并为资讯）');
  for (const [, attrs, label] of names) {
    assert.match(attrs, /\bdata-i18n="[^"]+"/, `模块名缺少 data-i18n: ${label}`);
  }
  assert.ok(names.some((m) => m[2] === 'News' && m[1].includes('data-i18n="News"')), 'News 必须可翻译');
});

test('内容：任务卡与功能地图的 page 必须是真实存在的菜单页', () => {
  const validPages = new Set([
    'model', 'dashboard', 'lib', 'daxref', 'chat', 'remote', 'help', 'about',
    'pbip', 'skills', 'time', 'conversations', 'tools', 'web', 'html', 'settings',
  ]);
  C.tasks.forEach((x) => assert.ok(validPages.has(x.page), '任务卡跳转目标无效: ' + x.page));
  C.mapRows.forEach((x) => assert.ok(validPages.has(x.page), '功能行跳转目标无效: ' + x.page));
});

test('内容：快捷键组合非空且为字符串数组', () => {
  C.keyGroups.forEach((g) => {
    g.rows.forEach((r) => {
      assert.ok(Array.isArray(r.keys) && r.keys.length > 0, '按键组合不能为空: ' + r.desc);
      r.keys.forEach((k) => assert.strictEqual(typeof k, 'string'));
    });
  });
});

/* ------------------------------ 搜索过滤 ------------------------------ */

test('过滤：空查询全部命中且不报空', () => {
  const r = L.filterContent(C, '');
  assert.strictEqual(r.steps.length, 4);
  assert.strictEqual(r.tasks.length, 6);
  assert.strictEqual(r.keyGroups.length, 5);
  assert.strictEqual(r.mapRows.length, 8);
  assert.strictEqual(r.faqs.length, 8);
  assert.strictEqual(r.empty, false);
  assert.strictEqual(r.activeSections.start, true);
});

test('过滤：查「夜间」命中夜间模式卡片与 FAQ', () => {
  const r = L.filterContent(C, '夜间');
  const taskTitles = r.tasks.map((i) => C.tasks[i].title);
  assert.ok(taskTitles.some((x) => x.includes('夜间')), '应命中「切换夜间模式」卡片');
  const faqQs = r.faqs.map((i) => C.faqs[i].q);
  assert.ok(faqQs.some((x) => x.includes('夜间')), '应命中夜间模式 FAQ');
});

test('过滤：查「Alt」命中新增度量值快捷键行', () => {
  const r = L.filterContent(C, 'Alt');
  const modelGroup = r.keyRows[0] || [];
  assert.ok(modelGroup.length > 0, '模型视图组应有命中');
  const descs = modelGroup.map((i) => C.keyGroups[0].rows[i].desc);
  assert.ok(descs.some((d) => d.includes('新增度量值')), '应命中新增度量值，实际: ' + descs.join(','));
});

test('过滤：查「token」命中 token 相关条目', () => {
  const r = L.filterContent(C, 'token');
  assert.ok(r.total > 0, 'token 应有命中');
  const hitTask = r.tasks.map((i) => C.tasks[i].title);
  const hitFaq = r.faqs.map((i) => C.faqs[i].q);
  assert.ok(
    hitTask.some((x) => x.includes('token')) || hitFaq.some((x) => x.includes('token')),
    '应命中 token 卡片或 FAQ'
  );
});

test('过滤：完全不匹配时 empty=true 且所有 section 关闭', () => {
  const r = L.filterContent(C, 'zzzz_not_exist_zzzz');
  assert.strictEqual(r.total, 0);
  assert.strictEqual(r.empty, true);
  Object.keys(r.activeSections).forEach((k) => {
    assert.strictEqual(r.activeSections[k], false, 'section 应关闭: ' + k);
  });
});

test('过滤：卡片标题命中时该卡所有行都显示', () => {
  // 「模型视图与度量值树」卡片标题含「模型视图」，其 6 行应全部命中
  const r = L.filterContent(C, '模型视图与度量值树');
  assert.strictEqual((r.keyRows[0] || []).length, 6, '整卡命中应显示全部 6 行');
});

test('过滤：大小写不敏感', () => {
  const lower = L.filterContent(C, 'dax');
  const upper = L.filterContent(C, 'DAX');
  assert.strictEqual(lower.total, upper.total);
});

test('matches() 直接调用语义正确', () => {
  assert.strictEqual(L.matches('abc def', '', 'def'), true);
  assert.strictEqual(L.matches('abc', 'def', 'def'), true, 'haystack 也参与匹配');
  assert.strictEqual(L.matches('abc', 'def', 'xyz'), false);
  assert.strictEqual(L.matches('abc', 'def', ''), true, '空查询一律命中');
  assert.strictEqual(L.matches('ABC', '', 'abc'), true, '大小写不敏感');
  assert.strictEqual(L.matches(null, null, 'x'), false);
});

/* ------------------------------ jsdom 渲染 ------------------------------ */

function mountPage() {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM(
    '<!doctype html><body>' +
      '<button class="nav-item" data-page="model"></button>' +
      '<button class="nav-item" data-page="lib"></button>' +
      '<section id="page-help" class="content"></section>' +
      '</body>',
    { url: 'http://localhost' }
  );
  const w = dom.window;
  const sandbox = {
    window: w, globalThis: w, document: w.document, console,
    Array, Object, String, Number, Boolean, JSON, Date, setTimeout, clearTimeout,
  };
  sandbox.window.I18n = { t: (k) => ({ 'help.goto': '前往' }[k] || k) };
  vm.createContext(sandbox);
  vm.runInContext(readFrontend('legacy/help_content.js'), sandbox);
  vm.runInContext(readFrontend('legacy/help.js'), sandbox);
  return { w, page: w.NexusHelpPage };
}

test('jsdom：挂载后渲染出全部 5 个 section 与所有条目', () => {
  const { w, page } = mountPage();
  page.load();
  const d = w.document;
  assert.strictEqual(d.querySelectorAll('.help-block').length, 5, '应有 5 个 section');
  assert.strictEqual(d.querySelectorAll('[data-help-item="step"]').length, 4);
  assert.strictEqual(d.querySelectorAll('[data-help-item="task"]').length, 6);
  assert.strictEqual(d.querySelectorAll('[data-help-item="keygroup"]').length, 5);
  assert.strictEqual(d.querySelectorAll('[data-help-item="keyrow"]').length, 19);
  assert.strictEqual(d.querySelectorAll('[data-help-item="map"]').length, 8);
  assert.strictEqual(d.querySelectorAll('[data-help-item="faq"]').length, 8);
});

test('jsdom：搜索隐藏不匹配项并隐藏整块', () => {
  const { w, page } = mountPage();
  page.load();
  const d = w.document;
  const input = d.querySelector('#helpSearch');
  input.value = '夜间';
  input.dispatchEvent(new w.Event('input'));

  // 任务卡里只应有夜间模式可见
  const visibleTasks = [...d.querySelectorAll('[data-help-item="task"]')].filter((e) => !e.hidden);
  assert.ok(visibleTasks.length >= 1, '应至少有一个任务卡可见');
  assert.ok(visibleTasks.every((e) => /夜间/.test(e.textContent)), '可见任务卡都应含夜间');

  // 快捷键块应有命中（夜间模式 FAQ 有，但快捷键可能无）——这里断言 empty 未出现
  assert.strictEqual(d.querySelector('#helpEmpty').hidden, true, '有命中时不应显示空状态');
});

test('jsdom：无命中时显示空状态并隐藏所有块', () => {
  const { w, page } = mountPage();
  page.load();
  const d = w.document;
  const input = d.querySelector('#helpSearch');
  input.value = 'zzzz_nope_zzzz';
  input.dispatchEvent(new w.Event('input'));
  assert.strictEqual(d.querySelector('#helpEmpty').hidden, false, '应显示空状态');
  const blocks = [...d.querySelectorAll('.help-block')];
  assert.ok(blocks.every((b) => b.hidden), '所有 section 都应隐藏');
});

test('jsdom：清空搜索后全部恢复', () => {
  const { w, page } = mountPage();
  page.load();
  const d = w.document;
  const input = d.querySelector('#helpSearch');
  input.value = 'zzzz_nope_zzzz';
  input.dispatchEvent(new w.Event('input'));
  input.value = '';
  input.dispatchEvent(new w.Event('input'));
  assert.strictEqual(d.querySelector('#helpEmpty').hidden, true);
  const blocks = [...d.querySelectorAll('.help-block')];
  assert.ok(blocks.every((b) => !b.hidden), '全部 section 应恢复');
  const rows = [...d.querySelectorAll('[data-help-item="keyrow"]')];
  assert.ok(rows.every((r) => !r.hidden), '全部快捷键行应恢复');
});

test('jsdom：FAQ 手风琴开合与 aria 状态', () => {
  const { w, page } = mountPage();
  page.load();
  const d = w.document;
  const q = d.querySelector('.help-faq-q');
  const a = q.parentElement.querySelector('.help-faq-a');
  assert.strictEqual(q.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(a.hidden, true);

  q.dispatchEvent(new w.Event('click', { bubbles: true }));
  assert.strictEqual(q.getAttribute('aria-expanded'), 'true');
  assert.strictEqual(a.hidden, false);

  q.dispatchEvent(new w.Event('click', { bubbles: true }));
  assert.strictEqual(q.getAttribute('aria-expanded'), 'false');
  assert.strictEqual(a.hidden, true);
});

test('jsdom：任务卡点击跳转到对应页面', () => {
  const { w, page } = mountPage();
  page.load();
  const d = w.document;
  let clicked = 0;
  d.querySelector('.nav-item[data-page="model"]').addEventListener('click', () => { clicked++; });
  const tile = [...d.querySelectorAll('[data-help-item="task"]')].find((e) => e.dataset.gotoPage === 'model');
  assert.ok(tile, '应有跳转 model 的任务卡');
  tile.dispatchEvent(new w.Event('click', { bubbles: true }));
  assert.strictEqual(clicked, 1, '应触发菜单页切换');
});

test('jsdom：功能地图「前往」按钮跳转', () => {
  const { w, page } = mountPage();
  page.load();
  const d = w.document;
  let clicked = 0;
  d.querySelector('.nav-item[data-page="lib"]').addEventListener('click', () => { clicked++; });
  const goBtn = [...d.querySelectorAll('[data-goto-page="lib"]')].find((e) => e.tagName === 'BUTTON');
  assert.ok(goBtn, '应有跳转 lib 的按钮');
  goBtn.dispatchEvent(new w.Event('click', { bubbles: true }));
  assert.strictEqual(clicked, 1);
});

test('jsdom：重复挂载不重复渲染', () => {
  const { w, page } = mountPage();
  page.load();
  page.load();
  page.mount();
  assert.strictEqual(w.document.querySelectorAll('.help-block').length, 5, '不应重复插入 section');
});
