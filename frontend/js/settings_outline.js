/* settings_outline.js — 设置页右侧滚动目录
   不为每个 tab 手写目录：读取当前 tab 的 .settings-section-head，
   生成锚点列表；点击滚动定位，滚动时高亮当前区块。 */
(function () {
    function titleOf(head) {
        var h = head.querySelector('h5, h6');
        return h ? (h.textContent || '').trim() : '';
    }

    function buildOutline(pane) {
        if (!pane || pane.dataset.outlineReady === '1') return;
        pane.dataset.outlineReady = '1';
        // pane（#tab-xxx）本身就是 .tab-content 的子面板；内容直接在这里。
        // 旧版误写成 pane.querySelector('.tab-content')，永远返回 null，
        // 右侧目录从未生成（远程 3b2dd8c 的实际行为）。
        var content = pane;

        var layout = document.createElement('div');
        layout.className = 'settings-layout';
        var main = document.createElement('div');
        main.className = 'settings-main';
        while (content.firstChild) main.appendChild(content.firstChild);
        var aside = document.createElement('aside');
        aside.className = 'settings-outline';
        aside.setAttribute('aria-label', 'Settings sections');
        var title = document.createElement('div');
        title.className = 'settings-outline-title';
        title.setAttribute('data-i18n', 'On this page');
        title.textContent = 'On this page';
        var list = document.createElement('div');
        list.className = 'settings-outline-list';
        aside.appendChild(title);
        aside.appendChild(list);
        layout.appendChild(main);
        layout.appendChild(aside);
        content.appendChild(layout);

        var heads = Array.from(main.querySelectorAll('.settings-section-head'));
        var entries = [];
        function refreshLabels() {
            entries.forEach(function (entry, idx) {
                entry.btn.textContent = titleOf(heads[idx]) || entry.btn.textContent;
            });
        }
        heads.forEach(function (head, idx) {
            var name = titleOf(head);
            if (!name) return;
            var section = head.closest('.settings-section') || head.parentElement;
            if (!section.id) section.id = pane.id + '-section-' + idx;
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'settings-outline-link';
            btn.textContent = name;
            btn.addEventListener('click', function () {
                section.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
            list.appendChild(btn);
            entries.push({ btn: btn, section: section });
        });

        document.addEventListener('nexus:langchange', refreshLabels);
        window.addEventListener('nexus:langchange', refreshLabels);
        refreshLabels();

        if (!entries.length) { aside.style.display = 'none'; return; }

        // 实际滚动容器是最外层 .tab-content（overflow-auto），不是 .settings-main：
        // main 自身会随内容一起上移，不能用它当基准线。
        var scroller = pane.closest('.tab-content') || main;

        function updateActive() {
            var best = 0;
            var top = scroller.getBoundingClientRect().top + 24;
            entries.forEach(function (entry, idx) {
                if (entry.section.getBoundingClientRect().top <= top) best = idx;
            });
            entries.forEach(function (entry, idx) {
                entry.btn.classList.toggle('active', idx === best);
            });
        }

        scroller.addEventListener('scroll', updateActive, { passive: true });
        updateActive();

        // 目录可能在页面仍为 display:none 时就已构建（所有矩形为 0），此时高亮
        // 会落到最后一项。容器从隐藏变为可见时尺寸会从 0 变为非 0，借此重算。
        pane._nxUpdateOutline = updateActive;
        if (typeof ResizeObserver === 'function') {
            new ResizeObserver(function () { updateActive(); }).observe(scroller);
        }
    }

    function init() {
        // 设置页导航为 #settingsTabs 下的 .settings-nav-item（左侧竖向导航）。
        document.querySelectorAll('#settingsTabs [data-bs-toggle="tab"]').forEach(function (tab) {
            tab.addEventListener('shown.bs.tab', function () {
                var pane = document.querySelector(tab.getAttribute('data-bs-target'));
                buildOutline(pane);
                // 淡入动画结束后再算一次，避免用动画中途的矩形
                setTimeout(function () { if (pane && pane._nxUpdateOutline) pane._nxUpdateOutline(); }, 0);
            });
        });
        var active = document.querySelector('#settingsTabs [data-bs-toggle="tab"].active');
        if (active) buildOutline(document.querySelector(active.getAttribute('data-bs-target')));
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
