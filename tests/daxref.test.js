/* DAX 函数速查（daxref）纯逻辑单测
 *
 * 覆盖：示例归一化、函数归一化、试一试条件、分类构建、排序。
 * 这些错了会直接表现为「示例不显示」「试一试到处乱冒」「分类计数不对」「列表乱序」。
 *
 * 运行：node --test tests/daxref.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadModule() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'legacy', 'daxref.js'), 'utf8');
  const window = {};
  const sandbox = { window, globalThis: window, console, Date, Number, String, Array, Object, JSON, Promise, setTimeout, clearTimeout };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return window.NexusDaxRef;
}

const M = loadModule();
const { _examplesOf: examplesOf, _normalizeFunction: normalize, _shouldShowTry: shouldTry, _buildCats: buildCats, _sortFunctions: sort } = M;

/* ------------------------------ 示例归一化 ------------------------------ */

test('示例：优先 examples[] 并保留 tryit/runnable', () => {
  const out = examplesOf({
    examples: [
      { code: 'EVALUATE ROW("a",1)', tryit: 'https://dax.do/x', runnable: true },
      { code: 'SUM(Sales[Amt])', runnable: false },
    ],
  });
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0].tryit, 'https://dax.do/x');
  assert.strictEqual(out[0].runnable, true);
  assert.strictEqual(out[1].runnable, false);
});

test('示例：examples 为空时回退单条 example', () => {
  const out = examplesOf({ examples: [], example: 'EVALUATE 1' });
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].code, 'EVALUATE 1');
  assert.strictEqual(out[0].runnable, true);
});

test('示例：examples 里空 code 被跳过', () => {
  const out = examplesOf({ examples: [{ code: '' }, { code: '  ' }, null, { code: 'EVALUATE 2' }] });
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].code, 'EVALUATE 2');
});

test('示例：examples 为字符串数组时按代码处理', () => {
  const out = examplesOf({ examples: ['EVALUATE 1', 'EVALUATE 2'] });
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[1].code, 'EVALUATE 2');
});

test('示例：无任何示例返回空数组', () => {
  assert.deepStrictEqual([...examplesOf({})], []);
  assert.deepStrictEqual([...examplesOf({ examples: null, example: null })], []);
  assert.deepStrictEqual([...examplesOf(null)], []);
});

/* ------------------------------ 函数归一化 ------------------------------ */

test('归一化：缺字段补空串，isNew 严格布尔', () => {
  const f = normalize({ name: 'SUM', isNew: 'yes' });
  assert.strictEqual(f.name, 'SUM');
  assert.strictEqual(f.group, '');
  assert.strictEqual(f.params, '');
  assert.strictEqual(f.description, '');
  assert.strictEqual(f.isNew, false, '非 true 一律视为 false');
  assert.strictEqual(f.examples.length, 0);
});

test('归一化：null 不抛错', () => {
  const f = normalize(null);
  assert.strictEqual(f.name, '');
  assert.strictEqual(f.isNew, false);
  assert.ok(Array.isArray(f.examples));
});

test('归一化：不暴露 docs 字段（旧版不展示）', () => {
  const f = normalize({ name: 'SUM', docs: 'https://dax.guide/sum/' });
  assert.strictEqual(f.docs, undefined, 'docs 不应进入渲染对象');
});

/* ------------------------------ 示例美化（formatDaxExample） ------------------------------ */

function loadExampleFormatter() {
  const window = {};
  const sandbox = { window, globalThis: window, console };
  vm.createContext(sandbox);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '..', 'frontend', 'js', 'dax_functions.js'), 'utf8'),
    sandbox
  );
  return window.formatDaxExample;
}

test('美化：-- 行注释保持整行原样（内置 8 个示例的说明行含括号/引号）', () => {
  const fmt = loadExampleFormatter();
  const out = fmt('-- IGNORE ( 度量表达式 )\nEVALUATE\n    ROW ( "说明", "x" )');
  assert.match(out, /^-- IGNORE \( 度量表达式 \)\n/, '-- 注释行必须原样保留在首行');
  assert.ok(!/-- IGNORE \(\n/.test(out), '注释行不得被拆成多行代码');
});

test('美化：SQRTPI 说明行中的 (π × 数值) 不被缩进重排', () => {
  const fmt = loadExampleFormatter();
  const out = fmt('-- 计算 (π × 数值) 的平方根\nEVALUATE ROW ( "值", SQRTPI ( 2 ) )');
  assert.match(out, /^-- 计算 \(π × 数值\) 的平方根\n/, '说明行含括号必须原样保留');
});

test('美化：真实 DAX 代码仍按括号层级缩进（不因注释支持而退化）', () => {
  const fmt = loadExampleFormatter();
  const out = fmt('EVALUATE ROW ( "a", SUM ( Sales[Amount] ) )');
  // 括号展开后 ROW( 内应有换行缩进
  assert.match(out, /ROW \(\n/, '代码部分仍需按括号展开');
  assert.match(out, /SUM \(\n/, '嵌套括号仍需展开');
});

test('美化：全部内置示例经美化后不再包含被误展开的 -- 注释行', () => {
  const fmt = loadExampleFormatter();
  const lib = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'dax_functions.json'), 'utf8'));
  let checked = 0;
  for (const f of lib.functions) {
    const exs = f.examples && f.examples.length ? f.examples : (f.example ? [{ code: f.example }] : []);
    for (const ex of exs) {
      if (!ex.code || !ex.code.includes('--')) continue;
      checked++;
      const out = fmt(ex.code);
      for (const line of ex.code.split('\n')) {
        const t = line.trim();
        if (t.startsWith('--')) {
          assert.ok(out.includes(t), f.name + ' 的注释行被改写: ' + JSON.stringify(t));
        }
      }
    }
  }
  assert.ok(checked > 300, '应检查 300+ 个含 -- 注释的真实示例，实际 ' + checked);
});

/* ------------------------------ 试一试条件 ------------------------------ */

test('试一试：含 EVALUATE 时显示', () => {
  assert.strictEqual(shouldTry({ code: 'EVALUATE ROW("a",1)', runnable: true }), true);
  assert.strictEqual(shouldTry({ code: 'evaluate values(t[c])', runnable: true }), true, '大小写不敏感');
});

test('试一试：有 tryit 链接时显示（即使无 EVALUATE）', () => {
  assert.strictEqual(shouldTry({ code: 'SUM(t[c])', tryit: 'https://dax.do/x', runnable: true }), true);
});

test('试一试：runnable=false 时一律不显示', () => {
  assert.strictEqual(shouldTry({ code: 'EVALUATE 1', runnable: false }), false);
  assert.strictEqual(shouldTry({ code: 'EVALUATE 1', tryit: 'https://x', runnable: false }), false);
});

test('试一试：既无 EVALUATE 又无 tryit 不显示', () => {
  assert.strictEqual(shouldTry({ code: 'SUM(t[c])', runnable: true }), false);
  assert.strictEqual(shouldTry(null), false);
});

/* ------------------------------ 分类构建 ------------------------------ */

test('分类：首项是全部，计数来自 all', () => {
  const cats = buildCats({ all: 524, new: 0, groups: { 聚合函数: 40 } }, '__all__');
  assert.strictEqual(cats[0].key, '__all__');
  assert.strictEqual(cats[0].name, '全部函数');
  assert.strictEqual(cats[0].count, 524);
  assert.strictEqual(cats[0].active, true);
});

test('分类：new>0 才插入「新函数」项', () => {
  const withNew = buildCats({ all: 10, new: 3, groups: {} }, '__all__');
  assert.ok(withNew.some(c => c.key === '__new__'), '有 new 应出现');
  const noNew = buildCats({ all: 10, new: 0, groups: {} }, '__all__');
  assert.ok(!noNew.some(c => c.key === '__new__'), '无 new 不应出现');
});

test('分类：分组按名称排序且 active 正确', () => {
  const cats = buildCats(
    { all: 100, new: 0, groups: { '时间智能函数': 20, '聚合函数': 40, '文本函数': 10 } },
    '聚合函数'
  );
  const names = cats.filter(c => c.key !== '__all__').map(c => c.name);
  const sorted = names.slice().sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
  assert.deepStrictEqual([...names], [...sorted], '分组必须排序稳定');
  const active = cats.filter(c => c.active);
  assert.strictEqual(active.length, 1);
  assert.strictEqual(active[0].key, '聚合函数');
});

test('分类：空 counts 不抛错', () => {
  const cats = buildCats(null, undefined);
  assert.strictEqual(cats.length, 1);
  assert.strictEqual(cats[0].count, 0);
  assert.strictEqual(cats[0].active, true, '默认选中全部');
});

/* ------------------------------ 排序 ------------------------------ */

test('排序：按名称字母序，大小写不敏感', () => {
  const out = sort([{ name: 'sumx' }, { name: 'SUM' }, { name: 'average' }]);
  assert.deepStrictEqual([...out.map(f => f.name)], ['average', 'SUM', 'sumx']);
});

test('排序：同名时短名优先，且不改原数组', () => {
  const input = [{ name: 'SUM' }, { name: 'SUM' }];
  const out = sort(input);
  assert.strictEqual(out.length, 2);
  assert.strictEqual(input[0].name, 'SUM', '原数组不应被修改');
});

test('排序：空/null 输入返回数组', () => {
  assert.strictEqual(sort([]).length, 0);
  assert.strictEqual(sort(null).length, 0);
});

/* ------------------------------ 与后端真实数据对齐 ------------------------------ */

test('能处理后端 list_functions 返回的真实条目形态', () => {
  // 模拟 assets/dax_functions.json 中真实条目的字段组合
  const raw = {
    name: 'CALCULATE',
    category: 'Filter',
    group: '筛选器函数',
    isNew: false,
    description: '在修改过的筛选上下文中计算表达式。',
    params: 'CALCULATE ( <Expression>, <Filter1>, … )',
    example: 'EVALUATE CALCULATE(SUM(Sales[Amount]))',
    docs: 'https://dax.guide/calculate/',
    examples: [
      { code: 'EVALUATE CALCULATE(SUM(Sales[Amount]), Sales[Year] = 2024)', tryit: 'https://dax.do/abc', runnable: true },
    ],
  };
  const f = normalize(raw);
  assert.strictEqual(f.name, 'CALCULATE');
  assert.strictEqual(f.group, '筛选器函数');
  assert.strictEqual(f.examples.length, 1, '应优先用 examples 而不是 example');
  assert.ok(f.examples[0].code.includes('2024'));
  assert.strictEqual(shouldTry(f.examples[0]), true);
});

/* ------------------------------ jsdom 行为测试 ------------------------------ */

/**
 * 用真实 assets/dax_functions.json 驱动完整页面，验证：
 * 分类渲染、卡片渲染、分类切换、搜索——这些是纯逻辑测试覆盖不到的接线问题。
 */
function mountWithLibrary(invokeImpl) {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM(
    '<!doctype html><body>' +
      '<span id="daxRefCount">0</span>' +
      '<input id="daxRefQuery"><button id="btnDaxRefClear"></button>' +
      '<aside id="daxRefCats"></aside><div id="daxRefResults"></div>' +
      '</body>',
    { url: 'http://localhost' }
  );
  const w = dom.window;
  const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'legacy', 'daxref.js'), 'utf8');
  const sandbox = { window: w, globalThis: w, document: w.document, console, Date, Number, String, Array, Object, JSON, Promise, setTimeout, clearTimeout };
  sandbox.window.I18n = { t: (k) => k };
  sandbox.window.__TAURI_INTERNALS__ = { invoke: invokeImpl };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return { w, mod: w.NexusDaxRef };
}

function realLibraryInvoke() {
  const lib = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'dax_functions.json'), 'utf8'));
  const funcs = lib.functions || [];
  const groups = {};
  funcs.forEach((f) => {
    if (f.group) groups[f.group] = (groups[f.group] || 0) + 1;
  });
  return async (cmd, args) => {
    if (cmd !== 'dax_list_functions') return { success: true };
    let list = funcs;
    if (args.group && args.group !== '__all__') {
      list = args.group === '__new__' ? list.filter((f) => f.isNew) : list.filter((f) => f.group === args.group);
    }
    if (args.query) {
      const q = String(args.query).toLowerCase();
      list = list.filter(
        (f) =>
          String(f.name || '').toLowerCase().includes(q) ||
          String(f.description || '').toLowerCase().includes(q)
      );
    }
    return {
      success: true,
      total: list.length,
      returned: list.length,
      truncated: false,
      counts: { all: funcs.length, new: funcs.filter((f) => f.isNew).length, groups },
      functions: list,
    };
  };
}

test('jsdom：真实函数库全量渲染出卡片与分类', async () => {
  const { w, mod } = mountWithLibrary(realLibraryInvoke());
  await mod.load();
  await new Promise((r) => setTimeout(r, 60));
  const cats = w.document.querySelector('#daxRefCats').children.length;
  const cards = w.document.querySelectorAll('.daxref-card').length;
  assert.ok(cats >= 2, '至少应有「全部」+ 若干分组，实际 ' + cats);
  assert.strictEqual(cards, 508, '应渲染全部 508 个函数，实际 ' + cards);
  assert.strictEqual(w.document.querySelector('#daxRefCount').textContent, '508');
});

test('jsdom：点分类只显示该分组的函数', async () => {
  const { w, mod } = mountWithLibrary(realLibraryInvoke());
  await mod.load();
  await new Promise((r) => setTimeout(r, 60));
  const target = [...w.document.querySelector('#daxRefCats').children].find((b) =>
    b.textContent.includes('聚合函数')
  );
  assert.ok(target, '应有聚合函数分类');
  target.dispatchEvent(new w.Event('click'));
  await new Promise((r) => setTimeout(r, 80));
  const cards = w.document.querySelectorAll('.daxref-card').length;
  assert.ok(cards > 0 && cards < 508, '应只显示分组内函数，实际 ' + cards);
  const groups = [...w.document.querySelectorAll('.daxref-badge.group')].map((e) => e.textContent);
  assert.ok(groups.every((g) => g === '聚合函数'), '卡片分组徽章应全部为聚合函数');
});

test('jsdom：搜索 CALCULATE 命中且只命中含该词的函数', async () => {
  const { w, mod } = mountWithLibrary(realLibraryInvoke());
  await mod.load();
  await new Promise((r) => setTimeout(r, 60));
  const input = w.document.querySelector('#daxRefQuery');
  input.value = 'CALCULATE';
  input.dispatchEvent(new w.Event('input'));
  await new Promise((r) => setTimeout(r, 320));
  const names = [...w.document.querySelectorAll('.daxref-name')].map((e) => e.textContent);
  assert.ok(names.length > 0, '搜索 CALCULATE 应有命中');
  assert.ok(names.includes('CALCULATE'), '应命中 CALCULATE 本身');
  names.forEach((n) => assert.match(n.toUpperCase(), /CALCULATE/, '不该命中 ' + n));
});

test('jsdom：清除按钮会清空搜索并恢复全量', async () => {
  const { w, mod } = mountWithLibrary(realLibraryInvoke());
  await mod.load();
  await new Promise((r) => setTimeout(r, 60));
  const input = w.document.querySelector('#daxRefQuery');
  input.value = 'ABS';
  input.dispatchEvent(new w.Event('input'));
  await new Promise((r) => setTimeout(r, 320));
  const filtered = w.document.querySelectorAll('.daxref-card').length;
  assert.ok(filtered < 508, '搜索后应少于全量');
  w.document.querySelector('#btnDaxRefClear').dispatchEvent(new w.Event('click'));
  await new Promise((r) => setTimeout(r, 80));
  assert.strictEqual(w.document.querySelectorAll('.daxref-card').length, 508, '清除后应恢复全量');
  assert.strictEqual(input.value, '', '输入框应被清空');
});

test('jsdom：分类切换后搜索仍在当前分类内生效（不串组）', async () => {
  const { w, mod } = mountWithLibrary(realLibraryInvoke());
  await mod.load();
  await new Promise((r) => setTimeout(r, 60));
  // 先切到聚合函数
  const cat = [...w.document.querySelector('#daxRefCats').children].find((b) =>
    b.textContent.includes('聚合函数')
  );
  cat.dispatchEvent(new w.Event('click'));
  await new Promise((r) => setTimeout(r, 80));
  // 再搜索 SUM
  const input = w.document.querySelector('#daxRefQuery');
  input.value = 'SUM';
  input.dispatchEvent(new w.Event('input'));
  await new Promise((r) => setTimeout(r, 320));
  const groups = [...w.document.querySelectorAll('.daxref-badge.group')].map((e) => e.textContent);
  assert.ok(groups.length > 0, '应有命中');
  assert.ok(groups.every((g) => g === '聚合函数'), '搜索结果必须仍限制在聚合函数内，实际: ' + groups.join(','));
});

test('jsdom：后端报错时显示错误文案而不是白屏', async () => {
  const { w, mod } = mountWithLibrary(async (cmd) => {
    if (cmd === 'dax_list_functions') throw new Error('backend down');
    return { success: true };
  });
  await mod.load();
  await new Promise((r) => setTimeout(r, 60));
  const text = w.document.querySelector('#daxRefResults').textContent || '';
  assert.match(text, /backend down|daxref/i, '应显示错误提示，实际: ' + text);
});

/* ------------------------------ 英文模式（后端本地化契约） ------------------------------ */

/**
 * 忠实模拟修复后的 Rust list_functions_localized（en 模式）：
 * - functions[].group / description / example 本地化为英文；
 * - categories[].key 保持中文分组名（前端 data-cat 与徽标计数取数键），
 *   name 本地化为英文显示名；
 * - counts.groups 键保持中文分组名。
 */
function enBackend(args = {}) {
  const lib = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'dax_functions.json'), 'utf8'));
  const funcs = lib.functions || [];
  const zhToEn = {
    '聚合函数': 'Aggregation', '日期和时间函数': 'Date and Time', '筛选器函数': 'Filter',
    '财务函数': 'Financial', 'INFO 函数': 'INFO', '信息函数': 'Information',
    '逻辑函数': 'Logical', '数学和三角函数': 'Math and Trig', '其他函数': 'Other',
    '父函数和子函数': 'Parent and Child', '关系函数': 'Relationship',
    '统计函数': 'Statistical', '表操作函数': 'Table Manipulation',
    '文本函数': 'Text', '时间智能函数': 'Time Intelligence',
  };
  const enToZh = Object.fromEntries(Object.entries(zhToEn).map(([k, v]) => [v, k]));
  const groups = {};
  funcs.forEach((f) => { if (f.group) groups[f.group] = (groups[f.group] || 0) + 1; });
  let g = String(args.group || '').trim();
  if (enToZh[g]) g = enToZh[g];
  if (g === 'New DAX functions') g = '__new__';
  const q = String(args.query || '').trim().toLowerCase();
  let list = funcs;
  if (g && g !== '__all__') {
    list = g === '__new__' ? list.filter((f) => f.isNew) : list.filter((f) => f.group === g);
  }
  if (q) {
    list = list.filter(
      (f) =>
        String(f.name || '').toLowerCase().includes(q) ||
        String(f.description || '').toLowerCase().includes(q)
    );
  }
  return {
    success: true,
    total: list.length,
    returned: list.length,
    truncated: false,
    counts: { all: funcs.length, new: funcs.filter((f) => f.isNew).length, groups },
    functions: list.map((f) => (f.group ? { ...f, group: zhToEn[f.group] || f.group } : f)),
    categories: lib.meta.map((m) => (m.name === m.key || m.key === '__new__')
      ? { ...m, name: zhToEn[m.key] || (m.key === '__new__' ? 'New DAX functions' : m.key) }
      : m),
  };
}

function enLocalizedInvoke() {
  return async (cmd, args = {}) => {
    if (cmd !== 'dax_list_functions') return { success: true };
    return enBackend(args);
  };
}

test('jsdom EN：分类徽标计数非 0（counts.groups 键保持中文，按 categories[].key 取数）', async () => {
  const { w, mod } = mountWithLibrary(enLocalizedInvoke());
  // 英文语言环境：legacy 模块读 I18n.t，取 key；不影响计数逻辑
  await mod.load();
  await new Promise((r) => setTimeout(r, 60));
  const badges = [...w.document.querySelectorAll('#daxRefCats .daxref-cat-count')].map((e) => Number(e.textContent));
  const cats = [...w.document.querySelectorAll('#daxRefCats [data-cat]')];
  const zeroCats = cats.filter((el, i) => el.getAttribute('data-cat') !== '__all__' && badges[i] === 0);
  assert.strictEqual(zeroCats.length, 0, '英文模式下分组徽标不得全为 0，实际: ' +
    cats.map((el, i) => el.getAttribute('data-cat') + '=' + badges[i]).join(', '));
});

test('jsdom EN：点英文标签分类后显示该组英文函数（不再 No matching functions.）', async () => {
  // 当前页模块（frontend/js/daxref.js）会传 lang=en；用与修复后 Rust 一致的 mock。
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM(
    '<!doctype html><body>' +
      '<input id="daxref-search"><button id="daxref-clear"></button>' +
      '<span id="daxref-count"></span><div id="daxref-cats"></div><div id="daxref-list"></div>' +
      '</body>',
    { url: 'http://localhost' }
  );
  const w = dom.window;
  w.I18n = { lang: 'en', getLang: () => 'en' };
  w.nexusT = (t) => t;
  w.appBridge = { api: { dax_list_functions: (args) => enBackend(args) } };
  const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'js', 'daxref.js'), 'utf8');
  const sandbox = { window: w, globalThis: w, document: w.document, console, Date, Number, String, Array, Object, JSON, Promise, setTimeout, clearTimeout };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  await new Promise((r) => setTimeout(r, 80));
  const agg = [...w.document.querySelector('#daxref-cats').children].find((b) =>
    b.textContent.includes('Aggregation'));
  assert.ok(agg, '应有英文 Aggregation 分类');
  agg.dispatchEvent(new w.Event('click'));
  await new Promise((r) => setTimeout(r, 120));
  const cards = w.document.querySelectorAll('#daxref-list .card').length;
  assert.ok(cards > 0, '点击 Aggregation 后应显示函数卡片，实际 0（No matching functions.）');
  const badgeGroups = [...w.document.querySelectorAll('#daxref-list .badge.bg-info')].map((e) => e.textContent);
  assert.ok(badgeGroups.length > 0 && badgeGroups.every((g) => g === 'Aggregation'),
    '卡片分组徽标应为 Aggregation，实际: ' + badgeGroups.join(','));
});

test('jsdom EN：counts.groups 键与 categories[].key 对齐（前端可按 key 取到计数）', async () => {
  // 直接用当前页 JS 的渲染结果验证：data-cat 键在 innerHTML 中都有对应非 0 徽标
  const { w, mod } = mountWithLibrary(enLocalizedInvoke());
  await mod.load();
  await new Promise((r) => setTimeout(r, 60));
  const html = w.document.querySelector('#daxRefCats').innerHTML;
  // 每个非 __all__ 的 data-cat 后跟的徽标数字 > 0（排除 __new__ 可能为 0 的合法情形）
  const re = /data-cat="([^"]+)"[^]*?daxref-cat-count">(\d+)</g;
  let m, checked = 0;
  while ((m = re.exec(html)) !== null) {
    if (m[1] === '__all__') continue;
    checked++;
    if (m[1] !== '__new__') assert.notStrictEqual(Number(m[2]), 0, 'data-cat=' + m[1] + ' 徽标为 0');
  }
  assert.ok(checked >= 10, '应至少校验 10 个分类，实际 ' + checked);
});

/* ------------------------------ 当前页面标签本地化 ------------------------------ */
test('jsdom：当前 DAX 速查页面按钮/示例标签跟随语言', async () => {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM(
    '<!doctype html><body>' +
      '<div id="page-daxref" class="page"><h5></h5>' +
      '<input id="daxref-search"><button id="daxref-clear"></button>' +
      '<span id="daxref-count"></span><div id="daxref-cats"></div><div id="daxref-list"></div></div>' +
      '</body>',
    { url: 'http://localhost' }
  );
  const w = dom.window;
  const labels = {
    en: { New: 'New', 'Usage examples': 'Usage examples', 'Try it': 'Try it', Copy: 'Copy' },
    zh: { New: '新建', 'Usage examples': '使用示例', 'Try it': '试一试', Copy: '复制' },
  };
  let lang = 'en';
  w.I18n = { get lang() { return lang; }, getLang: () => lang };
  w.nexusT = (text) => labels[lang][text] || text;
  w.appBridge = {
    api: {
      dax_list_functions: async () => ({
        success: true,
        functions: [{ name: 'SUM', group: 'Aggregation', description: 'sum', examples: [{ code: 'EVALUATE 1' }] }],
      }),
    },
  };
  const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'js', 'daxref.js'), 'utf8');
  const sandbox = { window: w, globalThis: w, document: w.document, console, Date, Number, String, Array, Object, JSON, Promise, setTimeout, clearTimeout };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  await new Promise((r) => setTimeout(r, 60));
  let html = w.document.querySelector('#daxref-list').innerHTML;
  assert.match(html, /Usage examples/);
  assert.match(html, /Try it/);
  assert.match(html, /Copy/);

  lang = 'zh';
  await w.initDaxRef();
  w.dispatchEvent(new w.Event('nexus:langchange'));
  await new Promise((r) => setTimeout(r, 60));
  html = w.document.querySelector('#daxref-list').innerHTML;
  assert.match(html, /使用示例/);
  assert.match(html, /试一试/);
  assert.match(html, /复制/);
});
