// ==============================================
// 文件: src/dax_cli/gui/js/store.js
// ==============================================

// 全局变量
let currentMode = 0;
let selectedPkgName = null;
let lastSelectedPkgName = null;
let storeDataCache = { 0: null, 1: null }; 
let storePromises = { 0: null, 1: null }; 
let lazyLoadQueue = []; 
let isLazyLoading = false; 
// 每个包当前选中的Version（详情面板 / 预览弹窗 / 安装共用），缺省为最新版
let selectedPkgVersion = {};
// 详情面板Function list的渲染cache（key = Package name|Version），避免重复联网与刷新闪烁
let detailFuncCache = {};

// --- 本地库function名索引（搜索框按function名过滤用，cache 60s） ---
let localFnIndex = null;          // { Package name: [{name, short_name}] }
let localFnIndexTs = 0;           // Last fetched (ms）
let localFnIndexPromise = null;   // Dedup: fetch in progress
const LOCAL_FN_TTL = 60000;       // Cache TTL 60 s

// --- 提前初始化 Modals，防止因 JS 错误导致未定义 ---
let previewModal, editorModal;
try {
    previewModal = new bootstrap.Modal(document.getElementById('previewModal'));
    editorModal = new bootstrap.Modal(document.getElementById('editorModal'));
} catch(e) {
    console.error("Modal init failed:", e);
}

// 辅助：检查 marked 是否加载
function parseMarkdown(text) {
    if (typeof marked !== 'undefined' && marked.parse) {
        return marked.parse(text);
    }
    // 降级处理：直接显示文本，换行转 br
    return text.replace(/\n/g, '<br>');
}

function preloadStoreData() {
    storePromises[0] = appBridge.api.get_store_data(0).then(res => { if (res.success) storeDataCache[0] = res.data; return res; });
    storePromises[1] = appBridge.api.get_store_data(1).then(res => { if (res.success) storeDataCache[1] = res.data; return res; });
}

async function switchStoreMode(mode) {
    currentMode = mode;
    lazyLoadQueue = [];
    isLazyLoading = false;
    
    // UI 重置
    const localBtns = document.getElementById('local-btns');
    if(localBtns) localBtns.classList.toggle('d-none', mode !== 1);

    // 本地库路径配置：仅在「本地库」模式下显示，并回填当前值
    const localPathGroup = document.getElementById('local-path-group');
    if (localPathGroup) {
        localPathGroup.classList.toggle('d-none', mode !== 1);
        if (mode === 1) loadLocalLibPath();
    }
    
    document.getElementById('mode-online').checked = (mode === 0);
    document.getElementById('mode-local').checked = (mode === 1);
    document.getElementById('detail-panel-content').innerHTML = '<div class="text-muted text-center mt-5">Select a package to see details</div>';
    
    selectedPkgName = null;
    lastSelectedPkgName = null;
    updateInstallBtnState();

    const tbody = document.getElementById('pkg-table-body');
    if (!tbody) return;

    // 如果cache有数据
    if (storeDataCache[mode]) {
        renderTable(storeDataCache[mode]);
        if (mode === 0) startLazyLoading(storeDataCache[mode]);
        return;
    }

    tbody.innerHTML = '<tr><td colspan="5" class="text-center p-5 text-muted"><div class="spinner-border text-primary mb-2"></div><br>Loading data...</td></tr>';
    
    let promise = storePromises[mode];
    if (!promise) {
        promise = appBridge.api.get_store_data(mode);
        storePromises[mode] = promise;
    }
    
    try {
        const res = await promise;
        if (res.success) {
            storeDataCache[mode] = res.data;
            renderTable(res.data);
            if (mode === 0) startLazyLoading(res.data);
        } else {
            tbody.innerHTML = `<tr><td colspan="5" class="text-center p-4 text-danger">Load failed: ${res.msg}</td></tr>`;
        }
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="5" class="text-center p-4 text-danger">Request error: ${e}</td></tr>`;
    }
}

function renderTable(data) {
    const tbody = document.getElementById('pkg-table-body');
    if(!tbody) return;
    tbody.innerHTML = '';
    
    const checkAll = document.getElementById('check-all');
    if(checkAll) checkAll.checked = false;
    
    const names = Object.keys(data).sort();
    if (names.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="text-center p-4 text-muted">No matching function packages found</td></tr>';
        return;
    }

    names.forEach((name, index) => {
        const item = data[name];
        const tr = document.createElement('tr');
        tr.dataset.name = name;
        tr.dataset.index = index;
        // 搜索关键词
        tr.dataset.search = (name + (item.tags||[]).join(' ') + (item.authors||'')).toLowerCase();
        
        tr.onclick = (e) => selectRow(name, tr, e);
        
        tr.innerHTML = `
            <td class="text-center">
                <input type="checkbox" class="form-check-input pkg-check" value="${name}" 
                       onclick="handleCheck(event, '${name}')">
            </td>
            <td class="text-truncate fw-medium" title="${name}">${name}</td>
            <td class="text-truncate cell-tags">${renderTags(item.tags)}</td>
            <td><span class="badge bg-secondary bg-opacity-10 text-dark">${item.version}</span></td>
            <td class="text-truncate text-muted small cell-author" title="${item.authors || ''}">${renderAuthor(item.authors)}</td>
            <td class="text-truncate text-muted small cell-updated" title="${item.updated || ''}">${item.updated || '—'}</td>
        `;
        tbody.appendChild(tr);
    });
}

function renderTags(tags) {
    if (!tags || tags.length === 0) return '';
    const tagList = Array.isArray(tags) ? tags : [tags];
    let html = tagList.slice(0, 2).map(t => `<span class="badge bg-light text-secondary border me-1" style="font-weight:normal;">${t}</span>`).join('');
    if (tagList.length > 2) html += `<small class="text-muted">+${tagList.length-2}</small>`;
    return html;
}

function renderAuthor(author) {
    if (!author || author === '...') return '<span class="text-black-50 fst-italic">Loading...</span>';
    return author.length > 15 ? author.substring(0, 15) + '...' : author;
}

// 在线库元数据「待加载」哨兵（Python 版用中文，Rust market 元数据填充前也用同值）
function isPendingMeta(item) {
    if (!item) return false;
    const d = String(item.description || '');
    const a = String(item.authors || '');
    return d === '加载中...' || d === 'Loading...' || !a || a === '...' || a === 'Loading...';
}

function startLazyLoading(data) {
    const names = Object.keys(data).sort();
    lazyLoadQueue = [];
    names.forEach(name => {
        if (isPendingMeta(data[name])) lazyLoadQueue.push(name);
    });
    if (lazyLoadQueue.length > 0 && !isLazyLoading) processLazyLoadQueue();
}

async function processLazyLoadQueue() {
    isLazyLoading = true;
    while (lazyLoadQueue.length > 0) {
        if (currentMode !== 0) break;
        const name = lazyLoadQueue.shift();

        // 再次检查是否需要加载（可能在这期间被手动点开了）
        if (!isPendingMeta(storeDataCache[0][name])) {
            updateRowUI(name);
            continue;
        }
        try {
            const res = await appBridge.api.get_package_detail(name, 0);
            if (res.success && res.meta) {
                storeDataCache[0][name] = { ...storeDataCache[0][name], ...res.meta };
                updateRowUI(name);
            }
        } catch (e) {
            // 忽略错误，继续下一个
        }
        // 稍微延时，避免并发太高卡死
        await new Promise(r => setTimeout(r, 50));
    }
    isLazyLoading = false;
}

function updateRowUI(name) {
    const tr = document.querySelector(`tr[data-name="${name}"]`);
    if (!tr) return;
    
    const item = storeDataCache[currentMode][name];
    
    const tdTags = tr.querySelector('.cell-tags');
    if (tdTags) tdTags.innerHTML = renderTags(item.tags);
    
    const tdAuthor = tr.querySelector('.cell-author');
    if (tdAuthor) {
        tdAuthor.innerHTML = renderAuthor(item.authors);
        tdAuthor.title = item.authors;
    }
    
    // 如果当前正选中这一行，刷新详情面板
    if (selectedPkgName === name) renderDetailPanel(name);
}

function selectRow(name, tr, event) {
    if (event && event.target.type === 'checkbox') return;

    if (event && event.shiftKey && lastSelectedPkgName) {
        // Shift 多选逻辑
        const rows = Array.from(document.querySelectorAll('#pkg-table-body tr'));
        const currentIndex = parseInt(tr.dataset.index);
        const lastTr = document.querySelector(`tr[data-name="${lastSelectedPkgName}"]`);
        const lastIndex = lastTr ? parseInt(lastTr.dataset.index) : currentIndex;
        
        const start = Math.min(currentIndex, lastIndex);
        const end = Math.max(currentIndex, lastIndex);

        for (let i = start; i <= end; i++) {
            const row = rows[i];
            if (row.style.display !== 'none') {
                const cb = row.querySelector('.pkg-check');
                if (cb) cb.checked = true;
                row.classList.add('selected');
            }
        }
        updateInstallBtnState();
    } else {
        // 单选逻辑
        document.querySelectorAll('#pkg-table-body tr').forEach(row => row.classList.remove('selected'));
        tr.classList.add('selected');
        lastSelectedPkgName = name;
    }
    selectedPkgName = name;
    renderDetailPanel(name);
}

function handleCheck(event, name) {
    event.stopPropagation();
    // 这里也可以加上 Shift 多选 Checkbox 的逻辑，与 selectRow 类似
    lastSelectedPkgName = name;
    updateInstallBtnState();
}

// Version号比较（降序用 b-a）。支持 1.0.0 / 0.1.0-beta 等。
function pkgVerCompare(a, b) {
    const pa = (a.split('-')[0].split('.')).map(x => parseInt(x, 10) || 0);
    const pb = (b.split('-')[0].split('.')).map(x => parseInt(x, 10) || 0);
    const na = a.includes('-') ? 0 : 1;
    const nb = b.includes('-') ? 0 : 1;
    for (let i = 0; i < 3; i++) {
        if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
    }
    return na - nb;
}

// 根据条目生成Version选择器（仅在线库多Version时出现，单Version显示静态徽标）
function buildVersionControl(item) {
    const vers = Object.keys(item.versions || {});
    if (vers.length <= 1) {
        const cur = selectedPkgVersion[item.name] || item.version;
        return `<span class="badge bg-secondary"><i class="bi bi-git"></i> v${cur}</span>`;
    }
    const sorted = vers.slice().sort((a, b) => pkgVerCompare(b, a));
    const cur = selectedPkgVersion[item.name] || item.version;
    const opts = sorted.map(v =>
        `<option value="${v}" ${v === cur ? 'selected' : ''}>v${v}${v === item.version ? ' (latest)' : ''}</option>`
    ).join('');
    return `<label class="small text-muted me-1 mb-0">Version</label>
        <select class="form-select form-select-sm d-inline-block w-auto align-middle"
            onchange="onDetailVersionChange('${item.name}', this.value)">${opts}</select>`;
}

function renderDetailPanel(name) {
    const data = storeDataCache[currentMode];
    const item = data[name];
    if (!(name in selectedPkgVersion)) selectedPkgVersion[name] = item.version;

    let tagsHtml = '';
    if (item.tags && Array.isArray(item.tags)) {
        tagsHtml = item.tags.map(t => `<span class="badge bg-secondary me-1">${t}</span>`).join('');
    }

    const descHtml = parseMarkdown(item.description || "No description");
    const cur = selectedPkgVersion[name] || item.version;

    // Function list区域：命中cache则直接渲染，否则先放占位、随后异步拉取
    const fnKey = name + '|' + cur;
    let fnSection;
    if (detailFuncCache[fnKey]) {
        fnSection = `<div id="detail-functions" class="fn-container">${detailFuncCache[fnKey]}</div>`;
    } else {
        fnSection = `<div id="detail-functions" class="fn-container"><div class="fn-loading text-muted small"><span class="spinner-border spinner-border-sm"></span> Loading function list...</div></div>`;
    }

    const html = `
        <h5 class="text-primary mb-2">${item.name}</h5>
        <div class="mb-3 text-muted small d-flex align-items-center flex-wrap gap-2">
            <span><i class="bi bi-person"></i> ${item.authors || '...'}</span>
            <span class="mx-1">|</span>
            ${buildVersionControl(item)}
            ${item.updated ? `<span class="mx-1">|</span><span title="Local file last modified"><i class="bi bi-clock"></i> ${item.updated}</span>` : ''}
        </div>
        ${currentMode === 1 ? `
        <div class="mb-3 d-flex gap-2 flex-wrap">
            <button class="btn btn-sm btn-outline-secondary" onclick="exportLocalPackage('${item.name.replace(/'/g, "\\'")}')" title="Export this package as a .daxlib file to copy to others or import on another machine"><i class="bi bi-box-arrow-up"></i> Export .daxlib</button>
            <button class="btn btn-sm btn-outline-secondary" onclick="openPkgMeta('${item.name.replace(/'/g, "\\'")}')" title="Edit version / description / author / tags"><i class="bi bi-info-circle"></i> Package info</button>
        </div>` : ''}
        <div class="mb-3">${tagsHtml}</div>
        <hr class="text-secondary opacity-25">
        <div class="markdown-content">${descHtml}</div>
        ${fnSection}
    `;
    const detailPanel = document.getElementById('detail-panel-content');
    if (detailPanel) detailPanel.innerHTML = html;

    // cache未命中时才触发拉取（已命中则上面已直接渲染）
    if (!detailFuncCache[fnKey]) {
        loadDetailFunctions(name, cur);
    }
}

// 详情面板Function list：拉取包详情（含代码），解析出function并渲染折叠卡
async function loadDetailFunctions(name, version) {
    const container = document.getElementById('detail-functions');
    if (!container) return;
    const fnKey = name + '|' + version;
    if (detailFuncCache[fnKey]) {
        container.innerHTML = detailFuncCache[fnKey];
        return;
    }
    try {
        const res = await appBridge.api.get_package_detail(name, currentMode, version);
        if (!container.isConnected) return;  // The panel was replaced by a newer selection/Versionreplace
        if (!res || !res.success || !Array.isArray(res.functions)) {
            container.innerHTML = '<div class="fn-loading text-muted small">No function info available</div>';
            return;
        }
        const html = renderFunctionCards(res.functions, { pkg: name, editable: currentMode === 1 });
        detailFuncCache[fnKey] = html;
        container.innerHTML = html;
    } catch (e) {
        if (!container.isConnected) return;
        container.innerHTML = '<div class="fn-loading text-muted small">Function listLoad failed</div>';
    }
}

// 把解析出的Function list渲染成折叠卡 HTML（本地库模式下每张卡带「编辑/删除」）
function renderFunctionCards(funcs, opts) {
    opts = opts || {};
    const pkg = opts.pkg || '';
    const editable = !!opts.editable && !!pkg;
    if (!funcs.length) {
        return '<div class="fn-loading text-muted small">This package contains no parseable functions</div>';
    }
    const cards = funcs.map(f => {
        const doc = f.doc ? `<div class="fn-doc">${parseMarkdown(f.doc)}</div>` : '';
        // 库function /// 注释里内嵌的样例 HTML：与 HTML Content 视觉对象同款沙箱
        // （allow-scripts，不给 allow-same-origin），脚本画图也能正常渲染。
        const preview = f.preview_html ? `
                <div class="fn-preview">
                    <div class="fn-preview-bar">
                        <span class="fn-preview-label"><i class="bi bi-eye"></i> Preview</span>
                        <button type="button" class="fn-preview-zoom" title="Enlarge preview"
                            onclick="event.stopPropagation();openFnPreviewZoom(this)"><i class="bi bi-arrows-angle-expand"></i> Enlarge</button>
                    </div>
                    <iframe class="fn-preview-frame" sandbox="allow-scripts"
                        srcdoc="${escapeHtml(f.preview_html)}" loading="lazy"></iframe>
                </div>` : '';
        const sigPreview = (f.signature || '').slice(0, 64);
        const actions = editable ? `
                <span class="fn-actions">
                    <button type="button" class="btn btn-sm btn-link p-0" title="Edit this function"
                        data-pkg="${escapeHtml(pkg)}" data-fn="${escapeHtml(f.name)}"
                        onclick="event.stopPropagation();editLocalFunction(this)"><i class="bi bi-pencil-square"></i></button>
                    <button type="button" class="btn btn-sm btn-link p-0 text-danger" title="Delete this function"
                        data-pkg="${escapeHtml(pkg)}" data-fn="${escapeHtml(f.name)}"
                        onclick="event.stopPropagation();deleteLocalFunction(this)"><i class="bi bi-trash"></i></button>
                </span>` : '';
        return `
        <div class="fn-card">
            <div class="fn-card-header" onclick="toggleFnCard(this)">
                <span class="fn-caret"><i class="bi bi-chevron-right"></i></span>
                <span class="fn-name">${escapeHtml(f.name)}</span>
                <span class="fn-sig-inline">${escapeHtml(sigPreview)}</span>${actions}
            </div>
            <div class="fn-card-body d-none">
                ${doc}
                ${preview}
                <pre class="fn-code"><code>${escapeHtml(f.body)}</code></pre>
            </div>
        </div>`;
    }).join('');
    return `<div class="fn-section-title">Functions <span class="badge bg-secondary">${funcs.length}</span></div>
            <div class="fn-list">${cards}</div>`;
}

// Enlarge预览：把卡片 iframe 的 srcdoc 原样搬进 modal 的大 iframe。
// 沙箱保持 allow-scripts（与 HTML Content 视觉对象一致），不给 allow-same-origin。
function openFnPreviewZoom(btn) {
    const wrap = btn.closest('.fn-preview');
    const frame = wrap && wrap.querySelector('.fn-preview-frame');
    if (!frame) return;
    const html = frame.getAttribute('srcdoc') || '';
    let modalEl = document.getElementById('fnPreviewZoomModal');
    if (!modalEl) {
        modalEl = document.createElement('div');
        modalEl.className = 'modal fade';
        modalEl.id = 'fnPreviewZoomModal';
        modalEl.tabIndex = -1;
        modalEl.innerHTML =
            '<div class="modal-dialog modal-xl modal-dialog-centered">' +
            '<div class="modal-content">' +
            '<div class="modal-header"><h5 class="modal-title"><i class="bi bi-eye"></i> Function preview</h5>' +
            '<button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>' +
            '<div class="modal-body p-0"></div></div></div>';
        document.body.appendChild(modalEl);
    }
    const body = modalEl.querySelector('.modal-body');
    body.innerHTML = '';
    const big = document.createElement('iframe');
    big.className = 'fn-preview-frame fn-preview-frame--zoom';
    big.setAttribute('sandbox', 'allow-scripts');
    big.setAttribute('srcdoc', html);
    body.appendChild(big);
    if (window.bootstrap) bootstrap.Modal.getOrCreateInstance(modalEl).show();
}

// 折叠卡点击展开/收起
function toggleFnCard(header) {
    const body = header.nextElementSibling;
    if (!body) return;
    const caret = header.querySelector('.fn-caret i');
    if (body.classList.contains('d-none')) {
        body.classList.remove('d-none');
        if (caret) caret.className = 'bi bi-chevron-down';
    } else {
        body.classList.add('d-none');
        if (caret) caret.className = 'bi bi-chevron-right';
    }
}

// 详情面板切换Version：在线库按需拉取该Version元信息并刷新面板
async function onDetailVersionChange(name, value) {
    selectedPkgVersion[name] = value;
    if (currentMode !== 0) {
        renderDetailPanel(name);
        return;
    }
    try {
        const res = await appBridge.api.get_package_detail(name, currentMode, value);
        if (res && res.success && res.meta) {
            // 注意：不要把条目的 version 覆盖成所选旧Version，否则「最新」标记会跟着
            // 跑到旧Version上。selectedPkgVersion[name] 已记录当前所选Version。
            const merged = Object.assign({}, storeDataCache[0][name], res.meta);
            merged.version = storeDataCache[0][name].version;  // Keep the latest-version badge
            storeDataCache[0][name] = merged;
            renderDetailPanel(name);
        }
    } catch (e) {
        // 忽略，保持当前显示
    }
}

function updateInstallBtnState() {
    const checks = document.querySelectorAll('.pkg-check:checked');
    const btn = document.getElementById('btn-batch-install');
    if(btn) {
        const label = window.nexusT ? window.nexusT('Install selected') : 'Install selected';
        btn.innerHTML = `<i class="bi bi-download"></i> ${label}${checks.length > 0 ? ' (' + checks.length + ')' : ''}`;
    }
}

function toggleSelectAll(source) {
    document.querySelectorAll('.pkg-check').forEach(cb => {
        if (cb.closest('tr').style.display !== 'none') cb.checked = source.checked;
    });
    updateInstallBtnState();
}

// 拉取并cache本地库function名索引：{ Package name: [{name, short_name}] }
async function ensureLocalFnIndex(force) {
    const now = Date.now();
    if (!force && localFnIndex && (now - localFnIndexTs) < LOCAL_FN_TTL) return localFnIndex;
    if (!force && localFnIndexPromise) return localFnIndexPromise;
    const task = (async () => {
        let idx = localFnIndex || {};
        try {
            const res = await appBridge.api.get_library_functions('local');
            if (res && res.success && Array.isArray(res.functions)) {
                idx = {};
                res.functions.forEach(function (f) {
                    if (!f || !f.package) return;
                    const pkg = f.package;
                    if (!idx[pkg]) idx[pkg] = [];
                    idx[pkg].push({ name: f.name || '', short_name: f.short_name || '' });
                });
            }
        } catch (e) {
            // 拉取失败时保持旧cache（若有），并刷新时间戳避免频繁重试
        }
        localFnIndex = idx;
        localFnIndexTs = Date.now();
        return localFnIndex;
    })();
    localFnIndexPromise = task;
    try {
        return await task;
    } finally {
        if (localFnIndexPromise === task) localFnIndexPromise = null;
    }
}

// 清空function名索引cache（本地库内容变化后调用）
function invalidateLocalFnIndex() {
    localFnIndex = null;
    localFnIndexTs = 0;
    localFnIndexPromise = null;
}

async function filterStore() {
    const input = document.getElementById('search-input');
    if (!input) return;
    const term = (input.value || '').toLowerCase().trim();

    const rows = Array.from(document.querySelectorAll('#pkg-table-body tr'));

    // 基础匹配：Package name / Tags / Author（沿用原逻辑）
    const baseHit = rows.map(function (tr) {
        const s = tr.dataset.search || '';
        return term === '' || s.indexOf(term) >= 0;
    });

    // 本地库模式：基础未命中的行，再看包内function名（大小写不敏感）
    let fnIndex = null;
    if (currentMode === 1 && term !== '') {
        fnIndex = await ensureLocalFnIndex();
    }

    rows.forEach(function (tr, i) {
        let visible = baseHit[i];
        const tagsCell = tr.querySelector('.cell-tags');
        // 清掉上一轮可能追加的function命中 badge
        if (tagsCell) {
            Array.prototype.forEach.call(tagsCell.querySelectorAll('.fn-hit-badge'), function (el) {
                if (el.parentNode) el.parentNode.removeChild(el);
            });
        }
        if (!visible && fnIndex && term !== '') {
            const pkg = tr.dataset.name;
            const fns = fnIndex[pkg] || [];
            const hits = fns.filter(function (f) {
                const n = (f.name || '').toLowerCase();
                const sn = (f.short_name || '').toLowerCase();
                return n.indexOf(term) >= 0 || sn.indexOf(term) >= 0;
            });
            if (hits.length) {
                visible = true;
                if (tagsCell) {
                    const names = hits.slice(0, 3).map(function (f) { return f.name || f.short_name; });
                    const badge = document.createElement('span');
                    badge.className = 'badge bg-primary bg-opacity-10 text-primary fn-hit-badge ms-1';
                    badge.title = 'Matching functions: ' + names.join('、');
                    badge.textContent = 'function';
                    tagsCell.appendChild(badge);
                }
            }
        }
        tr.style.display = visible ? '' : 'none';
    });
}

async function forceRefreshStore() {
    // 清空内存与cache，强制联网刷新；按内容签名判断是否有更新，仅确有变化才覆盖
    storeDataCache[currentMode] = null;
    storePromises[currentMode] = null;

    const btn = document.querySelector('button[title="Force refresh"]');
    const origin = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>';
    }
    try {
        const res = await appBridge.api.get_store_data(currentMode, true);
        if (res.success) {
            storeDataCache[currentMode] = res.data;
            storePromises[currentMode] = null;
            renderTable(res.data);
            invalidateLocalFnIndex();  // Local library functions may have changed; clearing the function-name index
            if (currentMode === 0) startLazyLoading(res.data);
            const status = res.updated === true ? (res.msg || "Updated")
                        : res.updated === false ? (res.msg || "Up to date")
                        : (res.msg || "Refreshed");
            toast(status);
        } else {
            toast("Refresh failed: " + res.msg);
        }
    } catch (e) {
        toast("Refresh error: " + e);
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = origin;
        }
    }
}

// --- 本地库路径配置（属于function市场配置） ---
async function loadLocalLibPath() {
    const input = document.getElementById('cfg-localpath');
    if (!input) return;
    try {
        const c = await appBridge.api.get_config();
        input.value = (c && c.local_lib_path) || '';
    } catch (e) {
        console.warn('Failed to load local library path: ', e);
    }
}

async function saveLocalLibPath() {
    const input = document.getElementById('cfg-localpath');
    if (!input) return;
    const val = (input.value || '').trim();
    await appBridge.api.save_config('local_lib_path', val);
    // 清空本地库cache，使新路径立即生效
    storeDataCache[1] = null;
    storePromises[1] = null;
    if (currentMode === 1) switchStoreMode(1);
    toast('Local library path saved');
}

// --- Button Actions ---

async function previewSelected() {
    if (!selectedPkgName) return alert("Select a package first");
    const name = selectedPkgName;
    const item = storeDataCache[currentMode][name];
    const cur = selectedPkgVersion[name] || item.version;

    const titleEl = document.getElementById('previewTitle');
    const verSel = document.getElementById('previewVersionSelect');

    if (titleEl) titleEl.innerText = name;

    // Version下拉（仅在线库多Version时出现）
    if (verSel) {
        const vers = Object.keys(item.versions || {}).sort((a, b) => pkgVerCompare(b, a));
        if (vers.length > 1) {
            verSel.classList.remove('d-none');
            verSel.innerHTML = vers.map(v =>
                `<option value="${v}" ${v === cur ? 'selected' : ''}>v${v}${v === item.version ? ' (latest)' : ''}</option>`
            ).join('');
            verSel.onchange = () => {
                selectedPkgVersion[name] = verSel.value;
                loadPreview(name, verSel.value);
            };
        } else {
            verSel.classList.add('d-none');
            verSel.innerHTML = '';
        }
    }

    if (previewModal) previewModal.show();
    await loadPreview(name, cur);
}

async function loadPreview(name, version) {
    const descEl = document.getElementById('previewDesc');
    const codeEl = document.getElementById('previewCode');
    const metaEl = document.getElementById('previewMeta');

    if (descEl) descEl.innerHTML = '<div class="spinner-border spinner-border-sm"></div> Loading...';
    if (codeEl) codeEl.innerText = "Loading...";

    try {
        const res = await appBridge.api.get_package_detail(name, currentMode, version);
        if (res.success) {
            if (metaEl) metaEl.innerText = `Author: ${res.meta.authors}  |  v${res.version || version}`;
            if (descEl) descEl.innerHTML = parseMarkdown(res.meta.description || "No description");
            if (codeEl) codeEl.innerText = res.code || "// No Code";
        } else {
            if (descEl) descEl.innerText = "Load Failed: " + res.msg;
        }
    } catch (e) {
        if (descEl) descEl.innerText = "Load Failed: " + e;
    }
}

// 安装当前选中包的指定Version（来自预览弹窗的「安装此Version」）
async function installSelectedVersion() {
    if (!selectedPkgName) return alert("Select a package first");
    const name = selectedPkgName;
    const item = (storeDataCache[currentMode] || {})[name] || {};
    const version = selectedPkgVersion[name] || item.version;
    const btn = document.getElementById('btn-install-version');
    const origin = btn ? btn.innerHTML : "Install this version";
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Installing...';
    }
    try {
        const res = await appBridge.api.install_package(name, currentMode, version);
        if (res.success) {
            toast(`Installed ${name} @ v${version}`);
        } else {
            if (res.fix_code) showCopyableError(res.msg, res.fix_code);
            else alert(res.msg);
        }
    } catch (e) {
        alert("Call failed: " + e);
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = origin;
        }
    }
}

function copyCodeFromPreview() {
    const codeEl = document.getElementById('previewCode');
    if(codeEl) {
        navigator.clipboard.writeText(codeEl.innerText).then(() => toast("Copied"));
    }
}

async function batchInstall() {
    const checks = document.querySelectorAll('.pkg-check:checked');
    let names = Array.from(checks).map(c => c.value);
    
    if (names.length === 0 && selectedPkgName) names = [selectedPkgName];
    
    if (names.length === 0) return alert("Select the packages to install first");
    
    const btn = document.getElementById('btn-batch-install');
    const origin = btn ? btn.innerHTML : "Install";
    
    if(btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Installing...';
    }
    
    try {
        const res = await appBridge.api.install_batch(names, currentMode);
        
        if (res.success) {
            window.nexusToast(res.msg || (window.nexusT ? window.nexusT('Installed') : 'Installed'));
        } else {
            // 关键修改：检查是否包含 fix_code
            if (res.fix_code) {
                showCopyableError(res.msg, res.fix_code);
            } else {
                window.nexusAlert(res.msg || 'Install failed', 'Install failed');
            }
        }
    } catch (e) {
        window.nexusAlert("Call failed: " + e, 'Install failed');
    } finally {
        if(btn) {
            btn.disabled = false;
            btn.innerHTML = origin;
        }
    }
}

// --- 新增：显示可复制错误的逻辑 ---
let copyableErrorModal; // cache Modal instance

function showCopyableError(msg, code) {
    if (!copyableErrorModal) {
        copyableErrorModal = new bootstrap.Modal(document.getElementById('copyableErrorModal'));
    }
    document.getElementById('copyableErrorMsg').innerText = msg;
    document.getElementById('copyableErrorCode').value = code;
    copyableErrorModal.show();
}

function copyErrorFixCode() {
    const codeEl = document.getElementById('copyableErrorCode');
    codeEl.select();
    document.execCommand('copy'); // A copy method with better compatibility
    
    // 或者使用 navigator.clipboard (在某些 webview 环境可能受限)
    // navigator.clipboard.writeText(codeEl.value);
    
    const btn = event.target; // Get the clicked button
    const originalHTML = btn.innerHTML;
    btn.innerHTML = '<i class="bi bi-check"></i> Copied';
    btn.classList.replace('btn-primary', 'btn-success');
    
    setTimeout(() => {
        btn.innerHTML = originalHTML;
        btn.classList.replace('btn-success', 'btn-primary');
    }, 2000);
}
// 本地库编辑器
async function openEditor(pkgName) {
    const titleEl = document.getElementById('editorTitle');
    const nameInput = document.getElementById('edit-name');
    const authorInput = document.getElementById('edit-author');
    const tagsInput = document.getElementById('edit-tags');
    const descInput = document.getElementById('edit-desc');
    const codeInput = document.getElementById('edit-code');

    if (pkgName) {
        // 编辑模式：先获取旧数据
        const res = await appBridge.api.get_package_detail(pkgName, 1);
        if (!res.success) return alert(res.msg);
        const meta = res.meta;
        
        if(titleEl) titleEl.innerText = "Edit: " + pkgName;
        if(nameInput) { nameInput.value = meta.name; nameInput.disabled = true; }
        if(authorInput) authorInput.value = meta.authors;
        if(tagsInput) tagsInput.value = (Array.isArray(meta.tags) ? meta.tags : [meta.tags]).join(', ');
        if(descInput) descInput.value = meta.description;
        if(codeInput) codeInput.value = res.code;
    } else {
        // 新增模式
        if(titleEl) titleEl.innerText = "Add";
        if(nameInput) { nameInput.value = ""; nameInput.disabled = false; }
        if(authorInput) authorInput.value = "User";
        if(tagsInput) tagsInput.value = "Local";
        if(descInput) descInput.value = "";
        if(codeInput) codeInput.value = "";
    }
    if(editorModal) editorModal.show();
}

async function savePackage() {
    const nameInput = document.getElementById('edit-name');
    if(!nameInput) return;
    
    const name = nameInput.value.trim();
    if (!name) return alert("Name is required");
    
    const data = {
        name: name,
        author: document.getElementById('edit-author').value,
        tags: document.getElementById('edit-tags').value,
        desc: document.getElementById('edit-desc').value,
        code: document.getElementById('edit-code').value
    };
    
    const res = await appBridge.api.save_local(data.name, data.desc, data.author, data.code, data.tags);
    
    if (res.success) {
        if(editorModal) editorModal.hide();
        forceRefreshStore();
        toast("Saved");
    } else {
        alert(res.msg);
    }
}

async function deleteLocal() {
    if (!selectedPkgName) return;
    if (!await nexusConfirm("Confirm delete?", "Delete")) return;
    const res = await appBridge.api.delete_local(selectedPkgName);
    if (res.success) {
        forceRefreshStore();
        toast("Deleted");
    } else {
        alert(res.msg);
    }
}
// --- 本地库：function级编辑（单个function的新增/修改/删除） ---
let fnEditorModal = null;
let fnEditorPkg = null;

function ensureFnEditorModal() {
    if (!fnEditorModal) {
        const el = document.getElementById('fnEditorModal');
        if (el) fnEditorModal = new bootstrap.Modal(el);
    }
    return fnEditorModal;
}

function showFnErrors(errors, boxId) {
    const box = document.getElementById(boxId || 'fn-edit-errors');
    if (!box) return;
    if (!errors || !errors.length) {
        box.classList.add('d-none');
        box.innerHTML = '';
        return;
    }
    box.innerHTML = '<div class="fw-semibold mb-1"><i class="bi bi-exclamation-triangle"></i> Validation failed</div>'
        + '<ul class="mb-0 ps-3">' + errors.map(function (e) { return '<li>' + escapeHtml(e) + '</li>'; }).join('') + '</ul>';
    box.classList.remove('d-none');
}

function refreshDetailAfterFnChange(pkg) {
    detailFuncCache = {};
    invalidateLocalFnIndex();  // The function-name search index is invalidated after functions change
    // cache可能刚被清空（例如导入后还没重新拉列table），此时直接跳过重绘，避免读 null 报错
    const data = storeDataCache[currentMode] || {};
    if (currentMode === 1 && pkg && data[pkg]) renderDetailPanel(pkg);
}

async function editLocalFunction(btn) {
    const pkg = btn.dataset.pkg;
    const fn = btn.dataset.fn;
    try {
        const res = await appBridge.api.get_local_function_code(pkg, fn);
        if (!res || !res.success) return alert((res && res.msg) || 'Failed to read functions');
        fnEditorPkg = pkg;
        const titleEl = document.getElementById('fnEditorTitle');
        const subEl = document.getElementById('fn-editor-sub');
        const nameEl = document.getElementById('fn-edit-name');
        const codeEl = document.getElementById('fn-edit-code');
        if (titleEl) titleEl.innerText = 'Edit function';
        if (subEl) subEl.innerText = 'Package: ' + pkg + ' (local library)';
        if (nameEl) nameEl.value = fn;
        if (codeEl) codeEl.value = res.code || '';
        showFnErrors([]);
        const m = ensureFnEditorModal();
        if (m) m.show();
    } catch (e) {
        alert('Call failed: ' + e);
    }
}

async function validateFunctionDraft(silent) {
    return validateFunctionDraftIn('fn-edit-code', 'fn-edit-errors', silent);
}

async function validateFunctionDraftIn(codeId, errId, silent) {
    const codeEl = document.getElementById(codeId || 'fn-edit-code');
    if (!codeEl) return false;
    try {
        const res = await appBridge.api.validate_local_function(codeEl.value);
        const errors = (res && res.errors) || [];
        showFnErrors(errors, errId);
        if (!errors.length) {
            if (!silent) toast('Validation passed');
            return true;
        }
        return false;
    } catch (e) {
        showFnErrors([String(e)], errId);
        return false;
    }
}

async function saveFunctionEdit() {
    const codeEl = document.getElementById('fn-edit-code');
    if (!codeEl) return;
    const ok = await validateFunctionDraft(true);
    if (!ok) return;
    const btn = document.getElementById('fn-edit-save');
    const origin = btn ? btn.innerHTML : 'Save';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Saving...';
    }
    try {
        const res = await appBridge.api.save_local_function(fnEditorPkg, codeEl.value);
        if (res && res.success) {
            const m = ensureFnEditorModal();
            if (m) m.hide();
            refreshDetailAfterFnChange(fnEditorPkg);
            toast(res.action === 'updated' ? 'Function updated' : 'Function saved');
            showFnDupeWarnings(res);
        } else {
            showFnErrors((res && res.errors) || [(res && res.msg) || 'Save failed']);
        }
    } catch (e) {
        showFnErrors(['Call failed: ' + e]);
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = origin;
        }
    }
}

async function deleteLocalFunction(btn) {
    const pkg = btn.dataset.pkg;
    const fn = btn.dataset.fn;
    if (!await nexusConfirm('Confirm deleting function ' + fn + '? This cannot be undone.', 'Delete')) return;
    try {
        const res = await appBridge.api.delete_local_function(pkg, fn);
        if (!res || !res.success) return alert((res && res.msg) || 'Delete failed');
        refreshDetailAfterFnChange(pkg);
        toast('Deleted function ' + fn);
    } catch (e) {
        alert('Call failed: ' + e);
    }
}

// --- 本地库：把当前度量值封装成可复用库function ---
let fnFromMeasureModal = null;
let fmSourceMeasure = null;

// 把 DAX 字符串字面量内容replace成 x（保留引号与长度），便于安全地做括号/引用扫描
function _maskDaxStrings(s) {
    let out = '';
    let inStr = false;
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (inStr) {
            if (ch === '"') {
                if (s[i + 1] === '"') { out += 'xx'; i++; continue; }
                inStr = false; out += '"';
            } else {
                out += 'x';
            }
        } else if (ch === '"') {
            inStr = true; out += '"';
        } else {
            out += ch;
        }
    }
    return out;
}

function _daxRefs(expr) {
    const masked = _maskDaxStrings(String(expr || ''));
    const bare = [];
    const qualified = [];
    const reBare = /\[([^\[\]]+)\]/g;
    let m;
    while ((m = reBare.exec(masked))) {
        const start = m.index;
        const before = masked.slice(0, start);
        // 紧邻 'Table' / Table / Model.Table 之类的限定符 → 列引用，UDF 里不能直接引用
        if (/(?:'(?:[^']|'')*'|[A-Za-z_][A-Za-z0-9_\.]*)$/.test(before)) {
            if (qualified.indexOf(m[1]) < 0) qualified.push(m[1]);
            continue;
        }
        bare.push({ name: m[1], start: start, end: start + m[0].length });
    }
    return { bare: bare, qualified: qualified };
}

function _paramNameFor(name, used) {
    let base = String(name || '').replace(/[^0-9A-Za-z_]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
    if (!base) base = 'p';
    if (/^[0-9]/.test(base)) base = 'p_' + base;
    let candidate = 'p_' + base;
    let i = 2;
    while (used[candidate.toLowerCase()]) {
        candidate = 'p_' + base + '_' + i;
        i++;
    }
    used[candidate.toLowerCase()] = true;
    return candidate;
}

// 生成function草稿：裸引用 [X] → 参数 p_X : MEASUREREF，'table'[列] 保留并提示
function buildFunctionDraft(measureName, expr, opts) {
    opts = opts || {};
    const prefix = opts.pkgPrefix || 'MyLib';
    const rawName = String(measureName || 'Measure').trim() || 'Measure';
    const body = String(expr || '').replace(/\r\n/g, '\n').trim();
    const fnName = rawName.indexOf('.') >= 0 ? rawName : prefix + '.' + rawName.replace(/\s+/g, '');
    if (!body) return { code: '', params: [], skipped: [], error: 'This measure has no DAX expression to wrap' };

    const refs = _daxRefs(body);
    const used = {};
    const params = [];
    const repl = [];
    const seen = {};
    refs.bare.forEach(function (r) {
        const k = r.name.toLowerCase();
        let p = seen[k];
        if (!p) {
            p = _paramNameFor(r.name, used);
            seen[k] = p;
            params.push({ name: p, ref: r.name });
        }
        repl.push({ start: r.start, end: r.end, param: p });
    });

    let out = body;
    repl.sort(function (a, b) { return b.start - a.start; }).forEach(function (x) {
        out = out.slice(0, x.start) + x.param + out.slice(x.end);
    });

    const docLines = ['/// Reusable function wrapping the measure ' + rawName + '.'];
    params.forEach(function (p) {
        docLines.push('/// @param {MEASUREREF} ' + p.name + ' - column references from the original expression [' + p.ref + ']');
    });
    const sig = params.length
        ? '(' + params.map(function (p) { return p.name + ' : MEASUREREF'; }).join(', ') + ') =>'
        : '() =>';
    const bodyLines = out.split('\n').map(function (ln) { return '        ' + ln; });
    const code = docLines.join('\n') + '\nfunction \'' + fnName + '\' =\n    ' + sig + '\n' + bodyLines.join('\n');
    return { code: code, params: params, skipped: refs.qualified, name: fnName };
}

function ensureFnFromMeasureModal() {
    if (!fnFromMeasureModal) {
        const el = document.getElementById('fnFromMeasureModal');
        if (el) fnFromMeasureModal = new bootstrap.Modal(el);
    }
    return fnFromMeasureModal;
}

function _fillFnFromMeasureHint(draft) {
    const box = document.getElementById('fm-hint');
    if (!box) return;
    const parts = [];
    if (draft.params.length) {
        parts.push('Converted ' + draft.params.length + ' measure reference(s) converted to parameters:'
            + draft.params.map(function (p) { return p.name + ' ← [' + p.ref + ']'; }).join('、')
            + '。Pass the corresponding measures in when calling this function.');
    } else {
        parts.push('No measure references were detected to convert into parameters; the function is parameterless for now and you can edit its parameter list directly.');
    }
    if (draft.skipped.length) {
        parts.push('Also ' + draft.skipped.length + ' column reference(s) (\'table\'[columns]: ' + draft.skipped.join('、')
            + '）not auto-converted to parameters —— library functions cannot reference model columns directly; turn them into parameters or constants.');
    }
    box.innerHTML = parts.map(function (t) { return '<div>' + escapeHtml(t) + '</div>'; }).join('');
}

async function _fillFnFromMeasurePackages() {
    const list = document.getElementById('fm-pkg-list');
    if (!list || !window.appBridge || !appBridge.api.get_store_data) return;
    try {
        const res = await appBridge.api.get_store_data(1);
        const data = (res && res.success && res.data) || {};
        list.innerHTML = Object.keys(data).map(function (k) {
            return '<option value="' + escapeHtml(k) + '"></option>';
        }).join('');
    } catch (e) { /* 忽略：没有本地库也可以新建包 */ }
}

function openSaveAsFunction(node) {
    const target = node || window.__activeModelNode;
    if (!target || target.type !== 'measure') {
        alert('Select a measure in the model view on the left first, then click Save as library function.');
        return;
    }
    const expr = target.expression || target.expr || '';
    if (!expr) {
        alert('measure ' + target.name + ' has no DAX expression yet. Wait for the model to load and retry.');
        return;
    }
    fmSourceMeasure = { name: target.name, expression: expr };
    let lastPkg = 'My Components';
    try { lastPkg = localStorage.getItem('nexus_local_pkg') || lastPkg; } catch (e) { /* ignore */ }
    const pkgEl = document.getElementById('fm-pkg');
    const codeEl = document.getElementById('fm-code');
    const nameEl = document.getElementById('fm-name');
    if (pkgEl) pkgEl.value = lastPkg;
    const draft = buildFunctionDraft(target.name, expr, { pkgPrefix: 'MyLib' });
    if (codeEl) codeEl.value = draft.code || '';
    if (nameEl) nameEl.value = draft.name || '';
    _fillFnFromMeasureHint(draft);
    showFnErrors([], 'fm-errors');
    _fillFnFromMeasurePackages();
    const m = ensureFnFromMeasureModal();
    if (m) m.show();
}

function rebuildFunctionDraft() {
    if (!fmSourceMeasure) return;
    const codeEl = document.getElementById('fm-code');
    const nameEl = document.getElementById('fm-name');
    const draft = buildFunctionDraft(fmSourceMeasure.name, fmSourceMeasure.expression, { pkgPrefix: 'MyLib' });
    if (codeEl) codeEl.value = draft.code || '';
    if (nameEl) nameEl.value = draft.name || '';
    _fillFnFromMeasureHint(draft);
    showFnErrors([], 'fm-errors');
}

async function saveMeasureAsFunction() {
    const pkgEl = document.getElementById('fm-pkg');
    const codeEl = document.getElementById('fm-code');
    const pkg = (pkgEl ? pkgEl.value : '').trim();
    if (!pkg) { showFnErrors(['Enter a package name first (it will be created automatically if missing)'], 'fm-errors'); return; }
    if (!codeEl) return;
    const ok = await validateFunctionDraftIn('fm-code', 'fm-errors', true);
    if (!ok) return;
    const btn = document.getElementById('fm-save');
    const origin = btn ? btn.innerHTML : 'Save to local library';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Saving...';
    }
    try {
        const res = await appBridge.api.save_local_function(pkg, codeEl.value);
        if (res && res.success) {
            try { localStorage.setItem('nexus_local_pkg', pkg); } catch (e) { /* ignore */ }
            const m = ensureFnFromMeasureModal();
            if (m) m.hide();
            refreshDetailAfterFnChange(pkg);
            toast('Saved to local library: ' + pkg + ' · ' + (res.function || '') + (res.package_created ? ' (package created)' : ''));
            showFnDupeWarnings(res);
        } else {
            showFnErrors((res && res.errors) || [(res && res.msg) || 'Save failed'], 'fm-errors');
        }
    } catch (e) {
        showFnErrors(['Call failed: ' + e], 'fm-errors');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = origin;
        }
    }
}

// ===== 本地库：导入 / Export .daxlib、Package info（Version号等） =====
async function importLocalPackage() {
    if (!window.appBridge || !appBridge.api.import_local_package) { toast('Import is not supported in this environment'); return; }
    try {
        let res = await appBridge.api.import_local_package(null, false);
        if (!res || res.canceled) return;
        if (!res.success && res.conflict) {
            if (!await nexusConfirm('A package with the same name already exists in the local library: "' + res.package + '". Overwrite?', 'Import package')) return;
            res = await appBridge.api.import_local_package(res.path, true);
        }
        if (res && res.success) {
            storeDataCache[1] = null;
            storePromises[1] = null;
            if (currentMode === 1) await switchStoreMode(1);
            toast((res.overwritten ? 'Overwritten import: ' : 'Imported: ') + res.package + '（v' + (res.version || '1.0.0') + '，' + (res.functions || 0) + ' functions)');
        } else if (res && res.msg) {
            toast(res.msg);
        }
    } catch (e) { toast('Import failed: ' + e); }
}

async function exportLocalPackage(pkg) {
    pkg = pkg || selectedPkgName;
    if (!pkg) { toast('Select a package first'); return; }
    try {
        const res = await appBridge.api.export_local_package(pkg);
        if (!res || res.canceled) return;
        if (res.success) toast('Exported: ' + res.path);
        else toast((res.msg || 'Export failed'));
    } catch (e) { toast('Export failed: ' + e); }
}

function ensurePkgMetaModal() {
    const el = document.getElementById('pkgMetaModal');
    if (el && window.bootstrap) return bootstrap.Modal.getOrCreateInstance(el);
    return null;
}

async function openPkgMeta(pkg) {
    pkg = pkg || selectedPkgName;
    if (!pkg) { toast('Select a package first'); return; }
    const api = window.appBridge && window.appBridge.api;
    if (!api || typeof api.get_local_package_meta !== 'function') {
        toast('Backend API unavailable');
        return;
    }
    // 保护：任何异常/超时都只能提示，不能让按钮看起来“卡死”。
    const timeout = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Package info request timed out')), 15000));
    try {
        const res = await Promise.race([api.get_local_package_meta(pkg), timeout]);
        if (!res || !res.success) { toast((res && res.msg) || 'Failed to read package info'); return; }
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v == null ? '' : String(v); };
        set('pm-name', res.package || pkg);
        set('pm-version', res.version || '1.0.0');
        set('pm-authors', res.authors || '');
        set('pm-tags', (res.tags || []).join(', '));
        set('pm-desc', res.description || '');
        const m = ensurePkgMetaModal();
        if (m) m.show();
        else toast('Package info dialog is not available');
    } catch (e) {
        toast('Failed to read package info: ' + (e && e.message ? e.message : e));
    }
}

async function savePkgMeta() {
    const name = document.getElementById('pm-name').value;
    const version = document.getElementById('pm-version').value.trim();
    const authors = document.getElementById('pm-authors').value.trim();
    const tags = document.getElementById('pm-tags').value.trim();
    const description = document.getElementById('pm-desc').value;
    const btn = document.getElementById('pm-save');
    const origin = btn ? btn.innerHTML : 'Save';
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Saving...'; }
    try {
        const res = await appBridge.api.update_local_package_meta(name, description, authors, tags, version);
        if (res && res.success) {
            const m = ensurePkgMetaModal();
            if (m) m.hide();
            refreshDetailAfterFnChange(name);
            toast('Package info updated: ' + name + ' v' + ((res.manifest && res.manifest.version) || version));
        } else {
            toast((res && res.msg) || 'Save failed');
        }
    } catch (e) { toast('Save failed: ' + e); }
    finally { if (btn) { btn.disabled = false; btn.innerHTML = origin; } }
}

// ===== 保存function后的「跨包同名」提示 =====
// 后端 save_local_function 成功返回里可能带 warnings: [{function, packages: [...]}]
// 不阻断保存，只额外弹一条 toast 提醒。多条用「；」拼成一条。
function showFnDupeWarnings(res) {
    if (!res || !res.warnings || !res.warnings.length) return;
    const parts = res.warnings.map(function (w) {
        const pkgs = (w.packages || []).map(function (p) { return '「' + p + '」'; }).join('、');
        return 'Function ' + (w.function || '') + ' also exists in package ' + pkgs + ' already exists in ';
    });
    toast('Note: ' + parts.join('；'));
}

// ===== 设置页「环境自检」 =====
function _scT(text) {
    return (typeof window.nexusT === 'function') ? window.nexusT(text) : text;
}

async function runSelfCheck() {
    const listEl = document.getElementById('selfcheck-list');
    if (!listEl) return;
    const btn = document.querySelector('button[onclick="runSelfCheck()"]');
    const origin = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> ' + escapeHtml(_scT('Checking…'));
    }
    listEl.innerHTML = '';
    try {
        const res = await appBridge.api.run_self_check();
        if (!res || !res.success) {
            const msg = (res && res.msg) || 'Unknown error';
            listEl.innerHTML = '<div class="text-danger">' + escapeHtml(_scT('Self-check failed')) + '：' + escapeHtml(msg) + '</div>';
            return;
        }
        const labels = {
            config: _scT('Config directory'), webview2: _scT('WebView2 runtime'), local_lib: _scT('Local library path'),
            assets: _scT('GUI assets'), model: _scT('Model service'), runtime: _scT('Runtime permissions'),
        };
        const iconMap = {
            ok: 'bi-check-circle text-success',
            warn: 'bi-exclamation-circle text-warning',
            fail: 'bi-x-circle text-danger'
        };
        let items = Array.isArray(res.items) ? res.items : [];
        if (!items.length) {
            listEl.innerHTML = '<div class="text-warning">' + escapeHtml(_scT('Self-check returned no results. Check logs and retry.')) + '</div>';
            return;
        }
        const counts = { ok: 0, warn: 0, fail: 0 };
        items.forEach(function (it) { counts[it.status] = (counts[it.status] || 0) + 1; });
        const summaryCls = counts.fail ? 'text-danger' : (counts.warn ? 'text-warning' : 'text-success');
        const summaryText = counts.fail
            ? _scT('{n} issues found; follow the hints below.').replace('{n}', counts.fail)
            : (counts.warn ? _scT('Looks good, with {n} reminder(s).').replace('{n}', counts.warn) : _scT('All checks passed.'));
        listEl.innerHTML =
            '<div class="mb-1 fw-semibold ' + summaryCls + '">' + escapeHtml(summaryText) + '</div>' +
            items.map(function (it) {
                const cls = iconMap[it.status] || iconMap.warn;
                return '<div class="selfcheck-item"><i class="bi ' + cls + '"></i> <b>' +
                    escapeHtml(it.label || labels[it.key] || it.key || '') + '</b>' +
                    (it.detail ? '：<span class="text-muted">' + escapeHtml(it.detail) + '</span>' : '') +
                    '</div>';
            }).join('');
        if (typeof window.nexusTranslate === 'function') window.nexusTranslate(listEl);
    } catch (e) {
        listEl.innerHTML = '<div class="text-danger">' + escapeHtml(_scT('Self-check failed')) + '：' + escapeHtml(String(e)) + '</div>';
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = origin;
        }
    }
}
