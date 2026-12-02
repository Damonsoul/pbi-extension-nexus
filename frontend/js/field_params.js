/* ==============================================================
 * Field parameter(Power BI Field Parameters)GUI
 * --------------------------------------------------------------
 * Model Tools page: list existing field parameter tables, create, edit or delete them.
 * Modal: select measures and columns from the left, adjust display names and order on the right,
 *        and preview the DAX table constructor written to the model.
 * The real ParameterMetadata / GroupByColumns / sort column metadata is written by the backend
 * field_params.py in Power BI native structure; the frontend does not build TOM metadata.
 * ============================================================== */

var __fpState = {
    mode: 'create',          // 'create' | 'edit'
    tableName: '',
    items: [],               // [{label, table, name, type, order}]
    candidates: [],          // Available measures / columns in the model
    loaded: false
};

function fpEsc(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function fpToast(msg) {
    if (typeof showNexusToast === 'function') { showNexusToast(msg); return; }
    if (window.appBridge && window.appBridge.api && typeof window.appBridge.api.log_js_diagnostic === 'function') {
        window.appBridge.api.log_js_diagnostic('[FieldParam] ' + String(msg), { fallback: true }, 'warn');
    }
}

/* Use a JSON array as the unique key to avoid separator collisions in table/field names;
   fpEsc only needs to escape quotes for safe round-trips in HTML attributes. */
function fpItemKey(it) { return JSON.stringify([it.table, it.name]); }

function fpEscapeDaxString(s) { return String(s == null ? '' : s).replace(/"/g, '""'); }
function fpEscapeTable(s) { return String(s == null ? '' : s).replace(/'/g, "''"); }
function fpEscapeObject(s) { return String(s == null ? '' : s).replace(/]/g, ']]'); }

/** Client-side preview using the same rules as field_params.build_dax (display only). */
function fpBuildDaxPreview(items) {
    if (!items || !items.length) return '';
    var lines = items.map(function (it, i) {
        return '    ("' + fpEscapeDaxString(it.label || it.name) + '", NAMEOF(\'' +
            fpEscapeTable(it.table) + '\'[' + fpEscapeObject(it.name) + ']), ' + i + ')';
    });
    return '{\n' + lines.join(',\n') + '\n}';
}

function fpGetApi() {
    return (typeof appBridge !== 'undefined' && appBridge.api) ? appBridge.api : null;
}

/* ---------------------------------------------------------------
 * Model Tools page: field parameter list
 * --------------------------------------------------------------- */
async function refreshFieldParamList() {
    var box = document.getElementById('field-param-list');
    if (!box) return;
    var api = fpGetApi();
    if (!api || typeof api.list_field_parameters !== 'function') {
        box.innerHTML = '<div class="text-muted small">(Field parameter API is not available in this build)</div>';
        return;
    }
    box.innerHTML = '<div class="text-muted small">Loading field parameters…</div>';
    try {
        var res = await api.list_field_parameters();
        if (!res || !res.success) {
            var why = (res && res.msg) || 'Load failed';
            var cls = /Not connected|initializing/.test(why)
                ? 'text-muted small border rounded p-3'
                : 'alert alert-warning py-2 px-3 small mb-0';
            box.innerHTML = '<div class="' + cls + '">' + fpEsc(why) + '</div>';
            return;
        }
        var list = res.data || [];
        if (!list.length) {
            box.innerHTML = '<div class="text-muted small border rounded p-3">' +
                'No field parameters in this model yet. Click New field parameter and select the measures or columns to include in the slicer.</div>';
            return;
        }
        box.innerHTML = '<div class="d-flex flex-column gap-2">' + list.map(function (t) {
            var items = t.items || [];
            var chips = items.length
                ? items.map(function (it) {
                    return '<span class="badge fw-normal border text-body-secondary me-1 mb-1">' +
                        fpEsc(it.label) + ' <span class="opacity-75">· ' +
                        fpEsc(it.table) + '[' + fpEsc(it.name) + ']</span></span>';
                }).join('')
                : '<span class="text-muted small">(No items could be parsed)</span>';
            return '<div class="border rounded p-2 d-flex justify-content-between align-items-start gap-2 flex-wrap">' +
                '<div class="flex-grow-1" style="min-width:240px">' +
                '<div class="d-flex align-items-center gap-2 mb-1">' +
                '<i class="bi bi-sliders2 text-primary"></i>' +
                '<strong class="small">' + fpEsc(t.name) + '</strong>' +
                '<span class="badge bg-primary-subtle text-primary-emphasis">Field parameter</span>' +
                '<span class="text-muted small">' + items.length + ' fields</span>' +
                '</div><div>' + chips + '</div></div>' +
                '<div class="btn-group btn-group-sm flex-shrink-0">' +
                '<button type="button" class="btn btn-outline-primary" onclick="openFieldParamModal(' +
                fpEsc(JSON.stringify(t.name)) + ')"><i class="bi bi-pencil"></i> Edit</button>' +
                '<button type="button" class="btn btn-outline-danger" onclick="deleteFieldParameter(' +
                fpEsc(JSON.stringify(t.name)) + ')"><i class="bi bi-trash"></i> Delete</button>' +
                '</div></div>';
        }).join('') + '</div>';
        __fpState.loaded = true;
    } catch (e) {
        box.innerHTML = '<div class="alert alert-danger py-2 px-3 small mb-0">' + fpEsc(e) + '</div>';
    }
}

/* ---------------------------------------------------------------
 * Modal
 * --------------------------------------------------------------- */
async function openFieldParamModal(tableName) {
    var api = fpGetApi();
    if (!api) { fpToast('⚠️ Backend API unavailable'); return; }
    var isEdit = !!tableName;
    __fpState.mode = isEdit ? 'edit' : 'create';
    __fpState.tableName = isEdit ? tableName : '';
    __fpState.items = [];

    var title = document.getElementById('fp-title');
    var nameInput = document.getElementById('fp-name');
    var delBtn = document.getElementById('fp-delete');
    if (title) title.textContent = isEdit ? 'Edit field parameter' : 'New field parameter';
    if (nameInput) { nameInput.value = isEdit ? tableName : ''; nameInput.readOnly = isEdit; }
    if (delBtn) delBtn.classList.toggle('d-none', !isEdit);

    var cbox = document.getElementById('fp-candidates');
    if (cbox) cbox.innerHTML = '<div class="text-muted small p-2">Loading model fields…</div>';
    fpRenderItems();
    fpRenderPreview();

    var el = document.getElementById('fieldParamModal');
    if (el && window.bootstrap) bootstrap.Modal.getOrCreateInstance(el).show();

    try {
        var cres = await api.get_field_parameter_candidates();
        __fpState.candidates = (cres && cres.success && Array.isArray(cres.data)) ? cres.data : [];
        if (cres && !cres.success) fpToast('⚠️ Failed to load available fields: ' + (cres.msg || ''));
        if (isEdit) {
            var dres = await api.get_field_parameter(tableName);
            if (dres && dres.success) {
                var items = (dres.data && dres.data.items) || [];
                // Fill in type from candidates (DAX only stores references, not measure/column)
                __fpState.items = items.map(function (it) {
                    var hit = __fpState.candidates.find(function (c) {
                        return c.table === it.table && c.name === it.name;
                    });
                    return {
                        label: it.label || it.name,
                        table: it.table,
                        name: it.name,
                        type: hit ? hit.type : (it.type || ''),
                        order: it.order || 0
                    };
                });
            } else {
                fpToast('⚠️ Failed to load field parameter table: ' + ((dres && dres.msg) || ''));
            }
        }
    } catch (e) {
        fpToast('⚠️ Failed to load model fields:' + e);
    }
    fpRenderCandidates();
    fpRenderItems();
    fpRenderPreview();
}

function fpRenderCandidates() {
    var box = document.getElementById('fp-candidates');
    if (!box) return;
    var q = (document.getElementById('fp-search') || {}).value || '';
    q = q.trim().toLowerCase();
    var kind = (document.getElementById('fp-kind') || {}).value || 'all';
    var list = __fpState.candidates.filter(function (c) {
        if (kind !== 'all' && c.type !== kind) return false;
        if (!q) return true;
        return (c.table + ' ' + c.name + ' ' + (c.displayFolder || '')).toLowerCase().indexOf(q) >= 0;
    });
    var selected = {};
    __fpState.items.forEach(function (it) { selected[fpItemKey(it)] = true; });
    if (!__fpState.candidates.length) {
        box.innerHTML = '<div class="text-muted small p-2">No available fields found. Connect Power BI Desktop and refresh the model first.</div>';
        return;
    }
    if (!list.length) {
        box.innerHTML = '<div class="text-muted small p-2">No matching fields.</div>';
        return;
    }
    // Group by table
    var groups = {};
    list.forEach(function (c) { (groups[c.table] = groups[c.table] || []).push(c); });
    box.innerHTML = Object.keys(groups).sort().map(function (tname) {
        var rows = groups[tname].map(function (c, i) {
            var key = fpItemKey(c);
            var checked = selected[key] ? ' checked' : '';
            var icon = c.type === 'measure' ? 'bi-calculator text-warning' : 'bi-layout-three-columns text-info';
            return '<label class="list-group-item list-group-item-action d-flex align-items-center gap-2 py-1 px-2 border-0">' +
                '<input class="form-check-input mt-0 fp-cand-cb" type="checkbox" value="' + fpEsc(key) + '"' + checked +
                ' onchange="fpToggleCandidate(this)">' +
                '<i class="bi ' + icon + '"></i>' +
                '<span class="text-truncate small flex-grow-1" title="' + fpEsc(c.table + '[' + c.name + ']') + '">' +
                fpEsc(c.name) + '</span>' +
                (c.isHidden ? '<span class="badge bg-secondary-subtle text-secondary-emphasis">Hidden</span>' : '') +
                '</label>';
        }).join('');
        return '<div class="mb-1"><div class="small fw-semibold text-muted px-2 pt-1">' + fpEsc(tname) +
            ' <span class="fw-normal">(' + groups[tname].length + ')</span></div>' + rows + '</div>';
    }).join('');
}

function fpToggleCandidate(cb) {
    var key = cb.value;
    var hit = __fpState.candidates.find(function (c) { return fpItemKey(c) === key; });
    if (!cb.checked) {
        __fpState.items = __fpState.items.filter(function (it) { return fpItemKey(it) !== key; });
    } else if (hit) {
        var exists = __fpState.items.some(function (it) { return fpItemKey(it) === key; });
        if (!exists) {
            __fpState.items.push({ label: hit.name, table: hit.table, name: hit.name, type: hit.type, order: __fpState.items.length });
        }
    }
    __fpState.items.forEach(function (it, i) { it.order = i; });
    fpRenderItems();
    fpRenderPreview();
}

function fpRenderItems() {
    var box = document.getElementById('fp-items');
    if (!box) return;
    var count = document.getElementById('fp-count');
    if (count) count.textContent = __fpState.items.length + ' fields';
    if (!__fpState.items.length) {
        box.innerHTML = '<div class="text-muted small border rounded p-3 text-center">' +
            'Select measures or columns on the left to add them to the field parameter.</div>';
        return;
    }
    box.innerHTML = __fpState.items.map(function (it, i) {
        return '<div class="d-flex align-items-center gap-2 border rounded p-2 mb-1">' +
            '<span class="text-muted small" style="min-width:22px">' + (i + 1) + '</span>' +
            '<input type="text" class="form-control form-control-sm" style="max-width:180px" value="' +
            fpEsc(it.label) + '" aria-label="Display name" oninput="fpUpdateLabel(' + i + ', this.value)">' +
            '<span class="badge fw-normal border text-body-secondary text-truncate" title="' +
            fpEsc(it.table + '[' + it.name + ']') + '">' + fpEsc(it.table) + '[' + fpEsc(it.name) + ']</span>' +
            '<span class="badge ' + (it.type === 'measure' ? 'bg-warning-subtle text-warning-emphasis' : 'bg-info-subtle text-info-emphasis') + '">' +
            (it.type === 'measure' ? 'Measure' : 'Column') + '</span>' +
            '<div class="btn-group btn-group-sm ms-auto flex-shrink-0">' +
            '<button type="button" class="btn btn-outline-secondary" title="Move up" ' + (i === 0 ? 'disabled' : '') +
            ' onclick="fpMoveItem(' + i + ', -1)"><i class="bi bi-arrow-up"></i></button>' +
            '<button type="button" class="btn btn-outline-secondary" title="Move down" ' + (i === __fpState.items.length - 1 ? 'disabled' : '') +
            ' onclick="fpMoveItem(' + i + ', 1)"><i class="bi bi-arrow-down"></i></button>' +
            '<button type="button" class="btn btn-outline-danger" title="Remove" onclick="fpRemoveItem(' + i + ')">' +
            '<i class="bi bi-x-lg"></i></button></div></div>';
    }).join('');
}

function fpUpdateLabel(i, value) {
    if (__fpState.items[i]) __fpState.items[i].label = value;
    fpRenderPreview();
}

function fpMoveItem(i, delta) {
    var j = i + delta;
    if (j < 0 || j >= __fpState.items.length) return;
    var tmp = __fpState.items[i];
    __fpState.items[i] = __fpState.items[j];
    __fpState.items[j] = tmp;
    __fpState.items.forEach(function (it, k) { it.order = k; });
    fpRenderItems();
    fpRenderCandidates();
    fpRenderPreview();
}

function fpRemoveItem(i) {
    __fpState.items.splice(i, 1);
    __fpState.items.forEach(function (it, k) { it.order = k; });
    fpRenderItems();
    fpRenderCandidates();
    fpRenderPreview();
}

function fpRenderPreview() {
    var ta = document.getElementById('fp-dax-preview');
    if (ta) ta.value = fpBuildDaxPreview(__fpState.items);
}

async function saveFieldParameter() {
    var api = fpGetApi();
    if (!api) { fpToast('⚠️ Backend API unavailable'); return; }
    var nameInput = document.getElementById('fp-name');
    var tableName = __fpState.mode === 'edit' ? __fpState.tableName : ((nameInput && nameInput.value) || '').trim();
    if (!tableName) { fpToast('⚠️ Enter a parameter table name'); return; }
    if (!__fpState.items.length) { fpToast('⚠️ Select at least one field'); return; }
    var items = __fpState.items.map(function (it) {
        return { label: (it.label || it.name).trim() || it.name, table: it.table, name: it.name, type: it.type };
    });
    var saveBtn = document.getElementById('fp-save');
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving…'; }
    try {
        var res = __fpState.mode === 'edit'
            ? await api.update_field_parameter(tableName, items)
            : await api.create_field_parameter(tableName, items);
        if (res && res.success) {
            fpToast('✅ ' + (res.msg || 'Field parameter saved'));
            var el = document.getElementById('fieldParamModal');
            if (el && window.bootstrap) bootstrap.Modal.getOrCreateInstance(el).hide();
            await refreshFieldParamList();
            if (typeof initModelView === 'function') initModelView();
        } else {
            fpToast('❌ ' + ((res && res.msg) || 'Save failed'));
        }
    } catch (e) {
        fpToast('❌ Save failed:' + e);
    } finally {
        if (saveBtn) { saveBtn.disabled = false; saveBtn.innerHTML = '<i class="bi bi-check2"></i> Save to model'; }
    }
}

async function deleteFieldParameter(tableName) {
    var api = fpGetApi();
    if (!api) { fpToast('⚠️ Backend API unavailable'); return; }
    var ok = await nexusConfirm('Delete field parameter table "' + tableName + '"? This cannot be undone.', 'Delete field parameter');
    if (!ok) return;
    try {
        var res = await api.delete_field_parameter(tableName);
        if (res && res.success) {
            fpToast('✅ ' + (res.msg || 'Deleted'));
            var el = document.getElementById('fieldParamModal');
            if (el && window.bootstrap) bootstrap.Modal.getOrCreateInstance(el).hide();
            await refreshFieldParamList();
            if (typeof initModelView === 'function') initModelView();
        } else {
            fpToast('❌ ' + ((res && res.msg) || 'Delete failed'));
        }
    } catch (e) {
        fpToast('❌ Delete failed:' + e);
    }
}
