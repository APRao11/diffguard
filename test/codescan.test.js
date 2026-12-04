'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scanCode, scanPackage, diffCode } = require('../src/static/codescan');

const FIX = path.join(__dirname, '..', 'fixtures');
const diffFixture = (id) => diffCode(scanPackage(path.join(FIX, id, 'old')), scanPackage(path.join(FIX, id, 'new')), { oldVersion: '1.0.0' });
const rules = (findings) => findings.map((f) => f.details.rule);

test('T1: ordinary update gives no code hints', () => {
  const r = diffFixture('T1');
  assert.deepEqual(r.findings, []);
  assert.deepEqual(r.ownCode.filesModified, ['index.js']);
});

test('T2: only the new environment read is hinted', () => {
  assert.deepEqual(rules(diffFixture('T2').findings), ['secret:process.env']);
});

test('T4: new install.js reads secrets and sends network traffic (all yellow hints)', () => {
  const r = diffFixture('T4');
  assert.ok(r.findings.length > 0);
  assert.ok(r.findings.every((f) => f.level === 'yellow' && f.layer === 'code' && f.kind === 'code-hint'));
  assert.ok(rules(r.findings).includes('network:call:https.request'));
  assert.ok(rules(r.findings).includes('combined:source+exit'));
  assert.ok(r.findings.every((f) => f.title.startsWith('install.js (new file):')));
  assert.deepEqual(r.ownCode.filesAdded, ['install.js']);
});

test('T5: own code unchanged, so no code hints (the dependency is not part of the own code)', () => {
  const r = diffFixture('T5');
  assert.deepEqual(r.findings, []);
  assert.equal(r.ownCode.changed, false);
});

test('T6: hidden code gives hints, but the hidden fetch is NOT recognised (code scan is weak)', () => {
  const found = rules(diffFixture('T6').findings);
  assert.ok(found.includes('hidden:base64-decode'));
  assert.ok(found.includes('hidden:computed-global'));
  assert.ok(found.includes('secret:process.env'));
  assert.equal(found.some((r) => r.startsWith('network:')), false);
});

test('T7 and T8: secret source plus network exit in the same file', () => {
  for (const id of ['T7', 'T8']) assert.ok(rules(diffFixture(id).findings).includes('combined:source+exit'), id);
  assert.ok(rules(diffFixture('T7').findings).includes('hidden:encode'));
});

test('recognises the rule categories of brief §10.3', () => {
  const { counts } = scanCode(`
    const { exec } = require('child_process');
    const os = require('os');
    const vm = require('node:vm');
    const fs = require('fs');
    exec('whoami');
    fs.readFileSync(require('path').join(os.homedir(), '.ssh/id_rsa'));
    os.userInfo();
    require('https').request({});
    const n = 'x'; require(n);
    eval('1'); new Function('return 1'); vm.runInNewContext('1');
    atob('aGk='); Buffer.from('aGk=', 'base64'); Buffer.from('6869', 'hex'); 'hi'.toString('hex');
    fetch('https://api.example.com'); new WebSocket('wss://api.example.com');
    const k = '${'A'.repeat(130)}';
  `);
  for (const key of ['command:module', 'command:call:exec', 'secret:os.homedir', 'secret:os.userInfo', 'secret:sensitive-path',
    'network:module:https', 'network:call:https.request', 'hidden:dynamic-require', 'hidden:eval', 'hidden:function-constructor',
    'hidden:vm', 'hidden:base64-decode', 'hidden:hex-decode', 'hidden:encode', 'network:fetch', 'network:websocket', 'hidden:long-encoded-string']) {
    assert.ok(counts[key] >= 1, `expected rule ${key}`);
  }
});

test('ES modules: import bindings, import() and HTTP client libraries', () => {
  const { counts } = scanCode(`
    import https from 'node:https';
    import { request } from 'http';
    import axios from 'axios';
    https.get('https://api.example.com');
    request({ host: 'api.example.com' });
    axios.post('https://api.example.com', {});
    const dns = await import('dns');
  `, 'x.mjs');
  assert.equal(counts['network:call:https.get'], 1);
  assert.equal(counts['network:call:http.request'], 1);
  assert.equal(counts['network:call:axios.post'], 1);
  assert.equal(counts['network:module:dns'], 1);
});

test('reports only new or increased uses, with old → new counts', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-scan-'));
  for (const [v, body] of [['a', 'process.env.A; fetch("https://api.example.com");'], ['b', 'process.env.A; process.env.B; fetch("https://api.example.com");']]) {
    fs.mkdirSync(path.join(tmp, v));
    fs.writeFileSync(path.join(tmp, v, 'index.js'), body);
  }
  const r = diffCode(scanPackage(path.join(tmp, 'a')), scanPackage(path.join(tmp, 'b')), { oldVersion: '1.0.0' });
  assert.deepEqual(rules(r.findings), ['secret:process.env']);
  assert.equal(r.findings[0].title, 'index.js: reads environment variables (process.env), 1 → 2');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('files that cannot be parsed are recorded, not fatal; scanning never runs the code', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-scan-'));
  const marker = path.join(tmp, 'SHOULD_NOT_EXIST');
  fs.writeFileSync(path.join(tmp, 'bad.js'), 'const x: number = 1;');
  fs.writeFileSync(path.join(tmp, 'good.js'), `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x'); process.exit(3);`);
  const scan = scanPackage(tmp);
  assert.equal(scan.parseErrors.length, 1);
  assert.equal(scan.parseErrors[0].file, 'bad.js');
  assert.equal(fs.existsSync(marker), false, 'the scanned code must never be executed');
  fs.rmSync(tmp, { recursive: true, force: true });
});
