'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fetchLocal } = require('../src/fetch/local');
const { assertSafeOut, runName } = require('../src/fetch/files');

function makePackage(dir, manifest, files = {}) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
}

test('fetchLocal copies both folders and reads package.json', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-fetch-'));
  makePackage(path.join(tmp, 'a'), { name: 'demo', version: '1.0.0' }, { 'index.js': '// a\n', 'node_modules/x/index.js': '//x' });
  makePackage(path.join(tmp, 'b'), { name: 'demo', version: '1.0.1' }, { 'index.js': '// b\n', '.canarydiff-fixture': 'marker' });
  const out = path.join(tmp, 'out');

  const r = fetchLocal(path.join(tmp, 'a'), path.join(tmp, 'b'), { outDir: out });

  assert.equal(r.old.version, '1.0.0');
  assert.equal(r.new.version, '1.0.1');
  assert.equal(r.old.source, 'local');
  assert.equal(r.old.isFixture, false);
  assert.equal(r.new.isFixture, true);
  assert.equal(fs.readFileSync(path.join(out, 'old', 'index.js'), 'utf8'), '// a\n');
  assert.equal(fs.readFileSync(path.join(out, 'new', 'index.js'), 'utf8'), '// b\n');
  assert.equal(fs.existsSync(path.join(out, 'old', 'node_modules')), false, 'node_modules must not be copied');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('fetchLocal replaces an earlier copy instead of mixing files', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-fetch-'));
  makePackage(path.join(tmp, 'a'), { name: 'demo', version: '1.0.0' }, { 'index.js': '' });
  makePackage(path.join(tmp, 'b'), { name: 'demo', version: '1.0.1' }, { 'index.js': '' });
  const out = path.join(tmp, 'out');
  fs.mkdirSync(path.join(out, 'new'), { recursive: true });
  fs.writeFileSync(path.join(out, 'new', 'leftover.js'), '');
  fetchLocal(path.join(tmp, 'a'), path.join(tmp, 'b'), { outDir: out });
  assert.equal(fs.existsSync(path.join(out, 'new', 'leftover.js')), false);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('fetchLocal gives a clear error when package.json is missing', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-fetch-'));
  fs.mkdirSync(path.join(tmp, 'a'));
  makePackage(path.join(tmp, 'b'), { name: 'demo', version: '1.0.1' });
  assert.throws(() => fetchLocal(path.join(tmp, 'a'), path.join(tmp, 'b'), { outDir: path.join(tmp, 'out') }), /No package.json/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('assertSafeOut refuses output folders that overlap the sources or the working folder', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-fetch-'));
  const src = path.join(tmp, 'fixture');
  assert.throws(() => assertSafeOut(src, [src]), /overlaps/);
  assert.throws(() => assertSafeOut(tmp, [src]), /overlaps/);
  assert.throws(() => assertSafeOut(process.cwd(), []), /working folder/);
  assert.equal(assertSafeOut(path.join(tmp, 'out'), [src]), path.join(tmp, 'out'));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('runName makes a safe folder name', () => {
  assert.equal(runName('t5-example', '1.0.0', '1.0.1'), 't5-example-1.0.0-1.0.1');
  assert.equal(runName('@scope/pkg', '1.0.0', '2.0.0'), 'scope-pkg-1.0.0-2.0.0');
});
