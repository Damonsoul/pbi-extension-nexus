/* 错误弹窗核心逻辑单测（无 DOM 依赖部分）：
 * - 后端错误形态解析（纯文本 / JSON 字符串 / 对象 / 带前缀包裹）
 * - 可复制文本的组装（含建议、环境、日志）
 *
 * 运行：node --test tests/error_dialog.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/** 在最小 window 桩中加载 error_dialog.js，返回挂载后的 window。 */
function loadModule() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'legacy', 'error_dialog.js'), 'utf8');
  const window = {
    I18n: { t: (k) => k }, // 直接返回 key，便于断言文本结构
    navigator: {},
    document: undefined,
  };
  const sandbox = { window, navigator: {}, console, setTimeout, Date };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return sandbox.window;
}

const SAMPLE_DETAIL = {
  success: false,
  port: 62144,
  error: 'ADOMD 查询失败：The connection either timed out or was lost.',
  environment: {
    exe: 'D:\\app\\nexus-rust.exe',
    process_integrity: '低 (Low)',
    exe_dir_integrity: '低 (Low)',
    low_integrity_suspected: true,
  },
  suggestions: ['把程序移到普通目录后重试', '确认 Power BI 已打开报表'],
  log_file: 'C:\\Users\\x\\AppData\\Roaming\\Nexus\\logs\\nexus-2026-11-27.log',
};

test('解析纯文本错误', () => {
  const w = loadModule();
  const r = w.NexusErrorDialog._unwrap('连接超时');
  assert.strictEqual(r.raw, '连接超时');
  assert.strictEqual(r.detail, null);
});

test('解析后端 JSON 字符串（Tauri 原样抛出的形态）', () => {
  const w = loadModule();
  const r = w.NexusErrorDialog._unwrap(JSON.stringify(SAMPLE_DETAIL));
  assert.strictEqual(r.detail.port, 62144);
  assert.match(r.raw, /ADOMD 查询失败/);
  assert.strictEqual(r.detail.suggestions.length, 2);
});

test('解析 Error 对象包裹的 JSON', () => {
  const w = loadModule();
  const r = w.NexusErrorDialog._unwrap(new Error(JSON.stringify(SAMPLE_DETAIL)));
  assert.strictEqual(r.detail.port, 62144);
});

test('解析带前缀包裹的 JSON（后端再包一层文案的场景）', () => {
  const w = loadModule();
  const r = w.NexusErrorDialog._unwrap('连接失败: ' + JSON.stringify(SAMPLE_DETAIL));
  assert.strictEqual(r.detail.port, 62144);
  assert.strictEqual(r.prefix, '连接失败:');
});

test('非 JSON 的花括号文本不应被误解析', () => {
  const w = loadModule();
  const r = w.NexusErrorDialog._unwrap('DAX 语法错误: { 缺少括号 }');
  assert.strictEqual(r.detail, null);
  assert.match(r.raw, /缺少括号/);
});

test('format 组装出可复制的完整报告', () => {
  const w = loadModule();
  const text = w.NexusErrorDialog.format(SAMPLE_DETAIL, { title: '连接 Power BI 失败', logText: 'line-a\nline-b' });
  assert.match(text, /err\.title/);
  assert.match(text, /连接 Power BI 失败/);
  assert.match(text, /62144/);
  assert.match(text, /ADOMD 查询失败/);
  assert.match(text, /process_integrity: 低 \(Low\)/);
  assert.match(text, /1\. 把程序移到普通目录后重试/);
  assert.match(text, /2\. 确认 Power BI 已打开报表/);
  assert.match(text, /nexus-2026-11-27\.log/);
  assert.match(text, /line-a/);
  assert.match(text, /err\.end/);
});

test('format 对纯文本错误仍给出完整报告骨架', () => {
  const w = loadModule();
  const text = w.NexusErrorDialog.format('boom', {});
  assert.match(text, /boom/);
  assert.match(text, /err\.title/);
  assert.match(text, /err\.end/);
  // 纯文本没有建议段
  assert.doesNotMatch(text, /err\.suggestions/);
});

test('format 空输入不抛异常', () => {
  const w = loadModule();
  for (const v of [null, undefined, '', '   ', {}, { message: '' }]) {
    const text = w.NexusErrorDialog.format(v, {});
    assert.strictEqual(typeof text, 'string');
    assert.ok(text.length > 0);
  }
});

test('缺少 environment 时不渲染环境段', () => {
  const w = loadModule();
  const detail = { error: 'x', suggestions: ['y'] };
  const text = w.NexusErrorDialog.format(detail, {});
  assert.doesNotMatch(text, /err\.environment/);
  assert.match(text, /err\.suggestions/);
});
