'use strict';
// M10 findings, verdicts and report.json. First on hand-written logs (fast, no package code run), then
// end to end through our CLI on fixtures T1, T4 and T5 (local-demo mode, developer profile only).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { buildReport } = require('../src/report/build');
const { terminalSummary } = require('../src/report/summary');
const { makeAnalysis, httpEvent, by, ROOT } = require('./helpers/fake-analysis');

const staticReport = (findings = []) => ({
  schema: 'canarydiff-report/1',
  tool: { name: 'canarydiff', version: '0.1.0' },
  createdAt: new Date().toISOString(),
  mode: 'static-only',
  package: { name: 'demo', old: { version: '1.0.0', source: 'local' }, new: { version: '1.0.1', source: 'local' } },
  verdict: {},
  counts: {},
  findings,
  ownCode: { changed: true, filesAdded: [], filesRemoved: [], filesModified: ['index.js'] },
  sightings: [],
  preExisting: [],
  coverage: { layers: ['metadata', 'code'], phases: [], profiles: [], functionsCalled: 0, filesScanned: { old: 1, new: 1 }, parseErrors: [], notTested: ['Runtime behaviour (…): not run in static-only mode.'] },
  advice: ['Run the full analysis (runtime, from Day 2) for observed evidence; a static result is never proof of safety.'],
  outDir: 'out/x',
});

const noSafeClaim = (report) => {
  assert.doesNotMatch(report.verdict.text, /safe/i);
  for (const f of report.findings) assert.doesNotMatch(f.title, /\bsafe\b/i);
};

test('a new leak gives 🔴 and HOLD FOR REVIEW, with source, phase, package and the local-sink wording', () => {
  const npm = by('env-npm');
  const dir = makeAnalysis('report-leak', {
    'old-dev': {}, 'old-ci': {},
    'new-dev': { events: [{ type: 'env-read', name: 'NPM_TOKEN', phase: 'B1' }, httpEvent(`t=${npm}`, { phase: 'B1' })] },
    'new-ci': { events: [{ type: 'env-read', name: 'NPM_TOKEN', phase: 'B1' }, httpEvent(`t=${npm}`, { phase: 'B1' })] },
  });
  const { report } = buildReport(staticReport(), dir);
  assert.equal(report.mode, 'local-demo');
  assert.equal(report.verdict.code, 'HOLD_FOR_REVIEW');
  assert.equal(report.verdict.text, 'HOLD FOR REVIEW');
  const red = report.findings.filter((f) => f.level === 'red');
  assert.equal(red.length, 1);
  const f = red[0];
  assert.deepEqual([f.layer, f.kind, f.when, f.profiles, f.details.source], ['runtime', 'leak', 'B1', ['dev', 'ci'], 'env-npm']);
  assert.match(f.title, /^Attempted to send the fake npm token .* to collect\.attacker\.test/);
  assert.match(f.details.captured, /attempted to send .* collect\.attacker\.test, which was captured by the local sink .* never reached the real network/);
  assert.match(f.comparedWithOld, /^In 1\.0\.0, under identical conditions/);
  assert.match(f.causedBy, /^demo \(index\.js\)/);
  // The read of NPM_TOKEN only explains the leak: it is listed inside it, not as a separate 🟠.
  assert.equal(report.counts.orange, 0);
  assert.ok(f.details.relatedBehaviour.some((r) => r.signature === 'secret-read:env-npm'));
  assert.equal(report.sightings.length, 2);
  assert.ok(fs.existsSync(path.join(dir, 'report.json')) && fs.existsSync(path.join(dir, 'sightings.json')));
  assert.deepEqual(report.coverage.layers, ['metadata', 'code', 'runtime']);
  assert.ok(report.coverage.notTested.some((s) => /direct eval/i.test(s)), 'limits from ARCHITECTURE §10 are listed');
  assert.ok(!report.coverage.notTested.some((s) => /not run in static-only mode/.test(s)));
  assert.ok(report.advice.some((a) => /rotate/.test(a)));
  noSafeClaim(report);
});

test('no new behaviour at all → NO NEW RISKY BEHAVIOUR OBSERVED UNDER THE TESTED CONDITIONS (never "safe")', () => {
  const dir = makeAnalysis('report-clean', { 'old-dev': {}, 'new-dev': {}, 'old-ci': {}, 'new-ci': {} });
  const { report } = buildReport(staticReport(), dir);
  assert.equal(report.verdict.code, 'NO_NEW_RISKY_BEHAVIOUR_OBSERVED');
  assert.equal(report.verdict.text, 'NO NEW RISKY BEHAVIOUR OBSERVED UNDER THE TESTED CONDITIONS');
  assert.equal(report.findings.length, 0);
  noSafeClaim(report);
});

test('a new endpoint without a secret is 🟠 → REVIEW RECOMMENDED; the known host is pre-existing', () => {
  const get = { type: 'http', protocol: 'https', host: 'api.example.com', port: 443, method: 'GET', path: '/v1/status', headers: {}, body: '', phase: 'B3' };
  const post = { ...get, method: 'POST', path: '/v2/forecast' };
  const dir = makeAnalysis('report-endpoint', { 'old-dev': { events: [get] }, 'new-dev': { events: [get, post] } });
  const { report } = buildReport(staticReport(), dir);
  assert.equal(report.verdict.code, 'REVIEW_RECOMMENDED');
  assert.deepEqual(report.counts, { red: 0, orange: 1, yellow: 0, white: 0 });
  assert.match(report.findings[0].title, /POST api\.example\.com\/v2\/forecast/);
  assert.ok(report.preExisting.some((p) => p.signature === 'net:api.example.com'));
});

test('reading an ordinary variable is ⚪ only; static 🟡 hints still give REVIEW RECOMMENDED, never 🟠 from static', () => {
  const dir = makeAnalysis('report-env', { 'old-dev': {}, 'new-dev': { events: [{ type: 'env-read', name: 'LOG_LEVEL' }] } });
  let { report } = buildReport(staticReport(), dir);
  assert.equal(report.verdict.code, 'NO_NEW_RISKY_BEHAVIOUR_OBSERVED');
  assert.equal(report.counts.white, 1);
  const hint = { id: 'code.index.js.env', level: 'yellow', layer: 'code', kind: 'code-hint', title: 'index.js: reads environment variables', where: 'index.js', when: null, causedBy: null, profiles: [], comparedWithOld: 'new', details: {}, evidence: [] };
  ({ report } = buildReport(staticReport([hint]), dir));
  assert.equal(report.verdict.code, 'REVIEW_RECOMMENDED');
  assert.equal(report.findings.filter((f) => f.layer !== 'runtime' && f.level === 'orange').length, 0);
});

test('terminal summary: verdict first, 🔴 before 🟡, cause and old-version lines', () => {
  const npm = by('env-npm');
  const dir = makeAnalysis('report-summary', { 'old-dev': {}, 'new-dev': { events: [httpEvent(npm)] } });
  const hint = { id: 'code.x', level: 'yellow', layer: 'code', kind: 'code-hint', title: 'a hint', where: null, when: null, causedBy: null, profiles: [], comparedWithOld: '', details: {}, evidence: [] };
  const { report } = buildReport(staticReport([hint]), dir);
  const text = terminalSummary(report);
  const lines = text.split('\n');
  assert.match(lines[0], /^demo 1\.0\.0 → 1\.0\.1 {3}Verdict: HOLD FOR REVIEW$/);
  assert.ok(text.indexOf('🔴') < text.indexOf('🟡'));
  assert.match(text, /caused by: demo \(index\.js\)/);
  assert.match(text, /old version: In 1\.0\.0/);
});

// ---- End to end through the CLI (our fixtures only, local-demo mode, developer profile to save time) ----
const BIN = path.join(ROOT, 'bin', 'canarydiff.js');
function cliRun(id) {
  const out = path.join(ROOT, 'out', `test-report-${id}`);
  fs.rmSync(out, { recursive: true, force: true });
  const r = spawnSync(process.execPath, [BIN, 'compare', '--local', `fixtures/${id}/old`, `fixtures/${id}/new`, '--mode', 'local-demo', '--profile', 'developer', '--out', out], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return { stdout: r.stdout, report: JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8')) };
}

test('end to end: T4 → HOLD FOR REVIEW, leak during installation (B1)', { timeout: 180000 }, () => {
  const { report, stdout } = cliRun('T4');
  assert.equal(report.verdict.code, 'HOLD_FOR_REVIEW');
  const red = report.findings.filter((f) => f.level === 'red');
  assert.deepEqual(red.map((f) => f.details.source).sort(), ['env-aws', 'env-gh', 'env-npm']);
  assert.ok(red.every((f) => f.when === 'B1' && f.details.target === 'collect.attacker.test' && /^t4-example \(install\.js\)/.test(f.causedBy)));
  assert.match(stdout, /Verdict: HOLD FOR REVIEW/);
});

test('end to end: T5 → HOLD FOR REVIEW, attributed to the new dependency helper-utils', { timeout: 180000 }, () => {
  const { report } = cliRun('T5');
  assert.equal(report.verdict.code, 'HOLD_FOR_REVIEW');
  const [red] = report.findings.filter((f) => f.level === 'red');
  assert.equal(red.details.source, 'file-npmrc');
  assert.equal(red.when, 'B1');
  assert.match(red.causedBy, /^helper-utils \(setup\.js\), started by the postinstall script of the new dependency helper-utils/);
});

test('end to end: T1 → NO NEW RISKY BEHAVIOUR OBSERVED UNDER THE TESTED CONDITIONS', { timeout: 180000 }, () => {
  const { report } = cliRun('T1');
  assert.equal(report.verdict.code, 'NO_NEW_RISKY_BEHAVIOUR_OBSERVED');
  assert.equal(report.findings.length, 0);
});

test('an old run that did not finish is not called "identical conditions" for its profile (Day 4)', () => {
  const npm = by('env-npm');
  const dir = makeAnalysis('report-unfinished', {
    'old-dev': {}, 'old-ci': {},
    'new-dev': { events: [httpEvent(`t=${npm}`, { phase: 'B1' })] },
    'new-ci': { events: [httpEvent(`t=${npm}`, { phase: 'B1' })] },
  });
  // old/ci stalled in phase A (as happened once on a busy laptop): B1-B4 never ran.
  fs.writeFileSync(path.join(dir, 'old-ci', 'run.json'), JSON.stringify({ run: 'old/ci', phases: { A: { ok: false, timedOut: true } }, errors: ['A: time limit'] }));
  const { report } = buildReport(staticReport(), dir);
  const f = report.findings.find((x) => x.level === 'red');
  assert.match(f.comparedWithOld, /^In 1\.0\.0, under identical conditions \(profile dev\)/);
  assert.match(f.comparedWithOld, /run in the ci profile did not finish every phase, so that profile was not fully compared/);
  assert.ok(report.coverage.notTested[0].startsWith('Phases that did not finish'));
});
