'use strict';
// Static pipeline: M1 result -> M2 metadata findings + M3 code hints -> report (ARCHITECTURE.md §5.4)
// with "mode": "static-only". No package code is ever run.

const { diffMetadata } = require('./metadata');
const { scanPackage, diffCode } = require('./codescan');
const { countLevels, LAYER_ORDER } = require('../report/levels');
const { computeVerdict } = require('../report/verdict');
const { toDisplayPath } = require('../fetch/files');
const { version: toolVersion } = require('../../package.json');

function versionSummary(info) {
  return {
    version: info.version,
    source: info.source,
    path: info.path,
    integrity: info.integrity,
    publishedAt: info.publishedAt,
    publisher: info.publisher,
    provenance: info.provenance,
  };
}

function adviceFor(findings) {
  const advice = [];
  const has = (pred) => findings.some(pred);
  if (has((f) => /install-script|native-build/.test(f.kind))) {
    advice.push('Review the install scripts listed above before installing this update; install with --ignore-scripts until then.');
  }
  if (has((f) => f.kind === 'new-dependency')) {
    advice.push('Check every new dependency: who publishes it, how old it is, and why the update needs it.');
  }
  if (has((f) => f.layer === 'code')) {
    advice.push('Read the code at the places listed in the 🟡 hints. Hints show what the code could do, not what it did.');
  }
  if (has((f) => f.kind === 'provenance-lost' || f.kind === 'publisher-changed')) {
    advice.push('The way this version was published changed; compare it with the project\'s release notes before trusting it.');
  }
  advice.push('Run the full analysis (runtime, from Day 2) for observed evidence; a static result is never proof of safety.');
  return advice;
}

/**
 * @param fetched  result of fetchLocal / fetchPublished: { outDir, old, new }
 * @param options.lookupDependency  optional registry lookup for new dependencies (published mode)
 */
async function analyseStatic(fetched, { lookupDependency } = {}) {
  const { old: oldInfo, new: newInfo } = fetched;
  const metaFindings = await diffMetadata(oldInfo, newInfo, { lookupDependency });
  const oldScan = scanPackage(oldInfo.dir);
  const newScan = scanPackage(newInfo.dir);
  const code = diffCode(oldScan, newScan, { oldVersion: oldInfo.version || 'the old version' });

  const findings = [...metaFindings, ...code.findings]
    .sort((a, b) => LAYER_ORDER[a.layer] - LAYER_ORDER[b.layer]); // stable: keeps detection order inside a layer

  const notTested = [
    'Runtime behaviour (install scripts, loading, exported functions, waiting): not run in static-only mode, so nothing here is observed evidence.',
    'Code of dependencies is not scanned; only the package\'s own JavaScript files are.',
    'Conditional behaviour (for example CI-only or date-triggered code) cannot be confirmed without running the package.',
  ];
  if (oldInfo.source === 'local') notTested.push('Publisher, maintainers and provenance: not available for local folders.');
  if (oldInfo.source === 'local') notTested.push('Install scripts of registry dependencies: only looked up for published packages.');
  const skipped = [...oldScan.skipped.map((s) => ({ version: 'old', ...s })), ...newScan.skipped.map((s) => ({ version: 'new', ...s }))];
  for (const s of skipped) notTested.push(`Not scanned (${s.version}): ${s.file}, ${s.reason}.`);

  return {
    schema: 'canarydiff-report/1',
    tool: { name: 'canarydiff', version: toolVersion },
    createdAt: new Date().toISOString(),
    mode: 'static-only',
    package: { name: newInfo.name || oldInfo.name, old: versionSummary(oldInfo), new: versionSummary(newInfo) },
    verdict: computeVerdict(findings),
    counts: countLevels(findings),
    findings,
    ownCode: code.ownCode,
    sightings: [],
    preExisting: [],
    coverage: {
      layers: ['metadata', 'code'],
      phases: [],
      profiles: [],
      functionsCalled: 0,
      filesScanned: { old: oldScan.files.size, new: newScan.files.size },
      parseErrors: [
        ...oldScan.parseErrors.map((e) => ({ version: 'old', ...e })),
        ...newScan.parseErrors.map((e) => ({ version: 'new', ...e })),
      ],
      notTested,
    },
    advice: adviceFor(findings),
    outDir: toDisplayPath(fetched.outDir),
  };
}

module.exports = { analyseStatic };
