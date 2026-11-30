/* Nexus · Rust 版前端（简洁风格：简洁、无外部框架） */
const IN = window.__TAURI_INTERNALS__ || {};
const t = (...args) => window.I18n ? window.I18n.t(...args) : args[0];

async function invoke(cmd, args = {}) {
  try {
    return await IN.invoke(cmd, args);
  } catch (e) {
    // 连接类命令由调用方负责弹「可复制」的错误窗，避免同时冒一个 toast。
    if (!SILENT_FAIL_CMDS.has(cmd)) toast(String(e?.message || e), true);
    throw e;
  }
}

// 这些命令失败时由调用处调用 NexusErrorDialog.show，不再弹 toast。
const SILENT_FAIL_CMDS = new Set(['xmla_connect', 'xmla_catalogs', 'xmla_model_tree', 'scan_ports']);

/** 统一的失败处理：弹可复制的错误详情窗；同时把失败写进后端日志，便于事后排查。 */
async function reportFailure(e, scene) {
  const payload = window.NexusErrorDialog;
  // 后端日志留痕（失败静默，不影响弹窗）
  try {
    IN.invoke('log_write', {
      level: 'error',
      module: 'failure',
      message: (scene || 'ui') + ': ' + String(e?.message || e || ''),
      fields: { scene: scene || '' },
    });
  } catch (_) {}
  if (payload) return payload.show(e, { title: scene });
  toast(String(e?.message || e), true);
  return null;
}

function $(id) { return document.getElementById(id); }
function toast(msg, error = false) {
  const el = $('toast');
  el.textContent = msg;
  el.className = 'toast show' + (error ? ' error' : '');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => { el.className = 'toast'; }, 3200);
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

// 普通后端错误：直接展示原始消息。
// 注意：error_classify / error_mark 只用于 AI 对话错误分段（Rust 端 chat_stream 已处理），
// 绝不能用于连接/PBIP/配置等错误——否则任何未匹配的错误都会被误报成「AI 请求失败」。
async function backendError(e) {
  const raw = String(e?.message || e || '');
  return t('error.prefix') + ': ' + raw;
}

/* ---------------- 页面与主题 ---------------- */
let currentPage = 'overview';
function goto(page) {
  currentPage = page;
  document.querySelectorAll('.content').forEach(el => el.classList.add('hidden'));
  $('page-' + page)?.classList.remove('hidden');
  document.querySelectorAll('.nav-item').forEach(el => el.classList.toggle('active', el.dataset.page === page));
  $('pageTitle').textContent = t('page.' + page + '.title');
  $('pageSub').textContent = t('page.' + page + '.sub');
  if (page === 'overview') selfCheck();
  if (page === 'conversations') loadConvList();
  if (page === 'tools') loadTools();
  if (page === 'settings') { loadConfig(true); loadProviders(); loadPromptPreview(); }
  if (page === 'chat') loadConvSelect();
  if (page === 'lib') loadLibPackages();
  if (page === 'skills') loadSkills();
  if (page === 'remote') loadRemote();
  if (page === 'dashboard') loadDashboard();
  if (page === 'about') loadAboutRemote();
  if (page === 'daxref') loadDaxRef();
  if (page === 'help') loadHelp();
  if (page === 'html') { loadHtmlThemes(); loadHcPresets(); }
  if (page === 'model') loadModelView();
}
document.querySelectorAll('.nav-item').forEach(el => el.addEventListener('click', () => goto(el.dataset.page)));
document.querySelectorAll('[data-goto]').forEach(el => el.addEventListener('click', () => goto(el.dataset.goto)));

/* 外观三态循环：auto → light → dark（还原旧版 cycleThemeMode） */
const THEME_MODES = ['auto', 'light', 'dark'];
let themeMode = localStorage.getItem('nexus_theme_mode') || 'auto';
function applyThemeMode() {
  let effective = themeMode;
  if (themeMode === 'auto') {
    effective = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = effective;
  const label = $('themeModeLabel');
  if (label) label.textContent = t('theme.mode.' + themeMode);
}
applyThemeMode();
function cycleThemeMode() {
  themeMode = THEME_MODES[(THEME_MODES.indexOf(themeMode) + 1) % THEME_MODES.length];
  localStorage.setItem('nexus_theme_mode', themeMode);
  applyThemeMode();
}
$('navTheme')?.addEventListener('click', cycleThemeMode);
$('topThemeBtn')?.addEventListener('click', cycleThemeMode);
$('topLangBtn')?.addEventListener('click', () => window.I18n.toggle());
$('topSettingsBtn')?.addEventListener('click', () => goto('settings'));

/* 侧边栏折叠 + 更多工具组折叠 */
$('sidebarToggle')?.addEventListener('click', () => $('sidebar').classList.toggle('collapsed'));
$('navMoreToggle')?.addEventListener('click', () => {
  const more = $('navMore');
  more.classList.toggle('collapsed');
  $('navMoreCaret').textContent = more.classList.contains('collapsed') ? '▸' : '▾';
});

/* ---------------- 概览 / 自检 ---------------- */
async function selfCheck() {
  try {
    const r = await invoke('util_self_check');
    const cacheOk = r.cache_writable !== false;
    const assetsOk = r.assets_ok === undefined ? (r.asset_count > 0) : (r.assets_ok !== false);
    const pass = !!(r.config_loaded && cacheOk && assetsOk && r.model_configured);
    $('checkCards').innerHTML = [
      [t('check.config'), r.config_loaded ? t('check.normal') : t('check.abnormal'), !!r.config_loaded],
      [t('check.cache'), r.cache_dir, cacheOk],
      [t('check.assets'), (r.asset_count || 0) + ' ' + t('check.unit') + (assetsOk ? '' : ' — ' + t('check.assetsHint')), assetsOk],
      [t('check.provider'), r.model_provider || t('check.unset'), true],
      [t('check.key'), r.model_configured ? t('check.configured') : (t('check.notconfigured') + ' — ' + t('check.keyHint')), !!r.model_configured],
    ].map(([label, value, ok]) => `<div class="card"><div class="label">${esc(label)}</div><div class="value ${ok ? 'good' : 'bad'}">${esc(value)}</div></div>`).join('');
    $('statusDot').className = 'status-dot ' + (pass ? 'ok' : 'err');
  } catch (e) {
    $('statusDot').className = 'status-dot err';
    const box = $('checkCards');
    if (box) box.innerHTML = `<div class="card"><div class="label">${esc(t('check.abnormal'))}</div><div class="value bad">${esc(String(e?.message || e || ''))}</div></div>`;
  }
}
$('btnSelfCheck').addEventListener('click', selfCheck);

/* ---------------- DAX ---------------- */
$('btnDaxSearch').addEventListener('click', async () => {
  const q = $('daxQuery').value.trim();
  if (!q) return;
  const text = await invoke('dax_search_functions', { query: q, limit: 12 });
  let items;
  try { items = JSON.parse(text); } catch { items = []; }
  $('daxResults').innerHTML = items.length
    ? items.map(f => `<div class="result"><b>${esc(f.name)}</b> <span class="muted">${esc(f.category || '')}</span><div class="desc">${esc(f.description || '')}</div>${f.syntax ? `<div class="syntax">${esc(f.syntax)}</div>` : ''}</div>`).join('')
    : `<p class="muted">${esc(t('dax.noresults'))}</p>`;
});
$('btnDaxFormat').addEventListener('click', async () => {
  const code = $('daxCode').value.trim();
  if (!code) return;
  const r = await invoke('dax_format', { code });
  $('daxCode').value = r.formatted || code;
  toast(t('toast.formatted'));
});

/* ---------------- 实时模型 XMLA ---------------- */
let xmlaCatalog = '';
function xmlaPort() { return Number($('xmlaPort').value) || 0; }
$('btnXmlaConnect').addEventListener('click', async () => {
  const port = xmlaPort();
  if (!port) { toast(t('xmla.port.ph'), true); return; }
  try {
    const r = await invoke('xmla_connect', { port });
    xmlaCatalog = r.database || '';
    $('xmlaStatus').textContent = t('xmla.connected', { db: xmlaCatalog });
    if (xmlaCatalog && !$('xmlaCatalogInput').value) $('xmlaCatalogInput').value = xmlaCatalog;
  } catch (e) { $('xmlaStatus').textContent = await backendError(e); }
});
$('btnXmlaRun').addEventListener('click', async () => {
  const port = xmlaPort();
  const query = $('xmlaQuery').value.trim();
  if (!port || !query) return;
  try {
    const r = await invoke('xmla_dax', { port, query, catalog: xmlaCatalog, topN: 100 });
    $('xmlaResult').textContent = JSON.stringify(r, null, 2);
  } catch (e) { $('xmlaResult').textContent = await backendError(e); }
});

/* ---- XMLA 实时写入 ---- */
let lastXmlaTree = null;
function xmlaCatalogNow() { return $('xmlaCatalogInput').value.trim() || xmlaCatalog; }
function modelMentions() {
  const tables = lastXmlaTree?.tables || [];
  const out = [];
  tables.forEach(tb => {
    out.push({ label: tb.name, value: tb.name, kind: 'table' });
    (tb.columns || []).forEach(c => {
      const n = typeof c === 'string' ? c : c.name;
      if (n) out.push({ label: `${tb.name}[${n}]`, value: n, kind: 'column' });
    });
    (tb.measures || []).forEach(m => {
      const n = typeof m === 'string' ? m : m.name;
      if (n) out.push({ label: n, value: n, kind: 'measure' });
    });
  });
  return out;
}
function refreshMentions() {
  if (!window.ChatRenderer || typeof ChatRenderer.setMentions !== 'function') return;
  try { ChatRenderer.setMentions(modelMentions(), '#chatInput'); } catch (_) {}
}
function renderXmlaTree(tree) {
  lastXmlaTree = tree;
  $('xmlaTree').textContent = JSON.stringify(tree ?? {}, null, 2);
  const tables = tree?.tables || [];
  $('xmlaTable').innerHTML = tables.map(tb => `<option value="${esc(tb.name)}">${esc(tb.name)}</option>`).join('');
  refreshMentions();
}
$('btnXmlaAvailable').addEventListener('click', async () => {
  const port = xmlaPort();
  if (!port) { toast(t('xmla.write.noPort'), true); return; }
  try {
    const ok = await invoke('xmla_available', { port });
    $('xmlaWriteStatus').textContent = t(ok ? 'xmla.write.available.yes' : 'xmla.write.available.no');
  } catch (e) { $('xmlaWriteStatus').textContent = await backendError(e); }
});
$('btnXmlaTree').addEventListener('click', async () => {
  const port = xmlaPort(), catalog = xmlaCatalogNow();
  if (!port) { toast(t('xmla.write.noPort'), true); return; }
  if (!catalog) { toast(t('xmla.write.noCatalog'), true); return; }
  try {
    const r = await invoke('xmla_model_tree', { port, catalog });
    renderXmlaTree(r);
    toast(t('xmla.write.tables', { count: (r?.tables || []).length }));
  } catch (e) {
    $('xmlaTree').textContent = await backendError(e);
    await reportFailure(e, t('model.tree.refresh'));
  }
});
function xmlaMeasureArgs() {
  return {
    port: xmlaPort(),
    catalog: xmlaCatalogNow(),
    table: $('xmlaTable').value.trim(),
    name: $('xmlaMeasureName').value.trim(),
    expr: $('xmlaExpr').value.trim(),
    desc: $('xmlaDesc').value.trim(),
    displayFolder: $('xmlaFolder').value.trim(),
    formatString: $('xmlaFormat').value.trim(),
  };
}
async function xmlaWrite(cmd, args, okKey) {
  if (!args.port) { toast(t('xmla.write.noPort'), true); return; }
  if (!args.catalog) { toast(t('xmla.write.noCatalog'), true); return; }
  const withExpr = cmd !== 'xmla_delete_measure';
  if (!args.table || !args.name || (withExpr && !args.expr)) {
    toast(t(withExpr ? 'xmla.write.needFields' : 'xmla.write.needDelete'), true); return;
  }
  try {
    const r = await invoke(cmd, args);
    $('xmlaWriteStatus').textContent = t(okKey) + '\n' + JSON.stringify(r ?? {}, null, 2);
    toast(t(okKey));
    if (lastXmlaTree) $('btnXmlaTree').click();
  } catch (e) { $('xmlaWriteStatus').textContent = await backendError(e); }
}
$('btnXmlaAdd').addEventListener('click', () => xmlaWrite('xmla_add_measure', xmlaMeasureArgs(), 'xmla.write.added'));
$('btnXmlaSave').addEventListener('click', () => xmlaWrite('xmla_update_measure', xmlaMeasureArgs(), 'xmla.write.updated'));
$('btnXmlaDelete').addEventListener('click', () => xmlaWrite('xmla_delete_measure', xmlaMeasureArgs(), 'xmla.write.deleted'));

/* ---------------- 模型视图全功能（左树 + 6 Tab） ---------------- */
let modelTreeCtl = null, modelTabsCtl = null, modelViewMounted = false;
let mvToolOpts = { measures: [], dateColumns: [], tables: [], checkedMeasures: [] };
function mvPort() { return xmlaPort(); }
function mvCatalog() { return xmlaCatalogNow(); }
function mvTables() { return (lastXmlaTree && lastXmlaTree.tables) || []; }
function mvAllMeasures() {
  const out = [];
  mvTables().forEach(tb => (tb.measures || []).forEach(m => out.push({
    table: tb.name,
    name: typeof m === 'string' ? m : m.name,
    expression: (typeof m === 'object' && m.expression) || '',
    description: (typeof m === 'object' && m.description) || '',
    display_folder: (typeof m === 'object' && (m.display_folder || m.displayFolder || m.folder)) || '',
    format_string: (typeof m === 'object' && (m.format_string || m.formatString)) || ''
  })));
  return out;
}
function mvFindMeasure(table, name) {
  const tb = mvTables().find(t => t.name === table);
  if (!tb) return null;
  const m = (tb.measures || []).find(x => (typeof x === 'string' ? x : x.name) === name);
  if (!m) return null;
  return {
    table, name, type: 'measure',
    expression: (typeof m === 'object' && m.expression) || '',
    description: (typeof m === 'object' && m.description) || '',
    display_folder: (typeof m === 'object' && (m.display_folder || m.displayFolder || m.folder)) || '',
    format_string: (typeof m === 'object' && (m.format_string || m.formatString)) || ''
  };
}
function mvEnsureMermaid() {
  return new Promise(resolve => {
    if (window.mermaid) return resolve(window.mermaid);
    const s = document.createElement('script');
    s.src = 'vendor/mermaid.min.js';
    s.onload = () => resolve(window.mermaid || null);
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
}
// 基于当前模型树度量表达式本地构建血缘（实时/PBIP 通用，不依赖 pbip_path）
function mvBuildLineage(includeCols) {
  const measures = mvAllMeasures();
  const byName = {}, colsByName = {};
  measures.forEach(m => { (byName[m.name] = byName[m.name] || []).push(m); });
  if (includeCols) mvTables().forEach(tb => (tb.columns || []).forEach(c => {
    const cn = typeof c === 'string' ? c : (c.name || '');
    if (cn) (colsByName[cn] = colsByName[cn] || []).push({ table: tb.name, name: cn });
  }));
  const nodes = {}, details = {}, edges = [];
  let seq = 0;
  const addNode = (t, n, k) => {
    const kk = k + '|' + t + '|' + n;
    if (!nodes[kk]) {
      const id = 'n' + (seq++);
      const m = k === 'measure' ? mvFindMeasure(t, n) : null;
      nodes[kk] = { id, table: t, name: n, kind: k };
      details[id] = { table: t, name: n, kind: k, expression: m ? m.expression : '', description: m ? m.description : '' };
    }
    return nodes[kk].id;
  };
  measures.forEach(m => {
    const to = addNode(m.table, m.name, 'measure');
    const expr = m.expression || '';
    const re = /'([^']+)'\[([^\]]+)\]|\[([^\]]+)\]/g;
    let mt;
    while ((mt = re.exec(expr)) !== null) {
      const rt = mt[1] || '', rn = mt[2] || mt[3] || '';
      let ts = byName[rn] || [];
      const kind = ts.length ? 'measure' : 'column';
      if (!ts.length && includeCols) ts = colsByName[rn] || [];
      ts.forEach(x => {
        if (x.table === m.table && x.name === m.name) return;
        const from = addNode(x.table, x.name, kind);
        edges.push(from + ' --> ' + to);
      });
    }
  });
  let g = 'graph TD\n  classDef measure fill:#3b82f6,stroke:#2563eb,color:#fff;\n  classDef column fill:#10b981,stroke:#059669,color:#fff;\n';
  Object.keys(nodes).forEach(kk => {
    const n = nodes[kk];
    g += '  ' + n.id + '["' + String(n.name).replace(/"/g, "'") + '"]:::' + (n.kind === 'measure' ? 'measure' : 'column') + '\n';
  });
  edges.forEach(e => { g += '  ' + e + '\n'; });
  return { success: true, mermaid: g, node_details: details, target: '全部度量值', note: '基于 ' + measures.length + ' 个度量值的表达式引用实时生成' };
}
async function mvFormatMeasures(items) {
  if (!items.length) { toast('没有可格式化的度量值'); return; }
  let n = 0;
  for (const m of items) {
    try {
      const r = await invoke('dax_format', { code: m.expression || '' });
      const formatted = (r && (r.formatted || r.code)) || m.expression || '';
      await invoke('xmla_update_measure', {
        port: mvPort(), catalog: mvCatalog(), table: m.table, name: m.name, expr: formatted,
        desc: m.description || '', displayFolder: m.display_folder || '', formatString: m.format_string || ''
      });
      n++;
    } catch (_) { /* 单个失败跳过 */ }
  }
  toast('已格式化 ' + n + ' 个度量值');
  await loadModelView();
}
function mountModelView() {
  if (modelViewMounted) return;
  const container = $('model-tree-container');
  if (!container || !window.NexusModelTree || !window.NexusModelTabs) return;
  modelTreeCtl = NexusModelTree.mount(container, {
    getModelData: () => lastXmlaTree || { tables: [] },
    onNotice: msg => toast(String(msg)),
    onChange: node => {
      if (!node || !modelTabsCtl) return;
      modelTabsCtl.renderOverview(node);
      if (modelTabsCtl.getActiveTab() === 'html') modelTabsCtl.renderHtml(node);
    },
    onSelectionChange: measures => {
      mvToolOpts.checkedMeasures = measures || [];
      if (modelTabsCtl) modelTabsCtl.setToolOptions(mvToolOpts);
    },
    onEdit: node => { if (!modelTabsCtl) return; modelTabsCtl.showTab('overview'); modelTabsCtl.renderOverview(node); },
    onDelete: async measures => {
      if (!measures.length) return false;
      try {
        await invoke('model_batch_delete', { port: mvPort(), catalog: mvCatalog(), measures });
        toast('已删除 ' + measures.length + ' 个度量值');
        await loadModelView();
        return true;
      } catch (e) { toast('删除失败：' + await backendError(e)); return false; }
    },
    onCopy: () => {},
    onPaste: async () => {
      const clip = modelTreeCtl ? modelTreeCtl.getClipboard() : [];
      if (!clip.length) return false;
      let n = 0;
      for (const c of clip) {
        const name = modelTreeCtl.makeUniqueMeasureName(c.table, c.name);
        try {
          await invoke('xmla_add_measure', {
            port: mvPort(), catalog: mvCatalog(), table: c.table, name, expr: c.expression || '',
            desc: c.description || '', displayFolder: c.displayFolder || '', formatString: c.formatString || ''
          });
          n++;
        } catch (e) { toast('粘贴失败：' + await backendError(e)); }
      }
      await loadModelView();
      return n > 0;
    },
    onMoveMeasures: async (table, names, targetTable, targetFolder) => {
      const measures = names.map(n => ({ table, name: n }));
      try {
        await invoke('model_set_measures_folder', { port: mvPort(), catalog: mvCatalog(), measures, targetTable, targetFolder });
        toast('已移动 ' + names.length + ' 个度量值');
        await loadModelView();
        return true;
      } catch (e) { toast('移动失败：' + await backendError(e)); return false; }
    }
  });
  modelTabsCtl = NexusModelTabs.mount({}, {
    checkedMeasures: [],
    onNotify: msg => toast(String(msg)),
    // 内联新增度量值表单：与粘贴流程使用完全相同的 xmla_add_measure 参数
    onAddMeasure: async args => {
      await invoke('xmla_add_measure', args);
      await loadModelView();
    },
    onUpdateMeasure: async (table, oldName, newName, expr, desc, fmt, folder) => {
      try {
        if (newName !== oldName) {
          await invoke('xmla_add_measure', { port: mvPort(), catalog: mvCatalog(), table, name: newName, expr, desc, displayFolder: folder, formatString: fmt });
          await invoke('xmla_delete_measure', { port: mvPort(), catalog: mvCatalog(), table, name: oldName });
        } else {
          await invoke('xmla_update_measure', { port: mvPort(), catalog: mvCatalog(), table, name: newName, expr, desc, displayFolder: folder, formatString: fmt });
        }
        toast('已保存度量值');
        await loadModelView();
        modelTabsCtl.renderOverview(mvFindMeasure(table, newName) || { table, name: newName, type: 'measure', expression: expr, description: desc, display_folder: folder, format_string: fmt });
      } catch (e) { toast('保存失败：' + await backendError(e)); }
    },
    onDeleteMeasure: async (table, name) => {
      try {
        await invoke('xmla_delete_measure', { port: mvPort(), catalog: mvCatalog(), table, name });
        toast('已删除度量值');
        await loadModelView();
        if (modelTabsCtl) modelTabsCtl.renderOverview(null);
      } catch (e) { toast('删除失败：' + await backendError(e)); }
    },
    onSaveAsFunction: async (table, name, expr) => {
      try { await invoke('lib_save_function', { id: 'local', name, code: expr }); toast('已保存到本地函数库'); }
      catch (e) { toast('保存失败：' + await backendError(e)); }
    },
    onCopyExpr: expr => { try { navigator.clipboard.writeText(expr); } catch (_) {} toast('已复制表达式'); },
    onLineage: async mode => {
      if (modelTabsCtl) modelTabsCtl.setLineageState({ busy: true, note: '分析中…' });
      await mvEnsureMermaid();
      const res = mvBuildLineage(mode === 'cols');
      if (modelTabsCtl) { modelTabsCtl.renderLineage(res); modelTabsCtl.setLineageState({ busy: false }); }
    },
    onLineageNode: (table, name) => {
      if (modelTreeCtl) modelTreeCtl.setActive(table, name, 'measure');
      if (modelTabsCtl) modelTabsCtl.renderOverview(mvFindMeasure(table, name) || { table, name, type: 'measure' });
    },
    onBatchReplace: async (selected, rules, createNew, scope) => {
      const items = selected.map(s => mvFindMeasure(s.table, s.name) || { table: s.table, name: s.name, expression: '', description: '', display_folder: '', format_string: '' });
      try {
        const r = await invoke('model_batch_replace', {
          port: mvPort(), catalog: mvCatalog(), items, rules, createNew,
          sName: scope.name, sExpr: scope.expr, sDesc: scope.desc, sFolder: scope.folder
        });
        toast('批量替换完成，应用 ' + (r && r.applied != null ? r.applied : '') + ' 项');
        await loadModelView();
      } catch (e) { toast('批量替换失败：' + await backendError(e)); }
    },
    onLastRefresh: async () => {
      try { await invoke('model_add_last_refresh', { port: mvPort(), catalog: mvCatalog() }); toast('已添加最后刷新时间'); await loadModelView(); }
      catch (e) { toast('失败：' + await backendError(e)); }
    },
    onUpdateHolidays: async (start, end) => {
      try { await invoke('model_update_holidays', { port: mvPort(), catalog: mvCatalog(), start: parseInt(start, 10) || 0, end: parseInt(end, 10) || 0 }); toast('已更新节假日'); await loadModelView(); }
      catch (e) { toast('失败：' + await backendError(e)); }
    },
    onFormatSelected: async selected => { await mvFormatMeasures(selected.map(s => mvFindMeasure(s.table, s.name)).filter(Boolean)); },
    onFormatAll: async () => { await mvFormatMeasures(mvAllMeasures()); },
    onDateTable: async (start, end) => {
      try { await invoke('model_create_date_table', { port: mvPort(), catalog: mvCatalog(), startYear: parseInt(start, 10) || 0, endYear: parseInt(end, 10) || 0 }); toast('已生成日期表'); await loadModelView(); }
      catch (e) { toast('失败：' + await backendError(e)); }
    },
    onGenerateTI: async (measures, dateColumn, groups, targetTable) => {
      const base = measures.map(ref => { const i = String(ref).indexOf('|'); const tb = i < 0 ? '' : String(ref).slice(0, i); const nm = i < 0 ? String(ref) : String(ref).slice(i + 1); return mvFindMeasure(tb, nm) || { table: tb, name: nm, expression: '' }; }).filter(m => m.name);
      try { await invoke('model_generate_ti', { port: mvPort(), catalog: mvCatalog(), baseMeasures: base, dateColumn, groups, folderPrefix: '时间智能', targetTable }); toast('已生成时间智能度量值'); await loadModelView(); }
      catch (e) { toast('失败：' + await backendError(e)); }
    },
    onFieldParamsRefresh: () => { goto('pbip'); toast('字段参数在 PBIP 页维护'); },
    onFieldParamNew: () => { goto('pbip'); toast('字段参数在 PBIP 页维护'); },
    onExecuteDax: async (q, topn) => {
      try { const r = await invoke('xmla_dax', { port: mvPort(), query: q, catalog: mvCatalog(), topN: topn }); modelTabsCtl.renderDaxResult(r); }
      catch (e) { modelTabsCtl.renderDaxResult({ success: false, msg: await backendError(e) }); }
    },
    onSaveCsv: csv => {
      try { const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'dax-query.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
      catch (e) { toast('导出失败：' + String(e)); }
    },
    onHtmlSave: async (name, source) => {
      const active = modelTreeCtl ? modelTreeCtl.getActive() : null;
      const table = active && active.table ? active.table : '';
      if (!table) { toast('请先在左侧选中一个度量值'); return; }
      try { await invoke('xmla_update_measure', { port: mvPort(), catalog: mvCatalog(), table, name, expr: source, desc: null, displayFolder: null, formatString: null }); toast('已保存 HTML 度量值'); await loadModelView(); }
      catch (e) { toast('保存失败：' + await backendError(e)); }
    }
  });
  // model_tabs.js 不绑定 tab 按钮 click，由这里代理
  document.querySelectorAll('.model-tabs .tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const name = (btn.dataset.bsTarget || '').replace(/^#tab-/, '');
      if (name && modelTabsCtl) modelTabsCtl.showTab(name);
    });
  });
  const search = $('tree-search-input');
  if (search) search.addEventListener('input', () => { if (modelTreeCtl) modelTreeCtl.filter(search.value || ''); });
  const bindTb = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  bindTb('btn-tree-copy', () => { if (modelTreeCtl) modelTreeCtl.copySelectedMeasures(); });
  bindTb('btn-tree-paste', () => { if (modelTreeCtl) modelTreeCtl.pasteMeasures(); });
  bindTb('btn-tree-delete', () => { if (modelTreeCtl) modelTreeCtl.deleteSelectedMeasures(); });
  modelViewMounted = true;
}
async function loadModelView() {
  mountModelView();
  if (!modelTreeCtl) return;
  const port = mvPort();
  if (!port) { modelTreeCtl.setData({ tables: [] }); return; }
  try {
    const tree = await invoke('xmla_model_tree', { port, catalog: mvCatalog() });
    if (tree && tree.success) {
      renderXmlaTree(tree);
      modelTreeCtl.setData(tree);
      if (modelTabsCtl) {
        const tables = tree.tables || [];
        const dateColumns = [];
        tables.forEach(tb => (tb.columns || []).forEach(c => {
          const cn = typeof c === 'string' ? c : (c.name || '');
          if (cn && /date|日期|年|月|month|time|时间/i.test(cn)) dateColumns.push({ value: cn, label: tb.name + '.' + cn });
        }));
        mvToolOpts = {
          measures: mvAllMeasures().map(m => ({ ref: m.table + '|' + m.name, table: m.table, name: m.name, folder: m.display_folder })),
          dateColumns, tables: tables.map(tb => tb.name), checkedMeasures: mvToolOpts.checkedMeasures || []
        };
        modelTabsCtl.setToolOptions(mvToolOpts);
        const first = mvAllMeasures()[0];
        if (first) { modelTreeCtl.setActive(first.table, first.name, 'measure'); modelTabsCtl.renderOverview(first); }
      }
    }
  } catch (e) {
    // 连接后自动加载模型树失败：保持空树，同时弹可复制详情（用户可据此排查）。
    if (modelTreeCtl) modelTreeCtl.setData({ tables: [] });
    await reportFailure(e, t('model.tree.refresh'));
  }
}

/* ---------------- 时间智能 ---------------- */
async function loadPresets() {
  const presets = await invoke('ti_list_presets');
  $('tiPreset').innerHTML = presets.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
}
$('btnTiLoad').addEventListener('click', async () => {
  const p = $('tiPreset').value;
  const v = await invoke('ti_load_preset', { preset: p });
  $('tiOutput').textContent = JSON.stringify(v, null, 2).slice(0, 4000);
});
$('btnTiBuild').addEventListener('click', async () => {
  const preset = $('tiPreset').value;
  const measures = $('tiMeasures').value.split('\n').map(s => s.trim()).filter(Boolean);
  let ctx = {};
  try { ctx = JSON.parse($('tiContext').value || '{}'); } catch { toast(t('toast.contextInvalid'), true); return; }
  const out = await invoke('ti_build', { preset, baseMeasures: measures, ctx });
  $('tiOutput').textContent = out;
  toast(t('toast.tmdlDone'));
});

/* ---------------- 对话 ---------------- */
let currentConv = '';
let chatMessages = [];
let currentGeneration = 0;
let streamingText = '';
let lastTokenInfo = null;      // 最近一次 token_info（供 chat_extras token 徽章）
let nexusChatExtras = null;    // chat_extras.js 控制器（路径链接/token/斜杠命令/附件）

/** chat_extras.js 斜杠命令的处理入口。 */
async function handleChatExtrasCommand(cmd, args) {
  try {
    switch (cmd) {
      case 'help':
        toast(Object.keys(NexusChatExtras.SLASH_COMMANDS).length
          ? NexusChatExtras.SLASH_COMMANDS.map(c => '/' + c.name).join('  ')
          : t('chat.extras.slash.help'));
        break;
      case 'context':
        await loadUsage();
        toast($('chatUsage')?.textContent || t('chat.usage', { input: 0, output: 0, ctx: 0 }));
        break;
      case 'clear':
        if (currentConv) {
          chatMessages = [];
          streamingText = '';
          await invoke('conv_save', { id: currentConv, turns: [], ui: [] });
          if (window.ChatRenderer) ChatRenderer.clear();
          else renderMessages();
          toast(t('chat.extras.slash.clear'));
        }
        break;
      case 'compact': {
        if (!currentConv) { toast(t('toast.noConv'), true); break; }
        const rec = await invoke('conv_get', { id: currentConv });
        if (!rec) break;
        const parts = await invoke('chat_split_for_compact', { record: rec, keepRecent: 4 });
        if (!parts || !parts.to_summarize || !parts.to_summarize.length) {
          toast(t('chat.extras.slash.compact') + ': 0', false);
          break;
        }
        const summary = prompt(t('chat.extras.slash.compact'), '【NEXUS_COMPACT_SUMMARY】\n\n（请粘贴或编写摘要）');
        if (summary == null) break;
        const compacted = await invoke('chat_apply_compact', { record: rec, summary, keepRecent: 4 });
        await invoke('conv_save_record', { id: currentConv, record: compacted });
        await openConv(currentConv);
        toast(t('chat.extras.slash.compact'));
        break;
      }
      case 'search':
      case 'report':
        // 这两个命令是「模式」提示：写入输入框前缀，由用户继续输入主题。
        const el = $('chatInput');
        if (el) {
          el.value = (cmd === 'search' ? '/search ' : '/report ') + (args || '');
          el.focus();
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
        break;
      default:
        break;
    }
  } catch (e) { toast(await backendError(e), true); }
}

function messageText(m) {
  const c = m?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map(p => typeof p === 'string' ? p : (p?.text || p?.type || '')).join('\n');
  return String(c ?? '');
}
function renderMessages() {
  // 富文本渲染器接管（markdown/mermaid/工具卡/会话抽屉）；失败时回退纯文本
  if (window.ChatRenderer && typeof ChatRenderer.loadHistory === 'function') {
    try {
      ChatRenderer.loadHistory(chatMessages);
      if (nexusChatExtras) { try { nexusChatExtras.linkify(); nexusChatExtras.renderBubbleTokens(lastTokenInfo); } catch (_) {} }
      return;
    } catch (e) { /* fallback */ }
  }
  const box = $('chatMessages');
  const whoUser = esc(t('role.you'));
  const whoAi = esc(t('role.assistant'));
  if (!chatMessages.length && !streamingText) { box.innerHTML = `<div class="empty">${esc(t('chat.empty'))}</div>`; return; }
  box.innerHTML = chatMessages.map(m => `<div class="msg ${m.role === 'user' ? 'user' : ''}"><div class="who">${m.role === 'user' ? whoUser : whoAi}</div><div class="bubble">${esc(messageText(m))}</div></div>`).join('')
    + (streamingText ? `<div class="msg"><div class="who">${whoAi}</div><div class="bubble">${esc(streamingText)}</div></div>` : '');
  box.scrollTop = box.scrollHeight;
}

async function loadConvSelect() {
  const list = await invoke('conv_list');
  $('chatConv').innerHTML = list.map(c => `<option value="${esc(c.id)}">${esc(c.title || t('conv.untitled'))}</option>`).join('');
  if (!currentConv && list.length) currentConv = list[0].id;
  if (currentConv) $('chatConv').value = currentConv;
  await openConv(currentConv || '');
}
async function openConv(id) {
  currentConv = id;
  chatMessages = [];
  if (id) {
    const rec = await invoke('conv_get', { id });
    if (rec?.root?.turns) chatMessages = rec.root.turns.filter(t => t && t.role && t.content != null).map(t => ({role: t.role, content: t.content}));
  }
  renderMessages();
  loadUsage();
}
function callTotal(calls) {
  if (typeof calls === 'number') return calls;
  if (calls && typeof calls === 'object') {
    return Object.values(calls).reduce((n, v) => {
      const c = typeof v === 'number' ? v : (v && typeof v === 'object' ? Number(v.count || 0) : 0);
      return n + (Number.isFinite(c) ? c : 0);
    }, 0);
  }
  return 0;
}
async function loadUsage() {
  if (!currentConv) { $('chatUsage').textContent = ''; return; }
  try {
    const info = await invoke('token_info', { sessionId: currentConv });
    if (!info?.success) { $('chatUsage').textContent = ''; return; }
    lastTokenInfo = info;
    if (window.ChatRenderer) { try { ChatRenderer.setUsage(info); } catch (_) {} }
    if (nexusChatExtras) { try { nexusChatExtras.renderBubbleTokens(info); } catch (_) {} }
    let text = t('chat.usage', { input: info.totalInput || 0, output: info.totalOutput || 0, ctx: info.contextPercent || 0 });
    const extra = [];
    if (info.cost != null) extra.push(t('usage.cost', { cost: Number(info.cost).toFixed(4), currency: info.currency || 'USD' }));
    const calls = callTotal(info.calls);
    if (calls > 0) extra.push(t('usage.calls', { calls }));
    $('chatUsage').textContent = extra.length ? text + ' · ' + extra.join(' · ') : text;
  } catch (e) { $('chatUsage').textContent = ''; }
}
$('btnAddCall').addEventListener('click', async () => {
  const name = $('addCallName').value.trim();
  if (!name || !currentConv) { toast(t(name ? 'toast.noConv' : 'usage.needName'), true); return; }
  try {
    await invoke('token_add_call', { sessionId: currentConv, name });
    $('addCallName').value = '';
    toast(t('usage.callAdded'));
    loadUsage();
  } catch (e) { toast(await backendError(e), true); }
});
$('chatConv').addEventListener('change', e => openConv(e.target.value));
$('btnNewConv').addEventListener('click', async () => {
  const id = await invoke('conv_new', { title: t('chat.new') });
  await loadConvSelect();
  $('chatConv').value = id;
  currentConv = id;
  renderMessages();
  toast(t('toast.convCreated'));
});
$('btnStop').addEventListener('click', async () => { await invoke('chat_stop'); toast(t('toast.stopped')); });

async function activeProfile() {
  const cfg = await invoke('config_get');
  const profiles = cfg.model_profiles || [];
  const active = profiles.find(p => p.id === cfg.active_profile_id);
  return active || {
    model_name: cfg.model_name || 'deepseek-v4-flash',
    api_base: cfg.api_base || 'https://api.deepseek.com',
    api_key: cfg.api_key || '',
  };
}
let pendingAttachments = [];
function renderAttachments() {
  const box = $('chatAttachments');
  if (!box) return;
  box.innerHTML = pendingAttachments.map((a, i) => `<span class="chip">${esc(a.name)} <button data-rm="${i}" class="chip-x" title="${esc(t('chat.attach.remove'))}">×</button></span>`).join('');
  box.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { pendingAttachments.splice(Number(b.dataset.rm), 1); renderAttachments(); });
}
$('btnChatAttach')?.addEventListener('click', async () => {
  const path = $('chatAttachPath').value.trim();
  if (!path) { toast(t('chat.attach.ph'), true); return; }
  try {
    const mime = $('chatAttachMime').value.trim() || null;
    const name = path.split(/[\\/]/).pop() || path;
    const att = await invoke('chat_attachment_from_path', { path, mime, name });
    const check = await invoke('chat_validate_attachments', { attachments: [att] });
    if (check && check.success === false) { toast(String(check.error || t('chat.attach.invalid')), true); return; }
    pendingAttachments.push({ name: att.name || name, att });
    $('chatAttachPath').value = '';
    $('chatAttachMime').value = '';
    renderAttachments();
    toast(t('chat.attach.added'));
  } catch (e) { toast(await backendError(e), true); }
});
$('btnSend').addEventListener('click', async () => {
  const text = $('chatInput').value.trim();
  if ((!text && !pendingAttachments.length) || !currentConv) { if (!currentConv) toast(t('toast.noConv'), true); return; }
  $('chatInput').value = '';
  let content = text;
  if (pendingAttachments.length) {
    const parts = [{ type: 'text', text }];
    for (const a of pendingAttachments) {
      try { parts.push(await invoke('chat_attachment_content', { attachment: a.att })); }
      catch (e) { toast(await backendError(e), true); }
    }
    content = parts;
    pendingAttachments = [];
    renderAttachments();
  }
  chatMessages.push({role: 'user', content});
  streamingText = '';
  if (window.ChatRenderer) { try { ChatRenderer.appendUserMessage(content); } catch (_) {} }
  const profile = await activeProfile();
  const messages = [...chatMessages.map(m => ({role: m.role, content: m.content}))];
  try {
    if (window.ChatRenderer && typeof ChatRenderer.startStream === 'function') {
      const r = await ChatRenderer.startStream({
        messages, profile, convId: currentConv,
        onDone: async (result) => {
          currentGeneration = result?.generation || 0;
          chatMessages.push({role: 'assistant', content: result?.content || ''});
          try { await invoke('conv_save', { id: currentConv, turns: chatMessages, ui: [] }); } catch (_) {}
          loadUsage();
        }
      });
      currentGeneration = r?.generation || currentGeneration;
    } else {
      const r = await invoke('chat_stream', { messages, profile, convId: currentConv });
      currentGeneration = r.generation;
      chatMessages.push({role: 'assistant', content: r.content || ''});
      await invoke('conv_save', { id: currentConv, turns: chatMessages, ui: [] });
      renderMessages();
      loadUsage();
    }
  } catch (e) {
    chatMessages.push({role: 'assistant', content: t('chat.failed', { msg: e?.message || e })});
    if (window.ChatRenderer) { try { ChatRenderer.loadHistory(chatMessages); } catch (_) {} } else renderMessages();
  }
});

/* SSE 事件（回退路径：仅当富文本渲染器未接管时自行渲染） */
if (typeof IN.listen === 'function' && !window.ChatRenderer) {
  IN.listen('chat-delta', e => {
    const p = e.payload || {};
    if (p.generation === currentGeneration && p.conv_id === currentConv) {
      streamingText += p.content || '';
      renderMessages();
    }
  }).catch(() => {});
}

/* ---------------- 会话管理 / 工具权限（已抽到 conv_tools.js） ---------------- */
let lastConvList = [];
async function loadConvList() {
  // 聊天页的会话抽屉仍需要 lastConvList；页面本体交给 conv_tools.js。
  try {
    const list = await invoke('conv_list');
    lastConvList = list || [];
    if (window.ChatRenderer) { try { ChatRenderer.setConversations(lastConvList, currentConv); } catch (_) {} }
  } catch (_) { /* 聊天页拉取失败不影响会话页 */ }
  if (window.NexusConvTools) await window.NexusConvTools.loadConversations();
}

async function loadTools() {
  if (window.NexusConvTools) await window.NexusConvTools.loadTools();
}

/* ---------------- 设置 ---------------- */
let configCache = {};
async function loadConfig(refresh) {
  if (refresh || !Object.keys(configCache).length) configCache = await invoke('config_get');
  const fields = [['setModel', 'model_name'], ['setBase', 'api_base'], ['setKey', 'api_key'], ['setProvider', 'provider']];
  fields.forEach(([id, key]) => { $(id).value = configCache[key] ?? ''; });
  if ($('providerSelect') && lastProviders.some(p => p.id === $('setProvider').value)) $('providerSelect').value = $('setProvider').value;
  $('configJson').value = JSON.stringify(configCache, null, 2);
}
$('btnSaveProfile').addEventListener('click', async () => {
  await invoke('config_set', { values: {
    model_name: $('setModel').value,
    api_base: $('setBase').value,
    api_key: $('setKey').value,
    provider: $('setProvider').value,
  }});
  await loadConfig(true);
  toast(t('toast.settingsSaved'));
});

/* ---- 系统提示词预览 ---- */
async function loadPromptPreview() {
  try {
    const r = await invoke('prompt_system');
    $('promptSystemText').textContent = r.system || '';
    $('promptCompactText').textContent = r.compact || '';
  } catch (e) { $('promptSystemText').textContent = await backendError(e); }
}
$('btnPromptReload')?.addEventListener('click', loadPromptPreview);
$('btnPromptCopy')?.addEventListener('click', async () => {
  const text = $('promptSystemText').textContent || '';
  try { await navigator.clipboard.writeText(text); toast(t('prompt.copied')); }
  catch (e) { toast(String(e?.message || e), true); }
});

/* ---- 供应商与模型 ---- */
let lastProviders = [];
let providerMetaCache = null;
function renderProviderSelect() {
  const sel = $('providerSelect');
  const prev = $('setProvider').value || sel.value;
  sel.innerHTML = lastProviders.map(p => `<option value="${esc(p.id)}">${esc(p.label || p.id)}</option>`).join('');
  if (prev && lastProviders.some(p => p.id === prev)) sel.value = prev;
  else if (lastProviders.length) { sel.value = lastProviders[0].id; $('setProvider').value = sel.value; }
}
function renderProviderMeta(id) {
  if (!providerMetaCache) return;
  const m = providerMetaCache[id] || null;
  if (!m) { $('providerStatus').textContent = ''; return; }
  const parts = [];
  if (m.default_model) parts.push(t('provider.meta.model') + ': ' + m.default_model);
  if (m.note) parts.push(t('provider.meta.note') + ': ' + m.note);
  $('providerStatus').textContent = parts.join(' · ');
}
async function loadProviders() {
  try {
    const [list, meta] = await Promise.all([invoke('provider_list'), invoke('provider_meta')]);
    lastProviders = Array.isArray(list) ? list : [];
    providerMetaCache = meta || null;
    renderProviderSelect();
    renderProviderMeta($('providerSelect').value);
  } catch (e) { $('providerStatus').textContent = await backendError(e); }
}
$('providerSelect').addEventListener('change', e => {
  $('setProvider').value = e.target.value;
  renderProviderMeta(e.target.value);
});
$('btnProviderList').addEventListener('click', async () => { await loadProviders(); toast(t('provider.reload')); });
$('btnProviderMeta').addEventListener('click', async () => {
  try {
    const meta = await invoke('provider_meta');
    providerMetaCache = meta || null;
    $('providerStatus').textContent = JSON.stringify(meta?.[$('providerSelect').value] ?? {}, null, 2);
  } catch (e) { $('providerStatus').textContent = await backendError(e); }
});
function providerArgs() {
  return { provider: $('providerSelect').value, apiKey: $('setKey').value, apiBase: $('setBase').value, model: $('setModel').value };
}
$('btnValidateProvider').addEventListener('click', async () => {
  const a = providerArgs();
  if (!a.apiKey) { toast(t('provider.noKey'), true); return; }
  try {
    const r = await invoke('validate_provider', a);
    $('providerStatus').textContent = JSON.stringify(r ?? {}, null, 2);
    toast(t('provider.ok', { name: a.provider }));
  } catch (e) { $('providerStatus').textContent = await backendError(e); }
});
$('btnListModels').addEventListener('click', async () => {
  const a = providerArgs();
  if (!a.apiKey) { toast(t('provider.noKey'), true); return; }
  try {
    const r = await invoke('list_models', { provider: a.provider, apiKey: a.apiKey, apiBase: a.apiBase });
    const models = Array.isArray(r) ? r : [];
    $('modelList').innerHTML = models.length
      ? esc(t('provider.models.count', { count: models.length })) + '<br>' + models.map(m => esc(m)).join('<br>')
      : esc(t('provider.models.none'));
  } catch (e) { $('modelList').textContent = await backendError(e); }
});

$('btnReloadConfig').addEventListener('click', async () => { await loadConfig(true); toast(t('toast.configReloaded')); });
$('btnSaveConfig').addEventListener('click', async () => {
  let obj;
  try { obj = JSON.parse($('configJson').value); } catch { toast(t('toast.invalidJson'), true); return; }
  await invoke('config_set', { values: obj });
  await loadConfig(true);
  toast(t('toast.configSaved'));
});

let lastBackupList = [];
function renderBackupList(list) {
  lastBackupList = list;
  $('backupList').innerHTML = list.length ? list.map(b => `
    <div class="list-item"><div><div>${esc(b.name)}</div><div class="meta">${new Date((b.created_at || 0) * 1000).toLocaleString()}</div></div>
    <div class="ops"><button data-restore="${esc(b.path)}">${esc(t('settings.backup.restore'))}</button></div></div>`).join('') : `<p class="muted">${esc(t('settings.backup.none'))}</p>`;
  $('backupList').querySelectorAll('[data-restore]').forEach(btn => btn.onclick = async () => {
    if (!confirm(t('settings.backup.confirm'))) return;
    await invoke('backup_restore', { path: btn.dataset.restore });
    await loadConfig(true);
    toast(t('toast.restored'));
  });
}
$('btnBackupNow').addEventListener('click', async () => {
  await invoke('backup_now', {});
  toast(t('toast.backupCreated'));
});
$('btnBackupList').addEventListener('click', async () => {
  renderBackupList(await invoke('backup_list'));
  await loadSchedulerStatus();
});
async function loadSchedulerStatus() {
  try {
    const s = await invoke('scheduler_status');
    const state = s?.running ? t('settings.scheduler.on') : t('settings.scheduler.off');
    $('schedulerStatus').textContent = t('settings.scheduler', { state })
      + (s?.last_error ? ' · ' + s.last_error : '');
  } catch (e) { $('schedulerStatus').textContent = ''; }
}
loadSchedulerStatus();

/* ---------------- 远端同步 ---------------- */
function syncArgs() {
  return {
    kind: $('syncKind').value,
    target: $('syncTarget').value.trim(),
    username: $('syncUser').value.trim(),
    password: $('syncPass').value,
    token: $('syncToken').value,
    branch: $('syncBranch').value.trim(),
    path: $('syncPath').value.trim(),
    passphrase: $('syncPhrase').value,
    includeSecrets: $('syncIncludeSecrets').checked,
    includeConversations: $('syncIncludeConv').checked,
    autoEnabled: $('syncAutoEnabled').checked,
    autoMinutes: Number($('syncAutoMinutes').value) || 0,
    followServer: $('syncFollow').checked,
  };
}
async function loadSyncStatus() {
  try {
    const s = await invoke('sync_status');
    $('syncKind').value = s.active || '';
    $('syncIncludeSecrets').checked = !!s.include_secrets;
    $('syncIncludeConv').checked = !!s.include_conversations;
    $('syncAutoEnabled').checked = !!s.auto_enabled;
    $('syncAutoMinutes').value = s.auto_minutes || 0;
    $('syncFollow').checked = !!s.follow_server;
    $('syncStatus').textContent = t('sync.status', {
      active: s.active || '—', status: s.status || '—', last: s.last_sync || '—'
    }) + (s.last_error ? ' · ' + s.last_error : '');
  } catch (e) { $('syncStatus').textContent = String(e?.message || e); }
}
$('btnSyncSave').addEventListener('click', async () => {
  try { await invoke('sync_configure', syncArgs()); toast(t('toast.saved')); await loadSyncStatus(); }
  catch (e) { toast(String(e?.message || e), true); }
});
$('btnSyncNow').addEventListener('click', async () => {
  try {
    const r = await invoke('sync_now', { passphrase: $('syncPhrase').value });
    if (r?.need_passphrase) { toast(r.msg || t('sync.needPhrase'), true); return; }
    toast(t('sync.done', { msg: r?.msg || '' })); await loadSyncStatus();
  } catch (e) { toast(String(e?.message || e), true); }
});
$('btnSyncUpload').addEventListener('click', async () => {
  try {
    const r = await invoke('sync_upload', { passphrase: $('syncPhrase').value });
    toast(r?.msg || t('sync.upload')); await loadSyncStatus();
  } catch (e) { toast(String(e?.message || e), true); }
});
$('btnSyncReset').addEventListener('click', async () => {
  await invoke('sync_reset_state'); await loadSyncStatus(); toast(t('toast.saved'));
});
loadSyncStatus();

/* ---------------- 本地函数库 ---------------- */
let libPackages = [];
async function loadLibPackages() {
  const r = await invoke('lib_packages');
  libPackages = r.packages || [];
  $('libPkg').innerHTML = libPackages.map(p => `<option value="${esc(p.id)}">${esc(p.name)} ${esc(p.version)}</option>`).join('');
  if (!r.success && r.error) toast(r.error, true);
}
$('btnLibReload').addEventListener('click', loadLibPackages);
$('btnLibRead').addEventListener('click', async () => {
  const id = $('libPkg').value; if (!id) { toast(t('lib.selectPkg'), true); return; }
  const r = await invoke('lib_read', { id });
  if (r.success) {
    $('libCode').value = (r.functions || []).map(f => f.code).join('\n\n');
  } else toast(r.error, true);
});
$('btnLibSave').addEventListener('click', async () => {
  const id = $('libPkg').value; if (!id) { toast(t('lib.selectPkg'), true); return; }
  const r = await invoke('lib_save_code', { id, code: $('libCode').value });
  toast(r.success ? t('lib.saved') : r.error, !r.success);
});
$('btnLibAddFn').addEventListener('click', async () => {
  const name = $('libFnName').value.trim(); if (!name) return;
  const text = `function '${name}' =\n    // TODO\n`;
  $('libCode').value = ($('libCode').value || '').trimEnd() + '\n\n' + text;
});
$('btnLibDelFn').addEventListener('click', async () => {
  const id = $('libPkg').value, name = $('libFnName').value.trim();
  if (!id) { toast(t('lib.selectPkg'), true); return; }
  if (!name) return;
  const r = await invoke('lib_delete_function', { id, name });
  toast(r.success ? t('lib.saved') : r.error, !r.success);
  if (r.success) $('btnLibRead').click();
});
$('btnLibMarket').addEventListener('click', async () => {
  const r = await invoke('lib_market_tree');
  $('libMarket').textContent = JSON.stringify(r.tree || {}, null, 2);
});
$('btnLibInstall').addEventListener('click', async () => {
  const id = $('libMarketId').value.trim(), version = $('libMarketVer').value.trim();
  if (!id || !version) return;
  const r = await invoke('lib_install', { id, version });
  toast(r.success ? t('lib.installed') : r.error, !r.success);
  if (r.success) loadLibPackages();
});

/* ---- DAXLIB 元数据工具 ---- */
let lastLibMeta = null;
function showLibMeta(text) { lastLibMeta = text; $('libMetaOutput').textContent = text; }
async function libMetaRun(cmd, args, transform) {
  try {
    const r = await invoke(cmd, args);
    showLibMeta(transform ? transform(r) : JSON.stringify(r ?? {}, null, 2));
  } catch (e) { showLibMeta(await backendError(e)); }
}
$('btnLibMetaValidateDir').addEventListener('click', () => {
  const path = $('libMetaPath').value.trim();
  if (!path) { toast(t('lib.meta.empty'), true); return; }
  return libMetaRun('lib_meta_validate_dir', { path });
});
$('btnLibMetaZip').addEventListener('click', () => {
  const path = $('libMetaZipPath').value.trim();
  if (!path) { toast(t('lib.meta.empty'), true); return; }
  return libMetaRun('lib_meta_validate_zip', { path });
});
$('btnLibMetaParse').addEventListener('click', () => {
  const text = $('libMetaText').value.trim();
  if (!text) { toast(t('lib.meta.empty'), true); return; }
  return libMetaRun('lib_meta_parse_manifest', { text });
});
$('btnLibMetaSlug').addEventListener('click', () => {
  const s = $('libMetaText').value.trim();
  if (!s) { toast(t('lib.meta.empty'), true); return; }
  return libMetaRun('lib_meta_slug', { s }, r => t('lib.meta.slugResult', { v: r }));
});
$('btnLibMetaMarket').addEventListener('click', () => {
  const id = $('libMetaId').value.trim(), version = $('libMetaVersion').value.trim();
  if (!id || !version) { toast(t('lib.meta.empty'), true); return; }
  return libMetaRun('lib_meta_resolve_market', { id, version });
});
$('btnLibMetaSemver').addEventListener('click', () => {
  const s = $('libMetaVersion').value.trim();
  if (!s) { toast(t('lib.meta.empty'), true); return; }
  return libMetaRun('lib_meta_semver', { s }, r => t(r ? 'lib.meta.semverYes' : 'lib.meta.semverNo'));
});

/* ---------------- 技能包 ---------------- */
let skillList = [];
async function loadSkills() {
  const r = await invoke('skill_list');
  skillList = r.skills || [];
  $('skillList').innerHTML = skillList.length ? skillList.map(s => `
    <div class="list-item"><div><div>${esc(s.name)} <span class="meta">/${esc(s.command)}</span></div><div class="meta">${esc(s.description || '')}</div></div>
    <div class="ops"><button data-skill-prompt="${esc(s.id)}">${esc(t('skills.viewPrompt'))}</button><button class="ghost" data-skill-del="${esc(s.id)}">${esc(t('skills.delete'))}</button></div></div>`).join('') : `<p class="muted">${esc(t('skills.none'))}</p>`;
  $('skillPromptId').innerHTML = skillList.map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
  $('skillList').querySelectorAll('[data-skill-prompt]').forEach(btn => btn.onclick = () => showSkillPrompt(btn.dataset.skillPrompt));
  $('skillList').querySelectorAll('[data-skill-del]').forEach(btn => btn.onclick = async () => {
    if (!confirm(t('skills.confirmDelete'))) return;
    const r = await invoke('skill_delete', { id: btn.dataset.skillDel });
    toast(r.success ? t('skills.deleted') : r.msg, !r.success);
    loadSkills();
  });
}
async function showSkillPrompt(id) {
  const r = await invoke('skill_prompt', { id });
  $('skillPromptId').value = id;
  $('skillPromptText').value = r.prompt || '';
}
$('btnSkillReload').addEventListener('click', loadSkills);
$('btnSkillImport').addEventListener('click', async () => {
  const path = $('skillPath').value.trim(); if (!path) return;
  const r = await invoke('skill_import', { path });
  toast(r.success ? t('skills.imported') : r.msg, !r.success);
  if (r.success) loadSkills();
});
$('btnSkillPrompt').addEventListener('click', () => showSkillPrompt($('skillPromptId').value));

/* ---------------- PBIP 项目 ---------------- */
let pbipPages = [];
let pbipTables = [];
function pbipPath() {
  const p = $('pbipPath').value.trim();
  if (!p) { toast(t('pbip.noPath'), true); return null; }
  return p;
}
function pbipShow(id, value) { $(id).textContent = JSON.stringify(value, null, 2); }
function fillSelect(el, items, label, value) {
  el.innerHTML = items.map((x, i) => `<option value="${esc(x[value] ?? i)}">${esc(x[label] ?? x[value] ?? i)}</option>`).join('');
}
$('btnPbipScan').addEventListener('click', async () => {
  const p = pbipPath(); if (!p) return;
  const r = await invoke('pbip_scan', { path: p });
  pbipShow('pbipTree', r);
  pbipTables = r.tables || [];
  $('pbipMeasureTable').innerHTML = pbipTables.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
  toast(t('pbip.scanDone'));
});
$('btnPbipInfo').addEventListener('click', async () => {
  const p = pbipPath(); if (!p) return;
  pbipShow('pbipTree', await invoke('pbip_info', { path: p }));
  toast(t('pbip.infoDone'));
});
$('btnPbipPages').addEventListener('click', async () => {
  const p = pbipPath(); if (!p) return;
  const r = await invoke('pbip_pages', { path: p });
  pbipPages = r.pages || [];
  fillSelect($('pbipPage'), pbipPages, 'name', 'name');
  $('pbipPage').innerHTML = pbipPages.map((x, i) => `<option value="${esc(x.name ?? i)}">${esc(x.name ?? x.path ?? i)}</option>`).join('');
  toast(t('pbip.pagesDone'));
});
$('btnPbipVisuals').addEventListener('click', async () => {
  const p = pbipPath(); if (!p) return;
  const page = $('pbipPage').value;
  if (!page) { toast(t('pbip.selectPage'), true); return; }
  pbipShow('pbipVisuals', await invoke('pbip_visuals', { path: p, page }));
  toast(t('pbip.visualsDone'));
});
$('btnPbipTmdlList').addEventListener('click', async () => {
  const p = pbipPath(); if (!p) return;
  const r = await invoke('pbip_tmdl_list', { path: p });
  $('pbipTmdlFile').innerHTML = (r.files || []).map(f => `<option value="${esc(f.path)}">${esc(f.name || f.path)}</option>`).join('');
  toast(t('pbip.tmdlListDone'));
});
$('btnPbipTmdlRead').addEventListener('click', async () => {
  const p = pbipPath(); if (!p) return;
  const relative = $('pbipTmdlFile').value;
  if (!relative) { toast(t('pbip.selectFile'), true); return; }
  const r = await invoke('pbip_tmdl_read', { path: p, relative });
  $('pbipTmdlText').value = r.content || '';
  toast(t('pbip.tmdlReadDone'));
});
$('btnPbipTmdlWrite').addEventListener('click', async () => {
  const p = pbipPath(); if (!p) return;
  const relative = $('pbipTmdlFile').value;
  if (!relative) { toast(t('pbip.selectFile'), true); return; }
  const r = await invoke('pbip_tmdl_write', { path: p, relative, content: $('pbipTmdlText').value });
  if (r.success) toast(t('pbip.tmdlWriteDone'));
});

function pbipMeasureArgs() {
  const table = $('pbipMeasureTable').value;
  if (!table) { toast(t('pbip.measure.noTable'), true); return null; }
  return {
    table,
    name: $('pbipMeasureName').value.trim(),
    expr: $('pbipMeasureExpr').value.trim(),
    desc: $('pbipMeasureDesc').value.trim() || null,
    displayFolder: $('pbipMeasureFolder').value.trim() || null,
    formatString: $('pbipMeasureFormat').value.trim() || null
  };
}
$('btnPbipMeasureSave').addEventListener('click', async () => {
  const a = pbipMeasureArgs(); if (!a || !a.name || !a.expr) return;
  const r = await invoke('pbip_measure_add', { ...a, isHidden: null, forceUpdate: true });
  pbipShow('pbipMeasureOutput', r);
  if (r.success) toast(t('pbip.measure.saved'));
});
$('btnPbipMeasureDelete').addEventListener('click', async () => {
  const a = pbipMeasureArgs(); if (!a || !a.name) return;
  if (!confirm(`${t('pbip.measure.delete')}: ${a.name}?`)) return;
  const r = await invoke('pbip_measure_delete', { table: a.table, name: a.name });
  pbipShow('pbipMeasureOutput', r);
  if (r.success) toast(t('pbip.measure.deleted'));
});
let lineageRenderSeq = 0;
async function renderLineageChart(r) {
  const box = $('lineageChart');
  if (!box) return;
  if (!r || r.success === false) { box.innerHTML = `<p class="muted">${esc(r?.msg || t('lineage.none'))}</p>`; return; }
  const mermaid = r.mermaid || '';
  if (!mermaid) { box.innerHTML = `<p class="muted">${esc(t('lineage.none'))}</p>`; return; }
  // 尝试用已加载的 mermaid 渲染；否则退化为 <pre> 文本
  if (window.mermaid && typeof window.mermaid.render === 'function') {
    const seq = ++lineageRenderSeq;
    try {
      window.mermaid.initialize({ startOnLoad: false, theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'default', securityLevel: 'loose' });
      const { svg } = await window.mermaid.render('lineage-svg-' + seq, mermaid);
      if (seq === lineageRenderSeq) box.innerHTML = svg;
    } catch (e) {
      if (seq === lineageRenderSeq) box.innerHTML = `<pre class="output">${esc(mermaid)}</pre>`;
    }
  } else {
    box.innerHTML = `<pre class="output">${esc(mermaid)}</pre>`;
  }
  if (!box.dataset.lineageBound) {
    box.dataset.lineageBound = '1';
    box.addEventListener('mouseover', e => {
      const node = e.target.closest?.('.node');
      if (!node || !r.node_details) return;
      const id = (node.id || '').replace(/^flowchart-|^flowchart_/, '').replace(/-\d+$/, '');
      const detail = r.node_details['n' + id] || r.node_details[id];
      if (detail) box.title = typeof detail === 'string' ? detail : JSON.stringify(detail);
    });
  }
}
$('btnPbipMeasureLineage').addEventListener('click', async () => {
  const a = pbipMeasureArgs(); if (!a || !a.name) return;
  const depth = Number($('lineageDepth')?.value) || 2;
  const direction = $('lineageDirection')?.value || 'both';
  const includeColumns = $('lineageCols')?.checked !== false;
  const r = await invoke('pbip_measure_lineage_mermaid', { measure: a.name, depth, direction, includeColumns });
  pbipShow('pbipMeasureOutput', r);
  renderLineageChart(r);
});
$('btnLineageAll')?.addEventListener('click', async () => {
  const includeColumns = $('lineageCols')?.checked !== false;
  const r = await invoke('pbip_all_measures_lineage', { includeColumns });
  pbipShow('pbipMeasureOutput', r);
  renderLineageChart(r);
});

/* ---------------- 字段参数（TMDL 离线） ---------------- */
function fpShow(v) {
  $('fpOutput').textContent = typeof v === 'string' ? v : JSON.stringify(v, null, 2);
}
function fpFilePath() {
  const p = pbipPath(); if (!p) return null;
  const relative = $('fpFile').value;
  if (!relative) { toast(t('pbip.selectFile'), true); return null; }
  return { p, relative };
}
function fpValues() {
  return $('fpValues').value.split('\n').map(s => s.trim()).filter(Boolean).map(line => {
    const parts = line.split('|').map(s => s.trim());
    if (parts.length >= 3) return { label: parts[0], table: parts[1], name: parts[2] };
    if (parts.length === 2) return { label: parts[0], table: parts[1], name: parts[1] };
    const m = parts[0].match(/^(?:'([^']*)'|([^\[\]]+))\s*\[(.+)\]$/);
    if (m) return { label: m[3], table: (m[1] || m[2] || '').trim(), name: m[3] };
    return { label: parts[0], table: '', name: '' };
  });
}
$('btnFpList').addEventListener('click', async () => {
  const p = pbipPath(); if (!p) return;
  const r = await invoke('pbip_tmdl_list', { path: p });
  $('fpFile').innerHTML = (r.files || []).map(f => `<option value="${esc(f.path)}">${esc(f.name || f.path)}</option>`).join('');
  toast(t('pbip.tmdlListDone'));
});
$('btnFpParse').addEventListener('click', async () => {
  const f = fpFilePath(); if (!f) return;
  try { fpShow(await invoke('fp_parse', { path: f.p, relative: f.relative })); }
  catch (e) { fpShow(await backendError(e)); }
});
$('btnFpUpsert').addEventListener('click', async () => {
  const f = fpFilePath(); if (!f) return;
  const name = $('fpName').value.trim();
  if (!name) { toast(t('fp.name'), true); return; }
  const param = { name, dataType: $('fpDataType').value.trim() || 'String', values: fpValues() };
  try {
    const r = await invoke('fp_upsert', { path: f.p, relative: f.relative, param });
    fpShow(r);
    if (r.success) { toast(t('fp.saved')); $('fpOutput').textContent = r.tmdl || ''; }
  } catch (e) { fpShow(await backendError(e)); }
});
$('btnFpDelete').addEventListener('click', async () => {
  const f = fpFilePath(); if (!f) return;
  const name = $('fpName').value.trim();
  if (!name) { toast(t('fp.name'), true); return; }
  if (!confirm(`${t('fp.delete')}: ${name}?`)) return;
  try {
    const r = await invoke('fp_delete', { path: f.p, relative: f.relative, name });
    fpShow(r);
    if (r.success) toast(t('fp.deleted'));
  } catch (e) { fpShow(await backendError(e)); }
});
$('btnFpUsage').addEventListener('click', async () => {
  const f = fpFilePath(); if (!f) return;
  const name = $('fpName').value.trim();
  if (!name) { toast(t('fp.name'), true); return; }
  try { fpShow(await invoke('fp_usage', { path: f.p, relative: f.relative, name })); }
  catch (e) { fpShow(await backendError(e)); }
});

$('btnPbipThemeApply').addEventListener('click', async () => {
  const r = await invoke('pbip_theme_apply', {
    themeJson: $('pbipThemeJson').value.trim() || null,
    themeName: $('pbipThemeName').value.trim() || null,
    fileName: $('pbipThemeFile').value.trim() || null,
    baseThemeJson: null,
    applyReportSettings: true
  });
  if (r.success) toast(`${t('pbip.theme.done')}: ${r.theme_file}`);
});

/* ---------------- 联网搜索 / 抓取 / Agnes ---------------- */
let lastWebResults = null;
function renderWebResults(payload) {
  lastWebResults = payload;
  const box = $('webResults');
  const rows = payload?.results || [];
  if (!rows.length) { box.innerHTML = `<p class="muted">${esc(t('web.empty'))}</p>`; return; }
  box.innerHTML = rows.map(r => `
    <div class="card">
      <div class="label">${esc(r.title || '')}</div>
      <div class="muted">${esc(r.snippet || '')}</div>
      ${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.url)}</a>` : ''}
    </div>`).join('');
  if (payload?.note) toast(payload.note, true);
}
$('btnWebSearch').addEventListener('click', async () => {
  const q = $('webQuery').value.trim();
  if (!q) { toast(t('web.query'), true); return; }
  renderWebResults(await invoke('web_search', { query: q }));
});
$('btnWebTest').addEventListener('click', async () => {
  const r = await invoke('web_test', { query: $('webQuery').value.trim() || 'DAX measure' });
  toast(`${t('web.testBtn')}: ${r.count} ${r.success ? '✓' : '✗'}${r.note ? ' — ' + r.note : ''}`, !r.success);
});
$('btnWebFetch').addEventListener('click', async () => {
  const url = $('webUrl').value.trim();
  if (!url) { toast(t('web.url'), true); return; }
  const offset = Math.max(0, Number($('webOffset').value) || 0);
  const r = await invoke('web_fetch', { url, offset });
  if (!r.ok) { toast(r.error || t('web.fetch.title'), true); return; }
  $('webFetchText').textContent = r.text || '';
  toast(`${r.title || ''} · ${r.offset}–${(r.offset || 0) + (r.text || '').length} / ${r.total_chars}`);
});
$('btnAgnesTest').addEventListener('click', async () => {
  const r = await invoke('agnes_test');
  toast(`${t('agnes.test')}: ${r.message}`, !r.success);
});
$('btnAgnesChat').addEventListener('click', async () => {
  const prompt = $('agnesPrompt').value.trim();
  if (!prompt) { toast(t('agnes.prompt'), true); return; }
  const system = $('agnesSystem').value.trim() || null;
  $('agnesText').textContent = await invoke('agnes_chat', { prompt, system });
});
$('btnAgnesImage').addEventListener('click', async () => {
  const prompt = $('agnesPrompt').value.trim();
  if (!prompt) { toast(t('agnes.prompt'), true); return; }
  $('agnesText').textContent = await invoke('agnes_image', {
    prompt, reference: $('agnesRef').value.trim() || null, size: $('agnesSize').value.trim() || '1024x768'
  });
});
$('btnAgnesUnderstand').addEventListener('click', async () => {
  const url = $('agnesImageUrl').value.trim();
  if (!url) { toast(t('agnes.imageUrl'), true); return; }
  $('agnesText').textContent = await invoke('agnes_understand', {
    imageUrl: url, question: $('agnesQuestion').value.trim() || null
  });
});

/* ---------------- 资讯：仪表盘 / 文章 / 关于 ---------------- */
let lastRemote = { dashboard: null, articles: null, about: null, status: null };
async function loadRemote() {
  try {
    const [dashboard, articles, about, status] = await Promise.all([
      invoke('remote_dashboard'),
      invoke('remote_articles'),
      invoke('remote_about'),
      invoke('remote_dashboard_status')
    ]);
    lastRemote = { dashboard, articles, about, status };
    renderRemote();
  } catch (e) {
    toast(t('remote.empty') + ': ' + (e?.message || e), true);
  }
}
function renderRemote() {
  const { dashboard, articles, about, status } = lastRemote;
  $('remoteIntro').textContent = dashboard?.intro || '';
  const dash = dashboard?.dashboards || [];
  $('remoteDashboards').innerHTML = dash.length ? dash.map(d => {
    const read = status?.[d.id] ? `<span class="tag">${esc(t('remote.read'))}</span>` : '';
    return `<div class="card"><div class="label">${esc(d.name || '')} ${read}</div>
      <div class="muted">${esc(d.updated_at || '')}</div>
      <div class="row"><a href="${esc(d.url || '#')}" target="_blank" rel="noopener noreferrer">${esc(t('remote.open'))}</a>
      <button class="ghost small" data-remote-read="${esc(d.id)}">${esc(t('remote.read'))}</button></div></div>`;
  }).join('') : `<p class="muted">${esc(t('remote.empty'))}</p>`;
  const arts = Array.isArray(articles) ? articles : [];
  $('remoteArticles').innerHTML = arts.length ? arts.map(a => `
    <div class="card"><div class="label">${esc(a.title || '')}</div>
      <div class="muted">${esc(a.date || '')}</div>
      <div>${esc(a.digest || '')}</div>
      ${a.link ? `<a href="${esc(a.link)}" target="_blank" rel="noopener noreferrer">${esc(t('remote.open'))}</a>` : ''}
    </div>`).join('') : `<p class="muted">${esc(t('remote.empty'))}</p>`;
  if (about && Object.keys(about).length) {
    const promo = about.promotion || {};
    const cards = about.cards || [];
    $('remoteAbout').innerHTML = `
      <h4>${esc(about.pageTitle || t('remote.about.title'))}</h4>
      <p class="muted">${esc(about.intro || '')}</p>
      ${promo.title ? `<div class="card"><div class="label">${esc(promo.title)}</div><div>${esc(promo.highlight || '')}</div><p>${esc(promo.desc || '')}</p></div>` : ''}
      <div class="cards">${cards.map(c => `<div class="card"><div class="label">${esc(c.title || '')}</div><div class="muted">${esc(c.text || '')}</div>${c.image ? `<img src="${esc(c.image)}" alt="" style="max-width:120px" />` : ''}</div>`).join('')}</div>`;
  } else {
    $('remoteAbout').innerHTML = `<p class="muted">${esc(t('remote.empty'))}</p>`;
  }
  $('remoteDashboards').querySelectorAll('[data-remote-read]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.remoteRead;
      await invoke('remote_dashboard_mark', { id, ts: Date.now() });
      await loadRemote();
    });
  });
}
$('btnRemoteReload').addEventListener('click', () => loadRemote());

/* ---------------- HTML 图表主题 ---------------- */
let lastHtmlTheme = 'iris';
async function loadHtmlThemes() {
  const data = await invoke('html_themes');
  const sel = $('htmlTheme');
  sel.innerHTML = '';
  (data.themes || []).forEach(item => {
    const opt = document.createElement('option');
    opt.value = item.key;
    opt.textContent = item.label;
    sel.appendChild(opt);
  });
  sel.value = lastHtmlTheme;
  await renderHtmlTheme(sel.value);
}
async function renderHtmlTheme(key) {
  lastHtmlTheme = key;
  const p = await invoke('html_theme_preview', { theme: key });
  $('htmlPreview').innerHTML = p.css + '<div class="hc-wrap ' + p.scope + '">' +
    '<div class="hc-card"><div class="hc-label">' + esc(t('html.sampleLabel')) + '</div>' +
    '<div class="hc-value">' + esc(t('html.sampleValue')) + '</div>' +
    '<div class="hc-track"><div class="hc-bar" style="width:72%"></div></div>' +
    '<div class="hc-grid"><span class="hc-dot"></span>' + esc(t('html.sampleBar')) + '</div></div></div>';
  $('htmlDax').value = p.dax || '';
}
$('htmlTheme').addEventListener('change', e => renderHtmlTheme(e.target.value));
$('btnHtmlCopy').addEventListener('click', async () => {
  const text = $('htmlDax').value;
  try {
    await navigator.clipboard.writeText(text);
    toast(t('action.copy') + ' ✓');
  } catch (e) {
    const ta = $('htmlDax');
    ta.focus(); ta.select();
    toast(String(e?.message || e), true);
  }
});

/* ---- 图表生成器 ---- */
const HC_BUILDER = {
  trend: 'hc_build_trend_dax',
  share: 'hc_build_share_ring_dax',
  bar: 'hc_build_bar_dax',
  kpi: 'hc_build_kpi_row_dax',
  html: 'hc_chart_html',
  page: 'hc_add_html_page',
};
let lastHcPresets = null;
let lastHc = null;
function chartLabel(type, fallback) {
  const key = 'hc.chart.' + type;
  const v = t(key);
  return v === key ? (fallback || type) : v;
}
function renderHcPresets(presets) {
  lastHcPresets = presets;
  const charts = (presets?.charts || []).map(c => ({ type: c.type || c.key, label: c.label })).filter(c => c.type);
  const sel = $('hcChartType');
  const prevType = sel.value || 'trend';
  sel.innerHTML = charts.map(c => `<option value="${esc(c.type)}">${esc(chartLabel(c.type, c.label))}</option>`).join('');
  if (charts.some(c => c.type === prevType)) sel.value = prevType;
  const themes = presets?.themes || [];
  const tsel = $('hcTheme');
  const prevTheme = tsel.value;
  tsel.innerHTML = themes.map(k => `<option value="${esc(k)}">${esc(k)}</option>`).join('');
  if (prevTheme && themes.includes(prevTheme)) tsel.value = prevTheme;
  const recipes = presets?.recipes || {};
  const rsel = $('hcRecipe');
  const prevRecipe = rsel.value;
  rsel.innerHTML = Object.keys(recipes).map(k => {
    const name = t('hc.recipe.' + k);
    return `<option value="${esc(k)}">${esc(name === 'hc.recipe.' + k ? k : name)}</option>`;
  }).join('');
  if (prevRecipe && Object.prototype.hasOwnProperty.call(recipes, prevRecipe)) rsel.value = prevRecipe;
}
async function loadHcPresets() {
  try { renderHcPresets(await invoke('hc_chart_presets')); }
  catch (e) { $('hcOutput').textContent = await backendError(e); }
}
function parseSeries(text) {
  const out = [];
  String(text || '').split(',').map(s => s.trim()).filter(Boolean).forEach(token => {
    const n = Number(token);
    if (Number.isFinite(n)) { out.push(n); return; }
    const m = token.match(/^(.+?)[:=](-?\d+(?:\.\d+)?)$/);
    if (m) out.push({ name: m[1].trim(), value: Number(m[2]) });
  });
  return out;
}
function hcArgs() {
  const args = {
    type: $('hcChartType').value,
    measure: $('hcMeasure').value.trim(),
    category: $('hcCategory').value.trim(),
    dateTable: $('hcDateTable').value.trim(),
    dateColumn: $('hcDateColumn').value.trim(),
    title: $('hcTitle').value.trim(),
    theme: $('hcTheme').value,
    topN: Number($('hcTopN').value) || 8,
    showLabels: $('hcShowLabels').checked,
    formatString: $('hcFormat').value.trim(),
  };
  const series = parseSeries($('hcSeries').value);
  if (series.length) args.series = series;
  const recipe = $('hcRecipe').value.trim();
  if (recipe) args.recipe = recipe;
  return args;
}
function showHc(text) { lastHc = text; $('hcOutput').textContent = text; }
async function hcBuild(kind) {
  const type = $('hcChartType').value;
  if (!type) { toast(t('hc.noType'), true); return; }
  const args = hcArgs();
  if (kind === 'page' && !args.recipe) args.recipe = Object.keys(lastHcPresets?.recipes || {})[0] || 'overview';
  const cmd = kind === 'dax' ? (HC_BUILDER[type] || HC_BUILDER.bar) : (kind === 'html' ? 'hc_chart_html' : 'hc_add_html_page');
  const name = kind === 'dax' ? chartLabel(type) : t(kind === 'html' ? 'hc.html' : 'hc.page');
  try {
    const r = await invoke(cmd, { args });
    showHc(String(r ?? ''));
    toast(t('hc.done', { name }));
  } catch (e) { showHc(t('hc.error', { msg: await backendError(e) })); }
}
$('btnHcBuild').addEventListener('click', () => hcBuild('dax'));
$('btnHcHtml').addEventListener('click', () => hcBuild('html'));
$('btnHcPage').addEventListener('click', () => hcBuild('page'));

/* ---------------- 旧版结构还原：案例看板 / 关于 / DAX 速查 ---------------- */
// 案例看板已抽到 dashboard.js（tab + iframe 结构），这里只做转发。
async function loadDashboard() {
  if (!window.NexusDashboard) return;
  window.NexusDashboard.mount();
  await window.NexusDashboard.load();
}

// 关于页已抽到 about.js（logo + 简介 + 推广卡 + 二维码卡片），这里只做转发。
async function loadAboutRemote() {
  if (!window.NexusAbout) return;
  await window.NexusAbout.load();
}

// DAX 函数速查已抽到 daxref.js（双栏：分类 + 卡片），这里只做转发。
async function loadDaxRef() {
  if (!window.NexusDaxRef) return;
  await window.NexusDaxRef.load();
}

// 使用帮助已抽到 help_content.js（内容）+ help.js（渲染）。
function loadHelp() {
  if (window.NexusHelpPage) window.NexusHelpPage.load();
}

/* ---------------- 旧版结构还原：左下角 Power BI 连接 ---------------- */
let currentPbiPort = 0;
function setConnStatus(text, cls) {
  const el = $('connStatus');
  if (!el) return;
  el.textContent = text;
  el.className = 'conn-status' + (cls ? ' ' + cls : '');
}
async function scanPorts() {
  const sel = $('portSelect');
  if (!sel) return;
  sel.innerHTML = '';
  try {
    const r = await invoke('scan_ports');
    const list = r?.instances || [];
    if (!list.length) {
      sel.innerHTML = `<option value="0">${esc(t('conn.noinstance'))}</option>`;
      setConnStatus(t('conn.scanned'), '');
      return;
    }
    list.forEach(inst => {
      const opt = document.createElement('option');
      opt.value = String(inst.port);
      opt.textContent = `${inst.name} (${inst.port})`;
      sel.appendChild(opt);
    });
    setConnStatus(t('conn.scanned'), '');
  } catch (e) { setConnStatus(await backendError(e), 'error'); }
}
$('btnScanPorts')?.addEventListener('click', scanPorts);

$('btnConn')?.addEventListener('click', async () => {
  const port = Number($('portSelect')?.value) || 0;
  if (!port) { toast(t('xmla.port.ph'), true); return; }
  $('btnConn').disabled = true;
  setConnStatus(t('conn.connecting'), '');
  try {
    const r = await invoke('xmla_connect', { port });
    currentPbiPort = port;
    xmlaCatalog = r.database || '';
    if ($('xmlaPort')) $('xmlaPort').value = String(port);
    if (xmlaCatalog && $('xmlaCatalogInput') && !$('xmlaCatalogInput').value) $('xmlaCatalogInput').value = xmlaCatalog;
    setConnStatus(t('conn.connected', { db: xmlaCatalog }), 'connected');
    try { await invoke('config_set', { values: { pbi_port: port } }); } catch (_) {}
    toast(t('toast.connected'));
    loadModelView().catch(() => {});
  } catch (e) {
    // 失败：状态栏给一句可读摘要，同时弹「可复制」的详情窗（含日志/环境/建议）。
    const parsed = window.NexusErrorDialog ? window.NexusErrorDialog._unwrap(e) : { raw: String(e?.message || e) };
    setConnStatus(t('conn.failed'), 'error');
    await reportFailure(e, t('err.pbiConnect') + ' · ' + port);
  } finally { $('btnConn').disabled = false; }
});

/* PBIP 项目目录（左下角内联，沿用现有 pbip 加载流程） */
$('btnBrowsePbip')?.addEventListener('click', async () => {
  try {
    const p = await invoke('plugin:dialog|open', { options: { directory: true, multiple: false } });
    if (p) { $('cfgPbipPathInline').value = p; await setPbipInline(p); }
  } catch (e) { toast(String(e?.message || e), true); }
});
$('btnClearPbip')?.addEventListener('click', async () => {
  $('cfgPbipPathInline').value = '';
  await setPbipInline('');
});
async function setPbipInline(path) {
  try { await invoke('config_set', { values: { pbip_path: path } }); } catch (_) {}
  if (path && $('pbipPath')) $('pbipPath').value = path;
}

/* ---------------- 语言切换后重绘动态内容 ---------------- */
window.addEventListener('langchange', () => {
  applyThemeMode();
  goto(currentPage);
  renderMessages();
  renderAttachments();
  loadUsage();
  if (lastBackupList.length) renderBackupList(lastBackupList);
  loadSchedulerStatus();
  loadSyncStatus();
  if (lastWebResults) renderWebResults(lastWebResults);
  if (lastRemote.dashboard) renderRemote();
  if (lastHcPresets) renderHcPresets(lastHcPresets);
  if (lastHc !== null) $('hcOutput').textContent = lastHc;
  if (lastXmlaTree) renderXmlaTree(lastXmlaTree);
  if (lastLibMeta !== null) $('libMetaOutput').textContent = lastLibMeta;
  if (lastProviders.length) renderProviderSelect();
});

/* ---------------- 富文本/补全/快捷键初始化 ---------------- */
window.__daxAC = window.__daxAC || new WeakMap();
function toggleDaxComment(el) {
  if (!el || typeof el.selectionStart !== 'number') return;
  const s = el.selectionStart, e = el.selectionEnd ?? s, v = el.value;
  const ls = v.lastIndexOf('\n', s - 1) + 1;
  let le = v.indexOf('\n', e); if (le < 0) le = v.length;
  const block = v.slice(ls, le), lines = block.split('\n');
  const allCommented = lines.every(l => !l.trim() || /^\s*--/.test(l));
  const next = lines.map(l => {
    if (!l.trim()) return l;
    return allCommented ? l.replace(/^(\s*)--\s?/, '$1') : l.replace(/^(\s*)/, '$1-- ');
  }).join('\n');
  el.value = v.slice(0, ls) + next + v.slice(le);
  el.selectionStart = ls; el.selectionEnd = ls + next.length;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
function initRichFeatures() {
  // 1) 富文本对话渲染器（流式竞态由 startStream 内部处理）
  if (window.ChatRenderer) {
    try {
      ChatRenderer.mount($('chatMessages'));
      ChatRenderer.on('select', ev => { currentConv = ev.detail.id; goto('chat'); loadConvList(); });
      ChatRenderer.on('new', () => { invoke('conv_new', {}).then(r => { if (r?.id) currentConv = r.id; loadConvList(); }).catch(() => {}); });
      ChatRenderer.on('rename', ev => { const title = prompt(t('conv.rename.prompt')); if (title) invoke('conv_rename', { id: ev.detail.id, title }).then(loadConvList).catch(() => {}); });
      ChatRenderer.on('delete', ev => { if (confirm(t('conv.delete.confirm'))) invoke('conv_delete', { id: ev.detail.id }).then(loadConvList).catch(() => {}); });
      ChatRenderer.on('finish', () => loadUsage());
      // 消息编辑 / 版本导航：走 chat_mutations 核心，整体写回记录以保留 siblings
      ChatRenderer.on('edit', async ev => {
        if (!currentConv) return;
        try {
          const rec = await invoke('conv_get', { id: currentConv });
          if (!rec) return;
          const edited = await invoke('chat_edit_message', {
            record: rec, index: ev.detail.index, newContent: ev.detail.content, newAttachments: null
          });
          await invoke('conv_save_record', { id: currentConv, record: edited });
          await openConv(currentConv);
          toast(t('msg.edit.saved') || '已保存');
        } catch (e) { toast(await backendError(e), true); }
      });
      ChatRenderer.on('navigate', async ev => {
        if (!currentConv) return;
        try {
          const rec = await invoke('conv_get', { id: currentConv });
          if (!rec) return;
          const dir = Number(ev.detail.direction) < 0 ? 'prev' : 'next';
          const nav = await invoke('chat_navigate_message', { record: rec, index: ev.detail.index, direction: dir });
          if (nav?.changed) {
            await invoke('conv_save_record', { id: currentConv, record: nav.record });
            await openConv(currentConv);
          } else {
            toast(t('msg.nav.boundary') || '已是第一个/最后一个版本');
          }
        } catch (e) { toast(await backendError(e), true); }
      });
      if (chatMessages.length) ChatRenderer.loadHistory(chatMessages);
    } catch (_) { /* 渲染器不可用时回退纯文本 */ }
  }
  // 3) chat_extras：路径链接 / 每条消息 token 徽章 / 斜杠命令 / 附件
  if (window.NexusChatExtras && typeof NexusChatExtras.attach === 'function') {
    try {
      nexusChatExtras = NexusChatExtras.attach({
        container: $('chatMessages'),
        t: (k, v) => t(k, v),
        getMessages: () => chatMessages,
        getUsage: () => lastTokenInfo,
        onOpenFile: path => invoke('util_open_file', { path }).catch(e => toast(String(e), true)),
        onCommand: (cmd, args) => handleChatExtrasCommand(cmd, args)
      });
      const input = $('chatInput');
      if (input) nexusChatExtras.handleSlashInput(input);
    } catch (_) { /* extras 不可用时不影响主对话 */ }
  }
  // 2) DAX 代码补全（纯本地函数库 + 列值上下文）
  if (window.DaxAutocomplete && typeof DaxAutocomplete.attach === 'function') {
    const opts = {
      getModel: () => lastXmlaTree || { tables: [] },
      onColumnValues: async q => {
        const port = xmlaPort(), catalog = xmlaCatalogNow();
        if (!port || !q?.table || !q?.column) return [];
        try { return await invoke('xmla_column_values', { port, catalog, table: q.table, column: q.column, topN: q.topN || 50 }); }
        catch (_) { return []; }
      },
      highlightExample: true
    };
    ['[data-nx-editor="dax"]', '#daxCode', '#xmlaExpr', '#pbipMeasureExpr', '#prop-expr-edit', '#dax-query-input'].forEach(sel => {
      document.querySelectorAll(sel).forEach(el => {
        try { window.__daxAC.set(el, DaxAutocomplete.attach(el, opts)); } catch (_) {}
      });
    });
  }
  // 模型视图「新增度量值」按钮：就地打开内联表单，不再跳转 PBIP 页
  $('btnNewMeasure')?.addEventListener('click', () => window.NexusModelTabs?.newMeasure?.start());
  // 3) 键盘快捷键（迁移自旧版 model_funcs.js / help.js / chat.js）
  if (window.NexusShortcuts && typeof NexusShortcuts.install === 'function') {
    try {
      NexusShortcuts.install({
        activePage: () => currentPage || (document.querySelector('.content:not([hidden])')?.id || '').replace(/^page-/, ''),
        // 让模型视图的两个 DAX 编辑器也能触发补全 / 查找快捷键
        daxEditorSelector: '[data-nx-editor="dax"], #daxCode, #xmlaExpr, #pbipMeasureExpr, #prop-expr-edit, #nmExpr',
        queryEditorSelector: '[data-nx-editor="query"], #xmlaQuery, #dax-query-input',
        onFind: (el, replaceMode) => window.NexusModelTabs?.find?.open(el, replaceMode),
        onFindNext: (e, backwards) => window.NexusModelTabs?.find?.findNext(backwards),
        onFindClose: () => window.NexusModelTabs?.find?.close(),
        onRunQuery: () => $('btnXmlaRun')?.click(),
        onForceComplete: el => { const c = window.__daxAC.get(el); if (c && typeof c.force === 'function') c.force(); },
        onComment: el => toggleDaxComment(el),
        onSave: (el, ctx) => {
          if (ctx === 'html') $('btnHtmlSave')?.click();
          else if (ctx === 'new-measure') window.NexusModelTabs?.newMeasure?.submit();
          else if (el?.id === 'pbipMeasureExpr') $('btnPbipMeasureSave')?.click();
          else if (el?.id === 'xmlaExpr') $('btnXmlaSave')?.click();
        },
        onHelpSearch: el => { if (el) { el.focus(); return; } goto('help'); $('help-search-input')?.focus(); },
        onNewMeasure: () => window.NexusModelTabs?.newMeasure?.start(),
        onCancel: (e, ctx) => {
          if (ctx === 'model-form') { window.NexusModelTabs?.newMeasure?.close(); return; }
          if (ctx === 'find') { window.NexusModelTabs?.find?.close(); return; }
          if (window.ChatRenderer) ChatRenderer.stop().catch(() => {});
        }
      });
    } catch (_) {}
  }
  refreshMentions();
}

/* ---------------- 启动 ---------------- */
goto('model');
selfCheck();
applyThemeMode();
scanPorts();
renderAttachments();
loadPromptPreview().catch(() => {});
loadPresets().catch(() => {});
initRichFeatures();
