const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

test('Pages download section keeps local primary links and explicit GitHub backups', () => {
  const html = read('docs-site/index.html');
  // Pages-hosted fixed-name installers are the primary path for users whose
  // GitHub access is unreliable; GitHub Release links are explicit backups.
  assert.match(html, /href="nexus-installer-latest\.exe"/);
  assert.match(html, /href="nexus-installer-lite-latest\.exe"/);
  assert.match(html, /id="download-github-full"/);
  assert.match(html, /id="download-github-lite"/);
  assert.match(html, /releases\/latest\/download\/nexus-installer-latest\.exe/);
  assert.match(html, /releases\/latest\/download\/nexus-installer-lite-latest\.exe/);
  assert.match(html, /SHA256SUMS\.txt/);
  assert.match(html, /nexus-installer-latest\.sha256\.txt/);
  assert.match(html, /GitHub 备用链接|explicit GitHub backup/i);
  assert.match(html, /data-i18n="dl\.cn\.note"/);
  assert.match(html, /id="download-mirror-row"[^>]*hidden/);
});

test('Pages assets and scripts are local, with CSP-safe script loading', () => {
  const html = read('docs-site/index.html');
  const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(scripts, ['download-config.js', 'downloads.js', 'i18n.js']);
  assert.doesNotMatch(html, /<script[^>]+src="https?:\/\//i);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i);
  assert.doesNotMatch(read('docs-site/site.css'), /@(import|font-face)|fonts\.googleapis|jsdelivr|unpkg/i);
});

test('Optional mirror configuration is empty by default and Pages fetches checksum assets', () => {
  const config = read('docs-site/download-config.js');
  assert.match(config, /mirrorBaseUrl:\s*["']{2}/);
  assert.match(read('docs-site/downloads.js'), /never fall back to it[\s\S]*automatically/i);
  const pages = read('.github/workflows/pages.yml');
  assert.match(pages, /nexus-installer-latest\.sha256\.txt/);
  assert.match(pages, /SHA256SUMS\.txt/);
});

test('New download helper i18n keys are registered in both languages', () => {
  const i18n = read('docs-site/i18n.js');
  ['dl.source.pages', 'dl.source.github', 'dl.source.checksum', 'dl.source.mirror',
   'dl.copy', 'dl.copy.ok', 'dl.copy.fail', 'dl.cn.note'].forEach((key) => {
    assert.match(i18n, new RegExp("pair\\('" + key.replace(/\./g, '\\.') + "',\\s*'[^']+',\\s*'[^']+'\\)"));
  });
});
