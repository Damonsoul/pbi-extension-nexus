const test = require('node:test');
const fs = require('fs');
const assert = require('node:assert');

test('startup auto connects to first running PBI instance', () => {
  const src = fs.readFileSync('frontend/js/core.js', 'utf8');
  const head = src.slice(
    src.indexOf("window.addEventListener('appBridgeready'"),
    src.indexOf('loadSettings();'),
  );
  // 自检与端口扫描并行：两者都先发起，再由 Promise.all 汇合，不能 await 串行。
  assert.match(head, /dotnet_status/);
  assert.match(head, /const runtimeReady = /);
  assert.match(head, /const portsReady = scanPorts\(true\)/);
  assert.match(head, /await Promise\.all\(\[runtimeReady, portsReady\]\)/);
  assert.doesNotMatch(head, /await scanPorts\(true\)/);
  const startIdx = head.indexOf('const portsReady');
  const awaitIdx = head.indexOf('await Promise.all');
  assert.ok(startIdx >= 0 && awaitIdx > startIdx, '扫描必须在 Promise.all 之前发起');
  const body = src.slice(src.indexOf('async function scanPorts'));
  assert.match(body, /isAutoInit && instances\.length > 0/);
  assert.match(body, /s\.value = String\(instances\[0\]\.port\)/);
  assert.match(body, /connectPBI\(\)/);
  // 自动连不再固定空等 100ms。
  assert.doesNotMatch(body, /setTimeout\(\(\) => connectPBI\(\), 100\)/);
});

test('startup checks .NET runtime and warns when unavailable', () => {
  const core = fs.readFileSync('frontend/js/core.js', 'utf8');
  assert.match(core, /appBridgeready[\s\S]{0,400}dotnet_status/);
  assert.match(core, /runtime\.available === false/);
  const bridge = fs.readFileSync('frontend/bridge.js', 'utf8');
  assert.match(bridge, /async function dotnet_status/);
  assert.match(bridge, /dotnet_status, scan_ports, connect_pbi/);
});
