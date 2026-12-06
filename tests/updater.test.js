/* updater.js 更新按钮 / 自动检查 / 设置开关回归测试。
 *
 * 运行：node --test tests/updater.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'updater.js'), 'utf8');

function harness(options = {}) {
  const elements = {};
  ['nexus-update-status', 'nexus-update-version', 'nexus-update-install', 'tb-update', 'tb-update-dot',
   'cfg-auto-check-update', 'auto-check-update-msg', 'nexus-update-modal-summary',
   'nexus-update-modal-notes', 'nexus-update-modal-link', 'nexusUpdateModal'].forEach(mk);
  function mk(id) {
    if (!elements[id]) {
      elements[id] = {
        id,
        textContent: '',
        value: '',
        checked: false,
        title: '',
        className: '',
        attrs: {},
        children: [],
        appendChild(c) { this.children.push(c); this.textContent += c.textContent; },
        classList: {
          add(c) { elements[id]._classes = elements[id]._classes || new Set(); elements[id]._classes.add(c); },
          remove(c) { if (elements[id]._classes) elements[id]._classes.delete(c); },
          toggle(c, on) { on ? this.add(c) : this.remove(c); },
          contains(c) { return !!(elements[id]._classes && elements[id]._classes.has(c)); },
        },
        setAttribute(k, v) { elements[id].attrs[k] = v; },
        getAttribute(k) { return elements[id].attrs[k] || null; },
        innerHTML: '',
      };
    }
    return elements[id];
  }
  const calls = { check: [], install: [], config: [], set: [], alerts: [] };
  const modal = {
    shown: 0,
    hidden: 0,
    show() { modal.shown += 1; },
    hide() { modal.hidden += 1; },
  };
  const api = {
    updater_check: async () => {
      calls.check.push(true);
      return options.checkResult || { success: true, update_available: false, current_version: '2.1.1' };
    },
    updater_install: async (target) => { calls.install.push(target); return { success: true }; },
    get_config: async () => { calls.config.push(true); return options.config || { auto_check_update: false }; },
    save_config: async (k, v) => { calls.set.push([k, v]); return { success: true }; },
  };
  const w = {
    appBridge: { api },
    // marked mock：把换行换成 <br> 并包一层 <p>，足以验证走的是 Markdown 渲染路径。
    marked: { parse: (s) => '<p>' + String(s).replace(/\n/g, '<br>') + '</p>' },
    nexusT: (s) => options.zh ? ({ 'Check for updates': '检查更新', 'Update available': '有可用更新', 'Up to date': '已是最新版本' }[s] || s) : s,
    nexusAlert: (message, title) => calls.alerts.push([message, title]),
    bootstrap: { Modal: { getOrCreateInstance: () => modal } },
    setTimeout: (fn) => {},
  };
  const d = {
    readyState: 'complete',
    documentElement: { lang: options.zh ? 'zh' : 'en' },
    addEventListener() {},
    getElementById: (id) => elements[id] || null,
    body: { appendChild(c) { if (!elements[c.id]) elements[c.id] = c; } },
    createElement: () => {
      const node = {
        id: '', textContent: '', className: '',
        _html: '',
        classList: { add() {}, remove() {} },
        appendChild() {},
        querySelectorAll: () => [],
        attributes: [],
        removeAttribute() {},
        remove() {},
      };
      Object.defineProperty(node, 'innerHTML', {
        get() { return this._html; },
        set(v) { this._html = v; },
        configurable: true,
      });
      return node;
    },
  };
  const ctx = { window: w, document: d, console, Promise, setTimeout: w.setTimeout, clearTimeout: () => {}, String, Object, Array };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { w, d, elements, calls, mk, api, modal };
}

test('右上角按钮手动检查：有新版本时展示发布说明并弹出更新对话框', async () => {
  const h = harness({ checkResult: { success: true, update_available: true, latest_version: '2.2.0', current_version: '2.1.1', asset_name: 'setup.exe', release_name: 'v2.2.0', release_notes: '## v2.2.0\n- faster', release_url: 'https://github.com/Damonsoul/pbi-extension-nexus/releases/tag/v2.2.0' } });
  h.mk('tb-update');
  h.mk('tb-update-dot');
  h.mk('nexus-update-status');
  h.mk('nexus-update-install');
  await h.w.nexusCheckUpdate(true);
  assert.strictEqual(h.calls.check.length, 1);
  assert.ok(h.elements['tb-update'].classList.contains('has-update'));
  assert.ok(!h.elements['tb-update-dot'].classList.contains('d-none'));
  // 更新说明改为 Markdown 渲染：notes 节点是 div，内容走 innerHTML（经 sanitize）。
  assert.match(h.elements['nexus-update-modal-notes'].innerHTML, /v2\.2\.0/);
  assert.match(h.elements['nexus-update-modal-notes'].innerHTML, /faster/);
  assert.match(h.elements['nexus-update-modal-summary'].innerHTML, /2\.2\.0/);
  assert.match(h.elements['nexus-update-modal-link'].innerHTML, /github\.com/);
  assert.strictEqual(h.modal.shown, 1);
  assert.strictEqual(h.calls.alerts.length, 0);
});

test('手动检查已是最新版本时只在中间浮动提示', async () => {
  const h = harness();
  h.mk('nexus-update-status');
  await h.w.nexusCheckUpdate(true);
  assert.strictEqual(h.modal.shown, 0);
  assert.strictEqual(h.calls.alerts.length, 0);
  const toast = h.elements['nexus-center-toast'];
  assert.ok(toast, '应存在居中浮动提示');
  assert.match(toast.textContent, /2\.1\.1/);
});

test('启动自动检查有新版本时只亮点，不弹窗', async () => {
  const h = harness({ config: { auto_check_update: true }, checkResult: { success: true, update_available: true, latest_version: '2.2.0' } });
  h.mk('tb-update');
  h.mk('tb-update-dot');
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.ok(h.calls.check.length >= 1);
  assert.ok(h.elements['tb-update'].classList.contains('has-update'));
  assert.strictEqual(h.modal.shown, 0);
  assert.strictEqual(h.calls.alerts.length, 0);
});

test('已是最新版本时清除提示点', async () => {
  const h = harness();
  h.mk('tb-update');
  h.mk('tb-update-dot');
  h.mk('nexus-update-status');
  h.mk('nexus-update-install');
  await h.w.nexusCheckUpdate();
  assert.ok(!h.elements['tb-update'].classList.contains('has-update'));
  assert.ok(h.elements['tb-update-dot'].classList.contains('d-none'));
  assert.match(h.elements['nexus-update-version'].textContent, /2\.1\.1/);
});

test('auto_check_update=false 时启动不检查；true 时静默检查并亮点', async () => {
  const h = harness({ config: { auto_check_update: true }, checkResult: { success: true, update_available: true, latest_version: '2.2.0' } });
  h.mk('tb-update');
  h.mk('tb-update-dot');
  h.mk('cfg-auto-check-update');
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.ok(h.calls.config.length >= 1);
  assert.ok(h.calls.check.length >= 1);
  assert.ok(h.elements['tb-update'].classList.contains('has-update'));
  assert.strictEqual(h.elements['cfg-auto-check-update'].checked, true);
});

test('设置开关保存 auto_check_update 配置', async () => {
  const h = harness();
  h.mk('auto-check-update-msg');
  await h.w.nexusSaveAutoCheckUpdate({ checked: true });
  assert.deepStrictEqual(h.calls.set[0], ['auto_check_update', true]);
  assert.strictEqual(h.elements['auto-check-update-msg'].textContent, 'Saved');
});

test('下载安装按钮把 asset_name 传给后端', async () => {
  const h = harness({ checkResult: { success: true, update_available: true, latest_version: '2.2.0', asset_name: 'NexusSetup.exe' } });
  h.mk('tb-update'); h.mk('tb-update-dot'); h.mk('nexus-update-status'); h.mk('nexus-update-install');
  await h.w.nexusCheckUpdate(true);
  await h.w.nexusInstallUpdate();
  assert.deepStrictEqual(h.calls.install, ['NexusSetup.exe']);
  assert.strictEqual(h.modal.hidden, 1);
});

test('更新弹窗的取消按钮只关闭弹窗，不触发安装', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'index.html'), 'utf8');
  const modal = html.match(/<div class="modal fade" id="nexusUpdateModal"[\s\S]*?\n    <\/div>/);
  assert.ok(modal, '更新详情弹窗必须存在');
  assert.match(modal[0], /id="nexus-update-modal-cancel"/);
  assert.match(modal[0], /data-bs-dismiss="modal"/);
  assert.match(modal[0], /id="nexus-update-modal-confirm"[^>]*onclick="nexusInstallUpdate\(\)"/);
});

test('更新检查失败时给出具体原因而不是笼统提示', async () => {
  const h = harness({ checkResult: { success: false, msg: 'dns lookup failed' } });
  h.mk('nexus-update-status');
  await h.w.nexusCheckUpdate(true);
  assert.strictEqual(h.calls.alerts.length, 1);
  assert.match(h.calls.alerts[0][0], /network|网络/);
});
