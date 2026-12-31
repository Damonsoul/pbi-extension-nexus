// Renders the bilingual release history from NexusPagesI18n.RICH.
// External file so the CSP meta (script-src 'self') stays intact.
(function () {
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (ch) {
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch];
    });
  }
  function renderRich() {
    var root = document.getElementById('rich-root');
    if (!root || !window.NexusPagesI18n) return;
    var lang = NexusPagesI18n.currentLang();
    var rich = NexusPagesI18n.RICH || {};
    root.innerHTML = Object.keys(rich).sort(function (a, b) { return Number(b) - Number(a); }).map(function (key) {
      var item = rich[key][lang] || rich[key].zh;
      return '<article class="article" id="release-' + key + '">' +
        '<div class="release-tag">' + escapeHtml(item.tag) + '</div>' +
        '<h2>' + escapeHtml(item.title) + '</h2>' +
        (item.date ? '<p class="release-date">' + escapeHtml(item.date) + '</p>' : '') +
        '<p class="lead">' + escapeHtml(item.lead) + '</p>' +
        '<ul>' + item.bullets.map(function (bullet) { return '<li>' + escapeHtml(bullet) + '</li>'; }).join('') + '</ul>' +
        '<div class="release-actions"><a href="' + escapeHtml(item.link.href) + '">' + escapeHtml(item.link.label) + '</a><a href="index.html#download">' + escapeHtml(item.download.label) + '</a></div>' +
        '</article>';
    }).join('');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderRich);
  else renderRich();
  document.addEventListener('nexus-langchange', renderRich);
})();