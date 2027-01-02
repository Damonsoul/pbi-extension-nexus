/* i18n 双语门禁回归测试
 *
 * 校验：
 *   - frontend/lang/zh.json 与 en.json 是扁平 key 字典，两侧 key 完全对称、无空值、
 *     {param} 占位符一致；
 *   - frontend/test/i18n-check.mjs 当前可通过，raw-string 实测 M <= baseline N；
 *   - 字典 key 使用模块前缀（errors.* / chat.* / settings.* / updater.* /
 *     model_health.* / cloud.*）。
 *
 * 运行：node --test tests/i18n_gate.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const zh = JSON.parse(fs.readFileSync(path.join(ROOT, 'frontend', 'lang', 'zh.json'), 'utf8'));
const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'frontend', 'lang', 'en.json'), 'utf8'));

function placeholders(s) {
  return [...new Set(String(s).match(/\{\w+\}/g) || [])].sort();
}

test('i18n 字典为扁平 key，zh/en key 完全对称、无空值、占位符一致', () => {
  const zhKeys = Object.keys(zh).sort();
  const enKeys = Object.keys(en).sort();
  assert.deepStrictEqual(zhKeys, enKeys, 'zh.json 与 en.json 的 key 必须完全一致');
  for (const k of zhKeys) {
    assert.strictEqual(typeof zh[k], 'string', `zh[${k}] 必须是字符串（扁平字典，不允许嵌套对象）`);
    assert.strictEqual(typeof en[k], 'string', `en[${k}] 必须是字符串（扁平字典，不允许嵌套对象）`);
    assert.ok(zh[k].trim(), `zh[${k}] 不能为空`);
    assert.ok(en[k].trim(), `en[${k}] 不能为空`);
    assert.deepStrictEqual(placeholders(zh[k]), placeholders(en[k]), `${k} 的 {param} 占位符两侧不一致`);
  }
});

test('i18n 字典 key 按模块前缀分段', () => {
  const prefixes = new Set(['errors', 'chat', 'settings', 'updater', 'model_health', 'cloud']);
  for (const k of Object.keys(zh)) {
    const head = k.split('.')[0];
    assert.ok(prefixes.has(head), `key 缺少模块前缀: ${k}`);
    assert.match(k, /^[a-z0-9_]+(\.[a-z0-9_]+)+$/, `key 必须是小写点分扁平命名: ${k}`);
  }
});

test('frontend/test/i18n-check.mjs 通过，raw-string 实测 M <= baseline N', () => {
  const script = path.join(ROOT, 'frontend', 'test', 'i18n-check.mjs');
  const r = spawnSync(process.execPath, [script], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `i18n-check 失败:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /missing-translation: 0/);
  assert.match(r.stdout, /placeholder-mismatch: 0/);
  assert.match(r.stdout, /unused-key: 0/);
  const m = /raw-string: M=(\d+) baseline N=(\d+) -> PASS/.exec(r.stdout);
  assert.ok(m, `未找到 raw-string 汇总行:\n${r.stdout}`);
  assert.ok(Number(m[1]) <= Number(m[2]), `M=${m[1]} 超过 baseline N=${m[2]}`);
});
