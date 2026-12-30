/* PBIP 实验性功能开关回归测试。
 *
 * 需求：PBIP 属于实验性功能，设置里单独开关，默认关闭；
 * 开启前必须通过强提示弹窗确认（实验性功能、可能造成破坏、使用前自行备份）；
 * 关闭时不能设置 PBIP 路径，左下角入口隐藏，AI 工具与后端命令都被拦截。
 *
 * 运行：node --test tests/pbip_experimental.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'frontend', 'index.html'), 'utf8');
const coreCode = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'core.js'), 'utf8');
const bridgeCode = fs.readFileSync(path.join(ROOT, 'frontend', 'bridge.js'), 'utf8');
const chatCode = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'chat.js'), 'utf8');
const i18nCode = fs.readFileSync(path.join(ROOT, 'frontend', 'nexus-i18n.js'), 'utf8');

function extractFn(code, name) {
  const re = new RegExp('(?:async )?function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}');
  const m = code.match(re);
  assert.ok(m, `core.js 缺少函数 ${name}`);
  return m[0];
}

const FNS = [
  'isPbipExperimentalOn', 'applyPbipExperimentalUi', 'nexusTogglePbipExperimental',
  'nexusCancelPbipExperimental', 'nexusConfirmPbipExperimental', 'setPbipExperimental',
  'browsePbipPathInline',
];

function setup() {
  const dom = new JSDOM(html);
  const w = dom.window;
  const d = w.document;
  const calls = [];
  const toasts = [];
  const modal = { shown: false, hidden: false };
  const cfgState = { pbip_path: '', pbip_experimental: false };
  w.nexusT = (k) => k;
  w.bootstrap = {
    Modal: {
      getOrCreateInstance: () => ({
        show() { modal.shown = true; },
        hide() { modal.hidden = true; },
      }),
    },
  };
  const appBridge = {
    api: {
      save_config: async (k, v) => {
        calls.push([k, v]);
        if (k === 'pbip_experimental') {
          cfgState.pbip_experimental = v;
          if (v === false) cfgState.pbip_path = '';
        }
        if (k === 'pbip_path') cfgState.pbip_path = v;
        return { success: true };
      },
      get_config: async () => ({ ...cfgState }),
      reset_chat_clients: async () => {},
      browse_folder: async () => { calls.push(['browse_folder']); return { path: 'D:/pbip' }; },
    },
  };
  const src = FNS.map((n) => extractFn(coreCode, n)).join('\n');
  const factory = new Function(
    'window', 'document', 'appBridge', 'toast',
    src + '\nreturn {' + FNS.join(',') + '};'
  );
  const f = factory(w, d, appBridge, (m) => toasts.push(m));
  return { d, w, f, calls, toasts, modal };
}

test('设置页默认关闭 PBIP 开关，左下角 PBIP 入口隐藏且输入框禁用', () => {
  const { d } = setup();
  const sw = d.getElementById('cfg-pbip-experimental');
  assert.ok(sw, '设置页必须有 PBIP 实验性开关');
  assert.equal(sw.type, 'checkbox');
  assert.equal(sw.checked, false, 'PBIP 实验性开关默认关闭');
  assert.ok(!/id="cfg-pbip-experimental"[^>]*\bchecked\b/.test(html), 'HTML 中不得默认勾选');
  const block = d.getElementById('pbip-inline-block');
  assert.ok(block, '左下角 PBIP 区块必须存在');
  assert.ok(block.classList.contains('d-none'), '默认隐藏左下角 PBIP 入口');
  const input = d.getElementById('cfg-pbip-path-inline');
  assert.equal(input.disabled, true, '开关关闭时输入框禁用');
  // 强提示文案
  assert.match(html, /Experimental feature — may damage files\./);
  assert.match(html, /Back up your files before enabling and before every use\./);
});

test('开启前必须经过强提示弹窗确认；取消不保存', async () => {
  const { d, f, calls, modal } = setup();
  const sw = d.getElementById('cfg-pbip-experimental');
  sw.checked = true;
  await f.nexusTogglePbipExperimental(sw);
  assert.equal(sw.checked, false, '未确认前开关必须回退为关闭');
  assert.equal(modal.shown, true, '必须弹出强提示确认框');
  assert.equal(calls.length, 0, '未确认前不得保存配置');
  f.nexusCancelPbipExperimental();
  assert.equal(sw.checked, false);
  assert.equal(f.isPbipExperimentalOn(), false);

  const modalEl = d.getElementById('nexusPbipExperimentalModal');
  assert.ok(modalEl, '强提示弹窗必须存在');
  assert.equal(modalEl.getAttribute('data-bs-backdrop'), 'static');
  assert.equal(modalEl.getAttribute('data-bs-keyboard'), 'false');
  assert.ok(d.getElementById('nexus-pbip-exp-confirm'), '确认按钮必须存在');
  assert.ok(d.getElementById('nexus-pbip-exp-cancel'), '取消按钮必须存在');
});

test('确认后开启并显示左下角 PBIP 入口；关闭时清空路径并隐藏', async () => {
  const { d, f, calls, modal } = setup();
  const sw = d.getElementById('cfg-pbip-experimental');
  const block = d.getElementById('pbip-inline-block');
  const input = d.getElementById('cfg-pbip-path-inline');

  sw.checked = true;
  await f.nexusTogglePbipExperimental(sw);
  await f.nexusConfirmPbipExperimental();
  assert.deepEqual(calls[0], ['pbip_experimental', true]);
  assert.equal(modal.hidden, true);
  assert.equal(sw.checked, true);
  assert.equal(f.isPbipExperimentalOn(), true);
  assert.ok(!block.classList.contains('d-none'), '开启后显示左下角 PBIP 入口');
  assert.equal(input.disabled, false);

  input.value = 'D:/Project/demo';
  sw.checked = false;
  await f.nexusTogglePbipExperimental(sw);
  assert.deepEqual(calls[calls.length - 1], ['pbip_experimental', false]);
  assert.equal(sw.checked, false);
  assert.ok(block.classList.contains('d-none'), '关闭后隐藏左下角 PBIP 入口');
  assert.equal(input.value, '', '关闭后清空输入框');
  assert.equal(input.disabled, true);
});

test('开关关闭时左下角选择目录被拦截', async () => {
  const { f, calls, toasts } = setup();
  await f.browsePbipPathInline();
  assert.ok(!calls.some((c) => c[0] === 'browse_folder'), '开关关闭时不得打开目录选择');
  assert.ok(toasts.some((t) => /Enable PBIP experimental features in Settings first/.test(t)));
});

test('bridge fp_project 与对话上下文受开关约束', () => {
  assert.match(bridgeCode, /values\.pbip_experimental !== true/);
  assert.match(chatCode, /cfg\.pbip_experimental === true/);
  assert.match(chatCode, /Disabled \(experimental feature off\)/);
});

test('i18n 双语覆盖 PBIP 实验性提示文案', () => {
  const doc = {
    documentElement: { lang: 'zh', setAttribute(k, v) { this[k] = v; } },
    body: {},
    createTreeWalker() { return { nextNode() { return null; } }; },
    addEventListener() {},
    querySelectorAll() { return []; },
    getElementById() { return null; },
  };
  const window = { localStorage: { getItem: () => null, setItem() {} }, MutationObserver: class { observe() {} } };
  const NodeFilter = { SHOW_TEXT: 4, FILTER_REJECT: 2, FILTER_ACCEPT: 1 };
  const fn = new Function('window', 'document', 'localStorage', 'NodeFilter', 'MutationObserver', i18nCode + '\n;return window;');
  const w = fn(window, doc, window.localStorage, NodeFilter, window.MutationObserver);
  assert.equal(w.nexusT('Experimental feature warning'), '实验性功能警告');
  assert.equal(w.nexusT('Enable PBIP experimental features'), '启用 PBIP 实验性功能');
  assert.equal(w.nexusT('I have backed up my files — enable'), '我已备份文件，启用');
  assert.equal(w.nexusT('Enable PBIP experimental features in Settings first'), '请先在设置中开启 PBIP 实验性功能');
});
