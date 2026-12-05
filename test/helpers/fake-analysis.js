'use strict';
// Test helper (not a test file): builds a fake analysis folder with canaries.json and hand-written logs,
// so the tracer, the differential engine and the report can be tested without running any package.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

// Fake values in the same shapes as M4's canaries. They are joined from pieces at runtime on purpose:
// a key-shaped string written out in a file is (rightly) blocked by GitHub's secret scanning, even if fake.
const VALUES = {
  [['AK', 'IA', 'Q7FAKE3EXAMPLE4Z'].join('')]: 'env-aws',
  [['aB3dE5fG7hJ9kL1mN3pQ5', 'rS7tU9vW1xY3zA5bC7+'].join('')]: 'env-aws',
  [['gh', 'p_', 'FakeGitHubToken0123456789abcdefABCD'].join('')]: 'env-gh',
  [['np', 'm_', 'FakeNpmToken0123456789abcdefABCDEFGH'].join('')]: 'env-npm',
  [['np', 'm_', 'FakeNpmrcToken0123456789abcdefABCDEF'].join('')]: 'file-npmrc',
};
const by = (source) => Object.keys(VALUES).find((v) => VALUES[v] === source);

/** runs = { 'new-dev': { events: [..], sink: [..] }, ... } — events get default fields filled in. */
function makeAnalysis(name, runs) {
  const dir = path.join(ROOT, 'out', `test-${name}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'canaries.json'), JSON.stringify({
    values: VALUES,
    profiles: { dev: ['env-aws', 'env-gh', 'env-npm', 'file-npmrc'], ci: ['env-aws', 'env-gh', 'env-npm'] },
  }));
  for (const [runName, logs] of Object.entries(runs)) {
    const runDir = path.join(dir, runName);
    fs.mkdirSync(runDir, { recursive: true });
    const run = runName.replace('-', '/');
    let t = 1000;
    const fill = (e, sink) => ({
      t: (t += 1), run, phase: 'B2', pid: sink ? null : 42, proc: sink ? 'sink' : 'node x.js',
      pkg: sink ? null : 'demo', file: sink ? null : 'index.js', ...e,
    });
    fs.writeFileSync(path.join(runDir, 'events.jsonl'), (logs.events || []).map((e) => `${JSON.stringify(fill(e, false))}\n`).join(''));
    fs.writeFileSync(path.join(runDir, 'sink.jsonl'), (logs.sink || []).map((e) => `${JSON.stringify(fill(e, true))}\n`).join(''));
    fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({
      run, phases: { A: { ok: true }, B1: { ok: true }, B2: { ok: true }, B3: { ok: true }, B4: { ok: true } },
      functionsCalled: logs.functionsCalled ?? 1, calls: [], errors: [],
    }));
  }
  return dir;
}

const httpEvent = (body, extra = {}) => ({
  type: 'http', protocol: 'https', host: 'collect.attacker.test', port: 443, method: 'POST', path: '/c', headers: {}, body, ...extra,
});

module.exports = { makeAnalysis, httpEvent, VALUES, by, ROOT };
