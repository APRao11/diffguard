'use strict';
// M10 report generator: static report (Day 1) + tracer (M8) + differential engine (M9) → one full report
// (ARCHITECTURE.md §5.4) with "mode": "local-demo" (or "docker" on Day 4). Writes report.json, report.html and sightings.json.

const fs = require('node:fs');
const path = require('node:path');
const { traceAnalysis, writeSightings, readLog } = require('../trace');
const { diffAnalysis } = require('../diff');
const { runtimeFindings, SOURCE_LABEL } = require('./runtime');
const { countLevels, LAYER_ORDER } = require('./levels');
const { computeVerdict } = require('./verdict');
const { renderHtml } = require('./html');

const PHASES = ['A', 'B1', 'B2', 'B3', 'B4'];

/** What the runtime layer did NOT test. Copied from ARCHITECTURE.md §10 and brief §18 (state limits openly). */
const RUNTIME_NOT_TESTED = [
  'Only what runs is seen: code that waits for a date, a production server, specific user actions, or longer than the 2-second wait (B4) is not triggered (brief §18.1). A clean result means "nothing new was observed under the tested conditions", never "safe".',
  'Exported functions are called with dummy arguments only (\'canarydiff-test\', 1, {}), and only top-level exported functions: the harmful path may not be reached (brief §18.6).',
  'Direct eval is not recorded; Function and vm are. AsyncFunction/GeneratorFunction constructors are not recorded (ARCHITECTURE §10).',
  'Worker threads, native addons, process.binding and file descriptors written with fs.write/fs.writeSync are not hooked (brief §18.2, ARCHITECTURE §10).',
  'Programs that are not Node.js are refused, not observed: a package that needs sh/curl fails in this mode, and only the attempt is recorded (brief §18.2).',
  'Disguise matching covers common encodings only (plain, Base64, Base64URL, hex, URL-encoding, reversed, JSON-escaped, nested up to 2 layers, DNS labels, simple joining of requests to one host). Real encryption, compression or heavy splitting can hide a secret (brief §18.3).',
  'A raw TLS connection shows only the server name at the sink; its content is known only from the recorder inside Node (ARCHITECTURE §10).',
  'Each version ran once per profile; behaviour that varies between runs (timing, randomness) may be missed or show as a difference (brief §18.5).',
  'A careful package could notice the test environment (CANARYDIFF_* variables, the fake user name, every host resolving to 127.0.0.1) and stay quiet (brief §18.7).',
  'Only two profiles were tested (developer and CI); other machines, operating systems and user setups were not.',
  'Results describe this comparison only, not a general detection rate (brief §18.8). npm packages only (brief §18.9).',
];

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/** run.json + log counts + netaudit check of every run folder. */
function runInfo(outDir, runFolder) {
  const dir = path.join(outDir, runFolder);
  const r = readJson(path.join(dir, 'run.json')) || {};
  const audit = readLog(path.join(dir, 'netaudit.jsonl')).map((x) => x.event);
  const outside = audit.filter((a) => a.host !== '127.0.0.1');
  return {
    run: runFolder.replace('-', '/'),
    phases: r.phases || {},
    functionsCalled: r.functionsCalled || 0,
    calls: r.calls || [],
    errors: r.errors || [],
    events: readLog(path.join(dir, 'events.jsonl')).length,
    sinkEntries: readLog(path.join(dir, 'sink.jsonl')).length,
    connections: audit.length,
    connectionsOutsideSink: outside.length,
  };
}

function networkSentence(runInfos, mode) {
  const total = runInfos.reduce((n, r) => n + r.connections, 0);
  if (runInfos.some((r) => r.connectionsOutsideSink > 0)) return 'WARNING: some connections did not go to the local sink (see netaudit.jsonl in the run folders).';
  if (!total) return 'No connection or DNS query was made in any run.';
  return `Connections and DNS queries recorded: ${total}; every one went to the ${mode === 'docker' ? 'fake sink inside the container' : 'local sink on 127.0.0.1'}, nothing reached the real network.`;
}

function verdictReason(verdict, findings, versions) {
  const red = findings.filter((f) => f.level === 'red');
  if (!red.length) return verdict.reason;
  const sources = [...new Set(red.map((f) => f.details.shortLabel))];
  const targets = [...new Set(red.map((f) => f.details.target))];
  const list = sources.length > 1 ? `${sources.slice(0, -1).join(', ')} and ${sources[sources.length - 1]}` : sources[0];
  return `${versions.new} attempted to send the fake ${list} to ${targets.join(', ')}, which ${versions.old} did not do under identical conditions.`;
}

function adviceFor(findings, staticAdvice, versions) {
  const advice = [];
  const red = findings.filter((f) => f.level === 'red');
  if (red.length) {
    advice.push(`Do not merge or install ${versions.new} until it has been reviewed.`);
    for (const f of red) advice.push(`Inspect ${f.causedBy}: it sent the ${f.details.sourceLabel} to ${f.details.target}.`);
    advice.push(`If ${versions.new} was already installed anywhere, rotate the matching real secrets on that machine (${[...new Set(red.map((f) => f.details.sourceLabel))].join('; ')}).`);
  }
  if (findings.some((f) => f.level === 'orange')) {
    advice.push('Check every 🟠 new runtime behaviour: is the new address, command or file expected for this update (release notes, changelog)?');
  }
  // Keep the static advice except its "run the full analysis" sentence (the runtime layer has now run).
  advice.push(...staticAdvice.filter((a) => !/Run the full analysis/.test(a)));
  if (!red.length) advice.push('No fake secret was seen leaving. This is not a guarantee of safety: see "Not tested".');
  return advice;
}

/**
 * Builds and writes the full report for an analysis folder whose runs have finished.
 * @param staticReport  report from analyseStatic (mode static-only)
 * @param outDir        the analysis folder (absolute or relative)
 * @param o.mode        'local-demo' (default) or 'docker'
 * @returns {{ report, files: { report, sightings } }}
 */
function buildReport(staticReport, outDir, { mode = 'local-demo' } = {}) {
  const { sightings, runs } = traceAnalysis(outDir);
  const sightingsFile = writeSightings(outDir, sightings);
  const diff = diffAnalysis(outDir, sightings);
  const versions = { old: staticReport.package.old.version, new: staticReport.package.new.version, name: staticReport.package.name };
  const runInfos = runs.map((r) => runInfo(outDir, r));
  // Day 4 (AP): runs that did not finish every phase are not "identical conditions" (named in comparedWithOld).
  const unfinished = runInfos.filter((r) => PHASES.some((p) => !(r.phases[p] && r.phases[p].ok))).map((r) => r.run);
  const rtFindings = runtimeFindings({ diff, sightings, staticFindings: staticReport.findings, versions, mode, unfinished });
  const findings = [...staticReport.findings, ...rtFindings].sort((a, b) => LAYER_ORDER[a.layer] - LAYER_ORDER[b.layer]);

  const verdict = computeVerdict(findings);
  verdict.reason = verdictReason(verdict, findings, versions);

  const phasesRun = PHASES.filter((p) => runInfos.length && runInfos.every((r) => r.phases[p] && r.phases[p].ok));
  const failed = runInfos.flatMap((r) => PHASES.filter((p) => !(r.phases[p] && r.phases[p].ok)).map((p) => `${r.run} ${p}`));
  const newRuns = runInfos.filter((r) => r.run.startsWith('new/'));

  const notTested = [
    ...staticReport.coverage.notTested.filter((s) => !/^Runtime behaviour/.test(s) && !/^Conditional behaviour/.test(s)),
    ...RUNTIME_NOT_TESTED,
  ];
  if (failed.length) notTested.unshift(`Phases that did not finish (their behaviour may be missing): ${failed.join(', ')}. See output.txt in each run folder.`);

  const report = {
    ...staticReport,
    createdAt: new Date().toISOString(),
    mode,
    verdict,
    counts: countLevels(findings),
    findings,
    sightings,
    preExisting: diff.preExisting.map(({ signature, profiles }) => ({ signature, profiles })),
    coverage: {
      ...staticReport.coverage,
      layers: ['metadata', 'code', 'runtime'],
      phases: phasesRun,
      profiles: diff.profiles,
      functionsCalled: Math.max(0, ...newRuns.map((r) => r.functionsCalled)),
      notTested,
    },
    advice: adviceFor(findings, staticReport.advice, versions),
    // Additions on Day 3 (ARCHITECTURE §5.4): what each run did, and behaviour only the old version had.
    runtime: {
      runs: runInfos,
      gone: diff.gone,
      secretSources: SOURCE_LABEL,
      network: networkSentence(runInfos, mode),
    },
  };
  const reportFile = path.join(outDir, 'report.json');
  fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);
  const htmlFile = path.join(outDir, 'report.html');
  fs.writeFileSync(htmlFile, renderHtml(report));
  return { report, files: { report: reportFile, html: htmlFile, sightings: sightingsFile } };
}

module.exports = { buildReport, RUNTIME_NOT_TESTED };
