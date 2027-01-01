/* 本地库「导入 .daxlib」回归测试。
 *
 * 之前 lib_import 不接收 overwrite，后端也从不返回 conflict：导入同名包时
 * 直接静默覆盖用户本地包，前端的“是否覆盖”确认分支永远不会触发。
 * 这里锁定：
 *   1. store.js importLocalPackage 在冲突时确认 → 以 overwrite=true 重试；
 *   2. 用户取消 → 不覆盖、不提示已导入；
 *   3. bridge.js 把 overwrite 传给 lib_import，并把 conflict/package/path 透传回前端；
 *   4. 导入成功时函数数量取自后端返回的 functions。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const store = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'js', 'store.js'), 'utf8');
const sStart = store.indexOf('async function importLocalPackage');
const sEnd = store.indexOf('async function exportLocalPackage');
assert.ok(sStart >= 0 && sEnd > sStart, 'store.js 中缺少 importLocalPackage');
const snippet = store.slice(sStart, sEnd);

function makeStoreCtx(api, confirmResult) {
  const toasts = [];
  const ctx = {
    window: { appBridge: { api } },
    appBridge: { api },
    nexusConfirm: async () => confirmResult,
    toast: (m) => toasts.push(String(m)),
    storeDataCache: { 0: null, 1: { Old: {} } },
    storePromises: { 0: null, 1: null },
    currentMode: 0,
    switchStoreMode: async () => {},
    console,
  };
  vm.createContext(ctx);
  vm.runInContext(snippet, ctx);
  return { ctx, toasts };
}

test('导入冲突：用户确认后以 overwrite=true 重试并提示已覆盖', async () => {
  const calls = [];
  const api = {
    import_local_package: async (p, ow) => {
      calls.push([p, ow]);
      if (calls.length === 1) return { success: false, conflict: true, package: 'HtmlKit', path: 'C:/pkg.daxlib' };
      return { success: true, path: p, package: 'HtmlKit', version: '1.2.0', functions: 3, overwritten: !!ow };
    },
  };
  const { ctx, toasts } = makeStoreCtx(api, true);
  await ctx.importLocalPackage();
  assert.strictEqual(calls.length, 2);
  assert.deepStrictEqual(calls[0], [null, false]);
  assert.deepStrictEqual(calls[1], ['C:/pkg.daxlib', true]);
  assert.match(toasts.join(' '), /Overwritten import: HtmlKit/);
  assert.match(toasts.join(' '), /3 functions/);
});

test('导入冲突：用户取消时不重试也不提示已导入', async () => {
  const calls = [];
  const api = {
    import_local_package: async (p, ow) => {
      calls.push([p, ow]);
      return { success: false, conflict: true, package: 'HtmlKit', path: 'C:/pkg.daxlib' };
    },
  };
  const { ctx, toasts } = makeStoreCtx(api, false);
  await ctx.importLocalPackage();
  assert.strictEqual(calls.length, 1);
  assert.ok(!toasts.some((t) => /Imported|Overwritten/.test(t)));
});

test('导入成功：直接提示包名、版本与函数数量', async () => {
  const api = {
    import_local_package: async () => ({ success: true, package: 'NewPkg', version: '1.0.0', functions: 3 }),
  };
  const { ctx, toasts } = makeStoreCtx(api, true);
  await ctx.importLocalPackage();
  assert.match(toasts.join(' '), /Imported: NewPkg（v1\.0\.0，3 functions\)/);
});

function loadBridge(invoke) {
  const code = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'bridge.js'), 'utf8');
  const window = {
    dispatchEvent: () => {},
    addEventListener: () => {},
    __TAURI_INTERNALS__: { invoke },
    __TAURI__: { event: { listen: async () => () => {} } },
  };
  const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
  const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', code + '\n;return window.appBridge;');
  return fn(window, document, { getItem: () => null, setItem: () => {} }, async () => ({ ok: false }), class Event {});
}

test('bridge：冲突响应透传 conflict/package/path，并携带 overwrite=false', async () => {
  const invokes = [];
  const api = loadBridge(async (cmd, args) => {
    invokes.push([cmd, args]);
    return { success: false, conflict: true, package: 'HtmlKit', error: '本地库中已存在同名包：HtmlKit' };
  }).api;
  const res = await api.import_local_package('C:/pkg.daxlib', false);
  assert.strictEqual(invokes[0][0], 'lib_import');
  assert.deepStrictEqual(invokes[0][1], { path: 'C:/pkg.daxlib', overwrite: false });
  assert.strictEqual(res.success, false);
  assert.strictEqual(res.conflict, true);
  assert.strictEqual(res.package, 'HtmlKit');
  assert.strictEqual(res.path, 'C:/pkg.daxlib');
});

test('bridge：覆盖导入时传 overwrite=true，成功返回函数数量与版本', async () => {
  const invokes = [];
  const api = loadBridge(async (cmd, args) => {
    invokes.push([cmd, args]);
    return { success: true, info: { id: 'HtmlKit', version: '1.2.0' }, functions: 3 };
  }).api;
  const res = await api.import_local_package('C:/pkg.daxlib', true);
  assert.deepStrictEqual(invokes[0][1], { path: 'C:/pkg.daxlib', overwrite: true });
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.functions, 3);
  assert.strictEqual(res.version, '1.2.0');
  assert.strictEqual(res.overwritten, true);
});
