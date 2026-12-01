/* 会话标题自动生成 + 失败卡片按钮回归测试。
 *
 * 用户反馈（2026-12）：
 *   1) 「对话的标题怎么不会自动生成了，都是 New Chat」—— Rust 迁移丢失了
 *      Python chat_stream_v2 首条消息后的 AI 标题生成（_auto_generate_title +
 *      evaluate_js 推送 _nexus_autoTitle），record.json 里 meta.title 一直是
 *      「新对话」。补齐链路：bridge.js chat_stream_v2 调 conv_auto_title，
 *      后端落盘 + emit chat-auto-title，事件桥转发 window._nexus_autoTitle。
 *   2) 「这里点击 retry 没反应，close 也没反应」—— 失败卡片经 shinychat
 *      hast->React 管道渲染，inline onclick 变成字符串值 prop 永不触发。
 *      改为 data-nexus-error-action + document 级事件委托。
 *
 * 运行：node --test tests/title_and_error_card.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'frontend', 'index.html'), 'utf8');
const bridge = fs.readFileSync(path.join(ROOT, 'frontend', 'bridge.js'), 'utf8');
const chat = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'chat.js'), 'utf8');
const rustCommands = fs.readFileSync(path.join(ROOT, 'src', 'commands.rs'), 'utf8');
const rustLib = fs.readFileSync(path.join(ROOT, 'src', 'lib.rs'), 'utf8');

/* ---------------- 标题自动生成 ---------------- */

test('chat_stream_v2 首条消息成功后调用 conv_auto_title（不阻塞主流程）', () => {
  const m = bridge.match(/async function chat_stream_v2[\s\S]*?\n    \}/);
  assert.ok(m, 'chat_stream_v2 必须存在');
  assert.match(m[0], /conv_auto_title/, '必须在成功响应后调用 conv_auto_title');
  assert.match(m[0], /\.catch\(\(\) => \{\}\)/, '调用必须 fire-and-forget，不因标题失败打断对话');
});

test('bridge 事件桥监听 chat-auto-title 并转发 _nexus_autoTitle', () => {
  const m = bridge.match(/ev\.listen\("chat-auto-title"[\s\S]*?\n            \}\);/);
  assert.ok(m, '事件桥必须监听 chat-auto-title');
  assert.match(m[0], /_nexus_autoTitle/, '必须转发到 window._nexus_autoTitle');
});

test('chat.js 保留 _nexus_autoTitle 回调（本地状态 + 历史抽屉刷新）', () => {
  assert.match(chat, /window\._nexus_autoTitle = function/, '_nexus_autoTitle 回调必须保留');
  assert.match(chat, /refreshHistoryDrawer\(\)/, '回调必须刷新历史抽屉');
});

test('Rust 提供 conv_auto_title 命令：条件判定 + 落盘 + 事件推送', () => {
  const start = rustCommands.indexOf('pub async fn conv_auto_title');
  assert.ok(start > 0, 'commands.rs 缅少 conv_auto_title');
  const body = rustCommands.slice(start, start + 12000);
  assert.match(body, /should_generate/, '必须先判定触发条件');
  assert.match(body, /rename_conversation/, '生成后必须落盘 record.json');
  assert.match(body, /"chat-auto-title"/, '必须 emit chat-auto-title 事件');
  assert.match(body, /auxInput/, '辅助调用用量须计入会话统计');
  assert.ok(rustLib.includes('commands::conv_auto_title'), 'lib.rs 必须注册该命令');
});

test('title_gen 纯逻辑存在触发条件与 PBI 前缀兜底', () => {
  const p = path.join(ROOT, 'src', 'core', 'title_gen.rs');
  assert.ok(fs.existsSync(p), 'src/core/title_gen.rs 必须存在');
  const src = fs.readFileSync(p, 'utf8');
  assert.match(src, /pub fn should_generate/);
  assert.match(src, /pub fn ensure_pbi_prefix/);
});

/* ---------------- 失败卡片按钮（Retry / Close） ---------------- */

test('失败卡片按钮不再使用 inline onclick（shinychat React 管道下永不触发）', () => {
  const m = chat.match(/function nexusHandleSendFailure[\s\S]*?\n\}/);
  assert.ok(m, 'nexusHandleSendFailure 必须存在');
  assert.doesNotMatch(m[0], /onclick=/, '卡片 HTML 不得包含 inline onclick');
  assert.match(m[0], /data-nexus-error-action="retry"/, 'Retry 按钮须带 data-nexus-error-action');
  assert.match(m[0], /data-nexus-error-action="dismiss"/, 'Close 按钮须带 data-nexus-error-action');
});

test('chat.js 注册 document 级事件委托且幂等', () => {
  assert.match(chat, /function nexusInitErrorCardActions/, '委托注册函数必须存在');
  assert.match(chat, /document\.addEventListener\('click'/, '必须在 document 上监听 click');
  assert.match(chat, /__nx_error_actions_bound/, '注册必须幂等（重复调用安全）');
});

test('委托点击真正触发 retry / dismiss（JSDOM 模拟）', () => {
  const dom = new JSDOM('<!doctype html><body><div class="nexus-error-card">' +
    '<button class="btn" data-nexus-error-action="retry">Retry</button>' +
    '<button class="btn" data-nexus-error-action="dismiss">Close</button></div></body>');
  const d = dom.window.document;
  const calls = [];
  // 模拟 chat.js 暴露的全局回调
  dom.window.retryLastMessage = () => calls.push('retry');
  dom.window.dismissLastError = () => calls.push('dismiss');
  d.body.appendChild(d.createElement('div')); // 点击目标之外的空白处

  // 复刻 chat.js 的委托实现（源码内嵌，避免执行整个 2900 行脚本）
  const src = chat.match(/function nexusInitErrorCardActions[\s\S]*?\n\}\n/);
  assert.ok(src, '委托函数源码必须可提取');
  dom.window.__nx_error_actions_bound = false;
  const fn = new dom.window.Function('document', 'window', src[0] + '\nnexusInitErrorCardActions();');
  fn(d, dom.window);

  d.querySelector('[data-nexus-error-action="retry"]').click();
  d.querySelector('[data-nexus-error-action="dismiss"]').click();
  assert.deepStrictEqual(calls, ['retry', 'dismiss'], '点击必须分发到对应回调');

  // 幂等：再注册一次不应重复触发
  const fn2 = new dom.window.Function('document', 'window', src[0] + '\nnexusInitErrorCardActions();');
  fn2(d, dom.window);
  d.querySelector('[data-nexus-error-action="retry"]').click();
  assert.deepStrictEqual(calls, ['retry', 'dismiss', 'retry'], '重复注册不得重复分发');
});

test('失败卡片按钮可被无 JS 的 CSS 选择器命中（React 重渲染后仍有效）', () => {
  // 委托用 closest 查询，按钮本身无需持有处理器；只要卡片 DOM 结构在即可。
  const dom = new JSDOM('<div class="nexus-error-card"><div class="nexus-error-actions">' +
    '<button data-nexus-error-action="retry">Retry</button></div></div>');
  const btn = dom.window.document.querySelector('[data-nexus-error-action]');
  assert.ok(btn);
  assert.strictEqual(btn.closest('.nexus-error-card').className, 'nexus-error-card');
});

test('i18n：Retry 有中文映射，按钮文案随语言切换', () => {
  const i18n = fs.readFileSync(path.join(ROOT, 'frontend', 'nexus-i18n.js'), 'utf8');
  assert.match(i18n, /"Retry":\s*"重试"/, 'DICT.zh 必须含 Retry→重试');
  assert.match(i18n, /var LANG_KEY = "nexus_ui_lang";/, '语言键不得变更');
});

test('chat.js 版本号已提升（缓存刷新）', () => {
  assert.match(html, /js\/chat\.js\?v=7\.1[0-9]/, 'index.html 必须提升 chat.js 的 ?v= 版本');
});
