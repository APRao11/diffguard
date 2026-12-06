'use strict';
// M10: the report for people (brief §10.10): ONE self-contained HTML file (no scripts, no external files,
// opens offline). Package content and logs are UNTRUSTED: every value from them goes through esc().

const { LEVELS } = require('./levels');
const { byLevel } = require('./summary');

/** HTML-escapes any value. Used for everything that is not a fixed string written in this file. */
function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const PHASE_NAMES = { A: 'A prepare', B1: 'B1 install scripts', B2: 'B2 load', B3: 'B3 exported functions', B4: 'B4 wait' };
const LEVEL_ORDER = ['red', 'orange', 'yellow', 'white'];
const LAYER_NAMES = { metadata: 'metadata', code: 'code (static hint)', runtime: 'runtime (observed)' };

/** Shortens a fake secret for tables (full values are in report.json and sightings.json). */
const shortCanary = (v) => (String(v).length > 14 ? `${String(v).slice(0, 10)}…` : String(v));

const CSS = `
  :root { --red:#b42318; --orange:#b54708; --yellow:#8a6d00; --white:#475467; --ink:#101828; --muted:#475467; --line:#d0d5dd; --bg:#f9fafb; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--ink); background: var(--bg); }
  main { max-width: 980px; margin: 0 auto; padding: 24px 20px 48px; }
  h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 18px; margin: 32px 0 10px; border-bottom: 1px solid var(--line); padding-bottom: 4px; }
  h3 { font-size: 15px; margin: 0 0 8px; }
  .meta { color: var(--muted); font-size: 13px; }
  .verdict { margin: 18px 0; padding: 16px 18px; border-radius: 10px; border: 2px solid; background: #fff; }
  .verdict .code { font-size: 20px; font-weight: 700; letter-spacing: .3px; }
  .v-HOLD_FOR_REVIEW { border-color: var(--red); } .v-HOLD_FOR_REVIEW .code { color: var(--red); }
  .v-REVIEW_RECOMMENDED { border-color: var(--orange); } .v-REVIEW_RECOMMENDED .code { color: var(--orange); }
  .v-NO_NEW_RISKY_BEHAVIOUR_OBSERVED { border-color: var(--white); } .v-NO_NEW_RISKY_BEHAVIOUR_OBSERVED .code { color: var(--white); }
  .counts span { display: inline-block; margin-right: 14px; font-size: 14px; }
  .finding { background: #fff; border: 1px solid var(--line); border-left: 6px solid; border-radius: 8px; padding: 12px 14px; margin: 10px 0; }
  .l-red { border-left-color: var(--red); } .l-orange { border-left-color: var(--orange); } .l-yellow { border-left-color: #e5b800; } .l-white { border-left-color: #98a2b3; }
  table { border-collapse: collapse; width: 100%; font-size: 13.5px; background: #fff; }
  th, td { text-align: left; vertical-align: top; padding: 5px 8px; border: 1px solid var(--line); }
  th { background: #f2f4f7; font-weight: 600; }
  .kv th { width: 190px; }
  code, .mono { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 12.5px; overflow-wrap: anywhere; }
  .note { background: #ecfdf3; border: 1px solid #abefc6; border-radius: 6px; padding: 6px 10px; margin: 8px 0 0; font-size: 13.5px; }
  .warn { background: #fffaeb; border: 1px solid #fedf89; border-radius: 6px; padding: 6px 10px; margin: 8px 0 0; font-size: 13.5px; }
  ul { margin: 6px 0; padding-left: 22px; } li { margin: 2px 0; }
  .ok { color: #067647; } .bad { color: var(--red); }
  details { margin-top: 8px; } summary { cursor: pointer; color: var(--muted); font-size: 13px; }
  footer { margin-top: 36px; color: var(--muted); font-size: 12.5px; }
  @media print { body { background: #fff; } details { display: block; } }
`;

function kvTable(rows) {
  const body = rows.filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v, raw]) => `<tr><th>${esc(k)}</th><td>${raw ? v : esc(v)}</td></tr>`).join('');
  return `<table class="kv">${body}</table>`;
}

function evidenceList(f) {
  if (!f.evidence || !f.evidence.length) return '';
  const refs = f.evidence.flatMap((e) => (e.evidence ? e.evidence : [e])).filter((e) => e && e.log);
  const unique = [...new Set(refs.map((e) => `${e.log} line ${e.line}`))];
  if (!unique.length) return '';
  return `<details><summary>Evidence: ${unique.length} log line${unique.length === 1 ? '' : 's'}</summary><ul>${unique.map((u) => `<li><code>${esc(u)}</code></li>`).join('')}</ul></details>`;
}

function findingCard(f, report) {
  const phase = f.when ? f.when.split(', ').map((p) => PHASE_NAMES[p] || p).join(', ') : 'not run (static finding)';
  const rows = [
    ['What', f.title],
    ['Where', f.where],
    ['When (phase)', phase],
    ['Profiles', f.profiles && f.profiles.length ? f.profiles.join(', ') : (f.layer === 'runtime' ? '' : 'not applicable (static)')],
    ['Caused by', f.causedBy],
    [`Compared with ${report.package.old.version}`, f.comparedWithOld],
    ['Layer', LAYER_NAMES[f.layer] || f.layer],
  ];
  let extra = '';
  if (f.level === 'red' && f.details) {
    rows.splice(2, 0, ['Secret', f.details.sourceLabel], ['Disguise (form)', `${(f.details.forms || []).join(', ')}${f.details.joined ? ' (joined from several requests)' : ''}`],
      ['Channel', (f.details.channels || []).join(', ')], ['Destination', (f.details.destinations || []).join(', ')]);
    extra += `<p class="note">${esc(f.details.captured)}</p>`;
    for (const [p, text] of Object.entries(f.details.notSeenIn || {})) extra += `<p class="warn">Not seen in the <b>${esc(p)}</b> profile: ${esc(text)}</p>`;
    const rel = f.details.relatedBehaviour || [];
    if (rel.length) extra += `<details><summary>Related new behaviour of the same package and phase (${rel.length})</summary><ul>${rel.map((r) => `<li><code>${esc(r.signature)}</code> · ${esc(r.profiles.join(', '))}</li>`).join('')}</ul></details>`;
  }
  if (f.layer === 'code') extra += '<p class="meta">A code hint shows what the code <i>could</i> do. It is not proof that it happened.</p>';
  return `<div class="finding l-${esc(f.level)}"><h3>${LEVELS[f.level].emoji} ${esc(f.title)}</h3>${kvTable(rows)}${extra}${evidenceList(f)}</div>`;
}

function runsTable(report) {
  const runs = (report.runtime && report.runtime.runs) || [];
  if (!runs.length) return '<p>No runs.</p>';
  const head = `<tr><th>Run</th>${Object.keys(PHASE_NAMES).map((p) => `<th>${esc(p)}</th>`).join('')}<th>Events</th><th>At sink</th><th>Functions called</th><th>Connections (all to sink?)</th></tr>`;
  const body = runs.map((r) => {
    const cells = Object.keys(PHASE_NAMES).map((p) => {
      const ph = r.phases[p];
      if (!ph) return '<td>–</td>';
      if (ph.timedOut) return '<td class="bad">⏱ time limit</td>';
      return ph.ok ? `<td class="ok">✔${ph.ms !== undefined ? ` <span class="meta">${esc(Math.round(ph.ms / 100) / 10)} s</span>` : ''}</td>` : '<td class="bad">✖</td>';
    }).join('');
    const net = `${esc(r.connections)} (${r.connectionsOutsideSink ? '<span class="bad">NO</span>' : '<span class="ok">yes</span>'})`;
    const errors = r.errors && r.errors.length ? `<tr><td></td><td colspan="9" class="bad">${r.errors.map(esc).join('<br>')}</td></tr>` : '';
    return `<tr><td><b>${esc(r.run)}</b></td>${cells}<td>${esc(r.events)}</td><td>${esc(r.sinkEntries)}</td><td>${esc(r.functionsCalled)}</td><td>${net}</td></tr>${errors}`;
  }).join('');
  return `<table>${head}${body}</table>`;
}

function sightingsTable(report) {
  if (!report.sightings.length) return '<p>No fake secret was found in any exit of any run.</p>';
  const head = '<tr><th>Secret (fake)</th><th>Source</th><th>Form</th><th>Channel</th><th>Destination</th><th>Run</th><th>Phase</th><th>Sent by</th><th>Log lines</th></tr>';
  const body = report.sightings.map((s) => `<tr><td class="mono">${esc(shortCanary(s.canary))}</td><td>${esc(s.source)}</td><td>${esc(s.form)}${s.joined ? ' (joined)' : ''}</td>`
    + `<td>${esc(s.channel)}</td><td class="mono">${esc(s.destination)}</td><td>${esc(s.run)}</td><td>${esc(s.phase)}</td>`
    + `<td>${esc(s.pkg ? `${s.pkg}${s.file ? ` (${s.file})` : ''}` : 'unknown')}</td><td class="mono">${s.evidence.map((e) => esc(`${e.log}:${e.line}`)).join('<br>')}</td></tr>`).join('');
  return `<table>${head}${body}</table>`;
}

function versionRows(v, label) {
  return [
    [`${label} version`, v.version],
    ['Source', v.source === 'local' ? `local folder ${v.path || ''}` : `npm registry`],
    ['Integrity', v.integrity || (v.source === 'local' ? 'not applicable (local folder)' : 'unknown')],
    ...(v.source === 'local' ? [] : [['Published', v.publishedAt], ['Publisher', v.publisher], ['Provenance', v.provenance === null ? 'unknown' : String(v.provenance)]]),
  ];
}

/** The whole report as one HTML document. */
function renderHtml(report) {
  const { package: pkg, verdict, counts, coverage } = report;
  const findings = byLevel(report.findings);
  const groups = LEVEL_ORDER.map((level) => {
    const list = findings.filter((f) => f.level === level);
    if (!list.length) return '';
    return `<h3 style="margin-top:18px">${LEVELS[level].emoji} ${esc(LEVELS[level].label)} (${list.length})</h3>${list.map((f) => findingCard(f, report)).join('')}`;
  }).join('');
  const metadata = report.findings.filter((f) => f.layer === 'metadata');
  const own = report.ownCode || {};
  const ownText = own.changed
    ? [own.filesModified.length && `modified: ${own.filesModified.join(', ')}`, own.filesAdded.length && `added: ${own.filesAdded.join(', ')}`, own.filesRemoved.length && `removed: ${own.filesRemoved.join(', ')}`].filter(Boolean).join(' · ')
    : 'unchanged';
  const gone = (report.runtime && report.runtime.gone) || [];

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>CanaryDiff report · ${esc(pkg.name)} ${esc(pkg.old.version)} → ${esc(pkg.new.version)}</title>
<style>${CSS}</style>
</head>
<body><main>
<h1>CanaryDiff report · ${esc(pkg.name)} ${esc(pkg.old.version)} → ${esc(pkg.new.version)}</h1>
<div class="meta">Created ${esc(report.createdAt)} · ${esc(report.tool.name)} ${esc(report.tool.version)} · mode <b>${esc(report.mode)}</b>${report.mode === 'local-demo' ? ' (the team\'s own test fixture; every destination was redirected to a local fake server)' : ''}${report.mode === 'docker' ? ' (GitHub Actions: dependencies downloaded with install scripts off, then each run in a fresh Docker container with no network, non-root, limited resources; every destination went to a fake server inside it)' : ''}</div>

<div class="verdict v-${esc(verdict.code)}">
  <div class="code">${esc(verdict.text)}</div>
  <div>${esc(verdict.reason)}</div>
  <div class="counts" style="margin-top:8px">${LEVEL_ORDER.map((l) => `<span>${LEVELS[l].emoji} ${esc(LEVELS[l].label)}: <b>${esc(counts[l])}</b></span>`).join('')}</div>
  <div class="meta" style="margin-top:6px">CanaryDiff never says "safe". 🔴 = a fake secret was seen leaving, new in this version · 🟠 = new behaviour seen while running · 🟡 = code hint (not proof) · ⚪ = informational.</div>
</div>

<h2>Package and versions</h2>
${kvTable([['Package', pkg.name], ...versionRows(pkg.old, 'Old'), ...versionRows(pkg.new, 'New')])}

<h2>Findings by level</h2>
${groups || '<p>No findings: nothing new was observed under the tested conditions. This is not a guarantee of safety (see "What was not tested").</p>'}

<h2>Metadata changes</h2>
${metadata.length ? `<ul>${metadata.map((f) => `<li>${LEVELS[f.level].emoji} ${esc(f.title)}${f.where ? ` · <span class="meta">${esc(f.where)}</span>` : ''}</li>`).join('')}</ul>` : '<p>No metadata changes found (dependencies, install scripts, binaries, size).</p>'}
<p>Package's own code: ${esc(ownText)}</p>

<h2>Pre-existing behaviour (also in ${esc(pkg.old.version)})</h2>
${report.preExisting.length ? `<p>Seen in both versions under identical conditions, so not blamed on the update, but shown so that you can judge it.</p><ul>${report.preExisting.map((p) => `<li><code>${esc(p.signature)}</code> · profiles ${esc(p.profiles.join(', '))}</li>`).join('')}</ul>` : '<p>None: the old version showed no runtime behaviour that the new one repeats.</p>'}
${gone.length ? `<p>Only in ${esc(pkg.old.version)} (gone in ${esc(pkg.new.version)}):</p><ul>${gone.map((g) => `<li><code>${esc(g.signature)}</code> · profiles ${esc(g.profiles.join(', '))}</li>`).join('')}</ul>` : ''}

<h2>Where the fake secrets were found (sightings)</h2>
<p class="meta">Each fake secret is unique, so a find shows exactly which one left, in what disguise, to where and when. Full values: <code>report.json</code> / <code>sightings.json</code>.</p>
${sightingsTable(report)}

<h2>Coverage: what was tested</h2>
${kvTable([
    ['Layers', coverage.layers.join(', ')],
    ['Phases that finished in every run', coverage.phases.map((p) => PHASE_NAMES[p] || p).join(', ') || 'none'],
    ['Profiles', coverage.profiles.map((p) => (p === 'dev' ? 'dev (developer: secrets in variables and home files)' : p === 'ci' ? 'ci (CI=true: secrets in variables only)' : p)).join('; ')],
    ['Exported functions called', coverage.functionsCalled],
    ['Files scanned (old / new)', `${coverage.filesScanned.old} / ${coverage.filesScanned.new}`],
    ['Network', report.runtime ? report.runtime.network : ''],
  ])}
${coverage.parseErrors.length ? `<p class="warn">Files that could not be parsed: ${coverage.parseErrors.map((e) => esc(`${e.version}: ${e.file} (${e.message})`)).join('; ')}</p>` : ''}
<h3 style="margin-top:14px">Runs</h3>
${runsTable(report)}

<h2>What was not tested</h2>
<ul>${coverage.notTested.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>

<h2>Advice</h2>
<ul>${report.advice.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>

<footer>CanaryDiff (MIT licence) · report format <code>${esc(report.schema)}</code> · analysis folder <code>${esc(report.outDir)}</code>. All secrets shown are fakes created for this analysis.</footer>
</main></body>
</html>
`;
}

module.exports = { renderHtml, esc };
