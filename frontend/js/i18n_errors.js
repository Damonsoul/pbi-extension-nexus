// ============================================================
// i18n_errors.js — Rust 错误码 → 界面语言文案（集中映射）
// ------------------------------------------------------------
// Rust 侧用 `src/core/i18n_err.rs` 的 nx_err / nx_errp 给错误文案加稳定
// 错误码标记：`[[nx:CODE]]中文原文` 或 `[[nx:CODE|<base64url(JSON 参数)>]]中文原文`。
// 中文原文始终作为回退：中文界面只剥掉标记；英文界面按 CODE 查 EN 模板，
// 用参数替换 `{name}` 占位符（参数值本身也可能是带标记的错误，递归本地化）。
// 对话错误（error_hints）沿用 `<!--nx-error:CODE-->` 标记，按 CHAT_ERRORS 映射。
//
// 英文界面下若遇到未收录错误码的中文文案，返回 GENERIC_EN（不显示中文），
// 保证英文界面下所有用户可见错误都是英文。
// ============================================================
(function () {
    "use strict";

    var EN = {
        // ── 通用命令错误（src/commands.rs） ──────────────────────
        CMD_CONFIG_NOT_OBJECT: "Configuration must be a JSON object.",
        CMD_SAVE_CONFIG: "Failed to save configuration: {e}",
        CMD_FUNCTION_NOT_FOUND: "Function not found: {name}",
        CMD_FORMAT_REQUEST_FAILED: "Failed to send the format request: {e}",
        CMD_FORMAT_RESPONSE_INVALID: "Failed to parse the format response: {e}",
        CMD_FORMAT_ERROR: "Formatting error: {joined}",
        CMD_FORMAT_EMPTY: "The formatting service returned an empty result.",
        CMD_CLOUD_NOT_LOGGED_IN: "You are not signed in to Power BI Cloud. Enter your account and password to sign in first.",
        CMD_CLOUD_CONNECT_FAILED: "Failed to connect to the cloud sign-in service: {e}",
        CMD_CLOUD_LOGIN_RESPONSE_INVALID: "Failed to parse the sign-in response: {e}",
        CMD_CLOUD_LOGIN_EXPIRED: "Your cloud sign-in has expired. Enter your account and password to sign in again.",
        CMD_CLOUD_REFRESH_FAILED: "Your cloud sign-in has expired and automatic renewal failed. Sign in again: {e}",
        CMD_CLOUD_REQUEST_FAILED: "Power BI API request failed: {e}",
        CMD_CLOUD_RESPONSE_INVALID: "Failed to parse the Power BI response: {e}",
        CMD_CLOUD_AUTH_FAILED: "Cloud authentication failed. Sign in again.",
        CMD_CLOUD_MISSING_REPORT_ID: "Report ID is missing.",
        CMD_CLOUD_NO_DATASET: "This report is not bound to a dataset, so an embed token cannot be generated for RLS roles.",
        CMD_CLOUD_RLS_TOKEN_FAILED: "Failed to generate an embed token for RLS roles: {detail}",
        CMD_CLOUD_EMBED_TOKEN_INVALID: "Failed to parse the embed token response: {e}",
        CMD_MODEL_PROFILE_NOT_FOUND: "Model profile not found ({pid}). Check your model settings.",
        CMD_MODEL_NOT_CONFIGURED: "Configure a model provider and API key in Settings first.",
        CMD_MODEL_RESPONSE_INVALID: "Failed to parse the model response: {e}",
        CMD_MODEL_RETURNED_ERROR: "The model returned an error: {err}",
        CMD_MODEL_STREAM_INTERRUPTED: "Connection to the model failed: the stream was interrupted ({e})",
        CMD_MODEL_CONNECT_FAILED: "Failed to connect to the model service: {e}",
        CMD_FILE_NOT_FOUND: "File not found: {path}",
        CMD_SAVE_FILE_FAILED: "Save failed: {e}",
        CMD_CLIPBOARD_EMPTY: "There is nothing to copy.",
        CMD_TEMP_FILE_WRITE_FAILED: "Failed to write the temporary file: {e}",
        CMD_CLIPBOARD_UNCONFIRMED: "Clipboard write was not confirmed; stderr: {stderr}",
        CMD_BACKUP_WRITE_FAILED: "Failed to write the backup: {e}",
        CMD_BACKUP_READ_FAILED: "Failed to read the backup: {e}",
        CMD_PBIP_DISABLED: "PBIP is an experimental feature. Enable it in Settings before use.",
        CMD_PBIP_NO_PATH: "No PBIP path configured.",
        CMD_SKILL_PACKAGE_READ_FAILED: "Failed to read the skill package: {e}",
        CMD_LIB_PACKAGE_READ_FAILED: "Failed to read the library package: {e}",
        CMD_RESET_USAGE_FAILED: "Failed to reset usage: {e}",
        CMD_DOTNET_STATUS_TASK_FAILED: "dotnet_status task failed: {e}",
        CMD_SCAN_PORTS_TASK_FAILED: "scan_ports task failed: {e}",
        CMD_ADOMD_QUERY_TASK_FAILED: "ADOMD query task failed: {e}",
        CMD_USAGE_LEDGER_SAVE_FAILED: "Failed to save the usage ledger: {e}",
        CMD_ZIP_OPEN_FAILED: "Failed to open the archive: {e}",
        CMD_ZIP_READ_FAILED: "Failed to read the archive: {e}",
        CMD_MODEL_TREE_FAILED: "Failed to read the model tree over XMLA-over-HTTP: {http_err}; the ADOMD fallback also failed: {adomd_err}",
        CMD_UNKNOWN_TOM_OP: "Unknown TOM operation: {other}",
        CMD_ATTACHMENT_NOT_OBJECT: "Attachment must be an object.",
        CMD_EXE_DIR_NOT_FOUND: "Could not locate the program directory.",
        CMD_UPDATE_CHECK_FAILED: "Update check failed: {e}",
        CMD_GITHUB_API_STATUS: "GitHub API returned {status}",
        CMD_UPDATER_NOT_CONFIGURED: "No update repository configured (updater_repo).",
        CMD_GITHUB_API_UNAVAILABLE_CACHED: "GitHub API is temporarily unavailable; showing cached check results.",
        CMD_DOWNLOAD_FAILED: "Failed to download the installer: {detail}",
        CMD_DOWNLOAD_HTTP: "Failed to download the installer: HTTP {status}",
        CMD_DOWNLOAD_INCOMPLETE: "Installer download incomplete (received {downloaded} / {total} bytes)",
        CMD_DOWNLOAD_RETRIES_EXHAUSTED: "{detail} (after {attempts} attempts)",
        CMD_MANUAL_DOWNLOAD_HINT: "You can download the installer manually: {url}",
        CMD_CHECKSUM_LIST_DOWNLOAD_FAILED: "Failed to download the checksum list: {detail}{hint}",
        CMD_CHECKSUM_LIST_UNAVAILABLE: "Checksum list is unavailable: {detail}{hint}",
        CMD_CHECKSUM_ASSET_MISSING: "SHA-256 for asset {asset} was not found in the checksum list{hint}",
        CMD_CHECKSUM_MISMATCH: "Installer SHA-256 verification failed (expected {expected}, got {actual}); the installer was not launched.",
        CMD_INSTALLER_NAME_INVALID: "Invalid installer file name.",
        CMD_UPDATE_CACHE_DIR_UNAVAILABLE: "Update cache directory is unavailable: {e}",
        CMD_INSTALLER_MISSING: "The installer does not exist or was removed. Download the update again.",
        CMD_INSTALLER_OUTSIDE_CACHE: "Refusing to launch an installer outside the update cache directory.",
        CMD_INSTALLER_NOT_FILE: "The installer path is not a file.",
        CMD_INSTALLER_LAUNCH_FAILED_CODE: "Failed to launch the installer (ShellExecute returned {code}). Run the downloaded installer manually.",
        CMD_INSTALLER_LAUNCH_FAILED: "Failed to launch the installer: {e}",

        // ── 对话内提示（src/commands.rs 写入聊天的收尾说明） ──────
        CHAT_TRUNCATED_NOTE: "⚠️ The reply was truncated at the output length limit. Send \"continue\" to keep going.",
        CHAT_TOOL_ROUNDS_LIMIT: "⚠️ This reply reached the tool execution limit (20 rounds) and was paused. Send \"continue\" and I'll pick up where I left off.",
        CHAT_TOOL_ROUNDS_LIMIT_SUMMARY: "⚠️ This reply reached the tool execution limit (20 rounds) and was paused.\n\nTools run this round: {summary}.\n\nSend \"continue\" and I'll pick up where I left off.",
        CHAT_EMPTY_AFTER_TOOLS: "⚠️ The model did not continue after running tools (the connection may have dropped). Send \"continue\" and I'll keep going.",
        CHAT_EMPTY_AFTER_TOOLS_SUMMARY: "⚠️ The model did not continue after running tools (the connection may have dropped).\n\nAlready run: {summary}.\n\nSend \"continue\" and I'll continue from these results.",

        // ── 云端登录（src/core/cloud.rs） ────────────────────────
        CLOUD_AAD_BAD_CREDENTIALS: "Incorrect account or password. Check and try again ({code})",
        CLOUD_AAD_MFA_REQUIRED: "This account requires multi-factor authentication (MFA) or is restricted by a Conditional Access policy. ROPC sign-in with username and password is not supported; ask an administrator to adjust the policy for this account/app ({code})",
        CLOUD_AAD_CLIENT_SECRET_REQUIRED: "The app requires a client_secret or has not enabled public client flows. Enter the app secret in Advanced settings ({code})",
        CLOUD_AAD_INVALID_CLIENT: "The client_id does not exist in this tenant, or the client_secret is incorrect ({code})",
        CLOUD_AAD_INVALID_TENANT: "The tenant ID is invalid or does not exist. Check that it belongs to the selected cloud environment ({code})",
        CLOUD_AAD_NO_POWERBI_PERMISSION: "The app has no Power BI permission or admin consent. Ask an administrator to grant Power BI read permission ({code})",
        CLOUD_AAD_BAD_REQUEST: "The sign-in request is incomplete or was rejected. Check that tenant, client ID and cloud environment match ({code})",
        CLOUD_AAD_SESSION_EXPIRED: "The sign-in session has expired. Sign in again ({code})",
        CLOUD_AAD_ACCOUNT_LOCKED: "The account is disabled, locked or its password has expired. Contact an administrator ({code})",
        CLOUD_AAD_WRONG_TENANT_ACCOUNT: "This is a personal Microsoft account or it is not in this tenant. Make sure the tenant ID matches the account's organization ({code})",
        CLOUD_AAD_FAILED: "Sign-in failed: {code}",
        CLOUD_AAD_FAILED_DESC: "Sign-in failed: {desc}",
        CLOUD_AAD_INVALID_GRANT: "Incorrect account or password, or the sign-in session has expired",
        CLOUD_AAD_INVALID_CLIENT_APP: "Invalid client ID / secret, or this tenant does not allow username/password (ROPC) sign-in",
        CLOUD_AAD_INVALID_REQUEST: "Invalid sign-in request parameters. Check the tenant ID, client ID and cloud environment",
        CLOUD_CONFIG_DIR_FAILED: "Failed to create the config directory: {e}",
        CLOUD_HTTP_401: "Sign-in expired or credentials invalid. Sign in again.",
        CLOUD_HTTP_403: "This account does not have permission to access that workspace or report.",
        CLOUD_HTTP_404: "Workspace or report not found (it may have been deleted or is not accessible).",
        CLOUD_HTTP_429: "Power BI API rate limit exceeded. Try again later.",
        CLOUD_HTTP_STATUS: "Power BI API returned {status}",
        CLOUD_HTTP_STATUS_DETAIL: "Power BI API returned {status}: {detail}",
        CLOUD_LOGIN_USERNAME_REQUIRED: "Enter your account (email).",
        CLOUD_LOGIN_PASSWORD_REQUIRED: "Enter your password.",
        CLOUD_LOGIN_TENANT_REQUIRED: "Enter the tenant ID (Tenant ID) or domain.",
        CLOUD_LOGIN_CLIENT_ID_REQUIRED: "Enter the application ID (Client ID).",
        CLOUD_NO_EMBED_TOKEN: "Power BI did not return an embed token (token is empty).",
        CLOUD_REMEMBER_SERIALIZE_FAILED: "Failed to serialize remembered sign-in info: {e}",
        CLOUD_REMEMBER_CORRUPT: "Remembered sign-in info is corrupted.",
        CLOUD_REMEMBER_INVALID: "Remembered sign-in info has an invalid format.",
        CLOUD_REMEMBER_WRITE_FAILED: "Failed to write remembered sign-in info: {e}",
        CLOUD_REMEMBER_SAVE_FAILED: "Failed to save remembered sign-in info: {e}",
        CLOUD_REMEMBER_CLEAR_FAILED: "Failed to clear remembered sign-in info: {e}",
        CLOUD_REMEMBER_ENCRYPT_FAILED: "Failed to encrypt remembered sign-in info: {e}",
        CLOUD_REMEMBER_DECRYPT_FAILED: "Failed to decrypt remembered sign-in info: {e}",
        CLOUD_REMEMBER_WINDOWS_ONLY: "Remembering sign-in info is only supported on Windows (DPAPI encryption).",

        // ── Agent 工具错误（src/core/agent_tools.rs） ────────────
        AGENT_PBI_NOT_CONNECTED: "Not connected to a Power BI model. Connect to an instance from the left panel first.",
        AGENT_PBI_NO_PORT: "The current connection has no port. Reconnect.",
        AGENT_CALC_TABLE_NAME_EMPTY: "Calculated table name cannot be empty.",
        AGENT_CALC_TABLE_EXPR_EMPTY: "Calculated table expression cannot be empty.",
        AGENT_CALC_TABLE_NO_CONNECTION: "Cannot connect to the local Power BI model to create the calculated table.",
        AGENT_INSTALL_FAILED: "Installation failed: {e}",
        AGENT_FP_READ_FAILED: "Failed to read field parameter table {table}: {e}",
        AGENT_FP_FIELDS_INVALID: "fields is not a valid JSON array: {e}",
        AGENT_PREVIEW_HTML_ONLY: "Preview only accepts add_html_* tools: {tool}",
        AGENT_UNKNOWN_HTML_TOOL: "Unknown HTML tool: {other}",
        AGENT_REPORT_HTML_EMPTY: "Report HTML content cannot be empty.",
        AGENT_REPORT_DIR_FAILED: "Failed to create the report directory: {e}",
        AGENT_REPORT_SAVE_FAILED: "Failed to save the report: {e}",
        AGENT_UNKNOWN_TOOL: "Unknown tool: {other}",

        // ── 字段参数（src/core/field_params.rs） ─────────────────
        FP_UNBALANCED_BRACES: "Unbalanced braces in the DAX table constructor for table '{name}'.",
        FP_ENTRY_INVALID: "Field entries must be objects or strings.",
        FP_DUPLICATE_FIELD: "Duplicate field: '{table}'[{column}]",
        FP_NAME_EMPTY: "Parameter name cannot be empty.",
        FP_TABLE_NAME_EMPTY: "Table name cannot be empty.",
        FP_TABLE_NAME_TOO_LONG: "Table name is too long (max 128 characters): {name}",
        FP_TABLE_NAME_INVALID: "Table name contains illegal characters or path segments: {name}"
    };

    // 对话错误（src/core/error_hints.rs 的 classify_error 错误码）。
    var CHAT_ERRORS = {
        tool_reject: "You cancelled the execution of this tool, so the operation was stopped. Try asking another way and I'll use a different approach.",
        auth: "Authentication failed (401/403): the API key may be invalid or expired. Check the model and key in Settings.",
        quota: "Rate limited or quota exceeded (429). Try again later, or check your account balance/quota.",
        model_missing: "Model not found (404): check the model name and endpoint in Settings.",
        context_overflow: "The context exceeds the model's limit. Click \"Compact context\" (or type /compact) and continue, or start a new conversation.",
        upstream_reset: "The connection to the model provider was interrupted (gateway 502/503/504 or upstream reset). Your local network and proxy are usually fine; the provider timed out or dropped the request. The request may have consumed quota; try again later, or choose a more stable model/endpoint in Settings.",
        timeout: "Request timed out: the model endpoint is queued or slow. Try again later, or raise the HTTP timeout in Settings → General / switch API endpoint.",
        network: "Network connection failed: check your network or proxy settings and try again.",
        unknown: "AI request failed. Try again later. If it keeps failing, check the model and API settings in Settings."
    };

    var GENERIC_EN = "The operation failed. Switch the interface language to Chinese to see the original message.";
    var CODE_MARK = "[[nx:";
    var CHAT_MARK = "<!--nx-error:";
    var CJK_RE = /[\u4e00-\u9fff]/;

    function hasCJK(s) { return CJK_RE.test(s || ""); }

    function currentLang() {
        try {
            if (window.I18n && typeof window.I18n.getLang === "function") {
                return window.I18n.getLang() === "en" ? "en" : "zh";
            }
        } catch (e) { /* 忽略 */ }
        try { return localStorage.getItem("nexus_ui_lang") === "en" ? "en" : "zh"; } catch (e) { return "zh"; }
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

    // 本地化一段文本：处理 [[nx:CODE|params]] 与 <!--nx-error:CODE--> 标记。
    function localize(text, lang) {
        if (text === null || text === undefined) return text;
        var s = String(text);
        if (!s) return s;
        if (lang !== "en") {
            // 中文界面保持原文，只去掉错误码标记。
            var zi = s.indexOf(CODE_MARK);
            if (zi >= 0) {
                var zrest = s.slice(zi + CODE_MARK.length);
                var zend = zrest.indexOf("]]");
                if (zend >= 0) return s.slice(0, zi) + zrest.slice(zend + 2);
            }
            return s;
        }
        // 英文界面：对话错误标记
        if (s.indexOf(CHAT_MARK) >= 0) {
            s = s.replace(/<!--nx-error:([a-z_]+)-->(?:\s*⚠️\s*)?([^\n]*)/g, function (m, code) {
                var en = CHAT_ERRORS[code];
                if (!en) return m;
                return "<!--nx-error:" + code + "-->\n\n⚠️ " + en;
            });
        }
        // 英文界面：[[nx:CODE]] 标记
        var idx = s.indexOf(CODE_MARK);
        if (idx >= 0) {
            var prefix = s.slice(0, idx);
            var rest = s.slice(idx + CODE_MARK.length);
            var end = rest.indexOf("]]");
            if (end >= 0) {
                var head = rest.slice(0, end);
                var fallback = rest.slice(end + 2);
                var pipe = head.indexOf("|");
                var code = pipe >= 0 ? head.slice(0, pipe) : head;
                var params = pipe >= 0 ? decodeParams(head.slice(pipe + 1)) : {};
                var tpl = EN[code];
                if (tpl) return prefix + fill(tpl, params, lang);
                return prefix + (hasCJK(fallback) ? GENERIC_EN : fallback);
            }
        }
        if (s.indexOf(CHAT_MARK) >= 0) return s; // 标记已按上方规则处理
        // 英文界面下的未标记错误：纯中文回退到通用英文提示；英文/技术文本原样保留。
        if (hasCJK(s)) return GENERIC_EN;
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
    // 供测试与诊断使用。
    window.nexusErrorI18n = {
        EN: EN,
        CHAT_ERRORS: CHAT_ERRORS,
        GENERIC_EN: GENERIC_EN,
        localize: localize,
        codes: Object.keys(EN),
        chatCodes: Object.keys(CHAT_ERRORS)
    };
})();
