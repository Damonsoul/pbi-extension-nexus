// ==================== FILE: src/dax_cli/gui/js/sync_backup.js ====================
// 设置页「同步与备份」Tab 的前端逻辑。
// 普通脚本（非 module）：ES5 语法 + async/await（ES2017），不引入任何依赖。
// toast(msg) 由 core.js 提供，本文件不重复定义。

var sbInited = false;
var sbRefreshBusy = false;
var sbRefreshAgain = false;

// ---------------------------------------------------------------- 小工具
function sbEl(id) {
    return document.getElementById(id);
}

function sbSetVal(id, prop, val) {
    var el = sbEl(id);
    if (el) { el[prop] = val; }
}

function sbSetBusy(id, busy) {
    var el = sbEl(id);
    if (el) { el.disabled = !!busy; }
}

function sbErr(e) {
    if (e && e.message) { return e.message; }
    if (typeof e === 'string') { return e; }
    try { return JSON.stringify(e); } catch (x) { return String(e); }
}

// 后端统一用 success 键；兼容 ok / msg / message / canceled。
function sbResult(r) {
    if (r === true) { return { canceled: false, ok: true, msg: '' }; }
    if (r === false || r == null) { return { canceled: false, ok: false, msg: 'No response' }; }
    if (typeof r !== 'object') { return { canceled: false, ok: false, msg: String(r) }; }
    var ok = (r.success !== false && r.ok !== false);
    var msg = (r.msg != null) ? r.msg : ((r.message != null) ? r.message : '');
    return { canceled: !!r.canceled, ok: ok, msg: String(msg || '') };
}

// 用 textContent 逐行渲染状态区，避免 XSS。
function sbSetLines(id, lines) {
    var el = sbEl(id);
    if (!el) { return; }
    el.textContent = '';
    lines.forEach(function (txt) {
        var d = document.createElement('div');
        d.textContent = txt;
        el.appendChild(d);
    });
}

function sbFormatSize(n) {
    if (n == null || n === '') { return '—'; }
    var b = Number(n);
    if (isNaN(b)) { return String(n); }
    if (b < 1024) { return b + ' B'; }
    if (b < 1048576) { return (b / 1024).toFixed(1) + ' KB'; }
    if (b < 1073741824) { return (b / 1048576).toFixed(1) + ' MB'; }
    return (b / 1073741824).toFixed(2) + ' GB';
}

function sbKindMap(k) {
    var m = { auto: 'Auto', automatic: 'Auto', restore: 'Restore', pre_restore: 'Restore', manual: 'Manual' };
    return m[k] || (k ? String(k) : 'Manual');
}

function sbKindLabel(k) {
    var m = { folder: 'Local/Network folder', webdav: 'WebDAV', github: 'GitHub Repository' };
    return m[k] || 'Disabled';
}

function sbNoticeText(n) {
    if (n == null) { return ''; }
    if (typeof n === 'string') { return n; }
    if (typeof n === 'object') {
        if (n.msg) { return String(n.msg); }
        if (n.part && n.action) { return String(n.part) + ': ' + String(n.action); }
        try { return JSON.stringify(n); } catch (x) { return ''; }
    }
    return String(n);
}

// 状态里的 target 是脱敏展示值（github 带 github:// 前缀、webdav 可能带 ***@）。
// 回填到表单时做归一化，避免用户直接再点「保存」把展示前缀/掩码写回配置。
function sbTargetForForm(sync) {
    var t = String(sync.target || '');
    if (sync.kind === 'github' && t.indexOf('github://') === 0) {
        t = t.slice('github://'.length);
    }
    if (sync.kind === 'webdav') {
        t = t.replace('://***@', '://');
    }
    return t;
}

// ---------------------------------------------------------------- 通道字段显隐
function sbUpdateSyncFields() {
    var kindEl = sbEl('sb-sync-kind');
    var kind = kindEl ? kindEl.value : '';
    var show = function (id, on) {
        var el = sbEl(id);
        if (el) { el.classList.toggle('d-none', !on); }
    };
    var con = (kind !== '');
    show('sb-row-target', con);
    show('sb-row-username', kind === 'webdav');
    show('sb-row-password', kind === 'webdav');
    show('sb-row-token', kind === 'github');
    show('sb-row-branch', kind === 'github');
    show('sb-row-path', con);

    var labels = { folder: 'Folder path', webdav: 'WebDAV URL', github: 'owner/repo' };
    var placeholders = {
        folder: 'Local or network folder path, e.g. D:\\Backups or \\\\NAS\\share',
        webdav: 'https://dav.example.com/remote.php/dav/files/user/',
        github: 'e.g. username/nexus-backup'
    };
    var hints = {
        '': 'Pick a channel and fill in the connection details; leave secret fields empty to keep the saved value.',
        folder: 'Current channel: local/network folder. Sync writes to the remote file name inside that folder.',
        webdav: 'Current channel: WebDAV. Fill in username and password; leave empty to keep the saved value.',
        github: 'Current channel: GitHub repository. Fill in token and branch; leave empty to keep the saved value.'
    };
    var label = sbEl('sb-label-target');
    var target = sbEl('sb-sync-target');
    var hint = sbEl('sb-sync-target-hint');
    if (label) { label.textContent = labels[kind] || 'Sync target'; }
    if (target) { target.placeholder = placeholders[kind] || 'Pick a sync channel first'; }
    if (hint) { hint.textContent = hints[kind] || hints['']; }
}

// 需要口令的 API：后端返回 need_passphrase 时提示用户重试（最多 3 次）。
async function sbWithPassphrase(call, pass) {
    var tries = 0;
    var r = await call(pass);
    while (r && r.need_passphrase && tries < 3) {
        var p = window.prompt('This backup is encrypted. Enter the passphrase:');
        if (p === null) { return { canceled: true }; }
        pass = p;
        tries++;
        r = await call(pass);
    }
    return r;
}

// ---------------------------------------------------------------- 状态渲染
function sbAppendCell(tr, txt) {
    var td = document.createElement('td');
    td.className = 'small align-middle';
    td.textContent = (txt == null ? '' : String(txt));
    tr.appendChild(td);
}

function sbRenderVersions(versions) {
    var body = sbEl('sb-versions-body');
    if (!body) { return; }
    body.textContent = '';
    if (!versions || !versions.length) {
        var tr0 = document.createElement('tr');
        var td0 = document.createElement('td');
        td0.colSpan = 4;
        td0.className = 'text-center text-secondary small py-3';
        td0.textContent = 'No backups yet';
        tr0.appendChild(td0);
        body.appendChild(tr0);
        return;
    }
    versions.forEach(function (v) {
        var tr = document.createElement('tr');
        var name = (v && v.name != null) ? String(v.name) : '';
        sbAppendCell(tr, (v && v.time != null) ? v.time : '—');
        sbAppendCell(tr, sbKindMap(v && v.kind));
        sbAppendCell(tr, sbFormatSize(v && v.size));
        var td = document.createElement('td');
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-sm btn-outline-primary';
        btn.textContent = 'Restore';
        btn.setAttribute('onclick', 'sbRestore(' + JSON.stringify(name) + ')');
        td.appendChild(btn);
        tr.appendChild(td);
        body.appendChild(tr);
    });
}

function sbRenderStatus(s) {
    var auto = s.auto_backup || {};
    var versions = s.versions || [];
    var undo = s.undo || {};
    var sync = s.sync || {};

    // Auto备份表单
    sbSetVal('sb-auto-enabled', 'checked', !!auto.enabled);
    sbSetVal('sb-auto-hours', 'value', auto.hours != null ? auto.hours : 24);
    sbSetVal('sb-auto-keep', 'value', auto.keep != null ? auto.keep : 7);
    sbSetVal('sb-auto-dir', 'value', auto.dir || '');

    var autoLines = [];
    autoLines.push('Auto backup: ' + (auto.enabled ? 'Enabled' : 'Disabled') +
        ' · every ' + (auto.hours || 24) + ' hours · keep ' + (auto.keep || 7) + ' versions');
    autoLines.push('Versions: ' + (auto.count != null ? auto.count : versions.length) +
        ' · latest: ' + (auto.newest || 'none'));
    var dirText = auto.dir || ((s.data_dir ? s.data_dir + ' / ' : '') + 'auto-backups (default)');
    autoLines.push('Backup directory: ' + dirText +
        ' (' + (auto.inside_data_dir ? 'inside the app data directory' : 'outside the app data directory') + ')');
    autoLines.push('Note: backups inside the app data directory are lost on reinstall or disk failure; prefer another disk or a network location.');
    if (auto.inside_data_dir) { autoLines.push('The current directory is inside the app data directory; see the risk above.'); }
    if (auto.last_error) { autoLines.push('Last error: ' + auto.last_error); }
    sbSetLines('sb-auto-status', autoLines);

    sbRenderVersions(versions);

    var undoBtn = sbEl('sb-undo');
    if (undoBtn) { undoBtn.disabled = !undo.available; }

    // 同步表单：非密钥字段回填；密钥字段只改占位提示，绝不回填真实值
    sbSetVal('sb-sync-kind', 'value', sync.kind || '');
    sbSetVal('sb-sync-target', 'value', sbTargetForForm(sync));
    sbSetVal('sb-sync-branch', 'value', sync.branch || '');
    sbSetVal('sb-sync-path', 'value', sync.path || 'nexus/nexus.nexus-backup');
    sbSetVal('sb-sync-secrets', 'checked', !!sync.include_secrets);
    sbSetVal('sb-sync-conversations', 'checked', !!sync.include_conversations);
    sbSetVal('sb-sync-auto-enabled', 'checked', !!sync.auto_enabled);
    sbSetVal('sb-sync-follow', 'checked', !!sync.follow_server);
    sbSetVal('sb-sync-auto-minutes', 'value', sync.auto_minutes != null ? sync.auto_minutes : 0);

    var pp = sbEl('sb-sync-passphrase');
    if (pp) { pp.placeholder = sync.has_passphrase ? 'Set; leave empty to keep' : 'Passphrase for the backup file (both ends must match)'; }
    var pwd = sbEl('sb-sync-password');
    if (pwd) { pwd.placeholder = sync.has_password ? 'Set; leave empty to keep' : 'Leave empty to keep the saved password'; }
    var tk = sbEl('sb-sync-token');
    if (tk) { tk.placeholder = sync.has_token ? 'Set; leave empty to keep' : 'Leave empty to keep the saved token'; }
    var secretHint = sbEl('sb-sync-secret-hint');
    if (secretHint) {
        secretHint.textContent = 'Passphrase: ' + (sync.has_passphrase ? 'Set' : 'Not set') +
            ' · WebDAV password: ' + (sync.has_password ? 'Set' : 'Not set') +
            ' · GitHub Token: ' + (sync.has_token ? 'Set' : 'Not set') +
            ' (leave empty to keep the saved value; never echoed)';
    }

    var syncLines = [];
    syncLines.push('Status: ' + (sync.configured ? (sync.status || 'Configured') : 'Disabled'));
    if (sync.configured) {
        syncLines.push('Channel: ' + sbKindLabel(sync.kind) + ' · target (masked): ' + (sync.target || 'not set'));
        syncLines.push('Passphrase: ' + (sync.has_passphrase ? 'set' : 'not set') +
            ' · WebDAV password: ' + (sync.has_password ? 'set' : 'not set') +
            ' · GitHub Token: ' + (sync.has_token ? 'set' : 'not set'));
        syncLines.push('Last sync: ' + (sync.last_sync || 'none'));
        syncLines.push('Last result / error: ' + (sync.last_error || 'none'));
        syncLines.push('Sync contents: secrets ' + (sync.include_secrets ? 'on' : 'off') +
            ' · chat history ' + (sync.include_conversations ? 'on' : 'off') +
            ' · auto sync ' + (sync.auto_enabled ? 'on' : 'off') +
            ' · follow remote only ' + (sync.follow_server ? 'yes' : 'no'));
    }
    if (sync.notices && sync.notices.length) {
        syncLines.push('Notes: ' + sync.notices.map(sbNoticeText).join('; '));
    }
    sbSetLines('sb-sync-status', syncLines);

    sbUpdateSyncFields();
}

async function sbRefresh() {
    if (sbRefreshBusy) { sbRefreshAgain = true; return; }
    if (!window.appBridge || !window.appBridge.api) { return; }
    sbRefreshBusy = true;
    try {
        var s = await appBridge.api.sync_backup_status();
        sbRenderStatus(s || {});
    } catch (e) {
        toast('Failed to read sync and backup status: ' + sbErr(e));
    } finally {
        sbRefreshBusy = false;
        if (sbRefreshAgain) { sbRefreshAgain = false; sbRefresh(); }
    }
}

// ---------------------------------------------------------------- Local备份
async function sbExport() {
    var pass = (sbEl('sb-passphrase') || {}).value || '';
    var sec = !!(sbEl('sb-include-secrets') || {}).checked;
    var conv = !!(sbEl('sb-include-conversations') || {}).checked;
    sbSetBusy('sb-export', true);
    try {
        var r = await appBridge.api.backup_export(pass, sec, conv);
        var res = sbResult(r);
        if (res.canceled) { /* 用户取消：不提示 */ }
        else if (res.ok) { toast('Backup exported'); }
        else { toast('Export failed: ' + res.msg); }
    } catch (e) {
        toast('Export failed: ' + sbErr(e));
    } finally {
        sbSetBusy('sb-export', false);
        sbRefresh();
    }
}

async function sbImport() {
    var pass = (sbEl('sb-passphrase') || {}).value || '';
    sbSetBusy('sb-import', true);
    try {
        var r = await sbWithPassphrase(function (p) {
            return appBridge.api.backup_import(null, p);
        }, pass);
        var res = sbResult(r);
        if (res.canceled) { /* 用户取消：不提示 */ }
        else if (r && r.need_passphrase) { toast('Import failed: passphrase required'); }
        else if (res.ok) {
            var parts = (r && r.parts) || [];
            toast('Backup imported: ' + (parts.join('、') || 'Done'));
        } else { toast('Import failed: ' + res.msg); }
    } catch (e) {
        toast('Import failed: ' + sbErr(e));
    } finally {
        sbSetBusy('sb-import', false);
        sbRefresh();
    }
}

async function sbRestore(name) {
    if (!await nexusConfirm('Restore backup「' + name + '」?\nA snapshot is created before restoring; afterwards you can use -restore snapshot to undo「Undo last restore」')) {
        return;
    }
    var pass = (sbEl('sb-passphrase') || {}).value || '';
    try {
        var r = await sbWithPassphrase(function (p) {
            return appBridge.api.backup_restore(name, p);
        }, pass);
        var res = sbResult(r);
        if (res.canceled) { /* 用户取消：不提示 */ }
        else if (r && r.need_passphrase) { toast('Restore failed: passphrase required'); }
        else if (res.ok) { toast('Backup restored: ' + name); }
        else { toast('Restore failed: ' + res.msg); }
    } catch (e) {
        toast('Restore failed: ' + sbErr(e));
    } finally {
        sbRefresh();
    }
}

async function sbUndo() {
    if (!await nexusConfirm('Undo the last restore? This reverts to the pre-restore state.')) { return; }
    sbSetBusy('sb-undo', true);
    try {
        var r = await appBridge.api.backup_undo();
        var res = sbResult(r);
        toast(res.ok ? 'Last restore undone' : ('Undo failed: ' + res.msg));
    } catch (e) {
        toast('Undo failed: ' + sbErr(e));
    } finally {
        sbSetBusy('sb-undo', false);
        sbRefresh();
    }
}

// ---------------------------------------------------------------- Auto备份
async function sbSaveAuto() {
    var enabled = !!(sbEl('sb-auto-enabled') || {}).checked;
    var hours = parseInt((sbEl('sb-auto-hours') || {}).value, 10);
    var keep = parseInt((sbEl('sb-auto-keep') || {}).value, 10);
    var dir = (sbEl('sb-auto-dir') || {}).value || '';
    if (isNaN(hours)) { hours = 24; }
    if (isNaN(keep)) { keep = 7; }
    sbSetBusy('sb-auto-save', true);
    try {
        var r = await appBridge.api.backup_auto_config(enabled, hours, keep, dir);
        var res = sbResult(r);
        toast(res.ok ? 'Auto-backup settings saved' : ('Save failed: ' + res.msg));
    } catch (e) {
        toast('Save failed: ' + sbErr(e));
    } finally {
        sbSetBusy('sb-auto-save', false);
        sbRefresh();
    }
}

async function sbBackupNow() {
    sbSetBusy('sb-backup-now', true);
    try {
        var r = await appBridge.api.backup_now();
        var res = sbResult(r);
        toast(res.ok ? 'Backup created' : ('Backup failed: ' + res.msg));
    } catch (e) {
        toast('Backup failed: ' + sbErr(e));
    } finally {
        sbSetBusy('sb-backup-now', false);
        sbRefresh();
    }
}

// ---------------------------------------------------------------- 多设备同步
async function sbSaveSync() {
    var kind = (sbEl('sb-sync-kind') || {}).value || '';
    var target = (sbEl('sb-sync-target') || {}).value || '';
    var username = (sbEl('sb-sync-username') || {}).value || '';
    var password = (sbEl('sb-sync-password') || {}).value || '';
    var token = (sbEl('sb-sync-token') || {}).value || '';
    var branch = (sbEl('sb-sync-branch') || {}).value || '';
    var path = (sbEl('sb-sync-path') || {}).value || '';
    var passphrase = (sbEl('sb-sync-passphrase') || {}).value || '';
    var includeSecrets = !!(sbEl('sb-sync-secrets') || {}).checked;
    var includeConversations = !!(sbEl('sb-sync-conversations') || {}).checked;
    var autoEnabled = !!(sbEl('sb-sync-auto-enabled') || {}).checked;
    var autoMinutes = parseInt((sbEl('sb-sync-auto-minutes') || {}).value, 10);
    var followServer = !!(sbEl('sb-sync-follow') || {}).checked;
    if (isNaN(autoMinutes)) { autoMinutes = 0; }
    sbSetBusy('sb-sync-save', true);
    try {
        var r = await appBridge.api.sync_configure(
            kind, target, username, password, token, branch, path,
            passphrase, includeSecrets, includeConversations, autoEnabled, autoMinutes, followServer
        );
        var res = sbResult(r);
        toast(res.ok ? 'Sync settings saved' : ('Save failed: ' + res.msg));
    } catch (e) {
        toast('Save failed: ' + sbErr(e));
    } finally {
        sbSetBusy('sb-sync-save', false);
        sbRefresh();
    }
}

async function sbSyncNow() {
    var pass = (sbEl('sb-sync-passphrase') || {}).value || '';
    sbSetBusy('sb-sync-now', true);
    try {
        var r = await appBridge.api.sync_now(pass);
        var res = sbResult(r);
        var parts = [];
        if (r && r.action) { parts.push('Action: ' + r.action); }
        if (r && r.notices) {
            var notices = Array.isArray(r.notices) ? r.notices : [r.notices];
            notices.forEach(function (n) {
                var t = sbNoticeText(n);
                if (t) { parts.push(t); }
            });
        }
        if (r && r.msg) { parts.push(String(r.msg)); }
        var body = parts.length ? parts.join('；') : (res.ok ? 'Sync completed' : 'Sync failed');
        toast((res.ok ? '' : 'Sync failed: ') + body);
    } catch (e) {
        toast('Sync failed: ' + sbErr(e));
    } finally {
        sbSetBusy('sb-sync-now', false);
        sbRefresh();
    }
}

async function sbUpload() {
    if (!await nexusConfirm('Overwrite the remote with this machine’s config? Remote content will be replaced.')) { return; }
    var pass = (sbEl('sb-sync-passphrase') || {}).value || '';
    sbSetBusy('sb-sync-upload', true);
    try {
        var r = await appBridge.api.sync_upload(pass);
        var res = sbResult(r);
        toast(res.ok ? ((r && r.msg) || 'Remote overwritten with local data') : ('Upload failed: ' + res.msg));
    } catch (e) {
        toast('Upload failed: ' + sbErr(e));
    } finally {
        sbSetBusy('sb-sync-upload', false);
        sbRefresh();
    }
}

async function sbResetState() {
    if (!await nexusConfirm('Clear sync state? (This does not delete local config or remote files)')) { return; }
    sbSetBusy('sb-sync-reset', true);
    try {
        var r = await appBridge.api.sync_reset_state();
        var res = sbResult(r);
        toast(res.ok ? ((r && r.msg) || 'Sync state cleared') : ('Clear failed: ' + res.msg));
    } catch (e) {
        toast('Clear failed: ' + sbErr(e));
    } finally {
        sbSetBusy('sb-sync-reset', false);
        sbRefresh();
    }
}

// ---------------------------------------------------------------- 初始化
function initSyncBackup() {
    if (sbInited) { return; }
    if (!sbEl('tab-sync')) { return; }
    sbInited = true;

    var bind = function (id, fn) {
        var el = sbEl(id);
        if (el) { el.addEventListener('click', fn); }
    };
    bind('sb-export', sbExport);
    bind('sb-import', sbImport);
    bind('sb-backup-now', sbBackupNow);
    bind('sb-auto-save', sbSaveAuto);
    bind('sb-undo', sbUndo);
    bind('sb-sync-save', sbSaveSync);
    bind('sb-sync-now', sbSyncNow);
    bind('sb-sync-upload', sbUpload);
    bind('sb-sync-reset', sbResetState);

    var kindEl = sbEl('sb-sync-kind');
    if (kindEl) { kindEl.addEventListener('change', sbUpdateSyncFields); }

    // tab 显示 / 点击时刷新状态
    var tabBtn = sbEl('tab-sync-tab');
    if (tabBtn) { tabBtn.addEventListener('click', sbRefresh); }
    document.addEventListener('shown.bs.tab', function (e) {
        if (e && e.target && e.target.id === 'tab-sync-tab') { sbRefresh(); }
    });
    // 若上次停留在同步 Tab，appBridge 就绪后补一次刷新
    window.addEventListener('appBridgeready', function () {
        var btn = sbEl('tab-sync-tab');
        if (btn && btn.classList.contains('active')) { sbRefresh(); }
    });

    // 契约默认值兜底：状态尚未读取时也保持正确初值
    var autoOn = sbEl('sb-auto-enabled');
    if (autoOn) { autoOn.checked = true; }
    var undoBtn0 = sbEl('sb-undo');
    if (undoBtn0) { undoBtn0.disabled = true; }
    var pathEl = sbEl('sb-sync-path');
    if (pathEl && !pathEl.value) { pathEl.value = 'nexus/nexus.nexus-backup'; }

    sbUpdateSyncFields();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSyncBackup);
} else {
    initSyncBackup();
}

// 显式挂到 window，保证内联 onclick 与混淆后仍可全局调用
window.initSyncBackup = initSyncBackup;
window.sbRefresh = sbRefresh;
window.sbExport = sbExport;
window.sbImport = sbImport;
window.sbRestore = sbRestore;
window.sbUndo = sbUndo;
window.sbSaveAuto = sbSaveAuto;
window.sbBackupNow = sbBackupNow;
window.sbSaveSync = sbSaveSync;
window.sbSyncNow = sbSyncNow;
window.sbUpload = sbUpload;
window.sbResetState = sbResetState;
