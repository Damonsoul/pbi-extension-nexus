// ==============================================
// FILE: src/dax_cli/gui/js/chat_bridge.js
// ==============================================
// Bridge between appBridge backend and shinychat's React renderer.
// ALL messages go through window.Shiny._dispatchMessage() which feeds
// shinychat's ShinyTransport → React reducer.  No direct DOM injection.
//
// Wire protocol actions (mirrors js/src/transport/types.ts):
//   chunk_start → chunk (many) → chunk_end    (streaming message)
//   message                                     (complete message)
//   greeting / greeting_start / greeting_chunk / greeting_end
//   update_cancel / clear / remove_loading / hide_tool_request
//
// Every action is wrapped in an envelope: { id, action }
// and dispatched via window.Shiny._dispatchMessage(envelope).

(function () {
    "use strict";

    var CHAT_ID = "nexus-chat-container";
    var isStreaming = false;
    var streamId = null;  // current message id during streaming
    var greetingSent = false;

    // ---- Greeting sent from server (received via evaluate_js) ----
    // We don't send a greeting ourselves; the server can call
    // ShinyChatBridge.sendGreeting(content, persistent) after the
    // React tree is mounted.

    // ---- Queue actions if shinychat transport isn't ready yet ----
    var pendingActions = [];
    var transportReady = false;

    // Wait for shinychat transport to register its handler
    var checkReady = setInterval(function () {
        var handlers = window.Shiny && window.Shiny._messageHandlers;
        var ready = handlers && handlers["shinyChatMessage"] && handlers["shinyChatMessage"].length > 0;
        if (ready) {
            transportReady = true;
            clearInterval(checkReady);
            // Flush pending actions
            var actions = pendingActions;
            pendingActions = [];
            for (var i = 0; i < actions.length; i++) {
                sendActionNow(actions[i]);
            }
        }
    }, 50);
    // Stop checking after 10 seconds
    setTimeout(function () { clearInterval(checkReady); }, 10000);

    function sendAction(action) {
        if (!transportReady) {
            pendingActions.push(action);
            return;
        }
        sendActionNow(action);
    }

    function sendActionNow(action) {
        var env = { id: CHAT_ID, action: action };
        if (window.Shiny && window.Shiny._dispatchMessage) {
            window.Shiny._dispatchMessage(env);
        }
    }

    // 会话隔离：生成中切换会话时，旧会话的 chunk 不能渲染进当前视图。
    // chat.js 在发起请求时把所属会话写到 window.__nx_stream_session。
    function _isForeignStream() {
        try {
            var ss = window.__nx_stream_session;
            var cur = window.currentSessionId;
            return !!(ss && cur && ss !== cur);
        } catch (e) {
            return false;
        }
    }

    // 后端写入的收尾说明 / 对话错误带 [[nx:CODE]] 或 <!--nx-error:CODE--> 标记，
    // 渲染前统一按当前界面语言本地化（不含标记的内容原样返回）。
    function _localizeContent(content) {
        if (typeof content !== 'string' || !content) return content;
        if (content.indexOf('[[nx:') < 0 && content.indexOf('<!--nx-error:') < 0) return content;
        try {
            if (typeof window.nexusLocalizeContent === 'function') return window.nexusLocalizeContent(content);
        } catch (e) { /* 忽略 */ }
        return content;
    }

    // ---- Streaming: chunk_start → chunk* → chunk_end ----
    function sendChunk(content, contentType) {
        if (content == null && content !== '') return;
        if (_isForeignStream()) return;
        content = _localizeContent(content);

        // First chunk opens a new streaming message.
        // IMPORTANT: always open the message as a "markdown" segment.
        // shinychat 0.7.0's reducer builds the streaming message's blocks
        // from this first segment's content_type. If we open with the first
        // chunk's own type (which for reasoning models is "thinking"), the
        // message's only block becomes a thinking block and the subsequent
        // markdown answer segment is dropped by the reducer — the user sees
        // thinking but never the actual reply.
        // Opening as "markdown" makes the primary answer a content block;
        // thinking chunks are inserted as separate thinking blocks by the
        // reducer's r==="thinking" branch. This matches shinychat's own
        // expectation for a mixed thinking+answer stream.
        if (!isStreaming) {
            isStreaming = true;
            streamId = '_stream_' + Date.now();
            sendAction({
                type: "chunk_start",
                message: {
                    role: "assistant",
                    segments: [{
                        content: "",
                        content_type: "markdown"
                    }],
                    id: streamId
                }
            });
        }

        // Append chunk.
        // Always use "append" (never "replace"): the backend often sends an
        // empty first chunk (e.g. sendChunk('', 'thinking')) to open the
        // stream. A "replace" on that empty chunk would wipe the just-opened
        // message blocks and the reducer would never recover a visible answer.
        sendAction({
            type: "chunk",
            content: content,
            operation: "append",
            content_type: contentType || "markdown"
        });
    }

    function finishStream() {
        if (!isStreaming) return;
        var foreign = _isForeignStream();
        isStreaming = false;
        streamId = null;
        // 外来流只复位内部状态，绝不向当前会话发 chunk_end（否则会清掉当前
        // 会话正在显示的内容 / 提前解禁输入框）。
        if (foreign) return;
        sendAction({ type: "chunk_end" });
        // 每轮结束自动持久化当前会话（对应 shinychat chat.history.save()）
        if (typeof window._nexus_saveHistory === "function") {
            window._nexus_saveHistory();
        }
    }

    // ---- Complete (non-streaming) message ----
    function sendMessage(role, content, contentType) {
        if ((role || "assistant") !== "user") content = _localizeContent(content);
        sendAction({
            type: "message",
            message: {
                role: role || "assistant",
                segments: [{
                    content: content || "",
                    content_type: contentType || "markdown"
                }]
            }
        });
    }

    // ---- User message (displayed in chat UI) ----
    function sendUserMessage(content) {
        if (!content) return;
        sendAction({
            type: "message",
            message: {
                role: "user",
                segments: [{
                    content: content,
                    content_type: "markdown"
                }]
            }
        });
    }

    // ---- History (conversation drawer) ----
    function sendHistoryUpdate(conversations, activeId) {
        sendAction({
            type: "history_update",
            enabled: true,
            conversations: conversations || [],
            active_id: activeId || null
        });
    }

    // ---- Slash commands ----
    function sendSlashCommands(commands) {
        sendAction({
            type: "update_slash_commands",
            commands: commands || []
        });
    }
    function sendGreeting(content, persistent) {
        if (greetingSent) {
            // Dismiss old greeting first (但不重置 _greetingSent，因为马上要重设)
            sendAction({ type: "greeting_clear" });
        }
        sendAction({
            type: "greeting",
            content: content || "",
            content_type: "html",
            options: { persistent: !!persistent }
        });
        greetingSent = true;
        window.ShinyChatBridge._greetingSent = true;
    }

    function sendClearGreeting() {
        greetingSent = false;
        window.ShinyChatBridge._greetingSent = false;
        sendAction({ type: "greeting_clear" });
    }

    // ---- Cancel state ----
    function updateCancel(enable) {
        sendAction({ type: "update_cancel", enable_cancel: !!enable });
    }

    // ---- Clear all messages ----
    function clearMessages(clearGreeting) {
        // Abort any ongoing stream
        if (isStreaming) {
            isStreaming = false;
            streamId = null;
        }
        if (clearGreeting) {
            greetingSent = false;
            window.ShinyChatBridge._greetingSent = false;
        }
        sendAction({ type: "clear", greeting: !!clearGreeting });
    }

    // ---- Tool cards (shinychat 0.7.0 structured blocks) ----
    // 有活跃流时 block_insert（内联进助手消息、自动按 loop 分组）；
    // 无流时退化为 message action（独立卡片）。两者都由 0.7.0 渲染层原生渲染。
    function sendToolBlock(jsonStr) {
        if (_isForeignStream()) return;
        var block;
        try {
            block = JSON.parse(jsonStr);
        } catch (e) {
            console.error("[bridge] bad tool block JSON", e);
            // 【第3批】失败可见：不再静默丢卡片，给用户一句明确提示
            try {
                sendChunk("⚠️ Failed to render the tool card (bad data format); this tool call result cannot be displayed.", "markdown");
            } catch (e2) {}
            return;
        }
        if (!block || (block.type !== "tool_request" && block.type !== "tool_result")) {
            console.warn("[bridge] ignoring non-tool block", block && block.type);
            return;
        }
        if (isStreaming) {
            sendAction({ type: "block_insert", block: block });
        } else {
            sendAction({
                type: "message",
                message: { role: "assistant", segments: [block] }
            });
        }
    }

// ---- Tool call copy button ----
    // The backend emits a small HTML block (formatted DAX/path) inside the
    // tool-call details. shinychat renders it via hast, so this global handler
    // gives the embedded button a clipboard action with a textarea fallback.
    window.nexusCopyToolCall = function (btn) {
        var host = btn && btn.closest ? btn.closest(".nexus-tool-call") : null;
        var code = host && host.querySelector ? host.querySelector("code") : null;
        if (!code) return;
        var text = code.textContent || "";
        function done() {
            var old = btn.textContent;
            btn.textContent = "Copied";
            window.setTimeout(function () { btn.textContent = old; }, 1200);
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done).catch(function () {
                var ta = document.createElement("textarea");
                ta.value = text;
                document.body.appendChild(ta);
                ta.select();
                try { document.execCommand("copy"); done(); } catch (e) {}
                document.body.removeChild(ta);
            });
        } else {
            var ta = document.createElement("textarea");
            ta.value = text;
            document.body.appendChild(ta);
            ta.select();
            try { document.execCommand("copy"); done(); } catch (e) {}
            document.body.removeChild(ta);
        }
    };

    // ---- Upload state ----
    function updateUpload(enable) {
        sendAction({ type: "update_upload", enable_upload: !!enable });
    }

    // ---- Input control (placeholder, focus) ----
    function updateInput(value, placeholder, focus) {
        sendAction({
            type: "update_input",
            value: value,
            placeholder: placeholder,
            focus: !!focus
        });
    }

    // ---- Remove loading placeholder ----
    function removeLoading() {
        sendAction({ type: "remove_loading" });
    }

    // ---- Forking: sibling version nav (update_siblings) ----
    // data: Record<number, { index: number; total: number }>
    //   键为前端消息下标，值为该消息的当前版本 (index) 与总版本数 (total)。
    function sendSiblings(data) {
        if (!data) return;
        sendAction({ type: "update_siblings", data: data });
    }

    // ---- Conversation id / history save (shinychat 0.7.0 #307/#328) ----
    // 稳定、响应式的会话 ID（本应用以 currentSessionId 作为规范会话标识）。
    function getConversationId() {
        try { return window.currentSessionId || null; } catch (e) { return null; }
    }
    // 显式保存当前会话（委托 chat.js 调后端 save_conversation）
    function saveHistory() {
        if (typeof window._nexus_saveHistory === "function") {
            window._nexus_saveHistory();
        }
    }

    // ============================================================
    // User message posting — bridges shinychat input to backend
    // Called by chat.js _nexus_submitToBackend
    // ============================================================

    function postUserMessage(text, sessionId, webSearch) {
        if (!text || !text.trim()) return;
        var event = new CustomEvent('shinyChatSubmit', {
            bubbles: true,
            detail: { text: text.trim(), sessionId: sessionId, webSearch: webSearch }
        });
        document.dispatchEvent(event);
    }

    // ============================================================
    // Expose API
    // ============================================================

    window.ShinyChatBridge = {
        sendChunk: sendChunk,
        finishStream: finishStream,
        sendMessage: sendMessage,
        isStreaming: function () { return isStreaming; },
        clearMessages: clearMessages,
        sendToolBlock: sendToolBlock,
        updateCancel: updateCancel,
        updateUpload: updateUpload,
        updateInput: updateInput,
        sendUserMessage: sendUserMessage,
        postUserMessage: postUserMessage,
        sendGreeting: sendGreeting,
        sendClearGreeting: sendClearGreeting,
        removeLoading: removeLoading,
        sendHistoryUpdate: sendHistoryUpdate,
        sendSlashCommands: sendSlashCommands,
        sendTokenUsage: sendTokenUsage,
        getConversationId: getConversationId,
        saveHistory: saveHistory,
        sendSiblings: sendSiblings
    };

    // ---- Tool-result report links: open in the system browser, not in the webview ----
    document.addEventListener('click', function (e) {
        var a = e.target && e.target.closest ? e.target.closest('a.nexus-report-open, a[data-report-path]') : null;
        if (!a) return;
        e.preventDefault();
        var path = a.getAttribute('data-report-path') || '';
        if (!path) {
            var raw = a.getAttribute('href') || '';
            try {
                var u = new URL(raw);
                path = decodeURIComponent(u.pathname.replace(/^\/(?=[A-Za-z]:)/, ''));
            } catch (err) {}
        }
        if (!path) return;
        if (window.nexusOpenReport) {
            window.nexusOpenReport(path);
        } else if (window.appBridge && window.appBridge.api && window.appBridge.api.open_file) {
            window.appBridge.api.open_file(path);
        }
    }, true);

    // ---- Chat history / generated report links: use the system default app ----
    document.addEventListener('click', function (e) {
        var a = e.target && e.target.closest ? e.target.closest('a[href^="file:///"]') : null;
        if (!a) return;
        e.preventDefault();
        var raw = a.getAttribute('href') || '';
        try {
            var u = new URL(raw);
            var path = decodeURIComponent(u.pathname.replace(/^\/(?=[A-Za-z]:)/, ''));
            if (window.appBridge && window.appBridge.api && window.appBridge.api.open_file) {
                window.appBridge.api.open_file(path);
            }
        } catch (err) {}
    }, true);

    // ---- Token usage display ----
    function sendTokenUsage(data) {
        if (!data) return;
        // Fire a custom event so chat.js can render the token info
        var event = new CustomEvent('nexusTokenUsage', {
            bubbles: true,
            detail: data
        });
        document.dispatchEvent(event);
    }

})();
