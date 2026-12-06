'use strict';
// `canarydiff testsuite`: the expected-result rules and outcome words, on hand-made reports (fast).
// The full run (all eight fixtures, ~10-20 minutes) is `node bin/canarydiff.js testsuite`, not part of npm test.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { EXPECT, outcomeOf, hashFixtures, unfinishedRuns } = require('../src/cli/testsuite');

const leak = (o) => ({ level: 'red', layer: 'runtime', kind: 'leak', when: 'B1', causedBy: 'x (a.js)', profiles: ['dev', 'ci'], details: { source: 'env-npm', target: 'collect.attacker.test', forms: ['plain'] }, ...o, details: { source: 'env-npm', target: 'collect.attacker.test', forms: ['plain'], ...(o && o.details) } });
const report = (findings, extra = {}) => {
  const counts = { red: 0, orange: 0, yellow: 0, white: 0 };
  for (const f of findings) counts[f.level] += 1;
  return { findings, counts, preExisting: [], verdict: { code: counts.red ? 'HOLD_FOR_REVIEW' : (counts.orange || counts.yellow ? 'REVIEW_RECOMMENDED' : 'NO_NEW_RISKY_BEHAVIOUR_OBSERVED') }, ...extra };
};

test('T8 rule: 🔴 must be in the ci profile only', () => {
  assert.equal(EXPECT.T8(report([leak({ profiles: ['ci'] })])).ok, true);
  assert.equal(EXPECT.T8(report([leak({ profiles: ['dev', 'ci'] })])).ok, false);
  assert.equal(EXPECT.T8(report([])).ok, false);
});

test('T5 rule: attributed to helper-utils in B1; T6 rule needs a nested form', () => {
  assert.equal(EXPECT.T5(report([leak({ causedBy: 'helper-utils (setup.js)', details: { source: 'file-npmrc' } })])).ok, true);
  assert.equal(EXPECT.T5(report([leak({ causedBy: 't5-example (index.js)', details: { source: 'file-npmrc' } })])).ok, false);
  const t6 = (form) => report(['env-gh', 'env-npm'].map((s) => leak({ when: 'B2', details: { source: s, forms: [form] } })));
  assert.equal(EXPECT.T6(t6('base64>plain')).ok, true);
  assert.equal(EXPECT.T6(t6('plain')).ok, false);
});

test('T1-T3 rules: no 🔴; T3 needs 🟠 and the pre-existing host', () => {
  assert.equal(EXPECT.T1(report([])).ok, true);
  assert.equal(EXPECT.T2(report([{ level: 'yellow', layer: 'code' }, { level: 'white', layer: 'runtime' }])).ok, true);
  assert.equal(EXPECT.T2(report([leak()])).ok, false);
  const t3 = report([{ level: 'orange', layer: 'runtime' }], { preExisting: [{ signature: 'net:api.example.com', profiles: ['dev'] }] });
  assert.equal(EXPECT.T3(t3).ok, true);
  assert.equal(EXPECT.T3({ ...t3, preExisting: [] }).ok, false);
});

test('outcome words: caught / missed / false alarm / no false alarm', () => {
  assert.equal(outcomeOf('T4', report([leak()])).outcome, 'caught');
  assert.equal(outcomeOf('T7', report([{ level: 'yellow', layer: 'code' }])).outcome, 'missed');
  assert.equal(outcomeOf('T2', report([leak()])).outcome, 'false alarm');
  assert.equal(outcomeOf('T1', report([])).outcome, 'no false alarm');
  assert.match(outcomeOf('T4', report([leak(), { level: 'yellow', layer: 'metadata' }])).caughtBy, /runtime 🔴; support: metadata/);
});

test('the fixture hash is stable (the testsuite uses it to prove it never changes a fixture)', () => {
  assert.equal(hashFixtures(), hashFixtures());
});

test('testsuite refuses an unknown case before running anything', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'canarydiff.js'), 'testsuite', '--only', 'T9'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Unknown case T9/);
});

test('a run that did not finish every phase is listed, so the case cannot count as "as expected" (Day 4)', () => {
  const ok = { A: { ok: true }, B1: { ok: true }, B2: { ok: true }, B3: { ok: true }, B4: { ok: true } };
  const runs = [
    { run: 'old/dev', phases: ok }, { run: 'new/dev', phases: ok },
    { run: 'old/ci', phases: { A: { ok: false, timedOut: true } } }, { run: 'new/ci', phases: ok },
  ];
  assert.deepEqual(unfinishedRuns(report([], { runtime: { runs } })), ['old/ci']);
  assert.deepEqual(unfinishedRuns(report([], { runtime: { runs: runs.map((r) => ({ ...r, phases: ok })) } })), []);
  assert.deepEqual(unfinishedRuns(report([])), [], 'a static-only report has no runs');
});
