#!/usr/bin/env node
// ============================================================
// i18n-check.mjs — 双语遗漏门禁（零 npm 依赖）
// ------------------------------------------------------------
// 用法：
//   node frontend/test/i18n-check.mjs               # 检查（CI 用，失败退出码 1）
//   node frontend/test/i18n-check.mjs --update-baseline  # 把 raw-string baseline 更新为当前实测值
//   node frontend/test/i18n-check.mjs --list-raw     # 列出当前全部 raw-string（file:line + 原文）
//
// 检查项：
//   1. missing-translation（失败，不设 baseline）
//      字典 key 一侧有另一侧没有，或值为空串/纯空白。
//   2. placeholder-mismatch（失败）
//      同一 key 的 zh/en 模板里 {param} 占位符集合不一致（会导致参数丢失）。
//   3. unused-key（只报告不失败）
//      字典里有、但源码里没有任何引用的 key。
//   4. raw-string（与 baseline 比对）
//      源码里的裸中文字符串字面量（不在字典文件里，排除注释/正则/console.*/测试代码/
//      Rust 带错误码的 fallback 原文）。M > N 失败并列出新增；M <= N 通过；
//      M < N 通过并提示下调 baseline。
//
// 扫描范围：
//   · frontend/**/*.js（排除 vendor/ lib/ www/ legacy/、frontend/test/、
//     frontend/nexus-i18n.js 旧词典、frontend/js/dax_functions.js 自动生成数据）
//   · frontend/index.html
//   · src/**/*.rs（排除 #[cfg(test)] 测试模块与注释）
// 字典文件：frontend/lang/zh.json、frontend/lang/en.json（扁平 key，单一来源）。
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { scanJs, scanHtml, scanRust, walkFiles, hasCJK } from './i18n-scan.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const LANG_DIR = path.join(ROOT, 'frontend', 'lang');
const ZH_PATH = path.join(LANG_DIR, 'zh.json');
const EN_PATH = path.join(LANG_DIR, 'en.json');
const BASELINE_PATH = path.join(LANG_DIR, '.i18n-baseline.json');
const UPDATE_BASELINE = process.argv.includes('--update-baseline');
const LIST_RAW = process.argv.includes('--list-raw');

const EXCLUDED_JS_DIRS = ['frontend/vendor/', 'frontend/lib/', 'frontend/www/', 'frontend/legacy/', 'frontend/test/'];
const EXCLUDED_JS_FILES = ['frontend/nexus-i18n.js', 'frontend/js/dax_functions.js'];
// 旧 DOM 词典（按英文源文本索引）不算 keyed 源码；生成数据不算手写 UI 文案。
const EXCLUDED_RAW_FILES = ['frontend/nexus-i18n.js', 'frontend/js/dax_functions.js'];

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function sha1(s) { return crypto.createHash('sha1').update(s, 'utf8').digest('hex'); }
function phSet(s) {
  const out = new Set();
  const re = /\{(\w+)\}/g;
  let m;
  while ((m = re.exec(String(s || '')))) out.add(m[1]);
  return out;
}
function phEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

const zh = readJson(ZH_PATH);
const en = readJson(EN_PATH);
const baseline = fs.existsSync(BASELINE_PATH) ? readJson(BASELINE_PATH) : { rawString: 0, hashes: [] };

const failures = [];

// ------------------------------------------------------------
// 1/2. 字典完整性
// ------------------------------------------------------------
const allKeys = [...new Set([...Object.keys(zh), ...Object.keys(en)])].sort();
const missing = [];
const placeholderMismatch = [];
for (const k of allKeys) {
  const z = Object.prototype.hasOwnProperty.call(zh, k) ? zh[k] : undefined;
  const e = Object.prototype.hasOwnProperty.call(en, k) ? en[k] : undefined;
  const zBad = typeof z !== 'string' || z.trim() === '';
  const eBad = typeof e !== 'string' || e.trim() === '';
  if (zBad || eBad) {
    const sides = [];
    if (zBad) sides.push('zh');
    if (eBad) sides.push('en');
    missing.push({ key: k, sides: sides.join('+') });
    continue;
  }
  if (!phEqual(phSet(z), phSet(e))) placeholderMismatch.push({ key: k, zh: [...phSet(z)].sort(), en: [...phSet(e)].sort() });
}
if (missing.length) failures.push(`missing-translation: ${missing.length}`);
if (placeholderMismatch.length) failures.push(`placeholder-mismatch: ${placeholderMismatch.length}`);

// ------------------------------------------------------------
// 3/4. 源码扫描
// ------------------------------------------------------------
const jsFiles = walkFiles(ROOT, 'frontend', (rel) => {
  const r = rel.replace(/\\/g, '/');
  return r.endsWith('.js') && !EXCLUDED_JS_DIRS.some((d) => r.startsWith(d)) && !EXCLUDED_JS_FILES.includes(r);
});
const rawJsFiles = walkFiles(ROOT, 'frontend', (rel) => {
  const r = rel.replace(/\\/g, '/');
  return r.endsWith('.js') && !EXCLUDED_JS_DIRS.some((d) => r.startsWith(d)) && !EXCLUDED_RAW_FILES.includes(r);
});
const rustFiles = walkFiles(ROOT, 'src', (rel) => rel.endsWith('.rs'));

const usedKeys = new Map(); // key -> first ref
const rawStrings = []; // { file, line, text }
const addUsed = (key, file, line) => {
  if (!usedKeys.has(key)) usedKeys.set(key, `${file}:${line}`);
};

for (const rel of jsFiles) {
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const res = scanJs(src, { file: rel });
  for (const k of res.keys) addUsed(k.key, rel, k.line);
  if (rawJsFiles.includes(rel)) {
    for (const c of res.chinese) rawStrings.push({ file: rel, line: c.line, text: c.text });
  }
}

{
  const rel = 'frontend/index.html';
  const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const res = scanHtml(html, { file: rel });
  for (const k of res.keys) addUsed(k.key, rel, k.line);
  for (const c of res.chinese) rawStrings.push({ file: rel, line: c.line, text: c.text });
}

for (const rel of rustFiles) {
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const res = scanRust(src, { file: rel });
  for (const k of res.keys) addUsed(k.key, rel, k.line);
  for (const c of res.chinese) rawStrings.push({ file: rel, line: c.line, text: c.text });
}

// 字典自身引用的 key（i18n_errors.js 动态拼接的 errors./chat. 前缀由 Rust 错误码覆盖；
// errors.generic 在 i18n_errors.js 里以字面量出现，已由 JS 扫描收集）。
const unused = allKeys.filter((k) => !usedKeys.has(k));

// ------------------------------------------------------------
// raw-string 与 baseline 比对
// ------------------------------------------------------------
const currentHashes = rawStrings.map((r) => sha1(`${r.file}\n${r.text}`));
const M = rawStrings.length;
const N = Number.isFinite(baseline.rawString) ? baseline.rawString : 0;
const baseCounts = new Map();
for (const h of baseline.hashes || []) baseCounts.set(h, (baseCounts.get(h) || 0) + 1);
const newRaw = [];
rawStrings.forEach((r, idx) => {
  const h = currentHashes[idx];
  const c = baseCounts.get(h) || 0;
  if (c > 0) baseCounts.set(h, c - 1);
  else newRaw.push(r);
});
const rawFailed = M > N && !UPDATE_BASELINE;
if (rawFailed) failures.push(`raw-string: M=${M} > baseline N=${N}`);

// ------------------------------------------------------------
// 输出
// ------------------------------------------------------------
console.log('[i18n-check] dictionary: zh=' + Object.keys(zh).length + ' en=' + Object.keys(en).length + ' total=' + allKeys.length);
console.log('[i18n-check] missing-translation: ' + missing.length + (missing.length ? '' : ' (ok)'));
for (const m of missing) console.log('  - ' + m.key + ' [' + m.sides + ' 缺失/为空]');
console.log('[i18n-check] placeholder-mismatch: ' + placeholderMismatch.length + (placeholderMismatch.length ? '' : ' (ok)'));
for (const p of placeholderMismatch) console.log('  - ' + p.key + ' zh=' + JSON.stringify(p.zh) + ' en=' + JSON.stringify(p.en));
console.log('[i18n-check] unused-key: ' + unused.length + (unused.length ? ' (仅报告，不失败)' : ' (ok)'));
for (const k of unused) console.log('  - ' + k);
console.log(`[i18n-check] raw-string: M=${M} baseline N=${N} -> ${M > N ? (UPDATE_BASELINE ? 'UPDATE' : 'FAIL') : 'PASS'}`);
if (LIST_RAW) {
  console.log(`[i18n-check] raw-string 明细（共 ${rawStrings.length} 条）：`);
  for (const r of rawStrings) console.log(`  ${r.file}:${r.line} ${JSON.stringify(r.text)}`);
}
if (rawFailed) {
  const newList = newRaw.length ? newRaw : rawStrings;
  console.log('  新增裸中文字符串（未在 baseline 中，请改为 frontend/lang 字典 key 或写明理由）：');
  for (const r of newList.slice(0, 200)) console.log(`  + ${r.file}:${r.line} ${JSON.stringify(r.text)}`);
  if (newList.length > 200) console.log(`  ... 共 ${newList.length} 条新增`);
} else if (M < N) {
  console.log(`  raw-string 数量下降（M=${M} < N=${N}），建议执行 node frontend/test/i18n-check.mjs --update-baseline 下调 baseline。`);
}
if (rawStrings.length && rawStrings.some((r) => hasCJK(r.text)) === false) {
  console.log('  (warning: raw-string 条目均不含中文，请检查扫描器)');
}

if (UPDATE_BASELINE) {
  const sortedHashes = [...currentHashes].sort();
  const next = {
    rawString: M,
    note: 'raw-string 允许的裸中文字符串数量（frontend/test/i18n-check.mjs 维护；只允许下调或为写明理由的新增上调）',
    hashes: sortedHashes,
  };
  fs.writeFileSync(BASELINE_PATH, JSON.stringify(next, null, 2) + '\n', 'utf8');
  console.log(`[i18n-check] baseline 已更新：rawString=${M}（${path.relative(ROOT, BASELINE_PATH)}）`);
}

if (failures.length) {
  console.log('[i18n-check] FAIL: ' + failures.join('; '));
  process.exit(1);
}
console.log('[i18n-check] PASS');
