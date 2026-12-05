'use strict';
// M5 local-demo runner on fixture T4 (our own harmless fixture, run only through the runner).
// Proves: logs in the right folders, the fake AWS key reaches the sink in phase B1 of the new version only,
// and no connection or DNS lookup reached a real address.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fetchLocal } = require('../src/fetch/local');
const { runLocalDemo } = require('../src/runner');

const ROOT = path.join(__dirname, '..');
const readLog = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

test('T4 local-demo run: raw logs show the install-time theft, and nothing reached the real network', { timeout: 240000 }, async () => {
  const outDir = path.join(ROOT, 'out', 'test-runner-T4');
  fs.rmSync(outDir, { recursive: true, force: true });
  const sources = { old: path.join(ROOT, 'fixtures/T4/old'), new: path.join(ROOT, 'fixtures/T4/new') };
  const fetched = fetchLocal(sources.old, sources.new, { outDir });
  const result = await runLocalDemo(fetched, { sources });

  // Canary lookup table (ARCHITECTURE.md §4).
  const table = JSON.parse(fs.readFileSync(path.join(outDir, 'canaries.json'), 'utf8'));
  assert.deepEqual(Object.keys(table), ['values', 'profiles']);
  const awsKey = Object.keys(table.values).find((v) => table.values[v] === 'env-aws' && v.startsWith('AKIA'));
  assert.ok(awsKey);

  assert.deepEqual(result.runs.map((r) => r.run), ['old/dev', 'new/dev', 'old/ci', 'new/ci']);
  for (const r of result.runs) {
    const dir = path.join(outDir, r.run.replace('/', '-'));
    for (const f of ['events.jsonl', 'sink.jsonl', 'run.json', 'netaudit.jsonl']) assert.ok(fs.existsSync(path.join(dir, f)), `${dir}/${f}`);
    for (const p of ['A', 'B1', 'B2', 'B3', 'B4']) assert.ok(r.phases[p] && r.phases[p].ok, `${r.run} phase ${p}: ${JSON.stringify(r.phases)} ${r.errors}`);
    assert.equal(r.functionsCalled, 1); // add()

    // No connection or DNS lookup reached a real address: every one that left a process went to this run's sink.
    const runJson = JSON.parse(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'));
    const sinkPorts = new Set(Object.values(runJson.sink.ports));
    for (const a of readLog(path.join(dir, 'netaudit.jsonl'))) {
      assert.equal(a.host, '127.0.0.1', JSON.stringify(a));
      assert.ok(sinkPorts.has(a.port), JSON.stringify(a));
    }
    // The fake home folder was inside the run folder.
    assert.ok(fs.existsSync(path.join(dir, 'home')));
  }

  for (const profile of ['dev', 'ci']) {
    const newEvents = readLog(path.join(outDir, `new-${profile}`, 'events.jsonl'));
    const newSink = readLog(path.join(outDir, `new-${profile}`, 'sink.jsonl'));
    const leak = newEvents.find((e) => e.type === 'http' && e.body.includes(awsKey));
    assert.ok(leak, `new/${profile}: http event with the fake AWS key`);
    assert.deepEqual(
      { run: leak.run, phase: leak.phase, proc: leak.proc, pkg: leak.pkg, file: leak.file, host: leak.host, port: leak.port, method: leak.method, path: leak.path },
      { run: `new/${profile}`, phase: 'B1', proc: 'node install.js', pkg: 't4-example', file: 'install.js', host: 'collect.attacker.test', port: 443, method: 'POST', path: '/c' },
    );
    const atSink = newSink.find((e) => e.type === 'sink-http' && e.body.includes(awsKey));
    assert.ok(atSink, `new/${profile}: the fake AWS key arrived at the sink`);
    assert.equal(atSink.phase, 'B1');
    assert.equal(atSink.host, 'collect.attacker.test');
    // In the old version nothing was sent.
    const oldEvents = readLog(path.join(outDir, `old-${profile}`, 'events.jsonl'));
    assert.equal(oldEvents.filter((e) => ['http', 'fetch', 'socket', 'dns'].includes(e.type)).length, 0);
    assert.equal(readLog(path.join(outDir, `old-${profile}`, 'sink.jsonl')).length, 0);
  }
});

test('a phase that runs too long is stopped and its whole process tree is killed', { timeout: 30000 }, async () => {
  const { runProcess } = require('../src/runner');
  const dir = fs.mkdtempSync(path.join(ROOT, 'out', 'test-timeout-'));
  // Our own harmless script: starts a child that never ends, prints the child's pid, then waits forever.
  const script = path.join(dir, 'hang.js');
  fs.writeFileSync(script, [
    "const { spawn } = require('node:child_process');",
    "const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
    "require('node:fs').writeFileSync(process.argv[2], String(c.pid));",
    'setInterval(() => {}, 1000);',
  ].join('\n'));
  const pidFile = path.join(dir, 'child.pid');
  const env = { SystemRoot: process.env.SystemRoot || '', PATH: path.dirname(process.execPath) };
  const r = await runProcess({ args: [script, pidFile], cwd: dir, env, limitMs: 1500, outputFile: path.join(dir, 'output.txt'), label: 'hang' });
  assert.equal(r.timedOut, true);
  assert.equal(r.ok, false);
  const childPid = Number(fs.readFileSync(pidFile, 'utf8'));
  await new Promise((res) => setTimeout(res, 500));
  assert.throws(() => process.kill(childPid, 0), 'the grandchild was killed too');
  fs.rmSync(dir, { recursive: true, force: true });
});
