// ==================== FILE: src/dax_cli/gui/js/core.js ====================

// 在系统默认浏览器中打开外部链接（申请页 / 控制台等）
function openExternal(url) {
    if (!url) return;
    try {
        if (window.appBridge && window.appBridge.api && window.appBridge.api.open_external_url) {
            window.appBridge.api.open_external_url(url);
            return;
        }
    } catch (e) { /* 忽略，下面回退 */ }
    // 回退：尝试在 webview 内新标签打开
    window.open(url, '_blank');
}

// 设置页动态文案翻译：走 nexus-i18n.js 的字典（英文源 → 中文），缺词条时原样返回。
function nxTr(text) {
    return (window.nexusT ? window.nexusT(text) : text);
}

// ===== 侧边栏折叠 / 展开 =====
const SIDEBAR_COLLAPSED_KEY = 'nexus_sidebar_collapsed';

function applySidebarState() {
    let collapsed = false;
    try { collapsed = localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'; } catch (e) { /* 忽略 */ }
    const sb = document.getElementById('sidebar');
    const icon = document.getElementById('sidebar-toggle-icon');
    if (!sb) return;
    sb.classList.toggle('collapsed', collapsed);
    if (icon) icon.className = collapsed ? 'bi bi-chevron-right' : 'bi bi-chevron-left';
}

function toggleSidebar() {
    const sb = document.getElementById('sidebar');
    if (!sb) return;
    const collapsed = sb.classList.toggle('collapsed');
    const icon = document.getElementById('sidebar-toggle-icon');
    if (icon) icon.className = collapsed ? 'bi bi-chevron-right' : 'bi bi-chevron-left';
    try { localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0'); } catch (e) { /* 忽略 */ }
}

window.addEventListener('appBridgeready', async function() {
    applySidebarState();
    // 自检与端口扫描互不依赖：两个命令在 Rust 侧都是 spawn_blocking，
    // 同时发起可避免 CoreCLR 初始化的耗时串行叠加到实例列表出现之前。
    const runtimeReady = (async function() {
        try {
            const runtime = await appBridge.api.dotnet_status();
            if (runtime && runtime.available === false && typeof showNexusToast === 'function') {
                // 安装器已自动安装运行时；仍缺失时提示功能降级（连接/查询正常，模型写入走降级路径）。
                var msg = (window.nexusT && window.nexusT('Model write features run in compatibility mode. Install the .NET 8 runtime for best performance.'))
                    || 'Model write features run in compatibility mode. Install the .NET 8 runtime for best performance.';
                showNexusToast(msg);
            }
        } catch (e) { /* 自检失败不阻断启动 */ }
    })();
    const portsReady = scanPorts(true);
    await Promise.all([runtimeReady, portsReady]);
    loadSettings();
    loadBranding(); 
    if (typeof initModelView === 'function') initModelView();
    if (typeof preloadStoreData === 'function') preloadStoreData();
    if (typeof initDashboard === 'function') initDashboard();
    if (typeof initArticles === 'function') initArticles();
    if (typeof loadChatSessions === 'function') loadChatSessions(); // 自动加载对话历史
    // 启动即同步「Agnes 图片理解」开关（含可用性）：
    // 该 × 开关只在 showPage('chat'|'settings') 时同步，若用户在其它入口直接进
    // 聊天页或进页瞬间就发图，勾选态可能还是 HTML 默认的 false → 图片不走 Agnes。
    if (typeof initAgnesImageToggle === 'function') initAgnesImageToggle();
});

async function loadBranding() {
    // 本地打包的静态资源（与 index.html 同目录，离线可用）；
    // 若本地文件缺失，则回退到 CDN，保证不会因打包遗漏而完全空白。
    const logoUrl = "logo.svg";
    const logoUrlCdn = "https://cdn.jsdelivr.net/gh/nexus-app/nexus-content@main/logo.svg";
    const qrUrl = "wechat_qr.png";
    const qrUrlCdn = "https://cdn.jsdelivr.net/gh/nexus-app/nexus-content@main/qrcode.jpg";

    const logoImg = document.getElementById("sidebar-logo");
    const aboutLogo = document.getElementById("about-logo");

    if (logoImg) {
        setImgWithFallback(logoImg, logoUrl, logoUrlCdn);
        logoImg.style.display = "inline";
        const titleIcon = document.querySelector("#sidebar-title i");
        if (titleIcon) titleIcon.style.display = "none";
    }

    if (aboutLogo) {
        setImgWithFallback(aboutLogo, logoUrl, logoUrlCdn);
    }

    const qrImg = document.getElementById("wechat-qr-sidebar");
    if (qrImg) {
        setImgWithFallback(qrImg, qrUrl, qrUrlCdn);
    }
}

// 优先使用本地打包的静态资源；若加载失败（如打包遗漏），再回退到 CDN。
function setImgWithFallback(img, localUrl, cdnUrl) {
    img.onerror = function () {
        img.onerror = null; // 避免回退也失败时无限循环
        img.src = cdnUrl;
    };
    img.src = localUrl;
}

function showPage(pageId) {
    // 「仪表板」「精选文章」已合并进「资讯」页的两个 tab；旧调用仍直达对应 tab。
    let newsTab = null;
    if (pageId === 'dashboard') { pageId = 'news'; newsTab = 'dashboard'; }
    else if (pageId === 'articles') { pageId = 'news'; newsTab = 'articles'; }

    // 离开云端报表页：只暂停同步定时器，不销毁已嵌入的报表
    if (window.__nexusCurrentPage === 'cloud' && pageId !== 'cloud' && typeof cloudOnLeave === 'function') {
        cloudOnLeave();
    }

    document.querySelectorAll('.page').forEach(el => el.classList.add('d-none'));
    const targetPage = document.getElementById('page-' + pageId);
    if (targetPage) targetPage.classList.remove('d-none');

    // 仅移除侧边栏导航高亮；内部 tab 按钮的 active 由 syncPageTabs 管理，
    // 否则切页会误清内部 tab 高亮，导致 tab 状态错乱 / 内容堆叠。
    document.querySelectorAll('#sidebar .nav-link').forEach(el => el.classList.remove('active'));

    // 进入页面后，确定性同步内部 Bootstrap tab：保证每个 .nav-tabs
    // 仅一个按钮高亮、仅一个 tab-pane 处于 show active（避免两个内容堆叠）。
    syncPageTabs(targetPage);
    if (newsTab) activateNewsTab(newsTab);

    const navId = 'nav-' + pageId;
    const activeLink = document.getElementById(navId);
    if(activeLink) activeLink.classList.add('active');

    if (pageId === 'store' && typeof switchStoreMode === 'function') switchStoreMode(currentMode || 0);
    if (pageId === 'chat') {
        // Deferred mount: shiny-chat-container is wrapped in a <template> so
        // connectedCallback doesn't fire while the page has d-none (zero size).
        // After the page becomes visible and the browser computes layout, we
        // move it into the live DOM so React mounts with correct dimensions.
        var chatHistory = document.getElementById('chat-history');
        var tmpl = document.getElementById('nexus-chat-template');
        if (chatHistory && tmpl) {
            // Double rAF: first waits for style recalc after d-none removal,
            // second waits for layout to complete before we insert.
            requestAnimationFrame(function () {
                requestAnimationFrame(function () {
                    var frag = tmpl.content;
                    chatHistory.appendChild(frag);
                    tmpl.remove();
                    window.dispatchEvent(new Event('resize'));
                    // After React mounts, send greeting through wire protocol
                    setTimeout(function () {
                        if (window.ShinyChatBridge && !window.ShinyChatBridge._greetingSent) {
                            // 自定义预设问题卡片：整张卡片可点击 → 填入输入框（不自动提交）。
                            // 点击逻辑在 chat.js 的 document 委托监听中处理（.nexus-suggestion-item + data-fill）。
                            // 欢迎语按当前界面语言生成（nexusGreetingHtml 定义在 chat.js；
                            // 未加载时回退到同结构的英文源）。
                            var greetingHtml = (typeof window.nexusGreetingHtml === 'function')
                                ? window.nexusGreetingHtml()
                                : ('<h4>👋 Hi! I am the Nexus AI assistant</h4>\n' +
                                   '<p>I can help you manage Power BI models, write DAX formulas, analyze data and more.</p>');
                            window.ShinyChatBridge.sendGreeting(greetingHtml, false);

                            // Send preset slash commands（首次挂载也确保注册）
                            if (typeof window.refreshSlashCommands === 'function') {
                                window.refreshSlashCommands();
                            }
                        }
                        // 启动 @ 提及轮询（等待 shinychat 的 textarea 挂载后绑定事件）
                        if (typeof nexusStartMentionPolling === 'function') {
                            nexusStartMentionPolling();
                        }
                        // 每次挂载都补发斜杠命令（重进聊天页时 remount 分支不重发 greeting，
                        // 但斜杠命令必须保证已注册，这里统一兜底，幂等无副作用）
                        if (typeof window.refreshSlashCommands === 'function') {
                            window.refreshSlashCommands();
                        }
                    }, 500);
                });
            });
        } else {
            // Already mounted (template consumed); just nudge layout
            setTimeout(function () {
                window.dispatchEvent(new Event('resize'));
                // 重新检查 @ 提及绑定（切换回聊天页时 textarea 可能已存在）
                if (typeof nexusStartMentionPolling === 'function') {
                    nexusStartMentionPolling();
                }
            }, 100);
        }
    }
    if (pageId === 'cloud' && typeof cloudInitPage === 'function') cloudInitPage();
    if (pageId === 'news' && typeof renderArticles === 'function') renderArticles();
    // 进入模型视图页时初始化Query builder（模型树拖源在模型页，必须在此页激活）
    if (pageId === 'model' && typeof initQueryBuilder === 'function') initQueryBuilder();
    // 进入聊天或设置页时，同步「Agnes 图片理解」开关状态
    if ((pageId === 'chat' || pageId === 'settings') && typeof initAgnesImageToggle === 'function') {
        initAgnesImageToggle();
    }
    // 进入设置页时填充 MCP 安装路径（真实 exe 路径替换片段里的占位符）
    if (pageId === 'settings' && typeof nexusFillMcpPaths === 'function') {
        nexusFillMcpPaths();
    }
    // 动态渲染的页面内容（dashboard/articles/chat 等）在切换页面后才存在，
    // 进入页面时按当前语言重新套用一次翻译。
    try {
        var lang = localStorage.getItem('nexus_ui_lang') || 'zh';
        if (window.nexusApplyLang) window.nexusApplyLang(lang);
    } catch (e) {}
    window.__nexusCurrentPage = pageId;
}

// 激活「资讯」页内的指定 tab（dashboard / articles），供 showPage 兼容旧页面 id。
function activateNewsTab(tab) {
    const btn = document.getElementById('news-tab-' + tab);
    if (!btn) return;
    if (window.bootstrap && window.bootstrap.Tab) {
        window.bootstrap.Tab.getOrCreateInstance(btn).show();
        return;
    }
    const tabs = btn.closest('.nav-tabs');
    if (tabs) tabs.querySelectorAll('.nav-link').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const target = document.querySelector(btn.getAttribute('data-bs-target'));
    if (!target) return;
    const content = target.closest('.tab-content');
    if (content) content.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('show', 'active'));
    target.classList.add('show', 'active');
}

// 进入任意页面时，确定性同步该页面内所有 Bootstrap tab（模型视图 / 系统设置等）：
// 让每个 .nav-tabs 仅一个按钮高亮、仅一个 tab-pane 处于 show active，
// 从而避免「两个 tab 内容堆叠 / tab 不生效」。保留用户上次选中的 tab（无则取第一个）。
function syncPageTabs(pageEl) {
    if (!pageEl) return;
    // .nav-tabs：传统 Bootstrap 标签页；.settings-nav：设置页左侧竖向导航。
    pageEl.querySelectorAll('.nav-tabs, .settings-nav').forEach(function (tabs) {
        const btns = tabs.querySelectorAll('button.nav-link[data-bs-toggle="tab"], button.settings-nav-item[data-bs-toggle="tab"]');
        if (!btns.length) return;
        const activeBtn = tabs.querySelector('button.nav-link.active, button.settings-nav-item.active') || btns[0];
        btns.forEach(function (b) { b.classList.remove('active'); });
        activeBtn.classList.add('active');
        const targetSel = activeBtn.getAttribute('data-bs-target');
        if (!targetSel) return;
        const target = pageEl.querySelector(targetSel);
        const content = target ? target.closest('.tab-content') : null;
        if (!content) return;
        content.querySelectorAll('.tab-pane').forEach(function (p) {
            p.classList.remove('show', 'active');
        });
        target.classList.add('show', 'active');
    });
}

/** 手动注册 Power BI 外部工具入口（安装器/启动时已自动注册，这里用于修复权限或换目录后的情况）。 */
async function registerPbiExternalTool() {
    const tr = (key) => (window.nexusT ? window.nexusT(key) : key);
    if (!window.appBridge || !window.appBridge.api || typeof window.appBridge.api.register_pbitool !== 'function') {
        window.nexusToast(tr('Backend API unavailable'));
        return;
    }
    try {
        const res = await appBridge.api.register_pbitool();
        if (!res || !res.success) throw new Error((res && res.msg) || 'Registration failed');
        const msg = res.updated
            ? tr('Nexus registered in Power BI External Tools. Restart Power BI Desktop if the ribbon does not refresh.')
            : tr('Nexus is already registered in Power BI External Tools.');
        window.nexusToast(msg);
        const out = document.getElementById('external-tool-msg');
        if (out) { out.textContent = msg; out.className = 'small text-success'; }
    } catch (e) {
        const msg = tr('Registration failed') + ': ' + (e.message || e);
        window.nexusToast(msg);
        const out = document.getElementById('external-tool-msg');
        if (out) { out.textContent = msg; out.className = 'small text-danger'; }
    }
}

async function scanPorts(isAutoInit = false) {
    // 扫描在后台线程执行（不再卡住窗口），这里给刷新按钮一个旋转态并禁用以防重复触发。
    const scanBtn = document.getElementById('btn-scan-ports');
    const scanIcon = scanBtn ? scanBtn.querySelector('i') : null;
    if (scanBtn) scanBtn.disabled = true;
    if (scanIcon) scanIcon.className = 'spinner-border spinner-border-sm';
    let instances = [];
    try {
        const raw = await appBridge.api.scan_ports();
        instances = Array.isArray(raw) ? raw : ((raw && raw.instances) || []);
    } catch (e) { instances = []; } finally {
        if (scanBtn) scanBtn.disabled = false;
        if (scanIcon) scanIcon.className = 'bi bi-arrow-clockwise';
    }
    const s = document.getElementById('port-select');
    s.innerHTML = '';

    instances.forEach(item => {
        let o = document.createElement('option');
        o.value = item.port;
        o.text = `${item.name} (${item.port})`;
        s.add(o);
    });

    if (isAutoInit && instances.length > 0) {
        // 启动时自动连接第一个已运行的 Power BI Desktop 实例。
        s.value = String(instances[0].port);
        // 扫描完成后立即发起自动连接，不再额外空等固定的 100ms。
        connectPBI();
    } else if (instances.length === 0) {
        const container = document.getElementById('model-tree-container');
        if (container) container.innerHTML = '<div class="text-center p-5 text-muted"><i class="bi bi-exclamation-circle fs-2"></i><br>No running Power BI Desktop detected</div>';
    }
}

async function connectPBI() {
    const selectEl = document.getElementById('port-select');
    const p = selectEl.value;
    if (!p) return window.nexusAlert('No Power BI port found', 'Connect');
    // 获取下拉框文本并去掉端口号，得到纯净的文件名
    const optionText = selectEl.options[selectEl.selectedIndex].text;
    const pbiName = optionText.replace(/\s*\(\d+\)$/, '').trim();
    const btn = document.getElementById('btn-conn');
    const tr = (key) => (window.nexusT ? window.nexusT(key) : key);
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>' + tr('Connecting...');
    btn.disabled = true;
    // 下拉框行内提示：检查中 / 已连接 / 失败
    selectEl.classList.remove('is-valid', 'is-invalid');
    const r = await appBridge.api.connect_pbi(p);
    btn.innerText = tr('Connect');
    btn.disabled = false;
    if (r.success) {
        selectEl.classList.add('is-valid');
        selectEl.title = 'Connected: ' + pbiName;
        window.currentConnectedPbiName = pbiName;
        window.nexusToast('Connected: ' + pbiName);
        try { await appBridge.api.set_current_pbi_name(pbiName); } catch (e) {}
    } else {
        selectEl.classList.add('is-invalid');
        selectEl.title = '';
        window.currentConnectedPbiName = null;
        // 连接失败详情是结构化诊断 JSON（error/environment/suggestions/log_file）：
        // 走四段式诊断弹窗；没有结构化详情时才退回纯文本可复制弹窗。
        if (r._detail && typeof window.nexusConnectError === 'function') {
            window.nexusConnectError(r._detail, { title: 'Connect failed', port: p });
        } else {
            window.nexusAlert(r.msg || 'Connect failed', 'Connect failed');
        }
    }
    if (r.success && typeof initModelView === 'function') initModelView();
    try { nexusMentionItems = null; nexusMentionCacheAt = 0; } catch (e) {}
}

/** 托盘菜单 / 单实例激活：前端页面导航与运行状态弹窗。 */
window.nexusShowStatus = async function () {
    const select = document.getElementById('port-select');
    const model = window.currentConnectedPbiName || (select && select.selectedIndex >= 0
        ? select.options[select.selectedIndex].text.replace(/\s*\(\d+\)$/, '').trim() : '-');
    let mcp = 'unknown';
    try {
        if (typeof nexusMcpExePath === 'function') {
            const path = await nexusMcpExePath();
            if (path) {
                const r = await appBridge.api.dotnet_status();
                mcp = r && r.available === true ? 'ready (' + path + ')' : 'runtime unavailable (' + path + ')';
            }
        }
    } catch (e) { mcp = 'unavailable'; }
    // 版本号唯一来源是后端 app_info（Cargo.toml 编译期注入），页面不写死。
    let appVersion = '';
    try {
        if (typeof nexusAppVersion === 'function') appVersion = nexusAppVersion() || '';
        if (!appVersion && appBridge.api && appBridge.api.app_info) {
            const info = await appBridge.api.app_info();
            appVersion = (info && info.version) || '';
        }
    } catch (e) { appVersion = ''; }
    const msg = [
        'Nexus ' + (appVersion || ''),
        '',
        'Power BI: ' + model,
        'MCP: ' + mcp,
    ].join(String.fromCharCode(10));
    window.nexusAlert(msg, 'Nexus status');
};

// 全局缓存供应商元数据（下拉框、备注、显隐逻辑使用）
let PROVIDERS = [];
const PROVIDER_ALIASES = { "deepseek": "deep-seek", "custom": "openai-completions", "claude": "anthropic" };

function normalizeProviderKey(p) {
    return PROVIDER_ALIASES[p] || p;
}

function getProviderMeta(key) {
    return PROVIDERS.find(p => p.key === key) || {};
}

async function loadSettings() {
    const c = await appBridge.api.get_config();

    // 供应商下拉框（chatlas 全量）
    const pr = await appBridge.api.get_providers();
    PROVIDERS = (pr && pr.providers) || [];
    const sel = document.getElementById('cfg-provider');
    sel.innerHTML = '';
    PROVIDERS.forEach(p => {
        const o = document.createElement('option');
        o.value = p.key;
        o.text = p.label;
        sel.add(o);
    });

    // ====== 多套模型配置 ======
    const mr = await appBridge.api.get_model_profiles();
    if (mr && mr.profiles) {
        populateProfileSelect(mr.profiles, mr.active_id);
        const active = mr.profiles.find(p => p.id === mr.active_id) || mr.profiles[0];
        loadProfileIntoForm(active);
    }

    // Agnes AI Key
    const agnesInput = document.getElementById('cfg-agnes-key');
    if (agnesInput) agnesInput.value = c.agnes_api_key || '';

    // 联网搜索可选 Key
    const volkwInput = document.getElementById('cfg-volkw-key');
    if (volkwInput) volkwInput.value = c.volcengine_api_key || '';
    const tavilyInput = document.getElementById('cfg-tavily-key');
    if (tavilyInput) tavilyInput.value = c.tavily_api_key || '';
    const serperInput = document.getElementById('cfg-serper-key');
    if (serperInput) serperInput.value = c.serper_api_key || '';

    // 联网搜索附加选项（Bing 补充引擎 / Jina 抓取兜底）
    const bingInput = document.getElementById('cfg-web-search-bing');
    if (bingInput) bingInput.checked = c.web_search_bing !== false;
    const jinaInput = document.getElementById('cfg-web-fetch-jina');
    if (jinaInput) jinaInput.checked = c.web_fetch_jina_fallback === true;

    // PBIP 实验性功能开关与项目路径（左下角）：开关关闭时隐藏路径设置
    const pbipExp = c.pbip_experimental === true;
    const pbipExpInput = document.getElementById('cfg-pbip-experimental');
    if (pbipExpInput) pbipExpInput.checked = pbipExp;
    const pbipBlock = document.getElementById('pbip-inline-block');
    if (pbipBlock) pbipBlock.classList.toggle('d-none', !pbipExp);
    const pbipInput = document.getElementById('cfg-pbip-path-inline');
    if (pbipInput) {
        pbipInput.value = pbipExp ? (c.pbip_path || '') : '';
        pbipInput.disabled = !pbipExp;
    }

    // 全局 HTTP 读写超时（秒）：写回输入框，并同步前端的「生成超时」闸门
    const timeoutSec = normalizeHttpTimeoutSec(c.http_timeout);
    const timeoutInput = document.getElementById('cfg-http-timeout');
    if (timeoutInput) timeoutInput.value = timeoutSec;
    if (typeof setChatTimeoutMs === 'function') setChatTimeoutMs((timeoutSec + CHAT_GATE_MARGIN_SEC) * 1000);

    // 连接级重试次数：只对「连不上/连接被断开」生效，不影响计费口径
    const retrySec = normalizeHttpMaxRetries(c.http_max_retries);
    const retryInput = document.getElementById('cfg-http-retries');
    if (retryInput) retryInput.value = retrySec;

    // 上下文自动压缩设置
    try {
        const cp = await appBridge.api.get_compact_prefs();
        if (cp && cp.success) applyCompactPrefsToForm(cp);
    } catch (e) { /* 老版本后端没有该接口时静默跳过 */ }
}

// ====== 全局 HTTP 读写超时（秒）======
// 取值范围与后端 agent.HTTP_TIMEOUT_* 保持一致；归一化抽成纯函数便于单测。
const HTTP_TIMEOUT_DEFAULT_SEC = 600;
const HTTP_TIMEOUT_MIN_SEC = 10;
const HTTP_TIMEOUT_MAX_SEC = 3600;
// 前端「生成超时」闸门 = 后端超时 + 该余量：必须严格大于后端，否则后端还在等
// 模型响应的正常慢请求会被前端先判死（表现为「超时」但其实还能返回）。
const CHAT_GATE_MARGIN_SEC = 30;

// 连接级重试次数（与后端 agent.HTTP_MAX_RETRIES_* 保持一致）
const HTTP_MAX_RETRIES_DEFAULT = 2;
const HTTP_MAX_RETRIES_MIN = 0;
const HTTP_MAX_RETRIES_MAX = 5;

/** 把任意输入归一化为合法超时秒数：非法 → 默认值，越界 → 截断到边界。 */
function normalizeHttpTimeoutSec(v) {
    const n = parseInt(v, 10);
    if (!isFinite(n) || n <= 0) return HTTP_TIMEOUT_DEFAULT_SEC;
    return Math.min(Math.max(n, HTTP_TIMEOUT_MIN_SEC), HTTP_TIMEOUT_MAX_SEC);
}

/** 保存全局 HTTP 读写超时（后端写盘 + 同步 agent httpx 补丁 + 前端闸门）。 */
async function saveHttpTimeout() {
    const el = document.getElementById('cfg-http-timeout');
    const msg = document.getElementById('http-timeout-msg');
    const sec = normalizeHttpTimeoutSec(el ? el.value : '');
    if (el) el.value = sec;  // 回填归一化结果，避免用户以为存进了非法值
    try {
        const r = await appBridge.api.save_config('http_timeout', sec);
        const saved = (r && typeof r.value === 'number') ? r.value : sec;
        if (typeof setChatTimeoutMs === 'function') setChatTimeoutMs((saved + CHAT_GATE_MARGIN_SEC) * 1000);
        // 连接级重试次数（0–5，默认 2）
        const retryEl = document.getElementById('cfg-http-retries');
        const retryVal = normalizeHttpMaxRetries(retryEl ? retryEl.value : '');
        if (retryEl) retryEl.value = retryVal;
        let retrySaved = retryVal;
        try {
            const rr = await appBridge.api.save_config('http_max_retries', retryVal);
            if (rr && typeof rr.value === 'number') retrySaved = rr.value;
        } catch (e2) { /* 老版本后端没有该配置时忽略 */ }
        if (msg) {
            msg.className = 'form-text text-success';
            msg.textContent = nxTr('settings.http_timeout_saved')
                .replace('{timeout}', saved).replace('{retry}', retrySaved);
        }
    } catch (e) {
        if (msg) {
            msg.className = 'form-text text-danger';
            msg.textContent = nxTr('settings.save_failed_prefix') + (e && e.message ? e.message : String(e));
        }
    }
}

/** 把任意输入归一化为合法重试次数：非法 → 默认 2，越界 → 截断到 [0,5]。 */
function normalizeHttpMaxRetries(v) {
    const n = parseInt(v, 10);
    if (!isFinite(n) || isNaN(n) || n < 0) return HTTP_MAX_RETRIES_DEFAULT;
    return Math.min(Math.max(n, HTTP_MAX_RETRIES_MIN), HTTP_MAX_RETRIES_MAX);
}

/** 恢复默认超时（600 秒）与默认重试次数，并保存。 */
function resetHttpTimeout() {
    const el = document.getElementById('cfg-http-timeout');
    if (el) el.value = HTTP_TIMEOUT_DEFAULT_SEC;
    const retryEl = document.getElementById('cfg-http-retries');
    if (retryEl) retryEl.value = HTTP_MAX_RETRIES_DEFAULT;
    saveHttpTimeout();
}

// ====== 上下文自动压缩设置 ======
const AUTO_COMPACT_DEFAULT_RATIO = 0.8;

/** 把后端返回的自动压缩设置回显到表单。 */
function applyCompactPrefsToForm(cp) {
    if (!cp) return;
    const toggle = document.getElementById('cfg-auto-compact');
    if (toggle) toggle.checked = cp.auto_compact !== false;
    const ratioEl = document.getElementById('cfg-auto-compact-ratio');
    if (ratioEl) {
        const r = Number(cp.auto_compact_ratio) || AUTO_COMPACT_DEFAULT_RATIO;
        // 保证下拉框能选中：不在预设值时落到最接近的 80%
        const opts = Array.prototype.map.call(ratioEl.options, o => o.value);
        ratioEl.value = opts.indexOf(String(r)) >= 0 ? String(r) : String(AUTO_COMPACT_DEFAULT_RATIO);
    }
    const winEl = document.getElementById('cfg-context-window');
    if (winEl) winEl.value = Number(cp.context_window) || 0;
}

/** 保存自动压缩设置（开关 / 阈值 / 上下文窗口）。 */
async function saveCompactPrefs() {
    const msg = document.getElementById('compact-prefs-msg');
    const toggle = document.getElementById('cfg-auto-compact');
    const ratioEl = document.getElementById('cfg-auto-compact-ratio');
    const winEl = document.getElementById('cfg-context-window');
    const enabled = !!(toggle && toggle.checked);
    const ratio = ratioEl ? (parseFloat(ratioEl.value) || AUTO_COMPACT_DEFAULT_RATIO) : AUTO_COMPACT_DEFAULT_RATIO;
    const cw = winEl ? (parseInt(winEl.value, 10) || 0) : 0;
    try {
        const r = await appBridge.api.save_compact_prefs(enabled, ratio, cw);
        if (!r || !r.success) throw new Error((r && r.error) || nxTr('settings.unknown_error'));
        applyCompactPrefsToForm(r);
        if (msg) {
            msg.className = 'form-text text-success';
            msg.textContent = enabled
                ? nxTr('settings.auto_compact_saved')
                    .replace('{ratio}', Math.round((r.auto_compact_ratio || ratio) * 100))
                    .replace('{window}', r.context_window || nxTr('Auto'))
                : nxTr('settings.auto_compact_disabled');
        }
    } catch (e) {
        if (msg) {
            msg.className = 'form-text text-danger';
            msg.textContent = nxTr('settings.save_failed_prefix') + (e && e.message ? e.message : String(e));
        }
    }
}

// ====== 多套模型配置（profile）管理 ======
function populateProfileSelect(profiles, activeId) {
    const sel = document.getElementById('profile-select');
    if (!sel) return;
    sel.innerHTML = '';
    (profiles || []).forEach(p => {
        const o = document.createElement('option');
        o.value = p.id;
        const meta = getProviderMeta(normalizeProviderKey(p.provider || ''));
        o.text = `${p.name || 'Unnamed'} · ${meta.label || p.provider || ''} / ${p.model_name || '-'}`;
        sel.add(o);
    });
    if (activeId) sel.value = activeId;
}

function loadProfileIntoForm(p) {
    if (!p) return;
    window._currentProfileId = p.id;  // 记录当前编辑的配置 id，保存时据此更新而非新建
    document.getElementById('cfg-profile-name').value = p.name || '';
    const providerKey = normalizeProviderKey(p.provider || 'deepseek');
    const sel = document.getElementById('cfg-provider');
    sel.value = PROVIDERS.some(x => x.key === providerKey)
        ? providerKey
        : (PROVIDERS[0] ? PROVIDERS[0].key : '');
    document.getElementById('cfg-apikey').value = p.api_key || '';
    document.getElementById('cfg-apibase').value = p.api_base || '';
    // 加载额外参数 JSON
    var eb = p.extra_body;
    document.getElementById('cfg-extra-body').value = eb ? JSON.stringify(eb, null, 2) : '';
    // 加载自定义单价（USD / 百万 token，用于网关模型；空表示不使用）
    setPriceInputs(p);
    updateProviderNote();
    toggleApiBase();
    refreshModels(p.model_name);
}

/** 把 profile 上的自定义单价填入设置表单（0 / 缺省 → 留空） */
function setPriceInputs(p) {
    var map = {
        'cfg-price-input': ['price_input'],
        'cfg-price-output': ['price_output'],
        'cfg-price-cached': ['price_cached'],
    };
    Object.keys(map).forEach(function (id) {
        var el = document.getElementById(id);
        if (!el) return;
        var v = (p || {})[map[id][0]];
        el.value = (typeof v === 'number' && v > 0) ? v : '';
    });
}

async function onProfileSelect() {
    const id = document.getElementById('profile-select').value;
    if (!id) return;
    window._currentProfileId = id;
    const mr = await appBridge.api.get_model_profiles();
    const p = (mr.profiles || []).find(x => x.id === id);
    loadProfileIntoForm(p);
}

function newProfile() {
    window._currentProfileId = '';  // 空 id 表示新建
    const sel = document.getElementById('profile-select');
    if (sel) sel.value = '';
    document.getElementById('cfg-profile-name').value = '';
    document.getElementById('cfg-apikey').value = '';
    document.getElementById('cfg-apibase').value = '';
    var ebEl = document.getElementById('cfg-extra-body');
    if (ebEl) ebEl.value = '';
    setPriceInputs(null);
    const providerSel = document.getElementById('cfg-provider');
    providerSel.value = PROVIDERS[0] ? PROVIDERS[0].key : '';
    updateProviderNote();
    toggleApiBase();
    refreshModels('');
}

async function deleteProfile() {
    const id = document.getElementById('profile-select').value;
    if (!id) { alert(nxTr('settings.profile_delete_none')); return; }
    if (!await nexusConfirm(nxTr('settings.profile_delete_confirm'))) return;
    const r = await appBridge.api.delete_model_profile(id);
    if (r && r.success) {
        populateProfileSelect(r.profiles, r.active_id);
        const active = r.profiles.find(p => p.id === r.active_id) || r.profiles[0];
        loadProfileIntoForm(active);
        window._currentProfileId = r.active_id;
        try { await appBridge.api.reset_chat_clients(); } catch (e) {}
        if (typeof initChatModelSwitcher === 'function') initChatModelSwitcher();
        toast(nxTr('settings.profile_deleted'));
    } else {
        alert((r && r.error) || nxTr('settings.profile_delete_failed'));
    }
}

function updateProviderNote() {
    const meta = getProviderMeta(document.getElementById('cfg-provider').value);
    const note = document.getElementById('provider-note');
    if (note) note.textContent = meta.note || '';
}

function onProviderChange() {
    updateProviderNote();
    toggleApiBase();
    // 切换厂商后自动尝试刷新模型（使用当前已填凭证）
    refreshModels();
}

function toggleApiBase() {
    const meta = getProviderMeta(document.getElementById('cfg-provider').value);
    const wrap = document.getElementById('wrap-apibase');
    if (meta.needs_base) {
        wrap.style.display = 'flex';
    } else {
        wrap.style.display = 'none';
    }
}

async function refreshModels(preferModel) {
    const provider = document.getElementById('cfg-provider').value;
    const apiKey = document.getElementById('cfg-apikey').value;
    const apiBase = document.getElementById('cfg-apibase').value;
    const sel = document.getElementById('cfg-model');
    const current = sel.value;
    sel.innerHTML = '<option value="">' + nxTr('settings.models_loading') + '</option>';

    const r = await appBridge.api.list_models(provider, apiKey, apiBase);
    sel.innerHTML = '';
    if (r.success && r.models && r.models.length) {
        r.models.forEach(m => {
            const o = document.createElement('option');
            o.value = m.id;
            let label = m.name || m.id;
            if (m.input != null) label += `  (¥${m.input}/1M)`;
            o.text = label;
            sel.add(o);
        });
        const target = preferModel || current || '';
        if (target && [...sel.options].some(o => o.value === target)) {
            sel.value = target;
        } else if (target) {
            const o = document.createElement('option');
            o.value = target;
            o.text = nxTr('{model} (custom)').replace('{model}', target);
            sel.add(o);
            sel.value = target;
        }
    } else {
        const o = document.createElement('option');
        o.value = '';
        o.text = nxTr('settings.model_unavailable');
        sel.add(o);
        const msg = document.getElementById('conn-msg');
        if (msg && r.message) msg.textContent = r.message;
    }
}

async function testConnection() {
    const provider = document.getElementById('cfg-provider').value;
    const apiKey = document.getElementById('cfg-apikey').value;
    const apiBase = document.getElementById('cfg-apibase').value;
    const btn = document.getElementById('btn-test-conn');
    const badge = document.getElementById('model-conn-status');
    const msg = document.getElementById('conn-msg');

    btn.disabled = true;
    badge.className = 'badge bg-warning text-dark';
    badge.textContent = nxTr('settings.testing');
    msg.textContent = '';

    const modelSel = document.getElementById('cfg-model');
    const modelCustom = document.getElementById('cfg-model-custom');
    const model = (modelCustom && !modelCustom.classList.contains('d-none') && modelCustom.value.trim())
        || (modelSel && modelSel.value) || '';
    const r = await appBridge.api.validate_provider(provider, apiKey, apiBase, model);
    btn.disabled = false;
    if (r.valid) {
        badge.className = 'badge bg-success';
        badge.textContent = nxTr('settings.connected');
    } else {
        badge.className = 'badge bg-danger';
        badge.textContent = nxTr('settings.failed');
    }
    msg.textContent = r.message || '';

    if (r.valid) refreshModels();
}

function toggleCustomModel(show) {
    const sel = document.getElementById('cfg-model');
    const inp = document.getElementById('cfg-model-custom');
    const link = document.getElementById('link-custom-model');
    if (show) {
        sel.classList.add('d-none');
        inp.classList.remove('d-none');
        inp.value = sel.value || '';
        link.textContent = nxTr('settings.select_from_list');
        link.setAttribute('onclick', 'toggleCustomModel(false)');
    } else {
        sel.classList.remove('d-none');
        inp.classList.add('d-none');
        link.textContent = 'Enter manually';
        link.setAttribute('onclick', 'toggleCustomModel(true)');
    }
}

async function saveProfile() {
    const provider = document.getElementById('cfg-provider').value;
    const apiKey = document.getElementById('cfg-apikey').value;
    const apiBase = document.getElementById('cfg-apibase').value;
    let modelName;
    if (!document.getElementById('cfg-model-custom').classList.contains('d-none')) {
        modelName = document.getElementById('cfg-model-custom').value.trim();
    } else {
        modelName = document.getElementById('cfg-model').value;
    }
    const name = (document.getElementById('cfg-profile-name').value || '').trim() || nxTr('settings.unnamed_profile');

    const profile = {
        id: window._currentProfileId || undefined,
        name: name,
        provider: provider,
        api_key: apiKey,
        api_base: apiBase,
        model_name: modelName,
    };
    // 解析额外参数 JSON（留空则不注入）
    var extraBodyRaw = (document.getElementById('cfg-extra-body') || {}).value || '';
    extraBodyRaw = extraBodyRaw.trim();
    if (extraBodyRaw) {
        try {
            profile.extra_body = JSON.parse(extraBodyRaw);
        } catch (e) {
            alert(nxTr('settings.extra_params_invalid') + '\n' + e.message);
            return;
        }
    }
    // 自定义单价（USD / 百万 token）：留空不下发（后端只接受 >0 的数字）
    var priceFields = [
        ['price_input', 'cfg-price-input', 'Input'],
        ['price_output', 'cfg-price-output', 'Output'],
        ['price_cached', 'cfg-price-cached', 'Cached input'],
    ];
    for (var pi = 0; pi < priceFields.length; pi++) {
        var pEl = document.getElementById(priceFields[pi][1]);
        var pRaw = pEl ? String(pEl.value || '').trim() : '';
        if (!pRaw) continue;
        var pVal = Number(pRaw);
        if (!isFinite(pVal) || pVal < 0) {
            alert(nxTr('Custom unit price "{field}" must be a non-negative number (USD / million tokens).').replace('{field}', nxTr(priceFields[pi][2])));
            return;
        }
        if (pVal > 0) profile[priceFields[pi][0]] = pVal;
    }

    const r = await appBridge.api.save_model_profile(profile);
    if (r && r.success) {
        window._currentProfileId = r.saved_id;
        populateProfileSelect(r.profiles, r.active_id);
        document.getElementById('profile-select').value = r.saved_id;
        // 重置聊天客户端缓存，使下次对话按最新配置重建（含工具注册）
        try { await appBridge.api.reset_chat_clients(); } catch (e) {}
        if (typeof initChatModelSwitcher === 'function') initChatModelSwitcher();
        toast('Saved');
    } else {
        alert('Save failed');
    }
}

// ====== Agnes AI ======
async function saveAgnesKey() {
    const key = (document.getElementById('cfg-agnes-key').value || '').trim();
    // 读取旧 key，用于判断是否为「首次配置」
    let oldKey = '';
    try { oldKey = (await appBridge.api.get_config()).agnes_api_key || ''; } catch (e) {}
    await appBridge.api.save_config('agnes_api_key', key);
    // 首次配置（旧 key 为空、新 key 非空）后，默认开启 Agnes 图片理解开关
    if (key && !oldKey) {
        try { await appBridge.api.save_config('agnes_image_understand', true); } catch (e) {}
    }
    // 重置聊天客户端缓存，使下次对话按最新配置重建（含 agnes 工具注册）
    try { await appBridge.api.reset_chat_clients(); } catch (e) {}
    // 同步两个界面的开关状态
    if (typeof initAgnesImageToggle === 'function') initAgnesImageToggle();
    toast(nxTr('settings.agnes_key_saved'));
}

// 同步两个界面的「Agnes 图片理解」开关为同一配置值，并落盘
async function syncAgnesImageUnderstand(val) {
    try { await appBridge.api.save_config('agnes_image_understand', !!val); } catch (e) {}
    const c = document.getElementById('agnes-image-understand');
    if (c) c.checked = !!val;
    const s = document.getElementById('cfg-agnes-image-understand');
    if (s) s.checked = !!val;
}

// 对话头部开关变化：保存并同步设置页开关
async function onAgnesImageToggle() {
    const c = document.getElementById('agnes-image-understand');
    if (!c) return;
    await syncAgnesImageUnderstand(c.checked);
}

// 设置页开关变化：保存并同步对话头部开关
async function onAgnesImageToggleFromSettings() {
    const s = document.getElementById('cfg-agnes-image-understand');
    if (!s) return;
    await syncAgnesImageUnderstand(s.checked);
}

// 进入相关页面时，从配置读取开关状态并刷新两个界面
async function initAgnesImageToggle() {
    try {
        const cfg = await appBridge.api.get_config();
        const val = !!(cfg && cfg.agnes_image_understand);
        const c = document.getElementById('agnes-image-understand');
        if (c) c.checked = val;
        const s = document.getElementById('cfg-agnes-image-understand');
        if (s) s.checked = val;
    } catch (e) {}
    // 同步开关可用性：未配置 Agnes Key 时禁用「Agnes 图片理解」
    await updateAgnesToggleAvailability();
}

// 根据是否已配置 Agnes API Key 控制「Agnes 图片理解」开关的可用性。
// 未配置 Key 时：禁用开关并强制关闭，避免无 Key 时走 Agnes 理解路径。
async function updateAgnesToggleAvailability() {
    let cfg = null;
    try {
        cfg = await appBridge.api.get_config();
    } catch (e) {
        // ⚠️ 读取失败必须直接返回：早期版本在这里把 hasKey 留成 false，于是下面
        // 会把 agnes_image_understand **永久落盘为 false** —— 用户明明配了 Key，
        // 开关却被静默关掉，表现为「有时候发图片就不走 Agnes 了」。
        return;
    }
    if (!cfg || typeof cfg !== 'object') return;
    const hasKey = !!(cfg.agnes_api_key && String(cfg.agnes_api_key).trim());

    const c = document.getElementById('agnes-image-understand');
    const s = document.getElementById('cfg-agnes-image-understand');
    const hint = document.getElementById('agnes-understand-hint');
    const ON_TITLE = nxTr('When enabled, uploaded images are analyzed by Agnes for layout/style; when disabled the local model reads them directly');
    const OFF_TITLE = nxTr('Configure an Agnes API key in Settings → Agnes AI first');

    if (c) {
        c.disabled = !hasKey;
        if (!hasKey) c.checked = false;
        const wrap = c.closest('.form-check');
        if (wrap) {
            wrap.style.opacity = hasKey ? '' : '0.5';
            wrap.setAttribute('title', hasKey ? ON_TITLE : OFF_TITLE);
        }
    }
    if (s) {
        s.disabled = !hasKey;
        if (!hasKey) {
            s.checked = false;
            // 落盘关闭，确保后端不会在缺少 Key 时进入 Agnes 理解分支
            try { await appBridge.api.save_config('agnes_image_understand', false); } catch (e) {}
        }
    }
    if (hint) hint.style.display = hasKey ? 'none' : 'inline';
}

async function testAgnes() {
    const key = (document.getElementById('cfg-agnes-key').value || '').trim();
    const btn = document.getElementById('btn-agnes-test');
    const badge = document.getElementById('agnes-status');
    const msg = document.getElementById('agnes-msg');
    btn.disabled = true;
    badge.className = 'badge bg-warning text-dark';
    badge.textContent = nxTr('settings.testing');
    msg.textContent = '';
    try {
        const r = await appBridge.api.agnes_test(key);
        if (r && r.success) {
            badge.className = 'badge bg-success';
            badge.textContent = nxTr('settings.connected');
        } else {
            badge.className = 'badge bg-danger';
            badge.textContent = nxTr('settings.failed');
        }
        msg.textContent = (r && r.message) || '';
    } catch (e) {
        badge.className = 'badge bg-danger';
        badge.textContent = 'Error';
        msg.textContent = String(e);
    } finally {
        btn.disabled = false;
    }
}

// ====== 联网搜索可选 Key ======
async function saveSearchKeys() {
    const volkw = (document.getElementById('cfg-volkw-key').value || '').trim();
    const tavily = (document.getElementById('cfg-tavily-key').value || '').trim();
    const serper = (document.getElementById('cfg-serper-key').value || '').trim();
    await appBridge.api.save_config('volcengine_api_key', volkw);
    await appBridge.api.save_config('tavily_api_key', tavily);
    await appBridge.api.save_config('serper_api_key', serper);
    // 重置聊天客户端缓存，使下次对话按最新配置读取搜索 Key
    try { await appBridge.api.reset_chat_clients(); } catch (e) {}
    toast(nxTr('settings.web_search_saved'));
}

async function saveSearchOptions() {
    const bing = document.getElementById('cfg-web-search-bing');
    const jina = document.getElementById('cfg-web-fetch-jina');
    try {
        await appBridge.api.save_config('web_search_bing', !!(bing && bing.checked));
        await appBridge.api.save_config('web_fetch_jina_fallback', !!(jina && jina.checked));
        try { await appBridge.api.reset_chat_clients(); } catch (e) {}
    } catch (e) {
        console.error('Failed to save web search options', e);
    }
}

async function testWebSearch() {
    const box = document.getElementById('search-test-result');
    const btn = document.getElementById('btn-test-web-search');
    const input = document.getElementById('cfg-search-test-query');
    if (!box) return;
    const q = ((input && input.value) || '').trim();
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> ' + nxTr('settings.search_testing');
    }
    box.classList.remove('d-none');
    box.innerHTML = '<span class="text-muted">' + nxTr('settings.search_querying') + '</span>';
    try {
        const res = await appBridge.api.test_web_search(q);
        if (!res || !res.success) {
            box.innerHTML = '<div class="text-danger">❌ ' + escapeHtml((res && res.msg) || nxTr('settings.test_failed')) + '</div>';
            return;
        }
        const statusMap = { ok: '✅', empty: '⚠️', error: '❌', timeout: '⏱', disabled: '—' };
        const rows = (res.engines || []).map(function (e) {
            const s = statusMap[e.status] || '•';
            const detail = e.detail ? ' <span class="text-muted">(' + escapeHtml(String(e.detail)) + ')</span>' : '';
            return '<div>' + s + ' <code>' + escapeHtml(String(e.name)) + '</code> '
                + escapeHtml(String(e.status)) + ' · '
                + nxTr('{count} items · {ms}ms').replace('{count}', e.count || 0).replace('{ms}', e.elapsed_ms || 0)
                + detail + '</div>';
        }).join('');
        const samples = (res.sample || []).map(function (s, i) {
            return '<div class="text-truncate">' + (i + 1) + '. ' + escapeHtml(String(s.title)) + '</div>';
        }).join('');
        box.innerHTML = '<div class="mb-1"><strong>' + nxTr('{count} rows').replace('{count}', res.count || 0) + '</strong> · '
            + (res.total_ms || 0) + 'ms · keyword "' + escapeHtml(String(res.query)) + '」</div>'
            + '<div class="mb-2">' + rows + '</div>'
            + (samples ? '<div class="mb-1 text-muted">' + nxTr('Sample results:') + '</div>' + samples : '')
            + (res.note ? '<div class="mt-2 text-warning-emphasis">⚠️ ' + escapeHtml(String(res.note)) + '</div>' : '');
    } catch (e) {
        box.innerHTML = '<div class="text-danger">❌ ' + nxTr('settings.test_failed_prefix') + ' ' + escapeHtml(String(e)) + '</div>';
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="bi bi-search"></i> ' + nxTr('settings.run_test');
        }
    }
}

function toggleSearchKeyVisibility(inputId, iconId) {
    const inp = document.getElementById(inputId);
    const icon = document.getElementById(iconId);
    if (!inp || !icon) return;
    if (inp.type === 'password') {
        inp.type = 'text';
        icon.className = 'bi bi-eye-slash';
    } else {
        inp.type = 'password';
        icon.className = 'bi bi-eye';
    }
}

function toggleAgnesVisibility() {
    const inp = document.getElementById('cfg-agnes-key');
    const icon = document.getElementById('agnes-eye-icon');
    if (inp.type === 'password') {
        inp.type = 'text';
        icon.className = 'bi bi-eye-slash';
    } else {
        inp.type = 'password';
        icon.className = 'bi bi-eye';
    }
}

// ====== PBIP 实验性功能开关（设置页） ======
function isPbipExperimentalOn() {
    const cb = document.getElementById('cfg-pbip-experimental');
    return !!(cb && cb.checked);
}

function applyPbipExperimentalUi(enabled) {
    const cb = document.getElementById('cfg-pbip-experimental');
    if (cb) cb.checked = !!enabled;
    const block = document.getElementById('pbip-inline-block');
    if (block) block.classList.toggle('d-none', !enabled);
    const input = document.getElementById('cfg-pbip-path-inline');
    if (input) {
        input.disabled = !enabled;
        if (!enabled) input.value = '';
    }
}

// 开启前必须先通过强提示弹窗确认；关闭直接保存并清空 PBIP 路径。
async function nexusTogglePbipExperimental(checkbox) {
    const wantOn = !!(checkbox && checkbox.checked);
    if (!wantOn) {
        await setPbipExperimental(false);
        return;
    }
    // 先回退开关，确认后再真正开启
    if (checkbox) checkbox.checked = false;
    const modalEl = document.getElementById('nexusPbipExperimentalModal');
    if (modalEl && window.bootstrap && window.bootstrap.Modal) {
        window.bootstrap.Modal.getOrCreateInstance(modalEl).show();
    }
}

function nexusCancelPbipExperimental() {
    applyPbipExperimentalUi(false);
}

async function nexusConfirmPbipExperimental() {
    const modalEl = document.getElementById('nexusPbipExperimentalModal');
    if (modalEl && window.bootstrap && window.bootstrap.Modal) {
        window.bootstrap.Modal.getOrCreateInstance(modalEl).hide();
    }
    await setPbipExperimental(true);
}

async function setPbipExperimental(enabled) {
    const tr = (k) => (window.nexusT ? window.nexusT(k) : k);
    try {
        const r = await appBridge.api.save_config('pbip_experimental', !!enabled);
        if (!r || r.success === false) {
            applyPbipExperimentalUi(!enabled);
            toast((r && r.msg) || tr('Save failed'));
            return;
        }
        applyPbipExperimentalUi(!!enabled);
        if (enabled) {
            // 老配置可能已保存过 pbip_path：开启后回填到左下角输入框
            try {
                const c = await appBridge.api.get_config();
                const input = document.getElementById('cfg-pbip-path-inline');
                if (input && c) input.value = c.pbip_path || '';
            } catch (e) {}
        }
        try { await appBridge.api.reset_chat_clients(); } catch (e) {}
        toast(enabled ? tr('PBIP experimental features enabled') : tr('PBIP experimental features disabled'));
    } catch (e) {
        applyPbipExperimentalUi(!enabled);
        toast(tr('Save failed') + ': ' + (e && e.message ? e.message : e));
    }
}

// ====== PBIP project path（左下角 PBI 连接区域） ======
async function browsePbipPathInline() {
    const tr = (k) => (window.nexusT ? window.nexusT(k) : k);
    if (!isPbipExperimentalOn()) {
        toast(tr('Enable PBIP experimental features in Settings first'));
        return;
    }
    try {
        const r = await appBridge.api.browse_folder();
        if (r && r.path) {
            document.getElementById('cfg-pbip-path-inline').value = r.path;
            const saved = await appBridge.api.save_config('pbip_path', r.path);
            if (!saved || saved.success === false) {
                toast((saved && saved.msg) || tr('Save failed'));
                return;
            }
            try { await appBridge.api.reset_chat_clients(); } catch (e) {}
            toast(tr('PBIP path set'));
        } else if (r && r.msg) {
            toast(r.msg);
        }
    } catch (e) {
        console.error('Browse folder failed', e);
        toast(nxTr('settings.folder_picker_failed_prefix') + (e && e.message ? e.message : e));
    }
}

async function nexusMcpExePath() {
    try {
        const r = await appBridge.api.mcp_exe_path();
        if (r && typeof r === 'string' && r.trim()) return r.trim();
    } catch (e) {}
    return '';
}

async function nexusMcpToken(regenerate) {
    try {
        const r = regenerate
            ? await appBridge.api.mcp_token_regenerate()
            : await appBridge.api.mcp_token_get_or_create();
        if (r && typeof r === 'object' && typeof r.token === 'string') return r.token;
        if (typeof r === 'string') return r;
    } catch (e) {}
    return '';
}

function nexusMcpSnippets(exe, token) {
    const exePath = exe || 'C:\\Program Files\\Nexus\\nexus-mcp.exe';
    const tok = token || '<NEXUS_MCP_TOKEN>';
    const jsonSnippet = JSON.stringify({
        mcpServers: {
            nexus: {
                command: exePath,
                args: [],
                env: { NEXUS_MCP_TOKEN: tok }
            }
        }
    }, null, 2);
    return {
        desktop: jsonSnippet,
        code: 'claude mcp add nexus -e NEXUS_MCP_TOKEN=' + tok + ' -- "' + exePath + '"',
        dsh: jsonSnippet,
        workbuddy: jsonSnippet
    };
}

function nexusApplyMcpSnippets(exe, token) {
    const snippets = nexusMcpSnippets(exe, token);
    for (const kind of Object.keys(snippets)) {
        const el = document.getElementById('nexus-mcp-' + kind);
        if (el) el.textContent = snippets[kind];
    }
}

async function nexusFillMcpPaths() {
    const [exe, token] = await Promise.all([nexusMcpExePath(), nexusMcpToken(false)]);
    const pathEl = document.getElementById('nexus-mcp-exe-path');
    // <pre> 被 i18n 的 shouldSkip 跳过，占位文案需在这里自行翻译
    if (pathEl) pathEl.textContent = exe || nxTr('settings.resolving');
    const tokenEl = document.getElementById('nexus-mcp-token');
    if (tokenEl) tokenEl.value = token;
    nexusApplyMcpSnippets(exe, token);
}

function nexusMcpToggleToken() {
    const inp = document.getElementById('nexus-mcp-token');
    const eye = document.getElementById('nexus-mcp-token-eye');
    if (!inp) return;
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    if (eye) {
        const icon = eye.querySelector('i');
        if (icon) icon.className = show ? 'bi bi-eye-slash' : 'bi bi-eye';
        eye.title = window.nexusT ? window.nexusT(show ? 'Hide token' : 'Show token') : (show ? 'Hide token' : 'Show token');
    }
}

async function nexusMcpCopyToken() {
    const inp = document.getElementById('nexus-mcp-token');
    const token = inp ? inp.value : '';
    const tr = (k) => (window.nexusT ? window.nexusT(k) : k);
    if (!token) { toast(tr('MCP token unavailable')); return; }
    try {
        await navigator.clipboard.writeText(token);
        toast(tr('MCP token copied'));
    } catch (e) {
        const prev = inp.type;
        inp.type = 'text';
        inp.select();
        try { document.execCommand('copy'); toast(tr('MCP token copied')); } catch (_) {}
        inp.type = prev;
    }
}

async function nexusMcpRegenerateToken() {
    const tr = (k) => (window.nexusT ? window.nexusT(k) : k);
    if (typeof nexusConfirm === 'function' && !await nexusConfirm(
        tr('Regenerate the MCP token? Existing client configs will stop working for write tools until you copy the snippets again and restart the agent.'),
        tr('Regenerate MCP token')
    )) return;
    const token = await nexusMcpToken(true);
    if (!token) { toast(tr('Could not regenerate MCP token')); return; }
    const inp = document.getElementById('nexus-mcp-token');
    if (inp) inp.value = token;
    const exe = await nexusMcpExePath();
    nexusApplyMcpSnippets(exe, token);
    toast(tr('MCP token regenerated. Copy the snippets again and restart the agent.'));
}

async function nexusCopyMcpConfig(kind) {
    const ids = { desktop: 'nexus-mcp-desktop', code: 'nexus-mcp-code', dsh: 'nexus-mcp-dsh', workbuddy: 'nexus-mcp-workbuddy' };
    const id = ids[kind] || 'nexus-mcp-desktop';
    const el = document.getElementById(id);
    if (!el) return;
    const text = el.textContent;
    try {
        await navigator.clipboard.writeText(text);
        toast('MCP configuration copied');
    } catch (e) {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); toast('MCP configuration copied'); } catch (_) {}
        document.body.removeChild(ta);
    }
}

async function browseLocalLibPath() {
    try {
        const r = await appBridge.api.browse_folder();
        if (r && r.path) {
            const input = document.getElementById('cfg-localpath');
            if (input) input.value = r.path;
            if (typeof saveLocalLibPath === 'function') {
                await saveLocalLibPath();
            } else {
                await appBridge.api.save_config('local_lib_path', r.path);
            }
            toast(nxTr('settings.library_path_selected'));
        } else if (r && r.msg) {
            toast(r.msg);
        }
    } catch (e) {
        console.error('Browse local library folder failed', e);
        toast(nxTr('settings.folder_picker_failed_prefix') + (e && e.message ? e.message : e));
    }
}

async function clearPbipPathInline() {
    document.getElementById('cfg-pbip-path-inline').value = '';
    await appBridge.api.save_config('pbip_path', '');
    try { await appBridge.api.reset_chat_clients(); } catch (e) {}
    toast(nxTr('settings.pbip_path_cleared'));
}

// ====== 工具函数 ======
function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const idx = (reader.result || "").indexOf(",");
            resolve(idx >= 0 ? reader.result.slice(idx + 1) : reader.result);
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

function toast(msg) {
    let el = document.getElementById('nexus-toast');
    if (!el) {
        el = document.createElement('div');
        el.id = 'nexus-toast';
        el.className = 'nexus-toast';
        document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 1800);
}

function togglePasswordVisibility() {
    const input = document.getElementById("cfg-apikey");
    const icon = document.getElementById("btn-eye-icon");
    if (input.type === "password") {
        input.type = "text";
        icon.classList.remove("bi-eye");
        icon.classList.add("bi-eye-slash");
    } else {
        input.type = "password";
        icon.classList.remove("bi-eye-slash");
        icon.classList.add("bi-eye");
    }
}

function escapeHtml(text) {
    if (!text) return "";
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

// 兜底：若 appBridgeready 晚于 DOM Ready，仍在加载时先应用折叠状态，避免闪烁。
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applySidebarState);
} else {
    applySidebarState();
}

// ==================== 模型变更自动刷新（被后端 + 前端 mutator 共享入口） ====================
//
// 三方统一的触发点：
//   1. 智能对话里 mutator 工具调用成功（后端在 chat_stream / chat_stream_v2 的 finally
//      里 evaluate_js 推一条 window.Nexus_onModelChanged({source:'chat', hits:N})）。
//   2. 概览页编辑后保存（saveOverviewEdit 走 update_model_item）— 直接 await 这个函数。
//   3. HTML 编辑器 Ctrl+S 保存（add_measure 写回）— 直接 await 这个函数。
//
// 职责（顺序）：
//   a) 拉一次模型树（initModelView 会清 activeNode，故必须先做完再 reselect）；
//   b) 如果带 detail.table + detail.name，把焦点切回该度量值（触发 renderOverview 同步刷新概览）；
//   c) 血缘 tab 当前激活 → 重抓（避免 stale 关系图）；
//   d) HTML 编辑 tab 当前激活 → 若 currentHtmlMeasureNode 仍是合法度量值则只 refresh()（拉预览
//      不重置编辑栈/选中），节点已删则清空。
//
// ?v= 仍需手工 bump（本文件改完不动 ?v= 引用，WebView2 会缓存旧版）。
async function Nexus_onModelChanged(detail) {
    detail = detail || {};
    if (typeof initModelView !== 'function') return;
    try { await initModelView(); } catch (_) {}

    // 若带具体度量值 → 概览定位到该节点（renderOverview 会在 select 时被调用，自动刷新概览区）
    if (detail.table && detail.name) {
        if (typeof selectTreeItemByRef === 'function') {
            try {
                selectTreeItemByRef(detail.table, detail.name, 'measure');
            } catch (_) { /* 树刚刷新完可能还没渲染（极罕见）—— 忽略，不阻塞后续刷新 */ }
        }
    }

    // HTML 编辑 tab 当前激活：仅在"同一活动度量值"时 refresh()（保编辑栈、仅拉预览）；
    // 节点已被删 → deselect() 清空；不同度量值时已经在 selectTreeItemByRef 里走 click → load()
    const htmlTabBtn = document.querySelector('button[data-bs-target="#tab-html"]');
    const htmlTabActive = htmlTabBtn && htmlTabBtn.classList.contains('active');
    if (htmlTabActive && window.currentHtmlMeasureNode) {
        const cur = window.currentHtmlMeasureNode;
        const stillExists = document.querySelector(
            `#model-tree-container .tree-item[data-table="${CSS.escape(cur.table)}"][data-name="${CSS.escape(cur.name)}"][data-type="measure"]`
        );
        if (!stillExists) {
            if (window.htmlEditor && typeof window.htmlEditor.deselect === 'function') {
                try { window.htmlEditor.deselect(); } catch (_) {}
            }
        } else if (
            detail.table && detail.name &&
            detail.table === cur.table && detail.name === cur.name
        ) {
            // 同度量值 → 仅 refresh()（拉新表达式，不动编辑栈/选中）
            if (window.htmlEditor && typeof window.htmlEditor.refresh === 'function') {
                try { window.htmlEditor.refresh(); } catch (_) {}
            }
            // 不指定明细时（chat 流式未给 table/name）保持沉默，让 load()（上面 selectTreeItemByRef 走的）
            // 已把状态对齐，避免在此多走一次 refresh 重复拉模型查询。
        }
    }

    // 血缘关系 tab 当前激活 → 重新抓（避免显示已删除的节点）
    const lineageTabBtn = document.querySelector('button[data-bs-target="#tab-lineage"]');
    if (lineageTabBtn && lineageTabBtn.classList.contains('active') &&
        typeof handleLineageTab === 'function') {
        try { handleLineageTab(); } catch (_) {}
    }
}
window.Nexus_onModelChanged = Nexus_onModelChanged;