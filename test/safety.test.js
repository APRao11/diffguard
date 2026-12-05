'use strict';
// Safety switch (decision D, ARCHITECTURE.md §8). Every refusal happens before anything is copied or run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { assertFixtureFolder, assertLocalDemoAllowed, SafetyError } = require('../src/runner/safety');
const { runLocalDemo } = require('../src/runner');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'canarydiff.js');
const cli = (args) => spawnSync(process.execPath, [BIN, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 30000 });
fs.mkdirSync(path.join(ROOT, 'out'), { recursive: true });

/** A harmless folder OUTSIDE fixtures/ that even has the marker (like a published package could). */
function outsideFolderWithMarker() {
  const dir = fs.mkdtempSync(path.join(ROOT, 'out', 'test-safety-'));
  const pkg = path.join(dir, 'pkg');
  fs.mkdirSync(pkg);
  fs.writeFileSync(path.join(pkg, 'package.json'), '{"name":"not-a-fixture","version":"1.0.0"}\n');
  fs.writeFileSync(path.join(pkg, 'index.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(pkg, '.canarydiff-fixture'), 'marker copied by someone else\n');
  return { dir, pkg };
}

test('the switch allows our fixtures and refuses everything else', () => {
  assert.ok(assertFixtureFolder(path.join(ROOT, 'fixtures/T1/old')));
  assert.ok(assertFixtureFolder('fixtures/T4/new'));
  const { dir, pkg } = outsideFolderWithMarker();
  try {
    assert.throws(() => assertFixtureFolder(pkg), (e) => e instanceof SafetyError && /not inside this repository's fixtures/.test(e.message), 'marker alone is not enough');
    assert.throws(() => assertFixtureFolder('fixtures/T5/new/helper-utils'), /no \.canarydiff-fixture marker/, 'inside fixtures/ but no marker');
    assert.throws(() => assertFixtureFolder('fixtures'), SafetyError, 'the fixtures folder itself');
    assert.throws(() => assertFixtureFolder('fixtures/T9/old'), /not found/);
    assert.throws(() => assertLocalDemoAllowed({ source: 'registry' }, 'fixtures/T1/old'), /Day 4 sandbox/, 'a registry download is never run');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('refusal 1: compare --mode local-demo on a folder that is not one of our fixtures runs and copies nothing', () => {
  const { dir, pkg } = outsideFolderWithMarker();
  const out = path.join(dir, 'result');
  try {
    let r = cli(['compare', '--local', pkg, 'fixtures/T1/new', '--mode', 'local-demo', '--out', out]);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /Local-demo mode refused: .* is not inside this repository's fixtures\/ folder/);
    assert.ok(!fs.existsSync(out), 'nothing was copied');
    r = cli(['compare', '--local', 'fixtures/T5/new/helper-utils', 'fixtures/T5/new/helper-utils', '--mode', 'local-demo', '--out', out]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /has no \.canarydiff-fixture marker/);
    assert.ok(!fs.existsSync(out), 'nothing was copied');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('refusal 2: a published package with --mode local-demo is refused before anything is downloaded', () => {
  const out = path.join(ROOT, 'out', 'test-safety-published');
  fs.rmSync(out, { recursive: true, force: true });
  const r = cli(['compare', 'left-pad', '1.2.0', '1.3.0', '--mode', 'local-demo', '--out', out]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /refuses published packages/);
  assert.match(r.stderr, /Day 4 sandbox/);
  assert.match(r.stderr, /Nothing was downloaded or run/);
  assert.equal(r.stdout, '');
  assert.ok(!fs.existsSync(out), 'nothing was downloaded');
});

test('the runner itself re-checks: a registry download handed to runLocalDemo is refused', async () => {
  const fake = { outDir: path.join(ROOT, 'out', 'never'), old: { source: 'registry', name: 'x' }, new: { source: 'registry', name: 'x' } };
  await assert.rejects(runLocalDemo(fake, { sources: { old: 'fixtures/T1/old', new: 'fixtures/T1/new' } }), SafetyError);
  assert.ok(!fs.existsSync(fake.outDir));
});
