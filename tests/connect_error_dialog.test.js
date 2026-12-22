const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const bridgeCode = fs.readFileSync(path.join(ROOT, 'frontend', 'bridge.js'), 'utf8');
const coreCode = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'core.js'), 'utf8');

const DETAIL = {
  success: false,
  port: 62144,
  error: 'ADOMD 查询失败：The connection either timed out or was lost.',
  environment: {
    exe: 'D:\\app\\nexus-rust.exe',
    process_integrity: '高 (High)',
    exe_dir_integrity: '未知',
    low_integrity_suspected: false,
    os: 'windows',
  },
  suggestions: ['把程序移到普通目录后重试', '确认 Power BI 已打开报表'],
  log_file: 'C:\\Users\\x\\AppData\\Roaming\\Nexus\\logs\\nexus-2026-12-23.log',
};

function loadBridge(dom, opts = {}) {
  const d = dom.window.document;
  const calls = [];
  dom.window.__TAURI_INTERNALS__ = {
    invoke: async (cmd, args) => {
      calls.push([cmd, args]);
      if (cmd === 'log_tail') return { text: 'line-a\nline-b', log_file: DETAIL.log_file };
      if (cmd === 'xmla_connect') throw JSON.stringify(DETAIL);
      if (cmd === 'log_open') return { success: true, path: DETAIL.log_file };
      if (cmd === 'plugin:dialog|save') return 'C:\\out\\diag.log';
      if (cmd === 'log_export') return { success: true, path: 'C:\\out\\diag.log' };
      return { success: true };
    },
  };
  dom.window.nexusT = (k) => (opts.dict && opts.dict[k]) || k;
  dom.window.addEventListener = () => {};
  dom.window.dispatchEvent = () => {};
  dom.window.__TAURI__ = { event: { listen: async () => () => {} } };
  const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', bridgeCode + '\n;return window;');
  fn(dom.window, d, { getItem: () => null, setItem: () => {} }, async () => ({ ok: false }), dom.window.Event);
  return { calls };
}

test('连接失败诊断弹窗渲染四段内容且由 core.js 触发', async () => {
  const dom = new JSDOM('<!doctype html><body></body>');
  const { calls } = loadBridge(dom);
  const r = dom.window.nexusConnectError(DETAIL, { title: 'Connect failed', port: 62144 });
  const d = dom.window.document;
  assert.ok(r, 'connectErrorDialog 应返回弹窗宿主');
  assert.strictEqual(d.getElementById('nexus-connect-error-text').textContent, DETAIL.error);
  const lis = [...d.querySelectorAll('#nexus-connect-error-suggestions li')].map((x) => x.textContent);
  assert.deepStrictEqual(lis, DETAIL.suggestions);
  const envRows = [...d.querySelectorAll('#nexus-connect-error-envtable tr')].map((tr) => tr.textContent);
  assert.ok(envRows.some((x) => x.includes('process_integrity') && x.includes('高 (High)')), envRows.join('|'));
  assert.strictEqual(r.style.display, 'flex');
  await new Promise((res) => setTimeout(res, 0));
  assert.ok(calls.some(([c]) => c === 'log_tail'), '应异步拉取最近日志');
  assert.match(d.getElementById('nexus-connect-error-log').textContent, /line-a/);

  const report = r.__buildReport('line-a\nline-b');
  assert.match(report, /ADOMD 查询失败/);
  assert.match(report, /1\. 把程序移到普通目录后重试/);
  assert.match(report, /process_integrity: 高 \(High\)/);
  assert.match(report, /nexus-2026-12-23\.log/);
  assert.match(report, /Recent log/);

  // 安全：用户/后端文本以 textContent 写入，不解析为 HTML
  const malicious = { error: '<img src=x onerror=alert(1)>', suggestions: ['<b>x</b>'], environment: {} };
  dom.window.nexusConnectError(malicious, {});
  assert.strictEqual(d.getElementById('nexus-connect-error-text').textContent, malicious.error);
  assert.strictEqual(d.querySelector('#nexus-connect-error-suggestions li').textContent, '<b>x</b>');
  assert.strictEqual(d.querySelector('#nexus-connect-error-text img'), null);
});

test('复制全部 / 打开日志 / 导出诊断按钮调用对应后端命令', async () => {
  const dom = new JSDOM('<!doctype html><body></body>');
  const { calls } = loadBridge(dom);
  dom.window.nexusConnectError(DETAIL, { title: 'Connect failed' });
  await new Promise((res) => setTimeout(res, 0));
  dom.window.document.getElementById('nexus-connect-error-copy').click();
  await new Promise((res) => setTimeout(res, 0));
  const copyCall = calls.find(([c]) => c === 'util_copy_text');
  assert.ok(copyCall, '无 navigator.clipboard 时应回退到 util_copy_text');
  assert.match(copyCall[1].text, /ADOMD 查询失败/);
  assert.match(copyCall[1].text, /Connection diagnostics/);
  assert.match(copyCall[1].text, /把程序移到普通目录后重试/);
  assert.match(dom.window.document.getElementById('nexus-connect-error-hint').textContent, /Copied|复制|已复制/);
  dom.window.document.getElementById('nexus-connect-error-openlog').click();
  await new Promise((res) => setTimeout(res, 0));
  assert.ok(calls.some(([c]) => c === 'log_open'));
  dom.window.document.getElementById('nexus-connect-error-export').click();
  await new Promise((res) => setTimeout(res, 0));
  assert.ok(calls.some(([c]) => c === 'log_export'), JSON.stringify(calls.map((c) => c[0])));
});

test('core.js connectPBI 失败时优先弹诊断弹窗并保留回退', () => {
  const m = coreCode.match(/async function connectPBI\(\)[\s\S]*?\n\}/);
  assert.ok(m, 'connectPBI 必须存在');
  assert.match(m[0], /r\._detail/);
  assert.match(m[0], /nexusConnectError/);
  assert.match(m[0], /window\.nexusAlert\(r\.msg \|\| 'Connect failed'/);
  const bm = bridgeCode.match(/async function connect_pbi[\s\S]*?\n    \}/);
  assert.ok(bm && bm[0].includes('_detail: e'), 'bridge 必须把结构化错误原文放进 _detail');
});

test('诊断弹窗文案已进 i18n 词典', () => {
  const i18n = fs.readFileSync(path.join(ROOT, 'frontend', 'nexus-i18n.js'), 'utf8');
  for (const [en, zh] of [['Connection diagnostics', '连接诊断'], ['Suggestions', '解决建议'], ['Environment', '运行环境'], ['Recent log', '最近日志'], ['Open log', '打开日志'], ['Export diagnostics', '导出诊断'], ['Copy all', '复制全部']]) {
    assert.ok(i18n.includes(`"${en}": "${zh}"`), `缺少词条 ${en} → ${zh}`);
  }
});
