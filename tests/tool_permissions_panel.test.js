/* 工具权限面板回显回归测试
 *
 * 缺陷：allowed_tools 为空（默认）时后端把除可选 HTML 图表组以外的工具全部开放给模型，
 * 但面板只拿 res.allowed 做勾选判断，显示 0/N 全未勾选；用户随手勾一个保存，
 * 就会写出只含 1 个工具的 allowed_tools，把其余工具全部关掉。
 *
 * 运行：node --test tests/tool_permissions_panel.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const chat = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'chat.js'), 'utf8').replace(/\r\n/g, '\n');

function loadCode() {
  const start = chat.indexOf('async function loadToolRegistry(');
  const end = chat.indexOf('function updateGroupBadge(', start);
  assert.ok(start >= 0 && end > start, 'chat.js 必须包含 loadToolRegistry');
  return chat.slice(start, end);
}

async function renderWith(registry) {
  const container = { innerHTML: '', querySelectorAll: () => [] };
  const document = { getElementById: (id) => (id === 'toolListContainer' ? container : null) };
  const appBridge = { api: { get_tool_registry: async () => registry } };
  const factory = new Function('document', 'appBridge', 'loadCode', 'return (async () => {' + loadCode() + '\nreturn loadToolRegistry; })()');
  const loadToolRegistry = await factory(document, appBridge);
  await loadToolRegistry();
  return container.innerHTML;
}

const GROUPS = [
  { name: 'TOM', tools: [{ name: 'get_model_schema', doc: 's' }, { name: 'update_measure', doc: 'u' }] },
  { name: 'HTML chart measures', optional: true, tools: [{ name: 'add_html_kpi', doc: 'h' }] },
];

test('allowed_tools 为空时面板按真实生效状态回显（普通组全选，可选组不选）', async () => {
  const html = await renderWith({ success: true, allowed: [], groups: GROUPS });
  assert.ok(html.includes('>2/2<'), '普通组徽章应为 2/2');
  assert.ok(html.includes('>0/1<'), '可选 HTML 组徽章应为 0/1');
  assert.ok(html.includes('value="get_model_schema" data-group-index="0" checked'), '普通组工具应显示为已勾选');
  assert.ok(html.includes('value="add_html_kpi" data-group-index="1" >'), '可选组工具应保持未勾选');
});

test('显式 allowed_tools 时只勾选列出的工具', async () => {
  const html = await renderWith({ success: true, allowed: ['update_measure'], groups: GROUPS });
  assert.ok(html.includes('>1/2<'));
  assert.ok(html.includes('value="get_model_schema" data-group-index="0" >'));
  assert.ok(html.includes('value="update_measure" data-group-index="0" checked'));
});
