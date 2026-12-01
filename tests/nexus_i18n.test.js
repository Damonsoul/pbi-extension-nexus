// i18n / UI shell smoke tests (node --test)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const code = readFileSync(new URL('../frontend/nexus-i18n.js', import.meta.url), 'utf-8');
function load(doc, ls = {}) {
  const window = { localStorage: ls, MutationObserver: class { observe() {} } };
  const NodeFilter = { SHOW_TEXT: 4, FILTER_REJECT: 2, FILTER_ACCEPT: 1 };
  const fn = new Function('window', 'document', 'localStorage', 'NodeFilter', 'MutationObserver', code + '\n;return window;');
  return fn(window, doc, ls, NodeFilter, window.MutationObserver);
}
function doc() {
  return {
    documentElement: { lang: 'zh', setAttribute(k, v) { this[k] = v; } },
    body: {},
    createTreeWalker() { return { nextNode() { return null; } }; },
    addEventListener(e, f) { if (e === 'DOMContentLoaded') this._ready = f; },
    querySelectorAll() { return []; },
    getElementById() { return null; },
  };
}
test('i18n dictionary covers page-level labels and attributes', () => {
  const w = load(doc());
  assert.ok(w.nexusDictSize > 200, `字典条目过少: ${w.nexusDictSize}`);
  for (const s of ['模型视图','系统设置','DAX 表达式','另存为新度量值','函数市场','联网搜索','自定义单价','本地备份','同步与备份','授权执行工具','DAX 函数参考','智能对话','搜索表、列、度量值...','输入需求... (Shift+Enter 换行)']) {
    assert.ok(code.includes(`"${s}":`), `缺少词条: ${s}`);
  }
});
// Minimal text-node + element stubs for the walker/attribute tests.
function textNode(value) {
  return { nodeValue: value, parentElement: { tagName: 'DIV', closest: () => null } };
}
function walkerDoc(nodes, els = []) {
  const d = doc();
  d.createTreeWalker = () => {
    let idx = 0;
    const walker = { currentNode: null, nextNode() { return (this.currentNode = nodes[idx++] || null); } };
    return walker;
  };
  d.querySelectorAll = () => els;
  d.body.querySelectorAll = () => els;
  return d;
}
function attrEl(attrs, i18n) {
  const store = { ...attrs };
  return {
    tagName: 'DIV',
    hasAttribute: k => (k === 'data-i18n' && i18n !== undefined) || Object.hasOwn(store, k),
    getAttribute: k => k === 'data-i18n' ? i18n ?? null : store[k] ?? null,
    setAttribute: (k, v) => { store[k] = v; },
    closest: () => null,
    textContent: i18n ?? '',
    _store: store,
  };
}

test('direction guard: en mode never translates English into Chinese', () => {
  // "Dashboard" exists in both directions; applying en must keep the English source.
  const node = textNode('Dashboard');
  const d = walkerDoc([node]);
  const w = load(d);
  w.nexusApplyLang('en');
  assert.equal(node.nodeValue, 'Dashboard');
  w.nexusApplyLang('zh');
  assert.equal(node.nodeValue, '仪表板');
  w.nexusApplyLang('en');
  assert.equal(node.nodeValue, 'Dashboard');
});

test('translation is idempotent across repeated en/zh switches', () => {
  const node = textNode('Model View');
  const d = walkerDoc([node]);
  const w = load(d);
  for (let i = 0; i < 5; i++) {
    w.nexusApplyLang('zh');
    assert.equal(node.nodeValue, '模型视图');
    w.nexusApplyLang('en');
    assert.equal(node.nodeValue, 'Model View');
  }
});

test('data-i18n nodes use attribute value as source even when DOM starts Chinese', () => {
  // Regression: page loads with localStorage=zh, so the DOM text is Chinese
  // before the first apply(). The source must come from data-i18n, not textContent.
  const el = attrEl({}, 'Border');
  el.textContent = '边框';
  const d = walkerDoc([], [el]);
  const w = load(d);
  w.nexusApplyLang('en');
  assert.equal(el.textContent, 'Border');
  w.nexusApplyLang('zh');
  assert.equal(el.textContent, '边框');
  w.nexusApplyLang('en');
  assert.equal(el.textContent, 'Border');
});

test('title/placeholder attributes restore to English source in en mode', () => {
  const el = attrEl({ title: 'Choose local library folder', placeholder: 'Find what (e.g. Total Sales)' });
  const d = walkerDoc([], [el]);
  const w = load(d);
  w.nexusApplyLang('zh');
  assert.equal(el._store.title, '选择本地库目录');
  w.nexusApplyLang('en');
  assert.equal(el._store.title, 'Choose local library folder');
  assert.equal(el._store.placeholder, 'Find what (e.g. Total Sales)');
});

test('nexusApplyLang toggles document lang and persists selection', () => {
  const persisted = {};
  const d = doc();
  const w = load(d, { getItem: k => persisted[k], setItem: (k, v) => { persisted[k] = v; } });
  w.nexusApplyLang('en');
  assert.equal(d.documentElement.lang, 'en');
  assert.equal(persisted.nexus_ui_lang, 'en');
});

test('聊天页文案已进词典（英文源 → 中文）', () => {
  const w = load(doc());
  const cases = {
    'New chat': '新建对话',
    'Hi! I am the Nexus AI assistant': '你好！我是 Nexus AI 助手',
    'I can help you manage Power BI models, write DAX formulas, analyze data and more.': '我可以帮你管理 Power BI 模型、编写 DAX 公式、分析数据等。',
    'Analyze the current model': '分析当前模型',
    'Get and analyze the model structure': '获取并分析模型结构',
    'Optimize DAX formulas': '优化 DAX 公式',
    'Improve measure performance': '提升度量值性能',
    'Generate a data analysis report': '生成数据分析报告',
    'Create a data analysis report': '创建数据分析报告',
    'Clear history': '清理历史',
  };
  for (const [en, zh] of Object.entries(cases)) {
    assert.equal(w.nexusT(en), zh, `缺少/错误翻译: ${en}`);
  }
});

test('聊天欢迎卡片不被 shouldSkip 跳过，而真实消息内容仍跳过', () => {
  // 用 stub 模拟 closest() 选择器匹配
  const node = textNode('New chat');
  node.parentElement = { tagName: 'DIV', closest: sel => sel.includes('.nexus-suggestion-title') ? {} : null };
  const msg = textNode('Hello, this is the assistant reply');
  msg.parentElement = { tagName: 'DIV', closest: sel => sel.includes('shiny-chat-container') ? {} : null };
  const d = walkerDoc([node, msg]);
  const w = load(d);
  w.nexusApplyLang('zh');
  assert.equal(node.nodeValue, '新建对话', '欢迎卡片应被翻译');
  assert.equal(msg.nodeValue, 'Hello, this is the assistant reply', '真实消息不应被翻译');
});
