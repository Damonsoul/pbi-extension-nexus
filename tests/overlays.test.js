/* 对话页浮层 + 确认框回归测试。
 *
 * 用户反馈：
 *   1) 对话界面的「权限控制」按钮没法点击 —— 根因是 #toolPermissionPanel 等
 *      offcanvas/modal 被错误地嵌在带 d-none 的 #page-settings 内，页面隐藏时
 *      浮层跟着 display:none，点击后什么也不出现。
 *   2) 清理历史按钮的二次确认点「取消」仍然清空 —— 根因是
 *      tauri-plugin-dialog 的 init-iife 把 window.confirm 重写成 async 函数，
 *      `if (!confirm(...))` 对 Promise 取反恒为 false，守卫永远放行。
 *
 * 这里锁定两处结构，避免回归。
 *
 * 运行：node --test tests/overlays.test.js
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

// 对话页与设置页里被引用、可跨页弹出的浮层。
const OVERLAY_IDS = [
  'toolPermissionPanel', 'toolApprovalModal', 'previewModal',
  'copyableErrorModal', 'editorModal', 'pkgMetaModal',
  'fnEditorModal', 'fnFromMeasureModal', 'fieldParamModal', 'qrModal',
];

function insideHiddenPage(el, dom) {
  let c = el;
  while (c && c.tagName !== 'BODY') {
    if (c.classList && c.classList.contains('page')) return c.id;
    c = c.parentElement;
  }
  return null;
}

test('全部浮层（offcanvas/modal）位于 body 层，不被任何页面包裹', () => {
  const dom = new JSDOM(html);
  const d = dom.window.document;
  for (const id of OVERLAY_IDS) {
    const el = d.getElementById(id);
    assert.ok(el, `#${id} 必须存在`);
    const page = insideHiddenPage(el, dom);
    assert.strictEqual(page, null, `#${id} 被嵌在页面 #${page} 内；该页面隐藏时浮层也会隐藏，无法显示`);
  }
});

test('对话页存在且包含「权限」按钮与清空历史按钮', () => {
  const dom = new JSDOM(html);
  const d = dom.window.document;
  const chatPage = d.getElementById('page-chat');
  assert.ok(chatPage, '#page-chat 必须存在');
  const buttons = [...chatPage.querySelectorAll('button')];
  const perm = buttons.find(b => (b.textContent || '').includes('Permissions'));
  assert.ok(perm, '对话页必须有 Permissions 按钮');
  assert.strictEqual(perm.getAttribute('data-bs-target'), '#toolPermissionPanel');
  const clear = buttons.find(b => (b.textContent || '').includes('Clear history'));
  assert.ok(clear, '对话页必须有 Clear history 按钮');
});

test('bridge.js 暴露 window.nexusConfirm 并在加载时恢复同步 confirm', () => {
  assert.ok(bridge.includes('window.nexusConfirm'), 'bridge.js 必须暴露 window.nexusConfirm');
  // 恢复逻辑通过隐藏 iframe 取回原生 confirm
  assert.ok(/createElement\(["']iframe["']\)/.test(bridge), 'bridge.js 需用 iframe 恢复同步 confirm');
  assert.ok(/window\.confirm =/.test(bridge), 'bridge.js 需把原生 confirm 写回 window');
});

test('bridge.js 的 nexusConfirm 优先走 Tauri dialog 插件，失败回退原生', () => {
  assert.ok(/tauri\.dialog\.confirm/.test(bridge), 'nexusConfirm 应优先调 __TAURI__.dialog.confirm');
  assert.ok(/return window\.confirm/.test(bridge), '插件不可用时应回退原生 confirm');
});

test('自检按钮存在且绑定 runSelfCheck，后端命令返回 items', () => {
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'frontend', 'index.html'), 'utf8');
  assert.match(html, /id="selfcheck-list"/, '设置页缺少自检结果容器');
  assert.match(html, /onclick="runSelfCheck\(\)"/, '设置页缺少自检按钮');

  const store = fs.readFileSync(path.join(root, 'frontend', 'js', 'store.js'), 'utf8');
  assert.match(store, /appBridge\.api\.run_self_check\(\)/, '前端未调用 run_self_check');

  // 后端必须返回 items 数组，否则前端归一化后是空数组，界面看起来「点了没反应」。
  const rust = fs.readFileSync(path.join(root, 'src', 'commands.rs'), 'utf8');
  const start = rust.indexOf('pub fn util_self_check');
  assert.ok(start > 0, '找不到 util_self_check');
  const body = rust.slice(start, start + 8000);
  assert.match(body, /"items":\s*items/, 'util_self_check 未返回 items');
  assert.match(body, /"webview2"/, '自检未覆盖 WebView2');
  assert.match(body, /"local_lib"/, '自检未覆盖本地库路径');
  assert.match(body, /"runtime"/, '自检未覆盖运行时');
});

test('clearCurrentSessionHistory 使用异步 nexusConfirm 且 await 其结果', () => {
  const fn = chat.match(/async function clearCurrentSessionHistory\(\)[\s\S]*?\n\}/);
  assert.ok(fn, 'chat.js 必须有 clearCurrentSessionHistory');
  const body = fn[0];
  assert.ok(/await nexusConfirm\(/.test(body), '必须 await nexusConfirm 而非调用同步 confirm');
  assert.ok(/if \(!ok\) return;/.test(body), '返回 false 时必须中止清理');
  assert.ok(!/\bif \(!confirm\(/.test(body), '不得再使用同步 confirm 守卫');
});
