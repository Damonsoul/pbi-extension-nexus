// ==============================================
// 文件: src/dax_cli/gui/js/about.js
// 关于页面逻辑
// ==============================================

let aboutConfig = null;
let aboutLastReadVersion = 0;

async function initAbout() {
    // 并行获取配置和本地已读状态
    const [cfg, lastVer] = await Promise.all([
        appBridge.api.get_about_content(),
        appBridge.api.get_about_read_version()
    ]);
    
    if (cfg) {
        aboutConfig = cfg;
        aboutLastReadVersion = lastVer;
        checkAboutUpdates();
    }
}

function checkAboutUpdates() {
    if (!aboutConfig) return;
    const badge = document.getElementById('sidebar-badge-about');
    
    // 如果远程版本号大于本地记录，显示 NEW
    if (aboutConfig.version > aboutLastReadVersion) {
        badge.classList.remove('d-none');
    } else {
        badge.classList.add('d-none');
    }
}

async function renderAboutPage() {
    if (!aboutConfig) {
        // 如果还没加载完或者加载失败，尝试重新加载
        const container = document.getElementById('about-cards-container');
        container.innerHTML = '<div class="text-center py-5"><div class="spinner-border text-primary"></div></div>';
        await initAbout();
        if (!aboutConfig) {
            container.innerHTML = '<div class="text-center text-danger">Could not load online content. Check the network connection.</div>';
            return;
        }
    }

    // 1. 渲染基础文本
    if (aboutConfig.pageTitle) document.getElementById('about-title').innerText = aboutConfig.pageTitle;
    if (aboutConfig.intro) document.getElementById('about-intro').innerText = aboutConfig.intro;

    // 2. 渲染推广卡片 (如果有)
    if (aboutConfig.promotion) {
        const promo = aboutConfig.promotion;
        document.getElementById('about-promo-card').style.display = 'block';
        document.getElementById('promo-title').innerText = promo.title || '';
        document.getElementById('promo-highlight').innerText = promo.highlight || '';
        document.getElementById('promo-desc').innerText = promo.desc || '';
        if (promo.btnText) document.getElementById('promo-btn').innerText = promo.btnText;
    }

    // 3. 渲染二维码卡片
    const container = document.getElementById('about-cards-container');
    container.innerHTML = '';

    if (aboutConfig.cards && Array.isArray(aboutConfig.cards)) {
        aboutConfig.cards.forEach(card => {
            const col = document.createElement('div');
            col.className = 'col-md-6 col-lg-3';
            col.innerHTML = `
                <div class="card about-card h-100 text-center p-3">
                    <div class="card-body d-flex flex-column align-items-center">
                        <img src="${card.image}" class="about-qr-img shadow-sm" alt="${card.title}">
                        <h6 class="fw-bold text-dark mb-2">${card.title}</h6>
                        <p class="text-muted small mb-0">${card.text}</p>
                    </div>
                </div>
            `;
            container.appendChild(col);
        });
    }

    // 4. 消除 NEW 徽章
    if (aboutConfig.version > aboutLastReadVersion) {
        await appBridge.api.mark_about_read(aboutConfig.version);
        aboutLastReadVersion = aboutConfig.version;
        checkAboutUpdates();
    }
}