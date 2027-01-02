// ============================================================
// i18n_errors.js — Rust 错误码 → 界面语言文案（字典驱动）
// ------------------------------------------------------------
// 单一来源字典：frontend/lang/zh.json 与 frontend/lang/en.json（扁平 key）。
//   · Rust 错误码 CMD_* / CLOUD_* / AGENT_* / FP_* → errors.<code 小写>
//   · Rust 对话收尾说明 CHAT_*                     → chat.<去掉 CHAT_ 后小写>
//   · error_hints 分类码（auth / quota / ...）      → chat.error.<code>
//   · 未收录的中文错误                              → errors.generic
// Rust 侧用 `src/core/i18n_err.rs` 的 nx_err / nx_errp 给错误文案加稳定
// 错误码标记：`[[nx:CODE]]中文原文` 或 `[[nx:CODE|<base64url(JSON 参数)>]]中文原文`。
// 中文原文只作 fallback：前端按当前语言查字典；查不到时中文界面显示原文，
// 英文界面显示 errors.generic（保证英文界面不出现中文）。
// 对话错误（error_hints）沿用 `<!--nx-error:CODE-->` 标记。
//
// 字典加载顺序：window.__nexusLangData（测试注入）→ 同步 XHR（Tauri WebView 内
// 本地资源，保证脚本加载后立即可用）→ 异步 fetch 兜底。
// 同时暴露 window.nexusDict，供 nexus-i18n.js 的 nexusT / DOM 翻译按 key 取词。
// ============================================================
(function () {
    "use strict";

    var CODE_MARK = "[[nx:";
    var CHAT_MARK = "<!--nx-error:";
    var CJK_RE = /[\u4e00-\u9fff]/;
    var FALLBACK_GENERIC_EN = "The operation failed. Switch the interface language to Chinese to see the original message.";

    // 语言 → 扁平字典（key → 文案）
    var LANGS = { zh: {}, en: {} };
    var loaded = false;

    function hasCJK(s) { return CJK_RE.test(s || ""); }

    function currentLang() {
        try {
            if (window.I18n && typeof window.I18n.getLang === "function") {
                return window.I18n.getLang() === "en" ? "en" : "zh";
            }
        } catch (e) { /* 忽略 */ }
        try { return localStorage.getItem("nexus_ui_lang") === "en" ? "en" : "zh"; } catch (e) { return "zh"; }
    }

    function isDict(obj) { return obj && typeof obj === "object" && !Array.isArray(obj); }

    function applyData(data) {
        if (!isDict(data)) return false;
        var ok = false;
        if (isDict(data.zh)) { LANGS.zh = data.zh; ok = true; }
        if (isDict(data.en)) { LANGS.en = data.en; ok = true; }
        if (ok) loaded = true;
        return ok;
    }

    function dictUrl(file) {
        // 字典位于 frontend/lang/，与 index.html 同级：以文档 baseURI 为基准解析
        // （不能用脚本自身路径，脚本在 frontend/js/ 下会解析成 js/lang/...）。
        var base = "lang/" + file;
        try {
            var docBase = document.baseURI || (location && location.href);
            if (docBase) return new URL(base, docBase).href;
        } catch (e) { /* 忽略 */ }
        return base;
    }

    function parseJson(text) {
        if (!text) return null;
        try { return JSON.parse(text); } catch (e) { return null; }
    }

    function loadSyncXhr() {
        if (typeof XMLHttpRequest !== "function") return false;
        try {
            var x1 = new XMLHttpRequest();
            x1.open("GET", dictUrl("zh.json"), false);
            x1.send(null);
            var d1 = parseJson(x1.responseText);
            var x2 = new XMLHttpRequest();
            x2.open("GET", dictUrl("en.json"), false);
            x2.send(null);
            var d2 = parseJson(x2.responseText);
            if (d1 && d2) return applyData({ zh: d1, en: d2 });
        } catch (e) { /* 某些环境禁止同步 XHR，走异步兜底 */ }
        return false;
    }

    function loadAsyncFetch() {
        if (typeof fetch !== "function") return;
        try {
            Promise.all([
                fetch(dictUrl("zh.json")).then(function (r) { return r.json(); }),
                fetch(dictUrl("en.json")).then(function (r) { return r.json(); })
            ]).then(function (arr) {
                applyData({ zh: arr[0], en: arr[1] });
            }).catch(function () { /* 字典加载失败：保留 fallback 行为 */ });
        } catch (e) { /* 忽略 */ }
    }

    function initDict() {
        if (applyData(window.__nexusLangData)) return;
        if (loadSyncXhr()) return;
        loadAsyncFetch();
    }
    initDict();

    // ------------------------------------------------------------
    // 按 key 取词（nexus-i18n.js 的 nexusT / DOM 翻译共用）
    // ------------------------------------------------------------
    function t(key, lang) {
        if (!key) return undefined;
        var l = (lang === "en" || lang === "zh") ? lang : currentLang();
        var d = LANGS[l];
        if (d && Object.prototype.hasOwnProperty.call(d, key)) return d[key];
        return undefined;
    }

    window.nexusDict = {
        t: t,
        has: function (key) {
            return Object.prototype.hasOwnProperty.call(LANGS.zh, key) ||
                Object.prototype.hasOwnProperty.call(LANGS.en, key);
        },
        loaded: function () { return loaded; },
        reload: function () { loaded = false; initDict(); return loaded; }
    };

    // ------------------------------------------------------------
    // 错误码 → 字典 key
    // ------------------------------------------------------------
    function keyForCode(code) {
        var c = String(code || "");
        if (c.indexOf("CHAT_") === 0) return "chat." + c.slice(5).toLowerCase();
        return "errors." + c.toLowerCase();
    }

    function chatErrorKey(code) { return "chat.error." + String(code || ""); }

    function genericEn() {
        var v = t("errors.generic", "en");
        return (typeof v === "string" && v) ? v : FALLBACK_GENERIC_EN;
    }

    function b64DecodeUtf8(b64) {
        if (!b64) return "";
        var s = String(b64).replace(/-/g, "+").replace(/_/g, "/");
        while (s.length % 4) s += "=";
        var bin = (typeof atob === "function") ? atob(s) : "";
        if (typeof TextDecoder === "function") {
            var bytes = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            return new TextDecoder("utf-8").decode(bytes);
        }
        try { return decodeURIComponent(escape(bin)); } catch (e) { return bin; }
    }
    function decodeParams(b64) {
        if (!b64) return {};
        try {
            var v = JSON.parse(b64DecodeUtf8(b64));
            return (v && typeof v === "object") ? v : {};
        } catch (e) { return {}; }
    }
    function fill(tpl, params, lang) {
        return tpl.replace(/\{(\w+)\}/g, function (_, key) {
            if (params && Object.prototype.hasOwnProperty.call(params, key)) {
                return localize(String(params[key]), lang);
            }
            return "";
        });
    }

    // 解析一段文本里的首个 [[nx:...]] 标记
    function parseCodeMark(s) {
        var idx = s.indexOf(CODE_MARK);
        if (idx < 0) return null;
        var prefix = s.slice(0, idx);
        var rest = s.slice(idx + CODE_MARK.length);
        var end = rest.indexOf("]]");
        if (end < 0) return null;
        var head = rest.slice(0, end);
        var fallback = rest.slice(end + 2);
        var pipe = head.indexOf("|");
        var code = pipe >= 0 ? head.slice(0, pipe) : head;
        var params = pipe >= 0 ? decodeParams(head.slice(pipe + 1)) : {};
        return { prefix: prefix, code: code, params: params, fallback: fallback };
    }

    // 本地化一段文本：处理 [[nx:CODE|params]] 与 <!--nx-error:CODE--> 标记。
    function localize(text, lang) {
        if (text === null || text === undefined) return text;
        var s = String(text);
        if (!s) return s;

        if (lang !== "en") {
            // 中文界面：按错误码查 zh 字典；字典缺失时回退 Rust 原文（剥掉标记）。
            var zm = parseCodeMark(s);
            if (zm) {
                var ztpl = t(keyForCode(zm.code), "zh");
                var zbody = (typeof ztpl === "string" && ztpl)
                    ? fill(ztpl, zm.params, "zh")
                    : zm.fallback;
                return zm.prefix + zbody;
            }
            return s;
        }

        // 英文界面：对话错误标记
        if (s.indexOf(CHAT_MARK) >= 0) {
            s = s.replace(/<!--nx-error:([a-z_]+)-->(?:\s*⚠️\s*)?([^\n]*)/g, function (m, code) {
                var en = t(chatErrorKey(code), "en");
                if (!en) return m;
                return "<!--nx-error:" + code + "-->\n\n⚠️ " + en;
            });
        }
        // 英文界面：[[nx:CODE]] 标记
        var em = parseCodeMark(s);
        if (em) {
            var tpl = t(keyForCode(em.code), "en");
            if (typeof tpl === "string" && tpl) return em.prefix + fill(tpl, em.params, "en");
            return em.prefix + (hasCJK(em.fallback) ? genericEn() : em.fallback);
        }
        if (s.indexOf(CHAT_MARK) >= 0) return s; // 标记已按上方规则处理
        // 英文界面下的未标记错误：纯中文回退到通用英文提示；英文/技术文本原样保留。
        if (hasCJK(s)) return genericEn();
        return s;
    }

    window.nexusLocalizeError = function (text) {
        return localize(text, currentLang());
    };
    // 聊天内容（含收尾说明/错误标记）与错误文案使用同一套解析；内容里不含标记时原样返回。
    window.nexusLocalizeContent = function (text) {
        var s = (text === null || text === undefined) ? text : String(text);
        if (typeof s !== "string") return s;
        if (s.indexOf(CODE_MARK) < 0 && s.indexOf(CHAT_MARK) < 0) return s;
        return localize(s, currentLang());
    };

    function keysWithPrefix(prefix) {
        var out = [];
        var seen = {};
        [LANGS.zh, LANGS.en].forEach(function (d) {
            Object.keys(d || {}).forEach(function (k) {
                if (k.indexOf(prefix) === 0 && !seen[k]) { seen[k] = true; out.push(k); }
            });
        });
        return out;
    }

    // 供测试与诊断使用。
    window.nexusErrorI18n = {
        localize: localize,
        t: t,
        loaded: function () { return loaded; },
        codes: keysWithPrefix("errors.").filter(function (k) { return k !== "errors.generic"; })
            .map(function (k) { return k.slice("errors.".length).toUpperCase(); }),
        chatCodes: keysWithPrefix("chat.error.").map(function (k) { return k.slice("chat.error.".length); }),
        chatNoteKeys: keysWithPrefix("chat.").filter(function (k) { return k.indexOf("chat.error.") !== 0; }),
        genericEn: genericEn
    };
})();
