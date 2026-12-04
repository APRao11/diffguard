'use strict';
// `canarydiff compare`: fetch two versions (M1), compare them statically (M2 + M3),
// write static.json and print a short summary. Runtime modes come on Day 2 (AN).

const fs = require('node:fs');
const path = require('node:path');
const { UsageError } = require('./main');
const { fetchLocal } = require('../fetch/local');
const { analyseStatic } = require('../static');
const { emojiFor } = require('../report/levels');
const { toDisplayPath } = require('../fetch/files');

async function compareCommand({ positionals, opts }, io) {
  if (opts.local && positionals.length !== 2) throw new UsageError('compare --local needs exactly two folders: <oldFolder> <newFolder>');
  if (!opts.local && positionals.length !== 3) throw new UsageError('compare needs <package> <oldVersion> <newVersion>, or --local <oldFolder> <newFolder>');
  if (opts.mode !== 'static-only') {
    io.err.write(
      'Runtime analysis is not built yet (it arrives on Day 2: canaries, recorder, sink and local-demo runner).\n'
      + 'Nothing was run. Add --static-only to compare metadata and code safely.\n',
    );
    return 2;
  }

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

module.exports = { compareCommand, formatSummary };
