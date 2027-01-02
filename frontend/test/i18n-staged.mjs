#!/usr/bin/env node
// ============================================================
// i18n-staged.mjs — 提交前检查（pre-commit，零 npm 依赖）
// ------------------------------------------------------------
// 用法：
//   node frontend/test/i18n-staged.mjs          # 手动在 git commit 前执行
//   git config core.hooksPath .githooks         # 安装为 pre-commit（可选，不改 .git/hooks）
//
// 行为：
//   · 用 `git diff --cached` 找出本次暂存新增的行（只读命令，不使用 git add -A /
//     commit -a / reset --hard / checkout -- / clean）。
//   · 对暂存版本（git show :path）做整文件扫描，只报告落在新增行上的裸中文字符串
//     字面量；有新增就拒绝提交，提示「请加到 frontend/lang/ 字典或写明理由」。
//   · 若暂存了 frontend/lang/zh.json 或 en.json，顺带检查 missing-translation /
//     placeholder-mismatch（字典一侧缺项也拒绝提交）。
//   · 字典文件本身、旧 DOM 词典 frontend/nexus-i18n.js、自动生成数据
//     frontend/js/dax_functions.js、测试文件（tests/、frontend/test/、#[cfg(test)]）、
//     注释、正则字面量、console.* 参数、Rust 带错误码的 fallback 原文不计入。
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanJs, scanHtml, scanRust } from './i18n-scan.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

const EXCLUDED_DIRS = ['frontend/vendor/', 'frontend/lib/', 'frontend/www/', 'frontend/legacy/', 'frontend/test/', 'tests/'];
const EXCLUDED_FILES = ['frontend/nexus-i18n.js', 'frontend/js/dax_functions.js'];
const DICT_FILES = ['frontend/lang/zh.json', 'frontend/lang/en.json'];

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function isExcluded(rel) {
  if (EXCLUDED_FILES.includes(rel)) return true;
  if (EXCLUDED_DIRS.some((d) => rel.startsWith(d))) return true;
  if (rel.startsWith('frontend/lang/')) return true; // 字典文件本身
  if (/\.test\.js$/.test(rel)) return true;
  return false;
}

function scanContent(rel, content) {
  if (rel.endsWith('.js')) return scanJs(content, { file: rel });
  if (rel.endsWith('.html') || rel.endsWith('.htm')) return scanHtml(content, { file: rel });
  if (rel.endsWith('.rs')) return scanRust(content, { file: rel });
  return { keys: [], chinese: [] };
}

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

function main() {
  let diff;
  try {
    diff = git(['diff', '--cached', '--unified=0', '--no-color', '--diff-filter=ACM', '--', 'frontend', 'src']);
  } catch (e) {
    console.error('[i18n-staged] 无法执行 git diff --cached：' + (e && e.message ? e.message : e));
    process.exit(2);
  }

  // 解析 diff：每个文件的新增行号集合
  const added = new Map(); // rel -> Set<line>
  let cur = null;
  let newLine = 0;
  for (const raw of diff.split(/\r?\n/)) {
    if (raw.startsWith('+++ b/')) {
      cur = raw.slice(6).trim();
      if (!added.has(cur)) added.set(cur, new Set());
      continue;
    }
    if (raw.startsWith('+++ ')) { cur = null; continue; }
    if (raw.startsWith('--- ')) continue;
    const hm = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(raw);
    if (hm) {
      newLine = parseInt(hm[1], 10);
      continue;
    }
    if (!cur) continue;
    if (raw.startsWith('+')) {
      added.get(cur).add(newLine);
      newLine++;
    } else if (raw.startsWith('-')) {
      // 删除行不推进新文件行号
    } else if (raw.startsWith(' ')) {
      newLine++;
    }
  }

  const violations = [];
  for (const [rel, lines] of added) {
    if (!lines.size) continue;
    if (isExcluded(rel)) continue;
    if (!/\.(js|html|htm|rs)$/.test(rel)) continue;
    let content;
    try { content = git(['show', ':' + rel]); } catch (_) { continue; }
    const res = scanContent(rel, content);
    for (const c of res.chinese) {
      if (lines.has(c.line)) violations.push({ file: rel, line: c.line, text: c.text });
    }
  }

  // 字典一侧缺项检查（只针对暂存了字典的情况）
  const dictProblems = [];
  const stagedDict = [...added.keys()].filter((f) => DICT_FILES.includes(f));
  if (stagedDict.length) {
    const load = (rel) => {
      try { return JSON.parse(git(['show', ':' + rel])); } catch (_) { return {}; }
    };
    const zh = load('frontend/lang/zh.json');
    const en = load('frontend/lang/en.json');
    for (const k of new Set([...Object.keys(zh), ...Object.keys(en)])) {
      const z = zh[k], e = en[k];
      if (typeof z !== 'string' || !z.trim() || typeof e !== 'string' || !e.trim()) {
        dictProblems.push(`missing-translation: ${k}`);
        continue;
      }
      if (!phEqual(phSet(z), phSet(e))) dictProblems.push(`placeholder-mismatch: ${k}`);
    }
  }

  if (violations.length) {
    console.error('[i18n-staged] 拒绝提交：检测到新增裸中文字符串字面量（' + violations.length + ' 处）：');
    for (const v of violations) console.error(`  + ${v.file}:${v.line} ${JSON.stringify(v.text)}`);
    console.error('[i18n-staged] 请加到 frontend/lang/ 字典或写明理由：');
    console.error('  1) 在 frontend/lang/zh.json 与 frontend/lang/en.json 增加同一 key（如 settings.xxx）；');
    console.error('  2) 代码里只写 key（nexusT(\'settings.xxx\') / data-i18n="settings.xxx" / nx_err("CODE", "中文原文")）；');
    console.error('  3) 确实不需要翻译的（如模型提示词、纯数据表），在提交说明里写明理由并更新 baseline。');
  }
  if (dictProblems.length) {
    console.error('[i18n-staged] 拒绝提交：字典暂存内容存在双语缺项（' + dictProblems.length + ' 处）：');
    for (const p of dictProblems) console.error('  - ' + p);
  }
  if (violations.length || dictProblems.length) process.exit(1);
  console.log('[i18n-staged] PASS（无新增裸中文字符串字面量）');
}

main();
