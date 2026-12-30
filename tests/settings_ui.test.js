/* 设置页改版（frontend/js/settings_ui.js）测试。
 *
 * 覆盖：两段式胶囊开关（点击/程序赋值/change 事件/禁用）、分段数值按钮、
 *       面包屑、查找设置过滤（行模式 + 卡片模式、无匹配提示、清空、Esc）、
 *       与 nexus_select.js 的协同（分段 select 不被下拉组件重复增强）、
 *       index.html / nexus-i18n.js 的接入检查。
 *
 * 运行：node --test tests/settings_ui.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const UI_JS = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'settings_ui.js'), 'utf8');
const SELECT_JS = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'nexus_select.js'), 'utf8');
const I18N_JS = fs.readFileSync(path.join(ROOT, 'frontend', 'nexus-i18n.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'frontend', 'index.html'), 'utf8');

const FIXTURE = `
<div id="page-settings">
  <div class="settings-topbar">
    <nav class="settings-breadcrumb">
      <span class="settings-breadcrumb-root">Settings</span>
      <span class="settings-breadcrumb-sep">/</span>
      <span id="settings-breadcrumb-current">General</span>
    </nav>
    <div class="settings-search">
      <input id="settings-search-input" class="form-control" type="text">
      <button id="settings-search-clear" class="d-none" type="button"></button>
    </div>
  </div>
  <div id="settings-search-empty" class="settings-search-empty d-none">No matching settings</div>
  <nav id="settingsTabs">
    <button id="tab-model-tab" class="settings-nav-item" type="button">AI Models</button>
    <button id="tab-general-tab" class="settings-nav-item active" type="button">General</button>
  </nav>
  <div class="tab-content">
    <div id="tab-model" class="tab-pane">
      <section class="settings-section nx-settings-card">
        <div class="nx-row">
          <div class="nx-row-label"><div class="nx-row-title">Provider</div></div>
          <div class="nx-row-control">
            <select id="cfg-provider" class="form-select">
              <option value="openai">OpenAI</option>
              <option value="azure">Azure OpenAI</option>
            </select>
          </div>
        </div>
      </section>
    </div>
    <div id="tab-general" class="tab-pane active">
      <section class="settings-section nx-settings-card">
        <div class="nx-row">
          <div class="nx-row-label"><div class="nx-row-title">Auto check for updates</div></div>
          <div class="nx-row-control">
            <div class="form-check form-switch nx-switch-only">
              <input class="form-check-input" type="checkbox" id="cfg-auto-check-update">
              <label class="form-check-label visually-hidden" for="cfg-auto-check-update">Auto check for updates</label>
            </div>
          </div>
        </div>
      </section>
      <section class="settings-section nx-settings-card">
        <div class="nx-row">
          <div class="nx-row-label"><div class="nx-row-title">Auto compact</div></div>
          <div class="nx-row-control">
            <div class="form-check form-switch nx-switch-only">
              <input class="form-check-input" type="checkbox" id="cfg-auto-compact" checked>
              <label class="form-check-label visually-hidden" for="cfg-auto-compact">Auto compact</label>
            </div>
          </div>
        </div>
        <div class="nx-row">
          <div class="nx-row-label"><div class="nx-row-title">Threshold</div></div>
          <div class="nx-row-control">
            <select id="cfg-auto-compact-ratio" class="form-select form-select-sm" data-nx-segmented aria-label="Threshold">
              <option value="0.6">60%</option>
              <option value="0.7">70%</option>
              <option value="0.8" selected>80% (recommended)</option>
              <option value="0.9">90%</option>
            </select>
          </div>
        </div>
        <div class="nx-row">
          <div class="nx-row-label"><div class="nx-row-title">Context window (tokens)</div></div>
          <div class="nx-row-control"><input id="cfg-context-window" class="form-control" type="number" value="0"></div>
        </div>
      </section>
      <section class="settings-section nx-settings-card">
        <div class="nx-row">
          <div class="nx-row-label"><div class="nx-row-title">HTTP timeout</div></div>
          <div class="nx-row-control"><input id="cfg-http-timeout" class="form-control" type="number" value="120"></div>
        </div>
        <div class="nx-row">
          <div class="nx-row-label"><div class="nx-row-title">HTTP retries</div></div>
          <div class="nx-row-control"><input id="cfg-http-retries" class="form-control" type="number" value="2"></div>
        </div>
      </section>
    </div>
  </div>
</div>`;

function boot(html, opts) {
  const dom = new JSDOM(`<!doctype html><html><body>${html || FIXTURE}</body></html>`, {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  if (opts && opts.nexusT) dom.window.nexusT = opts.nexusT;
  dom.window.eval(UI_JS);
  if (!opts || opts.withSelect !== false) dom.window.eval(SELECT_JS);
  return dom;
}

function click(dom, el) {
  el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
}

/* ---------- 两段式开关 ---------- */

test('switch: .form-check.form-switch 渲染成「关闭 / 开启」两段胶囊', () => {
  const dom = boot();
  const doc = dom.window.document;
  const chk = doc.getElementById('cfg-auto-check-update');
  assert.ok(chk.__nxToggle, '应生成开关实例');
  const group = chk.closest('.form-check').querySelector('.nx-toggle');
  assert.ok(group, '生成 .nx-toggle');
  const segs = group.querySelectorAll('.nx-toggle-seg');
  assert.strictEqual(segs.length, 2);
  assert.strictEqual(segs[0].getAttribute('data-value'), 'off');
  assert.strictEqual(segs[1].getAttribute('data-value'), 'on');
  assert.strictEqual(segs[0].textContent, 'Off');
  assert.strictEqual(segs[1].textContent, 'On');
  // 未勾选 → 关闭段高亮
  assert.strictEqual(segs[0].getAttribute('aria-pressed'), 'true');
  assert.strictEqual(segs[1].getAttribute('aria-pressed'), 'false');
  assert.strictEqual(group.classList.contains('is-on'), false);
  // 原 checkbox 仍在 DOM 里
  assert.strictEqual(chk.type, 'checkbox');
  assert.strictEqual(chk.checked, false);
});

test('switch: 点击「开启 / 关闭」改 checked 并触发 change（onchange 照常执行）', () => {
  const dom = boot();
  const doc = dom.window.document;
  const chk = doc.getElementById('cfg-auto-check-update');
  let changes = 0;
  chk.addEventListener('change', () => changes++);
  const toggle = chk.__nxToggle;

  click(dom, toggle.onBtn);
  assert.strictEqual(chk.checked, true);
  assert.strictEqual(changes, 1);
  assert.strictEqual(toggle.onBtn.getAttribute('aria-pressed'), 'true');
  assert.strictEqual(toggle.offBtn.getAttribute('aria-pressed'), 'false');
  assert.strictEqual(toggle.group.classList.contains('is-on'), true);

  // 点击已经高亮的那一段不重复触发 change
  click(dom, toggle.onBtn);
  assert.strictEqual(changes, 1);

  click(dom, toggle.offBtn);
  assert.strictEqual(chk.checked, false);
  assert.strictEqual(changes, 2);
  assert.strictEqual(toggle.offBtn.getAttribute('aria-pressed'), 'true');
});

test('switch: 默认勾选的开关初始即高亮「开启」，程序赋值同步 UI', () => {
  const dom = boot();
  const doc = dom.window.document;
  const chk = doc.getElementById('cfg-auto-compact');
  assert.strictEqual(chk.checked, true);
  assert.strictEqual(chk.__nxToggle.onBtn.getAttribute('aria-pressed'), 'true');
  chk.checked = false;
  assert.strictEqual(chk.__nxToggle.offBtn.getAttribute('aria-pressed'), 'true');
  assert.strictEqual(chk.__nxToggle.group.classList.contains('is-on'), false);
});

test('switch: 文案走 nexusT（中文环境显示 关闭 / 开启）', () => {
  const dom = boot(null, {
    nexusT: (s) => ({ Off: '关闭', On: '开启' }[s] || s),
    withSelect: false,
  });
  const chk = dom.window.document.getElementById('cfg-auto-check-update');
  assert.strictEqual(chk.__nxToggle.offBtn.textContent, '关闭');
  assert.strictEqual(chk.__nxToggle.onBtn.textContent, '开启');
});

test('switch: 禁用的 checkbox 两段按钮也禁用', () => {
  const dom = boot();
  const doc = dom.window.document;
  const chk = doc.getElementById('cfg-auto-check-update');
  chk.disabled = true;
  chk.__nxToggle.sync();
  assert.strictEqual(chk.__nxToggle.onBtn.disabled, true);
  assert.strictEqual(chk.__nxToggle.offBtn.disabled, true);
});

/* ---------- 分段数值按钮 ---------- */

test('segmented: select[data-nx-segmented] → 一排分段按钮，选中项高亮', () => {
  const dom = boot();
  const doc = dom.window.document;
  const sel = doc.getElementById('cfg-auto-compact-ratio');
  assert.ok(sel.__nxSeg, '应生成分段按钮实例');
  assert.ok(sel.classList.contains('nx-segmented-native'), '原生 select 视觉隐藏');
  const seg = sel.parentNode.querySelector('.nx-segmented');
  assert.ok(seg);
  const btns = seg.querySelectorAll('.nx-segmented-btn');
  assert.strictEqual(btns.length, 4);
  assert.deepStrictEqual(Array.from(btns).map((b) => b.getAttribute('data-value')), ['0.6', '0.7', '0.8', '0.9']);
  assert.strictEqual(btns[2].getAttribute('aria-pressed'), 'true', '0.8 默认选中');
  assert.strictEqual(btns[0].getAttribute('aria-pressed'), 'false');
});

test('segmented: 点击按钮更新 select.value 并触发 change；程序赋值同步高亮', () => {
  const dom = boot();
  const doc = dom.window.document;
  const sel = doc.getElementById('cfg-auto-compact-ratio');
  const changes = [];
  sel.addEventListener('change', () => changes.push(sel.value));
  const api = sel.__nxSeg;

  click(dom, api.buttons[0]);
  assert.strictEqual(sel.value, '0.6');
  assert.deepStrictEqual(changes, ['0.6']);
  assert.strictEqual(api.buttons[0].getAttribute('aria-pressed'), 'true');
  assert.strictEqual(api.buttons[2].getAttribute('aria-pressed'), 'false');

  // 点击已选中的按钮不触发 change
  click(dom, api.buttons[0]);
  assert.strictEqual(changes.length, 1);

  sel.value = '0.9';
  assert.strictEqual(api.buttons[3].getAttribute('aria-pressed'), 'true');
});

test('segmented: 该 select 不会被 nexus_select 再增强成搜索下拉', () => {
  const dom = boot();
  const doc = dom.window.document;
  const sel = doc.getElementById('cfg-auto-compact-ratio');
  assert.strictEqual(dom.window.NexusSelect.get(sel), null);
  // 普通 select 则被增强
  const prov = doc.getElementById('cfg-provider');
  assert.ok(dom.window.NexusSelect.get(prov));
  assert.ok(prov.parentNode.querySelector('.nx-select-trigger'));
});

/* ---------- 面包屑 + 查找设置 ---------- */

test('breadcrumb: 跟随当前激活页签的标题', () => {
  const dom = boot();
  const doc = dom.window.document;
  const cur = doc.getElementById('settings-breadcrumb-current');
  assert.strictEqual(cur.textContent, 'General');
  // 切换到 AI Models 页签
  doc.getElementById('tab-general').classList.remove('active');
  doc.getElementById('tab-model').classList.add('active');
  doc.getElementById('tab-general-tab').classList.remove('active');
  doc.getElementById('tab-model-tab').classList.add('active');
  dom.window.NexusSettingsUI.setBreadcrumb();
  assert.strictEqual(cur.textContent, 'AI Models');
});

test('search: 按行过滤，只留下匹配的行，整张卡片无匹配时隐藏', () => {
  const dom = boot();
  const doc = dom.window.document;
  const res = dom.window.NexusSettingsUI.applySearch('timeout');
  assert.strictEqual(res.shown, 1);
  assert.strictEqual(res.total, 6);
  const rows = Array.from(doc.querySelectorAll('#tab-general .nx-row'));
  const visible = rows.filter((r) => !r.classList.contains('nx-search-hidden'));
  assert.strictEqual(visible.length, 1);
  assert.strictEqual(visible[0].querySelector('.nx-row-title').textContent, 'HTTP timeout');
  const sections = Array.from(doc.querySelectorAll('#tab-general .settings-section'));
  assert.strictEqual(sections[0].classList.contains('nx-search-hidden'), true, 'Appearance 卡片隐藏');
  assert.strictEqual(sections[2].classList.contains('nx-search-hidden'), false, '含 timeout 的卡片保留');
  assert.strictEqual(doc.getElementById('settings-search-empty').classList.contains('d-none'), true);
  assert.strictEqual(doc.getElementById('settings-search-clear').classList.contains('d-none'), false);
});

test('search: 大小写无关、多行命中', () => {
  const dom = boot();
  const doc = dom.window.document;
  const res = dom.window.NexusSettingsUI.applySearch('HTTP');
  assert.strictEqual(res.shown, 2);
  const res2 = dom.window.NexusSettingsUI.applySearch('  hTtP  ');
  assert.strictEqual(res2.shown, 2);
});

test('search: 无匹配项时显示「没有匹配的设置」提示，清空后恢复', () => {
  const dom = boot();
  const doc = dom.window.document;
  const res = dom.window.NexusSettingsUI.applySearch('zzz-nothing');
  assert.strictEqual(res.shown, 0);
  assert.strictEqual(doc.getElementById('settings-search-empty').classList.contains('d-none'), false);
  assert.strictEqual(doc.querySelectorAll('#tab-general .nx-row:not(.nx-search-hidden)').length, 0);
  assert.strictEqual(doc.querySelectorAll('#tab-general .settings-section:not(.nx-search-hidden)').length, 0);

  const res2 = dom.window.NexusSettingsUI.applySearch('');
  assert.strictEqual(res2.shown, 6);
  assert.strictEqual(doc.getElementById('settings-search-empty').classList.contains('d-none'), true);
  assert.strictEqual(doc.getElementById('settings-search-clear').classList.contains('d-none'), true);
  assert.strictEqual(doc.querySelectorAll('#tab-general .nx-row.nx-search-hidden').length, 0);
  assert.strictEqual(doc.querySelectorAll('#tab-general .settings-section.nx-search-hidden').length, 0);
});

test('search: 输入框即时过滤，Esc 与清除按钮清空', () => {
  const dom = boot();
  const doc = dom.window.document;
  const input = doc.getElementById('settings-search-input');
  input.value = 'retries';
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.strictEqual(doc.querySelectorAll('#tab-general .nx-row:not(.nx-search-hidden)').length, 1);

  // Esc 清空
  input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.strictEqual(input.value, '');
  assert.strictEqual(doc.querySelectorAll('#tab-general .nx-row:not(.nx-search-hidden)').length, 6);

  // 清除按钮
  input.value = 'context';
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  assert.strictEqual(doc.querySelectorAll('#tab-general .nx-row:not(.nx-search-hidden)').length, 1);
  click(dom, doc.getElementById('settings-search-clear'));
  assert.strictEqual(input.value, '');
  assert.strictEqual(doc.querySelectorAll('#tab-general .nx-row:not(.nx-search-hidden)').length, 6);
});

test('search: 只在当前激活页签内过滤（切到 Model 页签时不隐藏 General 的行）', () => {
  const dom = boot();
  const doc = dom.window.document;
  doc.getElementById('tab-general').classList.remove('active');
  doc.getElementById('tab-model').classList.add('active');
  // 行匹配只取 .nx-row-label 文本（下拉选项名不算），所以搜行标题 Provider
  const res = dom.window.NexusSettingsUI.applySearch('provider');
  assert.strictEqual(res.shown, 1);
  assert.strictEqual(doc.querySelectorAll('#tab-model .nx-row.nx-search-hidden').length, 0);
  // General 页签的行不受影响
  assert.strictEqual(doc.querySelectorAll('#tab-general .nx-row.nx-search-hidden').length, 0);
});

test('search: 卡片模式（没有 .nx-row 的页签）按卡片文本过滤，忽略下拉选项名', () => {
  const html = `
  <div id="page-settings">
    <nav id="settingsTabs"><button id="tab-sync-tab" class="settings-nav-item active">Sync</button></nav>
    <input id="settings-search-input"><button id="settings-search-clear" class="d-none"></button>
    <div id="settings-search-empty" class="d-none"></div>
    <div class="tab-content"><div id="tab-sync" class="tab-pane active">
      <section class="settings-section" id="sec-a"><h6>Local backup</h6>
        <select id="sb-sync-kind"><option value="1">OnlyOptionToken</option></select>
      </section>
      <section class="settings-section" id="sec-b"><h6>Auto backup</h6><p>daily schedule</p></section>
    </div></div>
  </div>`;
  const dom = boot(html, { withSelect: false });
  const doc = dom.window.document;
  const ui = dom.window.NexusSettingsUI;

  let res = ui.applySearch('daily');
  assert.strictEqual(res.shown, 1);
  assert.strictEqual(doc.getElementById('sec-a').classList.contains('nx-search-hidden'), true);
  assert.strictEqual(doc.getElementById('sec-b').classList.contains('nx-search-hidden'), false);

  // 下拉里的选项文字不算卡片文本
  res = ui.applySearch('OnlyOptionToken');
  assert.strictEqual(res.shown, 0);
  assert.strictEqual(doc.getElementById('settings-search-empty').classList.contains('d-none'), false);

  res = ui.applySearch('');
  assert.strictEqual(res.shown, 2);
});

/* ---------- 接入检查（index.html / i18n） ---------- */

test('index.html: 引入新样式/脚本，设置页顶部有面包屑与查找框', () => {
  assert.match(INDEX_HTML, /css\/settings-ui\.css\?v=/);
  assert.match(INDEX_HTML, /css\/nexus-select\.css\?v=/);
  assert.match(INDEX_HTML, /js\/settings_ui\.js\?v=/);
  assert.match(INDEX_HTML, /js\/nexus_select\.js\?v=/);
  assert.ok(INDEX_HTML.includes('id="settings-search-input"'));
  assert.ok(INDEX_HTML.includes('id="settings-breadcrumb-current"'));
  assert.ok(INDEX_HTML.includes('id="settings-search-empty"'));
  // 脚本加载顺序：settings_ui 在 settings_outline 之后，nexus_select 最后
  assert.ok(INDEX_HTML.indexOf('js/settings_outline.js') < INDEX_HTML.indexOf('js/settings_ui.js'));
  assert.ok(INDEX_HTML.indexOf('js/settings_ui.js') < INDEX_HTML.indexOf('js/nexus_select.js'));
  // 阈值 select 标记为分段按钮
  assert.match(INDEX_HTML, /id="cfg-auto-compact-ratio"[^>]*data-nx-segmented/);
  // 没有 multiple 的 select（否则会被下拉组件跳过）
  const selects = INDEX_HTML.match(/<select\b[^>]*>/g) || [];
  assert.ok(selects.length >= 15, `select 数量异常: ${selects.length}`);
  selects.forEach((tag) => assert.ok(!/\bmultiple\b/.test(tag), `不应有 multiple select: ${tag}`));
  selects.forEach((tag) => assert.ok(!/data-nx-no-search/.test(tag), `不应有 data-nx-no-search: ${tag}`));
});

test('i18n: 新增词条存在（中英）', () => {
  for (const key of ['"On": "开启"', '"Off": "关闭"', '"Search...": "搜索..."', '"No matches": "无匹配项"',
    '"Search settings": "查找设置"', '"No matching settings": "没有匹配的设置"', '"Clear search": "清除搜索"']) {
    assert.ok(I18N_JS.includes(key), `缺少词条: ${key}`);
  }
});

test('index.html 真实结构: 五个页签都是行式卡片布局', () => {
  const dom = new JSDOM(INDEX_HTML, { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window;
  w.eval(UI_JS);
  w.eval(SELECT_JS);
  w.NexusSettingsUI.init();
  w.NexusSelect.enhanceAll();
  const d = w.document;

  for (const id of ['tab-model', 'tab-general', 'tab-sync', 'tab-integration', 'tab-about']) {
    const pane = d.getElementById(id);
    assert.ok(pane, `缺少页签 ${id}`);
    const sections = [...pane.querySelectorAll('.settings-section')];
    assert.ok(sections.length > 0, `${id} 没有 settings-section`);
    for (const s of sections) {
      assert.ok(s.classList.contains('nx-settings-card'), `${id} 有未卡片化的 settings-section`);
      assert.ok(s.querySelector('.nx-row'), `${id} 的卡片里没有 .nx-row`);
    }
    assert.strictEqual(pane.querySelectorAll('.card, .card-body').length, 0, `${id} 仍残留旧 card 结构`);
    const switches = [...pane.querySelectorAll('.form-check.form-switch .form-check-input')];
    for (const c of switches) assert.ok(c.__nxToggle, `${id} 的开关 ${c.id} 未增强`);
    for (const sel of pane.querySelectorAll('select')) {
      if (sel.hasAttribute('data-nx-segmented')) {
        assert.strictEqual(w.NexusSelect.get(sel), null, `${id} 的分段 select 不应被下拉增强`);
      } else {
        assert.ok(w.NexusSelect.get(sel), `${id} 的 select ${sel.id} 未增强为可搜索下拉`);
      }
    }
  }

  // 关键控件 id 仍在（逻辑绑定点）
  const ids = ['profile-select', 'cfg-provider', 'cfg-model', 'wrap-apibase', 'cfg-web-search-bing',
    'cfg-agnes-image-understand', 'external-tool-msg', 'nexus-mcp-token', 'nexus-mcp-desktop',
    'sb-passphrase', 'sb-include-secrets', 'sb-auto-enabled', 'sb-sync-kind', 'sb-row-target',
    'sb-row-username', 'sb-row-token', 'sb-row-branch', 'sb-row-path', 'sb-sync-auto-enabled',
    'sb-sync-status', 'sb-versions-body', 'nexus-update-btn', 'nexus-update-install'];
  for (const id of ids) assert.ok(d.getElementById(id), `缺少控件 #${id}`);
  // sb-row-* 行本身带 nx-row 类（sync_backup.js 用 d-none 切换显隐）
  for (const id of ['sb-row-target', 'sb-row-username', 'sb-row-token', 'sb-row-branch', 'sb-row-path']) {
    assert.ok(d.getElementById(id).classList.contains('nx-row'), `#${id} 应是 .nx-row`);
  }
});
