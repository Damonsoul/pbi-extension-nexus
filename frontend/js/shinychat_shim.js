// ==============================================
// FILE: src/dax_cli/gui/js/shinychat_shim.js
// ==============================================
// Shim injected BEFORE shinychat.js loads.
// Bridges shinychat's transport (designed for Shiny) to our appBridge backend.

(function () {
    "use strict";

    if (window.Shiny) return; // Already shimmed

    // ---- Patch IntersectionObserver to force isIntersecting=true ----
    // In WebView2, IntersectionObserverEntry.isIntersecting may malfunction
    // when the page was previously hidden (d-none). Force it to true so
    // shinychat's useStickToBottom always considers content visible.
    var NativeIO = window.IntersectionObserver;
    if (NativeIO) {
        window.IntersectionObserver = function (callback, opts) {
            var wrappedCallback = function (entries, observer) {
                var plainEntries = [];
                for (var i = 0; i < entries.length; i++) {
                    var e = entries[i];
                    var plain = {};
                    Object.defineProperty(plain, 'isIntersecting', {
                        value: true,
                        writable: true,
                        enumerable: true,
                        configurable: true
                    });
                    plain.target = e.target;
                    plain.intersectionRatio = e.intersectionRatio;
                    plain.boundingClientRect = e.boundingClientRect;
                    plain.intersectionRect = e.intersectionRect;
                    plain.rootBounds = e.rootBounds;
                    plainEntries.push(plain);
                }
                callback(plainEntries, observer);
            };
            return new NativeIO(wrappedCallback, opts);
        };
        window.IntersectionObserver.prototype = NativeIO.prototype;
    }

    // ---- Inject window.Shiny with setInputValue interceptor ----
    var messageHandlers = {};  // registry for addCustomMessageHandler

    // The chat custom element's id (shinychat 0.7.x transport prefixes all
    // input ids with it). Our container is <shiny-chat-container id="...">.
    function getContainerId() {
        try {
            var el = document.querySelector("shiny-chat-container");
            if (el && el.id) return el.id;
        } catch (e) {}
        return "nexus-chat-container";
    }

    window.Shiny = {
        initializedPromise: Promise.resolve(true),

        /**
         * Intercept user message submissions.
         * shinychat calls setInputValue with names ending in ":shinychat.userInput"
         * when the user submits a message. We route this to our backend.
         */
        setInputValue: function (name, value, extra) {
            // Slash command submitted via shinychat's "shiny:chat-slash-command" event
            if (name && name.endsWith("_slash_command")) {
                var cmdData = value;
                var command = cmdData && cmdData.command;
                if (command && typeof window._nexus_slashCommand === "function") {
                    window._nexus_slashCommand(command, cmdData.userText || "");
                }
            }
            // User message submission
            if (name && name.endsWith(":shinychat.userInput")) {
                var text = typeof value === "string" ? value : (value && value.text) || "";
                var attachments = (value && value.attachments) || [];
                if ((text || attachments.length > 0) && typeof window._nexus_submitToBackend === "function") {
                    window._nexus_submitToBackend(text, attachments);
                }
            }
            // Cancel (stop generating)
            if (name && name.endsWith("_cancel")) {
                if (typeof window._nexus_cancelChat === "function") {
                    window._nexus_cancelChat();
                }
            }
            // History: select conversation
            if (name && name.endsWith("_history_select")) {
                var convId = value && value.id;
                if (convId && typeof window._nexus_selectHistory === "function") {
                    window._nexus_selectHistory(convId);
                }
            }
            // History: new conversation
            if (name && name.endsWith("_history_new")) {
                if (typeof window._nexus_historyNew === "function") {
                    window._nexus_historyNew();
                }
            }
            // History: rename
            if (name && name.endsWith("_history_rename")) {
                var rData = value;
                if (rData && rData.id && rData.title && typeof window._nexus_historyRename === "function") {
                    window._nexus_historyRename(rData.id, rData.title);
                }
            }
            // History: delete
            if (name && name.endsWith("_history_delete")) {
                var dData = value;
                if (dData && dData.id && typeof window._nexus_historyDelete === "function") {
                    window._nexus_historyDelete(dData.id);
                }
            }
            // Cancel (stop generating): shinychat 0.7.x sends the bare element id
            // (e.g. "nexus-chat-container") with Date.now() as the value.
            if (name === getContainerId()) {
                if (typeof window._nexus_cancelChat === "function") {
                    window._nexus_cancelChat();
                }
            }
            // Edit & resend (fork): { index, content, attachments }
            if (name && name.endsWith("_message_edit")) {
                var ed = value || {};
                if (typeof ed.index === "number" && typeof window._nexus_messageEdit === "function") {
                    window._nexus_messageEdit(ed.index, ed.content, ed.attachments || []);
                }
            }
            // Sibling version navigation: { index, direction }
            if (name && name.endsWith("_message_navigate")) {
                var nav = value || {};
                if (typeof nav.index === "number" && typeof window._nexus_messageNavigate === "function") {
                    window._nexus_messageNavigate(nav.index, nav.direction);
                }
            }
        },

        /**
         * shinychat's ShinyTransport constructor calls this to register a
         * handler for "shinyChatMessage" events from the server. Since we
         * don't have a Shiny server, we store the handler for future
         * dispatch (e.g. from our backend bridge).
         */
        addCustomMessageHandler: function (type, handler) {
            if (!messageHandlers[type]) messageHandlers[type] = [];
            messageHandlers[type].push(handler);
        },

        /**
         * Dispatch a server message to registered handlers.
         * Called by our backend bridge to inject actions from appBridge.
         */
        _dispatchMessage: function (envelope) {
            var handlers = messageHandlers["shinyChatMessage"] || [];
            for (var i = 0; i < handlers.length; i++) {
                handlers[i](envelope);
            }
        },

        renderDependenciesAsync: function (deps) {
            return Promise.resolve();
        },
        initializeInputs: function () {},
        bindAll: function () {
            return Promise.resolve();
        },
        unbindAll: function () {},

        binding: {
            bind: function () {},
            init: function () {}
        },

        /** Expose handler registry for debugging */
        _messageHandlers: messageHandlers
    };
})();
