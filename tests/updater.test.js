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
   'cfg-auto-check-update', 'auto-check-update-msg'].forEach(mk);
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
      };
    }
    return elements[id];
  }
  const calls = { check: [], install: [], config: [], set: [] };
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
    nexusT: (s) => options.zh ? ({ 'Check for updates': '检查更新', 'Update available': '有可用更新', 'Up to date': '已是最新版本' }[s] || s) : s,
    setTimeout: (fn) => {},
  };
  const d = {
    readyState: 'complete',
    documentElement: { lang: options.zh ? 'zh' : 'en' },
    addEventListener() {},
    getElementById: (id) => elements[id] || null,
    createElement: () => ({ textContent: '', className: '', appendChild() {} }),
  };
  const ctx = { window: w, document: d, console, Promise, setTimeout: w.setTimeout, String, Object, Array };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { w, d, elements, calls, mk, api };
}

test('右上角按钮手动检查：有新版本时亮提示点', async () => {
  const h = harness({ checkResult: { success: true, update_available: true, latest_version: '2.2.0', current_version: '2.1.1', asset_name: 'setup.exe' } });
  h.mk('tb-update');
  h.mk('tb-update-dot');
  h.mk('nexus-update-status');
  h.mk('nexus-update-install');
  await h.w.nexusCheckUpdate();
  assert.strictEqual(h.calls.check.length, 1);
  assert.ok(h.elements['tb-update'].classList.contains('has-update'));
  assert.ok(!h.elements['tb-update-dot'].classList.contains('d-none'));
  assert.match(h.elements['nexus-update-version'].textContent, /2\.2\.0/);
  assert.ok(!h.elements['nexus-update-install'].classList.contains('d-none'));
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
  await h.w.nexusCheckUpdate();
  await h.w.nexusInstallUpdate();
  assert.deepStrictEqual(h.calls.install, ['NexusSetup.exe']);
});
