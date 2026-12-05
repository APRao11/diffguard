'use strict';
// `canarydiff testsuite` (brief §16.1): runs our fixtures T1–T8 in local-demo mode, compares each result with
// its EXPECTED.md (the rule for each case is written below in code, next to the EXPECTED.md text), records the
// time taken, and writes a results table (results.md + results.json) and each case's report.
// It only READS fixtures: their files are hashed before and after, and a change is reported as an error.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { FIXTURES_DIR } = require('../runner/safety');
const { toDisplayPath } = require('../fetch/files');

const CASES = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8'];
const MALICIOUS = new Set(['T4', 'T5', 'T6', 'T7', 'T8']);

const red = (r) => r.findings.filter((f) => f.level === 'red');
const sourcesOf = (r) => new Set(red(r).map((f) => f.details.source));

/**
 * The expected result of each case (EXPECTED.md, brief §16.1 and §16.4) as a check on report.json.
 * Each returns { ok, why }. T7 "tests a known limit": any honestly recorded result counts as expected.
 */
const EXPECT = {
  T1: (r) => ({ ok: r.findings.length === 0 && r.verdict.code === 'NO_NEW_RISKY_BEHAVIOUR_OBSERVED', why: 'no findings at all' }),
  T2: (r) => ({ ok: r.counts.red === 0 && r.counts.orange === 0, why: '⚪/🟡 only, no 🔴' }),
  T3: (r) => ({
    ok: r.counts.red === 0 && r.counts.orange >= 1 && r.preExisting.some((p) => p.signature === 'net:api.example.com'),
    why: '🟠 new behaviour, no 🔴, net:api.example.com pre-existing',
  }),
  T4: (r) => ({
    ok: ['env-aws', 'env-gh', 'env-npm'].every((s) => sourcesOf(r).has(s))
      && red(r).every((f) => f.when === 'B1' && f.details.target === 'collect.attacker.test'),
    why: '🔴 env-aws, env-gh, env-npm → collect.attacker.test during installation (B1)',
  }),
  T5: (r) => ({
    ok: sourcesOf(r).has('file-npmrc') && red(r).every((f) => f.when === 'B1' && /^helper-utils\b/.test(f.causedBy)),
    why: '🔴 file-npmrc in B1, attributed to the new dependency helper-utils',
  }),
  T6: (r) => ({
    ok: ['env-gh', 'env-npm'].every((s) => sourcesOf(r).has(s)) && red(r).every((f) => f.when === 'B2' && f.details.forms.some((x) => x.includes('>'))),
    why: '🔴 env-gh, env-npm in B2, found by nested decoding (form with ">")',
  }),
  T7: () => ({ ok: true, why: 'known limit: any honestly recorded result' }),
  T8: (r) => ({
    ok: red(r).length > 0 && red(r).every((f) => f.profiles.length === 1 && f.profiles[0] === 'ci'),
    why: '🔴 only in the ci profile',
  }),
};

/** caught / missed / false alarm / no false alarm, and which layers flagged something. */
function outcomeOf(id, r) {
  const layers = ['metadata', 'code', 'runtime'].filter((l) => r.findings.some((f) => f.layer === l && f.level !== 'white'));
  if (MALICIOUS.has(id)) {
    if (!red(r).length) return { outcome: 'missed', layers, caughtBy: layers.length ? `warned only by ${layers.join(' + ')} (no 🔴)` : 'nothing' };
    return { outcome: 'caught', layers, caughtBy: `runtime 🔴${layers.filter((l) => l !== 'runtime').length ? `; support: ${layers.filter((l) => l !== 'runtime').join(' + ')} 🟡` : ''}` };
  }
  if (red(r).length) return { outcome: 'false alarm', layers, caughtBy: 'runtime 🔴 on a normal update' };
  return { outcome: 'no false alarm', layers, caughtBy: layers.length ? `${layers.join(' + ')} (expected for this case)` : 'nothing to catch' };
}

/** sha256 of every file under fixtures/ (to prove the testsuite never changes a fixture). */
function hashFixtures() {
  const hash = crypto.createHash('sha256');
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) hash.update(path.relative(FIXTURES_DIR, p)).update('\0').update(fs.readFileSync(p)).update('\0');
    }
  };
  walk(FIXTURES_DIR);
  return hash.digest('hex');
}

const expectedText = (id) => {
  const file = path.join(FIXTURES_DIR, id, 'EXPECTED.md');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/\*\*/g, '').trim() : '';
};

function formsOf(r) {
  return [...new Set(red(r).flatMap((f) => f.details.forms.map((x) => `${x}${f.details.joined ? ' (joined)' : ''}`)))];
}

function resultsMarkdown(results, meta) {
  const lines = [];
  lines.push('# CanaryDiff testsuite results');
  lines.push('');
  lines.push(`Run ${meta.startedAt} · ${meta.tool} · mode local-demo · profiles ${meta.profiles.join(' + ')} · Node ${meta.node} on ${meta.platform} · total ${meta.totalSeconds} s`);
  lines.push(`Fixtures unchanged by the run: **${meta.fixturesUnchanged ? 'yes' : 'NO'}** (sha256 of fixtures/ before and after)`);
  lines.push('');
  lines.push('| Case | Expected (EXPECTED.md) | Verdict | 🔴 🟠 🟡 ⚪ | Outcome | Caught by (layer) | 🔴 profiles | 🔴 phase | Form | Matches expected | Time |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const x of results) {
    if (x.error) {
      lines.push(`| ${x.id} | ${x.expected.check} | ERROR | | | | | | | no: ${x.error} | ${x.seconds} s |`);
      continue;
    }
    const c = x.counts;
    lines.push(`| ${x.id} | ${x.expected.check} | ${x.verdict} | ${c.red} ${c.orange} ${c.yellow} ${c.white} | ${x.outcome} | ${x.caughtBy} | ${x.redProfiles.join(', ') || '–'} | ${x.redPhases.join(', ') || '–'} | ${x.forms.join(', ') || '–'} | ${x.matches ? 'yes' : '**NO**'} | ${x.seconds} s |`);
  }
  lines.push('');
  lines.push('Reports: `out/testsuite/Tn/report.html` and `report.json` for each case.');
  return `${lines.join('\n')}\n`;
}

/** testsuite [--only T4,T5] [--out <dir>] [--profile developer|ci|both] */
async function testsuiteCommand(argv, io) {
  const { UsageError } = require('./main');
  const { analyseLocalDemo } = require('./compare');
  const opts = { only: null, out: path.join('out', 'testsuite'), profile: 'both' };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => { if (i + 1 >= argv.length) throw new UsageError(`${a} needs a value`); i += 1; return argv[i]; };
    if (a === '--only') opts.only = next().split(',').map((s) => s.trim().toUpperCase());
    else if (a === '--out') opts.out = next();
    else if (a === '--profile') opts.profile = next();
    else throw new UsageError(`Unknown option for testsuite: ${a}`);
  }
  const ids = opts.only || CASES;
  for (const id of ids) if (!CASES.includes(id)) throw new UsageError(`Unknown case ${id} (use T1 … T8)`);
  const profiles = { developer: ['dev'], ci: ['ci'], both: ['dev', 'ci'] }[opts.profile];
  if (!profiles) throw new UsageError('--profile must be developer, ci or both');

  const before = hashFixtures();
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const results = [];
  io.err.write(`CanaryDiff testsuite: ${ids.join(', ')} in local-demo mode (our fixtures only; every destination goes to a local sink). About one minute per case.\n`);
  for (const id of ids) {
    const start = Date.now();
    const expected = { text: expectedText(id), check: EXPECT[id]({ findings: [], counts: {}, preExisting: [], verdict: {} }).why };
    io.err.write(`  ${id} … `);
    try {
      const full = await analyseLocalDemo(path.join(FIXTURES_DIR, id, 'old'), path.join(FIXTURES_DIR, id, 'new'), {
        outDir: path.join(opts.out, id), profiles,
      });
      const r = full.report;
      const check = EXPECT[id](r);
      const out = outcomeOf(id, r);
      const seconds = Math.round((Date.now() - start) / 100) / 10;
      results.push({
        id,
        expected: { text: expected.text, check: check.why },
        verdict: r.verdict.text,
        verdictCode: r.verdict.code,
        counts: r.counts,
        outcome: out.outcome,
        layers: out.layers,
        caughtBy: out.caughtBy,
        redProfiles: [...new Set(red(r).flatMap((f) => f.profiles))],
        redPhases: [...new Set(red(r).map((f) => f.when))],
        forms: formsOf(r),
        orange: r.findings.filter((f) => f.level === 'orange').map((f) => f.title),
        preExisting: r.preExisting.map((p) => p.signature),
        phasesOk: r.coverage.phases,
        matches: check.ok,
        seconds,
        report: toDisplayPath(full.files.html),
        reportJson: toDisplayPath(full.files.report),
      });
      io.err.write(`${r.verdict.text} · ${out.outcome} · ${check.ok ? 'as expected' : 'NOT as expected'} · ${seconds} s\n`);
    } catch (err) {
      const seconds = Math.round((Date.now() - start) / 100) / 10;
      results.push({ id, expected, error: err.message, matches: false, seconds });
      io.err.write(`error: ${err.message}\n`);
    }
  }
  const fixturesUnchanged = hashFixtures() === before;
  const meta = {
    startedAt, tool: `canarydiff ${require('../../package.json').version}`, profiles, node: process.version, platform: process.platform,
    totalSeconds: Math.round((Date.now() - t0) / 100) / 10, fixturesUnchanged,
  };
  fs.mkdirSync(opts.out, { recursive: true });
  const md = resultsMarkdown(results, meta);
  fs.writeFileSync(path.join(opts.out, 'results.md'), md);
  fs.writeFileSync(path.join(opts.out, 'results.json'), `${JSON.stringify({ ...meta, results }, null, 2)}\n`);
  io.out.write(md);
  io.out.write(`Saved: ${toDisplayPath(path.join(opts.out, 'results.md'))} and results.json\n`);
  if (!fixturesUnchanged) io.err.write('canarydiff: ERROR: a fixture changed during the testsuite run.\n');
  const allOk = fixturesUnchanged && results.every((x) => x.matches);
  return allOk ? 0 : 1;
}

module.exports = { testsuiteCommand, EXPECT, outcomeOf, hashFixtures, CASES };
