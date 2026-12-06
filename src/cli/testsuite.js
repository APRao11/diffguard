'use strict';
// `canarydiff testsuite` (brief §16.1): runs our fixtures T1–T8 in local-demo mode (or, Day 4, in docker mode in
// GitHub Actions), compares each result with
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

const PHASES = ['A', 'B1', 'B2', 'B3', 'B4'];

/**
 * Runs that did not finish every phase (Day 4, AP). A case only counts as "as expected" when all its runs
 * finished: otherwise old and new were not compared under identical conditions (e.g. a stalled npm install).
 */
function unfinishedRuns(r) {
  const runs = (r.runtime && r.runtime.runs) || [];
  return runs.filter((run) => PHASES.some((p) => !(run.phases && run.phases[p] && run.phases[p].ok))).map((run) => run.run);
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
  lines.push(`Run ${meta.startedAt} · ${meta.tool} · mode ${meta.mode} · profiles ${meta.profiles.join(' + ')} · Node ${meta.node} on ${meta.platform} · total ${meta.totalSeconds} s`);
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
    const match = x.matches ? 'yes' : `**NO**${x.unfinished && x.unfinished.length ? ` (incomplete: ${x.unfinished.join(', ')} did not finish every phase)` : ''}`;
    lines.push(`| ${x.id} | ${x.expected.check} | ${x.verdict} | ${c.red} ${c.orange} ${c.yellow} ${c.white} | ${x.outcome} | ${x.caughtBy} | ${x.redProfiles.join(', ') || '–'} | ${x.redPhases.join(', ') || '–'} | ${x.forms.join(', ') || '–'} | ${match} | ${x.seconds} s |`);
  }
  lines.push('');
  lines.push(`Reports: \`${meta.out || 'out/testsuite'}/Tn/report.html\` and \`report.json\` for each case.`);
  return `${lines.join('\n')}\n`;
}

/** testsuite [--mode local-demo|docker] [--only T4,T5] [--out <dir>] [--profile developer|ci|both] [--image <name>] [--timeout <s>] */
async function testsuiteCommand(argv, io) {
  const { UsageError } = require('./main');
  const { analyseLocalDemo, analyseDocker } = require('./compare');
  const opts = { only: null, out: path.join('out', 'testsuite'), profile: 'both', mode: 'local-demo', image: undefined, timeout: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => { if (i + 1 >= argv.length) throw new UsageError(`${a} needs a value`); i += 1; return argv[i]; };
    if (a === '--only') opts.only = next().split(',').map((s) => s.trim().toUpperCase());
    else if (a === '--out') opts.out = next();
    else if (a === '--profile') opts.profile = next();
    else if (a === '--mode') opts.mode = next();
    else if (a === '--image') opts.image = next();
    else if (a === '--timeout') opts.timeout = Number(next());
    else throw new UsageError(`Unknown option for testsuite: ${a}`);
  }
  const ids = opts.only || CASES;
  for (const id of ids) if (!CASES.includes(id)) throw new UsageError(`Unknown case ${id} (use T1 … T8)`);
  const profiles = { developer: ['dev'], ci: ['ci'], both: ['dev', 'ci'] }[opts.profile];
  if (!profiles) throw new UsageError('--profile must be developer, ci or both');
  if (!['local-demo', 'docker'].includes(opts.mode)) throw new UsageError('--mode must be local-demo or docker');
  if (opts.timeout !== null && !(opts.timeout > 0)) throw new UsageError('--timeout must be a positive number of seconds');
  if (opts.mode === 'docker') {
    // Docker mode only on a Linux GitHub Actions runner (safety lock 1), checked before anything is copied.
    const { assertDockerHostAllowed, SafetyError } = require('../runner/safety');
    try {
      assertDockerHostAllowed();
    } catch (err) {
      if (!(err instanceof SafetyError)) throw err;
      io.err.write(`canarydiff: ${err.message}\n`);
      return 2;
    }
  }

  const before = hashFixtures();
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const results = [];
  io.err.write(opts.mode === 'docker'
    ? `CanaryDiff testsuite: ${ids.join(', ')} in docker mode (our fixtures; a fresh container with no network for every run).\n`
    : `CanaryDiff testsuite: ${ids.join(', ')} in local-demo mode (our fixtures only; every destination goes to a local sink). About one minute per case.\n`);
  for (const id of ids) {
    const start = Date.now();
    const expected = { text: expectedText(id), check: EXPECT[id]({ findings: [], counts: {}, preExisting: [], verdict: {} }).why };
    io.err.write(`  ${id} … `);
    try {
      const oldDir = path.join(FIXTURES_DIR, id, 'old');
      const newDir = path.join(FIXTURES_DIR, id, 'new');
      const full = opts.mode === 'docker'
        ? await analyseDocker(require('../fetch/local').fetchLocal(oldDir, newDir, { outDir: path.join(opts.out, id) }), { profiles, image: opts.image, timeout: opts.timeout })
        : await analyseLocalDemo(oldDir, newDir, { outDir: path.join(opts.out, id), profiles, timeout: opts.timeout });
      const r = full.report;
      const check = EXPECT[id](r);
      const unfinished = unfinishedRuns(r);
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
        unfinished,
        matches: check.ok && unfinished.length === 0,
        seconds,
        report: toDisplayPath(full.files.html),
        reportJson: toDisplayPath(full.files.report),
      });
      io.err.write(`${r.verdict.text} · ${out.outcome} · ${unfinished.length ? `INCOMPLETE (${unfinished.join(', ')} did not finish every phase)` : check.ok ? 'as expected' : 'NOT as expected'} · ${seconds} s\n`);
    } catch (err) {
      const seconds = Math.round((Date.now() - start) / 100) / 10;
      results.push({ id, expected, error: err.message, matches: false, seconds });
      io.err.write(`error: ${err.message}\n`);
    }
  }
  const fixturesUnchanged = hashFixtures() === before;
  const meta = {
    startedAt, tool: `canarydiff ${require('../../package.json').version}`, mode: opts.mode, profiles, node: process.version, platform: process.platform,
    totalSeconds: Math.round((Date.now() - t0) / 100) / 10, fixturesUnchanged, out: toDisplayPath(opts.out),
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

module.exports = { testsuiteCommand, EXPECT, outcomeOf, hashFixtures, unfinishedRuns, CASES };
