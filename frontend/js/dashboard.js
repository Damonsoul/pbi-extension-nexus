// ==============================================
// 文件: src/dax_cli/gui/js/dashboard.js
// ==============================================

let dashboardConfig = null;
let currentDashboardIndex = -1; // 改用 Index 追踪
let articlesData = [];
let articleLastReadTs = 0;
// 「资讯」侧边栏只保留一个 NEW 徽标：看板或文章任一有未读即显示。
let hasNewDashboards = false;
let hasNewArticles = false;

function updateNewsBadge() {
    const badge = document.getElementById('sidebar-badge');
    if (!badge) return;
    if (hasNewDashboards || hasNewArticles) badge.classList.remove('d-none');
    else badge.classList.add('d-none');
}

// --- 看板逻辑 ---
function escapeHtml(value) {
    return String(value === null || value === undefined ? "" : value)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function safeUrl(value) {
    const s = String(value === null || value === undefined ? "" : value).trim();
    return /^(https?:)?\/\//i.test(s) ? s : "";
}

async function initDashboard() {
    dashboardConfig = await appBridge.api.get_dashboard_config();
    if (dashboardConfig.intro) {
        document.getElementById('dashboard-intro').classList.remove('d-none');
        document.getElementById('dashboard-intro-text').innerText = dashboardConfig.intro;
    }
    await checkDashboardUpdates();
    renderDashboardTabs();
    if (dashboardConfig.dashboards && dashboardConfig.dashboards.length > 0) {
        // 默认加载第一个
        switchDashboard(0);
    }
}

async function checkDashboardUpdates() {
    if (!dashboardConfig || !dashboardConfig.dashboards) return;
    const localStatus = await appBridge.api.get_dashboard_read_status();
    let hasNew = false;
    dashboardConfig.dashboards.forEach(db => {
        // updated_at 是日期字符串，显式转字符串比较，避免 "2026-03-15" > 0 这种
        // 字符串/数字混比导致已读项反复显示 NEW。
        const localTime = String(localStatus[db.id] || "");
        const updated = String(db.updated_at || "");
        if (updated && updated > localTime) {
            db._isNew = true;
            hasNew = true;
        } else {
            db._isNew = false;
        }
    });
    hasNewDashboards = hasNew;
    updateNewsBadge();
}

function renderDashboardTabs() {
    const tabContainer = document.getElementById('dashboard-tabs');
    tabContainer.innerHTML = '';
    
    if (!dashboardConfig.dashboards) return;
    
    dashboardConfig.dashboards.forEach((db, index) => {
        const li = document.createElement('li');
        li.className = 'nav-item';
        const badgeHtml = db._isNew ? '<span class="tab-badge"></span>' : '';
        // 使用 index 来生成 DOM ID，确保唯一，防止 JSON id 重复导致 Bug
        li.innerHTML = `<a class="nav-link" id="dash-tab-${index}" onclick="switchDashboard(${index})">${escapeHtml(db.name)}${badgeHtml}</a>`;
        tabContainer.appendChild(li);
    });
}

function switchDashboard(index) {
    if (currentDashboardIndex === index) return;
    
    // 1. 样式切换
    document.querySelectorAll('#dashboard-tabs .nav-link').forEach(el => el.classList.remove('active'));
    const activeTab = document.getElementById(`dash-tab-${index}`);
    if (activeTab) {
        activeTab.classList.add('active');
        // 自动滚动到可见区域
        activeTab.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
    
    currentDashboardIndex = index;
    const db = dashboardConfig.dashboards[index];
    
    if (db) {
        loadDashboardFrame(db);
        if (db._isNew) markDashboardAsRead(db);
    }
}

function loadDashboardFrame(db) {
    const iframe = document.getElementById('main-iframe');
    const loader = document.getElementById('dashboard-loader');
    
    loader.classList.remove('d-none');
    iframe.classList.add('d-none');
    
    iframe.src = safeUrl(db.url);
    
    iframe.onload = () => {
        loader.classList.add('d-none');
        iframe.classList.remove('d-none');
    };
}

async function markDashboardAsRead(db) {
    // 即使 ID 重复，也更新该 ID 的状态，所有同 ID 看板都会被标记已读
    await appBridge.api.mark_dashboard_read(db.id, db.updated_at);
    db._isNew = false;
    
    // 移除当前 index tab 的小红点
    const badge = document.querySelector(`#dash-tab-${currentDashboardIndex} .tab-badge`);
    if (badge) badge.remove();
    
    await checkDashboardUpdates();
}

// --- 文章逻辑 ---
/** 远端/桥接失败时 get_articles 可能返回 {success:false,msg}，排序前必须归一化。 */
function _normalizeArticles(raw) {
    return Array.isArray(raw) ? raw.slice() : [];
}

async function initArticles() {
    let articles, lastReadTs;
    try {
        [articles, lastReadTs] = await Promise.all([
            appBridge.api.get_articles(),
            appBridge.api.get_article_read_status()
        ]);
    } catch (e) {
        articles = [];
        lastReadTs = 0;
    }

    // 排序逻辑：Order Asc > Timestamp Desc
    articles = _normalizeArticles(articles);
    articles.sort((a, b) => {
        const orderA = a.order !== undefined ? a.order : 999999;
        const orderB = b.order !== undefined ? b.order : 999999;

        if (orderA !== orderB) {
            return orderA - orderB;
        }
        return b.timestamp - a.timestamp;
    });

    articlesData = articles;
    articleLastReadTs = lastReadTs;
    checkArticleUpdates();
    renderArticles();
}

function checkArticleUpdates() {
    if (!articlesData || articlesData.length === 0) {
        hasNewArticles = false;
        updateNewsBadge();
        return;
    }
    const latestTs = Math.max(...articlesData.map(a => a.timestamp));
    hasNewArticles = latestTs > articleLastReadTs;
    updateNewsBadge();
}

function searchArticles() {
    const term = document.getElementById('article-search').value.toLowerCase();
    const filtered = articlesData.filter(a => {
        return (a.title && a.title.toLowerCase().includes(term)) || 
               (a.digest && a.digest.toLowerCase().includes(term));
    });
    renderArticlesList(filtered);
}

function renderArticles() {
    renderArticlesList(articlesData);
}

function renderArticlesList(dataList) {
    const container = document.getElementById('article-list');
    container.innerHTML = '';

    if (!dataList || dataList.length === 0) {
        // 区分「搜索无结果」与「根本没取到内容」：前者是用户输错了关键词，
        // 后者说明文章源不可达，必须给出去处而不是一句 No matching articles。
        const searching = (document.getElementById('article-search')?.value || '').trim() !== '';
        const t = (window.nexusT || function (s) { return s; });
        container.innerHTML = searching
            ? '<div class="text-center text-muted mt-5">' + t('No matching articles') + '</div>'
            : '<div class="text-center text-muted mt-5">'
              + '<div class="mb-2"><i class="bi bi-cloud-slash" style="font-size:1.6rem"></i></div>'
              + '<div class="mb-1">' + t('No articles loaded') + '</div>'
              + '<div class="small">'
              + t('Check your network, or set a content source in Settings.')
              + '</div>'
              + '<button class="btn btn-sm btn-outline-secondary mt-3" onclick="refreshArticles()">'
              + t('Retry') + '</button>'
              + '</div>';
        return;
    }
    
    dataList.forEach(article => {
        const isNew = article.timestamp > articleLastReadTs;
        const newBadge = isNew ? '<div class="article-new-badge">NEW</div>' : '';
        const isTop = article.order !== undefined;
        const topBadge = isTop ? '<span class="badge bg-danger me-2"><i class="bi bi-pin-angle-fill"></i> Pinned</span>' : '';
        
        const coverUrl = safeUrl(article.cover); 
        const card = document.createElement('div');
        card.className = 'article-card d-flex p-3 align-items-center';
        card.onclick = () => showArticleQR(article);
        
        card.innerHTML = `
            <img src="${coverUrl}" class="article-cover rounded me-3" alt="Cover" onerror="this.src='data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxNDAiIGhlaWdodD0iMTAwIiB2aWV3Qm94PSIwIDAgMTQwIDEwMCI+PHJlY3Qgd2lkdGg9IjEwMCUiIGhlaWdodD0iMTAwJSIgZmlsbD0iI2Y4ZjlmYSIvPjx0ZXh0IHg9IjUwJSIgeT0iNTAlIiBkeT0iLjNlbSIgZmlsbD0iI2FkYjViZCIgZm9udC1zaXplPSIyNCIgdGV4dC1hbmNob3I9Im1pZGRsZSI+UEJJPC90ZXh0Pjwvc3ZnPg=='">
            <div class="flex-grow-1">
                <h6 class="fw-bold mb-1 text-dark text-truncate-2" style="line-height:1.4;">
                    ${topBadge}${escapeHtml(article.title)}
                </h6>
                <p class="text-secondary small mb-2 text-truncate-2">${escapeHtml(article.digest)}</p>
                <div class="article-date"><i class="bi bi-calendar3 me-1"></i>${escapeHtml(article.date)}</div>
            </div>
            ${newBadge}
        `;
        container.appendChild(card);
    });
}

async function refreshArticles() {
    const container = document.getElementById('article-list');
    container.innerHTML = '<div class="text-center text-muted mt-5"><div class="spinner-border text-primary mb-2"></div><div>Refreshing...</div></div>';
    await initArticles();
}

const qrModal = new bootstrap.Modal(document.getElementById('qrModal'));
function showArticleQR(article) {
    document.getElementById('qr-article-title').innerText = article.title;
    const qrContainer = document.getElementById('qrcode-container');
    qrContainer.innerHTML = '';
    new QRCode(qrContainer, {
        text: article.link,
        width: 160,
        height: 160,
        colorDark : "#000000",
        colorLight : "#ffffff",
        correctLevel : QRCode.CorrectLevel.H
    });
    qrModal.show();
    
    if (article.timestamp > articleLastReadTs) {
        appBridge.api.update_article_read_status(article.timestamp).then(() => {
            if(article.timestamp > articleLastReadTs) {
                articleLastReadTs = article.timestamp;
                checkArticleUpdates();
            }
        });
    }
}