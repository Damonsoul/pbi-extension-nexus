// ==================== FILE: src/dax_cli/gui/js/model_tree.js ====================

let modelData = [];
let checkedMeasures = [];
let checkedColumns = [];
let activeNode = null;
// Remember expanded tree nodes (tables / folders) so re-renders keep them open.
// key: table => "T:<tableName>"; folder => "F:<tableName>|<folderPath>"
let expandedState = new Set();

// Multi-select state: measures picked with Ctrl/Shift (measures only)
let treeSelection = [];        // [{table, name, type:'measure'}]
let lastSelectedIndex = -1;    // Shift 范围选择的锚点（度量值 DOM 顺序下标）
let copiedMeasures = [];       // Ctrl+C 复制的度量值完整数据（用于 Ctrl+V 粘贴副本）

// 初始状态提示
document.addEventListener("DOMContentLoaded", () => {
    const container = document.getElementById('model-tree-container');
    if (container) {
        container.innerHTML = '<div class="text-center p-5 text-muted"><span class="spinner-grow spinner-grow-sm text-secondary"></span><br>Waiting for Power BI connection...</div>';
    }
});

// --- 搜索过滤逻辑 ---
function filterModelTree(text) {
    const term = text.toLowerCase().trim();
    const treeRoot = document.getElementById('model-tree-container');

    if (!treeRoot) return;

    const tableNodes = treeRoot.querySelectorAll('.tree-node');

    tableNodes.forEach(node => {
        const header = node.querySelector('.tree-toggler');
        const tableName = header ? header.innerText.toLowerCase() : "";
        const items = node.querySelectorAll('.tree-item');
        let hasVisibleChild = false;

        items.forEach(item => {
            const itemName = item.dataset.name ? item.dataset.name.toLowerCase() : "";
            const match = itemName.includes(term);
            if (match) {
                item.classList.remove('d-none');
                hasVisibleChild = true;
            } else {
                item.classList.add('d-none');
            }
        });

        if (term === "") {
            node.classList.remove('d-none');
            items.forEach(i => i.classList.remove('d-none'));
            const folders = node.querySelectorAll('.tree-folder-node');
            folders.forEach(f => {
                f.classList.remove('d-none');
                const subChildren = f.querySelector('.tree-folder-children');
                if (subChildren) subChildren.classList.add('d-none');
                const caret = f.querySelector('.bi-caret-down-fill');
                if (caret) caret.style.transform = 'rotate(-90deg)';
            });
            return;
        }

        if (tableName.includes(term)) {
            node.classList.remove('d-none');
            items.forEach(i => i.classList.remove('d-none'));
            const folders = node.querySelectorAll('.tree-folder-node');
            folders.forEach(f => f.classList.remove('d-none'));
            const treeChildren = node.querySelector('.tree-children');
            if (treeChildren) treeChildren.classList.remove('d-none');
            const caret = header ? header.querySelector('.bi-caret-down-fill') : null;
            if (caret) caret.style.transform = 'rotate(0deg)';
        } else if (hasVisibleChild) {
            node.classList.remove('d-none');
            const treeChildren = node.querySelector('.tree-children');
            if (treeChildren) treeChildren.classList.remove('d-none');
            const caret = header ? header.querySelector('.bi-caret-down-fill') : null;
            if (caret) caret.style.transform = 'rotate(0deg)';

            const folders = node.querySelectorAll('.tree-folder-node');
            folders.forEach(f => {
                const subItems = f.querySelectorAll('.tree-item');
                let subVisible = false;
                subItems.forEach(si => {
                    if (!si.classList.contains('d-none')) {
                        subVisible = true;
                    }
                });
                if (subVisible) {
                    f.classList.remove('d-none');
                    const subChildren = f.querySelector('.tree-folder-children');
                    if (subChildren) subChildren.classList.remove('d-none');
                    const subCaret = f.querySelector('.bi-caret-down-fill');
                    if (subCaret) subCaret.style.transform = 'rotate(0deg)';
                } else {
                    f.classList.add('d-none');
                }
            });
        } else {
            node.classList.add('d-none');
        }
    });
}

async function initModelView() {
    if (window.appBridge && window.appBridge.api && typeof window.appBridge.api.log_js_diagnostic === 'function') {
        window.appBridge.api.log_js_diagnostic('initModelView started', { view: 'model-tree' }, 'debug');
    }
    const container = document.getElementById('model-tree-container');
    if (!container) return;

    container.innerHTML = '<div class="text-center p-5 text-muted"><span class="spinner-border text-primary mb-3"></span><br>Analyzing model structure...</div>';

    checkedMeasures = [];
    checkedColumns = [];
    activeNode = null;
    treeSelection = [];
    lastSelectedIndex = -1;

    if (typeof updateBatchStatusUI === 'function') updateBatchStatusUI();
    if (typeof renderOverview === 'function') renderOverview(null);
    if (typeof updateMultiSelectToolbar === 'function') updateMultiSelectToolbar();

    try {
        const res = await appBridge.api.get_model_tree();
        if (window.appBridge && window.appBridge.api && typeof window.appBridge.api.log_js_diagnostic === 'function') {
            window.appBridge.api.log_js_diagnostic('initModelView data received', { success: !!res.success }, 'debug');
        }

        if (res.success) {
            modelData = res.data;
            renderModelTree(modelData, container);
            initSplitter();
        } else {
            if (res.msg && (res.msg.toLowerCase().includes("not connected") || res.msg.includes("未连接"))) {
                container.innerHTML = '<div class="text-center p-5 text-muted"><i class="bi bi-plug-fill fs-2"></i><br>Connect to Power BI in the lower-left corner</div>';
            } else {
                container.innerHTML = `<div class="alert alert-danger m-3 small">Read failed: ${res.msg}</div>`;
            }
        }
    } catch (err) {
        console.error(err);
        container.innerHTML = `<div class="alert alert-danger m-3 small">Error: ${err}</div>`;
    }
    if (typeof _populateToolSelects === 'function') _populateToolSelects();
}

// --- 辅助函数：触发编辑模式 ---
function triggerEditMode() {
    // 新增度量值表单打开时概览区被隐藏，不允许进入概览编辑模式（避免隐藏元素状态残留）
    const nmf = document.getElementById('new-measure-form');
    if (nmf && !nmf.classList.contains('d-none')) return;

    const overviewTabBtn = document.querySelector('button[data-bs-target="#tab-overview"]');
    if (overviewTabBtn && !overviewTabBtn.classList.contains('active')) {
        overviewTabBtn.click();
    }
    setTimeout(() => {
        if (typeof toggleOverviewEdit === 'function') {
            toggleOverviewEdit(true);
        }
    }, 100);
}

function renderModelTree(data, container) {
    container.innerHTML = '';
    const treeRoot = document.createElement('div');

    data.forEach(table => {
        const tableNode = document.createElement('div');
        tableNode.className = 'tree-node';

        const tableKey = "T:" + table.name;
        const tableExpanded = expandedState.has(tableKey);

        const header = document.createElement('div');
        header.className = 'tree-toggler';
        // 血缘面板「以表为中心」时按 data-table 定位并高亮表头。
        header.dataset.table = table.name;
        // 字段参数表（列上带 ParameterMetadata kind=2）：换图标 + 标记，
        // 悬停提示里列出它引用的度量值 / 列，避免被当成普通计算表。
        let fpBadge = '';
        if (table.isFieldParameter) {
            const refs = (table.fieldParameterItems || []).map(it => `${it.table}[${it.name}]`).join('、');
            const safeRefs = String(refs).replace(/&/g, '&amp;').replace(/</g, '&lt;')
                .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
            fpBadge = ` <span class="badge bg-primary-subtle text-primary-emphasis border fw-normal" style="font-size:0.62rem" title="Field parameter references:${safeRefs}">Field parameter</span>`;
            header.dataset.fieldParam = '1';
        }
        header.innerHTML = `<i class="bi bi-caret-down-fill me-2" style="font-size:0.7em; transform: rotate(-90deg); transition: transform 0.2s;"></i><i class="bi ${table.isFieldParameter ? 'bi-sliders2 text-primary' : 'bi-table'} icon-table me-2"></i> ${table.name}${fpBadge}`;
        const tableIcon = header.querySelector('.bi-caret-down-fill');
        if (tableIcon) tableIcon.style.transform = tableExpanded ? 'rotate(0deg)' : 'rotate(-90deg)';

        const childrenContainer = document.createElement('ul');
        childrenContainer.className = 'tree-children' + (tableExpanded ? '' : ' d-none');

        // Build folder hierarchy
        const rootFolder = { subfolders: {}, items: [] };

        (table.children || []).forEach(item => {
            let folderPath = item.displayFolder ? item.displayFolder.trim() : "";
            if (!folderPath) {
                rootFolder.items.push(item);
            } else {
                folderPath = folderPath.replace(/\//g, '\\');
                const parts = folderPath.split('\\').filter(p => p.trim() !== "");
                let current = rootFolder;
                parts.forEach(part => {
                    if (!current.subfolders[part]) {
                        current.subfolders[part] = { name: part, subfolders: {}, items: [] };
                    }
                    current = current.subfolders[part];
                });
                current.items.push(item);
            }
        });

        // Helper to render folder contents recursively
        function renderFolder(folder, ulContainer, depth = 1, parentPath = "") {
            Object.keys(folder.subfolders).sort().forEach(folderName => {
                const sub = folder.subfolders[folderName];
                const folderLi = document.createElement('li');
                folderLi.className = 'tree-folder-node';

                const currentPath = parentPath ? parentPath + "\\" + folderName : folderName;
                const folderKey = "F:" + table.name + "|" + currentPath;
                const folderExpanded = expandedState.has(folderKey);

                const folderHeader = document.createElement('div');
                folderHeader.className = 'tree-folder-toggler d-flex align-items-center py-1';
                folderHeader.dataset.table = table.name;
                folderHeader.dataset.folder = currentPath;
                folderHeader.style.paddingLeft = (depth * 16 + 12) + 'px';
                folderHeader.style.cursor = 'pointer';
                folderHeader.style.fontWeight = '500';
                folderHeader.style.fontSize = '0.85rem';
                folderHeader.style.color = '#555';
                folderHeader.innerHTML = `<i class="bi bi-caret-down-fill me-1" style="font-size:0.7em; transform: rotate(-90deg); transition: transform 0.2s;"></i><i class="bi bi-folder-fill text-warning me-2"></i> ${folderName}`;
                const folderIcon = folderHeader.querySelector('.bi-caret-down-fill');
                if (folderIcon) folderIcon.style.transform = folderExpanded ? 'rotate(0deg)' : 'rotate(-90deg)';

                const subUl = document.createElement('ul');
                subUl.className = 'tree-folder-children' + (folderExpanded ? '' : ' d-none');
                subUl.style.listStyle = 'none';
                subUl.style.paddingLeft = '0';
                subUl.style.margin = '0';

                folderHeader.onclick = (e) => {
                    e.stopPropagation();
                    const folderData = {
                        name: folderName,
                        type: "folder",
                        table: table.name,
                        displayFolder: currentPath,
                    };
                    handleItemClick(e, folderHeader, folderData, table.name);
                    const isHidden = subUl.classList.contains('d-none');
                    const icon = folderHeader.querySelector('.bi-caret-down-fill');
                    if (isHidden) {
                        subUl.classList.remove('d-none');
                        icon.style.transform = 'rotate(0deg)';
                        expandedState.add(folderKey);
                    } else {
                        subUl.classList.add('d-none');
                        icon.style.transform = 'rotate(-90deg)';
                        expandedState.delete(folderKey);
                    }
                };

                folderHeader.ondblclick = (e) => {
                    e.stopPropagation();
                    const folderData = {
                        name: folderName,
                        type: "folder",
                        table: table.name,
                        displayFolder: currentPath,
                    };
                    handleItemClick(e, folderHeader, folderData, table.name);
                    triggerEditMode();
                };

                // 文件夹节点可作为拖放目标：接收多选度量值拖入，移动其所在文件夹
                folderHeader.addEventListener('dragover', onTreeFolderDragOver);
                folderHeader.addEventListener('dragleave', onTreeFolderDragLeave);
                folderHeader.addEventListener('drop', (e) => onTreeFolderDrop(e, table.name, currentPath, folderHeader));

                folderLi.appendChild(folderHeader);
                folderLi.appendChild(subUl);
                ulContainer.appendChild(folderLi);

                renderFolder(sub, subUl, depth + 1, currentPath);
            });

            folder.items.forEach(item => {
                const li = document.createElement('li');
                li.className = 'tree-item';
                li.dataset.table = table.name;
                li.dataset.name = item.name;
                li.dataset.type = item.type;

                li.style.paddingLeft = (depth * 16 + 16) + 'px';

                li.onclick = (e) => {
                    if (e.target.type === 'checkbox') return;
                    handleItemClick(e, li, item, table.name);
                };

                li.ondblclick = (e) => {
                    if (e.target.type === 'checkbox') return;
                    handleItemClick(e, li, item, table.name);
                    triggerEditMode();
                };

                if (item.type === 'measure') {
                    const div = document.createElement('div');
                    div.className = "form-check m-0 d-flex align-items-center w-100";

                    const checkbox = document.createElement('input');
                    checkbox.className = "form-check-input measure-cb me-2";
                    checkbox.type = "checkbox";
                    checkbox.dataset.tableName = table.name;
                    checkbox.dataset.measureName = item.name;

                    checkbox.addEventListener('change', (e) => {
                        updateCheckedList();
                    });

                    const label = document.createElement('span');
                    label.className = "text-truncate cursor-pointer";
                    label.innerHTML = `<i class="bi bi-calculator icon-measure text-warning"></i> ${item.name}`;

                    div.appendChild(checkbox);
                    div.appendChild(label);
                    li.appendChild(div);
                } else if (item.type === 'column' && item.expression) {
                    // 仅计算列(带表达式)可格式化，渲染勾选框
                    const div = document.createElement('div');
                    div.className = "form-check m-0 d-flex align-items-center w-100";

                    const checkbox = document.createElement('input');
                    checkbox.className = "form-check-input column-cb me-2";
                    checkbox.type = "checkbox";
                    checkbox.dataset.tableName = table.name;
                    checkbox.dataset.objectName = item.name;

                    checkbox.addEventListener('change', (e) => {
                        updateCheckedList();
                    });

                    const label = document.createElement('span');
                    label.className = "text-truncate cursor-pointer";
                    label.innerHTML = `<i class="bi bi-layout-three-columns icon-column"></i> ${item.name}`;

                    div.appendChild(checkbox);
                    div.appendChild(label);
                    li.appendChild(div);
                } else {
                    li.innerHTML = `
                        <span class="text-truncate"><i class="bi bi-layout-three-columns icon-column"></i> ${item.name}</span>
                    `;
                }
                // 表 / 列 / 度量值可被拖入 DAX 表达式输入框；度量值还可多选后拖到文件夹
                if (item.type === 'measure') {
                    attachMeasureDrag(li, table.name, item);
                } else if (item.type === 'column') {
                    attachTreeDrag(li, { type: 'column', table: table.name, name: item.name, displayFolder: item.displayFolder || '' });
                }
                ulContainer.appendChild(li);
            });
        }

        renderFolder(rootFolder, childrenContainer, 1);

        header.onclick = (e) => {
            // 表本身没有 type 字段，补上让血缘面板能识别「以表为中心」。
            handleItemClick(e, header, Object.assign({ type: 'table' }, table), table.name);
            const isHidden = childrenContainer.classList.contains('d-none');
            const icon = header.querySelector('.bi-caret-down-fill');
            if (isHidden) {
                childrenContainer.classList.remove('d-none');
                icon.style.transform = 'rotate(0deg)';
                expandedState.add(tableKey);
            } else {
                childrenContainer.classList.add('d-none');
                icon.style.transform = 'rotate(-90deg)';
                expandedState.delete(tableKey);
            }
        };

        // 表头可被拖入 DAX 表达式输入框（插入 '表名' 引用）；同时作为拖放目标：
        // 把度量值拖到表头 = 移到该表根目录（清除文件夹）
        attachTreeDrag(header, { type: 'table', table: table.name, name: table.name, displayFolder: '' });
        header.addEventListener('dragover', onTreeFolderDragOver);
        header.addEventListener('dragleave', onTreeFolderDragLeave);
        header.addEventListener('drop', (e) => onTreeFolderDrop(e, table.name, '', header));

        header.ondblclick = (e) => {
            handleItemClick(e, header, Object.assign({ type: 'table' }, table), table.name);
            triggerEditMode();
        };

        tableNode.appendChild(header);
        tableNode.appendChild(childrenContainer);
        treeRoot.appendChild(tableNode);
    });

    container.appendChild(treeRoot);
}

function handleItemClick(event, element, itemData, tableName) {
    // 新增度量值表单打开时，点击树项不收起表单、也不切到概览，
    // 以便用户点击表查看其列、或将表/列/度量值拖入表达式输入框。
    const nmf = document.getElementById('new-measure-form');
    const addingNew = nmf && !nmf.classList.contains('d-none');

    document.querySelectorAll('.tree-item, .tree-toggler').forEach(el => {
        el.classList.remove('active');
        el.style.backgroundColor = '';
        el.style.color = '';
    });

    element.classList.add('active');
    if (element.classList.contains('tree-toggler')) {
        element.style.backgroundColor = '#e7f1ff';
        element.style.color = '#0d6efd';
    }

    // 度量值与文件夹均支持 Ctrl/Shift 多选（文件夹删除 = 删除其下全部度量值）
    if (itemData.type === 'measure' || itemData.type === 'folder') {
        const allMeasures = Array.from(document.querySelectorAll('#model-tree-container .tree-item[data-type="measure"]'));
        const li = element.classList.contains('tree-item') ? element : null;
        const curIdx = li ? allMeasures.indexOf(li) : -1;

        if (event.shiftKey && lastSelectedIndex >= 0 && curIdx >= 0) {
            const [a, b] = [Math.min(lastSelectedIndex, curIdx), Math.max(lastSelectedIndex, curIdx)];
            treeSelection = allMeasures.slice(a, b + 1).map(x => ({ table: x.dataset.table, name: x.dataset.name, type: 'measure' }));
        } else if (event.ctrlKey || event.metaKey) {
            const idx = treeSelection.findIndex(s => s.table === itemData.table && s.name === itemData.name && s.type === itemData.type);
            if (idx >= 0) treeSelection.splice(idx, 1);
            else treeSelection.push({ table: itemData.table, name: itemData.name, type: itemData.type, displayFolder: itemData.displayFolder });
            if (curIdx >= 0) lastSelectedIndex = curIdx;
        } else {
            treeSelection = [{ table: itemData.table, name: itemData.name, type: itemData.type, displayFolder: itemData.displayFolder }];
            if (curIdx >= 0) lastSelectedIndex = curIdx;
            // 普通单击 = 单选浏览：清空所有勾选框（含列），避免批量勾选残留
            // 导致血缘面板把 mode 判成 multi（高亮焦点不随点击切换）。
            document.querySelectorAll('.measure-cb:checked, .column-cb:checked').forEach(cb => { cb.checked = false; });
            if (typeof updateCheckedList === 'function') updateCheckedList();
        }
    } else {
        treeSelection = [];
        lastSelectedIndex = -1;
    }

    activeNode = { ...itemData, table: tableName };
    renderTreeSelection();

    // 新增度量值模式下不渲染概览，保持新增表单打开（可继续浏览列/拖拽引用）。
    if (!addingNew && typeof renderOverview === 'function') renderOverview(activeNode);

    // 只要血缘关系面板当前可见，点击度量值/列/表都立即以该节点为中心重新分析。
    // 用实际可见性（display）判定，避免 Bootstrap 与自定义 syncPageTabs 对
    // active class 的管理差异导致漏触发（show-cols 复选框是直接调用，所以一直能触发）。
    // 注：新增表单打开时点击也照常刷新血缘（仅不切概览），与正常模式一致。
    const lineagePane = document.getElementById('tab-lineage');
    let lineageVisible = false;
    try {
        lineageVisible = !!lineagePane && window.getComputedStyle(lineagePane).display !== 'none';
    } catch (_) { lineageVisible = false; }
    const lineageTargetTypes = ['measure', 'column', 'table'];
    if (lineageVisible && lineageTargetTypes.indexOf(itemData.type) >= 0) {
        // 选中具体节点后退出「展示全部」模式，恢复以该节点为中心的血缘视图
        if (typeof lineageShowAll !== 'undefined') lineageShowAll = false;
        if (typeof handleLineageTab === 'function') handleLineageTab();
    }
}

// 让 Ctrl/Shift/点击 多选 与「勾选框」效果等同：
// 选中的度量值直接同步其 measure-cb（选中即勾选，未选取消勾选）；
// 选中的是表/列等非度量值时，不改动勾选框（避免点击表头/折叠把批量勾选清空）。
function syncSelectionChecks() {
    const selMeasures = treeSelection.filter(s => s.type === 'measure');
    if (!selMeasures.length) return;
    document.querySelectorAll('#model-tree-container .measure-cb').forEach(cb => {
        const on = selMeasures.some(s => s.table === cb.dataset.tableName && s.name === cb.dataset.measureName);
        if (cb.checked !== on) cb.checked = on;
    });
    updateCheckedList();
}

// 渲染多选高亮 + 同步底部工具条
function renderTreeSelection() {
    document.querySelectorAll('#model-tree-container .tree-item').forEach(li => li.classList.remove('tree-selected'));
    document.querySelectorAll('#model-tree-container .tree-folder-toggler.tree-selected').forEach(el => el.classList.remove('tree-selected'));
    treeSelection.forEach(s => {
        if (s.type === 'folder') {
            const el = document.querySelector(
                `#model-tree-container .tree-folder-toggler[data-table="${cssEscapeAttr(s.table)}"][data-folder="${cssEscapeAttr(s.displayFolder)}"]`
            );
            if (el) el.classList.add('tree-selected');
            return;
        }
        const li = document.querySelector(
            `#model-tree-container .tree-item[data-table="${cssEscapeAttr(s.table)}"][data-name="${cssEscapeAttr(s.name)}"][data-type="${s.type}"]`
        );
        if (li && !li.classList.contains('active')) li.classList.add('tree-selected');
    });
    syncSelectionChecks();
    updateMultiSelectToolbar();
}

function cssEscapeAttr(v) {
    // 用在 CSS 属性选择器字符串（双引号）内：反斜杠与双引号都必须转义，
    // 否则含 \\ 的嵌套文件夹路径（如 "A\\B"）会匹配错乱，双引号会提前截断选择器。
    return String(v == null ? '' : v).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

// 按 表/名称/类型 在模型树中找到对应项并选中它（高亮 + 渲染概览）。
// 即使父级折叠（元素处于 d-none）也能触发点击逻辑，从而让概览保持展示该项；
// 若所在表折叠会先展开，使高亮可见。用于「新增/保存度量值后保持聚焦」。
function selectTreeItemByRef(table, name, type) {
    const li = document.querySelector(
        `#model-tree-container .tree-item[data-table="${cssEscapeAttr(table)}"][data-name="${cssEscapeAttr(name)}"][data-type="${cssEscapeAttr(type)}"]`
    );
    if (!li) return false;
    // 尽量展开所在表，使高亮与滚动可见
    const tableNode = li.closest('.tree-node');
    if (tableNode) {
        const header = tableNode.querySelector(':scope > .tree-toggler');
        const children = tableNode.querySelector(':scope > ul');
        if (header && children && children.classList.contains('d-none')) {
            try { header.click(); } catch (_) {}
        }
    }
    try { li.scrollIntoView({ block: 'center' }); } catch (_) {}
    li.click();
    // 确保在概览 tab
    const ov = document.querySelector('button[data-bs-target="#tab-overview"]');
    if (ov && !ov.classList.contains('active')) ov.click();
    return true;
}

// 底部「多选操作」工具条显隐
function updateMultiSelectToolbar() {
    const bar = document.getElementById('tree-multiselect-bar');
    const count = document.getElementById('selection-count');
    const measures = treeSelection.filter(s => s.type === 'measure');
    const folders = treeSelection.filter(s => s.type === 'folder');
    const checked = (typeof checkedMeasures !== 'undefined' ? checkedMeasures.length : 0)
        + (typeof checkedColumns !== 'undefined' ? checkedColumns.length : 0);
    if (count) count.innerText = (measures.length || folders.length)
        ? `Selected: ${measures.length} measure(s) + ${folders.length} folder(s)`
        : `Selected: ${checked}`;

    const showCopy = measures.length > 0;
    const showDel = (measures.length + folders.length) > 0;
    const showPaste = (typeof copiedMeasures !== 'undefined' && copiedMeasures.length > 0);
    ['btn-tree-copy', 'btn-tree-delete', 'btn-tree-paste'].forEach((id, i) => {
        const btn = document.getElementById(id);
        if (!btn) return;
        const show = [showCopy, showDel, showPaste][i];
        btn.classList.toggle('d-none', !show);
    });
    if (bar) bar.classList.toggle('d-none', !(showCopy || showDel || showPaste));
}

// 把树项设为可拖拽，dragstart 写入结构化 payload
function attachTreeDrag(el, payload) {
    el.draggable = true;
    el.addEventListener('dragstart', (e) => {
        const data = { kind: payload.type, table: payload.table, name: payload.name, displayFolder: payload.displayFolder };
        try { e.dataTransfer.setData('application/json', JSON.stringify(data)); } catch (_) { }
        e.dataTransfer.setData('text/plain', payload.name);
        e.dataTransfer.effectAllowed = 'copy';
    });
}

// 度量值拖拽：若该项已处于多选集合中且选中数 > 1，则拖拽整体多选集合；否则只拖该项。
// payload 同时携带 moveItems（用于拖到文件夹移动）与 kind/name（用于拖到 DAX 输入框插入引用）。
function attachMeasureDrag(li, tableName, item) {
    li.draggable = true;
    li.addEventListener('dragstart', (e) => {
        const inSel = treeSelection.find(s => s.table === tableName && s.name === item.name);
        let items;
        if (inSel && treeSelection.length > 1) {
            items = treeSelection.map(s => ({ table: s.table, name: s.name }));
        } else {
            items = [{ table: tableName, name: item.name }];
        }
        const data = {
            kind: 'measure',
            table: tableName,
            name: item.name,
            displayFolder: item.displayFolder || '',
            moveItems: items
        };
        try { e.dataTransfer.setData('application/json', JSON.stringify(data)); } catch (_) { }
        e.dataTransfer.setData('text/plain', item.name);
        // 用 copyMove 而非 move：拖到文件夹用 move（移动），拖到 DAX 输入框用 copy（插入引用）。
        // 若设为 move，浏览器会拒绝 DAX 输入框要求的 copy dropEffect，导致拖入表达式窗格失效。
        e.dataTransfer.effectAllowed = 'copyMove';
    });
}

// 文件夹 / 表头拖放的通用 hover 高亮
function onTreeFolderDragOver(e) {
    const types = e.dataTransfer ? Array.from(e.dataTransfer.types) : [];
    if (types.includes('application/json')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        e.currentTarget.classList.add('tree-drop-target');
    }
}
function onTreeFolderDragLeave(e) {
    e.currentTarget.classList.remove('tree-drop-target');
}
async function onTreeFolderDrop(e, targetTable, targetFolder, el) {
    el.classList.remove('tree-drop-target');
    let json = '';
    try { json = e.dataTransfer.getData('application/json'); } catch (_) { }
    if (!json) return;
    let payload;
    try { payload = JSON.parse(json); } catch (_) { return; }
    // 仅处理度量值（含多选 moveItems）的拖放；表/列/度量值引用拖到此处不处理
    if (payload.kind !== 'measure' || !Array.isArray(payload.moveItems)) return;
    e.preventDefault();
    await moveSelectedMeasuresToFolder(payload.moveItems, targetTable, targetFolder);
}

// 将若干度量值移动到目标表的文件夹（仅同表有效），并刷新树
async function moveSelectedMeasuresToFolder(items, targetTable, targetFolder) {
    const toMove = items.filter(m => m.table === targetTable);
    const folderLabel = targetFolder || ' (root)';
    if (!toMove.length) {
        alert("Only measures from the same table can be dragged into that table's folders");
        return;
    }
    try {
        const res = await appBridge.api.set_measures_folder(toMove, targetTable, targetFolder);
        if (res && res.success) {
            if (targetFolder) expandedState.add("F:" + targetTable + "|" + targetFolder);
            expandedState.add("T:" + targetTable);
            await initModelView();
            toast(`Moved ${toMove.length} measure(s) to "${folderLabel}"`);
        } else {
            alert('Move failed: ' + (res ? res.msg : 'Unknown error'));
        }
    } catch (err) {
        alert('Call failed: ' + err);
    }
}

// 从 modelData 查找某度量值完整数据
function _findMeasureData(table, name) {
    const t = (typeof modelData !== 'undefined' && modelData) ? modelData.find(x => x.name === table) : null;
    if (!t) return null;
    return (t.children || []).find(c => c.type === 'measure' && c.name === name) || null;
}

function copySelectedMeasures() {
    const measures = treeSelection.filter(s => s.type === 'measure');
    if (!measures.length) return;
    copiedMeasures = [];
    measures.forEach(m => {
        const c = _findMeasureData(m.table, m.name);
        if (c) copiedMeasures.push({
            table: m.table, name: m.name,
            expression: c.expression || '',
            formatString: c.formatString || '',
            displayFolder: c.displayFolder || '',
            description: c.description || ''
        });
    });
    updateMultiSelectToolbar();
}

// 把选中的文件夹展开为该表下其 displayFolder（含子文件夹）内的全部度量值，
// 用于「删除文件夹 = 删除其下所有度量值」。路径统一用反斜杠匹配。
function expandFolderMeasures(table, folderPath) {
    const t = (typeof modelData !== 'undefined' && modelData) ? modelData.find(x => x.name === table) : null;
    if (!t) return [];
    const norm = (folderPath || '').trim().replace(/\//g, '\\');
    const prefix = norm + '\\';
    return (t.children || [])
        .filter(c => c.type === 'measure' && c.displayFolder)
        .map(c => ({ c, df: (c.displayFolder || '').trim().replace(/\//g, '\\') }))
        .filter(({ df }) => df === norm || df.startsWith(prefix))
        .map(({ c }) => ({ table: table, name: c.name }));
}

// 生成不重名的度量值名称(appends " copy", " copy (2)", ... to the name)
function makeUniqueMeasureName(table, base) {
    const t = (typeof modelData !== 'undefined' && modelData) ? modelData.find(x => x.name === table) : null;
    const names = new Set((t ? (t.children || []) : []).filter(c => c.type === 'measure').map(c => c.name));
    if (!names.has(base)) return base;
    let i = 2;
    while (names.has(`${base} (${i})`)) i++;
    return `${base} (${i})`;
}

async function pasteMeasures() {
    if (!copiedMeasures.length) return;
    if (!await nexusConfirm(`Paste ${copiedMeasures.length} measure copy/copies?\n（with " copy" appended; other properties match the original)`)) return;
    let ok = 0, fail = 0;
    for (const src of copiedMeasures) {
        const newName = makeUniqueMeasureName(src.table, src.name + ' copy');
        try {
            const res = await appBridge.api.add_measure(src.table, newName, src.expression, src.description, src.displayFolder, src.formatString, false, true);
            if (res && res.success) ok++; else fail++;
        } catch (e) { fail++; }
    }
    if (ok) { await initModelView(); }
    toast(`Pasted ${ok} measure copy/copies${fail ? `, ${fail} failed` : ''}`);
}

async function deleteSelectedMeasures() {
    // 勾选框维护 checkedMeasures，点击/Ctrl/Shift 维护 treeSelection。
    // 两条状态都可能代表“已选度量值”，必须合并；只取其中一个会导致
    // “勾选后点删除，弹窗有数字但请求为空/删错目标”。
    const selected = (typeof treeSelection !== 'undefined' && Array.isArray(treeSelection))
        ? treeSelection.slice()
        : [];
    (typeof checkedMeasures !== 'undefined' && Array.isArray(checkedMeasures)
        ? checkedMeasures
        : []
    ).forEach(m => {
        if (m && (m.type === 'measure' || m.name)) {
            selected.push({
                table: m.table,
                name: m.name,
                type: 'measure',
                displayFolder: m.displayFolder || '',
            });
        }
    });

    const measureSel = selected.filter(s => s.type === 'measure');
    const folderSel = selected.filter(s => s.type === 'folder');
    // 文件夹展开为度量值，合并去重
    let measures = measureSel.map(s => ({ table: s.table, name: s.name }));
    folderSel.forEach(f => { measures = measures.concat(expandFolderMeasures(f.table, f.displayFolder)); });
    const seen = new Set();
    measures = measures.filter(m => {
        const k = JSON.stringify([m.table, m.name]);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
    });
    if (!measures.length) return;

    // 1. 聚合血缘依赖警告
    const warnLines = [];
    for (const m of measures) {
        try {
            const dep = await appBridge.api.get_measure_dependents(m.table, m.name);
            if (dep && dep.success && Array.isArray(dep.dependents) && dep.dependents.length) {
                warnLines.push(`[${m.name}] used by ${dep.dependents.length} measure(s)`);
            }
        } catch (e) { /* 忽略，继续 */ }
    }

    const list = measures.map(m => `  • [${m.table}].[${m.name}]`).join('\n');
    const folderNote = folderSel.length ? `\n(including ${folderSel.length} folder(s); all measures inside will be deleted too)` : '';
    const warn = warnLines.length ? `\n\n⚠️ Note:\n${warnLines.join('\n')}` : '';
    if (!await nexusConfirm(`Delete the following ${measures.length} measure(s)?\n${list}${folderNote}${warn}\n\nThis cannot be undone and requires a connected Power BI model.`)) return;

    // 2. 单次批量删除（后端一次 SaveChanges，避免逐个删除的慢与抖动）
    let ok = 0, fail = 0;
    try {
        const res = await appBridge.api.batch_delete_measures(measures);
        const backendDeleted = res && res.deleted != null
            ? Number(res.deleted)
            : (res && res.applied != null ? Number(res.applied) : null);
        if (res && res.success && backendDeleted != null && backendDeleted >= measures.length) {
            ok = backendDeleted;
            fail = 0;
        } else {
            ok = 0;
            fail = measures.length;
            const why = res && (res.msg || res.message)
                ? res.msg || res.message
                : (res && res.success ? `backend confirmed ${backendDeleted} of ${measures.length}` : 'no response');
            console.warn('Batch delete did not delete all measures:', why);
            if (window.appBridge && window.appBridge.api && typeof window.appBridge.api.log_js_diagnostic === 'function') {
                await window.appBridge.api.log_js_diagnostic('batch delete verification failed', {
                    requested: measures.length,
                    reported: backendDeleted == null ? 'missing' : backendDeleted,
                    reason: String(why),
                }, 'warn');
            }
            if (res && res.msg) alert(`Delete failed: ${res.msg}`);
        }
    } catch (e) {
        fail = measures.length;
        console.error('Batch delete call failed', e);
    }
    treeSelection = [];
    checkedMeasures = [];
    checkedColumns = [];
    lastSelectedIndex = -1;
    document.querySelectorAll('.measure-cb:checked, .column-cb:checked').forEach(cb => { cb.checked = false; });
    if (typeof updateCheckedList === 'function') updateCheckedList();
    if (ok) { await initModelView(); renderOverview(null); }
    toast(`Deleted ${ok} measure(s)${fail ? `, ${fail} skipped/failed` : ''}`);
}

// 键盘：模型视图下，对选中的度量值支持 Delete / Ctrl+C / Ctrl+V
function onTreeKeydown(e) {
    const page = document.getElementById('page-model');
    if (!page || page.classList.contains('d-none')) return;
    const t = e.target;
    const tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;

    const measures = treeSelection.filter(s => s.type === 'measure' || s.type === 'folder');
    if (e.key === 'Delete' || e.key === 'Del') {
        if (measures.length) { e.preventDefault(); deleteSelectedMeasures(); }
    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'C')) {
        if (measures.length) { e.preventDefault(); copySelectedMeasures(); }
    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'v' || e.key === 'V')) {
        if (copiedMeasures.length) { e.preventDefault(); pasteMeasures(); }
    }
}
document.addEventListener('keydown', onTreeKeydown);

function toggleSelectAllMeasures(source) {
    document.querySelectorAll('.measure-cb, .column-cb').forEach(cb => {
        const li = cb.closest('.tree-item');
        if (li && !li.classList.contains('d-none')) {
            cb.checked = source.checked;
        }
    });
    updateCheckedList();
}

function updateCheckedList() {
    checkedMeasures = [];
    checkedColumns = [];
    const measureBoxes = document.querySelectorAll('.measure-cb:checked');
    const columnBoxes = document.querySelectorAll('.column-cb:checked');

    measureBoxes.forEach(cb => {
        const t = cb.dataset.tableName;
        const n = cb.dataset.measureName;
        if (t && n) {
            checkedMeasures.push({ table: t, name: n, type: 'measure' });
        }
    });

    columnBoxes.forEach(cb => {
        const t = cb.dataset.tableName;
        const n = cb.dataset.objectName;
        if (t && n) {
            checkedColumns.push({ table: t, name: n, type: 'column' });
        }
    });

    const total = checkedMeasures.length + checkedColumns.length;
    const elCount = document.getElementById('selection-count');
    if (elCount) elCount.innerText = `Selected: ${total}`;

    // 勾选度量值发生变化且血缘面板当前可见 → 立即刷新血缘（支持「多选度量值画全部血缘」）
    if (typeof handleLineageTab === 'function') {
        const lp = document.getElementById('tab-lineage');
        let visible = false;
        try { visible = !!lp && window.getComputedStyle(lp).display !== 'none'; } catch (_) { }
        if (visible) handleLineageTab();
    }

    if (typeof updateMultiSelectToolbar === 'function') updateMultiSelectToolbar();
    if (typeof updateBatchStatusUI === 'function') {
        updateBatchStatusUI();
    }
}

function updateBatchStatusUI() {
    if (typeof updateBatchStatus === 'function') {
        updateBatchStatus();
    }
}

// Splitter Dragging
function initSplitter() {
    const splitter = document.getElementById('model-splitter');
    const leftPanel = document.getElementById('model-left-panel');
    let isDragging = false;

    if (!splitter || !leftPanel) return;

    splitter.addEventListener('mousedown', function (e) {
        isDragging = true;
        splitter.classList.add('active');
        document.body.style.cursor = 'col-resize';
        e.preventDefault();
    });

    document.addEventListener('mousemove', function (e) {
        if (!isDragging) return;
        let newWidth = e.clientX - 240;
        if (newWidth < 200) newWidth = 200;
        if (newWidth > 600) newWidth = 600;
        leftPanel.style.width = newWidth + 'px';
    });

    document.addEventListener('mouseup', function (e) {
        if (isDragging) {
            isDragging = false;
            splitter.classList.remove('active');
            document.body.style.cursor = 'default';
        }
    });
}