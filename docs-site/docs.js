// Docs page table of contents: scroll-spy highlighting + smooth anchor scrolling.
// External file so the CSP meta (script-src 'self') stays intact.
// TOC link labels carry data-i18n and are translated by i18n.js apply();
// this script only manages the active state and scrolling.
(function () {
  function boot() {
    if (!document.body || document.body.dataset.page !== 'docs') return;
    var toc = document.querySelector('.docs-toc');
    var nav = toc && toc.querySelector('.toc-nav');
    if (!toc || !nav) return;
    var links = Array.prototype.slice.call(nav.querySelectorAll('.toc-link'));
    var sections = links.map(function (a) {
      return document.getElementById(a.getAttribute('href').slice(1));
    }).filter(Boolean);
    if (!sections.length) return;

    var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    var narrowMedia = window.matchMedia('(max-width: 999px)');
    var toggle = document.getElementById('toc-toggle');
    var scrim = document.getElementById('toc-scrim');
    var currentLabel = document.getElementById('toc-current');
    var activeId = null;

    // Landing offset for anchors = the sections' scroll-margin-top (sticky nav,
    // plus the contents toggle on narrow screens). Read from CSS so both stay in sync.
    function offset() {
      var m = parseFloat(getComputedStyle(sections[0]).scrollMarginTop);
      return (isNaN(m) ? 80 : m) + 1;
    }

    // The contents panel is vertical on narrow screens; keep the active entry in view.
    function keepInView(a) {
      if (!a) return;
      var nr = nav.getBoundingClientRect();
      var ar = a.getBoundingClientRect();
      if (nav.scrollHeight > nav.clientHeight && nr.height) {
        if (ar.top < nr.top + 8) nav.scrollTop -= nr.top + 8 - ar.top;
        else if (ar.bottom > nr.bottom - 8) nav.scrollTop += ar.bottom - (nr.bottom - 8);
      }
      if (nav.scrollWidth > nav.clientWidth && nr.width) {
        if (ar.left < nr.left + 8) nav.scrollLeft -= nr.left + 8 - ar.left;
        else if (ar.right > nr.right - 8) nav.scrollLeft += ar.right - (nr.right - 8);
      }
    }

    function activeLink() {
      return links.filter(function (a) { return a.getAttribute('href') === '#' + activeId; })[0];
    }

    function label() {
      if (!toggle) return;
      var open = toc.classList.contains('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      var i18n = window.NexusPagesI18n;
      toggle.setAttribute('aria-label', i18n ? i18n.t(open ? 'doc.toc.close' : 'doc.toc.open') : (open ? 'Close contents' : 'Open contents'));
      if (currentLabel) {
        var a = activeLink();
        currentLabel.textContent = a ? a.textContent : '';
      }
    }

    function setOpen(on) {
      var open = !!(on && narrowMedia.matches);
      toc.classList.toggle('open', open);
      label();
      if (open) keepInView(activeLink());
    }

    function setActive(id) {
      if (id === activeId) return;
      activeId = id;
      links.forEach(function (a) {
        var on = a.getAttribute('href') === '#' + id;
        a.classList.toggle('active', on);
        if (on) {
          a.setAttribute('aria-current', 'true');
          keepInView(a);
        } else {
          a.removeAttribute('aria-current');
        }
      });
      label();
    }

    function spy() {
      var off = offset();
      var current = sections[0].id;
      for (var i = 0; i < sections.length; i++) {
        if (sections[i].getBoundingClientRect().top <= off) current = sections[i].id;
        else break;
      }
      // At the very bottom the last section may never reach the offset line.
      var y = window.scrollY || document.documentElement.scrollTop;
      if (window.innerHeight + y >= document.documentElement.scrollHeight - 2) {
        current = sections[sections.length - 1].id;
      }
      setActive(current);
    }

    var ticking = false;
    function run() {
      if (!ticking) return;
      ticking = false;
      spy();
    }
    function onScroll() {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(run);
      // rAF can be suspended in occluded/background views; the timer keeps the spy live.
      setTimeout(run, 120);
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', function () {
      if (!narrowMedia.matches) setOpen(false);
      onScroll();
    });
    window.addEventListener('hashchange', onScroll);
    document.addEventListener('visibilitychange', onScroll);
    // Language toggle reflows headings; re-check which section is at the top.
    document.addEventListener('nexus-langchange', function () {
      label();
      onScroll();
    });
    if (toggle) toggle.addEventListener('click', function () { setOpen(!toc.classList.contains('open')); });
    if (scrim) scrim.addEventListener('click', function () { setOpen(false); });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && toc.classList.contains('open')) { setOpen(false); if (toggle) toggle.focus(); }
    });

    links.forEach(function (a) {
      a.addEventListener('click', function (ev) {
        var id = a.getAttribute('href').slice(1);
        var target = document.getElementById(id);
        if (!target) return;
        ev.preventDefault();
        setOpen(false);
        var y = window.scrollY || document.documentElement.scrollTop;
        var top = target.getBoundingClientRect().top + y - (offset() - 1);
        window.scrollTo({ top: Math.max(0, top), behavior: reduceMotion.matches ? 'auto' : 'smooth' });
        if (window.history && history.replaceState) history.replaceState(null, '', '#' + id);
        setActive(id);
      });
    });

    setOpen(false);
    spy();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();