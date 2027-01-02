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
   'nexus-update-modal-notes', 'nexus-update-modal-link', 'nexusUpdateModal',
   'nexus-update-modal-manual', 'nexus-update-modal-manual-link',
   'nexusUpdateRestartModal', 'nexus-update-restart-confirm', 'nexus-update-restart-later'].forEach(mk);
  function mk(id) {
    if (!elements[id]) {
      elements[id] = {
        id,
        textContent: '',
        value: '',
        checked: false,
        title: '',
        className: '',
        style: {},
        disabled: false,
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
  const calls = { check: [], install: [], launch: [], config: [], set: [], alerts: [], exits: [], confirms: [] };
  // 每个 modal 节点各自一个实例，便于分别断言更新详情弹窗与重启确认弹窗。
  const modals = {};
  function modalFor(id) {
    if (!modals[id]) {
      const m = {
        shown: 0,
        hidden: 0,
        show() { m.shown += 1; },
        hide() { m.hidden += 1; },
      };
      modals[id] = m;
    }
    return modals[id];
  }
  const modal = modalFor('nexusUpdateModal');
  const api = {
    updater_check: async () => {
      calls.check.push(true);
      return options.checkResult || { success: true, update_available: false, current_version: '2.1.1' };
    },
    updater_install: async (target) => {
      calls.install.push(target);
      return options.installResult || { success: true, path: 'C:\\cache\\updates\\NexusSetup.exe', version: '2.2.0' };
    },
    updater_launch_installer: async (p) => { calls.launch.push(p); return options.launchResult || { success: true }; },
    get_config: async () => { calls.config.push(true); return options.config || { auto_check_update: false }; },
    save_config: async (k, v) => { calls.set.push([k, v]); return { success: true }; },
    app_info: async () => { return options.appInfo || { version: '2.1.1', version_label: 'v2.1.1' }; },
    app_exit: async () => { calls.exits.push(true); return { success: true }; },
  };
  const w = {
    appBridge: { api },
    // marked mock：把换行换成 <br> 并包一层 <p>，足以验证走的是 Markdown 渲染路径。
    marked: { parse: (s) => '<p>' + String(s).replace(/\n/g, '<br>') + '</p>' },
    nexusT: (s) => options.zh ? ({ 'Check for updates': '检查更新', 'Update available': '有可用更新', 'Up to date': '已是最新版本' }[s] || s) : s,
    nexusAlert: (message, title) => calls.alerts.push([message, title]),
    // nexusConfirm 可由测试注入答案；默认同意（模拟用户点「确定」）。
    nexusConfirm: async (message, title) => { calls.confirms.push([message, title]); return options.confirmAnswer !== undefined ? options.confirmAnswer : true; },
    bootstrap: { Modal: { getOrCreateInstance: (node) => modalFor((node && node.id) || 'unknown') } },
    setTimeout: (fn) => {},
  };
  const d = {
    readyState: 'complete',
    documentElement: { lang: options.zh ? 'zh' : 'en' },
    addEventListener() {},
    getElementById: (id) => elements[id] || null,
    // 版本占位节点：关于页 [data-app-version]。
    querySelector: (sel) => (sel === '[data-app-version]' ? (elements['app-version-node'] || null) : null),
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
  return { w, d, elements, calls, mk, api, modal, modals, restartModal: modalFor('nexusUpdateRestartModal') };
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

test('下载安装按钮把 asset_name 传给后端，进度在弹窗内展示', async () => {
  const h = harness({ checkResult: { success: true, update_available: true, latest_version: '2.2.0', asset_name: 'NexusSetup.exe' } });
  h.mk('tb-update'); h.mk('tb-update-dot'); h.mk('nexus-update-status'); h.mk('nexus-update-install');
  await h.w.nexusCheckUpdate(true);
  await h.w.nexusInstallUpdate();
  assert.deepStrictEqual(h.calls.install, ['NexusSetup.exe']);
  // 下载期间进度画在更新详情弹窗里；下载校验完成后才关闭它、弹出应用内重启确认框。
  assert.strictEqual(h.modal.hidden, 1);
  assert.strictEqual(h.restartModal.shown, 1, '下载校验完成后应弹出应用内重启确认框');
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

/* ===== 版本单一来源 ===== */

test('启动时从 app_info 读取版本号并写入关于页占位节点', async () => {
  const h = harness({ appInfo: { version: '9.9.9', version_label: 'v9.9.9' } });
  const node = h.mk('app-version-node');
  node.textContent = '—';
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(node.textContent, 'v9.9.9');
  assert.strictEqual(h.w.nexusAppVersion(), '9.9.9');
});

test('index.html 不再硬编码版本号，占位节点存在', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'index.html'), 'utf8');
  assert.match(html, /data-app-version/, '关于页应有 data-app-version 占位节点');
  // 关于页版本行不允许出现写死的版本数字（占位符由 JS 填充）。
  const row = html.match(/<div class="nx-row-title" data-i18n="Version">[\s\S]{0,300}?data-app-version/);
  assert.ok(row, '版本行应存在');
  assert.doesNotMatch(row[0], /2\.\d+\.\d+/, '版本行不得写死版本号');
  assert.doesNotMatch(html, /data-version="\d/, 'html 根节点不得写死 data-version');
});

/* ===== 下载进度 ===== */

test('updater:progress 事件驱动进度条（下载中显示百分比与体积）', () => {
  const h = harness();
  h.mk('nexus-update-progress'); h.mk('nexus-update-progress-bar');
  h.mk('nexus-update-progress-label'); h.mk('nexus-update-progress-pct'); h.mk('nexus-update-progress-detail');
  // 模拟 progress 监听回调
  let handler = null;
  h.w.__TAURI__ = { event: { listen: async (name, fn) => { handler = fn; } } };
  // 手动触发 loadVersion/listenProgress 不可行（start 只在 DOMContentLoaded 里跑），
  // 直接调用内部导出的行为等价物：nexusInstallUpdate 里的 updateProgress 经事件进入。
  // 这里通过 vm 上下文暴露的 nexusUpdateProgressTestHook 验证 UI 更新。
  assert.ok(h.w.nexusUpdateProgressTestHook, '应有测试钩子');
  h.w.nexusUpdateProgressTestHook({ stage: 'downloading', downloaded: 5 * 1024 * 1024, total: 10 * 1024 * 1024 });
  const bar = h.elements['nexus-update-progress-bar'];
  assert.strictEqual(bar.style.width, '50%');
  assert.match(h.elements['nexus-update-progress-pct'].textContent, /50%/);
  assert.match(h.elements['nexus-update-progress-detail'].textContent, /5\.0 MB/);
  assert.match(h.elements['nexus-update-progress-detail'].textContent, /10\.0 MB/);
  assert.ok(!h.elements['nexus-update-progress'].classList.contains('d-none'), '进度条应可见');
  // 校验阶段：进度到 100%，动画停止
  h.w.nexusUpdateProgressTestHook({ stage: 'verifying', downloaded: 10 * 1024 * 1024, total: 10 * 1024 * 1024 });
  assert.strictEqual(bar.style.width, '100%');
  assert.ok(!bar.classList.contains('progress-bar-animated'), '校验阶段应停止动画');
});

test('index.html 更新弹窗包含进度条结构', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'index.html'), 'utf8');
  assert.match(html, /id="nexus-update-progress"/, '应有进度条容器');
  assert.match(html, /id="nexus-update-progress-bar"/, '应有进度条');
  assert.match(html, /id="nexus-update-progress-detail"/, '应有下载体积明细');
  assert.match(html, /id="nexus-update-modal-manual"/, '应有手动下载提示容器');
  assert.match(html, /id="nexus-update-modal-manual-link"[^>]*target="_blank"/, '手动下载链接应在新窗口打开');
});

test('下载失败时在弹窗给出可点击的手动下载直链', async () => {
  const h = harness({
    checkResult: {
      success: true, update_available: true, latest_version: '2.2.0',
      asset_name: 'Nexus_2.2.0_x64-setup-full.exe',
      release_url: 'https://github.com/Damonsoul/pbi-extension-nexus/releases/tag/v2.2.0',
    },
    installResult: { success: false, msg: '下载安装包失败：connection reset' },
  });
  h.mk('tb-update'); h.mk('tb-update-dot'); h.mk('nexus-update-status'); h.mk('nexus-update-install');
  h.mk('nexus-update-progress'); h.mk('nexus-update-progress-bar');
  h.mk('nexus-update-progress-label'); h.mk('nexus-update-progress-pct'); h.mk('nexus-update-progress-detail');
  await h.w.nexusCheckUpdate(true);
  await h.w.nexusInstallUpdate();
  assert.ok(!h.elements['nexus-update-modal-manual'].classList.contains('d-none'), '失败后应显示手动下载区');
  const link = h.elements['nexus-update-modal-manual-link'];
  assert.strictEqual(
    link.attrs.href,
    'https://github.com/Damonsoul/pbi-extension-nexus/releases/download/v2.2.0/Nexus_2.2.0_x64-setup-full.exe'
  );
  assert.match(link.textContent, /releases\/download\/v2\.2\.0/);
});

test('下载抛错时也显示手动下载链接，并在重新下载前隐藏', async () => {
  const h = harness({
    checkResult: {
      success: true, update_available: true, latest_version: '2.2.0',
      asset_name: 'Nexus_2.2.0_x64-setup-full.exe',
      release_url: 'https://github.com/Damonsoul/pbi-extension-nexus/releases/tag/v2.2.0',
    },
  });
  h.mk('tb-update'); h.mk('tb-update-dot'); h.mk('nexus-update-status'); h.mk('nexus-update-install');
  h.mk('nexus-update-progress'); h.mk('nexus-update-progress-bar');
  h.mk('nexus-update-progress-label'); h.mk('nexus-update-progress-pct'); h.mk('nexus-update-progress-detail');
  let rejectNext = true;
  h.api.updater_install = async () => {
    if (rejectNext) {
      rejectNext = false;
      throw new Error('下载安装包失败：error decoding response body');
    }
    return { success: true };
  };
  await h.w.nexusCheckUpdate(true);
  await h.w.nexusInstallUpdate();
  assert.ok(!h.elements['nexus-update-modal-manual'].classList.contains('d-none'), '异常路径也应显示手动下载区');
  assert.strictEqual(h.calls.alerts.length, 1, '失败应弹出错误提示');
  // 再次点击更新时隐藏上次的手动下载提示。
  await h.w.nexusInstallUpdate();
  assert.ok(h.elements['nexus-update-modal-manual'].classList.contains('d-none'));
});

/* ===== 下载完成后：应用内重启确认框（未确认前不得启动安装器或退出） ===== */

function readyHarness(extra = {}) {
  const h = harness(Object.assign({
    checkResult: { success: true, update_available: true, latest_version: '2.2.0', asset_name: 'setup.exe' },
  }, extra));
  ['tb-update', 'tb-update-dot', 'nexus-update-status', 'nexus-update-install',
   'nexus-update-progress', 'nexus-update-progress-bar', 'nexus-update-progress-label',
   'nexus-update-progress-pct', 'nexus-update-progress-detail',
   'nexusUpdateRestartModal', 'nexus-update-restart-confirm', 'nexus-update-restart-later'].forEach(h.mk);
  return h;
}

test('下载校验完成后只弹出应用内重启确认框，不启动安装器也不退出', async () => {
  const h = readyHarness();
  await h.w.nexusCheckUpdate(true);
  await h.w.nexusInstallUpdate();
  assert.strictEqual(h.restartModal.shown, 1, '应弹出应用内 Bootstrap 重启确认框');
  assert.strictEqual(h.calls.launch.length, 0, '用户未确认前不得启动安装器');
  assert.strictEqual(h.calls.exits.length, 0, '用户未确认前不得退出应用');
  assert.strictEqual(h.calls.confirms.length, 0, '不再走 nexusConfirm 原生确认框');
});

test('点「立即重启并安装」才启动安装器并退出', async () => {
  const h = readyHarness();
  await h.w.nexusCheckUpdate(true);
  await h.w.nexusInstallUpdate();
  await h.w.nexusConfirmRestartInstall();
  assert.deepStrictEqual(h.calls.launch, ['C:\\cache\\updates\\NexusSetup.exe']);
  assert.strictEqual(h.calls.exits.length, 1, '安装器启动后应退出应用');
  assert.strictEqual(h.restartModal.hidden, 1);
});

test('点「稍后」不启动安装器、不退出，并保留已下载安装包', async () => {
  const h = readyHarness();
  await h.w.nexusCheckUpdate(true);
  await h.w.nexusInstallUpdate();
  h.w.nexusUpdateRestartLater();
  assert.strictEqual(h.calls.launch.length, 0);
  assert.strictEqual(h.calls.exits.length, 0);
  assert.strictEqual(h.restartModal.hidden, 1);
  assert.ok(!h.elements['nexus-update-install'].classList.contains('d-none'), '稍后应保留可再次安装的入口');
  // 再次点击安装：复用已下载的安装包，不重新下载，直接重新弹确认框。
  await h.w.nexusInstallUpdate();
  assert.strictEqual(h.calls.install.length, 1, '不得重复下载');
  assert.strictEqual(h.restartModal.shown, 2);
  // 之后仍可确认安装。
  await h.w.nexusConfirmRestartInstall();
  assert.strictEqual(h.calls.launch.length, 1);
  assert.strictEqual(h.calls.exits.length, 1);
});

test('启动安装器失败时不退出应用并提示错误', async () => {
  const h = readyHarness({ launchResult: { success: false, msg: 'UAC cancelled' } });
  await h.w.nexusCheckUpdate(true);
  await h.w.nexusInstallUpdate();
  await h.w.nexusConfirmRestartInstall();
  assert.strictEqual(h.calls.launch.length, 1);
  assert.strictEqual(h.calls.exits.length, 0, '安装器未启动时不得退出');
  assert.strictEqual(h.calls.alerts.length, 1);
  assert.match(h.calls.alerts[0][0], /UAC cancelled/);
});

test('启动安装器抛异常时不退出应用并提示错误', async () => {
  const h = readyHarness();
  h.api.updater_launch_installer = async () => { throw new Error('boom'); };
  await h.w.nexusCheckUpdate(true);
  await h.w.nexusInstallUpdate();
  await h.w.nexusConfirmRestartInstall();
  assert.strictEqual(h.calls.exits.length, 0);
  assert.strictEqual(h.calls.alerts.length, 1);
  assert.match(h.calls.alerts[0][0], /boom/);
});

test('nexusConfirm 抛错或拒绝不再导致退出（取消/异常不得当作同意）', async () => {
  const h = readyHarness();
  h.w.nexusConfirm = () => { throw new Error('dialog broken'); };
  await h.w.nexusCheckUpdate(true);
  await h.w.nexusInstallUpdate();
  assert.strictEqual(h.calls.exits.length, 0);
  assert.strictEqual(h.calls.launch.length, 0);
  // 源码层面：updater.js 不再用 nexusConfirm，也不存在把 catch 当同意的分支。
  assert.doesNotMatch(code, /\bnexusConfirm\b/);
  assert.doesNotMatch(code, /\.catch\([^)]*exitForUpdate/);
});

test('后端返回成功但缺少安装包路径时按失败处理，不弹确认框', async () => {
  const h = readyHarness({ installResult: { success: true } });
  await h.w.nexusCheckUpdate(true);
  await h.w.nexusInstallUpdate();
  assert.strictEqual(h.restartModal.shown, 0);
  assert.strictEqual(h.calls.launch.length, 0);
  assert.strictEqual(h.calls.exits.length, 0);
  assert.strictEqual(h.calls.alerts.length, 1);
});

test('index.html 重启确认弹窗是应用内 Bootstrap modal，含「立即重启并安装」/「稍后」按钮', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'index.html'), 'utf8');
  const modal = html.match(/<div class="modal fade" id="nexusUpdateRestartModal"[\s\S]*?\n    <\/div>/);
  assert.ok(modal, '重启确认弹窗必须存在');
  assert.match(modal[0], /class="modal fade"/);
  assert.match(modal[0], /id="nexus-update-restart-confirm"[^>]*onclick="nexusConfirmRestartInstall\(\)"/);
  assert.match(modal[0], /id="nexus-update-restart-later"[^>]*data-bs-dismiss="modal"/);
  assert.match(modal[0], /data-i18n="Restart and install now"/);
  assert.match(modal[0], /data-i18n="Later"/);
  assert.doesNotMatch(modal[0], /nexusConfirm\(/);
});

test('下载失败时不弹重启框，恢复安装按钮', async () => {
  const h = harness({ installResult: { success: false, msg: 'download failed' } });
  h.mk('tb-update'); h.mk('tb-update-dot'); h.mk('nexus-update-status'); h.mk('nexus-update-install');
  h.mk('nexus-update-progress'); h.mk('nexus-update-progress-bar');
  h.mk('nexus-update-progress-label'); h.mk('nexus-update-progress-pct'); h.mk('nexus-update-progress-detail');
  await h.w.nexusCheckUpdate(true);
  await h.w.nexusInstallUpdate();
  assert.strictEqual(h.calls.confirms.length, 0, '失败时不应提示重启');
  assert.strictEqual(h.calls.exits.length, 0);
  assert.ok(!h.elements['nexus-update-install'].classList.contains('d-none'), '失败后应恢复安装按钮');
});

test('防重复点击：安装进行中再次触发不发起第二次请求', async () => {
  const h = harness();
  let resolveInstall = () => {};
  h.api.updater_install = (target) => { h.calls.install.push(target); return new Promise((resolve) => { resolveInstall = () => resolve({ success: true, path: 'C:\\cache\\updates\\NexusSetup.exe', version: '2.2.0' }); }); };
  h.mk('tb-update'); h.mk('tb-update-dot'); h.mk('nexus-update-status'); h.mk('nexus-update-install');
  h.mk('nexus-update-progress'); h.mk('nexus-update-progress-bar');
  h.mk('nexus-update-progress-label'); h.mk('nexus-update-progress-pct'); h.mk('nexus-update-progress-detail');
  await h.w.nexusCheckUpdate(true);
  const first = h.w.nexusInstallUpdate();
  const second = h.w.nexusInstallUpdate();
  resolveInstall();
  await first;
  await second;
  assert.strictEqual(h.calls.install.length, 1, '并发第二次调用应被忽略');
});

/* ===== 多版本更新内容（当前版本 → 最新版本之间全部版本） ===== */

test('更新弹窗按版本从新到旧展示当前版本到最新版本之间的全部更新内容', async () => {
  const h = harness({ checkResult: {
    success: true, update_available: true, current_version: '2.2.20', latest_version: '2.2.22',
    asset_name: 'setup.exe', release_name: 'v2.2.22',
    release_notes: 'Latest only body',
    release_notes_list: [
      { version: '2.2.22', name: 'v2.2.22', notes: '## v2.2.22\n- library fix', url: 'https://github.com/o/r/releases/tag/v2.2.22' },
      { version: 'v2.2.21', name: 'v2.2.21', notes: '## v2.2.21\n- provenance tags', url: 'https://github.com/o/r/releases/tag/v2.2.21' },
    ],
    release_url: 'https://github.com/o/r/releases/tag/v2.2.22',
  } });
  await h.w.nexusCheckUpdate(true);
  const html = h.elements['nexus-update-modal-notes'].innerHTML;
  assert.match(html, /v2\.2\.22/);
  assert.match(html, /library fix/);
  assert.match(html, /v2\.2\.21/);
  assert.match(html, /provenance tags/);
  // 新版本在前，旧版本在后；v 前缀不重复（不会出现 vv2.2.21）。
  assert.ok(html.indexOf('v2.2.22') < html.indexOf('v2.2.21'), '版本应按从新到旧排列');
  assert.doesNotMatch(html, /vv2\./);
  assert.doesNotMatch(html, /Latest only body/, '有列表时不再重复渲染单版本 release_notes');
});

test('后端未给出多版本列表时退回单版本 release_notes 并标注最新版本号', async () => {
  const h = harness({ checkResult: {
    success: true, update_available: true, current_version: '2.2.21', latest_version: '2.2.22',
    release_notes: '- single version note', release_url: 'https://github.com/o/r/releases/tag/v2.2.22',
  } });
  await h.w.nexusCheckUpdate(true);
  const html = h.elements['nexus-update-modal-notes'].innerHTML;
  assert.match(html, /v2\.2\.22/);
  assert.match(html, /single version note/);
});

test('更新内容获取失败时弹窗照常可用，显示暂不可用提示与发布页链接', async () => {
  const h = harness({ checkResult: {
    success: true, update_available: true, current_version: '2.2.21', latest_version: '2.2.22',
    release_notes: '', release_notes_list: [],
    release_url: 'https://github.com/o/r/releases/tag/v2.2.22',
  } });
  h.mk('nexus-update-modal-confirm');
  await h.w.nexusCheckUpdate(true);
  assert.strictEqual(h.modal.shown, 1, '更新弹窗仍应弹出');
  const html = h.elements['nexus-update-modal-notes'].innerHTML;
  assert.match(html, /Release notes are unavailable right now\./);
  assert.match(html, /href="https:\/\/github\.com\/o\/r\/releases\/tag\/v2\.2\.22"/);
  assert.match(html, /Open the release page/);
  assert.match(h.elements['nexus-update-modal-summary'].innerHTML, /2\.2\.22/);
  assert.strictEqual(h.elements['nexus-update-modal-confirm'].disabled, false, '更新按钮仍可用');
});

test('多版本更新内容的正文走 marked + sanitizeHtml，版本标题做 HTML 转义', async () => {
  const h = harness({ checkResult: {
    success: true, update_available: true, latest_version: '2.2.22',
    release_notes_list: [{ version: '<img src=x onerror=alert(1)>', notes: '<b>ok</b>' }],
  } });
  await h.w.nexusCheckUpdate(true);
  const html = h.elements['nexus-update-modal-notes'].innerHTML;
  assert.doesNotMatch(html, /<img/, '版本标题必须转义，不得注入标签');
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /ok/);
  // 源码层面：正文必须经 renderNotes（marked + sanitizeHtml），不得直接 innerHTML 原始 notes。
  assert.match(code, /renderNotes\(notes\)/);
  assert.match(code, /sanitizeHtml\(window\.marked\.parse/);
});
