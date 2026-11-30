/* 关于页（about）纯逻辑与渲染单测
 *
 * 覆盖：about.json 归一化容错、版本比较（NEW 徽章）、卡片过滤、jsdom 渲染与降级。
 *
 * 运行：node --test tests/about.test.js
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
    Array, Object, String, Number, Boolean, JSON, Date, Math, isFinite, setTimeout, clearTimeout,
  };
  vm.createContext(sandbox);
  vm.runInContext(readFrontend('legacy/about.js'), sandbox);
  return window.NexusAbout;
}

const A = loadModule();
const { _parseAbout: parse, _toVersion: toVer, _shouldShowBadge: shouldBadge } = A;

/* ------------------------------ 归一化 ------------------------------ */

test('归一化：完整 about.json 逐字段解析', () => {
  const d = parse({
    version: 7,
    pageTitle: '不止BI',
    intro: '专注 Power BI 与 DAX。',
    promotion: { title: '知识星球', highlight: '一起学 DAX', desc: '每日一题', btnText: '进入' },
    cards: [{ image: 'https://x/a.png', title: '公众号', text: '扫码关注' }],
  });
  assert.strictEqual(d.version, 7);
  assert.strictEqual(d.pageTitle, '不止BI');
  assert.strictEqual(d.intro, '专注 Power BI 与 DAX。');
  assert.strictEqual(d.promotion.title, '知识星球');
  assert.strictEqual(d.promotion.btnText, '进入');
  assert.strictEqual(d.cards.length, 1);
  assert.strictEqual(d.hasContent, true);
});

test('归一化：空/非法输入不抛错且 hasContent=false', () => {
  for (const v of [null, undefined, {}, { cards: [] }]) {
    const d = parse(v);
    assert.strictEqual(d.hasContent, false, '不应视为有内容: ' + JSON.stringify(v));
    assert.strictEqual(d.pageTitle, 'Nexus', '应有默认标题');
    assert.strictEqual(d.promotion, null);
    assert.strictEqual(d.cards.length, 0);
  }
});

test('归一化：version 支持字符串与浮点，非法归零', () => {
  assert.strictEqual(parse({ version: '12' }).version, 12);
  assert.strictEqual(parse({ version: 8.7 }).version, 8);
  assert.strictEqual(parse({ version: 'abc' }).version, 0);
  assert.strictEqual(parse({ version: -5 }).version, 0);
  assert.strictEqual(parse({ version: null }).version, 0);
});

test('归一化：promotion 缺 btnText 时用默认文案', () => {
  const d = parse({ promotion: { title: 'T' } });
  assert.strictEqual(d.promotion.btnText, '查看详情');
});

test('归一化：cards 过滤无图无标题的项并补齐字段', () => {
  const d = parse({
    cards: [
      { image: 'a.png', title: 'A', text: 'x' },
      { title: '' },                    // 无图无标题 → 跳过
      {},                                // 空对象 → 跳过
      null,                              // null → 跳过
      { title: 'B' },                    // 有标题无图 → 保留
    ],
  });
  assert.strictEqual(d.cards.length, 2);
  assert.strictEqual(d.cards[0].title, 'A');
  assert.strictEqual(d.cards[1].title, 'B');
  assert.strictEqual(d.cards[1].image, '');
  assert.strictEqual(d.cards[1].text, '');
});

test('归一化：promotion 非对象时视为无推广', () => {
  assert.strictEqual(parse({ promotion: 'yes' }).promotion, null);
  assert.strictEqual(parse({ promotion: [] }).promotion, null);
  assert.strictEqual(parse({ promotion: null }).promotion, null);
});

test('归一化：cards 非数组时为空', () => {
  assert.strictEqual(parse({ cards: 'x' }).cards.length, 0);
  assert.strictEqual(parse({ cards: {} }).cards.length, 0);
});

/* ------------------------------ 版本比较 ------------------------------ */

test('toVersion 各类输入', () => {
  assert.strictEqual(toVer(5), 5);
  assert.strictEqual(toVer('5'), 5);
  assert.strictEqual(toVer(''), 0);
  assert.strictEqual(toVer(null), 0);
  assert.strictEqual(toVer(undefined), 0);
  assert.strictEqual(toVer(NaN), 0);
  assert.strictEqual(toVer(Infinity), 0, 'Infinity 不是有限数应归零');
  assert.strictEqual(toVer(3.9), 3);
});

test('NEW 徽章：远程版本更新才显示', () => {
  assert.strictEqual(shouldBadge(7, 6), true, '远程更新应显示');
  assert.strictEqual(shouldBadge(7, 7), false, '同版本不显示');
  assert.strictEqual(shouldBadge(6, 7), false, '远程更旧不显示');
  assert.strictEqual(shouldBadge('7', '6'), true, '字符串也应正确比较');
  assert.strictEqual(shouldBadge(1, 0), true, '首次（本地 0）应显示');
});

/* ------------------------------ jsdom 渲染 ------------------------------ */

function mountAbout(invokeImpl) {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM(
    '<!doctype html><body>' +
      '<button class="nav-item" data-page="about"></button>' +
      '<section id="page-about" class="content"></section>' +
      '</body>',
    { url: 'http://localhost' }
  );
  const w = dom.window;
  const sandbox = {
    window: w, globalThis: w, document: w.document, console,
    Array, Object, String, Number, Boolean, JSON, Date, Math, isFinite, setTimeout, clearTimeout,
  };
  sandbox.window.I18n = {
    t: (k) => ({
      'about.pageTitle': '关于 Nexus',
      'about.qr.title': '关注与支持',
      'about.meta.title': '关于本版本',
      'about.version': '程序版本',
      'about.empty': '暂无在线内容',
      'about.loadfail': '无法加载在线内容',
      'about.desc': 'Rust + Tauri 重写',
      'about.stack': '技术栈',
    }[k] || k),
  };
  sandbox.window.__TAURI_INTERNALS__ = { invoke: invokeImpl };
  vm.createContext(sandbox);
  vm.runInContext(readFrontend('legacy/about.js'), sandbox);
  return { w, mod: w.NexusAbout };
}

const SAMPLE = {
  version: 9,
  pageTitle: '不止BI',
  intro: '专注 Power BI 与 DAX 的教学社区。',
  promotion: { title: '知识星球', highlight: '一起把 DAX 学透', desc: '每日一题 + 案例拆解', btnText: '查看详情' },
  cards: [
    { image: 'https://cdn/x/qr1.png', title: '公众号', text: '扫码关注' },
    { image: 'https://cdn/x/qr2.png', title: '知识星球', text: '加入星球' },
  ],
};

function sampleInvoke(marked) {
  return async (cmd, args) => {
    if (cmd === 'remote_about') return SAMPLE;
    if (cmd === 'remote_about_status') return 8;
    if (cmd === 'remote_about_mark') { marked.push(args); return { success: true }; }
    if (cmd === 'app_info') return { version: '2.1.1' };
    return {};
  };
}

test('jsdom：渲染标题/简介/推广卡/二维码卡片/版本', async () => {
  const marked = [];
  const { w, mod } = mountAbout(sampleInvoke(marked));
  await mod.load();
  const d = w.document;
  assert.strictEqual(d.querySelector('.about-head h2').textContent, '不止BI');
  assert.match(d.querySelector('.about-intro').textContent, /专注 Power BI/);
  assert.ok(d.querySelector('#aboutPromo'), '应有推广卡');
  assert.match(d.querySelector('.about-promo-hl').textContent, /学透/);
  const cards = d.querySelectorAll('.about-card');
  assert.strictEqual(cards.length, 2, '应渲染 2 张卡片');
  assert.strictEqual(cards[0].querySelector('.about-card-title').textContent, '公众号');
  assert.ok(cards[0].querySelector('img.about-qr'), '应有二维码图');
  assert.match(d.querySelector('.about-foot').textContent, /2\.1\.1/, '页脚应含版本号');
});

test('jsdom：版本更新时标记已读并去掉 NEW 徽章', async () => {
  const marked = [];
  const { w, mod } = mountAbout(sampleInvoke(marked));
  await mod.load();
  assert.strictEqual(marked.length, 1, '应写入一次已读');
  assert.strictEqual(marked[0].version, 9);
  const badge = w.document.querySelector('.nav-item[data-page="about"] .nav-badge');
  assert.ok(badge, '应该存在徽章节点');
  assert.strictEqual(badge.style.display, 'none', '读完后徽章应隐藏');
});

test('jsdom：同版本不重复标记', async () => {
  const marked = [];
  const { mod } = mountAbout(async (cmd, args) => {
    if (cmd === 'remote_about') return SAMPLE;
    if (cmd === 'remote_about_status') return 9; // 已是当前版本
    if (cmd === 'remote_about_mark') { marked.push(args); return { success: true }; }
    return {};
  });
  await mod.load();
  assert.strictEqual(marked.length, 0, '同版本不应写已读');
});

test('jsdom：无内容时显示空提示而非空白', async () => {
  const { w, mod } = mountAbout(async (cmd) => {
    if (cmd === 'remote_about') return {};
    if (cmd === 'remote_about_status') return 0;
    return {};
  });
  await mod.load();
  const text = w.document.querySelector('#page-about').textContent || '';
  assert.match(text, /暂无在线内容/, '应显示空状态，实际: ' + text);
});

test('jsdom：远程失败时显示加载失败提示', async () => {
  const { w, mod } = mountAbout(async (cmd) => {
    if (cmd === 'remote_about') throw new Error('network down');
    return {};
  });
  await mod.load();
  const text = w.document.querySelector('#page-about').textContent || '';
  assert.match(text, /无法加载在线内容|network down/, '应显示失败提示，实际: ' + text);
});

test('jsdom：推广按钮滚动到卡片区不报错', async () => {
  const { w, mod } = mountAbout(sampleInvoke([]));
  await mod.load();
  const btn = w.document.querySelector('#aboutPromoBtn');
  assert.ok(btn, '应有推广按钮');
  assert.doesNotThrow(() => btn.dispatchEvent(new w.Event('click', { bubbles: true })));
});
