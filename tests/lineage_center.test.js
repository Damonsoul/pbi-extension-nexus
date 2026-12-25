/* 血缘以列/表为中心：点击模型树的列、表时展示其上下游
 *
 * 需求（2026-12）：点模型树的列、度量值、表时，血缘面板应以选中内容为中心
 * 展示上游（谁引用了它）与下游（它依赖了谁）。
 *
 * 运行：node --test tests/lineage_center.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const modelFuncs = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'model_funcs.js'), 'utf8');
const modelTree = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'model_tree.js'), 'utf8');
const bridge = fs.readFileSync(path.join(ROOT, 'frontend', 'bridge.js'), 'utf8');

/** 提取顶层函数的函数体（按列 0 的收尾大括号），兼容 async 与普通函数。 */
function functionBody(src, name) {
  let start = src.indexOf('async function ' + name + '(');
  if (start < 0) start = src.indexOf('function ' + name + '(');
  if (start < 0) return null;
  const end = src.indexOf('\n}\n', start);
  return end < 0 ? src.slice(start) : src.slice(start, end + 3);
}

/** 提取 `window.<name> = function (...) { ... };` 的赋值函数体。 */
function windowFnBody(src, name) {
  const start = src.indexOf('window.' + name + ' = function (');
  if (start < 0) return null;
  const end = src.indexOf('\n};', start);
  return end < 0 ? src.slice(start) : src.slice(start, end + 3);
}

test('handleLineageTab 支持 column / table 两种中心模式', () => {
  const body = functionBody(modelFuncs, 'handleLineageTab');
  assert.ok(body, '应能定位 handleLineageTab');
  assert.match(body, /activeType === 'column'/, '列应作为血缘中心');
  assert.match(body, /activeType === 'table'/, '表应作为血缘中心');
  assert.match(body, /mode = activeType === 'column' \? 'column' : 'table'/);
});

test('handleLineageTab 按模式分派到列/表血缘接口', () => {
  const body = functionBody(modelFuncs, 'handleLineageTab');
  assert.match(body, /mode === 'column'.*get_column_lineage/, '列模式应调用 get_column_lineage');
  assert.match(body, /mode === 'table'.*get_table_lineage/, '表模式应调用 get_table_lineage');
  // 去掉列节点的回退路径也必须覆盖列/表，否则渲染失败后无法降级
  assert.match(body, /getNoColsRes[\s\S]*mode === 'column'[\s\S]*get_column_lineage/,
    '回退闭包应覆盖列模式');
  assert.match(body, /getNoColsRes[\s\S]*mode === 'table'[\s\S]*get_table_lineage/,
    '回退闭包应覆盖表模式');
});

test('列/表为中心优先于树选择，避免点击后仍显示旧的度量值', () => {
  const body = functionBody(modelFuncs, 'handleLineageTab');
  const colIdx = body.indexOf("activeType === 'column'");
  const selIdx = body.indexOf('node = singleFromSel');
  assert.ok(colIdx > 0 && selIdx > colIdx,
    '列/表分支必须排在「单度量值（treeSelection）」之前');
});

test('模型树点击列和表都会触发血缘刷新', () => {
  const body = functionBody(modelTree, 'handleItemClick');
  assert.ok(body, '应能定位 handleItemClick');
  assert.match(body, /lineageTargetTypes = \['measure', 'column', 'table'\]/);
  assert.match(body, /lineageTargetTypes\.indexOf\(itemData\.type\) >= 0/);
  assert.match(body, /lineageShowAll = false/, '切换中心时应退出「全部」模式');
});

test('表头点击带上 type=table 供血缘识别', () => {
  assert.match(modelTree, /header\.onclick[\s\S]{0,200}Object\.assign\(\{ type: 'table' \}/,
    '表头点击应补 type=table');
  assert.match(modelTree, /header\.dataset\.table = table\.name/,
    '表头应有 data-table，供 switchLineageCenterNative 高亮定位');
});

test('桥接层暴露列/表血缘 API 并转发到后端命令', () => {
  assert.match(bridge, /async function get_column_lineage\(table, column, include_columns\)/);
  assert.match(bridge, /ti\("model_column_lineage"/);
  assert.match(bridge, /async function get_table_lineage\(table, include_columns\)/);
  assert.match(bridge, /ti\("model_table_lineage"/);
  assert.match(bridge, /get_column_lineage, get_table_lineage/,
    '两个新 API 必须挂到 appBridge.api');
});

test('点击血缘图上的列/表节点可切换中心', () => {
  assert.match(modelFuncs, /window\.switchLineageCenterNative = function \(target\)/);
  assert.match(modelFuncs, /details\.type === 'column'[\s\S]{0,200}switchLineageCenterNative/);
  assert.match(modelFuncs, /details\.type === 'table'[\s\S]{0,200}switchLineageCenterNative/);
});

test('工具提示标注节点类型（Table / Column / Measure）', () => {
  assert.match(modelFuncs, /const kind = isTable \? 'Table' : \(isColumn \? 'Column' : 'Measure'\)/);
});

/* handleLineageTab 的 mode 判定里 multi / singleFromSel（treeSelection）优先于
 * activeNode；点击血缘图节点切换中心时若不同步 treeSelection，就会出现
 * 「已选中 A 时点击图中度量值 B 仍画 A 的血缘」「多选后点列/表仍画多选并集」。
 * 两个 switchLineage*Native 必须把 treeSelection 对齐（2026-12-26）。 */
test('点击度量值节点切换中心时 treeSelection 对齐到该度量值', () => {
  const body = windowFnBody(modelFuncs, 'switchLineageTargetNative');
  assert.ok(body, '应能定位 window.switchLineageTargetNative');
  assert.match(
    body,
    /treeSelection = \[\{ table: tableName, name: measureName, type: 'measure' \}\]/,
    '切换目标度量值时必须重置 treeSelection，否则 multi/singleFromSel 抢占 mode 判定'
  );
  assert.match(body, /lineageShowAll = false/, '同时退出「全部度量值」模式');
});

test('点击列/表节点切换中心时清空多选 treeSelection', () => {
  const body = windowFnBody(modelFuncs, 'switchLineageCenterNative');
  assert.ok(body, '应能定位 window.switchLineageCenterNative');
  assert.match(body, /treeSelection = \[\];/,
    '列/表为中心时必须清空多选，否则 multi 并集覆盖列/表视图');
  assert.match(body, /lineageShowAll = false/, '同时退出「全部度量值」模式');
});

/* 同节点重复点击早退不能吞掉「全部度量值」/多选模式下点击节点：那种状态下
 * 点击应退出模式并聚焦到该节点，否则是无响应的死点击（2026-12-26）。 */
test('同节点早退仅在非「全部」且非多选时生效', () => {
  for (const name of ['switchLineageTargetNative', 'switchLineageCenterNative']) {
    const body = windowFnBody(modelFuncs, name);
    assert.ok(body, `应能定位 ${name}`);
    assert.match(body, /sameTarget && !lineageShowAll/, `${name} 早退须放行「全部度量值」模式`);
    assert.match(body, /treeSelection\.filter\(s => s\.type === 'measure'\)\.length >= 2/,
      `${name} 早退须放行多选`);
  }
});

