const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
const INDEX = read('frontend', 'index.html');
const BRIDGE = read('frontend', 'bridge.js');
const BACKUP = read('frontend', 'js', 'sync_backup.js');
const HTML_WORKSPACE = read('frontend', 'js', 'html_workspace.js');
const MODEL = read('frontend', 'js', 'model_funcs.js');
const I18N = read('frontend', 'nexus-i18n.js');
const STYLE = read('frontend', 'css', 'style.css');

 test('About exposes only the confirmed Afdian destination', () => {
  assert.match(INDEX, /href="https:\/\/afdian\.com\/a\/pbi-nexus"/);
  assert.doesNotMatch(INDEX, /github[.]com\/sponsors/i);
  assert.match(INDEX, /data-i18n="Support Nexus"/);
  assert.match(INDEX, /wechat_support_qr\.png/);
  assert.match(INDEX, /alipay_qr\.png/);
  assert.match(INDEX, /mailto:[^"]+@[^"]+/);
  assert.match(I18N, /'WeChat Pay':/);
  assert.match(I18N, /'Alipay':/);
  assert.match(I18N, /'Author email':/);
  assert.doesNotMatch(INDEX, /buymeacoffee|ko-fi/i);
});

test('backup export forwards the conversation inclusion flag', () => {
  assert.match(BRIDGE, /async function backup_export\(passphrase, include_secrets, include_conversations\)/);
  assert.match(BRIDGE, /include_conversations:\s*!!include_conversations/);
});

test('HTML editor warns before preview and save without claiming a snapshot', () => {
  assert.match(INDEX, /id="nexus-html-preview-notice"/);
  assert.match(INDEX, /Preview may differ from actual Power BI rendering/);
  assert.match(HTML_WORKSPACE, /nexus-html-preview-notice/);
  assert.match(MODEL, /No measure snapshot is created automatically/);
  assert.match(MODEL, /await nexusConfirm/);
});

test('sync and backup dynamic status text goes through i18n helper', () => {
  assert.match(BACKUP, /function sbT\(text\)/);
  for (const phrase of ['Sync completed', 'Sync failed', 'Upload failed', 'Clear failed']) {
    assert.match(BACKUP, new RegExp(`sbT\\(['"]${phrase.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}['"]\\)`));
  }
  assert.match(I18N, /'Sync completed':/);
  assert.match(I18N, /'Preview may differ from actual Power BI rendering/);
});

test('utility pages use shared selectors and tokens', () => {
  assert.match(STYLE, /#tab-tools \.btn/);
  assert.match(STYLE, /#page-store \.btn/);
  assert.match(STYLE, /#page-help \.btn/);
  assert.match(STYLE, /#page-cloud \.btn/);
  assert.match(STYLE, /#tab-html \.form-control/);
  assert.doesNotMatch(STYLE, /#page-html-editor/);
});

test('automatic backup config accepts canonical directory and legacy dir', () => {
  const scheduler = read('src', 'scheduler.rs');
  assert.match(scheduler, /v\.get\("directory"\)\s*\.or_else\(\|\| v\.get\("dir"\)\)/s);
  assert.match(scheduler, /nexus-backup"\)\.join\("auto-backups"\)/);
});
