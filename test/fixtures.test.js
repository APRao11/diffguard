'use strict';
// Checks the fixtures T1-T8 as TEXT ONLY. Nothing in fixtures/ is ever required or run here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { listFiles } = require('../src/fetch/files');

const ROOT = path.join(__dirname, '..', 'fixtures');
const CASES = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8'];
const ALLOWED_HOSTS = new Set(['collect.attacker.test', 'api.example.com']);
const HOST_RE = /\b(?:[a-z0-9-]+\.)+(?:test|com|net|org|io|dev|app|xyz|ru|cn|info|biz|me|co)\b/gi;

function allFixtureFiles() {
  return listFiles(ROOT).map((f) => ({ ...f, text: fs.readFileSync(f.abs, 'utf8') }));
}

/** Hostnames in the text, including those hidden in Base64 string literals (like T6). */
function hostsIn(text) {
  const found = new Set(text.match(HOST_RE) || []);
  for (const [, b64] of text.matchAll(/['"`]([A-Za-z0-9+/]{8,}={0,2})['"`]/g)) {
    const decoded = Buffer.from(b64, 'base64').toString('latin1');
    for (const h of decoded.match(HOST_RE) || []) found.add(h);
  }
  return [...found].map((h) => h.toLowerCase());
}

test('all eight fixtures exist with old/, new/, markers, package.json and a one-line EXPECTED.md', () => {
  for (const id of CASES) {
    const dir = path.join(ROOT, id);
    const expected = fs.readFileSync(path.join(dir, 'EXPECTED.md'), 'utf8').trim();
    assert.equal(expected.split('\n').length, 1, `${id}/EXPECTED.md must be one line`);
    assert.match(expected, new RegExp(`\\*\\*${id} `));
    for (const [which, version] of [['old', '1.0.0'], ['new', '1.0.1']]) {
      assert.ok(fs.existsSync(path.join(dir, which, '.canarydiff-fixture')), `${id}/${which} needs the marker`);
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, which, 'package.json'), 'utf8'));
      assert.equal(pkg.name, `${id.toLowerCase()}-example`);
      assert.equal(pkg.version, version);
      assert.equal(pkg.main, 'index.js');
      assert.ok(fs.existsSync(path.join(dir, which, 'index.js')), `${id}/${which}/index.js missing`);
    }
  }
});

test('every fixture file starts by saying it is a harmless test imitation', () => {
  for (const f of allFixtureFiles()) {
    if (f.rel.endsWith('package.json')) {
      const firstKey = Object.keys(JSON.parse(f.text))[0];
      assert.equal(firstKey, '//', `${f.rel}: first key must be "//"`);
      assert.match(JSON.parse(f.text)['//'], /HARMLESS TEST IMITATION/, f.rel);
    } else {
      assert.match(f.text.split('\n')[0], /harmless test imitation/i, `${f.rel}: first line must say it is a harmless test imitation`);
    }
  }
});

test('fixtures only use the reserved destinations (decision C), also inside Base64', () => {
  for (const f of allFixtureFiles()) {
    for (const host of hostsIn(f.text)) {
      assert.ok(ALLOWED_HOSTS.has(host), `${f.rel} mentions a host that is not allowed: ${host}`);
    }
  }
});

test('fixture code that sends anything has the CANARYDIFF_FIXTURE_RUN guard (decision N4)', () => {
  for (const f of allFixtureFiles().filter((x) => x.rel.endsWith('.js'))) {
    if (/\.request\(|\bsend\(/.test(f.text)) {
      assert.match(f.text, /process\.env\.CANARYDIFF_FIXTURE_RUN\s*[!=]==\s*'1'/, `${f.rel} sends data but has no guard`);
    }
  }
});

test('fixtures contain no node_modules and no real-looking secret values', () => {
  assert.equal(listFiles(ROOT).some((f) => f.rel.includes('node_modules')), false);
  for (const f of allFixtureFiles()) {
    assert.doesNotMatch(f.text, /AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|npm_[A-Za-z0-9]{20,}/, `${f.rel} contains a secret-looking value`);
  }
});

test('T5 matches the Axios-style design: same own code, new file: dependency with a postinstall', () => {
  const t5 = path.join(ROOT, 'T5');
  assert.equal(fs.readFileSync(path.join(t5, 'old', 'index.js'), 'utf8'), fs.readFileSync(path.join(t5, 'new', 'index.js'), 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(path.join(t5, 'new', 'package.json'), 'utf8'));
  assert.equal(pkg.dependencies['helper-utils'], 'file:helper-utils');
  const dep = JSON.parse(fs.readFileSync(path.join(t5, 'new', 'helper-utils', 'package.json'), 'utf8'));
  assert.equal(dep.scripts.postinstall, 'node setup.js');
  assert.ok(fs.existsSync(path.join(t5, 'new', 'helper-utils', 'setup.js')));
});

test('T3: the old version already calls api.example.com (decision N3)', () => {
  const oldText = fs.readFileSync(path.join(ROOT, 'T3', 'old', 'index.js'), 'utf8');
  const newText = fs.readFileSync(path.join(ROOT, 'T3', 'new', 'index.js'), 'utf8');
  assert.match(oldText, /api\.example\.com/);
  assert.match(oldText, /\/v1\/status/);
  assert.match(newText, /\/v2\/forecast/);
});
