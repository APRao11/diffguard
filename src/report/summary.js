'use strict';
// M10: short terminal summary of a full report (MEMBER_3_GUIDE.md example). Details are in report.html.
const { emojiFor, LEVELS } = require('./levels');

const PHASE_WORD = { A: 'prepare', B1: 'install', B2: 'load', B3: 'exported functions', B4: 'wait' };

/** Findings in level order (🔴 first); the report file keeps the layer order of ARCHITECTURE §5.4. */
const byLevel = (findings) => [...findings].sort((a, b) => LEVELS[a.level].rank - LEVELS[b.level].rank);

function terminalSummary(report, files = {}) {
  const { package: pkg } = report;
  const lines = [];
  lines.push(`${pkg.name} ${pkg.old.version} → ${pkg.new.version}   Verdict: ${report.verdict.text}`);
  lines.push(`  ${report.verdict.reason}`);
  if (!report.findings.length) lines.push('No findings.');
  let previous = [];
  for (const f of byLevel(report.findings)) {
    lines.push(`${emojiFor(f.level)} ${f.title}`);
    if (f.level === 'red') {
      const profiles = ` · profile${f.profiles.length > 1 ? 's' : ''}: ${f.profiles.join(', ')}`;
      const sub = [
        `caused by: ${f.causedBy}${profiles}`,
        `old version: ${f.comparedWithOld}`,
        ...Object.entries(f.details.notSeenIn || {}).map(([p, text]) => `not in ${p}: ${text}`),
        f.details.captured,
      ];
      // Several secrets in one request share these lines: print them once.
      if (sub.join('\n') !== previous.join('\n')) for (const s of sub) lines.push(`   ${s}`);
      else lines.push('   (same cause, old-version check and sink capture as above)');
      previous = sub;
    } else if (f.layer === 'runtime' && f.profiles.length) {
      lines.push(`   caused by: ${f.causedBy || 'unknown'} · profiles: ${f.profiles.join(', ')}`);
    }
  }
  if (report.preExisting.length) lines.push(`Pre-existing (also in ${pkg.old.version}, not blamed on the update): ${report.preExisting.map((p) => p.signature).join(', ')}`);
  const cov = report.coverage;
  const phases = cov.phases.map((p) => PHASE_WORD[p] || p).filter((p) => p !== 'prepare')
    .map((p) => (p === 'exported functions' ? `${cov.functionsCalled} exported function${cov.functionsCalled === 1 ? '' : 's'}` : p));
  lines.push(`Tested: ${phases.join(', ') || 'no phase finished'} · profiles ${cov.profiles.join(' + ')}`);
  if (report.runtime) lines.push(report.runtime.network);
  lines.push(`Not tested: ${cov.notTested.length} limits are listed in the report (for example: code that waits for a date, real encryption).`);
  if (files.html) lines.push(`Report: ${files.html}`);
  if (files.report) lines.push(`JSON:   ${files.report}`);
  return `${lines.join('\n')}\n`;
}

module.exports = { terminalSummary, byLevel };
