/* ==============================================================
 * Model health (Best Practice Analyzer) GUI
 * --------------------------------------------------------------
 * Model page tab: one-click scan of the local model (connected
 * Power BI Desktop model via XMLA, or the PBIP project folder
 * when offline), findings grouped by severity, and fixes for
 * fixable items. Every write goes through bpa_apply_fix and is
 * confirmed with nexusConfirm first; the scan is re-run after a
 * fix so the list always reflects the current model.
 *
 * 文案全部来自单一来源字典 frontend/lang/*.json：
 *   · 界面静态文案：model_health.* key（nexusDict.t(key, lang)）
 *   · Rust 返回的 finding/fix 文案：带错误码标记 [[nx:CODE|params]]中文，
 *     由 i18n_errors.js 的 localize(text, lang) 按语言渲染
 * ============================================================== */
(function () {
    "use strict";

    var state = {
        result: null,
        filter: "all",
        busy: false,
        applying: false,
        error: "",
        notice: "",
        noticeKind: "info",
        autoTried: false,
    };

    var SEV_LABEL = {
        error: "model_health.severity_error",
        warning: "model_health.severity_warning",
        suggestion: "model_health.severity_suggestion",
        info: "model_health.severity_info",
    };
    var SEV_CLASS = {
        error: "bg-danger",
        warning: "bg-warning text-dark",
        suggestion: "bg-info text-dark",
        info: "bg-secondary",
    };
    var TYPE_LABEL = {
        table: "model_health.type_table",
        column: "model_health.type_column",
        measure: "model_health.type_measure",
        relationship: "model_health.type_relationship",
    };

    function esc(s) {
        return String(s == null ? "" : s)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }

    function getLang() {
        try {
            if (window.I18n && typeof window.I18n.getLang === "function") {
                return window.I18n.getLang() === "en" ? "en" : "zh";
            }
        } catch (_) {}
        return "zh";
    }

    // 字典取词：key → 指定语言文案；字典未加载时回退 key 本身。
    function mhTr(key, lang) {
        var l = lang || getLang();
        try {
            if (window.nexusDict && typeof window.nexusDict.t === "function") {
                var v = window.nexusDict.t(key, l);
                if (typeof v === "string" && v) return v;
            }
        } catch (_) {}
        return key;
    }

    // 模板取词：把 {name} 占位符替换为 vars 里的值。
    function mhFmt(key, vars, lang) {
        return mhTr(key, lang).replace(/\{(\w+)\}/g, function (_, k) {
            return (vars && Object.prototype.hasOwnProperty.call(vars, k)) ? String(vars[k]) : "";
        });
    }

    // Rust 错误/提示文案（带 [[nx:CODE]] 标记）按语言本地化；无标记文本原样返回。
    function mhLocalize(text, lang) {
        var s = (text == null) ? "" : String(text);
        if (!s) return s;
        try {
            if (window.nexusErrorI18n && typeof window.nexusErrorI18n.localize === "function") {
                return window.nexusErrorI18n.localize(s, lang || getLang());
            }
        } catch (_) {}
        return s;
    }

    function severityLabel(sev, lang) {
        var key = SEV_LABEL[sev];
        return key ? mhTr(key, lang) : sev;
    }

    function severityClass(sev) {
        return SEV_CLASS[sev] || "bg-secondary";
    }

    function typeLabel(type, lang) {
        var key = TYPE_LABEL[type];
        return key ? mhTr(key, lang) : (type || "");
    }

    function messageFor(finding, lang) {
        var l = lang || getLang();
        if (!finding) return "";
        return mhLocalize(finding.message || "", l);
    }

    function fixSummary(fix, lang) {
        var l = lang || getLang();
        if (!fix) return "";
        return mhLocalize(fix.summary || "", l);
    }

    function filterFindings(findings, filter) {
        var list = Array.isArray(findings) ? findings : [];
        if (!filter || filter === "all") return list.slice();
        if (filter === "fixable") {
            return list.filter(function (f) { return !!(f && f.fixable && f.fix); });
        }
        return list.filter(function (f) { return f && f.severity === filter; });
    }

    function summaryOf(result) {
        var s = (result && result.summary) || {};
        return {
            total: s.total || 0,
            error: s.error || 0,
            warning: s.warning || 0,
            suggestion: s.suggestion || 0,
            info: s.info || 0,
            fixable: s.fixable || 0,
        };
    }

    function renderSummaryHtml(result, lang) {
        var l = lang || getLang();
        var s = summaryOf(result);
        var items = [
            ["all", s.total, mhTr("model_health.summary_all", l), "bg-body-secondary text-body"],
            ["error", s.error, severityLabel("error", l), "bg-danger"],
            ["warning", s.warning, severityLabel("warning", l), "bg-warning text-dark"],
            ["suggestion", s.suggestion, severityLabel("suggestion", l), "bg-info text-dark"],
            ["info", s.info, severityLabel("info", l), "bg-secondary"],
            ["fixable", s.fixable, mhTr("model_health.summary_fixable", l), "bg-primary"],
        ];
        return items.map(function (it) {
            return '<span class="badge ' + it[3] + ' fw-normal" data-mh-summary="' + it[0] + '">' +
                esc(it[2]) + ' ' + esc(it[1]) + '</span>';
        }).join("");
    }

    function renderFiltersHtml(result, filter, lang) {
        var l = lang || getLang();
        var s = summaryOf(result);
        var defs = [
            ["all", mhTr("model_health.filter_all", l), s.total],
            ["error", severityLabel("error", l), s.error],
            ["warning", severityLabel("warning", l), s.warning],
            ["suggestion", severityLabel("suggestion", l), s.suggestion],
            ["info", severityLabel("info", l), s.info],
            ["fixable", mhTr("model_health.filter_fixable", l), s.fixable],
        ];
        return defs.map(function (d) {
            var active = (filter || "all") === d[0] ? " active" : "";
            return '<button type="button" class="btn btn-outline-secondary' + active +
                '" data-mh-filter="' + d[0] + '" onclick="mhSetFilter(\'' + d[0] + '\')">' +
                esc(d[1]) + ' (' + esc(d[2]) + ')</button>';
        }).join("");
    }

    function renderFindingHtml(f, idx, lang, applying) {
        var sev = f.severity || "info";
        var type = f.object_type || "";
        var target = f.object && f.object !== f.table ? (f.table + " · " + f.object) : (f.table || f.object || "");
        var fixHtml = "";
        if (f.fixable && f.fix) {
            var summary = fixSummary(f.fix, lang);
            if (summary) {
                fixHtml = '<div class="small text-muted mt-1 text-break" data-mh-fix-summary="' + esc(idx) + '">' +
                    '<i class="bi bi-lightbulb me-1"></i>' + esc(summary) + '</div>';
            }
            fixHtml += '<button type="button" class="btn btn-sm btn-outline-primary flex-shrink-0" data-mh-fix="' + esc(idx) +
                '" onclick="applyModelHealthFix(' + esc(idx) + ')"' + (applying ? ' disabled' : '') + '>' +
                '<i class="bi bi-wrench-adjustable me-1"></i>' + esc(mhTr("model_health.fix", lang)) + '</button>';
        }
        return '<div class="border rounded p-2 d-flex gap-2 align-items-start" data-mh-rule="' + esc(f.rule_id) +
            '" data-mh-sev="' + esc(sev) + '" data-mh-index="' + esc(idx) + '">' +
            '<span class="badge ' + severityClass(sev) + ' flex-shrink-0">' + esc(severityLabel(sev, lang)) + '</span>' +
            '<div class="flex-grow-1" style="min-width:0">' +
            '<div class="d-flex flex-wrap align-items-center gap-2 small">' +
            '<code class="text-body-secondary">' + esc(f.rule_id) + '</code>' +
            '<span class="badge fw-normal border text-body-secondary">' + esc(typeLabel(type, lang)) + '</span>' +
            '<strong class="text-break">' + esc(target) + '</strong>' +
            '</div>' +
            '<div class="small mt-1 text-break" data-mh-message="' + esc(idx) + '">' + esc(messageFor(f, lang)) + '</div>' +
            fixHtml +
            '</div>' +
            '</div>';
    }

    function renderFindingsHtml(result, opts) {
        opts = opts || {};
        var l = opts.lang || getLang();
        var filter = opts.filter || "all";
        var applying = !!opts.applying;
        var all = (result && Array.isArray(result.findings)) ? result.findings : [];
        var rows = [];
        all.forEach(function (f, idx) {
            if (!f) return;
            var include = filter === "all"
                || (filter === "fixable" ? !!(f.fixable && f.fix) : f.severity === filter);
            if (!include) return;
            rows.push(renderFindingHtml(f, idx, l, applying));
        });
        if (!rows.length) {
            var msg = all.length
                ? mhTr("model_health.empty_filtered", l)
                : mhTr("model_health.empty_healthy", l);
            return '<div class="text-muted small border rounded p-3" data-mh-empty="1">' + esc(msg) + '</div>';
        }
        return rows.join("");
    }

    function renderStatusText(lang) {
        var l = lang || getLang();
        if (state.error) return state.error;
        if (state.notice) return state.notice;
        if (state.busy) return mhTr("model_health.scanning", l);
        if (state.applying) return mhTr("model_health.applying", l);
        return "";
    }

    function sourceText(result, lang) {
        if (!result || !result.success) return "";
        var l = lang || getLang();
        var st = result.stats || {};
        var src = result.source === "live"
            ? mhTr("model_health.source_live", l)
            : mhTr("model_health.source_pbip", l);
        return mhTr("model_health.source_prefix", l) + src + " · " + (result.source_label || "") +
            " · " + mhTr("model_health.count_tables", l) + " " + (st.tables || 0) +
            " / " + mhTr("model_health.count_columns", l) + " " + (st.columns || 0) +
            " / " + mhTr("model_health.count_measures", l) + " " + (st.measures || 0) +
            " / " + mhTr("model_health.count_relationships", l) + " " + (st.relationships || 0);
    }

    function api() {
        return (window.appBridge && window.appBridge.api) ? window.appBridge.api : null;
    }

    function mhToast(msg) {
        try {
            if (typeof showNexusToast === "function") { showNexusToast(msg); return; }
        } catch (_) {}
    }

    function render() {
        if (typeof document === "undefined" || !document.getElementById) return;
        var l = getLang();
        var res = state.result;

        var src = document.getElementById("mh-source");
        if (src) src.textContent = sourceText(res, l);

        var status = document.getElementById("mh-status");
        if (status) {
            var text = renderStatusText(l);
            var cls = "small mb-2";
            if (text) {
                if (state.error) cls = "small alert alert-danger py-2 px-3 mb-2";
                else if (state.notice) cls = "small alert alert-" + (state.noticeKind || "info") + " py-2 px-3 mb-2";
                else cls = "small text-muted mb-2";
            }
            status.className = cls;
            status.textContent = text;
        }

        var sum = document.getElementById("mh-summary");
        if (sum) sum.innerHTML = res && res.success ? renderSummaryHtml(res, l) : "";

        var filters = document.getElementById("mh-filters");
        if (filters) filters.innerHTML = res && res.success ? renderFiltersHtml(res, state.filter, l) : "";

        var list = document.getElementById("mh-list");
        if (list) {
            if (res && res.success) {
                list.innerHTML = renderFindingsHtml(res, { filter: state.filter, lang: l, applying: state.applying || state.busy });
            } else if (state.busy) {
                list.innerHTML = '<div class="text-muted small">' + esc(mhTr("model_health.scanning", l)) + '</div>';
            } else {
                list.innerHTML = "";
            }
        }

        var scanBtn = document.getElementById("mh-scan-btn");
        if (scanBtn) scanBtn.disabled = !!state.busy || !!state.applying;

        var fixAll = document.getElementById("mh-fixall-btn");
        if (fixAll) {
            var fixable = res && res.success ? filterFindings(res.findings, "fixable").length : 0;
            fixAll.disabled = !fixable || !!state.busy || !!state.applying;
        }
    }

    async function scanInternal(keepMessages) {
        if (!keepMessages) {
            state.error = "";
            state.notice = "";
        }
        var a = api();
        if (!a || typeof a.bpa_scan !== "function") {
            state.error = mhTr("model_health.api_unavailable", getLang());
            return false;
        }
        try {
            var r = await a.bpa_scan();
            if (!r || r.success === false) {
                var m = (r && r.msg) ? mhLocalize(r.msg, getLang()) : mhTr("model_health.scan_failed", getLang());
                state.error = state.error ? state.error + " · " + m : m;
                return false;
            }
            state.result = r;
            return true;
        } catch (e) {
            var raw = (e && e.message) || e || "Scan failed";
            var em = mhLocalize(String(raw), getLang());
            state.error = state.error ? state.error + " · " + em : em;
            return false;
        }
    }

    async function runModelHealthScan() {
        if (state.busy || state.applying) return;
        state.autoTried = true;
        state.busy = true;
        render();
        await scanInternal(false);
        state.busy = false;
        render();
    }

    function initModelHealth() {
        if (typeof window.addEventListener === "function") {
            if (!window.__mhLangBound) {
                window.__mhLangBound = true;
                window.addEventListener("nexus:langchange", function () { render(); });
            }
        }
        if (!state.autoTried && !state.result) {
            runModelHealthScan();
        } else {
            render();
        }
    }

    function mhSetFilter(f) {
        state.filter = f || "all";
        render();
    }

    async function confirmFix(f, l) {
        var msg = mhTr("model_health.confirm_fix", l) + "\n\n" + fixSummary(f.fix, l);
        var title = mhTr("model_health.title", l);
        try {
            if (typeof window.nexusConfirm === "function") return !!(await window.nexusConfirm(msg, title));
            if (typeof nexusConfirm === "function") return !!(await nexusConfirm(msg, title));
        } catch (_) {}
        return false;
    }

    async function confirmFixAll(count, l) {
        var msg = mhFmt("model_health.confirm_fix_all", { count: count }, l) +
            "\n\n" + mhTr("model_health.confirm_fix_all_note", l);
        var title = mhTr("model_health.title", l);
        try {
            if (typeof window.nexusConfirm === "function") return !!(await window.nexusConfirm(msg, title));
            if (typeof nexusConfirm === "function") return !!(await nexusConfirm(msg, title));
        } catch (_) {}
        return false;
    }

    async function applyOne(idx) {
        var a = api();
        var res = state.result;
        var f = (res && res.findings) ? res.findings[idx] : null;
        var l = getLang();
        if (!a || typeof a.bpa_apply_fix !== "function") {
            return { ok: false, msg: mhTr("model_health.fix_api_unavailable", l) };
        }
        if (!f || !f.fixable || !f.fix) {
            return { ok: false, msg: mhTr("model_health.not_fixable", l) };
        }
        try {
            var r = await a.bpa_apply_fix(f.fix);
            if (!r || r.success === false) {
                var m = (r && r.msg) ? mhLocalize(r.msg, l) : mhTr("model_health.fix_failed", l);
                return { ok: false, msg: m };
            }
            return { ok: true, changed: !!r.changed, msg: r.message ? mhLocalize(r.message, l) : "" };
        } catch (e) {
            return { ok: false, msg: mhLocalize(String((e && e.message) || e || "Fix failed"), l) };
        }
    }

    async function applyModelHealthFix(idx) {
        if (state.busy || state.applying) return;
        var res = state.result;
        var f = (res && res.findings) ? res.findings[idx] : null;
        if (!f || !f.fixable || !f.fix) return;
        var l = getLang();
        if (!await confirmFix(f, l)) return;

        state.applying = true;
        state.error = "";
        state.notice = "";
        render();
        var r = await applyOne(idx);
        state.applying = false;
        if (!r.ok) {
            state.error = mhTr("model_health.fix_failed_prefix", l) + r.msg;
            render();
            return;
        }
        state.notice = (r.changed ? mhTr("model_health.fixed_prefix", l) : mhTr("model_health.no_change_prefix", l)) +
            fixSummary(f.fix, l);
        state.noticeKind = "success";
        state.busy = true;
        render();
        await scanInternal(true);
        state.busy = false;
        render();
        mhToast(state.notice);
    }

    async function applyAllModelHealthFixes() {
        if (state.busy || state.applying) return;
        var res = state.result;
        var fixable = filterFindings(res && res.findings, "fixable");
        if (!fixable.length) return;
        var l = getLang();
        if (!await confirmFixAll(fixable.length, l)) return;

        state.applying = true;
        state.error = "";
        state.notice = "";
        render();
        var done = 0;
        var failed = [];
        var findings = (res && res.findings) || [];
        for (var i = 0; i < findings.length; i++) {
            var f = findings[i];
            if (!f || !f.fixable || !f.fix) continue;
            var r = await applyOne(i);
            if (r.ok) {
                done++;
            } else {
                failed.push({ label: fixSummary(f.fix, l) || f.object || f.rule_id, msg: r.msg });
            }
        }
        state.applying = false;
        if (failed.length) {
            state.error = mhFmt("model_health.fix_all_summary_failed", { done: done, failed: failed.length }, l) +
                failed.map(function (x) { return (x.label ? x.label + " — " : "") + x.msg; }).join("; ");
        } else {
            state.notice = mhFmt("model_health.fix_all_summary", { done: done }, l);
            state.noticeKind = "success";
        }
        state.busy = true;
        render();
        await scanInternal(true);
        state.busy = false;
        render();
        if (state.notice) mhToast(state.notice);
    }

    window.NexusModelHealth = {
        severityLabel: severityLabel,
        severityClass: severityClass,
        typeLabel: typeLabel,
        messageFor: messageFor,
        fixSummary: fixSummary,
        filterFindings: filterFindings,
        summaryOf: summaryOf,
        renderSummaryHtml: renderSummaryHtml,
        renderFiltersHtml: renderFiltersHtml,
        renderFindingsHtml: renderFindingsHtml,
        renderStatusText: renderStatusText,
        sourceText: sourceText,
        getState: function () { return state; },
        resetForTest: function () {
            state.result = null;
            state.filter = "all";
            state.busy = false;
            state.applying = false;
            state.error = "";
            state.notice = "";
            state.noticeKind = "info";
            state.autoTried = false;
        },
    };

    window.initModelHealth = initModelHealth;
    window.runModelHealthScan = runModelHealthScan;
    window.mhSetFilter = mhSetFilter;
    window.applyModelHealthFix = applyModelHealthFix;
    window.applyAllModelHealthFixes = applyAllModelHealthFixes;
})();
