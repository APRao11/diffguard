'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { diffMetadata } = require('../src/static/metadata');
const { describeLocal } = require('../src/fetch/local');

const FIX = path.join(__dirname, '..', 'fixtures');
const fixture = (id) => [describeLocal(path.join(FIX, id, 'old')), describeLocal(path.join(FIX, id, 'new'))];
const kinds = (findings) => findings.map((f) => `${f.level}:${f.kind}`).sort();

function tmpPackage(root, name, manifest, files = {}) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo', ...manifest }));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  return describeLocal(dir);
}

test('T1, T2, T3, T6, T7, T8: no metadata findings', async () => {
  for (const id of ['T1', 'T2', 'T3', 'T6', 'T7', 'T8']) {
    assert.deepEqual(await diffMetadata(...fixture(id)), [], id);
  }
});

test('T4: new postinstall script is a yellow hint', async () => {
  const findings = await diffMetadata(...fixture('T4'));
  assert.deepEqual(kinds(findings), ['yellow:new-install-script']);
  assert.equal(findings[0].title, 'New install script (postinstall): node install.js');
  assert.equal(findings[0].layer, 'metadata');
});

test('T5: shows the new file: dependency and its install script (Axios-style)', async () => {
  const findings = await diffMetadata(...fixture('T5'));
  assert.deepEqual(kinds(findings), ['white:new-dependency', 'yellow:dependency-install-script']);
  assert.equal(findings[0].title, 'New dependency: helper-utils@1.0.0');
  assert.equal(findings[1].title, 'New install script in dependency helper-utils: node setup.js');
  assert.equal(findings[1].causedBy, 'helper-utils');
  assert.equal(findings[1].details.command, 'node setup.js');
});

test('dependency version change and changed install script', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-meta-'));
  const a = tmpPackage(tmp, 'a', { version: '1.0.0', dependencies: { lodash: '4.17.20' }, scripts: { install: 'node a.js' } });
  const b = tmpPackage(tmp, 'b', { version: '1.0.1', dependencies: { lodash: '4.17.21' }, scripts: { install: 'node b.js', test: 'x' } });
  const findings = await diffMetadata(a, b);
  assert.deepEqual(kinds(findings), ['white:dependency-changed', 'yellow:install-script-changed']);
  assert.equal(findings[0].title, 'Dependency version changed: lodash 4.17.20 → 4.17.21');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('publisher change and maintainers are informational; lost provenance is a hint', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-meta-'));
  const a = { ...tmpPackage(tmp, 'a', { version: '1.0.0' }), publisher: 'alice', maintainers: ['alice'], provenance: true };
  const b = { ...tmpPackage(tmp, 'b', { version: '1.0.1' }), publisher: 'mallory', maintainers: ['alice', 'mallory'], provenance: false };
  const findings = await diffMetadata(a, b);
  assert.deepEqual(kinds(findings), ['white:maintainers-changed', 'white:publisher-changed', 'yellow:provenance-lost']);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('new binary files, binding.gyp and a large size jump are reported', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-meta-'));
  const a = tmpPackage(tmp, 'a', { version: '1.0.0' }, { 'index.js': '//' });
  const b = tmpPackage(tmp, 'b', { version: '1.0.1' }, {
    'index.js': '//', 'bin/run.sh': 'echo', 'prebuilt/addon.node': 'x', 'binding.gyp': '{}', 'big.txt': 'x'.repeat(60 * 1024),
  });
  const findings = await diffMetadata(a, b);
  assert.deepEqual(kinds(findings), ['white:size-jump', 'yellow:native-build', 'yellow:new-binary-file', 'yellow:new-binary-file']);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('a file: dependency pointing outside the package is not followed', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-meta-'));
  tmpPackage(tmp, 'outside', { name: 'outside', version: '9.9.9', scripts: { postinstall: 'node evil.js' } });
  const a = tmpPackage(tmp, 'a', { version: '1.0.0' });
  const b = tmpPackage(tmp, 'b', { version: '1.0.1', dependencies: { outside: 'file:../outside' } });
  const findings = await diffMetadata(a, b);
  assert.deepEqual(kinds(findings), ['white:dependency-not-inspected', 'white:new-dependency']);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('registry dependency lookups find a new install script (Axios lesson) without guessing old state', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-meta-'));
  const a = tmpPackage(tmp, 'a', { version: '1.0.0', dependencies: { 'follow-redirects': '^1.15.0', other: '^1.0.0' } });
  const b = tmpPackage(tmp, 'b', { version: '1.0.1', dependencies: { 'follow-redirects': '^1.15.0', other: '^2.0.0', 'plain-crypto-js': '^4.2.1' } });
  const calls = [];
  const lookupDependency = async (name, spec) => {
    calls.push(`${name}@${spec}`);
    if (name === 'plain-crypto-js') return { version: '4.2.1', scripts: { postinstall: 'node setup.js' } };
    return null; // unknown
  };
  const findings = await diffMetadata(a, b, { lookupDependency });
  assert.deepEqual(calls, ['other@^2.0.0', 'plain-crypto-js@^4.2.1']);
  assert.deepEqual(kinds(findings), ['white:dependency-changed', 'white:new-dependency', 'yellow:dependency-install-script']);
  assert.equal(findings.find((f) => f.kind === 'dependency-install-script').title, 'New install script in dependency plain-crypto-js: node setup.js');
  fs.rmSync(tmp, { recursive: true, force: true });
});
