'use strict';
// Runs OUR command-line tool (never fixture code) on the fixtures, in static-only mode.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'canarydiff.js');
const run = (args) => spawnSync(process.execPath, [BIN, ...args], { cwd: ROOT, encoding: 'utf8' });

const EXPECTED_VERDICT = {
  T1: 'NO_NEW_RISKY_BEHAVIOUR_OBSERVED',
  T2: 'REVIEW_RECOMMENDED',
  T3: 'NO_NEW_RISKY_BEHAVIOUR_OBSERVED',
  T4: 'REVIEW_RECOMMENDED',
  T5: 'REVIEW_RECOMMENDED',
  T6: 'REVIEW_RECOMMENDED',
  T7: 'REVIEW_RECOMMENDED',
  T8: 'REVIEW_RECOMMENDED',
};

test('compare --static-only works on all eight fixtures and writes static.json', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-cli-'));
  for (const [id, verdict] of Object.entries(EXPECTED_VERDICT)) {
    const out = path.join(tmp, id);
    const r = run(['compare', '--local', `fixtures/${id}/old`, `fixtures/${id}/new`, '--static-only', '--out', out]);
    assert.equal(r.status, 0, `${id}: ${r.stderr}`);
    const report = JSON.parse(fs.readFileSync(path.join(out, 'static.json'), 'utf8'));
    assert.equal(report.schema, 'canarydiff-report/1');
    assert.equal(report.mode, 'static-only');
    assert.equal(report.package.name, `${id.toLowerCase()}-example`);
    assert.equal(report.counts.red, 0, 'static analysis never claims an observed leak');
    assert.equal(report.counts.orange, 0, 'static analysis never claims observed behaviour');
    assert.equal(report.verdict.code, verdict, id);
    assert.match(r.stdout, /Verdict \(static only\)/);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('T5 summary shows the Day 1 expected output', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-cli-'));
  const r = run(['compare', '--local', 'fixtures/T5/old', 'fixtures/T5/new', '--static-only', '--out', tmp]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /⚪ New dependency: helper-utils@1\.0\.0/);
  assert.match(r.stdout, /🟡 New install script in dependency helper-utils: node setup\.js/);
  assert.match(r.stdout, /Package's own code: unchanged/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('--json prints the report', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-cli-'));
  const r = run(['compare', '--local', 'fixtures/T1/old', 'fixtures/T1/new', '--static-only', '--json', '--out', tmp]);
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.deepEqual(report.findings, []);
  assert.equal(report.ownCode.changed, true);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('without a mode nothing runs: it asks for --static-only or --mode local-demo (changed on Day 2)', () => {
  const r = run(['compare', '--local', 'fixtures/T4/old', 'fixtures/T4/new']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Choose a mode\. Nothing was run\./);
  assert.match(r.stderr, /--mode local-demo/);
  assert.equal(r.stdout, '');
  // Day 4 (AP): docker mode exists now, but only on a Linux GitHub Actions runner; a laptop is refused.
  const laptopEnv = { ...process.env };
  delete laptopEnv.GITHUB_ACTIONS;
  const d = spawnSync(process.execPath, [BIN, 'compare', '--local', 'fixtures/T4/old', 'fixtures/T4/new', '--mode', 'docker'], { cwd: ROOT, encoding: 'utf8', env: laptopEnv });
  assert.equal(d.status, 2);
  assert.match(d.stderr, /Docker mode runs only on a Linux GitHub Actions runner/);
});

test('wrong usage gives exit code 2 and a helpful message', () => {
  for (const args of [['compare', '--local', 'a'], ['compare', 'left-pad', '1.0.0'], ['nope'], ['compare', '--static-only', '--out']]) {
    const r = run(args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /canarydiff:/);
  }
});
