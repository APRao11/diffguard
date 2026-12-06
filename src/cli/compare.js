'use strict';
// `canarydiff compare`: fetch two versions (M1), compare them statically (M2 + M3), write static.json and
// print a short summary. With --mode local-demo (Day 2) it then runs old and new of one of OUR fixtures
// (M4-M7), and (Day 3) traces the fake secrets (M8), compares old with new (M9) and writes the full report (M10).

const fs = require('node:fs');
const path = require('node:path');
const { UsageError } = require('./main');
const { fetchLocal } = require('../fetch/local');
const { analyseStatic } = require('../static');
const { emojiFor } = require('../report/levels');
const { toDisplayPath } = require('../fetch/files');

const PROFILES = { developer: ['dev'], ci: ['ci'], both: ['dev', 'ci'] };

async function compareCommand({ positionals, opts }, io) {
  if (opts.local && positionals.length !== 2) throw new UsageError('compare --local needs exactly two folders: <oldFolder> <newFolder>');
  if (!opts.local && positionals.length !== 3) throw new UsageError('compare needs <package> <oldVersion> <newVersion>, or --local <oldFolder> <newFolder>');
  if (opts.mode === 'local-demo') return localDemo({ positionals, opts }, io);
  if (opts.mode === 'docker') return dockerMode({ positionals, opts }, io);
  if (opts.mode === 'full') {
    io.err.write(
      'Choose a mode. Nothing was run.\n'
      + '  --static-only        compare metadata and code only (safe for any package)\n'
      + '  --mode local-demo   also run old and new, ONLY for the team\'s own fixtures (fixtures/Tn/old, fixtures/Tn/new)\n'
      + '  --mode docker       also run old and new in the sealed Docker sandbox: ONLY on a Linux GitHub Actions runner\n'
      + '                      (the analyse workflow), never on a laptop\n',
    );
    return 2;
  }
  if (opts.mode !== 'static-only') throw new UsageError(`Unknown mode "${opts.mode}" (use static-only, local-demo or docker)`);

  let fetched;
  if (opts.local) {
    fetched = fetchLocal(positionals[0], positionals[1], { outDir: opts.out });
  } else {
    const { fetchPublished } = require('../fetch/registry');
    if (!opts.json) io.err.write(`Downloading ${positionals[0]} ${positionals[1]} and ${positionals[2]} with npm pack (scripts disabled)…\n`);
    fetched = await fetchPublished(positionals[0], positionals[1], positionals[2], { outDir: opts.out });
  }

  const report = await analyseStatic(fetched, { lookupDependency: fetched.lookupDependency });
  const file = path.join(fetched.outDir, 'static.json');
  fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);

  if (opts.json) io.out.write(`${JSON.stringify(report, null, 2)}\n`);
  else io.out.write(formatSummary(report, toDisplayPath(file)));
  return 0;
}

/**
 * --mode local-demo: safety switch FIRST (before anything is copied or run), then static + runtime.
 * Refuses published packages and any folder that is not one of our fixtures.
 */
async function localDemo({ positionals, opts }, io) {
  const { assertFixtureFolder, SafetyError, PUBLISHED_REFUSAL } = require('../runner/safety');
  if (!opts.local) {
    io.err.write(`canarydiff: ${PUBLISHED_REFUSAL}\n`);
    return 2;
  }
  const sources = { old: positionals[0], new: positionals[1] };
  try {
    for (const which of ['old', 'new']) assertFixtureFolder(sources[which]);
  } catch (err) {
    if (err instanceof SafetyError) {
      io.err.write(`canarydiff: ${err.message}\n`);
      return 2;
    }
    throw err;
  }

  const full = await analyseLocalDemo(sources.old, sources.new, {
    outDir: opts.out,
    profiles: PROFILES[opts.profile],
    timeout: opts.timeout,
    onStart: (report, profiles) => {
      if (!opts.json) {
        io.err.write(`Running ${report.package.name} ${report.package.old.version} and ${report.package.new.version} in local-demo mode `
          + `(profiles: ${profiles.join(', ')}; all traffic goes to the local sink)…\n`);
      }
    },
    onRun: (r) => { if (!opts.json) io.err.write(`  finished ${r.run}\n`); },
  });
  const files = { report: toDisplayPath(full.files.report), html: toDisplayPath(full.files.html) };

  if (opts.json) io.out.write(`${JSON.stringify(full.report, null, 2)}\n`);
  else io.out.write(formatLocalDemo(full.report, full.runtime, files));
  return 0;
}

/**
 * The whole local-demo pipeline for one of OUR fixtures (used by `compare --mode local-demo` and `testsuite`):
 * M1 copy → M2/M3 static.json → M4–M7 runs (the runner re-checks the safety switch) → M8 trace → M9 diff → M10 report.
 * @returns {{ report, files: {report, html, sightings}, runtime, outDir }}
 */
async function analyseLocalDemo(oldDir, newDir, { outDir, profiles = ['dev', 'ci'], timeout = null, onStart, onRun } = {}) {
  const { assertFixtureFolder } = require('../runner/safety');
  for (const dir of [oldDir, newDir]) assertFixtureFolder(dir); // before anything is copied
  const { runLocalDemo } = require('../runner');
  const { buildReport } = require('../report/build');
  const fetched = fetchLocal(oldDir, newDir, { outDir });
  const report = await analyseStatic(fetched, {});
  fs.writeFileSync(path.join(fetched.outDir, 'static.json'), `${JSON.stringify(report, null, 2)}\n`);
  if (onStart) onStart(report, profiles);
  const runtime = await runLocalDemo(fetched, {
    sources: { old: path.resolve(oldDir), new: path.resolve(newDir) }, profiles, timeout, onRun,
  });
  const full = buildReport(report, fetched.outDir, { mode: 'local-demo' });
  return { ...full, runtime, outDir: fetched.outDir };
}

/**
 * --mode docker (Day 4): the host safety check FIRST (Linux GitHub Actions runner only), before anything is
 * downloaded or copied. Then static + runs in the Docker sandbox + full report. On a laptop it always refuses.
 */
async function dockerMode({ positionals, opts }, io) {
  const { assertDockerHostAllowed, SafetyError } = require('../runner/safety');
  try {
    assertDockerHostAllowed();
  } catch (err) {
    if (err instanceof SafetyError) {
      io.err.write(`canarydiff: ${err.message}\n`);
      return 2;
    }
    throw err;
  }
  let fetched;
  if (opts.local) {
    fetched = fetchLocal(positionals[0], positionals[1], { outDir: opts.out });
  } else {
    const { fetchPublished } = require('../fetch/registry');
    if (!opts.json) io.err.write(`Downloading ${positionals[0]} ${positionals[1]} and ${positionals[2]} with npm pack (scripts disabled)…\n`);
    fetched = await fetchPublished(positionals[0], positionals[1], positionals[2], { outDir: opts.out });
  }
  const full = await analyseDocker(fetched, {
    profiles: PROFILES[opts.profile],
    timeout: opts.timeout,
    image: opts.image,
    onStart: (report, profiles) => {
      if (!opts.json) {
        io.err.write(`Running ${report.package.name} ${report.package.old.version} and ${report.package.new.version} in the Docker sandbox `
          + `(profiles: ${profiles.join(', ')}; phase A downloads with scripts off, then every run in a fresh container with no network)…\n`);
      }
    },
    onRun: (r) => { if (!opts.json) io.err.write(`  finished ${r.run}\n`); },
  });
  const files = { report: toDisplayPath(full.files.report), html: toDisplayPath(full.files.html) };
  if (opts.json) io.out.write(`${JSON.stringify(full.report, null, 2)}\n`);
  else io.out.write(formatLocalDemo(full.report, full.runtime, files));
  return 0;
}

/**
 * The docker-mode pipeline (used by `compare --mode docker` and `testsuite --mode docker`):
 * static.json → runs in the sandbox (src/runner/docker.js; it re-checks the host) → trace → diff → report.
 * @param fetched  M1 result: fetchLocal (fixtures) or fetchPublished (real packages)
 */
async function analyseDocker(fetched, { profiles = ['dev', 'ci'], timeout = null, image, onStart, onRun } = {}) {
  const { runDocker } = require('../runner/docker');
  const { buildReport } = require('../report/build');
  const report = await analyseStatic(fetched, { lookupDependency: fetched.lookupDependency });
  fs.writeFileSync(path.join(fetched.outDir, 'static.json'), `${JSON.stringify(report, null, 2)}\n`);
  if (onStart) onStart(report, profiles);
  const runtime = await runDocker(fetched, { profiles, timeout, image, onRun });
  const full = buildReport(report, fetched.outDir, { mode: 'docker' });
  return { ...full, runtime, outDir: fetched.outDir };
}

const PHASE_MARK = (p) => (!p ? '–' : p.timedOut ? '⏱' : p.ok ? '✔' : '✖');

/** Terminal summary of a local-demo or docker run: one line per run (phases), then the report summary (M10). */
function formatLocalDemo(report, runtime, files) {
  const { terminalSummary } = require('../report/summary');
  const lines = [report.mode === 'docker'
    ? 'CanaryDiff docker-mode run (sealed container per run, --network none; every destination went to the fake sink inside it)'
    : 'CanaryDiff local-demo run (team fixture; every destination redirected to the local sink)'];
  for (const r of runtime.runs) {
    const phases = ['A', 'B1', 'B2', 'B3', 'B4'].map((p) => `${p} ${PHASE_MARK(r.phases[p])}`).join('  ');
    lines.push(`  ${r.run.padEnd(7)}  ${phases}  · ${r.events} events · ${r.sinkEntries} at sink`);
    for (const e of r.errors) lines.push(`           ! ${e}`);
  }
  lines.push('');
  return `${lines.join('\n')}\n${terminalSummary(report, files)}`;
}

/** Short terminal summary of a static report. */
function formatSummary(report, savedTo) {
  const { package: pkg } = report;
  const lines = [];
  const where = pkg.old.source === 'local' ? 'local folders' : 'published versions';
  lines.push(`CanaryDiff static-only comparison · ${pkg.name} ${pkg.old.version} → ${pkg.new.version} (${where})`);
  lines.push('');
  if (report.findings.length === 0) lines.push('No metadata changes or new code hints found.');
  for (const f of report.findings) lines.push(`${emojiFor(f.level)} ${f.title}`);
  const own = report.ownCode;
  if (!own.changed) {
    lines.push("Package's own code: unchanged");
  } else {
    const parts = [];
    if (own.filesModified.length) parts.push(`modified ${own.filesModified.join(', ')}`);
    if (own.filesAdded.length) parts.push(`added ${own.filesAdded.join(', ')}`);
    if (own.filesRemoved.length) parts.push(`removed ${own.filesRemoved.join(', ')}`);
    lines.push(`Package's own code: changed (${parts.join('; ')})`);
  }
  if (report.coverage.parseErrors.length) lines.push(`Files that could not be parsed: ${report.coverage.parseErrors.length} (see static.json)`);
  lines.push('');
  lines.push(`Verdict (static only): ${report.verdict.text}`);
  lines.push(`  ${report.verdict.reason}`);
  lines.push('Not tested: runtime behaviour (no package code was run). 🟡 code hints are not proof.');
  lines.push(`Saved: ${savedTo}`);
  return `${lines.join('\n')}\n`;
}

module.exports = { compareCommand, formatSummary, formatLocalDemo, analyseLocalDemo, analyseDocker };
