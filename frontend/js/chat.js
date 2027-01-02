// ==============================================
// FILE: src/dax_cli/gui/js/chat.js (shinychat integration)
// ==============================================
// Updated to work with shinychat web components and wire protocol.
// Keeps existing session management but delegates message rendering
// to shinychat components.

// ==============================================
// Markdown 初始化 (kept from original)
// ==============================================
let messageRawCache = {};
let codeCache = {};
let chatSaveTimer = null;

if (typeof marked !== 'undefined') {
    const renderer = new marked.Renderer();
    renderer.code = function (code, language) {
        const id = 'code-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
        codeCache[id] = code;
        return `
            <div class="code-block-wrapper my-2">
                <div class="code-header">
                    <span class="code-lang">${language || ''}</span>
                    <span class="btn-copy-code" onclick="copyCode('${id}', this)"><i class="bi bi-clipboard"></i> Copy</span>
                </div>
                <pre><code>${escapeHtml(code)}</code></pre>
            </div>
        `;
    };
    renderer.table = function (header, body) {
        return `<div class="table-responsive my-2"><table class="table table-bordered table-sm table-hover mb-0" style="font-size:0.85rem;"><thead class="table-light">${header}</thead><tbody>${body}</tbody></table></div>`;
    };
    marked.setOptions({ renderer: renderer, breaks: true });
}

// ==============================================
// Multi-session management (kept from original, simplified)
// ==============================================
var currentSessionId = null;
var currentSessionTitle = null;
var chatSessions = [];
var CANNOT_DELETE_GENERATING = 'Cannot delete a chat that is generating!';
var isGenerating = false;

// 待发送的附件（由「＋附件」或粘贴图片产生），提交时合并进消息
var nexusPendingAttachments = [];

// English source greeting — keep in sync with core.js.
// 显示时通过 nexusGreetingHtml() 按当前界面语言生成；data-fill 始终用英文原文，
// 因为点卡片填进输入框的是「对 AI 的指令」，不随界面语言变化。
var DEFAULT_GREETING_HTML =
    '<h4>👋 Hi! I am the Nexus AI assistant</h4>\n' +
    '<p>I can help you manage Power BI models, write DAX formulas, analyze data and more.</p>\n' +
    '<ul class="nexus-suggestion-list">\n' +
    '<li class="nexus-suggestion-item" data-fill="Analyze the current model">' +
    '<div class="nexus-suggestion-title">Analyze the current model</div>' +
    '<div class="nexus-suggestion-body">Get and analyze the model structure</div></li>\n' +
    '<li class="nexus-suggestion-item" data-fill="Optimize DAX formulas">' +
    '<div class="nexus-suggestion-title">Optimize DAX formulas</div>' +
    '<div class="nexus-suggestion-body">Improve measure performance</div></li>\n' +
    '<li class="nexus-suggestion-item" data-fill="Generate a data analysis report">' +
    '<div class="nexus-suggestion-title">Generate a data analysis report</div>' +
    '<div class="nexus-suggestion-body">Create a data analysis report</div></li>\n' +
    '</ul>';

// 按当前界面语言生成欢迎卡片 HTML。欢迎语渲染在 <shiny-chat-container> 内，
// 该容器整体被 i18n 跳过（消息内容不翻译），所以这里在生成时就取译。
function nexusGreetingHtml() {
    var t = function (s) {
        try {
            if (window.I18n && window.I18n.getLang && window.I18n.getLang() === 'en') return s;
            if (typeof window.nexusT === 'function') return window.nexusT(s) || s;
        } catch (e) { /* 回退英文原文 */ }
        return s;
    };
    return '<h4>\u{1F44B} ' + t('Hi! I am the Nexus AI assistant') + '</h4>\n' +
        '<p>' + t('I can help you manage Power BI models, write DAX formulas, analyze data and more.') + '</p>\n' +
        '<ul class="nexus-suggestion-list">\n' +
        '<li class="nexus-suggestion-item" data-fill="Analyze the current model">' +
        '<div class="nexus-suggestion-title">' + t('Analyze the current model') + '</div>' +
        '<div class="nexus-suggestion-body">' + t('Get and analyze the model structure') + '</div></li>\n' +
        '<li class="nexus-suggestion-item" data-fill="Optimize DAX formulas">' +
        '<div class="nexus-suggestion-title">' + t('Optimize DAX formulas') + '</div>' +
        '<div class="nexus-suggestion-body">' + t('Improve measure performance') + '</div></li>\n' +
        '<li class="nexus-suggestion-item" data-fill="Generate a data analysis report">' +
        '<div class="nexus-suggestion-title">' + t('Generate a data analysis report') + '</div>' +
        '<div class="nexus-suggestion-body">' + t('Create a data analysis report') + '</div></li>\n' +
        '</ul>';
}
// core.js 在 React 挂载后也会发欢迎语，需要访问同一个生成函数。
window.nexusGreetingHtml = nexusGreetingHtml;

// 切换界面语言后，若当前聊天还是空白（只有欢迎语），重发一次以套用新语言。
window.addEventListener('nexus:langchange', function () {
    try {
        // 会话标题（New chat 是界面文案）
        var titleEl = document.getElementById('chat-current-title');
        if (titleEl && currentSessionTitle) {
            titleEl.innerText = (currentSessionTitle === 'New chat' && typeof window.nexusT === 'function')
                ? (window.nexusT('New chat') || currentSessionTitle)
                : currentSessionTitle;
        }
        if (!window.ShinyChatBridge || typeof window.ShinyChatBridge.sendGreeting !== 'function') return;
        if (typeof chatSessions !== 'undefined' && Array.isArray(chatSessions)) {
            var active = chatSessions.find(function (s) { return s && s.id === currentSessionId; });
            var turns = active && (active.turns || active.messages);
            if (turns && turns.length) return; // 已有对话内容，不动
        }
        if (window.ShinyChatBridge._greetingSent) {
            window.ShinyChatBridge.sendGreeting(nexusGreetingHtml(), false);
        }
    } catch (e) { /* 语言切换重绘失败不影响主流程 */ }
});

var _nexusChatSessionsLoading = false;
async function loadChatSessions() {
    // 防止并发重复加载：core.js 与 chat.js 各自注册了 appBridgeready 监听，
    // 两者会几乎同时触发本函数。无守卫时两次 loadConversation 并发渲染 → 聊天记录重复；
    // 切换会话/重进后自愈（单次 clean 渲染）正是此竞态的佐证。
    if (_nexusChatSessionsLoading) return;
    _nexusChatSessionsLoading = true;
    try {
        // Try new chat_core API first, fall back to old repo API
        if (window.appBridge && window.appBridge.api) {
            const res = await window.appBridge.api.get_conversation_list();
            if (res && res.success) {
                chatSessions = res.conversations || [];
                currentSessionId = res.active_id || (chatSessions[0]?.id);

                if (!currentSessionId && chatSessions.length > 0) {
                    currentSessionId = chatSessions[0].id;
                }

                if (chatSessions.length === 0) {
                    await createNewSession();
                } else if (currentSessionId) {
                    await switchSession(currentSessionId);
                }
                // Push sessions into shinychat's built-in history drawer
                refreshHistoryDrawer();
                // 初始化对话页模型快捷切换下拉
                initChatModelSwitcher();
                return;
            }
        }

        // Fallback to old session management
        const res = await appBridge.api.get_chat_sessions();
        chatSessions = res.sessions || [];

        if (chatSessions.length === 0) {
            createNewSession();
        } else {
            switchSession(chatSessions[0].id);
        }
    } catch (e) {
        console.error("Failed to load conversations:", e);
        try { createNewSession(); } catch (_) {}
    } finally {
        // 无论成功/失败都释放守卫，避免永久阻塞后续加载
        _nexusChatSessionsLoading = false;
    }
    initChatModelSwitcher();
}

// ==============================================
// 对话页模型快捷切换（多套配置）
// ==============================================
async function initChatModelSwitcher() {
    try {
        const r = await appBridge.api.get_model_profiles();
        const sel = document.getElementById('chat-model-switcher');
        if (!sel) return;
        sel.innerHTML = '';
        (r.profiles || []).forEach(p => {
            const o = document.createElement('option');
            o.value = p.id;
            const meta = (typeof getProviderMeta === 'function')
                ? getProviderMeta(normalizeProviderKey(p.provider || ''))
                : {};
            o.text = `${p.name || 'Unnamed'} · ${meta.label || p.provider || ''}`;
            sel.add(o);
        });
        if (r.active_id) sel.value = r.active_id;
    } catch (e) {
        console.warn('initChatModelSwitcher', e);
    }
}

async function onChatModelSwitch() {
    const sel = document.getElementById('chat-model-switcher');
    const id = sel ? sel.value : '';
    if (!id) return;
    try {
        const r = await appBridge.api.set_active_profile(id, currentSessionId || 'default');
        if (r && r.success) {
            // 切换后刷新 token 区模型名（聊天记录保留，不重渲染气泡）
            if (typeof fetchTokenInfo === 'function') fetchTokenInfo(currentSessionId);
        }
    } catch (e) {
        console.warn('onChatModelSwitch', e);
    }
}

function createNewSession() {
    if (isChatGenerating()) {
        alert("⚠️ A reply is being generated. Wait for it to finish or stop it before creating a new chat!");
        return;
    }
    return appBridge.api.create_conversation?.('New chat')
        .then(function (res) {
            if (res && res.success) {
                currentSessionId = res.id;
                currentSessionTitle = 'New chat';
                // Add to local list so it appears in history drawer immediately
                chatSessions.unshift({
                    id: currentSessionId,
                    title: currentSessionTitle,
                    updated_at: Date.now() / 1000
                });
                refreshHistoryDrawer();
                clearChatDisplay();
                // Reset token display for new session
                var tokenEl = document.getElementById('token-info-display');
                if (tokenEl) tokenEl.innerHTML = '';
                // 显示欢迎语（延迟等 clearMessages 在 React 中完成）
                if (window.ShinyChatBridge) {
                    setTimeout(function() {
                        window.ShinyChatBridge.sendGreeting(nexusGreetingHtml(), false);
                    }, 300);
                }
            }
        })
        .catch(function () {
            // Fallback to old method
            currentSessionId = 's_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
            currentSessionTitle = 'New chat';

            chatSessions.unshift({
                id: currentSessionId,
                title: currentSessionTitle,
                updated_at: Date.now() / 1000
            });

            switchSession(currentSessionId, true);
        });
}

async function deleteSession(id, e) {
    if (e) e.stopPropagation();

    if (isChatGenerating() && currentSessionId === id) {
        alert(CANNOT_DELETE_GENERATING);
        return;
    }

    if (!await nexusConfirm('Delete this chat?', 'Delete')) return;

    try {
        const res = await appBridge.api.delete_conversation(id);
        if (res && res.success) {
            chatSessions = chatSessions.filter(s => s.id !== id);

            if (currentSessionId === id) {
                if (chatSessions.length > 0) {
                    switchSession(chatSessions[0].id);
                } else {
                    createNewSession();
                }
            }
            refreshHistoryDrawer();
        }
    } catch (err) {
        // Fallback to old method
        await appBridge.api.delete_chat_session(id);
        chatSessions = chatSessions.filter(s => s.id !== id);

        if (currentSessionId === id) {
            if (chatSessions.length > 0) {
                switchSession(chatSessions[0].id);
            } else {
                createNewSession();
            }
        } else {
            refreshHistoryDrawer();
        }
    }
}

async function clearCurrentSessionHistory() {
    // 修复：原生 confirm() 在 Tauri WebView2 上返回值不可靠（同步对话框在部分
    // WebView2 版本上点「取消」也返回 true），导致取消时历史仍被清空。
    // 改走 Tauri dialog 插件的异步确认框（capabilities 已授 dialog:allow-confirm），
    // 返回 Promise<boolean>，语义确定。无 Tauri 环境时回退原生 confirm。
    const ok = await nexusConfirm(
        'Clear all history of the current chat? This also clears the AI\'s context memory.',
        'Clear history'
    );
    if (!ok) return;

    try {
        // 修复：必须调用 clear_chat_session（真正清空 chatlas 上下文 + chat_core
        // 记录 + repo 内容 + token 统计）。旧实现误调 switch_conversation，
        // 它只做「切换」不删数据 → 界面清屏但后端记忆与历史全保留，重开又回来。
        if (window.appBridge && window.appBridge.api && window.appBridge.api.clear_chat_session) {
            await window.appBridge.api.clear_chat_session(currentSessionId || 'default');
        }
    } catch (e) {
        console.error("Clear history failed:", e);
    }

    // Clear UI display
    clearChatDisplay();
    nexusPendingAttachments = [];
    renderAttachChips();
    await saveCurrentSession();
}

/** Clear the chat display and reset greeting state. */
function clearChatDisplay() {
    if (window.ShinyChatBridge) {
        window.ShinyChatBridge.clearMessages(true);
        window.ShinyChatBridge._greetingSent = false;
    }
}

// 判断当前是否正在生成 AI 回复。
// 说明（修复）：旧实现读 `#btn-stop-chat`，但该元素在整个 GUI 中并不存在，
// 导致本函数恒为 false，「生成中禁止切换/新建/删除会话」的守卫全部失效，
// 生成中切会话会把旧会话的流式内容渲染进新会话（串台）。
// 现在改为以全局 isGenerating 为准，并叠加 chat_bridge 的 isStreaming 兜底。
function isChatGenerating() {
    try {
        if (typeof isGenerating !== 'undefined' && isGenerating) return true;
        if (window.ShinyChatBridge && typeof window.ShinyChatBridge.isStreaming === 'function'
            && window.ShinyChatBridge.isStreaming()) return true;
    } catch (e) {}
    return false;
}

async function switchSession(id, needRender) {
    if (needRender === undefined) needRender = true;
    if (isChatGenerating()) {
        alert("⚠️ A reply is being generated. Wait for it to finish or stop it before switching chats!");
        return;
    }
    currentSessionId = id;
    // 切换对话时清空尚未发送的附件，避免跨会话串味
    nexusPendingAttachments = [];
    renderAttachChips();
    var session = chatSessions.find(function (s) { return s.id === id; });
    currentSessionTitle = session ? session.title : 'New chat';

    var titleEl = document.getElementById('chat-current-title');
    // 「New chat」是默认新会话标题，属于界面文案而非用户内容，按当前语言显示；
    // 其它标题是用户/自动生成的内容，原样展示不翻译。
    var shownTitle = (currentSessionTitle === 'New chat' && typeof window.nexusT === 'function')
        ? (window.nexusT('New chat') || currentSessionTitle)
        : currentSessionTitle;
    if (titleEl) titleEl.innerText = shownTitle;

    if (needRender) {
        refreshHistoryDrawer();
        loadConversation(id);
    }

    // Always refresh token display for this session
    fetchTokenInfo(id);
}

// 压缩摘要卡片的统一渲染：HTML 卡片视觉分隔「已压缩的历史」与「当前对话」，
// 保证「即时压缩 / 切换会话 / 重启重进」三处展示完全一致。
// 配色一律走 Bootstrap 主题变量（--bs-*），白天/夜间模式自动跟随，
// 不要写死 #f8f9fa / #dee2e6 之类的字面值（否则夜间模式下卡片会突兀发白）。
function renderCompactSummaryMarkdown(content) {
    return (
        '<div class="nxs-compact-sep nxs-compact-sep-top">↑ History above has been compacted</div>' +
        '<div class="nxs-compact-card">' +
        '<div class="nxs-compact-title">🗜️ Chat context compacted</div>' +
        '<div class="nxs-compact-body">' + (typeof marked !== 'undefined' ? marked.parse(content || '') : escapeHtml(content || '')) + '</div>' +
        '</div>' +
        '<div class="nxs-compact-sep nxs-compact-sep-bottom">↓ Current chat after compaction</div>'
    );
}

/**
 * 把「压缩后的历史」铺回聊天视图（自动压缩与 /compact 共用同一套渲染）。
 * result.turns: [{role:'system'|'user'|'assistant', content, ...}]，system 为压缩摘要。
 * 视图只是 record.json 的投影，持久化由后端 compact_chat_session 统一完成。
 */
function nexusRenderCompactedHistory(result, sid) {
    if (!result || !window.ShinyChatBridge) return false;
    var turns = result.turns || [];
    window.ShinyChatBridge.clearMessages(true);
    turns.forEach(function (t) {
        var content = t.content || '';
        if (t.role === 'user') {
            window.ShinyChatBridge.sendUserMessage(nexusBuildUserDisplayContent(t));
        } else if (t.role === 'system') {
            window.ShinyChatBridge.sendMessage('assistant', renderCompactSummaryMarkdown(content), 'html');
        } else {
            _renderAssistantTurn(t);
        }
    });
    if (typeof nexusScheduleUserAttachments === 'function') nexusScheduleUserAttachments(turns);
    return true;
}

async function loadConversation(id) {
    // Always clear the display first when switching
    clearChatDisplay();

    try {
        const res = await appBridge.api.switch_conversation(id);
        if (res && res.success) {
            var record = res.record;
            if (window.ShinyChatBridge) {
                if (record && record.root && record.root.ui && record.root.ui.length > 0) {
                    // Rebuild messages from record
                    var uiMessages = record.root.ui;
                    for (var i = 0; i < uiMessages.length; i++) {
                        var msg = uiMessages[i];
                        if (msg.role === 'system') {
                            // 压缩摘要：以「对话上下文已压缩」标题 + 分割线呈现，与 /compact 重渲染保持一致
                            window.ShinyChatBridge.sendMessage('assistant', renderCompactSummaryMarkdown(msg.content), 'html');
                        } else if (msg.role === 'user') {
                            window.ShinyChatBridge.sendUserMessage(nexusBuildUserDisplayContent(msg));
                        } else {
                            // assistant：优先按 segments 逐段渲染（保留工具卡片 HTML / thinking 等
                            // content_type），无 segments 时回退为单条 markdown
                            _renderAssistantTurn(msg);
                        }
                    }
                    // 恢复 fork 分支版本导航（编辑-重发产生的 sibling）：
                    // 遍历 ui 计算每条消息的前端下标，把存在多版本的 fork 点映射成
                    // update_siblings 所需的 {index, total}，使 ‹ n / m › 控件重新出现。
                    try {
                        var siblings = (record.root && record.root.siblings) || {};
                        var siblingActive = (record.root && record.root.sibling_active) || {};
                        var sibData = {};
                        var nonSystemCount = 0;
                        for (var k = 0; k < uiMessages.length; k++) {
                            var mm = uiMessages[k];
                            if (!mm || mm.role === 'system') continue;
                            var tIdx = nonSystemCount; // 该消息在 turns 中的下标
                            nonSystemCount++;
                            var key = String(tIdx);
                            if (siblings[key] && siblings[key].length >= 2) {
                                sibData[k] = {
                                    index: (siblingActive[key] != null ? siblingActive[key] : 0),
                                    total: siblings[key].length
                                };
                            }
                        }
                        if (Object.keys(sibData).length > 0 &&
                            window.ShinyChatBridge && window.ShinyChatBridge.sendSiblings) {
                            window.ShinyChatBridge.sendSiblings(sibData);
                        }
                    } catch (e) {
                        console.error('siblings restore failed', e);
                    }
                    // 把历史消息里的图片/文件直接用附件块挂到用户气泡（与实时发送同一路径，
                    // 走 MutationObserver 扛住 React 重渲染；不再依赖 shinychat 渲染 data: 图片）
                    nexusScheduleUserAttachments(uiMessages);
                } else {
                    // Empty conversation — clear and show greeting
                    window.ShinyChatBridge.clearMessages(true);
                    window.ShinyChatBridge.sendClearGreeting();
                    window.ShinyChatBridge.sendGreeting(nexusGreetingHtml(), false);
                }
            }

            // Update token display for this session
            // 延迟多次尝试：React 渲染历史消息是异步的，需要等气泡都出现后再渲染徽章
            fetchTokenInfo(id);
            setTimeout(function() { fetchTokenInfo(id); }, 800);
            setTimeout(function() { fetchTokenInfo(id); }, 2000);
        } else {
            // switch_conversation 失败：显示 greeting 避免空白
            if (window.ShinyChatBridge) {
                window.ShinyChatBridge.clearMessages(true);
                window.ShinyChatBridge.sendGreeting(nexusGreetingHtml(), false);
            }
        }
    } catch (e) {
        console.error("Failed to load conversation:", e);
        // 异常时也显示 greeting
        if (window.ShinyChatBridge) {
            window.ShinyChatBridge.clearMessages(true);
            window.ShinyChatBridge.sendGreeting(nexusGreetingHtml(), false);
        }
    }
}

/**
 * 从用户消息内容中剥离「图片的 Agnes 理解」段。
 * 该段仅用于把图片理解结果喂给模型；实时发送时用户气泡只显示输入框里的文本，并不展示它。
 * 但存储的 content 里混入了这段文字，恢复/压缩重渲染时若原样渲染，会被错误地塞进用户气泡。
 * 这里在展示前剥离，使恢复后与实时发送表现一致。
 * 覆盖三种形态：成功块 / 失败块 / 异常块。
 */
function nexusStripAgnesUnderstanding(content) {
    if (content == null) return content;
    var s = String(content);
    // 成功块：[图片「name」的 Agnes 理解] ... [图片理解结束]
    s = s.replace(/\n*\[图片「[^\]]*」的 Agnes 理解\][\s\S]*?\[图片理解结束\]\n*/g, '');
    // 失败块：[图片「name」Agnes 理解失败] <err>
    s = s.replace(/\n*\[图片「[^\]]*」Agnes 理解失败\][^\n]*\n*/g, '');
    // 异常块：⚠️ 调用 Agnes 理解图片时出错：<err>
    s = s.replace(/\n*⚠️ 调用 Agnes 理解图片时出错：[^\n]*\n*/g, '');
    // English-marker variants produced by the Rust backend
    s = s.replace(/\n*\[Image \"[^\]]*\" Agnes understanding\][\s\S]*?\[End image understanding\]\n*/g, '');
    s = s.replace(/\n*\[Image \"[^\]]*\" Agnes understanding failed\][^\n]*\n*/g, '');
    s = s.replace(/\n*⚠️ Error calling Agnes image understanding: [^\n]*\n*/g, '');
    return s.trim();
}

/**
 * 构造用户消息在「恢复 / 压缩重渲染」时的展示文本：
 *  1) 剥离 Agnes 图片理解段（见 nexusStripAgnesUnderstanding）；
 *  2) 剥离可能存在的附件 markdown token（![name](url) / 📎 [name](url)）。
 *     注意：恢复时图片不再塞进 markdown 交给 shinychat 渲染——shinychat 渲染
 *     data: 图片在恢复场景下不可靠（会出现破图）。图片改由 nexusScheduleUserAttachments
 *     直接把附件块追加到用户气泡（与实时发送完全一致、data_url 完整），并用 MutationObserver
 *     扛住 React 的异步重渲染。
 * 入参 msg 需含 content，可选含 attachments（每项 {name, mime, data_url}）。
 */
function nexusBuildUserDisplayContent(msg) {
    var content = msg && msg.content != null ? String(msg.content) : '';
    content = nexusStripAgnesUnderstanding(content);
    // 剥离附件 token（图片/文件），恢复时改由 nexusScheduleUserAttachments 直接挂块
    content = content
        .replace(/!\[[^\]]*\]\((data:[^)\s]+|https?:\/\/[^)\s]+)\)/g, '')
        .replace(/📎\s*\[[^\]]*\]\((data:[^)\s]+|https?:\/\/[^)\s]+)\)/g, '')
        .replace(/\n{2,}/g, '\n')
        .trim();
    return content;
}

/**
 * 收集用户消息的附件规格（按出现顺序），供 nexusScheduleUserAttachments 直接挂块。
 * 来源优先级：msg.attachments（重开恢复，data_url 完整）> 从 content 解析 markdown token
 * （compact / 旧记录里图片内嵌在 content 的情况）。
 */
function nexusCollectUserAttachSpecs(messages) {
    var specs = [];
    if (!messages) return specs;
    for (var i = 0; i < messages.length; i++) {
        var m = messages[i];
        if (!m || m.role !== 'user') continue;
        var atts = m.attachments;
        if (atts && atts.length) {
            specs.push(atts);
            continue;
        }
        var found = nexusParseAttachmentsFromText(m.content || '');
        if (found.length) specs.push(found);
    }
    return specs;
}

// 恢复时按用户气泡顺序补齐附件块（图片/文件）。
// 用 MutationObserver 持续观察消息容器：React 重渲染会移除手动追加的节点，
// 观察到某用户气泡缺少附件块时自动补回，避免「重启后图片不显示 / 破图」。
// 直接复用 nexusAttachmentsBlock（与实时发送同一路径，data_url 完整、图片可正常加载）。
var _nexusAttachObserver = null;
var _nexusAttachSpecs = [];
var _nexusAttachTimer = null;

function nexusScheduleUserAttachments(messages) {
    _nexusAttachSpecs = nexusCollectUserAttachSpecs(messages);
    // 切换会话时清掉上一次的自动停止定时器，避免误断当前观察
    if (_nexusAttachTimer) { clearTimeout(_nexusAttachTimer); _nexusAttachTimer = null; }
    var c = nexusChatMessageContainer();
    if (!c) {
        // 容器尚未Ready，稍后重试
        setTimeout(function () { nexusScheduleUserAttachments(messages); }, 200);
        return;
    }
    var apply = function () {
        if (!_nexusAttachSpecs.length) return;
        var bubbles = c.querySelectorAll(
            '.shiny-chat-message--user, .message--user, .shiny-chat-user-message, [data-role="user"]'
        );
        var idx = 0;
        Array.prototype.forEach.call(bubbles, function (bubble) {
            if (idx >= _nexusAttachSpecs.length) return;
            var spec = _nexusAttachSpecs[idx];
            idx++; // 无论是否已挂过都推进，保证多张图片与气泡顺序一一对应
            if (bubble.querySelector('.nexus-msg-attachments')) return;
            var block = nexusAttachmentsBlock(spec);
            if (block) bubble.appendChild(block);
        });
    };
    apply(); // 立即试一次（气泡可能已Ready）
    if (_nexusAttachObserver) _nexusAttachObserver.disconnect();
    _nexusAttachObserver = new MutationObserver(function () { apply(); });
    _nexusAttachObserver.observe(c, { childList: true, subtree: true });
    // 恢复通常在数秒内完成，超时后停止观察，避免长期挂着
    _nexusAttachTimer = setTimeout(function () {
        if (_nexusAttachObserver) {
            _nexusAttachObserver.disconnect();
            _nexusAttachObserver = null;
        }
        _nexusAttachTimer = null;
    }, 20000);
}

/**
 * 渲染一条 assistant 消息：有 segments 时用 sendChunk+finishStream 逐段渲染
 * （与实时流式完全一致，工具卡片 HTML 不会当 markdown 吞掉），
 * 无 segments 时回退为单条 markdown。
 */
function _renderAssistantTurn(msg) {
    var segs = msg.segments;
    if (segs && segs.length > 0) {
        // 关键修复：重放必须先开流，工具块才能经 block_insert 内联进同一助手消息、
        // 并按 request_id 与结果正确关联（与实时流式路径一致）。
        // 否则 sendToolBlock 在「无流」时会退化为独立 message action，工具结果无法关联
        // 请求，重放后工具卡要么丢失、要么卡在「执行中」。
        // 仅当首个段就是工具调用（无前导文本）时，用空 chunk 先把流打开，避免结果游离。
        var streamOpened = false;
        for (var si = 0; si < segs.length; si++) {
            var ct = segs[si].content_type || 'markdown';
            if (ct === 'tool_request' || ct === 'tool_result') {
                if (!streamOpened) {
                    window.ShinyChatBridge.sendChunk("");
                    streamOpened = true;
                }
                window.ShinyChatBridge.sendToolBlock(segs[si].content || '');
            } else {
                window.ShinyChatBridge.sendChunk(segs[si].content || '', ct);
                streamOpened = true;
            }
        }
        window.ShinyChatBridge.finishStream();
    } else {
        window.ShinyChatBridge.sendMessage('assistant', msg.content || '', msg.content_type || 'markdown');
    }
}

/**
 * Fetch token info for a specific session from backend and update display.
 */
async function fetchTokenInfo(sessionId) {
    try {
        if (window.appBridge && window.appBridge.api) {
            var info = await window.appBridge.api.get_token_info(sessionId || 'default');
            if (info && info.success) {
                // 后端返回 perTurn（camelCase）和已计算的总量
                renderTokenDisplay({
                    model: info.model || '',
                    totalInput: info.totalInput || 0,
                    totalOutput: info.totalOutput || 0,
                    lastInput: info.lastInput || 0,
                    lastOutput: info.lastOutput || 0,
                    contextTokens: info.contextTokens || 0,
                    contextWindow: info.contextWindow || 0,
                    contextPercent: info.contextPercent || 0,
                    compactThreshold: info.compactThreshold || 0,
                    priceSource: info.priceSource || '',
                    cost: info.cost || 0,
                    perTurn: info.perTurn || []
                });
            } else {
                renderTokenDisplay({ model: '', totalInput: 0, totalOutput: 0, lastInput: 0, lastOutput: 0, contextTokens: 0, priceSource: '', cost: 0, perTurn: [] });
            }
        }
    } catch (e) {
        console.error("Failed to fetch token info:", e);
    }
}

// ==============================================
// Shinychat submit handler — called by shim when user submits
// ==============================================

/**
 * Global callback invoked by shinychat_shim.js when the transport
 * detects a user message submission. Routes to backend chat_stream_v2.
 */
window._nexus_submitToBackend = async function(text, attachments) {
    const pending = nexusPendingAttachments || [];
    if ((!text || !text.trim()) && (!attachments || attachments.length === 0) && pending.length === 0) return;
    if (isGenerating) return;

    const webSearch = document.getElementById('chat-web-search')?.checked || false;
    // 图片理解来源：开关打开则交由 Agnes 分析布局/样式，否则本机模型直接理解
    const imageUnderstand = document.getElementById('agnes-image-understand')?.checked ? 'agnes' : 'model';
    const allAttachments = (attachments || []).concat(pending);
    // 提交后立即清空待发送附件与预览
    nexusPendingAttachments = [];
    renderAttachChips();
    // 先把附件渲染进聊天记录（用户气泡下方），确保发送的图片/文件体现在对话上下文
    if (allAttachments.length) {
        nexusAppendAttachmentsToLastUserBubble(allAttachments);
    }
    await submitUserMessage(text ? text.trim() : '', currentSessionId, webSearch, allAttachments, imageUnderstand);
};

/**
 * 【第3批】发送失败统一处理：错误气泡（带错误标记）+ 一键重试 + 保留草稿
 * 之前失败只贴一段文字：输入框已被清空、附件已被丢弃、也没有重试入口，
 * 用户必须重新打字/重新选图，且重发会重复插入用户气泡。
 */
window.__nx_retry_payload = null;

function nexusEscapeHtml(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function nexusRestoreDraft(text, attachments) {
    try {
        if (text) {
            var ta = document.getElementById('nexus-chat-input')
                || document.querySelector('.shiny-chat-input textarea')
                || document.querySelector('#page-chat textarea');
            if (ta) {
                ta.value = text;
                ta.dispatchEvent(new Event('input', { bubbles: true }));
            }
        }
    } catch (e) {}
    try {
        if (attachments && attachments.length) {
            nexusPendingAttachments = attachments.slice();
            if (typeof renderAttachChips === 'function') renderAttachChips();
        }
    } catch (e) {}
}

function nexusClearDraft() {
    try {
        var ta = document.getElementById('nexus-chat-input')
            || document.querySelector('.shiny-chat-input textarea')
            || document.querySelector('#page-chat textarea');
        if (ta) {
            ta.value = '';
            ta.dispatchEvent(new Event('input', { bubbles: true }));
        }
    } catch (e) {}
    try {
        nexusPendingAttachments = [];
        if (typeof renderAttachChips === 'function') renderAttachChips();
    } catch (e) {}
}

function nexusHandleSendFailure(failText, text, attachments, sessionId) {
    window.__nx_retry_payload = {
        text: text || '',
        attachments: attachments || [],
        sessionId: sessionId || currentSessionId || 'default',
    };
    var card =
        '<div class="nexus-error-card" data-error="1">' +
        '<div class="nexus-error-text">' + nexusEscapeHtml(failText).replace(/\n/g, '<br>') + '</div>' +
        '<div class="nexus-error-actions">' +
        '<button class="btn btn-sm btn-outline-primary" data-nexus-error-action="retry">Retry</button>' +
        '<button class="btn btn-sm btn-outline-secondary" data-nexus-error-action="dismiss">Close</button>' +
        '</div></div>';
    try {
        // Render as a complete html content block. shinychat renders "html"
        // segments through hast->React, where inline onclick attributes become
        // inert string props (React never executes string event handlers), so
        // the buttons must use data-* actions picked up by the delegated
        // listener registered in nexusInitErrorCardActions() below.
        window.ShinyChatBridge.sendMessage('assistant', card, 'html');
    } catch (e) {
        console.error('Error rendering the failure card:', e);
    }
    nexusRestoreDraft(text, attachments);
}

/**
 * 失败卡片按钮的事件委托。卡片本身经 shinychat 的 hast->React 管道渲染，
 * inline onclick 会被转成字符串值 prop 而永不触发，因此这里在 document 上
 * 委托捕获 data-nexus-error-action 点击（一次性注册，重复调用安全）。
 */
function nexusInitErrorCardActions() {
    if (window.__nx_error_actions_bound) return;
    window.__nx_error_actions_bound = true;
    document.addEventListener('click', function (ev) {
        var target = ev.target;
        if (!(target && target.closest)) return;
        var btn = target.closest('[data-nexus-error-action]');
        if (!btn) return;
        // 卡片可能被 React 重渲染替换节点，只认 .nexus-error-card 内的按钮。
        if (!btn.closest('.nexus-error-card')) return;
        var action = btn.getAttribute('data-nexus-error-action');
        if (action === 'retry') {
            ev.preventDefault();
            if (typeof window.retryLastMessage === 'function') window.retryLastMessage();
        } else if (action === 'dismiss') {
            ev.preventDefault();
            if (typeof window.dismissLastError === 'function') window.dismissLastError();
        }
    });
}
nexusInitErrorCardActions();

window.retryLastMessage = function () {
    var p = window.__nx_retry_payload;
    if (!p) return;
    if (isGenerating) {
        // The previous stream may still be finalising. Queue the retry for the
        // next tick instead of silently doing nothing.
        window.setTimeout(retryLastMessage, 100);
        return;
    }
    window.__nx_retry_payload = null;
    try { dismissLastError(); } catch (e) {}
    nexusClearDraft();
    var webSearch = document.getElementById('chat-web-search')?.checked || false;
    var imageUnderstand = document.getElementById('agnes-image-understand')?.checked ? 'agnes' : 'model';
    submitUserMessage(p.text, p.sessionId, webSearch, p.attachments, imageUnderstand);
};

window.dismissLastError = function () {
    try {
        var els = document.querySelectorAll('.nexus-error-card');
        if (els.length) els[els.length - 1].remove();
    } catch (e) {}
};

/**
 * Global callback for cancel/stop. Invoked by shinychat_shim.js
 * when the transport detects a cancel button click.
 */
window._nexus_cancelChat = function() {
    abortChat();
};

/**
 * 编辑并重发某条用户消息（fork 分支）。由 shinychat_shim.js 的
 * _message_edit 钩子触发（载荷 { index, content, attachments }）。
 * index 为前端消息列表下标，直接转发给后端 chat_message_edit。
 */
window._nexus_messageEdit = async function(index, content, attachments) {
    if (!window.appBridge || !window.appBridge.api) return;
    // 编辑重发期间锁定输入，避免与正常发送/另一次编辑竞争同一流式通道
    // （否则并发两路 sendChunk 会把新回复切成多条或互相覆盖）。
    if (isGenerating) return;
    isGenerating = true;
    try {
        // 图片理解来源与正常发送保持一致：否则「编辑一条带图消息并重发」时
        // 图片既不进 Agnes 也不进主模型，表现为「发了图片 AI 看不到」。
        var imageUnderstand = document.getElementById('agnes-image-understand')?.checked ? 'agnes' : 'model';
        var normAtts = (attachments || []).map(function (a) {
            return nexusNormalizeAttachment(a);
        });
        await window.appBridge.api.chat_message_edit(
            index, content, normAtts, currentSessionId || 'default', imageUnderstand
        );
    } catch (e) {
        console.error('chat_message_edit failed', e);
    } finally {
        isGenerating = false;
    }
};

/**
 * 在 fork 分支的版本间切换（‹ / ›）。由 shinychat_shim.js 的
 * _message_navigate 钩子触发（载荷 { index, direction }）。
 */
window._nexus_messageNavigate = async function(index, direction) {
    if (!window.appBridge || !window.appBridge.api) return;
    try {
        await window.appBridge.api.chat_message_navigate(
            index, direction, currentSessionId || 'default'
        );
    } catch (e) {
        console.error('chat_message_navigate failed', e);
    }
};

/**
 * Global callback for slash commands (e.g. /clear, /search, /compact).
 * Invoked by shinychat_shim.js when a slash command is dispatched.
 */
// 固定预设斜杠命令（不含已在首屏问候语中展示的三个预设问题）
window.NEXUS_BUILTIN_SLASH_COMMANDS = [
    { name: "help", description: "Show available slash commands and capabilities", echo: true },
    { name: "context", description: "Show the model context injected in this session (PBIP / model structure)", echo: true },
    { name: "search", description: "Search the web: /search <keyword>", echo: true },
    { name: "report", description: "Generate a data analysis report interactively", echo: true },
    { name: "clear", description: "Clear the current chat history and reset context", echo: true },
    { name: "compact", description: "Compact chat context, keeping a summary to continue", echo: true }
];

// 后台任务进度显示：统一在左下角状态栏（token-info-display 旁边）
// 所有阻断操作（compact、report 等）的进度都显示在这里
window.updateCompactProgress = function (payload) {
    var stage = (payload && payload.stage) || '';
    var text = (payload && payload.text) || 'Working…';
    var el = document.getElementById('nexus-task-status');
    var tokenEl = document.getElementById('token-info-display');
    if (!el) return;
    // 【第3批】只接受已知阶段；未知阶段直接忽略，避免乱 payload 把状态栏钉死
    var _KNOWN = { start: 1, verify: 1, progress: 1, done: 1, error: 1 };
    if (stage && !_KNOWN[stage]) {
        console.warn('[task] Unknown progress stage ignored:', stage);
        return;
    }
    // 进行中超时自愈：90 秒仍未收到 done/error 就自动复位（否则 spinner 永久转）
    if (window.__nx_task_watchdog) {
        clearTimeout(window.__nx_task_watchdog);
        window.__nx_task_watchdog = null;
    }
    if (!stage || stage === 'start' || stage === 'verify' || stage === 'progress') {
        window.__nx_task_watchdog = setTimeout(function () {
            try {
                el.innerHTML = '⚠️ Operation timed out and was reset';
                el.style.color = '#fd7e14';
                el.style.display = '';
                setTimeout(function () {
                    el.style.display = 'none';
                    el.innerHTML = '';
                    if (tokenEl) tokenEl.style.opacity = '';
                }, 1500);
            } catch (e) {}
        }, 90000);
    }

    if (stage === 'done' || stage === 'error') {
        var icon = stage === 'done' ? '✅' : '❌';
        el.innerHTML = icon + ' ' + text;
        el.style.color = stage === 'done' ? '#198754' : '#dc3545';
        // 1.5 秒后清除任务状态，恢复 token 显示
        setTimeout(function () {
            el.style.display = 'none';
            el.innerHTML = '';
            if (tokenEl) tokenEl.style.opacity = '';
        }, 1500);
        return;
    }
    // 进行中：显示 spinner，token 信息半透明
    el.style.display = '';
    el.style.color = '#0d6efd';
    el.innerHTML = '<span class="spinner-border spinner-border-sm" role="status" style="width:0.7rem;height:0.7rem;"></span> ' + text;
    if (tokenEl) tokenEl.style.opacity = '0.4';
};

// 重建斜杠命令列表（聊天挂载 / 脚本加载时调用）
// 防御性实现：ShinyChatBridge 或传输通道未Ready时自动重试，避免斜杠命令永远注册不上。
window.refreshSlashCommands = function () {
    var attempts = 0;
    function trySend() {
        if (!window.ShinyChatBridge) {
            // 桥接对象尚未注入（脚本加载顺序），最多重试 ~5 秒
            if (attempts++ < 50) { setTimeout(trySend, 100); }
            return;
        }
        var commands = (window.NEXUS_BUILTIN_SLASH_COMMANDS || []).slice();
        try {
            window.ShinyChatBridge.sendSlashCommands(commands);
        } catch (e) {
            // 传输通道偶发未Ready：再重试几次，而非静默放弃
            if (attempts++ < 50) { setTimeout(trySend, 100); }
            else console.error('Failed to send slash command:', e);
        }
    }
    trySend();
};
// 脚本一加载就尽早注册斜杠命令（传输通道Ready前会被 chat_bridge 排队，挂载前即可灌满 slashCommands）
window.refreshSlashCommands();

window._nexus_slashCommand = async function(command, userText) {

    if (command === 'help') {
        // /help — 列出可用斜杠命令与核心能力
        var helpMd = [
            "**Nexus slash commands**",
            "",
            "| Command | Description |",
            "| --- | --- |",
            "| `/help` | Show this help |",
            "| `/context` | Show the injected model context (PBIP / model structure) |",
            "| `/search <keyword>` | Search the web for the given content and summarize |",
            "| `/report` | Interactively generate a data analysis report (AI asks about content / format / save location) |",
            "| `/clear` | Clear the current chat history and reset context |",
            "| `/compact` | Compact the chat context, keeping a summary to continue |",
            "",
            "**Available capabilities**",
            "- Type `@` to mention tables / measures / columns and inject their structure into the chat",
            "- Web search: toggle in the chat header, or use `/search`",
            "- PBIP project read/write (experimental): enable it in Settings first, then choose a PBIP project folder",
            "- Agnes image generation and understanding: available after configuring an Agnes key"
        ].join("\n");
        if (window.ShinyChatBridge) window.ShinyChatBridge.sendMessage('assistant', helpMd, 'markdown');
        return;
    }

    if (command === 'context') {
        // /context — 查看当前注入的模型上下文
        try {
            var cfg = await window.appBridge.api.get_config();
            var pbipOn = !!(cfg && cfg.pbip_experimental === true);
            var pbip = pbipOn ? ((cfg && cfg.pbip_path) || '') : '';
            var ctxLines = ['**Current model context**'];
            try {
                var pr2 = await window.appBridge.api.get_model_profiles();
                var act = (pr2.profiles || []).find(function (p) { return p.id === pr2.active_id; });
                if (act) ctxLines.push('- Model profile: **' + escapeHtml(act.name) + '**');
            } catch (e) {}
            ctxLines.push('- PBIP project: ' + (!pbipOn ? 'Disabled (experimental feature off)' : (pbip ? '`' + escapeHtml(pbip) + '`' : 'Not configured')));
            var raw = await window.appBridge.api.get_model_tree();
            var tables = [];
            if (Array.isArray(raw)) tables = raw;
            else if (raw && raw.data) tables = raw.data;
            else if (raw && raw.tables) tables = raw.tables;
            var mCount = 0, cCount = 0;
            tables.forEach(function (t) {
                (t.children || []).forEach(function (c) {
                    if (c.type === 'measure') mCount++;
                    else if (c.type === 'column') cCount++;
                });
            });
            ctxLines.push('- Model structure: ' + tables.length + ' tables / ' + mCount + ' measures / ' + cCount + ' columns');
            if (tables.length) {
                ctxLines.push('- Table list: ' + tables.map(function (t) { return t.name; }).join('、'));
            }
            ctxLines.push('');
            ctxLines.push('Type `@` in the chat to inject the structure of a specific table / measure / column into the context.');
            window.ShinyChatBridge.sendMessage('assistant', ctxLines.join('\n'), 'markdown');
        } catch (e) {
            console.error('/context command failed:', e);
            if (window.ShinyChatBridge) window.ShinyChatBridge.sendMessage('assistant',
                'Failed to get model context: ' + (e && e.message ? e.message : e), 'markdown');
        }
        return;
    }

    if (command === 'report') {
        // /report — 交互式报告生成
        // 不再解析命令行参数，而是通过 AI 对话完成：
        // AI 会询问用户报告内容、格式、保存位置，然后调用 save_report 工具保存
        if (isGenerating) return;
        var reportHint = (userText || '').trim() || 'Please generate a data analysis report for me';

        // 将 /report 作为普通对话发送，AI 会交互式引导用户
        if (window.ShinyChatBridge) {
            window.ShinyChatBridge.sendUserMessage(reportHint);
        }
        // 修复：并入统一发送流水线（超时保护、生成状态、按钮复位、历史保存、
        // token 刷新、错误气泡）。旧实现裸调 chat_stream_v2，期间用户还能再发
        // 消息，导致两个流同时写 ShinyChatBridge 单例、chunk 交错丢内容。
        try {
            await submitUserMessage(reportHint, currentSessionId || 'default', false, null, 'model');
        } catch (e) {
            console.error('/report chat failed:', e);
        }
        return;
    }

    if (command === 'clear') {
        // Clear chatlas memory and persistent history
        try {
            if (window.appBridge && window.appBridge.api) {
                await window.appBridge.api.clear_chat_session(currentSessionId);
            }
        } catch (e) {
            console.error("Clear session failed:", e);
        }
        clearChatDisplay();
        var tokenEl = document.getElementById('token-info-display');
        if (tokenEl) tokenEl.innerHTML = '';
        // Also reset greeting so it reappears
        if (window.ShinyChatBridge) {
            setTimeout(function() {
                window.ShinyChatBridge.sendGreeting(nexusGreetingHtml(), false);
            }, 300);
        }
    }
    if (command === 'compact') {
        // Compact: 压缩上下文后清空视图并按压缩后的历史重新渲染
        if (window._compactRunning) return;
        window._compactRunning = true;
        if (window.updateCompactProgress) window.updateCompactProgress({ stage: 'start', text: 'Compacting chat context…' });
        try {
            if (window.appBridge && window.appBridge.api && window.ShinyChatBridge) {
                var result = await window.appBridge.api.compact_chat_session(currentSessionId);
                if (result && result.success) {
                    window.ShinyChatBridge.clearMessages(true);  // true: 同时清除 greeting
                    var turns = result.turns || [];
                    turns.forEach(function (t) {
                        var content = t.content || '';
                        if (t.role === 'user') {
                            window.ShinyChatBridge.sendUserMessage(nexusBuildUserDisplayContent(t));
                        } else if (t.role === 'system') {
                            // 压缩摘要：以醒目标题 + 分割线呈现「对话上下文已压缩」，
                            // 让压缩后的上下文在聊天记录里清晰可见（而非只在控制台打印）。
                            window.ShinyChatBridge.sendMessage('assistant', renderCompactSummaryMarkdown(content), 'html');
                        } else {
                            _renderAssistantTurn(t);
                        }
                    });
                    // 压缩后重渲染时同样直接挂附件块（图片/文件）
                    nexusScheduleUserAttachments(turns);
                    if (window.updateCompactProgress) window.updateCompactProgress({ stage: 'done', text: 'Context compacted (kept ' + (result.kept_turns || 0) + ' turns)' });
                    // 重新获取 token 信息（含 per_turn 徽章数据），延迟以等 React 渲染
                    setTimeout(function() { fetchTokenInfo(currentSessionId); }, 300);
                } else if (result && !result.success) {
                    if (window.updateCompactProgress) window.updateCompactProgress({ stage: 'error', text: 'Compaction failed: ' + (result.error || '') });
                }
            }
        } catch (e) {
            console.error("Compact session failed:", e);
            if (window.updateCompactProgress) window.updateCompactProgress({ stage: 'error', text: 'Compaction failed' });
        } finally {
            window._compactRunning = false;
        }
    }
    if (command === 'search') {
        // /search query — perform a web search in the current conversation
        var query = userText ? userText.trim() : '';
        if (!query) return;
        if (isGenerating) return;
        isGenerating = true;
        toggleChatButtons(true);
        try {
            if (window.appBridge && window.appBridge.api) {
                await window.appBridge.api.chat_stream_v2(
                    'Please use the web_search tool to search and summarize the following: ' + query,
                    currentSessionId || 'default',
                    false,
                    null
                );
            }
        } catch (err) {
            console.error("Search error:", err);
        } finally {
            toggleChatButtons(false);
            isGenerating = false;
            await saveCurrentSession();
            try { fetchTokenInfo(currentSessionId || 'default'); } catch (e) {}
        }
    }
};

/**
 * Submit a user message to the backend via the bridge.
 * This is the single entry point for all user submissions.
 */
// 后端 chat_stream_v2 是同步阻塞调用；若模型端点不可达/无响应会永久挂起，
// 导致 await 永不 resolve、isGenerating 卡死、之后所有消息被静默丢弃。
// 用 Promise.race 套一层超时：超时即 reject，catch 里中止后端流并复位状态。
//
// 秒数与后端 httpx 读写超时同源（配置项 http_timeout，默认 600 秒）：
// 启动时 loadSettings() 会用配置值调 setChatTimeoutMs()，此处只是「还没拿到配置」时的兜底。
// 前端闸门必须 >= 后端超时，否则后端还在等模型、前端先把请求判死了。
var CHAT_TIMEOUT_MS = 600000;

function setChatTimeoutMs(ms) {
    var n = parseInt(ms, 10);
    if (isFinite(n) && n > 0) CHAT_TIMEOUT_MS = n;
    return CHAT_TIMEOUT_MS;
}

function chatTimeoutSeconds() {
    return Math.round(CHAT_TIMEOUT_MS / 1000);
}

function withChatTimeout(promise) {
    return new Promise(function (resolve, reject) {
        var done = false;
        var timer = setTimeout(function () {
            if (!done) {
                done = true;
                reject(new Error("CHAT_TIMEOUT"));
            }
        }, CHAT_TIMEOUT_MS);
        promise.then(
            function (v) {
                if (!done) { done = true; clearTimeout(timer); resolve(v); }
            },
            function (e) {
                if (!done) { done = true; clearTimeout(timer); reject(e); }
            }
        );
    });
}

// 思考块 折叠管理（修复「点击思考不折叠」+「默认折叠」）
// ------------------------------------------------------------
// 背景：shinychat 0.7.1 bundle 用 React 状态控制折叠：
//   - 思考块 body 始终在 DOM，[data-expanded] 在 .shiny-chat-thinking-content 上驱动显隐；
//     但 header 的收起回调 l?.() 是空操作，且流式时 bundle 会自动置 data-expanded=展开，
//     因此直接改 data-expanded 会被 React 重渲染冲掉、且点击无法折叠。
//   - 工具块 0.7.1：React 内部 useState 控制 hidden/[aria-expanded]，默认 e.expanded=false
//     即折叠；点击 button 切换 r=!r 状态天然支持展开/折叠。我们不接管工具块。
//
// 方案：用我们自己控制的 data-x-expanded 属性作为唯一真相源 + !important CSS 接管显隐，
//       与 React 状态解耦，重渲染冲不掉。注意：仅用于思考块，工具块不再接管。默认折叠。
(function setupThinkingCollapse() {
    document.addEventListener('click', function (e) {
        var header = e.target && e.target.closest ? e.target.closest('.shiny-chat-thinking-header') : null;
        if (!header) return;
        var wrap = header.closest('.shiny-chat-thinking');
        if (!wrap) return;
        if (wrap.hasAttribute('data-x-expanded')) wrap.removeAttribute('data-x-expanded');
        else wrap.setAttribute('data-x-expanded', '');
    }, false);
})();

async function submitUserMessage(text, sessionId, webSearch, attachments, imageUnderstand) {
    if (!text && (!attachments || attachments.length === 0)) return;
    if (isGenerating) return;

    isGenerating = true;
    toggleChatButtons(true);
    // 记录本次流所属会话：chat_bridge 收到 chunk 时会比对当前会话，
    // 不一致就丢弃，避免生成中切换会话造成「旧会话回答渲染进新会话」。
    window.__nx_stream_session = sessionId || currentSessionId || 'default';

    try {
        if (window.appBridge && window.appBridge.api) {
            var attachPayload = null;
            if (attachments && attachments.length > 0) {
                attachPayload = attachments.map(function (a) {
                    return nexusNormalizeAttachment(a);
                });
            }
            const res = await withChatTimeout(window.appBridge.api.chat_stream_v2(
                text ? text.trim() : '',
                sessionId || 'default',
                !!webSearch,
                attachPayload ? JSON.stringify(attachPayload) : null,
                imageUnderstand || 'model'
            ));

            if (!res || !res.success) {
                // 失败提示：只显示后端给出的「用户可读」文案，绝不渲染 traceback。
                // 技术细节用 console.error 留档，便于排查。
                var errMsg = (res && res.msg) ? res.msg : "The backend returned no valid response";
                try {
                    if (typeof window.nexusLocalizeError === "function") errMsg = window.nexusLocalizeError(errMsg);
                } catch (e) {}
                var errCode = (res && res.code) ? String(res.code) : "";
                console.error("Chat stream failed [" + errCode + "]:", errMsg);
                var failText;
                if (errCode === "tool_reject") {
                    failText = "⚠️ " + errMsg;
                } else {
                    failText = "⚠️ **Chat request failed**\n\n" + errMsg;
                }
                // 【第3批】失败气泡加标记 + 一键重试 + 保留草稿/附件
                nexusHandleSendFailure(failText, text, attachments, sessionId);
                // 若失败前已完成自动压缩，仍把压缩后的历史铺回去（否则界面停留在旧历史）。
                if (res && res.auto_compact) {
                    try { nexusRenderCompactedHistory(res.auto_compact, sessionId); } catch (e) {}
                }
            } else if (!res.auto_compact && !res.segments_count) {
                // 修复「永久卡生成中」：后端 success 但没有任何输出段时，
                // 必须显式提示并解禁输入框（否则 shinychat 的 inputDisabled 不会复位）。
                // 这里也走 nexusHandleSendFailure，空响应卡片同样带 Retry / Close 按钮。
                nexusHandleSendFailure(
                    "⚠️ **The model returned nothing** (empty response or filtered content). Retry, or switch model/endpoint.",
                    text,
                    attachments,
                    sessionId
                );
            } else if (res.auto_compact) {
                // 后端在本次请求前自动压缩了上下文：按压缩后的历史重铺视图，
                // 让「已压缩」摘要卡可见（持久化由后端统一写 record.json）。
                try {
                    if (nexusRenderCompactedHistory(res.auto_compact, sessionId)) {
                        if (window.updateCompactProgress) {
                            window.updateCompactProgress({
                                stage: 'done',
                                text: 'Context compacted automatically (kept ' + (res.auto_compact.kept_turns || 0) + ' turns)'
                            });
                        }
                        setTimeout(function () {
                            fetchTokenInfo(sessionId || currentSessionId || 'default');
                        }, 300);
                    }
                } catch (e) {
                    console.warn('Error rendering the auto-compaction result:', e);
                }
            }
        }
        } catch (err) {
            console.error("Chat JS Error:", err);
            var isTimeout = !!(err && err.message === "CHAT_TIMEOUT");
            // 超时：中止后端可能仍在挂起的僵尸流，避免半截状态残留
            if (isTimeout && window.appBridge && window.appBridge.api && window.appBridge.api.abort_chat) {
                try {
                    window.appBridge.api.abort_chat(
                        window.__nx_stream_session || sessionId || currentSessionId || 'default'
                    );
                } catch (e) {}
            }
            if (window.ShinyChatBridge) {
                var failMsg = isTimeout
                    ? "⚠️ **Generation timed out (" + chatTimeoutSeconds() + "s without response)**: the model endpoint may be unreachable or stuck. This generation was aborted automatically.\n\n" +
                      "Retry, or check the model/API settings (e.g. whether `deepseek-v4-flash` is a valid model name, the API key is valid and the endpoint is reachable)." +
                      "If the model genuinely thinks long, raise the global HTTP timeouts in Settings → General."
                    : "⚠️ **Frontend failed to call the backend**\n\n" + (err && err.message ? err.message : String(err));
                nexusHandleSendFailure(failMsg, text, attachments, sessionId);
            }
        } finally {
            toggleChatButtons(false);
            isGenerating = false;
            window.__nx_stream_session = null;
            // 兜底：无论成功/失败/空产出，都让 shinychat 收起 loading 并复位输入框。
            // removeLoading 发的是 type:'remove_loading'，bundle 收到后会
            // inputDisabled=false；幂等，可安全地每次调用。
            try {
                if (window.ShinyChatBridge && window.ShinyChatBridge.removeLoading) {
                    window.ShinyChatBridge.removeLoading();
                }
            } catch (e) {}
            await saveCurrentSession();
            // 流结束后从后端权威累计重新渲染 token 徽章。
            // 用 await + 延迟确保后端 session_tokens 已更新、前端 DOM 已渲染。
            try {
                await new Promise(function(r) { setTimeout(r, 200); });
                await fetchTokenInfo(sessionId || currentSessionId || 'default');
            } catch (e) {}
        }
    }

/**
 * Toggle chat button states based on generation status.
 */
function toggleChatButtons(generating) {
    isGenerating = generating;

    const btnStop = document.getElementById('btn-stop-chat');
    if (btnStop) {
        if (generating) {
            btnStop.classList.remove('d-none');
        } else {
            btnStop.classList.add('d-none');
        }
    }
}

function abortChat() {
    try {
        if (window.appBridge && window.appBridge.api) {
            // 【P2】带上会话 id，只中断当前会话，不误杀其它会话的生成
            window.appBridge.api.abort_chat(
                window.__nx_stream_session || currentSessionId || 'default'
            );
        }
    } catch (e) {}
    // Tell shinychat to show the send button again
    if (window.ShinyChatBridge) {
        window.ShinyChatBridge.updateCancel(false);
        // 安全复位 isStreaming，防止后端崩溃导致 finishStream 未到达时
        // 下一条消息内容追加到上一条末尾
        window.ShinyChatBridge.finishStream();
    }
    toggleChatButtons(false);
    isGenerating = false;
}

/**
 * Send a suggestion chip message.
 */
function sendSuggestion(text) {
    if (isGenerating) return;
    submitUserMessage(text, currentSessionId,
        document.getElementById('chat-web-search')?.checked || false
    );
}

/**
 * 将预设问题填入聊天输入框（不自动提交，方便用户先编辑再发送）。
 * 兼容 textarea 与 contenteditable（shinychat 用后者）。
 */
function fillChatInput(text) {
    if (isGenerating) return;
    var el = findChatTextarea();
    if (!el) return;
    el.focus();
    if (el.tagName === 'TEXTAREA') {
        setNativeValue(el, text);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        try { el.setSelectionRange(text.length, text.length); } catch (e) {}
        return;
    }
    // contenteditable：选中全部内容后整体替换为建议文本
    var sel = window.getSelection();
    var range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand('insertText', false, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
}

// 预设问题卡片：整张卡片可点击 → 填入输入框（不自动提交）
document.addEventListener('click', function (e) {
    var item = e.target.closest && e.target.closest('.nexus-suggestion-item');
    if (!item) return;
    var text = item.getAttribute('data-fill');
    if (!text) return;
    fillChatInput(text);
});

// 追问建议卡片（AI 回复末尾原生生成的 HTML）：点击 → 填入输入框
document.addEventListener('click', function (e) {
    var item = e.target.closest && e.target.closest('.nexus-followup-item');
    if (!item) return;
    var text = item.textContent || '';
    if (!text.trim()) return;
    fillChatInput(text.trim());
});

function decodeBase64UTF8(base64Str) {
    const binaryStr = atob(base64Str);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
}

async function saveCurrentSession() {
    const session = chatSessions.find(s => s.id === currentSessionId);
    if (session && session.title === 'New chat') {
        session.title = generateSessionTitle();
        const titleEl = document.getElementById('chat-current-title');
        if (titleEl) titleEl.innerText = session.title;
    }
    if (session) {
        session.updated_at = Date.now() / 1000;
        chatSessions.sort(function (a, b) { return b.updated_at - a.updated_at; });
        refreshHistoryDrawer();

        // 会话历史的唯一真源是后端 chat_core 的 record.json：
        // chat_stream_v2 每轮结束会写 turns/ui、首条消息后自动生成标题并落盘。
        // 前端不再把聊天内容整段回写 chat_history.json —— 那份旧副本与
        // record.json 是两套独立文件，回写会覆盖压缩摘要、造成重启后上下文分叉。
        // 这里只更新前端展示用的会话列表（标题以本地乐观值显示，后端为准）。
    }
}

function generateSessionTitle() {
    const d = new Date();
    const dateStr = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

    let pbiName = "Not connected";

    if (window.currentConnectedPbiName) {
        pbiName = window.currentConnectedPbiName;
    } else {
        const selectEl = document.getElementById('port-select');
        if (selectEl && selectEl.selectedIndex >= 0 && selectEl.classList.contains('is-valid')) {
            const optionText = selectEl.options[selectEl.selectedIndex].text;
            pbiName = optionText.replace(/\s*\(\d+\)$/, '').trim();
        }
    }

    let baseTitle = `${dateStr} ${pbiName}`;
    let count = 1;
    let newTitle = baseTitle;

    while (chatSessions.some(function (s) { return s.id !== currentSessionId && s.title === newTitle; })) {
        count++;
        newTitle = `${baseTitle} (${count})`;
    }

    return newTitle;
}

function copyMessage(id, btn) {
    let text = messageRawCache[id];
    if (!text) {
        const bubble = document.querySelector(`#${id} .bubble`);
        if (bubble) text = bubble.innerText;
    }
    if (text) {
        navigator.clipboard.writeText(text).then(() => {
            btn.className = "bi bi-check2 text-success btn-copy-msg";
            setTimeout(() => {
                btn.className = "bi bi-clipboard btn-copy-msg";
            }, 2000);
        });
    }
}

function copyCode(id, btn) {
    const code = codeCache[id];
    if (code) {
        navigator.clipboard.writeText(code).then(() => {
            const oldHtml = btn.innerHTML;
            btn.innerHTML = '<i class="bi bi-check2"></i> Copied!';
            btn.classList.add('text-success');
            setTimeout(() => {
                btn.innerHTML = oldHtml;
                btn.classList.remove('text-success');
            }, 2000);
        });
    }
}

// ==============================================
// 附件处理：＋ 上传文件 / 图片，支持粘贴图片
// ==============================================

// 图片 MIME 嗅探（与后端 _sniff_image_mime 同规则）：
// 浏览器 File.type 对 HEIC / AVIF / 无扩展名截图等常为空串，shinychat 内置上传
// 直接透传 file.type，于是后端只按 mime 前缀判断时会「发了图片却当普通文件」。
// 这里三级兜底：显式 mime → data URL 前缀 → 扩展名。
var NEXUS_IMAGE_EXT_MIME = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg',
    gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml',
    tif: 'image/tiff', tiff: 'image/tiff', avif: 'image/avif',
    heic: 'image/heic', heif: 'image/heif', ico: 'image/x-icon'
};

function nexusSniffImageMime(att) {
    if (!att) return '';
    var mime = String(att.mime || '').split(';')[0].trim().toLowerCase();
    if (mime.indexOf('image/') === 0) return mime;
    var generic = (mime === '' || mime === 'application/octet-stream' || mime === 'binary/octet-stream');
    if (!generic) return '';
    var du = String(att.data_url || '');
    if (du.slice(0, 11).toLowerCase() === 'data:image/') {
        var head = du.slice(5).split(',')[0].split(';')[0].trim().toLowerCase();
        return head || 'image/png';
    }
    var m = /\.([A-Za-z0-9]{1,8})\s*$/.exec(String(att.name || ''));
    return (m && NEXUS_IMAGE_EXT_MIME[m[1].toLowerCase()]) || '';
}

function nexusIsImageAttachment(att) {
    return !!nexusSniffImageMime(att);
}

/** 归一化附件：补全可推断的 mime，保证后端能识别图片。 */
function nexusNormalizeAttachment(a) {
    a = a || {};
    var name = a.name || 'file';
    var dataUrl = a.data_url || '';
    var mime = String(a.mime || '').split(';')[0].trim();
    if (!mime || mime === 'application/octet-stream') {
        mime = nexusSniffImageMime({ mime: mime, data_url: dataUrl, name: name })
            || 'application/octet-stream';
    }
    return { name: name, mime: mime, data_url: dataUrl };
}

/** 文件选择（由「＋附件」按钮触发隐藏的 input） */
function handleChatFileSelect(event) {
    const input = event.target;
    const files = input.files;
    if (!files || !files.length) return;
    Array.from(files).forEach(function (f) { addPendingAttachment(f); });
    input.value = ''; // 允许重复选择同一文件
}

/** 读取单个文件为 base64 data URL，加入待发送列表 */
function addPendingAttachment(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function (ev) {
        var norm = nexusNormalizeAttachment({
            name: file.name || ('pasted-' + Date.now() + '.png'),
            mime: file.type || '',
            data_url: ev.target.result
        });
        nexusPendingAttachments.push({
            name: norm.name,
            mime: norm.mime,
            data_url: norm.data_url,
            size: file.size
        });
        renderAttachChips();
    };
    reader.onerror = function () { console.error('Failed to read file', file); };
    reader.readAsDataURL(file);
}

/** 渲染待发送附件的预览 chip（图片缩略图 / 文件图标 + 名称 + 移除按钮） */
function renderAttachChips() {
    const container = document.getElementById('nexus-attach-chips');
    if (!container) return;
    container.innerHTML = '';
    (nexusPendingAttachments || []).forEach(function (att, idx) {
        const chip = document.createElement('div');
        chip.className = 'nexus-attach-chip';

        if (nexusIsImageAttachment(att)) {
            const img = document.createElement('img');
            img.className = 'nexus-attach-thumb';
            img.src = att.data_url;
            img.alt = att.name;
            chip.appendChild(img);
        } else {
            const icon = document.createElement('i');
            icon.className = 'bi bi-file-earmark-text nexus-attach-fileicon';
            chip.appendChild(icon);
        }

        const nameSpan = document.createElement('span');
        nameSpan.className = 'nexus-attach-name';
        nameSpan.textContent = att.name + (att.size ? ' (' + formatFileSize(att.size) + ')' : '');
        nameSpan.title = att.name;
        chip.appendChild(nameSpan);

        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'nexus-attach-remove';
        rm.innerHTML = '&times;';
        rm.title = 'Remove';
        rm.onclick = function () { removePendingAttachment(idx); };
        chip.appendChild(rm);

        container.appendChild(chip);
    });
}

/** 移除某个待发送附件 */
function removePendingAttachment(idx) {
    if (nexusPendingAttachments && nexusPendingAttachments[idx]) {
        nexusPendingAttachments.splice(idx, 1);
        renderAttachChips();
    }
}

/** 复制粘贴图片到对话框时，将其加入待发送附件 */
function handlePaste(event) {
    // 仅在智能对话页可见时处理，避免影响其它页面的粘贴
    const chatPage = document.getElementById('page-chat');
    if (!chatPage || chatPage.classList.contains('d-none')) return;

    const dt = event.clipboardData || (event.originalEvent && event.originalEvent.clipboardData);
    if (!dt) return;
    const items = dt.items || [];
    let added = false;
    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === 'file' && item.type && item.type.indexOf('image/') === 0) {
            const file = item.getAsFile();
            if (file) {
                addPendingAttachment(file);
                added = true;
            }
        }
    }
    if (added) {
        event.preventDefault();
        showNexusToast('Pasted image added; type a message and send');
    }
}

/** 轻量 toast 提示 */
function showNexusToast(msg) {
    let t = document.getElementById('nexus-toast');
    if (!t) {
        t = document.createElement('div');
        t.id = 'nexus-toast';
        t.className = 'nexus-toast';
        document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(window._nexusToastTimer);
    window._nexusToastTimer = setTimeout(function () { t.classList.remove('show'); }, 2200);
}
window.nexusToast = showNexusToast;

/** 人类可读的文件大小 */
function formatFileSize(bytes) {
    if (!bytes && bytes !== 0) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

// 使用捕获阶段监听粘贴，确保即使 shinychat 内部阻止冒泡也能捕获图片
document.addEventListener('paste', handlePaste, true);

// ==============================================
// Token usage display
// ==============================================

/** Listen for token usage updates from the backend */
document.addEventListener('nexusTokenUsage', function (e) {
    renderTokenDisplay(e.detail);
});

function renderTokenDisplay(data) {
    if (!data) return;
    var container = document.getElementById('token-info-display');
    if (!container) return;

    var parts = [];
    if (data.model) {
        parts.push('<i class="bi bi-cpu"></i> ' + escapeHtml(data.model));
    }
    // 当前上下文长度：最近一次请求实际发送的输入 token（系统提示 + 历史 + 本轮输入）。
    // 注意与下方「累计」里的输入区分：累计输入是按轮次重复计费累加出来的，会远大于它。
    var ctx = data.contextTokens || data.lastInput || 0;
    var win = data.contextWindow || 0;
    if (ctx > 0) {
        if (win > 0) {
            // 上下文用量条：当前上下文 / 模型窗口，并标出自动压缩阈值位置。
            var pct = (typeof data.contextPercent === 'number' && data.contextPercent > 0)
                ? data.contextPercent
                : Math.round(ctx / win * 1000) / 10;
            if (pct > 100) pct = 100;
            var thrPct = data.compactThreshold > 0 ? Math.min(100, Math.round(data.compactThreshold / win * 1000) / 10) : 80;
            var level = pct >= 90 ? 'danger' : (pct >= thrPct ? 'warn' : 'ok');
            var tip = 'Current context ' + formatTokens(ctx) + ' / window ' + formatTokens(win)
                + '（' + pct + '%), reaching ' + thrPct + '% of the window, older turns are compacted';
            parts.push(
                '<span class="ctx-usage" title="' + escapeHtml(tip) + '">'
                + '<i class="bi bi-layers"></i> Context ' + formatTokens(ctx) + ' / ' + formatTokens(win)
                + ' <span class="ctx-usage-bar ctx-' + level + '">'
                + '<span class="ctx-usage-fill" style="width:' + pct + '%"></span>'
                + '<span class="ctx-usage-thr" style="left:' + thrPct + '%"></span>'
                + '</span> <span class="ctx-usage-pct">' + pct + '%</span></span>'
            );
        } else {
            parts.push('<span title="Current context length: input tokens actually sent by the last request (system prompt + history + this turn)"><i class="bi bi-layers"></i> Context ' + formatTokens(ctx) + '</span>');
        }
    }
    // 本次回复生成的 token（输出）
    if (data.lastOutput > 0) {
        parts.push('<span title="Output tokens generated by this reply"><i class="bi bi-arrow-down-right"></i> Output ' + formatTokens(data.lastOutput) + '</span>');
    }
    // 会话累计计费 token（输入按每轮重复计费累加 + 输出）
    var totalInput = data.totalInput || 0;
    var totalOutput = data.totalOutput || 0;
    if (totalInput > 0 || totalOutput > 0) {
        var total = totalInput + totalOutput;
        parts.push('<span title="Session total billed tokens: input ' + formatTokens(totalInput) + ' (context is resent every turn and billed repeatedly, so it far exceeds the current context) / output ' + formatTokens(totalOutput) + '"><i class="bi bi-bar-chart"></i> Total ' + formatTokens(total) + '</span>');
    }
    var cost = data.cost || 0;
    if (cost > 0) {
        parts.push('<span title="Session total cost (estimated, USD)"><i class="bi bi-currency-dollar"></i> $' + cost.toFixed(6) + '</span>');
    } else if ((totalInput + totalOutput) > 0) {
        // 有 token 但费用为 0：内置定价表没覆盖该模型/该服务商（agnes-*、auto/* 等
        // 第三方网关模型常见）。明确提示并引导填写自定义单价，避免用户以为「免费」。
        var _nonePrice = (data.priceSource === 'none');
        var _hintTitle = _nonePrice
            ? 'This model is not in the built-in pricing table, so cost cannot be estimated. Click to open Settings › Model Profiles and fill in Custom pricing (USD / million tokens).'
            : 'No built-in pricing was found for this model (your provider is not in the table), so cost is not counted. Click to open Settings › Model Profiles and fill in Custom pricing (USD / million tokens).';
        parts.push('<span style="cursor:pointer;text-decoration:underline dotted;" title="' + _hintTitle + '" onclick="showPage(\'settings\')"><i class="bi bi-question-circle"></i> ' + (_nonePrice ? 'Cost unknown' : 'Cost not counted') + '</span>');
    }

    if (parts.length === 0) {
        container.innerHTML = '<span style="opacity:0.6;">Token counts are approximate</span>';
    } else {
        parts.push('<span style="opacity:0.5;" title="Provider multipliers differ; actual usage may vary">Approximate</span>');
        container.innerHTML = parts.join(' &nbsp;|&nbsp; ');
    }

    // Also render per-bubble tokens.
    // 注意：切换会话后历史消息由 shinychat 异步渲染，需内部重试等待 DOM Ready，
    // 否则一次性查询会找不到气泡、导致徽章丢失。
    if (data.perTurn && data.perTurn.length > 0) {
        renderPerBubbleTokens(data.perTurn);
    }
    // 同步把消息中的本地文件路径链接化（如生成的报告 HTML 路径）
    renderFileLinks();
}

function formatTokens(n) {
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
    return String(n);
}

// ==============================================
// Tool approval (kept from original)
// ==============================================

let toolApprovalModalInstance = null;
let currentPendingTool = "";
let currentApprovalRequestId = "";

document.addEventListener('DOMContentLoaded', () => {
    const panel = document.getElementById('toolPermissionPanel');
    if (panel) {
        panel.addEventListener('show.bs.offcanvas', loadToolRegistry);
    }
});

// 可选组（group.optional）语义与普通组不同 —— 勾选才有工具注册给模型，
// 不勾选时模型完全看不到这些工具、也不会占用上下文 token。
// 这层语义只体现在「勾选数 N/M」与展开区的一句说明里，不再单独挂
// 「默认关闭 / 已启用」之类的状态徽章（那是实现细节，不是用户需要读的文案）。

async function loadToolRegistry() {
    try {
        const res = await appBridge.api.get_tool_registry();
        if (res && res.success) {
            const container = document.getElementById('toolListContainer');
            container.innerHTML = '';

            const groups = res.groups || [];
            // allowed_tools 为空表示「除可选 HTML 图表组外全部启用」（与后端 selected() 一致）。
            // 面板必须按真实生效状态回显，否则会显示 0/N 全未勾选，用户随手保存就把其余工具全关了。
            const rawAllowed = Array.isArray(res.allowed) ? res.allowed : [];
            const effectiveAllowed = rawAllowed.length
                ? rawAllowed
                : groups.filter(g => !g.optional).flatMap(g => (g.tools || []).map(t => t.name));
            if (groups.length === 0) {
                container.innerHTML = '<div class="text-center text-muted my-3" data-i18n="No tools require approval">No tools require approval</div>';
                return;
            }

            // 构建手风琴 HTML
            let accordionHtml = '<div class="accordion" id="toolPermAccordion">';
            groups.forEach((group, gi) => {
                const groupId = `toolGroup${gi}`;
                // 计算该组已勾选数量
                const checkedCount = group.tools.filter(t => effectiveAllowed.includes(t.name)).length;
                const totalCount = group.tools.length;
                const allChecked = checkedCount === totalCount && totalCount > 0;
                const someChecked = checkedCount > 0 && !allChecked;

                const optional = !!group.optional;
                const hintHtml = (optional && group.hint)
                    ? `<div class="small text-muted px-3 py-2 border-bottom" style="background:rgba(74,108,247,0.06);line-height:1.5;"><i class="bi bi-info-circle me-1"></i>${group.hint}</div>`
                    : '';

                accordionHtml += `
                <div class="accordion-item border-0 border-bottom">
                    <h2 class="accordion-header d-flex align-items-center">
                        <button class="accordion-button collapsed py-1 px-2" type="button"
                            data-bs-toggle="collapse" data-bs-target="#collapse${groupId}"
                            style="font-size: 0.82rem; font-weight: 600;">
                            <span class="flex-grow-1" data-i18n="${group.name}">${group.name}</span>
                            <span class="badge bg-secondary rounded-pill me-2" id="countBadge${gi}" style="font-size:0.6em;">${checkedCount}/${totalCount}</span>
                        </button>
                        <div class="form-check form-switch pe-3" onclick="event.stopPropagation()">
                            <input class="form-check-input group-toggle" type="checkbox"
                                data-group-index="${gi}"
                                ${allChecked ? 'checked' : ''}
                                ${someChecked ? 'indeterminate' : ''}
                                style="cursor:pointer;">
                        </div>
                    </h2>
                    <div id="collapse${groupId}" class="accordion-collapse collapse" data-bs-parent="#toolPermAccordion">
                        <div class="accordion-body p-0">${hintHtml}`;

                group.tools.forEach(tool => {
                    const isChecked = effectiveAllowed.includes(tool.name) ? 'checked' : '';
                    accordionHtml += `
                    <label class="list-group-item d-flex gap-3 bg-transparent py-2">
                        <input class="form-check-input flex-shrink-0 tool-checkbox" type="checkbox"
                            value="${tool.name}" data-group-index="${gi}" ${isChecked}>
                        <span class="pt-1 form-checked-content">
                            <strong class="d-block" style="font-size:0.9em; color:#4a6cf7;">${tool.name}</strong>
                            <span class="small text-muted">${tool.doc}</span>
                        </span>
                    </label>`;
                });

                accordionHtml += `</div></div></div>`;
            });
            accordionHtml += '</div>';
            container.innerHTML = accordionHtml;

            // 分组全选/全不选事件
            container.querySelectorAll('.group-toggle').forEach(toggle => {
                toggle.addEventListener('change', function() {
                    const gi = this.dataset.groupIndex;
                    const checked = this.checked;
                    container.querySelectorAll(`.tool-checkbox[data-group-index="${gi}"]`).forEach(cb => {
                        cb.checked = checked;
                    });
                    updateGroupBadge(gi);
                });
            });

            // 单个工具勾选时更新组徽章
            container.querySelectorAll('.tool-checkbox').forEach(cb => {
                cb.addEventListener('change', function() {
                    updateGroupBadge(this.dataset.groupIndex);
                });
            });
        }
    } catch (err) {
        console.error("加载工具列表失败", err);
    }
}

function updateGroupBadge(gi) {
    const container = document.getElementById('toolListContainer');
    const cbs = container.querySelectorAll(`.tool-checkbox[data-group-index="${gi}"]`);
    const total = cbs.length;
    let checked = 0;
    cbs.forEach(cb => { if (cb.checked) checked++; });
    // 更新计数徽章。用 id 精确定位：#collapse_toolGroupN 这种拼法不是真实 id
    // （真实 id 是 collapse + toolGroupN），早期按 .badge 取第一个也会拿错元素，
    // 导致勾选后计数一直不刷新。
    const badge = container.querySelector(`#countBadge${gi}`);
    if (badge) badge.textContent = `${checked}/${total}`;
    // 更新分组开关状态
    const toggle = container.querySelector(`.group-toggle[data-group-index="${gi}"]`);
    if (toggle) {
        toggle.checked = checked === total;
        toggle.indeterminate = checked > 0 && checked < total;
    }
}

async function saveToolPermissions() {
    const checkboxes = document.querySelectorAll('.tool-checkbox');
    const allowed = [];
    checkboxes.forEach(cb => {
        if (cb.checked) allowed.push(cb.value);
    });

    await appBridge.api.save_allowed_tools(allowed);

    const btn = document.querySelector('#toolPermissionPanel .btn-primary');
    const originalText = btn.innerHTML;
    btn.innerHTML = `<i class="bi bi-check-lg"></i> Saved`;
    btn.classList.replace('btn-primary', 'btn-success');
    setTimeout(() => {
        btn.innerHTML = originalText;
        btn.classList.replace('btn-success', 'btn-primary');
        bootstrap.Offcanvas.getInstance(document.getElementById('toolPermissionPanel'))?.hide();
    }, 1000);
}

let pendingApprovalQueue = [];
// 已通过按钮提交审批时置真，避免 hidden 事件把同一次请求再当成「用户关掉弹窗」补发一次拒绝
let approvalSubmitting = false;

function _renderApprovalModal(toolName, b64Args, b64Doc, requestId) {
    currentPendingTool = toolName;
    currentApprovalRequestId = requestId || "";
    const nameEl = document.getElementById('tool-approval-name');
    if (nameEl) nameEl.textContent = toolName;
    const docEl = document.getElementById('tool-approval-doc');
    if (docEl) {
        const doc = (b64Doc && b64Doc !== '') ? decodeBase64UTF8(b64Doc) : '';
        docEl.textContent = doc;
        docEl.classList.toggle('d-none', !doc);
        docEl.style.display = doc ? '' : 'none';
    }
    const argsEl = document.getElementById('tool-approval-args');
    if (argsEl) argsEl.textContent = decodeBase64UTF8(b64Args);

    const rememberEl = document.getElementById('rememberToolChoice');
    if (rememberEl) rememberEl.checked = false;

    const hintEl = document.getElementById('tool-approval-hint');
    if (hintEl) {
        // 英文源文案 + data-i18n：由 nexus-i18n 字典按当前界面语言翻译（zh 显示中文，en 显示英文）。
        const hint = 'This action changes the live Power BI model. Review the arguments carefully before allowing.';
        hintEl.textContent = hint;
        try {
            if (typeof hintEl.setAttribute === 'function') {
                hintEl.setAttribute('data-i18n', hint);
                if (typeof window !== 'undefined' && typeof window.nexusTranslate === 'function') {
                    window.nexusTranslate(hintEl);
                }
            }
        } catch (e) { /* 无 DOM 环境下跳过 */ }
    }
}

function showToolApprovalModal(toolName, b64Args, b64Doc, requestId) {
    if (!toolApprovalModalInstance) {
        toolApprovalModalInstance = new bootstrap.Modal(document.getElementById('toolApprovalModal'));
        // Serialize approvals: two concurrent chats must not overwrite the
        // visible arguments/request id while the first dialog is still open.
        document.getElementById('toolApprovalModal').addEventListener('hidden.bs.modal', () => {
            const abandonedId = currentApprovalRequestId;
            const abandonedTool = currentPendingTool;
            currentApprovalRequestId = "";
            // 用户用 X / Esc / 点遮罩关掉弹窗时不会走按钮，必须补发一次拒绝，
            // 否则 Rust 侧审批门会一直等到超时（5 分钟），聊天界面看起来卡死。
            if (abandonedId && !approvalSubmitting) {
                try {
                    const pending = appBridge.api.submit_tool_approval(false, false, abandonedTool, abandonedId);
                    if (pending && typeof pending.catch === "function") pending.catch(() => {});
                } catch (e) {}
            }
            approvalSubmitting = false;
            const next = pendingApprovalQueue.shift();
            if (next) {
                _renderApprovalModal(next[0], next[1], next[2], next[3]);
                toolApprovalModalInstance.show();
            }
        });
    }

    const modalEl = document.getElementById('toolApprovalModal');
    if (modalEl.classList.contains('show')) {
        pendingApprovalQueue.push([toolName, b64Args, b64Doc, requestId]);
        return;
    }

    _renderApprovalModal(toolName, b64Args, b64Doc, requestId);
    toolApprovalModalInstance.show();
}

function hideToolApprovalModal() {
    pendingApprovalQueue = [];
    if (toolApprovalModalInstance) {
        toolApprovalModalInstance.hide();
    }
}

async function submitToolApproval(decision) {
    const rememberEl = document.getElementById('rememberToolChoice');
    const remember = !!(rememberEl && rememberEl.checked);
    const toolName = currentPendingTool;
    const requestId = currentApprovalRequestId;

    if (toolApprovalModalInstance) {
        approvalSubmitting = true;
        toolApprovalModalInstance.hide();
    }

    currentApprovalRequestId = "";
    await appBridge.api.submit_tool_approval(decision, remember, toolName, requestId);
}

// ==============================================
// @ 提及：在对话框中 @ 模型内的表 / 度量值 / 列
// ==============================================
// 选中后插入 DAX 引用标记，例如 @'Sales'[Revenue]，供主模型理解引用对象。
// 注意：shinychat 不使用 Shadow DOM，textarea 和消息元素在常规 DOM 中。
var nexusMentionItems = null;       // 扁平化的可提及项（来自模型树）
var nexusMentionCacheAt = 0;        // 缓存时间戳
var nexusMentionTextarea = null;    // 当前聊天 textarea
var nexusMentionActiveIndex = -1;   // 高亮项
var nexusMentionFiltered = [];      // 当前过滤结果
var nexusMentionOpen = false;
var nexusMentionStart = -1;         // 当前 @ 在文本中的起始下标
var nexusMentionLibItems = null;    // 函数库函数项（来自 get_library_functions）
var nexusMentionLibCacheAt = 0;     // 函数库项缓存时间戳

/** 判断元素是否为聊天输入框（shinychat 用 contenteditable div，不是 textarea） */
function isChatTextarea(el) {
    if (!el) return false;
    // textarea
    if (el.tagName === 'TEXTAREA') {
        return !!(el.closest && el.closest('#nexus-chat-container, #chat-history, #page-chat'));
    }
    // contenteditable div (ProseMirror/TipTap)
    if (el.isContentEditable || (el.getAttribute && el.getAttribute('contenteditable') === 'true')) {
        return !!(el.closest && el.closest('#nexus-chat-container, #chat-history, #page-chat'));
    }
    // role="textbox"
    if (el.getAttribute && el.getAttribute('role') === 'textbox') {
        return !!(el.closest && el.closest('#nexus-chat-container, #chat-history, #page-chat'));
    }
    return false;
}

/** 查找聊天输入框（textarea 或 contenteditable div） */
function findChatTextarea() {
    var container = document.getElementById('nexus-chat-container');
    if (!container) container = document.getElementById('chat-history');
    if (!container) container = document.getElementById('page-chat');
    if (!container) return null;
    // 1. textarea
    var ta = container.querySelector('textarea');
    if (ta) return ta;
    // 2. contenteditable div (ProseMirror/TipTap)
    var ce = container.querySelector('[contenteditable="true"], [contenteditable=""]');
    if (ce) return ce;
    // 3. role="textbox"
    var tb = container.querySelector('[role="textbox"]');
    if (tb) return tb;
    // 4. ProseMirror specific class
    var pm = container.querySelector('.ProseMirror, .shiny-chat-input');
    if (pm) return pm;
    return null;
}

/** 从事件中取得聊天输入框 */
function getChatTextareaFromEvent(e) {
    // 检查 e.target 及 composedPath
    var candidates = [e.target];
    if (e.composedPath) candidates = e.composedPath();
    for (var i = 0; i < candidates.length; i++) {
        if (isChatTextarea(candidates[i])) return candidates[i];
    }
    return null;
}

/** 获取输入框的文本内容和光标位置（兼容 textarea 和 contenteditable） */
function getChatInputState(el) {
    if (el.tagName === 'TEXTAREA') {
        var pos = el.selectionStart != null ? el.selectionStart : el.value.length;
        return { text: el.value, cursorPos: pos };
    }
    // contenteditable: 用 Selection API 获取光标位置
    var text = el.textContent || el.innerText || '';
    var sel = window.getSelection();
    var cursorPos = text.length;
    if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
        // 用 Range 计算光标在文本中的偏移量
        var range = sel.getRangeAt(0);
        var preRange = range.cloneRange();
        preRange.selectNodeContents(el);
        preRange.setEnd(range.startContainer, range.startOffset);
        cursorPos = preRange.toString().length;
    }
    return { text: text, cursorPos: cursorPos };
}

/** 在输入框光标位置插入文本（兼容 textarea 和 contenteditable） */
function insertChatText(el, insertText, startPos, endPos) {
    if (el.tagName === 'TEXTAREA') {
        var val = el.value;
        var caret = startPos + insertText.length;
        setNativeValue(el, val.slice(0, startPos) + insertText + val.slice(endPos));
        el.focus();
        el.setSelectionRange(caret, caret);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        setTimeout(function () {
            try { el.setSelectionRange(caret, caret); } catch (e) {}
        }, 0);
        return;
    }
    // contenteditable: 用 document.execCommand 或直接操作
    el.focus();
    var sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
        // 删除从 startPos 到 endPos 的内容
        // 简单方案：用 execCommand insertText
        // 先选中要替换的范围
        var range = document.createRange();
        // 对于 contenteditable，直接在光标处插入
        sel.removeAllRanges();
        // 重建光标到 startPos
        // ProseMirror 比较复杂，用 execCommand 作为简单方案
        document.execCommand('insertText', false, insertText);
    } else {
        // 兜底：直接追加到末尾
        el.textContent = (el.textContent || '') + insertText;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * 以「原生 setter」写入 textarea 值，兼容 React 等受控组件
 * （直接赋值 .value 再 dispatch input 时，React 的值追踪可能忽略改动导致被回滚）。
 */
function setNativeValue(el, value) {
    try {
        var proto = Object.getPrototypeOf(el);
        var desc = Object.getOwnPropertyDescriptor(proto, 'value');
        if (desc && desc.set) {
            desc.set.call(el, value);
            return;
        }
    } catch (e) {}
    el.value = value;
}

function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
}

/** 把模型树拍平为可提及项：表 / 度量值 / 计算列 */
function buildMentionItems(tree) {
    var items = [];
    (tree || []).forEach(function (t) {
        if (t.type === 'table') {
            items.push({ ref: "'" + t.name + "'", kind: 'table', name: t.name, table: t.name, desc: t.description || '' });
        }
        (t.children || []).forEach(function (c) {
            var ref = "'" + t.name + "'[" + c.name + "]";
            if (c.type === 'measure') {
                items.push({ ref: ref, kind: 'measure', name: c.name, table: t.name, desc: c.description || '' });
            } else if (c.type === 'column') {
                items.push({ ref: ref, kind: 'column', name: c.name, table: t.name, desc: c.description || '' });
            }
        });
    });
    return items;
}

/** 懒加载并缓存模型树（60s TTL）；未连接时返回空列表 */
async function ensureMentionItems() {
    var now = Date.now();
    // 仅当已成功加载过「非空」列表时才使用缓存。
    // 注意：失败时 nexusMentionItems 会被写成 []（空数组是 truthy），若仍按原逻辑缓存，
    // 会导致「连接端口前触发过一次 @」后，即使之后连上了端口，60s 内 @ 下拉仍命中空缓存、
    // 不再重新拉取，从而持续显示「未加载模型结构」。故空结果绝不进入缓存。
    if (nexusMentionItems && nexusMentionItems.length > 0 && (now - nexusMentionCacheAt) < 60000) {
        return nexusMentionItems;
    }
    try {
        if (window.appBridge && window.appBridge.api) {
            var res = await window.appBridge.api.get_model_tree();
            if (res && res.success) {
                nexusMentionItems = buildMentionItems(res.data || []);
                nexusMentionCacheAt = now;
                return nexusMentionItems;
            }
            // 未连接 / 失败：保留已有缓存（若有），不写入空缓存，下次 @ 立即重试
        }
    } catch (e) {
        console.error('Failed to load model tree for @ mentions:', e);
    }
    return nexusMentionItems || [];
}

/** 把函数库函数列表拍平为可提及项：选中后插入 @lib:包名.函数名 */
function buildLibMentionItems(list) {
    var items = [];
    (list || []).forEach(function (f) {
        if (!f || !f.name) return;
        var pkg = f.package || '';
        items.push({
            ref: 'lib:' + pkg + '.' + f.name,
            kind: 'fn',
            name: f.short_name || f.name,
            full_name: f.name,
            table: pkg,
            desc: f.doc || '',
            source: f.source || '',
            installed: f.installed
        });
    });
    return items;
}

/** 懒加载并缓存函数库函数（60s TTL）；未连接/失败时返回已有缓存 */
async function ensureLibraryItems() {
    var now = Date.now();
    if (nexusMentionLibItems && nexusMentionLibItems.length > 0 && (now - nexusMentionLibCacheAt) < 60000) {
        return nexusMentionLibItems;
    }
    try {
        if (window.appBridge && window.appBridge.api && window.appBridge.api.get_library_functions) {
            var res = await window.appBridge.api.get_library_functions('all');
            if (res && res.success) {
                nexusMentionLibItems = buildLibMentionItems(res.functions || []);
                nexusMentionLibCacheAt = now;
                return nexusMentionLibItems;
            }
        }
    } catch (e) {
        console.error('Failed to load function library for @ mentions:', e);
    }
    return nexusMentionLibItems || [];
}

/**
 * 在光标前寻找有效的 @ 提及起点。
 * 规则：
 *  1) @ 之前不能是字母/数字（避免把 user@example.com 这类邮箱误判为提及）；
 *     但允许 @ 前是空格、中文、标点、括号等，因此中文句式中、以及上一次
 *     插入的引用（以 ' / ] 结尾）之后紧跟的 @ 都能正常触发（支持多次 / 中间位置触发）。
 *  2) @ 之后若是 ' 或 [（即已经是一个成型的引用 @'tables'[列] / @[度量]），
 *     说明这是插入后残留的引用起始符，而非新的输入触发点，忽略它，
 *     这样选中提及后菜单不会重新弹出、且第二次输入 @ 能稳定触发。
 *  3) @ 与光标之间的查询片段若包含空白，视为触发已结束（用户已用空格收尾），关闭菜单。
 */
function getMentionState(text, pos) {
    var at = text.lastIndexOf('@', pos - 1);
    if (at === -1) return null;
    // 1) @ 之前不能是字母/数字（邮箱排除，但放行中文/标点/空格）
    if (at > 0) {
        var before = text.charAt(at - 1);
        if (/[A-Za-z0-9]/.test(before)) return null;
    }
    // 2) @ 之后若是已成型的引用起始（' 或 [），忽略（避免选中后复发 / 误把插入引用当触发）
    var after = text.charAt(at + 1);
    if (after === "'" || after === '[') return null;
    var query = text.slice(at + 1, pos);
    // 3) 查询片段含空白 → 触发结束
    if (/\s/.test(query)) return null;
    if (query.indexOf('\n') !== -1) return null;
    return { start: at, query: query };
}

/** 按查询过滤；支持 t:/m:/c: 前缀限定模型对象类型，f: 只看函数库函数 */
function filterMentionItems(query) {
    var raw = (query || '').trim();
    var q = raw.toLowerCase();
    var kindFilter = null;
    if (q.length >= 2 && /^[tmcf]:$/.test(q.slice(0, 2))) {
        kindFilter = { t: 'table', m: 'measure', c: 'column', f: 'fn' }[q.charAt(0)];
        q = q.slice(2).trim();
    }
    var modelItems = nexusMentionItems || [];
    var fnItems = nexusMentionLibItems || [];
    var items;
    if (kindFilter === 'fn') {
        items = fnItems;
    } else if (kindFilter) {
        items = modelItems;
    } else if (q) {
        // 输入了搜索词：模型对象在前、函数库函数在后一起匹配
        items = modelItems.concat(fnItems);
    } else {
        // 刚输入 @（空查询）：只展示模型对象，避免函数库函数淹没列表
        items = modelItems;
    }
    var out = [];
    for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (kindFilter && it.kind !== kindFilter) continue;
        if (!q) { out.push(it); continue; }
        var hay = (it.name + ' ' + (it.full_name || '') + ' ' + it.table + ' ' + it.ref + ' ' + (it.desc || '')).toLowerCase();
        if (hay.indexOf(q) !== -1) out.push(it);
    }
    // 空查询（刚输入 @）：buildMentionItems 的顺序是「表 → 该表列 → 该表度量」，
    // 度量值永远排在每表列之后；若按固定 50 条截断，表+列总数超过 50 时度量值会被丢弃，
    // 表现为「@ 里只有表和列、没有度量值」。因此空查询列出全部（由菜单滚动承载），
    // 仅在真正输入搜索词时按相关度截断前 50。
    if (!q) {
        return kindFilter === 'fn' ? out.slice(0, 60) : out;
    }
    return out.slice(0, 50);
}

/** 根据当前输入框内容重新计算并渲染下拉 */
async function updateMentionMenu() {
    var ta = nexusMentionTextarea || findChatTextarea();
    if (!ta) { closeMentionMenu(); return; }
    nexusMentionTextarea = ta;
    var inputState = getChatInputState(ta);
    var st = getMentionState(inputState.text, inputState.cursorPos);
    if (!st) { closeMentionMenu(); return; }
    nexusMentionStart = st.start;
    // 有输入内容时才加载函数库函数（首次约几十毫秒，之后 60s 缓存），
    // 避免每次刚敲 @ 都拉取几百条函数项。
    if ((st.query || '').trim().length >= 1) {
        await ensureLibraryItems();
    }
    await ensureMentionItems();
    nexusMentionFiltered = filterMentionItems(st.query);
    if (nexusMentionFiltered.length === 0) {
        // 没有可提及项时显示提示，而不是静默关闭
        var total = (nexusMentionItems || []).length + (nexusMentionLibItems || []).length;
        if (total === 0) {
            // 模型树为空：提示用户配置
            nexusMentionOpen = true;
            nexusMentionFiltered = [];
            var menu = document.getElementById('nexus-mention-menu');
            if (menu) {
                menu.innerHTML = '<div style="padding:12px;color:#6c757d;font-size:0.85rem;text-align:center;">' +
                    'Model structure not loaded.<br>Configure a PBIP path or connect to Power BI Desktop first.</div>';
                positionMentionMenu();
                menu.classList.remove('d-none');
            }
        } else {
            closeMentionMenu();
        }
        return;
    }
    nexusMentionOpen = true;
    if (nexusMentionActiveIndex < 0 || nexusMentionActiveIndex >= nexusMentionFiltered.length) {
        nexusMentionActiveIndex = 0;
    }
    renderMentionMenu();
}

function renderMentionMenu() {
    var menu = document.getElementById('nexus-mention-menu');
    if (!menu) return;
    if (!nexusMentionOpen || nexusMentionFiltered.length === 0) {
        menu.classList.add('d-none');
        return;
    }
    var html = '';
    nexusMentionFiltered.forEach(function (it, idx) {
        var active = idx === nexusMentionActiveIndex ? ' active' : '';
        var isFn = it.kind === 'fn';
        var badge = isFn ? 'functions'
            : (it.kind === 'table' ? 'tables' : (it.kind === 'measure' ? 'Measure' : 'columns'));
        // 类型图标：模型对象与 dax-ac-menu 的 showDaxMenu 映射一致
        // （table=bi-table text-info / measure=bi-calculator text-warning / column=bi-layout-three-columns text-secondary）
        var icon = isFn ? 'bi-braces text-primary'
            : (it.kind === 'table' ? 'bi-table text-info'
                : it.kind === 'measure' ? 'bi-calculator text-warning'
                    : 'bi-layout-three-columns text-secondary');
        // 所属表名（或函数库包名）放到第一行（名称后、pill 前）作为次级文字；
        // 第二行只放描述，无描述则不显示第二行（不再单独占一行显示表名）。
        var tableInline = '';
        if (isFn) {
            tableInline = '<span class="nexus-mention-table-inline text-muted ms-1">'
                + escapeHtml(it.table || '')
                + (it.source === 'local' ? ' · Local library' : ' · Online library')
                + '</span>';
        } else if (it.table && it.kind !== 'table') {
            tableInline = '<span class="nexus-mention-table-inline text-muted ms-1">' + escapeHtml(it.table) + '</span>';
        }
        var descHtml = it.desc ? '<div class="nexus-mention-desc">' + escapeHtml(it.desc) + '</div>' : '';
        var stateHtml = (isFn && it.installed === false)
            ? '<span class="nexus-mention-state">Not installed</span>' : '';
        html += '<div class="nexus-mention-item' + active + '" data-idx="' + idx + '">'
            + '<div class="nexus-mention-row">'
            + '<i class="bi ' + icon + ' me-2"></i>'
            + '<span class="nexus-mention-name fw-semibold">' + escapeHtml(it.name) + '</span>'
            + tableInline
            + '<span class="badge rounded-pill text-bg-light border ms-2 nexus-mention-type">' + badge + '</span>'
            + stateHtml
            + '</div>'
            + descHtml
            + '</div>';
    });
    menu.innerHTML = html;
    Array.prototype.forEach.call(menu.querySelectorAll('.nexus-mention-item'), function (node) {
        node.addEventListener('mousedown', function (e) {
            e.preventDefault();
            var idx = parseInt(node.getAttribute('data-idx'), 10);
            selectMention(idx);
        });
    });
    positionMentionMenu();
    menu.classList.remove('d-none');
    // 滚动当前高亮项到可视区
    scrollMentionItemIntoView();
}

/** 将当前高亮项滚动到菜单可视区 */
function scrollMentionItemIntoView() {
    var menu = document.getElementById('nexus-mention-menu');
    if (!menu) return;
    var item = menu.querySelector('.nexus-mention-item.active');
    if (!item) return;
    var menuRect = menu.getBoundingClientRect();
    var itemRect = item.getBoundingClientRect();
    if (itemRect.top < menuRect.top) {
        menu.scrollTop -= (menuRect.top - itemRect.top + 4);
    } else if (itemRect.bottom > menuRect.bottom) {
        menu.scrollTop += (itemRect.bottom - menuRect.bottom + 4);
    }
}

function positionMentionMenu() {
    var menu = document.getElementById('nexus-mention-menu');
    var ta = nexusMentionTextarea;
    if (!menu || !ta) return;
    var rect = ta.getBoundingClientRect();
    menu.style.left = rect.left + 'px';
    menu.style.width = Math.max(rect.width, 300) + 'px';
    var menuH = menu.offsetHeight || 240;
    var top = rect.top - menuH - 6;
    if (top < 8) top = rect.bottom + 6; // 上方空间不足时改放下方
    menu.style.top = top + 'px';
}

/** 在 contenteditable 中按「纯文本字符偏移」选中 [start, end) 范围。
 *  用于补全时整体替换已输入的 @查询 片段，避免重复插入。 */
function nexusSelectEditableRange(el, start, end) {
    try {
        function pos(off) {
            var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
            var node, lst = null;
            while ((node = w.nextNode())) {
                lst = node;
                var len = node.nodeValue.length;
                if (off <= len) return { node: node, offset: off };
                off -= len;
            }
            if (lst) return { node: lst, offset: lst.nodeValue.length };
            return { node: el, offset: 0 };
        }
        var s = pos(start), e = pos(end);
        var range = document.createRange();
        range.setStart(s.node, s.offset);
        range.setEnd(e.node, e.offset);
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
    } catch (err) {
        return false;
    }
}

function selectMention(idx) {
    var it = nexusMentionFiltered[idx];
    if (!it) return;
    var ta = nexusMentionTextarea;
    if (!ta) return;
    // 用完整引用替换已输入的 @查询 片段：最终得到 @完整引用，
    // 已输入的部分不再重复（即「只补剩下的内容」）。
    var insertText = '@' + it.ref + ' ';
    // 先关闭菜单，防止插入文本后 input 事件重新触发 @ 检测
    closeMentionMenu();

    var inputState = getChatInputState(ta);
    var text = inputState.text;
    var cursorPos = inputState.cursorPos;
    if (ta.tagName === 'TEXTAREA') {
        var caret = nexusMentionStart + insertText.length;
        setNativeValue(ta, text.slice(0, nexusMentionStart) + insertText + text.slice(cursorPos));
        ta.focus();
        ta.setSelectionRange(caret, caret);
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        setTimeout(function () {
            try { ta.setSelectionRange(caret, caret); } catch (e) {}
        }, 0);
    } else {
        // contenteditable: 选中已输入的 @查询 范围后整体替换，避免重复插入
        ta.focus();
        var ok = nexusSelectEditableRange(ta, nexusMentionStart, cursorPos);
        if (ok) {
            document.execCommand('insertText', false, insertText);
        } else {
            // 兜底：仅插入剩余引用（不删已输入内容时至少补上完整引用）
            document.execCommand('insertText', false, it.ref + ' ');
        }
        ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
}

function closeMentionMenu() {
    nexusMentionOpen = false;
    nexusMentionActiveIndex = -1;
    var menu = document.getElementById('nexus-mention-menu');
    if (menu) menu.classList.add('d-none');
}

// ---- @ 提及事件绑定 ----
// 三层保险：document 捕获 + textarea 直接绑定 + MutationObserver 自动重绑
var _mentionBoundTa = null;
var _mentionPollTimer = null;
var _mentionObserver = null;

// 第1层：document 级捕获（capture 阶段在 React 之前触发，最可靠）
document.addEventListener('input', function (e) {
    // 检查是否是聊天输入框（textarea 或 contenteditable div）
    var ta = null;
    if (e.target && (e.target.tagName === 'TEXTAREA' || e.target.isContentEditable ||
        (e.target.getAttribute && e.target.getAttribute('role') === 'textbox'))) {
        ta = e.target;
    } else if (e.composedPath) {
        var path = e.composedPath();
        for (var i = 0; i < path.length; i++) {
            var el = path[i];
            if (el && (el.tagName === 'TEXTAREA' || el.isContentEditable ||
                (el.getAttribute && el.getAttribute('role') === 'textbox'))) {
                // 确认在聊天区域内
                if (el.closest && el.closest('#nexus-chat-container, #chat-history, #page-chat')) {
                    ta = el;
                    break;
                }
            }
        }
    }
    if (!ta) return;
    // 确认在聊天区域内
    if (!ta.closest || !ta.closest('#nexus-chat-container, #chat-history, #page-chat')) return;
    nexusMentionTextarea = ta;
    _mentionBoundTa = ta;
    updateMentionMenu();
}, true);  // capture phase，在 React 之前触发

// 第2层：轮询找到 textarea 后直接绑定（防止 document 层被某种机制屏蔽）
function nexusStartMentionPolling() {
    // 每次挂载都确保斜杠命令已注册（幂等；传输未Ready时内部会自动重试）
    if (typeof window.refreshSlashCommands === 'function') {
        window.refreshSlashCommands();
    }
    if (_mentionPollTimer) return;
    var attempts = 0;
    _mentionPollTimer = setInterval(function () {
        attempts++;
        var ta = findChatTextarea();
        if (ta) {
            if (ta !== _mentionBoundTa) {
                _mentionBoundTa = ta;
                nexusBindMentionToTextarea(ta);
                nexusSetupMutationObserver(ta);
            }
            clearInterval(_mentionPollTimer);
            _mentionPollTimer = null;
        } else if (attempts > 40) {  // 20秒超时
            clearInterval(_mentionPollTimer);
            _mentionPollTimer = null;
        }
    }, 500);
}

// 第3层：MutationObserver — 当 textarea 被 React 替换时自动重新查找并绑定
function nexusSetupMutationObserver(oldTa) {
    if (_mentionObserver) _mentionObserver.disconnect();
    var container = document.getElementById('nexus-chat-container');
    if (!container) return;
    _mentionObserver = new MutationObserver(function (mutations) {
        // 检查 oldTa 是否还在 DOM 中
        if (!document.body.contains(oldTa)) {
            // textarea 被替换了，重新查找
            var newTa = findChatTextarea();
            if (newTa && newTa !== _mentionBoundTa) {
                _mentionBoundTa = newTa;
                nexusBindMentionToTextarea(newTa);
            }
        }
    });
    _mentionObserver.observe(container, { childList: true, subtree: true });
}

function nexusBindMentionToTextarea(ta) {
    // 直接在 textarea 上绑定（capture 模式，在 React 之前触发）
    ta.addEventListener('input', function (e) {
        nexusMentionTextarea = ta;
        updateMentionMenu();
    }, true);

    ta.addEventListener('keydown', function (e) {
        if (!nexusMentionOpen) return;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            e.stopPropagation();
            nexusMentionActiveIndex = Math.min(nexusMentionActiveIndex + 1, nexusMentionFiltered.length - 1);
            renderMentionMenu();
            scrollMentionItemIntoView();
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            nexusMentionActiveIndex = Math.max(nexusMentionActiveIndex - 1, 0);
            renderMentionMenu();
            scrollMentionItemIntoView();
        } else if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault();
            e.stopPropagation();
            selectMention(nexusMentionActiveIndex >= 0 ? nexusMentionActiveIndex : 0);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            closeMentionMenu();
        }
    }, true);

    if (window.appBridge && window.appBridge.api && typeof window.appBridge.api.log_js_diagnostic === 'function') {
        window.appBridge.api.log_js_diagnostic('@ mention bound to textarea', { component: 'chat' }, 'debug');
    }
}

// 页面Ready后开始轮询
function nexusInitMention() {
    nexusStartMentionPolling();
}

// 当切换到聊天页时重新检查绑定
var _origShowPage = window.showPage;
if (typeof _origShowPage === 'function') {
    window.showPage = function (pageId) {
        _origShowPage(pageId);
        if (pageId === 'chat') {
            // 延迟启动轮询，等待 shinychat 挂载
            setTimeout(nexusStartMentionPolling, 300);
        }
    };
}

// ==============================================
// 将附件渲染进聊天气泡（发送时 / 历史恢复时）
// ==============================================

// 单个附件的 HTML 片段：图片显示缩略图，文件显示图标 + 名称（可点击下载/打开）
function nexusAttachmentChipNode(att) {
    var name = att.name || 'file';
    var mime = att.mime || '';
    var dataUrl = att.data_url || '';
    var node = document.createElement('div');
    node.className = 'nexus-msg-attachment';

    if (nexusIsImageAttachment(att) && dataUrl) {
        node.classList.add('nexus-msg-attachment--image');
        var img = document.createElement('img');
        img.className = 'nexus-msg-img';
        img.src = dataUrl;
        img.alt = name;
        node.appendChild(img);
        var cap = document.createElement('span');
        cap.className = 'nexus-msg-attname';
        cap.textContent = name;
        node.appendChild(cap);
        return node;
    }

    node.classList.add('nexus-msg-attachment--file');
    var icon = 'bi-file-earmark';
    if (mime.indexOf('pdf') >= 0) icon = 'bi-file-earmark-pdf';
    else if (mime.indexOf('json') >= 0) icon = 'bi-file-earmark-code';
    else if (mime.indexOf('csv') >= 0 || mime.indexOf('excel') >= 0 || /\.(csv|xlsx?)$/i.test(name)) icon = 'bi-file-earmark-spreadsheet';
    else if (/\.(py|js|ts|r|sql|css|html?|xml|md|markdown|txt|log|yaml|yml)$/i.test(name)) icon = 'bi-file-earmark-code';
    var i = document.createElement('i');
    i.className = 'bi ' + icon;
    node.appendChild(i);
    var nm = document.createElement('span');
    nm.className = 'nexus-msg-attname';
    nm.textContent = name + (att.size ? ' (' + formatFileSize(att.size) + ')' : '');
    node.appendChild(nm);
    if (dataUrl) {
        node.setAttribute('role', 'button');
        node.title = 'Click to open / download: ' + name;
        node.addEventListener('click', function () {
            try {
                var a = document.createElement('a');
                a.href = dataUrl;
                a.download = name;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
            } catch (e) {}
        });
    }
    return node;
}

// 由附件数组构建附件容器节点
function nexusAttachmentsBlock(attachments) {
    if (!attachments || !attachments.length) return null;
    var wrap = document.createElement('div');
    wrap.className = 'nexus-msg-attachments';
    attachments.forEach(function (a) { wrap.appendChild(nexusAttachmentChipNode(a)); });
    return wrap;
}

// 找到聊天消息容器
function nexusChatMessageContainer() {
    return document.getElementById('nexus-chat-messages') ||
        document.getElementById('nexus-chat-container') ||
        document.getElementById('chat-history');
}

// 找到最新的用户消息气泡
function nexusFindLastUserBubble() {
    var c = nexusChatMessageContainer();
    if (!c) return null;
    var sel = '.shiny-chat-message--user, .message--user, .shiny-chat-user-message, [data-role="user"]';
    var bubbles = c.querySelectorAll(sel);
    if (!bubbles || !bubbles.length) return null;
    return bubbles[bubbles.length - 1];
}

// 实时发送：把附件挂到最新用户气泡下方
function nexusAppendAttachmentsToLastUserBubble(attachments) {
    if (!attachments || !attachments.length) return;
    // 先记录当前用户气泡数量，等新气泡出现后再追加附件，
    // 避免附件被追加到上一条用户消息的气泡里（React 渲染是异步的，
    // 调用时新气泡可能尚未出现在 DOM 中）。
    var c = nexusChatMessageContainer();
    var prevCount = c ? c.querySelectorAll('.shiny-chat-message--user, .message--user, .shiny-chat-user-message, [data-role="user"]').length : 0;
    var tries = 0;
    (function attempt() {
        var bubble = nexusFindLastUserBubble();
        var curCount = nexusChatMessageContainer();
        curCount = curCount ? curCount.querySelectorAll('.shiny-chat-message--user, .message--user, .shiny-chat-user-message, [data-role="user"]').length : 0;
        // 只有当新气泡出现（数量增加）时才追加，否则继续等待
        if (bubble && curCount > prevCount) {
            var existing = bubble.querySelector('.nexus-msg-attachments');
            if (existing) existing.parentNode.removeChild(existing);
            var block = nexusAttachmentsBlock(attachments);
            if (block) bubble.appendChild(block);
            return;
        }
        // 超时兜底：如果等了 20 帧新气泡还没出现，直接追加到最后一个气泡
        if (tries++ < 20) requestAnimationFrame(attempt);
        else if (bubble) {
            var existing = bubble.querySelector('.nexus-msg-attachments');
            if (existing) existing.parentNode.removeChild(existing);
            var block = nexusAttachmentsBlock(attachments);
            if (block) bubble.appendChild(block);
        }
    })();
}

// 从历史 ui 内容里解析附件 token：![name](url) 或 📎 [name](url)
function nexusParseAttachmentsFromText(text) {
    if (!text) return [];
    var found = [];
    var imgRe = /!\[([^\]]*)\]\((data:[^)\s]+|https?:\/\/[^)\s]+)\)/g;
    var fileRe = /📎\s*\[([^\]]*)\]\((data:[^)\s]+|https?:\/\/[^)\s]+)\)/g;
    var m;
    while ((m = imgRe.exec(text))) found.push({ name: m[1] || 'image', mime: 'image/', data_url: m[2] });
    while ((m = fileRe.exec(text))) found.push({ name: m[1] || 'file', mime: 'application/octet-stream', data_url: m[2] });
    return found;
}

// ==============================================
// Initialize: wait for appBridge to be ready
// ==============================================
window.addEventListener('appBridgeready', function () {
    loadChatSessions();
});

// Fallback: if appBridgeready never fires (e.g. in browser dev),
// still try to load after a reasonable delay.
document.addEventListener('DOMContentLoaded', function () {
    setTimeout(function () {
        if (!chatSessions || chatSessions.length === 0) {
            loadChatSessions();
        }
    }, 2000);
});

// ==============================================
// Shinychat history callbacks — wired from shinychat_shim.js
// ==============================================

/** Called when user selects a conversation in shinychat's built-in drawer */
window._nexus_selectHistory = function (convId) {
    if (!convId || convId === currentSessionId) return;
    switchSession(convId);
};

/** Called when user clicks "New" in shinychat's built-in drawer */
window._nexus_historyNew = function () {
    createNewSession();
};

/** Called when user renames a conversation in shinychat's built-in drawer */
window._nexus_historyRename = async function (convId, title) {
    if (!convId || !title) return;
    // Update local state
    var session = chatSessions.find(function (s) { return s.id === convId; });
    if (session) {
        session.title = title;
        if (convId === currentSessionId) {
            currentSessionTitle = title;
            var titleEl = document.getElementById('chat-current-title');
            if (titleEl) titleEl.innerText = title;
        }
    }
    // Sync to backend
    try {
        if (window.appBridge && window.appBridge.api) {
            await window.appBridge.api.rename_conversation(convId, title);
        }
    } catch (e) {
        console.error("Rename failed:", e);
    }
    // Refresh the history drawer
    refreshHistoryDrawer();
};

/**
 * 后端在「首条消息」后由 AI 自动生成标题并推送此回调。
 * 仅更新本地状态与历史抽屉，不再回写后端（后端已保存）。
 */
window._nexus_autoTitle = function (convId, title) {
    if (!convId || !title) return;
    var session = chatSessions.find(function (s) { return s.id === convId; });
    if (session) {
        session.title = title;
        if (convId === currentSessionId) {
            currentSessionTitle = title;
            var titleEl = document.getElementById('chat-current-title');
            if (titleEl) titleEl.innerText = title;
        }
    }
    refreshHistoryDrawer();
};

/**
 * Called when user deletes a conversation in shinychat's built-in drawer
 */
window._nexus_historyDelete = async function (convId) {
    if (!convId) return;
    if (isGenerating && currentSessionId === convId) {
        alert(CANNOT_DELETE_GENERATING);
        return;
    }
    // Remove from local list
    chatSessions = chatSessions.filter(function (s) { return s.id !== convId; });
    // Sync to backend
    try {
        if (window.appBridge && window.appBridge.api) {
            await window.appBridge.api.delete_conversation(convId);
        }
    } catch (e) {
        console.error("Delete failed:", e);
    }
    // Switch if current was deleted
    if (currentSessionId === convId) {
        if (chatSessions.length > 0) {
            switchSession(chatSessions[0].id);
        } else {
            createNewSession();
        }
    }
    // Refresh the history drawer
    refreshHistoryDrawer();
};

/**
 * Push the current session list into shinychat's built-in history drawer
 * via the history_update wire action.
 */
function refreshHistoryDrawer() {
    if (window.ShinyChatBridge) {
        var conversations = chatSessions.map(function (s) {
            // shinychat 0.7.0 历史抽屉按 created_at 渲染日期与分组（cae/uae），
            // 仅发 updated_at 会导致 new Date(undefined) → "Invalid Date"。
            // 两个字段都以「秒」存于后端，转成 ms 再下发。
            var createdSec = s.created_at || s.updated_at || Date.now() / 1000;
            var updatedSec = s.updated_at || createdSec;
            return {
                id: s.id,
                title: s.title,
                created_at: createdSec * 1000,
                updated_at: updatedSec * 1000
            };
        });
        // Ensure all conversations are visible, even empty ones
        window.ShinyChatBridge.sendHistoryUpdate(conversations, currentSessionId);
    }
}

/**
 * 显式保存当前会话到后端（对应 shinychat 0.7.0 的 chat.history.save()）。
 * 由 chat_bridge.js 的 finishStream / saveHistory 在每轮结束后调用，
 * 保证会话在重载页面或返回历史抽屉后可恢复。
 */
window._nexus_saveHistory = async function () {
    if (!currentSessionId) return;
    try {
        if (window.appBridge && window.appBridge.api) {
            await window.appBridge.api.save_conversation(currentSessionId);
        }
    } catch (e) {
        console.error("saveHistory failed:", e);
    }
};

// ==============================================
// Token display per-bubble rendering
// ==============================================

/**
 * 获取 shinychat 的消息容器。
 * shinychat 不使用 Shadow DOM，消息直接渲染在 #nexus-chat-container 内。
 * 消息元素 className 为 shiny-chat-user-message（用户）或 shiny-chat-message（AI）。
 */
function nexusGetChatMessagesRoot() {
    var container = document.getElementById('nexus-chat-container');
    if (!container) return null;
    return container;
}

/** Render token info into each message bubble after stream completes */
var _tokenRenderTimer = null;
var _tokenRenderObserver = null;
var _tokenRenderPerTurn = null;  // 缓存最新的 perTurn 数据

function renderPerBubbleTokens(perTurn) {
    if (!perTurn || perTurn.length === 0) return;
    _tokenRenderPerTurn = perTurn;  // 缓存，供 MutationObserver 回调使用

    // 清理旧的定时器和 observer
    if (_tokenRenderTimer) { clearTimeout(_tokenRenderTimer); _tokenRenderTimer = null; }
    if (_tokenRenderObserver) { _tokenRenderObserver.disconnect(); _tokenRenderObserver = null; }

    var container = document.getElementById('nexus-chat-container');
    if (!container) {
        // 容器不存在，退化为重试
        _retryRenderTokens();
        return;
    }

    // 用 MutationObserver 监听 DOM 变化，等 React 渲染稳定后再注入
    var settleTimer = null;
    _tokenRenderObserver = new MutationObserver(function () {
        if (settleTimer) clearTimeout(settleTimer);
        // DOM 变化后等 300ms 无新变化才算"稳定"
        settleTimer = setTimeout(function () {
            doRenderPerBubbleTokens(_tokenRenderPerTurn);
        }, 500);
    });
    _tokenRenderObserver.observe(container, { childList: true, subtree: true });

    // 同时立即尝试一次（万一 DOM 已经稳定）
    doRenderPerBubbleTokens(perTurn);

    // 兜底：5秒后强制渲染并断开 observer
    _tokenRenderTimer = setTimeout(function () {
        if (_tokenRenderObserver) {
            _tokenRenderObserver.disconnect();
            _tokenRenderObserver = null;
        }
        doRenderPerBubbleTokens(_tokenRenderPerTurn);
    }, 5000);
}

function _retryRenderTokens() {
    var attempts = 0;
    (function retry() {
        var container = document.getElementById('nexus-chat-container');
        if (container) {
            renderPerBubbleTokens(_tokenRenderPerTurn || []);
        } else if (attempts++ < 20) {
            setTimeout(retry, 250);
        }
    })();
}

/** 实际执行 token 徽章注入 */
function doRenderPerBubbleTokens(perTurn) {
    if (!perTurn || perTurn.length === 0) return;
    var root = nexusGetChatMessagesRoot();
    if (!root) return;

    // 幂等：先移除旧徽章
    var old = root.querySelectorAll('.token-per-bubble');
    for (var k = 0; k < old.length; k++) old[k].remove();

    // 收集所有消息气泡
    var allMsgs = root.querySelectorAll('.shiny-chat-user-message, .shiny-chat-message');
    if (!allMsgs || allMsgs.length === 0) return;

    var domPairs = [];
    for (var i = 0; i < allMsgs.length; i++) {
        var el = allMsgs[i];
        var isUser = el.classList && el.classList.contains('shiny-chat-user-message');
        if (el.querySelector && el.querySelector('[class*="greeting"]')) continue;
        domPairs.push({ role: isUser ? 'user' : 'assistant', el: el });
    }
    if (domPairs.length === 0) return;

    // 双指针匹配
    var ti = 0, di = 0;
    while (ti < perTurn.length && di < domPairs.length) {
        var turn = perTurn[ti];
        // 显示值优先用 tokens_total（恒为正），规避 chatlas 在缓存占比大时
        // 把 user 轮 tokens 算成负数、导致气泡令牌不显示的问题。
        var disp = (turn.tokens_total && turn.tokens_total > 0)
            ? turn.tokens_total
            : (turn.tokens || 0);
        if (disp <= 0) { ti++; continue; }
        var pair = domPairs[di];
        if (turn.role !== pair.role) { di++; continue; }

        var badge = document.createElement('span');
        badge.className = 'token-per-bubble';
        badge.style.cssText = 'display:block;text-align:right;margin-top:2px;font-size:0.65rem;line-height:1.2;opacity:0.5;color:#6c757d;user-select:none;pointer-events:none;';
        var arrow = turn.role === 'user' ? '↑' : '↓';
        badge.textContent = arrow + formatTokens(disp) + ' tokens';
        badge.title = (turn.role === 'user'
            ? 'Input tokens for this request (system prompt + history, excluding cache hits): '
            : 'Output tokens for this reply: ') + disp;
        if (turn.tokens_cached > 0) {
            badge.textContent += ' (cached:' + formatTokens(turn.tokens_cached) + ')';
        }
        pair.el.appendChild(badge);
        ti++; di++;
    }

    // 渲染成功后断开 observer（不再需要监听）
    if (_tokenRenderObserver && domPairs.length > 0) {
        // 延迟断开，以防还有后续渲染
        setTimeout(function () {
            if (_tokenRenderObserver) {
                _tokenRenderObserver.disconnect();
                _tokenRenderObserver = null;
            }
        }, 1000);
    }
}

// ==============================================
// 聊天消息中的本地文件路径 → 可点击链接
// 复用 shinychat 的 MutationObserver 模式：监听 #nexus-chat-container，
// 当消息 DOM 稳定后将文本里的绝对文件路径替换为 <a>，点击用系统默认程序打开。
// 与 token 徽章同理，shinychat 不使用 Shadow DOM，消息直接渲染在容器内。
// ==============================================

// 匹配绝对路径：Windows 盘符(C:\ 或 C:/) 或 Unix 绝对路径(/...)，
// 结尾为常见文档/媒体扩展名。避免在 http(s):// 这类 URL 上误触发（前置字符不是 : / .）。
var _FILE_PATH_RE = /(?<![\w:/.])((?:[A-Za-z]:[\\/][\w\-./ \\（）()【】%&+\u4e00-\u9fa5]+?\.(?:html?|md|markdown|csv|pdf|txt|png|jpe?g|gif|xlsx?|docx?|pptx?|json|svg|zip))|(?:\/(?:[\w\-./ ]+\/)+[\w\-.]+\.(?:html?|md|markdown|csv|pdf|txt|png|jpe?g|gif|xlsx?|docx?|pptx?|json|svg|zip)))/g;

/** 点击链接：调用后端 open_file 用系统默认程序打开（file:// 在 webview 内不会正确打开） */
function nexusOpenFile(path) {
    if (!path) return;
    try {
        if (window.appBridge && window.appBridge.api && window.appBridge.api.open_file) {
            window.appBridge.api.open_file(path);
        } else if (window.open) {
            window.open('file:///' + String(path).replace(/\\/g, '/'), '_blank');
        }
    } catch (e) {
        console.error('nexusOpenFile failed', e);
    }
}
window.nexusOpenFile = nexusOpenFile;

/** Open a generated report in the system browser (never reload the webview). */
function nexusOpenReport(path) {
    if (!path) return;
    var api = window.appBridge && window.appBridge.api;
    if (!api) return;
    if (typeof api.open_file === 'function') {
        api.open_file(path).then(function (r) {
            if (r && r.success === false && typeof window.nexusToast === 'function') {
                window.nexusToast(r.msg || 'Could not open the report');
            }
        }).catch(function (err) {
            if (typeof window.nexusAlert === 'function') window.nexusAlert(String(err), 'Open report');
        });
    } else if (typeof api.open_external_url === 'function') {
        var url = 'file:///' + String(path).replace(/\\/g, '/');
        api.open_external_url(url).catch(function (err) {
            if (typeof window.nexusAlert === 'function') window.nexusAlert(String(err), 'Open report');
        });
    }
}
window.nexusOpenReport = nexusOpenReport;

/** 把一条消息元素内的文件路径文本节点替换为可点击链接 */
function _linkifyTextNode(textNode) {
    var text = textNode.nodeValue;
    _FILE_PATH_RE.lastIndex = 0;
    if (!_FILE_PATH_RE.test(text)) return;

    var frag = document.createDocumentFragment();
    var lastIndex = 0;
    var m;
    _FILE_PATH_RE.lastIndex = 0;
    while ((m = _FILE_PATH_RE.exec(text)) !== null) {
        var path = m[1] || m[2] || m[0];
        // 跳过位于 URL 内部的片段（如 https://x.com/a.html 的 /x.com/a.html）
        if (m.index > 0) {
            var prev = text.charAt(m.index - 1);
            if (prev === ':' || prev === '.' || prev === '/') {
                // 作为普通文本原样保留，避免破坏链接
                if (m.index > lastIndex) {
                    frag.appendChild(document.createTextNode(text.slice(lastIndex, m.index)));
                }
                frag.appendChild(document.createTextNode(path));
                lastIndex = m.index + path.length;
                continue;
            }
        }
        if (m.index > lastIndex) {
            frag.appendChild(document.createTextNode(text.slice(lastIndex, m.index)));
        }
        var a = document.createElement('a');
        a.href = 'javascript:void(0)';
        a.className = 'nexus-file-link';
        a.textContent = path;
        a.title = 'Click to open with the system default app: ' + path;
        a.addEventListener('click', (function (p) {
            return function (ev) {
                ev.preventDefault();
                nexusOpenFile(p);
            };
        })(path));
        frag.appendChild(a);
        lastIndex = m.index + path.length;
    }
    if (lastIndex < text.length) {
        frag.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
    if (frag.childNodes.length > 0) {
        textNode.parentNode.replaceChild(frag, textNode);
    }
}

/** 遍历所有消息气泡，对尚未处理的做链接化（幂等：已处理过则跳过） */
function linkifyFilePaths(root) {
    if (!root) return;
    if (window.ShinyChatBridge && window.ShinyChatBridge.isStreaming && window.ShinyChatBridge.isStreaming()) {
        // 流式输出中，路径可能是半成品，等稳定后再处理
        setTimeout(function () { linkifyFilePaths(nexusGetChatMessagesRoot()); }, 600);
        return;
    }
    var msgs = root.querySelectorAll('.shiny-chat-user-message, .shiny-chat-message');
    for (var i = 0; i < msgs.length; i++) {
        var el = msgs[i];
        if (el.dataset && el.dataset.fileLinksDone === '1') continue;
        if (el.querySelector && el.querySelector('[class*="greeting"]')) continue;

        // 仅遍历文本节点，跳过 a / code / pre / script / style 内部
        var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
            acceptNode: function (node) {
                if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
                var p = node.parentNode;
                while (p && p !== el) {
                    var tag = p.tagName ? p.tagName.toLowerCase() : '';
                    // 不再跳过 code/pre：报告路径即便被模型包在代码块里，也应可点击打开。
                    // 仍跳过 a/script/style，避免破坏已有链接或误改脚本内容。
                    if (tag === 'a' || tag === 'script' || tag === 'style') {
                        return NodeFilter.FILTER_REJECT;
                    }
                    p = p.parentNode;
                }
                _FILE_PATH_RE.lastIndex = 0;
                if (!_FILE_PATH_RE.test(node.nodeValue)) return NodeFilter.FILTER_REJECT;
                return NodeFilter.FILTER_ACCEPT;
            }
        }, false);
        var textNodes = [];
        var n;
        while ((n = walker.nextNode())) textNodes.push(n);
        if (textNodes.length === 0) continue;
        for (var t = 0; t < textNodes.length; t++) {
            _linkifyTextNode(textNodes[t]);
        }
        if (el.dataset) el.dataset.fileLinksDone = '1';
    }
}

/** 统一入口：被 token 渲染与独立 observer 共同调用 */
function renderFileLinks() {
    var root = nexusGetChatMessagesRoot();
    if (!root) {
        // 容器尚未Ready，稍后重试
        setTimeout(renderFileLinks, 250);
        return;
    }
    linkifyFilePaths(root);
}

// 独立 observer：history 加载、会话切换等不触发 token 事件时也能链接化
(function setupFileLinkObserver() {
    function tryObserve() {
        var container = document.getElementById('nexus-chat-container');
        if (!container) { setTimeout(tryObserve, 300); return; }
        var settleTimer = null;
        var obs = new MutationObserver(function () {
            if (settleTimer) clearTimeout(settleTimer);
            settleTimer = setTimeout(function () { linkifyFilePaths(container); }, 500);
        });
        obs.observe(container, { childList: true, subtree: true, characterData: true });
        // 初次执行
        renderFileLinks();
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', tryObserve);
    } else {
        tryObserve();
    }
})();

// ============================================================
// 工具卡片内的 mermaid 渲染（模型结构图等展示层优化）
// 后端在工具结果里输出 <pre class="mermaid">…</pre>，这里把它
// 渲染为图形。复用 model_funcs.js 的 ensureMermaid()（全局可用，
// 与血缘关系页共用同一套初始化 / 主题）。
// ============================================================
(function setupChatMermaid() {
    var _pending = new WeakSet(); // 防止同一节点重复排队
    var _failed = new WeakMap();  // 渲染失败计数（最多重试 1 次）

    function renderMermaidBlocks(root) {
        var blocks;
        try {
            blocks = (root || document).querySelectorAll('pre.mermaid:not([data-processed])');
        } catch (e) { return; }
        if (!blocks || !blocks.length) return;
        Array.prototype.forEach.call(blocks, function (el) {
            // 已判定失败两次的节点不再重试（保持源码展示）
            if (el.classList.contains('nxs-mermaid-failed')) return;
            // 注意：不能用 data-processed 预标记 —— mermaid.run() 会跳过
            // 已标记节点。这里用 _pending 防重入，渲染成功后由 mermaid
            // 自己写入 data-processed。
            if (_pending.has(el)) return;
            _pending.add(el);
            renderOne(el);
        });
    }

    function renderOne(el) {
        var done = function () { _pending.delete(el); };
        var fail = function (err) {
            done();
            var n = (_failed.get(el) || 0) + 1;
            _failed.set(el, n);
            if (n === 1) {
                // 首次失败（常见于流式插入时机/库未Ready）允许重试一次
                setTimeout(function () { renderMermaidBlocks(el.parentNode); }, 800);
            } else {
                // 保持原文展示，仅加个失败提示样式
                el.classList.add('nxs-mermaid-failed');
            }
            if (window.console && err) console.warn('[chat-mermaid] render failed:', err);
        };

        // mermaid 库来自 model_funcs.js 的 ensureMermaid（动态注入兜底）
        if (typeof window.ensureMermaid !== 'function') {
            fail(new Error('ensureMermaid unavailable'));
            return;
        }
        // 保存原始 mermaid 源码：mermaid.run() 会把节点内容替换成 svg，
        // 主题切换后要重绘就得先还原源码（否则拿 svg 再渲染必然失败）。
        if (!el.__nxMermaidSrc) el.__nxMermaidSrc = el.textContent;
        window.ensureMermaid().then(function (m) {
            if (!m || typeof m.run !== 'function') throw new Error('mermaid.run unavailable');
            return m.run({ nodes: [el] });
        }).then(function () {
            if (!el.querySelector('svg')) throw new Error('mermaid produced no svg');
            el.classList.add('nxs-mermaid-ok');
            done();
        }).catch(fail);
    }

    function tryObserve() {
        var container = document.getElementById('nexus-chat-container');
        if (!container) { setTimeout(tryObserve, 300); return; }
        var settleTimer = null;
        var obs = new MutationObserver(function () {
            if (settleTimer) clearTimeout(settleTimer);
            settleTimer = setTimeout(function () { renderMermaidBlocks(container); }, 400);
        });
        obs.observe(container, { childList: true, subtree: true, characterData: true });
        renderMermaidBlocks(container);

        // 主题切换：mermaid 的节点配色内联在 SVG 里，CSS 覆盖不到，
        // 必须还原源码 + 清掉 data-processed，让这些图按新主题重绘一遍。
        document.addEventListener('themechange', function () {
            var done = container.querySelectorAll('pre.mermaid[data-processed]');
            Array.prototype.forEach.call(done, function (el) {
                if (el.__nxMermaidSrc) el.textContent = el.__nxMermaidSrc;
                el.removeAttribute('data-processed');
                el.classList.remove('nxs-mermaid-ok');
            });
            // 让 ensureMermaid 用新主题重新 initialize
            if (typeof window.__resetMermaidTheme === 'function') window.__resetMermaidTheme();
            renderMermaidBlocks(container);
        });
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', tryObserve);
    } else {
        tryObserve();
    }
})();


// ==============================================
// 全局兜底：未捕获的 Promise 拒绝
// ==============================================
// 任何漏掉 await/catch 的异步调用（如图片解码、动态 import、桥接回调）以前会
// 静默失败：控制台一条警告、界面卡在「生成中」。这里统一兜底：记录日志，
// 若正处于生成态则复位 UI，并把可读提示交给用户，避免"界面假死"。
window.addEventListener('unhandledrejection', function (ev) {
    var reason = ev && ev.reason;
    var msg = reason && (reason.message || reason.msg) ? (reason.message || reason.msg) : String(reason || '');
    // 未捕获的异步失败必须落诊断日志；控制台里的一条 warning 不够，
    // 用户只能看到「生成中」卡住而没有可复制的错误线索。
    if (window.appBridge && window.appBridge.api && typeof window.appBridge.api.log_js_error === 'function') {
        window.appBridge.api.log_js_error('[unhandledrejection] ' + msg, location && location.href, 0, 0, msg, 'error');
    }
    try {
        if (typeof isGenerating !== 'undefined' && isGenerating) {
            isGenerating = false;
            if (window.ShinyChatBridge && window.ShinyChatBridge.removeLoading) {
                window.ShinyChatBridge.removeLoading();
            }
            if (typeof toggleChatButtons === 'function') toggleChatButtons(true);
            if (msg && window.ShinyChatBridge && window.ShinyChatBridge.sendMessage) {
                window.ShinyChatBridge.sendMessage('assistant',
                    '⚠️ Background task ended abnormally: ' + String(msg).slice(0, 300) + '\n\nYou can retry directly.', 'markdown');
            }
        }
    } catch (e) { /* 兜底里再出错就只能记日志 */ }
});
