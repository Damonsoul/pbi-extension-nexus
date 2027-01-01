// tests/cloud_provenance.test.js — 灵枢回答级 A/B/C 溯源标签（派生规则 / 徽章渲染 / 标签随消息保留）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf-8');
const cloudJs = read('frontend/js/cloud.js');
const cloudCss = read('frontend/css/cloud.css');
const i18n = read('frontend/nexus-i18n.js');

function makeCloudEnv(apiImpl, opts) {
    const els = {};
    function makeEl(id) {
        const classes = new Set();
        const listeners = {};
        const el = {
            id, value: '', textContent: '', innerHTML: '', style: {}, attrs: {}, __listeners: listeners,
            classList: {
                add: (c) => classes.add(c),
                remove: (c) => classes.delete(c),
                toggle: (c, force) => {
                    if (force === undefined) { classes.has(c) ? classes.delete(c) : classes.add(c); }
                    else if (force) classes.add(c); else classes.delete(c);
                },
                contains: (c) => classes.has(c),
            },
            setAttribute(k, v) { el.attrs[k] = v; },
            getAttribute(k) { return k in el.attrs ? el.attrs[k] : null; },
            querySelector() { return { addEventListener() {} }; },
            addEventListener() {},
            removeEventListener() {},
        };
        return el;
    }
    const window = {
        appBridge: { api: apiImpl },
        innerWidth: 1280,
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() {},
    };
    if (opts && opts.lang) window.I18n = { getLang: () => opts.lang };
    const document = {
        getElementById: (id) => els[id] || (els[id] = makeEl(id)),
        addEventListener() {},
    };
    const sandbox = {
        window, document, console, URL,
        setTimeout: () => 1,
        clearTimeout() {},
        setInterval: () => 1,
        clearInterval() {},
    };
    vm.createContext(sandbox);
    vm.runInContext(cloudJs, sandbox);
    return { window, els, document };
}

// 构造一个 assistant 消息并派生标签
function derive(env, msg) {
    return env.window.NexusCloud.cloudProvenanceDerive(msg);
}
const call = (name, status, result) => ({ name, status: status || 'done', result });
const assistant = (content, toolCalls) => ({ role: 'assistant', content, error: false, streaming: false, toolCalls });

// ---------- 派生规则 ----------

test('溯源规则：成功读取实时数据 → A 已核实', () => {
    const env = makeCloudEnv({});
    const p = derive(env, assistant('本月销售额为 120 万。', [
        call('get_visuals_data', 'done', { visuals: [{ name: 'v1', columns: ['月'], rows: [['1月', 120]], rowCount: 1 }] }),
    ]));
    assert.equal(p.tag, 'A');
    assert.equal(p.reads, 1);
    assert.equal(p.failed, 0);
    const p2 = derive(env, assistant('已读取报表上下文。', [call('get_current_pbi_context', 'done', { report: 'r', text: 'ctx' })]));
    assert.equal(p2.tag, 'A');
    const p3 = derive(env, assistant('页面列表如下。', [call('get_report_pages', 'done', { pages: [{ name: 'p1' }] })]));
    assert.equal(p3.tag, 'A');
    const p4 = derive(env, assistant('当前筛选器：无。', [call('get_filter_state', 'done', { scope: 'report', filters: [] })]));
    assert.equal(p4.tag, 'A');
    const p5 = derive(env, assistant('书签：无。', [call('get_bookmarks', 'done', { bookmarks: [] })]));
    assert.equal(p5.tag, 'A');
});

test('溯源规则：成功的报表操作与外发消息也算 A（平台回执可核实）', () => {
    const env = makeCloudEnv({});
    const a = derive(env, assistant('已切换到「销售概览」页。', [call('navigate_to_page', 'done', { success: true, page: { name: 'p2' } })]));
    assert.equal(a.tag, 'A');
    assert.equal(a.actions, 1);
    const s = derive(env, assistant('已发送到 Telegram。', [call('send_message', 'done', { success: true, platform: 'Telegram' })]));
    assert.equal(s.tag, 'A');
    assert.equal(s.sends, 1);
});

test('溯源规则：send_message 返回 success:false 视为失败 → C', () => {
    const env = makeCloudEnv({});
    const p = derive(env, assistant('发送失败：未配置平台。', [call('send_message', 'error', { success: false, error: '未配置平台' })]));
    assert.equal(p.tag, 'C');
    assert.equal(p.failed, 1);
    assert.equal(p.sends, 0);
});

test('溯源规则：get_visuals_data 所有图表都 error / 空结果 → 不算拿到数据 → C', () => {
    const env = makeCloudEnv({});
    const allErr = derive(env, assistant('无法导出图表数据。', [
        call('get_visuals_data', 'done', { visuals: [{ name: 'v1', error: 'exportData is not supported' }] }),
    ]));
    assert.equal(allErr.tag, 'C');
    assert.equal(allErr.reads, 0);
    assert.equal(allErr.readFails, 1);
    const empty = derive(env, assistant('图表返回了空数据。', [
        call('get_visuals_data', 'done', { visuals: [{ name: 'v1', columns: [], rows: [], empty: true }] }),
    ]));
    assert.equal(empty.tag, 'C');
    assert.equal(empty.reads, 0);
    // 一个图表 error、另一个有数据 → 仍算拿到实时数据 → A
    const mixed = derive(env, assistant('有效图表数据如上。', [
        call('get_visuals_data', 'done', { visuals: [
            { name: 'v1', error: 'exportData is not supported' },
            { name: 'v2', columns: ['c'], rows: [[1]] },
        ] }),
    ]));
    assert.equal(mixed.tag, 'A');
    assert.equal(mixed.reads, 1);
});

test('溯源规则：工具抛异常（status=error）且无其它成功调用 → C', () => {
    const env = makeCloudEnv({});
    const p = derive(env, assistant('读取失败，请稍后再试。', [call('get_visuals_data', 'error', { error: 'boom' })]));
    assert.equal(p.tag, 'C');
    assert.equal(p.failed, 1);
    // 读取失败 + 另一个读取成功 → A，同时记录失败次数
    const p2 = derive(env, assistant('已读取页面列表。', [
        call('get_visuals_data', 'error', { error: 'boom' }),
        call('get_report_pages', 'done', { pages: [] }),
    ]));
    assert.equal(p2.tag, 'A');
    assert.equal(p2.reads, 1);
    assert.equal(p2.failed, 1);
});

test('溯源规则：无实时数据但回答引用外部链接 → B 有引用', () => {
    const env = makeCloudEnv({});
    const p = derive(env, assistant('可参考 [Power BI 文档](https://learn.microsoft.com/power-bi/) 了解 RLS。', []));
    assert.equal(p.tag, 'B');
    assert.equal(p.links, 1);
    // 链接重复出现只算 1 个
    const dup = derive(env, assistant('见 https://a.example.com/doc 与 https://a.example.com/doc。', []));
    assert.equal(dup.tag, 'B');
    assert.equal(dup.links, 1);
    // 工具失败但有外部引用 → B（有引用优先于未核实）
    const withFail = derive(env, assistant('数据读取失败，可参考 https://learn.microsoft.com/power-bi/ 手动查看。', [
        call('get_visuals_data', 'error', { error: 'boom' }),
    ]));
    assert.equal(withFail.tag, 'B');
});

test('溯源规则：拿到实时数据又有外部链接 → 仍是 A，提示里注明链接数', () => {
    const env = makeCloudEnv({});
    const p = derive(env, assistant('本月为 120 万，口径见 https://learn.microsoft.com/power-bi/ 。', [
        call('get_visuals_data', 'done', { visuals: [{ name: 'v1', columns: ['c'], rows: [[120]] }] }),
    ]));
    assert.equal(p.tag, 'A');
    assert.equal(p.links, 1);
    const tip = env.window.NexusCloud.cloudProvenanceTip(p);
    assert.match(tip, /引用外部链接 1 个/);
    assert.match(tip, /判定：已核实/);
});

test('溯源规则：无工具调用且回答含数字 → C（纯模型知识作答）', () => {
    const env = makeCloudEnv({});
    const p = derive(env, assistant('根据经验，本月销售额大约是 120 万。', []));
    assert.equal(p.tag, 'C');
    assert.equal(p.failed, 0);
    const tip = env.window.NexusCloud.cloudProvenanceTip(p);
    assert.match(tip, /未读取实时数据，回答含数值/);
    assert.match(tip, /判定：未核实/);
});

test('溯源规则：无工具调用、无链接、无数字的纯解释回答 → 不打标', () => {
    const env = makeCloudEnv({});
    assert.equal(derive(env, assistant('你好，我可以帮你分析当前报表。', [])), null);
    assert.equal(derive(env, assistant('DAX 度量值是在筛选上下文里求值的表达式。', [])), null);
    // 空回答 / 纯空白不打标
    assert.equal(derive(env, assistant('   ', [])), null);
});

test('溯源规则：流式生成中、消息出错、工具仍在运行时不打标', () => {
    const env = makeCloudEnv({});
    assert.equal(derive(env, { role: 'assistant', content: '正在', streaming: true, toolCalls: [] }), null);
    assert.equal(derive(env, { role: 'assistant', content: '网络错误', error: true, toolCalls: [] }), null);
    assert.equal(derive(env, assistant('已完成一半。', [
        call('get_report_pages', 'done', { pages: [] }),
        call('get_visuals_data', 'running'),
    ])), null);
});

test('溯源提示文案：A 写明读取次数与判定结论', () => {
    const env = makeCloudEnv({});
    const p = derive(env, assistant('结果如上。', [
        call('get_visuals_data', 'done', { visuals: [{ name: 'v1', columns: ['c'], rows: [[1]] }] }),
        call('get_visuals_data', 'done', { visuals: [{ name: 'v2', columns: ['c'], rows: [[2]] }] }),
    ]));
    const tip = env.window.NexusCloud.cloudProvenanceTip(p);
    assert.match(tip, /本轮读取实时报表数据 2 次/);
    assert.match(tip, /判定：已核实/);
});

// ---------- 徽章渲染 ----------

test('徽章渲染：A/B/C 各自的图标、文案、data-prov 与 tooltip；无标签不输出', () => {
    const env = makeCloudEnv({}, { lang: 'zh' });
    const N = env.window.NexusCloud;
    const a = N.cloudProvenanceBadgeHtml(derive(env, assistant('120 万', [call('get_report_pages', 'done', { pages: [] })])));
    assert.match(a, /class="cloud-ai-prov" data-prov="A"/);
    assert.match(a, /bi-shield-check/);
    assert.match(a, />已核实</);
    assert.match(a, /title="[^"]*本轮读取实时报表数据 1 次/);
    const b = N.cloudProvenanceBadgeHtml(derive(env, assistant('见 https://example.com/doc', [])));
    assert.match(b, /data-prov="B"/);
    assert.match(b, /bi-quote/);
    assert.match(b, />有引用</);
    const c = N.cloudProvenanceBadgeHtml(derive(env, assistant('大约 120 万', [])));
    assert.match(c, /data-prov="C"/);
    assert.match(c, /bi-exclamation-triangle/);
    assert.match(c, />未核实</);
    assert.equal(N.cloudProvenanceBadgeHtml(null), '');
    assert.equal(N.cloudProvenanceBadgeHtml({ tag: null }), '');
});

test('徽章渲染：英文界面下走英文文案', () => {
    const env = makeCloudEnv({}, { lang: 'en' });
    const N = env.window.NexusCloud;
    const a = N.cloudProvenanceBadgeHtml(derive(env, assistant('done', [call('get_report_pages', 'done', { pages: [] })])));
    assert.match(a, />Verified</);
    assert.match(a, /Verdict: Verified/);
    const b = N.cloudProvenanceBadgeHtml(derive(env, assistant('see https://example.com', [])));
    assert.match(b, />Cited</);
    const c = N.cloudProvenanceBadgeHtml(derive(env, assistant('about 120', [])));
    assert.match(c, />Unverified</);
});

test('cloudRenderChat：助手气泡末尾渲染溯源徽章，用户气泡不渲染', () => {
    const env = makeCloudEnv({}, { lang: 'zh' });
    const st = env.window.NexusCloud.state;
    st.chat = [
        { role: 'user', content: '本月销售多少？' },
        assistant('本月销售额 120 万。', [call('get_visuals_data', 'done', { visuals: [{ name: 'v1', columns: ['c'], rows: [[120]] }] })]),
        assistant('本月大概 120 万。', []),
        { role: 'assistant', content: '正在思考', streaming: true, toolCalls: [] },
    ];
    env.window.NexusCloud.cloudRenderChat();
    const html = env.els['cloud-ai-messages'].innerHTML;
    assert.equal((html.match(/class="cloud-ai-prov"/g) || []).length, 2, '两条最终助手回答各一枚徽章，流式中不打标');
    assert.match(html, /data-prov="A"[\s\S]*?已核实/);
    assert.match(html, /data-prov="C"[\s\S]*?未核实/);
    assert.doesNotMatch(html, /data-prov="B"/);
});

// ---------- 标签随消息保存 / 重渲染与重载后保留 ----------

test('cloudAiSend：工具调用后的最终回答带 A 标签并写进消息记录，重载后仍在', async () => {
    let round = 0;
    const env = makeCloudEnv({
        cloudAiChat: async () => {
            round++;
            if (round === 1) {
                return { content: '', tool_calls: [{ id: 't1', function: { name: 'get_report_pages', arguments: '{}' } }] };
            }
            return { content: '当前报表有 1 个页面。' };
        },
    });
    const N = env.window.NexusCloud;
    N.state.embed = { getPages: async () => [{ name: 'p1', displayName: '首页', isActive: true }] };
    env.document.getElementById('cloud-ai-text').value = '有哪些页面？';
    await env.window.cloudAiSend();
    const last = N.state.chat[N.state.chat.length - 1];
    assert.equal(last.role, 'assistant');
    assert.ok(last.provenance && last.provenance.tag === 'A', '标签应写进消息记录');
    assert.equal(last.provenance.reads, 1);
    assert.match(env.els['cloud-ai-messages'].innerHTML, /data-prov="A"/);
    // 模拟「重载历史」：消息经 JSON 序列化再解析后重新渲染，标签仍在
    const reloaded = JSON.parse(JSON.stringify(N.state.chat));
    N.state.chat = reloaded;
    N.cloudRenderChat();
    assert.match(env.els['cloud-ai-messages'].innerHTML, /data-prov="A"/);
    assert.equal(N.state.chat[N.state.chat.length - 1].provenance.tag, 'A');
    // 重渲染是幂等的，不会重复加标签
    N.cloudRenderChat();
    assert.equal((env.els['cloud-ai-messages'].innerHTML.match(/class="cloud-ai-prov"/g) || []).length, 1);
});

test('cloudAiSend：无工具回答含数字 → C 标签写进消息记录', async () => {
    const env = makeCloudEnv({
        cloudAiChat: async () => ({ content: '据我了解大约 300 万。' }),
    });
    const N = env.window.NexusCloud;
    env.document.getElementById('cloud-ai-text').value = '估算一下销售额';
    await env.window.cloudAiSend();
    const last = N.state.chat[N.state.chat.length - 1];
    assert.equal(last.provenance.tag, 'C');
    assert.match(env.els['cloud-ai-messages'].innerHTML, /data-prov="C"/);
});

test('cloudProvenanceFor：消息记录里已保存的标签优先；缺标签的旧消息按工具轨迹现算', () => {
    const env = makeCloudEnv({}, { lang: 'zh' });
    const N = env.window.NexusCloud;
    const saved = { role: 'assistant', content: '旧回答', toolCalls: [], provenance: { tag: 'B', links: 1, reads: 0, actions: 0, sends: 0, failed: 0 } };
    assert.equal(N.cloudProvenanceFor(saved).tag, 'B');
    const legacy = assistant('旧回答 120 万', []);
    assert.equal(legacy.provenance, undefined);
    assert.equal(N.cloudProvenanceFor(legacy).tag, 'C');
    assert.equal(N.cloudProvenanceFor({ role: 'user', content: 'hi' }), null);
});

// ---------- 样式与词条 ----------

test('cloud.css 含溯源徽章样式（A/B/C 配色 + 深色主题 + hover/focus 展开原因）', () => {
    assert.match(cloudCss, /\.cloud-ai-prov\s*\{/);
    assert.match(cloudCss, /\.cloud-ai-prov\[data-prov="A"\] \.cloud-ai-prov-badge/);
    assert.match(cloudCss, /\.cloud-ai-prov\[data-prov="B"\] \.cloud-ai-prov-badge/);
    assert.match(cloudCss, /\.cloud-ai-prov\[data-prov="C"\] \.cloud-ai-prov-badge/);
    assert.match(cloudCss, /html\[data-bs-theme="dark"\] \.cloud-ai-prov\[data-prov="A"\]/);
    assert.match(cloudCss, /\.cloud-ai-prov:hover \.cloud-ai-prov-why/);
    assert.match(cloudCss, /\.cloud-ai-prov:focus-within \.cloud-ai-prov-why/);
});

test('nexus-i18n.js 含溯源标签中英词条', () => {
    for (const s of ['已核实', '有引用', '未核实']) {
        assert.ok(i18n.includes(`"${s}":`), `缺少中文→英文词条: ${s}`);
    }
    for (const s of ['Verified', 'Cited', 'Unverified']) {
        assert.ok(i18n.includes(`'${s}':`), `缺少英文→中文词条: ${s}`);
    }
});
