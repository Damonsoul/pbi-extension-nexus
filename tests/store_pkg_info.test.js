/* 本地库「Package info」按钮回归测试。
 *
 * 用户反馈点击包信息后窗口“崩溃卡死”。这里在 VM 沙箱里直接调用
 * openPkgMeta，锁定三种必须永不卡死的路径：
 *   1. 桥接 API 缺失 → 立刻 toast 返回，不抛异常；
 *   2. 后端 promise 永不 settle → 超时后 toast 返回；
 *   3. 正常返回 → 填满 modal 字段并 show()。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const store = fs.readFileSync(
  path.join(__dirname, '..', 'frontend', 'js', 'store.js'), 'utf8');
const start = store.indexOf('function ensurePkgMetaModal');
const end = store.indexOf('async function savePkgMeta');
assert.ok(start >= 0 && end > start, 'store.js 中缺少包信息 modal 逻辑');
const snippet = store.slice(start, end);

function makeCtx({ api, modal, fastTimeout = false }) {
  const toasts = [];
  const fields = {};
  const ctx = {
    window: {
      appBridge: api ? { api } : {},
      bootstrap: modal ? { Modal: { getOrCreateInstance: () => modal } } : undefined,
    },
    bootstrap: modal ? { Modal: { getOrCreateInstance: () => modal } } : undefined,    document: {
      getElementById(id) {
        if (id === 'pkgMetaModal') return { tagName: 'DIV' };
        if (['pm-name', 'pm-version', 'pm-authors', 'pm-tags', 'pm-desc'].includes(id)) {
          if (!fields[id]) fields[id] = { value: '' };
          return fields[id];
        }
        return null;
      },
    },
    setTimeout: fastTimeout ? (fn) => { fn(); return 0; } : setTimeout,
    Promise,
    toast: (m) => toasts.push(String(m)),
    selectedPkgName: null,
    console,
  };
  vm.createContext(ctx);
  vm.runInContext(snippet, ctx);
  return { ctx, toasts, fields };
}

test('包信息按钮：桥接 API 缺失时立即返回且不抛异常', async () => {
  const { ctx, toasts } = makeCtx({ api: null, modal: { show() {} } });
  await ctx.openPkgMeta('HtmlKit');
  assert.match(toasts.join(' '), /Backend API unavailable/);
});

test('包信息按钮：后端不响应时超时返回（不永久卡死）', async () => {
  const { ctx, toasts } = makeCtx({
    api: { get_local_package_meta: () => new Promise(() => {}) },
    modal: { show() {} },
    fastTimeout: true,
  });
  await ctx.openPkgMeta('HtmlKit');
  assert.match(toasts.join(' '), /timed out/);
});

test('包信息按钮：正常返回时填满字段并打开 modal', async () => {
  const shown = [];
  const { ctx, fields } = makeCtx({
    api: {
      get_local_package_meta: async () => ({
        success: true, package: 'HtmlKit', version: '2.1.0',
        authors: 'User', description: '中文描述', tags: ['HTML', 'Layout'],
      }),
    },
    modal: { show: () => shown.push(true) },
  });
  await ctx.openPkgMeta('HtmlKit');
  assert.strictEqual(shown.length, 1);
  assert.strictEqual(fields['pm-desc'].value, '中文描述');
});
