const test = require('node:test');
const fs = require('fs');
const assert = require('node:assert');

test('startup auto connects to first running PBI instance', () => {
  const src = fs.readFileSync('frontend/js/core.js', 'utf8');
  // .NET 提示逻辑加入后，中间代码变长，窗口放宽（仍要求在同一事件回调内）。
  assert.match(src, /appBridgeready[\s\S]{0,1200}await scanPorts\(true\)/);
  const body = src.slice(src.indexOf('async function scanPorts'));
  assert.match(body, /isAutoInit && instances\.length > 0/);
  assert.match(body, /s\.value = String\(instances\[0\]\.port\)/);
  assert.match(body, /connectPBI\(\)/);
});

test('startup checks .NET runtime and warns when unavailable', () => {
  const core = fs.readFileSync('frontend/js/core.js', 'utf8');
  assert.match(core, /appBridgeready[\s\S]{0,400}dotnet_status/);
  assert.match(core, /runtime\.available === false/);
  const bridge = fs.readFileSync('frontend/bridge.js', 'utf8');
  assert.match(bridge, /async function dotnet_status/);
  assert.match(bridge, /dotnet_status, scan_ports, connect_pbi/);
});
