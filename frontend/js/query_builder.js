// ============================================================================
// Query builder (Query Builder) —— 已融合进「DAX 查询」Tab
// 把维度列 / 度量值从模型树拖入两个放置区，一键：
//   · 生成查询：写出 EVALUATE SUMMARIZECOLUMNS(...) 到 DAX 输入框
//   · 打包度量值：用 TOJSON(...) 把表格封装为 JSON 文本度量值并添加到模型
// 复用 model_tree.js 的 dragstart application/json 负载：
//   { kind: 'column'|'measure'|'table', table, name, displayFolder }
// 复用 model_funcs.js 的 refreshDaxHighlight 刷新高亮。
// ============================================================================

(function () {
    'use strict';

    // ---- 状态 ----
    var qb = {
        columns: [],   // 维度列（分组）: {table,name,dataType}
        measures: []   // 度量值: {table,name}
    };

    // ---- 标识符引用 ----
    function qbQuoteTable(t) {
        // DAX 规范：表名必须始终用单引号包裹（如 'Date'）。
        // 否则当表名是 Date / Value / Table 等保留关键字时，生成的
        // SUMMARIZECOLUMNS 等查询会因关键字冲突解析失败（例：'Date'[Date] 不能写成 Date[Date]）。
        t = String(t == null ? '' : t);
        // 已是单引号包裹（防御双重包裹）则原样返回
        if (/^'.*'$/.test(t)) return t;
        // 内部单引号转义为两个单引号，再整体包裹
        return "'" + t.replace(/'/g, "''") + "'";
    }
    function qbColRef(c) { return qbQuoteTable(c.table) + '[' + c.name + ']'; }
    function qbMeasRef(m) { return '[' + m.name + ']'; }

    // 用 modelData 补全列的 dataType（drag payload 不含 dataType）
    function qbEnrich(p) {
        if (p.kind === 'column') {
            var md = (typeof modelData !== 'undefined') ? modelData : [];
            for (var i = 0; i < md.length; i++) {
                if (md[i].name !== p.table) continue;
                var ch = md[i].children || [];
                for (var j = 0; j < ch.length; j++) {
                    if (ch[j].type === 'column' && ch[j].name === p.name) {
                        p.dataType = ch[j].dataType;
                        break;
                    }
                }
                break;
            }
        }
        return p;
    }

    function qbHas(list, p) {
        for (var i = 0; i < list.length; i++) {
            if (list[i].table === p.table && list[i].name === p.name) return true;
        }
        return false;
    }

    // ---- 生成表表达式（不含 EVALUATE；供「生成查询」与「打包度量值」共用）----
    function qbGetTableExpr() {
        var args = [];
        qb.columns.forEach(function (c) { args.push('    ' + qbColRef(c)); });
        qb.measures.forEach(function (m) { args.push('    "' + m.name + '", ' + qbMeasRef(m)); });
        if (qb.columns.length) {
            // 有维度列：SUMMARIZECOLUMNS（列先、度量值后）
            return 'SUMMARIZECOLUMNS (\n' + args.join(',\n') + '\n)';
        }
        // 仅度量值：用 ROW 返回单行表
        return 'ROW (\n' + args.join(',\n') + '\n)';
    }

    // 生成可执行的 DAX 查询（EVALUATE 开头）
    function qbGenerate() {
        if (!qb.columns.length && !qb.measures.length) return '';
        return 'EVALUATE\n' + qbGetTableExpr();
    }

    function escapeHtml(s) {
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    // ---- 渲染 ----
    function qbRenderColumns() {
        var el = document.getElementById('qb-columns-list');
        if (!el) return;
        if (!qb.columns.length) { el.innerHTML = '<div class="qb-empty">Drop columns here</div>'; return; }
        el.innerHTML = qb.columns.map(function (c, i) {
            return '<span class="qb-chip" data-i="' + i + '">' +
                '<span class="qb-chip-ref">' + escapeHtml(qbColRef(c)) + '</span>' +
                '<button class="qb-chip-x" title="Remove" onclick="qbRemove(\'columns\',' + i + ')">&times;</button>' +
                '</span>';
        }).join('');
    }

    function qbRenderMeasures() {
        var el = document.getElementById('qb-measures-list');
        if (!el) return;
        if (!qb.measures.length) { el.innerHTML = '<div class="qb-empty">Drop measures here</div>'; return; }
        el.innerHTML = qb.measures.map(function (m, i) {
            return '<span class="qb-chip qb-chip-meas" data-i="' + i + '">' +
                '<span class="qb-chip-ref">' + escapeHtml('[' + m.name + ']') + '</span>' +
                '<button class="qb-chip-x" title="Remove" onclick="qbRemove(\'measures\',' + i + ')">&times;</button>' +
                '</span>';
        }).join('');
    }

    function qbRenderAll() {
        qbRenderColumns();
        qbRenderMeasures();
    }

    // ---- 拖放 ----
    function qbAdd(p, accept) {
        p = qbEnrich(p);
        if (accept === 'column') {
            if (p.kind !== 'column') { if (window.toast) toast('Only columns can be dropped here'); return; }
            if (qbHas(qb.columns, p)) { if (window.toast) toast('Column already added'); return; }
            qb.columns.push({ table: p.table, name: p.name, dataType: p.dataType });
            qbRenderColumns();
        } else if (accept === 'measure') {
            if (p.kind !== 'measure') { if (window.toast) toast('Only measures can be dropped here'); return; }
            if (qbHas(qb.measures, p)) { if (window.toast) toast('Measure already added'); return; }
            qb.measures.push({ table: p.table, name: p.name });
            qbRenderMeasures();
        }
    }

    function qbAttachDrop(zoneId, accept) {
        var z = document.getElementById(zoneId);
        if (!z) return;
        z.addEventListener('dragover', function (e) {
            if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, 'application/json') >= 0) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                z.classList.add('qb-drag');
            }
        });
        z.addEventListener('dragleave', function () { z.classList.remove('qb-drag'); });
        z.addEventListener('drop', function (e) {
            z.classList.remove('qb-drag');
            var json = '';
            try { json = e.dataTransfer.getData('application/json'); } catch (_) { }
            if (!json) return;
            e.preventDefault();
            var p; try { p = JSON.parse(json); } catch (_) { return; }
            qbAdd(p, accept);
        });
    }

    // ---- 全局操作（inline 调用）----
    window.qbRemove = function (list, i) {
        if (list === 'columns') { qb.columns.splice(i, 1); qbRenderColumns(); }
        else if (list === 'measures') { qb.measures.splice(i, 1); qbRenderMeasures(); }
    };

    window.qbClear = function () {
        qb.columns = []; qb.measures = [];
        qbRenderAll();
    };

    // 生成查询 -> 写入 DAX 输入框
    window.qbGenerateNow = function () {
        if (!qb.columns.length && !qb.measures.length) {
            if (window.toast) toast('Drag a column or measure from the model tree first');
            return;
        }
        var q = qbGenerate();
        var ta = document.getElementById('dax-query-input');
        if (ta) {
            ta.value = q;
            if (typeof window.refreshDaxHighlight === 'function') window.refreshDaxHighlight(ta);
        }
        if (window.toast) toast('Query generated in the DAX editor');
    };

    // 打包度量值 -> TOJSON( 表表达式 ) 度量值，添加到模型
    window.qbPackageMeasure = async function () {
        if (!qb.columns.length && !qb.measures.length) {
            if (window.toast) toast('Drag a column or measure first');
            return;
        }
        var nameEl = document.getElementById('qb-measure-name');
        var name = nameEl ? nameEl.value.trim() : '';
        if (!name) {
            if (window.toast) toast('Enter a measure bundle name');
            if (nameEl) nameEl.focus();
            return;
        }
        // Max rows：TOJSON 第二个参数 MaxRows，默认 10000
        var maxRowsEl = document.getElementById('qb-measure-maxrows');
        var maxRowsRaw = maxRowsEl ? maxRowsEl.value.trim() : '';
        var maxRows = parseInt(maxRowsRaw, 10);
        if (isNaN(maxRows) || maxRows < 1) maxRows = 10000;
        // 目标表：优先第一个度量值所在表，其次第一个列所在表，最后模型首表
        var table = qb.measures.length ? qb.measures[0].table
            : (qb.columns.length ? qb.columns[0].table : qbFirstTable());
        if (!table) {
            if (window.toast) toast('Cannot determine the target table; connect and refresh the model first');
            return;
        }
        var tableExpr = qbGetTableExpr();
        var def = 'TOJSON (\n    ' + tableExpr.replace(/\n/g, '\n    ') + '\n    , ' + maxRows + '\n)';

        try {
            var res = await appBridge.api.add_measure(table, name, def, null, null, null, false, true);
            if (res && res.success) {
                if (window.toast) toast('Measure added: ' + name + ' (table: ' + table + ')');
                if (typeof initModelView === 'function') await initModelView();
                if (typeof selectTreeItemByRef === 'function') selectTreeItemByRef(table, name, 'measure');
            } else {
                if (window.toast) toast('Add failed: ' + (res ? res.msg : 'Unknown error'));
            }
        } catch (e) {
            if (window.toast) toast('Call failed: ' + e);
        }
    };

    function qbFirstTable() {
        var md = (typeof modelData !== 'undefined') ? modelData : [];
        return md.length ? md[0].name : '';
    }

    // ---- 初始化 ----
    var qbReady = false;
    window.initQueryBuilder = function () {
        if (qbReady) return;
        qbReady = true;
        qbAttachDrop('qb-columns-zone', 'column');
        qbAttachDrop('qb-measures-zone', 'measure');
        qbRenderAll();
    };

    // 兜底：页面 DOM Ready即初始化（放置区现在常驻于 DAX 查询 Tab）
    if (document.readyState !== 'loading') initQueryBuilder();
    else document.addEventListener('DOMContentLoaded', initQueryBuilder);

})();
