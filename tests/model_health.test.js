// tests/model_health.test.js — 模型体检（BPA）前端渲染与修复流程回归测试
// 运行：node --test tests/model_health.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf-8');
const mhJs = read('frontend/js/model_health.js');
const i18nErrorsJs = read('frontend/js/i18n_errors.js');
const langZh = JSON.parse(read('frontend/lang/zh.json'));
const langEn = JSON.parse(read('frontend/lang/en.json'));
const bridgeJs = read('frontend/bridge.js');
const i18nJs = read('frontend/nexus-i18n.js');
const html = read('frontend/index.html');

// 构造 Rust 侧 nx_err / nx_errp 的带码标记：[[nx:CODE]]中文 或 [[nx:CODE|<base64url(JSON)>]]中文
function mk(code, params, zh) {
    if (!params) return '[[nx:' + code + ']]' + (zh || '');
    const b64 = Buffer.from(JSON.stringify(params), 'utf8').toString('base64url');
    return '[[nx:' + code + '|' + b64 + ']]' + (zh || '');
}

function makeEl(id) {
    return { id, innerHTML: '', textContent: '', className: '', disabled: false };
}

function makeEnv(opts) {
    opts = opts || {};
    const els = {};
    const listeners = {};
    const window = {
        appBridge: { api: opts.api || {} },
        __nexusLangData: { zh: langZh, en: langEn },
        addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
        dispatchEvent() {},
    };
    if (opts.lang) window.I18n = { getLang: () => opts.lang };
    if (opts.confirm) window.nexusConfirm = opts.confirm;
    if (opts.toast) window.showNexusToast = opts.toast;
    const document = {
        getElementById: (id) => els[id] || (els[id] = makeEl(id)),
    };
    const sandbox = { window, document, console, atob, TextDecoder };
    vm.createContext(sandbox);
    vm.runInContext(i18nErrorsJs, sandbox);
    vm.runInContext(mhJs, sandbox);
    return { window, document, els, listeners, mh: window.NexusModelHealth };
}

function sampleResult(overrides) {
    return Object.assign({
        success: true,
        source: 'live',
        source_label: 'Model',
        stats: { tables: 3, columns: 10, measures: 2, relationships: 1 },
        summary: { total: 3, error: 0, warning: 1, suggestion: 2, info: 0, fixable: 1 },
        findings: [
            {
                rule_id: 'BPA-REL-BIDI', severity: 'warning', object_type: 'relationship',
                table: 'Sales', object: 'Sales-Product',
                message: mk('BPA_REL_BIDI', { disp: 'Sales-Product' }, '关系启用了双向交叉筛选'),
                fixable: false, fix: null,
            },
            {
                rule_id: 'BPA-MEASURE-FORMAT', severity: 'suggestion', object_type: 'measure',
                table: 'Sales', object: 'Profit',
                message: mk('BPA_MEASURE_FORMAT', { name: 'Profit', suggested: '#,0.00' }, '度量值「Profit」未设置格式字符串'),
                fixable: true,
                fix: {
                    kind: 'set_format_string', table: 'Sales', object_type: 'measure', object: 'Profit',
                    value: '#,0.00',
                    summary: mk('BPA_FIX_SET_FORMAT_STRING', { name: 'Profit', value: '#,0.00' }, '将度量值「Profit」的格式字符串设为 #,0.00'),
                },
            },
            {
                rule_id: 'BPA-MEASURE-DESC', severity: 'suggestion', object_type: 'measure',
                table: 'Sales', object: 'Profit',
                message: mk('BPA_MEASURE_DESC', { name: 'Profit' }, '度量值「Profit」缺描述'),
                fixable: false, fix: null,
            },
        ],
    }, overrides || {});
}

// ---------- 纯渲染 ----------

test('摘要与筛选按钮：中英文标签和计数正确', () => {
    const { mh } = makeEnv({ lang: 'zh' });
    const res = sampleResult();
    const sumZh = mh.renderSummaryHtml(res, 'zh');
    assert.ok(sumZh.includes('警告 1'));
    assert.ok(sumZh.includes('可修复 1'));
    const sumEn = mh.renderSummaryHtml(res, 'en');
    assert.ok(sumEn.includes('Warning 1'));
    assert.ok(sumEn.includes('Fixable 1'));
    const filters = mh.renderFiltersHtml(res, 'fixable', 'zh');
    assert.ok(filters.includes('data-mh-filter="fixable"'));
    assert.ok(filters.includes('active'), '当前筛选应高亮');
    assert.ok(filters.includes('可修复 (1)'));
});

test('问题项渲染：严重级别徽章、规则 id、对象与可修复按钮', () => {
    const { mh } = makeEnv({ lang: 'zh' });
    const res = sampleResult();
    const htmlZh = mh.renderFindingsHtml(res, { filter: 'all', lang: 'zh' });
    assert.ok(htmlZh.includes('data-mh-rule="BPA-REL-BIDI"'));
    assert.ok(htmlZh.includes('data-mh-sev="warning"'));
    assert.ok(htmlZh.includes('bg-warning'));
    assert.ok(htmlZh.includes('关系「Sales-Product」启用了双向交叉筛选'));
    assert.ok(htmlZh.includes('Sales · Profit'));
    // 仅可修复项有修复按钮，且索引指向原 findings 下标 1
    assert.equal((htmlZh.match(/data-mh-fix="/g) || []).length, 1);
    assert.ok(htmlZh.includes('data-mh-fix="1"'));
    assert.ok(htmlZh.includes('applyModelHealthFix(1)'));
    assert.ok(htmlZh.includes('将度量值「Profit」的格式字符串设为 #,0.00'));
});

test('问题项渲染：英文界面按错误码字典渲染 message / summary', () => {
    const { mh } = makeEnv({ lang: 'en' });
    const res = sampleResult();
    const htmlEn = mh.renderFindingsHtml(res, { filter: 'all', lang: 'en' });
    assert.ok(htmlEn.includes('Relationship &quot;Sales-Product&quot; uses bidirectional cross-filtering'));
    assert.ok(htmlEn.includes('Set the format string of measure &quot;Profit&quot; to #,0.00'));
    assert.ok(htmlEn.includes('Measure &quot;Profit&quot; has no format string (formatString); consider setting one (e.g. #,0.00)'));
    assert.ok(!htmlEn.includes('关系'));
    assert.ok(!htmlEn.includes('度量值'));
    assert.ok(htmlEn.includes('>Fix<'));
    assert.equal(mh.messageFor(res.findings[0], 'en'), 'Relationship "Sales-Product" uses bidirectional cross-filtering (BothDirections), which can cause ambiguous filter propagation and degrade performance');
    assert.equal(mh.messageFor(res.findings[0], 'zh'), '关系「Sales-Product」启用了双向交叉筛选（BothDirections），可能造成筛选传播歧义与性能下降');
    assert.equal(mh.fixSummary(res.findings[1].fix, 'en'), 'Set the format string of measure "Profit" to #,0.00');
    assert.equal(mh.fixSummary(res.findings[1].fix, 'zh'), '将度量值「Profit」的格式字符串设为 #,0.00');
});

test('模型体检面板静态文案：中英文均取自字典', () => {
    const { mh } = makeEnv({ lang: 'en' });
    const res = sampleResult();
    assert.ok(mh.renderSummaryHtml(res, 'en').includes('Warning 1'));
    assert.ok(mh.renderSummaryHtml(res, 'en').includes('Fixable 1'));
    assert.ok(mh.renderFiltersHtml(res, 'all', 'en').includes('All (3)'));
    assert.ok(mh.renderFiltersHtml(res, 'all', 'en').includes('Fixable (1)'));
    const emptyEn = mh.renderFindingsHtml({ success: true, findings: [] }, { filter: 'all', lang: 'en' });
    assert.ok(emptyEn.includes('No issues found — the model looks healthy'));
    const emptyFilteredEn = mh.renderFindingsHtml(res, { filter: 'error', lang: 'en' });
    assert.ok(emptyFilteredEn.includes('No findings match this filter'));
    assert.ok(mh.renderFindingsHtml(res, { filter: 'all', lang: 'en' }).includes('>Fix<'));
    assert.equal(mh.typeLabel('measure', 'en'), 'Measure');
    assert.equal(mh.typeLabel('relationship', 'zh'), '关系');
    assert.ok(mh.sourceText(res, 'en').includes('Source: connected model'));
    assert.ok(mh.sourceText(res, 'en').includes('tables 3'));
    assert.ok(mh.sourceText(res, 'zh').includes('来源：当前连接的模型'));
    const st = mh.getState();
    st.busy = true;
    assert.ok(mh.renderStatusText('en').includes('Scanning model…'));
    st.busy = false;
    st.applying = true;
    assert.ok(mh.renderStatusText('zh').includes('正在应用修复…'));
});

test('模型体检：嵌套命名原因按语言逐层本地化', () => {
    const { mh } = makeEnv({ lang: 'en' });
    const msg = mk('BPA_MEASURE_NAMING', {
        name: 'Sales_Amt',
        sep: mk('BPA_NAMING_SPACE_VS_UNDERSCORE', null, '使用空格分隔，但模型内同时存在下划线分隔的度量值'),
        case: mk('BPA_NAMING_UPPER_IN_LOWER', null, '包含大写字母，但模型内多数度量值为全小写'),
    }, '度量值「Sales_Amt」命名风格不一致：…');
    const f = { message: msg, severity: 'suggestion', object_type: 'measure', table: 'Sales', object: 'Sales_Amt' };
    assert.equal(
        mh.messageFor(f, 'en'),
        'Measure "Sales_Amt" has an inconsistent naming style: uses spaces for separation, but the model also contains measures separated by underscores; contains uppercase letters, but most measures in the model are all lowercase'
    );
    assert.equal(
        mh.messageFor(f, 'zh'),
        '度量值「Sales_Amt」命名风格不一致：使用空格分隔，但模型内同时存在下划线分隔的度量值；包含大写字母，但模型内多数度量值为全小写'
    );
    // 字典未收录的错误码：英文回退通用提示，中文回退 Rust 原文
    const unknown = { message: mk('BPA_NOT_IN_DICT', null, '某个未知错误'), severity: 'info', object_type: 'table', table: 'T', object: 'T' };
    assert.equal(mh.messageFor(unknown, 'zh'), '某个未知错误');
    assert.ok(!/[\u4e00-\u9fff]/.test(mh.messageFor(unknown, 'en')), '英文界面不得出现中文');
});

test('筛选：按严重级别与可修复筛选，无命中显示空状态', () => {
    const { mh } = makeEnv({ lang: 'zh' });
    const res = sampleResult();
    assert.equal(mh.filterFindings(res.findings, 'all').length, 3);
    assert.equal(mh.filterFindings(res.findings, 'warning').length, 1);
    assert.equal(mh.filterFindings(res.findings, 'suggestion').length, 2);
    assert.equal(mh.filterFindings(res.findings, 'fixable').length, 1);
    const empty = mh.renderFindingsHtml(res, { filter: 'error', lang: 'zh' });
    assert.ok(empty.includes('data-mh-empty="1"'));
    const emptyEn = mh.renderFindingsHtml({ success: true, findings: [] }, { filter: 'all', lang: 'en' });
    assert.ok(emptyEn.includes('No issues found'));
});

test('严重级别标签与徽章样式', () => {
    const { mh } = makeEnv({});
    assert.equal(mh.severityLabel('error', 'zh'), '错误');
    assert.equal(mh.severityLabel('warning', 'en'), 'Warning');
    assert.equal(mh.severityClass('error'), 'bg-danger');
    assert.equal(mh.severityClass('info'), 'bg-secondary');
    assert.equal(mh.severityClass('unknown'), 'bg-secondary');
});

// ---------- 扫描 / 修复流程 ----------

test('扫描：调用 bpa_scan 并渲染列表、来源与按钮状态', async () => {
    const calls = [];
    const res = sampleResult();
    const env = makeEnv({
        lang: 'zh',
        api: { bpa_scan: async () => { calls.push('scan'); return res; } },
    });
    await env.window.runModelHealthScan();
    assert.deepEqual(calls, ['scan']);
    assert.ok(env.els['mh-source'].textContent.includes('当前连接的模型'));
    assert.ok(env.els['mh-source'].textContent.includes('表 3'));
    assert.ok(env.els['mh-list'].innerHTML.includes('BPA-REL-BIDI'));
    assert.ok(env.els['mh-summary'].innerHTML.includes('可修复 1'));
    assert.equal(env.els['mh-fixall-btn'].disabled, false);
    assert.equal(env.els['mh-scan-btn'].disabled, false);
});

test('扫描失败：在状态区显示错误且不显示列表', async () => {
    const env = makeEnv({
        lang: 'zh',
        api: { bpa_scan: async () => ({ success: false, msg: '未连接 Power BI 模型' }) },
    });
    await env.window.runModelHealthScan();
    assert.ok(env.els['mh-status'].textContent.includes('未连接 Power BI 模型'));
    assert.ok(env.els['mh-status'].className.includes('alert-danger'));
    assert.equal(env.els['mh-list'].innerHTML, '');
    assert.equal(env.els['mh-fixall-btn'].disabled, true);
});

test('单条修复：确认后调用 bpa_apply_fix 并重新扫描', async () => {
    const applied = [];
    let scans = 0;
    let confirmMsg = '';
    const env = makeEnv({
        lang: 'zh',
        api: {
            bpa_scan: async () => { scans++; return scans === 1 ? sampleResult() : sampleResult({ findings: [], summary: { total: 0 } }); },
            bpa_apply_fix: async (fix) => { applied.push(fix); return { success: true, changed: true, message: 'ok' }; },
        },
        confirm: async (msg) => { confirmMsg = msg; return true; },
    });
    await env.window.runModelHealthScan();
    assert.equal(scans, 1);
    await env.window.applyModelHealthFix(1);
    assert.equal(applied.length, 1);
    assert.equal(applied[0].kind, 'set_format_string');
    assert.equal(applied[0].object, 'Profit');
    assert.ok(confirmMsg.includes('确认应用此修复'));
    assert.ok(confirmMsg.includes('Profit'));
    assert.equal(scans, 2, '修复后必须重新扫描');
    assert.ok(env.window.NexusModelHealth.getState().notice.includes('已修复'));
    assert.equal(env.window.NexusModelHealth.getState().error, '');
});

test('单条修复：用户取消确认则不写入', async () => {
    let applied = 0;
    const env = makeEnv({
        lang: 'zh',
        api: {
            bpa_scan: async () => sampleResult(),
            bpa_apply_fix: async () => { applied++; return { success: true, changed: true }; },
        },
        confirm: async () => false,
    });
    await env.window.runModelHealthScan();
    await env.window.applyModelHealthFix(1);
    assert.equal(applied, 0);
});

test('单条修复失败：显示失败原因且保留原结果', async () => {
    const env = makeEnv({
        lang: 'zh',
        api: {
            bpa_scan: async () => sampleResult(),
            bpa_apply_fix: async () => ({ success: false, msg: '写入被拒绝' }),
        },
        confirm: async () => true,
    });
    await env.window.runModelHealthScan();
    await env.window.applyModelHealthFix(1);
    const st = env.window.NexusModelHealth.getState();
    assert.ok(st.error.includes('写入被拒绝'));
    assert.ok(st.error.includes('修复失败'));
    assert.ok(env.els['mh-status'].textContent.includes('写入被拒绝'));
});

test('一键修复：部分失败时汇总成功数与失败原因，不静默吞掉', async () => {
    const applied = [];
    let scans = 0;
    const twoFixable = sampleResult({
        summary: { total: 4, error: 0, warning: 1, suggestion: 3, info: 0, fixable: 2 },
        findings: sampleResult().findings.concat([{
            rule_id: 'BPA-DAX-DIVIDE', severity: 'suggestion', object_type: 'measure',
            table: 'Sales', object: 'Ratio',
            message: mk('BPA_DAX_DIVIDE', { name: 'Ratio' }, '度量值「Ratio」使用 / 直接相除'),
            fixable: true,
            fix: {
                kind: 'rewrite_divide', table: 'Sales', object_type: 'measure', object: 'Ratio',
                value: 'DIVIDE(a, b)',
                summary: mk('BPA_FIX_REWRITE_DIVIDE', { name: 'Ratio' }, '将度量值「Ratio」中的 / 改写为 DIVIDE()'),
            },
        }]),
    });
    const env = makeEnv({
        lang: 'zh',
        api: {
            bpa_scan: async () => { scans++; return scans === 1 ? twoFixable : twoFixable; },
            bpa_apply_fix: async (fix) => {
                applied.push(fix.object);
                if (fix.object === 'Ratio') return { success: false, msg: '表达式无法安全改写' };
                return { success: true, changed: true };
            },
        },
        confirm: async () => true,
    });
    await env.window.runModelHealthScan();
    await env.window.applyAllModelHealthFixes();
    assert.deepEqual(applied, ['Profit', 'Ratio']);
    const st = env.window.NexusModelHealth.getState();
    assert.ok(st.error.includes('已修复 1 项'));
    assert.ok(st.error.includes('1 项失败'));
    assert.ok(st.error.includes('表达式无法安全改写'));
    assert.equal(scans, 2, '一键修复后仍需重新扫描');
});

// ---------- 接线 ----------

test('index.html 已接入模型体检标签页与脚本', () => {
    assert.ok(html.includes('data-bs-target="#tab-health"'));
    assert.ok(html.includes('id="tab-health"'));
    assert.ok(html.includes('onclick="initModelHealth()"'));
    assert.ok(html.includes('onclick="runModelHealthScan()"'));
    assert.ok(html.includes('onclick="applyAllModelHealthFixes()"'));
    assert.ok(html.includes('src="js/model_health.js'));
    for (const id of ['mh-source', 'mh-status', 'mh-summary', 'mh-filters', 'mh-list', 'mh-scan-btn', 'mh-fixall-btn']) {
        assert.ok(html.includes('id="' + id + '"'), '缺少元素 #' + id);
    }
});

test('bridge.js 暴露 bpa_scan / bpa_apply_fix 并按连接状态选择扫描源', async () => {
    function loadBridge(invokeImpl) {
        const window = {
            dispatchEvent: () => {},
            addEventListener: () => {},
            __TAURI_INTERNALS__: { invoke: invokeImpl },
            __TAURI__: { event: { listen: async () => () => {} } },
        };
        const document = { readyState: 'complete', addEventListener: () => {}, dispatchEvent: () => {} };
        const fn = new Function('window', 'document', 'localStorage', 'fetch', 'Event', bridgeJs + '\n;return window.appBridge;');
        return fn(window, document, { getItem: () => null, setItem: () => {} }, async () => ({ ok: false }), class Event {}).api;
    }

    const calls = [];
    const api = loadBridge(async (cmd, args) => {
        calls.push([cmd, args]);
        if (cmd === 'pbi_conn_args') return { port: 4321, catalog: 'Model' };
        if (cmd === 'config_get') return { pbip_experimental: true, pbip_path: 'C:/proj' };
        if (cmd === 'bpa_scan') return { success: true, findings: [] };
        if (cmd === 'bpa_apply_fix') return { success: true, changed: true };
        return {};
    });
    assert.equal(typeof api.bpa_scan, 'function');
    assert.equal(typeof api.bpa_apply_fix, 'function');
    await api.bpa_scan();
    const scan = calls.find((c) => c[0] === 'bpa_scan');
    assert.ok(scan, '必须调用 bpa_scan 命令');
    assert.equal(scan[1].port, 4321);
    assert.equal(scan[1].catalog, 'Model');
    assert.equal(scan[1].pbipPath, null, '已连接时不应带 PBIP 路径');

    await api.bpa_apply_fix({ kind: 'set_format_string', table: 'T', object: 'M', value: '0' });
    const fix = calls.find((c) => c[0] === 'bpa_apply_fix');
    assert.ok(fix, '必须调用 bpa_apply_fix 命令');
    assert.equal(fix[1].fix.object, 'M');
    assert.equal(fix[1].port, 4321);

    // 未连接 → 回退到 PBIP 项目路径
    const calls2 = [];
    const api2 = loadBridge(async (cmd, args) => {
        calls2.push([cmd, args]);
        if (cmd === 'pbi_conn_args') return { port: 0, catalog: '' };
        if (cmd === 'config_get') return { pbip_experimental: true, pbip_path: 'C:/proj' };
        return { success: true, findings: [] };
    });
    await api2.bpa_scan();
    const scan2 = calls2.find((c) => c[0] === 'bpa_scan');
    assert.equal(scan2[1].port, 0);
    assert.equal(scan2[1].pbipPath, 'C:/proj');

    // 未开启 PBIP 实验开关时不带路径
    const calls3 = [];
    const api3 = loadBridge(async (cmd, args) => {
        calls3.push([cmd, args]);
        if (cmd === 'pbi_conn_args') return { port: 0, catalog: '' };
        if (cmd === 'config_get') return { pbip_experimental: false, pbip_path: 'C:/proj' };
        return { success: false, msg: 'not connected' };
    });
    await api3.bpa_scan();
    assert.equal(calls3.find((c) => c[0] === 'bpa_scan')[1].pbipPath, null);
});

test('i18n 词典包含模型体检静态文案', () => {
    for (const s of ['Model health', 'Model health check', 'Scan model', 'Fix all fixable']) {
        assert.ok(i18nJs.includes("'" + s + "'"), '缺少词条: ' + s);
    }
});
