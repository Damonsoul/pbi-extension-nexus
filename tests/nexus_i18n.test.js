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

// ---- 设置页（#page-settings）中文化回归 ----
// 用户在中文界面下反馈设置页仍有英文说明文字，这里锁定本次补齐的关键词条。
test('设置页说明文字与标签都有中文词条（英文源 → 中文）', () => {
  const w = load(doc());
  const cases = {
    'Add, delete or switch profiles. The selected profile supplies the provider, model and keys below.': '新增、删除或切换模型配置。下方使用的厂商、模型和密钥由当前选中的配置提供。',
    'Add an API key for more stable results, or use the built-in free engines.': '填写 API 密钥可获得更稳定的结果，也可以直接使用内置免费引擎。',
    'Web search works without configuration using built-in free engines. If an API key is provided below, it becomes the': '联网搜索无需任何配置，直接使用内置免费引擎。如果在下方填写了 API 密钥，它会成为',
    'search method (more stable and structured results). Among them,': '检索方式（结果更稳定、更结构化）。其中，',
    'When configured, this becomes the highest-priority search provider and returns structured real-time results. Apply:': '配置后将成为最高优先级的搜索提供方，返回结构化的实时结果。申请：',
    'Tavily API Key': 'Tavily API 密钥',
    'Serper API Key': 'Serper API 密钥',
    '. Results are ranked by official domain, query coverage and cross-engine validation. Untrusted content is never treated as instructions.': '。结果按官方域名、查询覆盖度与多引擎交叉验证排序。不可信内容绝不会被当作指令。',
    'When approaching the context window limit, older turns are condensed into a summary before sending a new message (same mechanism as': '接近上下文窗口上限时，发送新消息前会先把较早的对话压缩成摘要（机制同',
    'A lower threshold compresses earlier and saves tokens but loses detail.': '阈值越低压缩越早、越省 token，但细节丢失也越多。',
    'Leave the context window at': '将上下文窗口设为',
    'Too low: frequent “no response” errors. Too high: longer waits after network failures. The default is usually fine.': '太低：容易频繁出现「无响应」错误。太高：网络故障后等待时间更长。一般保持默认即可。',
    'Adds Nexus to the Power BI Desktop External Tools ribbon so it can be launched from inside Power BI.': '把 Nexus 加入 Power BI Desktop 的外部工具功能区，可直接在 Power BI 内启动。',
    'Keys are stored locally only.': '密钥仅保存在本机配置中。',
    'Breadcrumb': '面包屑导航',
    'Settings sections': '设置分区',
    'WeChat Pay QR code': '微信支付二维码',
    'Alipay QR code': '支付宝二维码',
  };
  for (const [en, zh] of Object.entries(cases)) {
    assert.equal(w.nexusT(en), zh, `缺少/错误翻译: ${en}`);
  }
});

test('消息平台卡片字段在中文界面下不再原样显示英文', () => {
  const w = load(doc());
  const cases = {
    'Platform': '平台',
    'Bot Token': '机器人 Token',
    'Chat ID': '会话 ID',
    'Channel ID': '频道 ID',
    'App ID': '应用 ID',
    'App Secret': '应用密钥',
    'e.g. Team alerts': '例如：团队告警',
    'Enabled': '已启用',
    'Disabled': '已禁用',
  };
  for (const [en, zh] of Object.entries(cases)) {
    assert.equal(w.nexusT(en), zh, `缺少/错误翻译: ${en}`);
  }
});

test('设置页动态提示（保存 / 测试 / 恢复备份）都有中文词条', () => {
  const w = load(doc());
  const cases = {
    'Save failed:': '保存失败：',
    'Test failed:': '测试失败：',
    'Configuration deleted': '配置已删除',
    'Select a profile to delete first': '请先选择要删除的配置',
    'Delete the selected model profile? This cannot be undone.': '确定删除选中的模型配置？此操作不可撤销。',
    'Loading models...': '正在加载模型…',
    '— Unavailable (enter manually) —': '— 不可用（请手动输入）—',
    'Testing...': '测试中…',
    'Unnamed profile': '未命名配置',
    'Extra parameters JSON is invalid:': '附加参数 JSON 格式无效：',
    'Agnes key saved': 'Agnes 密钥已保存',
    'Web search settings saved': '联网搜索设置已保存',
    'Querying search engines in parallel…': '正在并行查询各搜索引擎…',
    'Sample results:': '示例结果：',
    '(resolving...)': '（解析中…）',
    '(leave empty to keep the saved value; never echoed)': '（留空则保持已保存的值，不会回显）',
    'Failed to read sync and backup status:': '读取同步与备份状态失败：',
  };
  for (const [en, zh] of Object.entries(cases)) {
    assert.equal(w.nexusT(en), zh, `缺少/错误翻译: ${en}`);
  }
});

test('带占位符的设置页提示词条中英都保留占位符', () => {
  const w = load(doc());
  const cases = [
    ['Saved: {timeout}s, retry {retry} (takes effect immediately, no restart needed)', ['{timeout}', '{retry}']],
    ['Saved: auto-compact at {ratio}% (window {window})', ['{ratio}', '{window}']],
    ['Custom unit price "{field}" must be a non-negative number (USD / million tokens).', ['{field}']],
    ['{count} items · {ms}ms', ['{count}', '{ms}']],
    ['{count} rows', ['{count}']],
    ['{model} (custom)', ['{model}']],
    ['Restore backup「{name}」? A snapshot is created before restoring, so you can undo it later with "-restore snapshot".', ['{name}']],
  ];
  for (const [en, slots] of cases) {
    const zh = w.nexusT(en);
    assert.notEqual(zh, en, `缺少翻译: ${en}`);
    for (const s of slots) assert.ok(zh.includes(s), `译文缺少占位符 ${s}: ${zh}`);
  }
});

test('data-i18n-placeholder 与 alt 属性会被翻译并可切回英文', () => {
  const ph = attrEl({ placeholder: 'e.g. Team alerts' });
  ph.dataset = { i18nPlaceholder: 'e.g. Team alerts' };
  const img = attrEl({ alt: 'Alipay QR code' });
  const d = walkerDoc([], [ph, img]);
  const w = load(d);
  w.nexusApplyLang('zh');
  assert.equal(ph._store.placeholder, '例如：团队告警');
  assert.equal(img._store.alt, '支付宝二维码');
  w.nexusApplyLang('en');
  assert.equal(ph._store.placeholder, 'e.g. Team alerts');
  assert.equal(img._store.alt, 'Alipay QR code');
});
