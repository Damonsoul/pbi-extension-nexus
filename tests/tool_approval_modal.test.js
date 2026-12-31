/* 写操作审批弹窗回归测试
 *
 * 缺陷：用户点 X / Esc / 点遮罩关掉审批弹窗时不会走按钮，前端不给后端任何回执，
 * Rust 侧 ToolApprovalGate 只能等满 300 秒超时，聊天看起来卡死。
 * 修复：hidden.bs.modal 时若当前请求还没被按钮提交，补发一次拒绝（false）。
 *
 * 运行：node --test tests/tool_approval_modal.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const chat = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'chat.js'), 'utf8').replace(/\r\n/g, '\n');

function approvalCode() {
  const start = chat.indexOf('let pendingApprovalQueue = [];');
  const fnStart = chat.indexOf('async function submitToolApproval(', start);
  assert.ok(start >= 0 && fnStart > start, 'chat.js 必须包含审批弹窗相关代码');
  const end = chat.indexOf('\n}\n', fnStart);
  assert.ok(end > fnStart, 'submitToolApproval 函数体必须完整');
  const prelude =
    'let toolApprovalModalInstance = null;\n' +
    'let currentPendingTool = "";\n' +
    'let currentApprovalRequestId = "";\n';
  return prelude + chat.slice(start, end + 3);
}

function makeHarness({ syncHide = false } = {}) {
  const calls = [];
  const els = {};
  function el(id) {
    if (!els[id]) {
      const listeners = {};
      els[id] = {
        id,
        textContent: '',
        style: {},
        checked: false,
        classList: {
          _s: new Set(),
          contains(c) { return this._s.has(c); },
          add(c) { this._s.add(c); },
          remove(c) { this._s.delete(c); },
          toggle(c, on) { if (on) this._s.add(c); else this._s.delete(c); },
        },
        addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
        _fire(ev) { (listeners[ev] || []).forEach((fn) => fn()); },
      };
    }
    return els[id];
  }
  const document = { getElementById: el };
  class Modal {
    constructor(node) { this.node = node; }
    show() { this.node.classList.add('show'); }
    hide() {
      this.node.classList.remove('show');
      if (syncHide) this.node._fire('hidden.bs.modal');
    }
    static getInstance() { return null; }
  }
  const bootstrap = { Modal, Offcanvas: { getInstance() { return null; } } };
  const appBridge = {
    api: {
      submit_tool_approval(decision, remember, toolName, requestId) {
        calls.push([decision, remember, toolName, requestId]);
        return Promise.resolve({ success: true });
      },
    },
  };
  const decodeBase64UTF8 = (s) => s;
  const factory = new Function(
    'document',
    'bootstrap',
    'appBridge',
    'decodeBase64UTF8',
    approvalCode() +
      '\nreturn { showToolApprovalModal, hideToolApprovalModal, submitToolApproval, _state: () => ({ currentApprovalRequestId, approvalSubmitting }) };'
  );
  const api = factory(document, bootstrap, appBridge, decodeBase64UTF8);
  return { api, calls, el };
}

test('点 X / Esc / 遮罩关掉弹窗时补发一次拒绝，聊天不再卡到超时', () => {
  const h = makeHarness();
  h.api.showToolApprovalModal('update_measure', 'e30=', '', 'req-1');
  h.el('toolApprovalModal')._fire('hidden.bs.modal');
  assert.deepStrictEqual(h.calls, [[false, false, 'update_measure', 'req-1']]);
  assert.strictEqual(h.api._state().currentApprovalRequestId, '');
});

test('点击允许只回执一次，不会被当成关闭再补拒绝（同步 hidden）', async () => {
  const h = makeHarness({ syncHide: true });
  h.api.showToolApprovalModal('update_measure', 'e30=', '', 'req-2');
  await h.api.submitToolApproval(true);
  assert.deepStrictEqual(h.calls, [[true, false, 'update_measure', 'req-2']]);
});

test('点击拒绝后异步 hidden 事件不会重复回执', async () => {
  const h = makeHarness();
  h.api.showToolApprovalModal('update_measure', 'e30=', '', 'req-3');
  await h.api.submitToolApproval(false);
  h.el('toolApprovalModal')._fire('hidden.bs.modal');
  assert.deepStrictEqual(h.calls, [[false, false, 'update_measure', 'req-3']]);
});

test('关闭后排队中的下一个审批继续弹出，且只拒绝被关掉的那一个', () => {
  const h = makeHarness();
  h.api.showToolApprovalModal('toolA', 'e30=', '', 'req-a');
  h.api.showToolApprovalModal('toolB', 'e30=', '', 'req-b');
  h.el('toolApprovalModal')._fire('hidden.bs.modal');
  assert.deepStrictEqual(h.calls, [[false, false, 'toolA', 'req-a']]);
  assert.strictEqual(h.el('tool-approval-name').textContent, 'toolB');
  assert.strictEqual(h.api._state().currentApprovalRequestId, 'req-b');
});
