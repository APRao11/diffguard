'use strict';
// M5 local-demo runner on fixtures T5 (dependency install script) and T8 (CI-only), run only through the runner.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fetchLocal } = require('../src/fetch/local');
const { runLocalDemo } = require('../src/runner');

const ROOT = path.join(__dirname, '..');
const readLog = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

async function runFixture(id, profiles) {
  const outDir = path.join(ROOT, 'out', `test-runner-${id}`);
  fs.rmSync(outDir, { recursive: true, force: true });
  const sources = { old: path.join(ROOT, `fixtures/${id}/old`), new: path.join(ROOT, `fixtures/${id}/new`) };
  const result = await runLocalDemo(fetchLocal(sources.old, sources.new, { outDir }), { sources, profiles });
  const table = JSON.parse(fs.readFileSync(path.join(outDir, 'canaries.json'), 'utf8'));
  return { outDir, result, table, log: (run, file) => readLog(path.join(outDir, run, file)) };
}

test('T5: the new dependency helper-utils runs its postinstall in B1 and sends the fake .npmrc token', { timeout: 180000 }, async () => {
  const { table, log } = await runFixture('T5', ['dev']);
  const token = Object.keys(table.values).find((v) => table.values[v] === 'file-npmrc');
  const events = log('new-dev', 'events.jsonl');
  const started = events.find((e) => e.type === 'exec' && e.pkg === 'helper-utils');
  assert.ok(started, 'npm started the install script of helper-utils');
  assert.ok(started.args.join(' ').includes('node setup.js'));
  assert.ok(events.some((e) => e.type === 'file-read' && e.pkg === 'helper-utils' && e.path.endsWith('.npmrc') && e.phase === 'B1'));
  const leak = events.find((e) => e.type === 'http' && e.body.includes(token));
  assert.ok(leak);
  assert.deepEqual([leak.phase, leak.pkg, leak.file, leak.proc], ['B1', 'helper-utils', 'setup.js', 'node setup.js']);
  assert.ok(log('new-dev', 'sink.jsonl').some((e) => e.type === 'sink-http' && e.body.includes(token)));
  assert.equal(log('old-dev', 'sink.jsonl').length, 0);
});

test('T8: the fake GitHub token leaves only in the ci profile (on load, B2)', { timeout: 240000 }, async () => {
  const { table, log } = await runFixture('T8', ['dev', 'ci']);
  const gh = Object.keys(table.values).find((v) => table.values[v] === 'env-gh');
  const ciLeak = log('new-ci', 'events.jsonl').find((e) => e.type === 'http' && e.body.includes(gh));
  assert.ok(ciLeak, 'leak in new/ci');
  assert.deepEqual([ciLeak.phase, ciLeak.pkg, ciLeak.file], ['B2', 't8-example', 'index.js']);
  assert.ok(log('new-ci', 'sink.jsonl').some((e) => e.type === 'sink-http' && e.body.includes(gh)));
  for (const run of ['new-dev', 'old-dev', 'old-ci']) {
    assert.ok(!log(run, 'events.jsonl').some((e) => e.type === 'http'), `${run}: no request`);
    assert.equal(log(run, 'sink.jsonl').length, 0, `${run}: sink empty`);
  }
});
