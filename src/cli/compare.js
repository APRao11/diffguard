'use strict';
// `canarydiff compare`: fetch two versions (M1), compare them statically (M2 + M3), write static.json and
// print a short summary. With --mode local-demo (Day 2) it then runs old and new of one of OUR fixtures
// (M4-M7) and saves the raw runtime logs. Findings and verdicts from runtime come on Day 3.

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
  if (opts.mode === 'docker') {
    io.err.write('Docker mode (the sandbox for real packages) is not built yet: it arrives on Day 4. Nothing was run. Use --static-only.\n');
    return 2;
  }
  if (opts.mode === 'full') {
    io.err.write(
      'Choose a mode. Nothing was run.\n'
      + '  --static-only        compare metadata and code only (safe for any package)\n'
      + '  --mode local-demo   also run old and new, ONLY for the team\'s own fixtures (fixtures/Tn/old, fixtures/Tn/new)\n',
    );
    return 2;
  }
  if (opts.mode !== 'static-only') throw new UsageError(`Unknown mode "${opts.mode}" (use static-only or local-demo)`);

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

  const { runLocalDemo } = require('../runner');
  const fetched = fetchLocal(sources.old, sources.new, { outDir: opts.out });
  const report = await analyseStatic(fetched, {});
  const staticFile = path.join(fetched.outDir, 'static.json');
  fs.writeFileSync(staticFile, `${JSON.stringify(report, null, 2)}\n`);

  const profiles = PROFILES[opts.profile];
  if (!opts.json) {
    io.err.write(`Running ${report.package.name} ${report.package.old.version} and ${report.package.new.version} in local-demo mode `
      + `(profiles: ${profiles.join(', ')}; all traffic goes to the local sink)…\n`);
  }
  const runtime = await runLocalDemo(fetched, {
    sources: { old: path.resolve(sources.old), new: path.resolve(sources.new) },
    profiles,
    timeout: opts.timeout,
    onRun: (r) => { if (!opts.json) io.err.write(`  finished ${r.run}\n`); },
  });

  if (opts.json) io.out.write(`${JSON.stringify({ static: report, runtime }, null, 2)}\n`);
  else io.out.write(formatLocalDemo(report, runtime, toDisplayPath(fetched.outDir)));
  return 0;
}

const PHASE_MARK = (p) => (!p ? '–' : p.timedOut ? '⏱' : p.ok ? '✔' : '✖');

/** Terminal summary of a local-demo run: static findings, then the raw runtime logs (no runtime verdict yet). */
function formatLocalDemo(report, runtime, outDir) {
  const { package: pkg } = report;
  const lines = [];
  lines.push(`CanaryDiff local-demo run · ${pkg.name} ${pkg.old.version} → ${pkg.new.version} (team fixture; all traffic to the local sink)`);
  lines.push('');
  lines.push('Static layer (metadata + code):');
  if (report.findings.length === 0) lines.push('  No metadata changes or new code hints found.');
  for (const f of report.findings) lines.push(`  ${emojiFor(f.level)} ${f.title}`);
  lines.push(`  Verdict (static only): ${report.verdict.text}`);
  lines.push('');
  lines.push('Runtime capture (raw logs only; findings and the full verdict come on Day 3):');
  for (const r of runtime.runs) {
    const phases = ['A', 'B1', 'B2', 'B3', 'B4'].map((p) => `${p} ${PHASE_MARK(r.phases[p])}`).join('  ');
    lines.push(`  ${r.run.padEnd(7)}  ${phases}  · ${r.events} events · ${r.sinkEntries} at sink · ${r.functionsCalled} function(s) called`);
    for (const e of r.errors) lines.push(`           ! ${e}`);
  }
  lines.push('');
  lines.push(`Canary lookup table: ${runtime.canariesFile}`);
  lines.push(`Logs: ${outDir}/{old,new}-{dev,ci}/events.jsonl and sink.jsonl (run.json, output.txt beside them)`);
  return `${lines.join('\n')}\n`;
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

module.exports = { compareCommand, formatSummary, formatLocalDemo };
