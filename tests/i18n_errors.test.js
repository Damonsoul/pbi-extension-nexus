/* 错误文案本地化回归测试（jsdom）
 *
 * 机制：Rust 侧 nx_err / nx_errp 给错误文案加稳定错误码标记
 *   [[nx:CODE]]中文原文  /  [[nx:CODE|<base64url(JSON 参数)>]]中文原文
 * 前端 i18n_errors.js 按当前界面语言（nexus_ui_lang：zh 默认 / en）集中映射：
 *   - zh：剥掉标记，显示中文原文（保持现状）
 *   - en：按 CODE 生成英文文案并替换 {name} 参数；未收录的中文回退到通用英文提示
 * 对话错误 <!--nx-error:CODE--> 走 CHAT_ERRORS 映射。
 *
 * 运行：node --test tests/i18n_errors.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const i18nSrc = fs.readFileSync(path.join(ROOT, 'frontend', 'nexus-i18n.js'), 'utf8');
const errorsSrc = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'i18n_errors.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(ROOT, 'frontend', 'index.html'), 'utf8');
const langZh = JSON.parse(fs.readFileSync(path.join(ROOT, 'frontend', 'lang', 'zh.json'), 'utf8'));
const langEn = JSON.parse(fs.readFileSync(path.join(ROOT, 'frontend', 'lang', 'en.json'), 'utf8'));

function makeWindow(bodyHtml = '') {
  const dom = new JSDOM(`<!doctype html><html><body>${bodyHtml}</body></html>`, {
    url: 'http://localhost/',
    runScripts: 'outside-only',
  });
  // 单一来源字典：测试直接注入 frontend/lang/*.json（浏览器内由 i18n_errors.js 自行加载）
  dom.window.__nexusLangData = { zh: langZh, en: langEn };
  dom.window.eval(i18nSrc);
  dom.window.eval(errorsSrc);
  return dom.window;
}

function marker(code, params, zh) {
  if (!params) return `[[nx:${code}]]${zh}`;
  const b64 = Buffer.from(JSON.stringify(params), 'utf8').toString('base64url');
  return `[[nx:${code}|${b64}]]${zh}`;
}

function loc(win, lang, text) {
  win.nexusApplyLang(lang);
  return win.nexusLocalizeError(text);
}

test('英文界面：高频错误输出英文（静态文案 + 参数替换）', () => {
  const w = makeWindow();
  const cases = [
    [marker('CMD_SAVE_CONFIG', { e: 'access denied' }, '保存配置失败: access denied'),
      'Failed to save configuration: access denied'],
    [marker('CMD_CLOUD_NOT_LOGGED_IN', null, '尚未登录云端 Power BI，请先输入账号密码登录'),
      'You are not signed in to Power BI Cloud. Enter your account and password to sign in first.'],
    [marker('CMD_MODEL_NOT_CONFIGURED', null, '请先在设置中配置模型服务商与 API Key'),
      'Configure a model provider and API key in Settings first.'],
    [marker('CMD_FUNCTION_NOT_FOUND', { name: 'SUMX' }, '未找到函数：SUMX'),
      'Function not found: SUMX'],
    [marker('CMD_FILE_NOT_FOUND', { path: 'C:\\tmp\\a.txt' }, '文件不存在: C:\\tmp\\a.txt'),
      'File not found: C:\\tmp\\a.txt'],
    [marker('CLOUD_LOGIN_USERNAME_REQUIRED', null, '请输入账号（邮箱）'),
      'Enter your account (email).'],
    [marker('AGENT_PBI_NOT_CONNECTED', null, '尚未连接 Power BI 模型，请先在左侧连接实例。'),
      'Not connected to a Power BI model. Connect to an instance from the left panel first.'],
    [marker('FP_TABLE_NAME_INVALID', { name: '../evil' }, '表名包含非法字符或路径：../evil'),
      'Table name contains illegal characters or path segments: ../evil'],
  ];
  for (const [input, expected] of cases) {
    const out = loc(w, 'en', input);
    assert.strictEqual(out, expected);
    assert.doesNotMatch(out, /[\u4e00-\u9fff]/, `英文界面不应含中文: ${out}`);
  }
});

test('中文界面：剥掉错误码标记，原文保持不变', () => {
  const w = makeWindow();
  const zh = '保存配置失败: access denied';
  assert.strictEqual(loc(w, 'zh', marker('CMD_SAVE_CONFIG', { e: 'access denied' }, zh)), zh);
  assert.strictEqual(
    loc(w, 'zh', marker('CMD_FUNCTION_NOT_FOUND', { name: 'SUMX' }, '未找到函数：SUMX')),
    '未找到函数：SUMX'
  );
  // 不带标记的原文原样返回
  assert.strictEqual(loc(w, 'zh', '普通错误'), '普通错误');
});

test('英文界面：AAD 错误码参数正确渲染，嵌套错误参数递归本地化', () => {
  const w = makeWindow();
  const aadZh = '账号或密码错误，请检查后重试（AADSTS50126）';
  assert.strictEqual(
    loc(w, 'en', marker('CLOUD_AAD_BAD_CREDENTIALS', { code: 'AADSTS50126' }, aadZh)),
    'Incorrect account or password. Check and try again (AADSTS50126)'
  );
  assert.strictEqual(
    loc(w, 'zh', marker('CLOUD_AAD_BAD_CREDENTIALS', { code: 'AADSTS50126' }, aadZh)),
    aadZh
  );
  // 参数本身是带错误码的错误（map_http_error → CLOUD_HTTP_403）
  const detail = marker('CLOUD_HTTP_403', null, '当前账号没有访问该工作区或报表的权限');
  const outer = marker('CMD_CLOUD_RLS_TOKEN_FAILED', { detail }, `按 RLS 角色生成嵌入令牌失败：${detail}`);
  assert.strictEqual(
    loc(w, 'en', outer),
    'Failed to generate an embed token for RLS roles: This account does not have permission to access that workspace or report.'
  );
});

test('英文界面：对话错误标记（error_hints）映射为英文；中文界面保持原样', () => {
  const w = makeWindow();
  const marked = '<!--nx-error:auth-->\n\n⚠️ 鉴权失败（401/403）：API Key 可能无效或已过期。请到「系统设置」检查模型与密钥。';
  const en = loc(w, 'en', marked);
  assert.match(en, /^<!--nx-error:auth-->/);
  assert.match(en, /Authentication failed \(401\/403\)/);
  assert.doesNotMatch(en, /[\u4e00-\u9fff]/);
  assert.strictEqual(loc(w, 'zh', marked), marked);
  // 另一个高频错误：429 限流
  const quota = loc(w, 'en', '<!--nx-error:quota-->\n\n⚠️ 请求被限流或额度不足（429）。请稍后重试，或检查账户余额/配额。');
  assert.match(quota, /Rate limited or quota exceeded \(429\)/);
});

test('英文界面：聊天收尾说明标记本地化；未收录的中文错误回退通用英文', () => {
  const w = makeWindow();
  const note = marker('CHAT_TRUNCATED_NOTE', null, '⚠️ 回复因达到输出长度上限被截断。可发送「继续」接着输出。');
  assert.strictEqual(
    loc(w, 'en', note),
    '⚠️ The reply was truncated at the output length limit. Send "continue" to keep going.'
  );
  assert.strictEqual(loc(w, 'zh', note), '⚠️ 回复因达到输出长度上限被截断。可发送「继续」接着输出。');

  const unknownZh = '某个尚未收录错误码的中文错误';
  const fallback = loc(w, 'en', unknownZh);
  assert.strictEqual(fallback, w.nexusErrorI18n.genericEn());
  assert.doesNotMatch(fallback, /[\u4e00-\u9fff]/);
  // 未带标记的英文技术错误原样保留
  assert.strictEqual(loc(w, 'en', 'connection refused'), 'connection refused');
});

test('nexusLocalizeContent 只处理带标记的内容，普通文本原样返回', () => {
  const w = makeWindow();
  w.nexusApplyLang('en');
  assert.strictEqual(w.nexusLocalizeContent('普通模型回答，不翻译'), '普通模型回答，不翻译');
  const marked = marker('CHAT_EMPTY_AFTER_TOOLS', null, '⚠️ 模型在工具执行后没有继续回复（连接可能中断）。发送「继续」我会接着处理。');
  assert.match(w.nexusLocalizeContent(marked), /The model did not continue after running tools/);
  w.nexusApplyLang('zh');
  assert.strictEqual(w.nexusLocalizeContent(marked), '⚠️ 模型在工具执行后没有继续回复（连接可能中断）。发送「继续」我会接着处理。');
});

test('Rust 侧所有错误码都在 frontend/lang 字典中有英文/中文模板', () => {
  const w = makeWindow();
  const enCodes = new Set(w.nexusErrorI18n.codes);
  const srcDir = path.join(ROOT, 'src');
  const codes = new Set();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.rs')) {
        const text = fs.readFileSync(full, 'utf8');
        const re = /"(CMD_[A-Z0-9_]+|CLOUD_[A-Z0-9_]+|CHAT_[A-Z0-9_]+|AGENT_[A-Z0-9_]+|FP_[A-Z0-9_]+|BPA_[A-Z0-9_]+)"/g;
        let m;
        while ((m = re.exec(text))) codes.add(m[1]);
      }
    }
  };
  walk(srcDir);
  assert.ok(codes.size > 100, `扫描到的错误码过少: ${codes.size}`);
  const missing = [...codes].filter((c) => c.startsWith('CHAT_') ? false : !enCodes.has(c));
  assert.deepStrictEqual(missing, [], `缺少字典模板的错误码: ${missing.join(', ')}`);
  // CHAT_* 收尾说明映射到 chat.<name> key
  for (const c of codes) {
    if (!c.startsWith('CHAT_')) continue;
    const key = 'chat.' + c.slice(5).toLowerCase();
    assert.ok(typeof langEn[key] === 'string' && langEn[key], `缺少英文模板: ${key}`);
    assert.ok(typeof langZh[key] === 'string' && langZh[key], `缺少中文模板: ${key}`);
  }
  // error_hints 的 9 个对话错误码也必须有映射（chat.error.<code>）
  const chatCodes = new Set(w.nexusErrorI18n.chatCodes);
  for (const c of ['tool_reject', 'auth', 'quota', 'model_missing', 'context_overflow', 'upstream_reset', 'timeout', 'network', 'unknown']) {
    assert.ok(chatCodes.has(c), `缺少对话错误字典条目: chat.error.${c}`);
  }
});

test('英文界面：模型体检（BPA_*）与云端 DAX 查询错误码渲染英文，中文界面按字典模板渲染', () => {
  const w = makeWindow();
  const cases = [
    [marker('BPA_NO_SOURCE', null, '未连接 Power BI 模型，也未配置 PBIP 项目路径：请先连接模型，或在设置中启用并选择 PBIP 项目'),
      'Not connected to a Power BI model and no PBIP project path is configured. Connect to a model first, or enable and select a PBIP project in Settings'],
    [marker('BPA_FIX_MEASURE_NOT_FOUND_LIVE', { object: 'Profit', table: 'Sales' }, '未找到度量值「Profit」（表「Sales」），模型可能已变更，请重新扫描'),
      'Measure "Profit" not found (table "Sales"). The model may have changed; scan again'],
    [marker('BPA_FIX_FORMAT_SET', { object: 'Profit', value: '#,0.00' }, '已把度量值「Profit」的格式字符串设为 #,0.00'),
      'Set the format string of measure "Profit" to #,0.00'],
    [marker('BPA_REL_TYPE_MISMATCH', { disp: 'Sales-Product', from_table: 'Sales', from_column: 'ProductKey', from_type: 'Int64', to_table: 'Product', to_column: 'ProductKey', to_type: 'String' },
      '关系「Sales-Product」两端列数据类型不一致：Sales[ProductKey] 为 Int64，Product[ProductKey] 为 String'),
      'Relationship "Sales-Product" has mismatched column data types: Sales[ProductKey] is Int64, Product[ProductKey] is String'],
    [marker('BPA_RULE_REL_BIDI_TITLE', null, '双向关系'), 'Bidirectional relationships'],
    [marker('BPA_RULE_DAX_DIVIDE_DESC', null, 'DAX 表达式用 / 相除而未使用 DIVIDE()；度量值可一键改写'),
      'DAX expression divides with / instead of DIVIDE(); measures can be rewritten in one click'],
    [marker('CMD_CLOUD_DAX_QUERY_FAILED', { detail: 'The name \'Sales2\' does not exist' }, 'DAX 查询失败：The name \'Sales2\' does not exist'),
      'DAX query failed: The name \'Sales2\' does not exist'],
    [marker('CMD_CLOUD_DAX_INVALID', null, 'DAX 查询无效，请检查语法与表名列名'),
      'Invalid DAX query. Check the syntax and table/column names'],
    [marker('CLOUD_DATASET_QUERY_FORBIDDEN', null, '当前账号没有查询该数据集的权限（需数据集生成权限，且租户已允许执行查询 REST API）'),
      'This account is not allowed to query the dataset (Build permission on the dataset is required, and the tenant must allow the Execute Queries REST API)'],
    [marker('CMD_CLOUD_TABLE_NOT_FOUND', { table: 'Sales2', tables: 'Sales, Product' }, '未找到表「Sales2」，可用表：Sales, Product'),
      'Table "Sales2" not found. Available tables: Sales, Product'],
    [marker('CMD_CLOUD_DAX_TOO_LARGE', null, 'DAX 查询结果过大，请缩小查询范围（如加 TOPN 或筛选条件）'),
      'DAX query result is too large. Narrow the query (e.g. add TOPN or filters)'],
  ];
  for (const [input, expected] of cases) {
    const out = loc(w, 'en', input);
    assert.strictEqual(out, expected);
    assert.doesNotMatch(out, /[\u4e00-\u9fff]/, `英文界面不应含中文: ${out}`);
  }
  // 中文界面：按字典中文模板渲染（带参数）
  assert.strictEqual(
    loc(w, 'zh', marker('BPA_FIX_FORMAT_SET', { object: 'Profit', value: '#,0.00' }, '已把度量值「Profit」的格式字符串设为 #,0.00')),
    '已把度量值「Profit」的格式字符串设为 #,0.00'
  );
  // 嵌套标记：命名原因作为参数递归本地化
  const nested = marker('BPA_MEASURE_NAMING_ONE', {
    name: 'Sales_Amt',
    reason: marker('BPA_NAMING_MIXED_SEP', null, '同一名称中混用空格与下划线'),
  }, '度量值「Sales_Amt」命名风格不一致：同一名称中混用空格与下划线');
  assert.strictEqual(
    loc(w, 'en', nested),
    'Measure "Sales_Amt" has an inconsistent naming style: mixes spaces and underscores in the same name'
  );
  assert.strictEqual(
    loc(w, 'zh', nested),
    '度量值「Sales_Amt」命名风格不一致：同一名称中混用空格与下划线'
  );
});

test('keyed 字典：nexusT / data-i18n 按 key 取当前语言文案（settings.* / updater.*）', () => {
  const w = makeWindow('<div id="s" data-i18n="settings.profile_deleted">settings.profile_deleted</div>');
  w.nexusApplyLang('zh');
  assert.strictEqual(w.nexusT('updater.checking'), '正在检查更新...');
  assert.strictEqual(w.nexusT('settings.http_timeout_saved'), '已保存：{timeout} 秒，重试 {retry} 次（立即生效，无需重启）');
  assert.strictEqual(w.document.getElementById('s').textContent, '配置已删除');
  // 未命中的普通英文文本仍走旧词典 / 原样返回
  assert.strictEqual(w.nexusT('Save failed: '), '保存失败：');
  w.nexusApplyLang('en');
  assert.strictEqual(w.nexusT('updater.checking'), 'Checking for updates...');
  assert.strictEqual(w.document.getElementById('s').textContent, 'Configuration deleted');
  assert.strictEqual(w.nexusT('not-a-key'), 'not-a-key');
});

test('审批弹窗文案随界面语言切换（zh 中文 / en 英文，不再中英混杂）', () => {
  const start = indexHtml.indexOf('<div class="modal fade" id="toolApprovalModal"');
  const end = indexHtml.indexOf('<script src="lib/js/bootstrap.bundle.min.js">', start);
  assert.ok(start > 0 && end > start, 'index.html 必须包含审批弹窗标记');
  const modalHtml = indexHtml.slice(start, end);
  const w = makeWindow(modalHtml);
  // 英文界面保持英文源
  w.nexusApplyLang('en');
  const modal = w.document.getElementById('toolApprovalModal');
  assert.match(modal.textContent, /Approval required/);
  assert.match(modal.textContent, /Confirm this write action before it runs/);
  assert.match(modal.textContent, /Arguments \(read only\)/);
  assert.match(modal.textContent, /Allow this exact tool and arguments for 5 minutes/);
  // 中文界面全部翻译为中文
  w.nexusApplyLang('zh');
  assert.match(modal.textContent, /需要你的授权/);
  assert.match(modal.textContent, /执行前请确认此写操作/);
  assert.match(modal.textContent, /参数（只读）/);
  assert.match(modal.textContent, /5 分钟内允许此工具及相同参数/);
  assert.match(modal.textContent, /拒绝/);
  assert.match(modal.textContent, /允许/);
  // JS 动态写入的提示（chat.js 设置 data-i18n 后调用 nexusTranslate）
  const hint = w.document.createElement('p');
  hint.setAttribute('data-i18n', 'This action changes the live Power BI model. Review the arguments carefully before allowing.');
  hint.textContent = hint.getAttribute('data-i18n');
  modal.appendChild(hint);
  w.nexusApplyLang('zh');
  assert.strictEqual(hint.textContent, '此操作会修改当前 Power BI 模型，请仔细检查参数后再允许。');
  w.nexusApplyLang('en');
  assert.strictEqual(hint.textContent, 'This action changes the live Power BI model. Review the arguments carefully before allowing.');
});

test('桥接层 ti/asFail 接入本地化：Rust Err 在英文界面显示英文', async () => {
  const bridgeSrc = fs.readFileSync(path.join(ROOT, 'frontend', 'bridge.js'), 'utf8');
  const w = makeWindow();
  w.nexusApplyLang('en');
  w.__TAURI_INTERNALS__ = {
    invoke: async () => { throw marker('CMD_MODEL_NOT_CONFIGURED', null, '请先在设置中配置模型服务商与 API Key'); },
  };
  w.eval(bridgeSrc);
  const res = await w.appBridge.api.updater_check();
  assert.strictEqual(res.success, false);
  assert.strictEqual(res.msg, 'Configure a model provider and API key in Settings first.');
  // 中文界面剥掉标记
  w.nexusApplyLang('zh');
  const zhRes = await w.appBridge.api.updater_check();
  assert.strictEqual(zhRes.msg, '请先在设置中配置模型服务商与 API Key');
});
