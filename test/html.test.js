'use strict';
// M10 HTML report: one self-contained file, every untrusted value escaped (no package code is run).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { buildReport } = require('../src/report/build');
const { esc } = require('../src/report/html');
const { makeAnalysis, httpEvent, by } = require('./helpers/fake-analysis');

const EVIL = '<script>alert(1)</script><img src=x onerror=alert(2)>';

function staticReport() {
  return {
    schema: 'canarydiff-report/1', tool: { name: 'canarydiff', version: '0.1.0' }, createdAt: '', mode: 'static-only',
    package: { name: `demo${EVIL}`, old: { version: '1.0.0', source: 'local', path: 'fixtures/x/old' }, new: { version: '1.0.1', source: 'local', path: 'fixtures/x/new' } },
    verdict: {}, counts: {},
    findings: [{ id: 'code.x', level: 'yellow', layer: 'code', kind: 'code-hint', title: `evil.js: ${EVIL}`, where: EVIL, when: null, causedBy: null, profiles: [], comparedWithOld: 'new file', details: {}, evidence: [] }],
    ownCode: { changed: true, filesAdded: [`${EVIL}.js`], filesRemoved: [], filesModified: [] },
    sightings: [], preExisting: [],
    coverage: { layers: ['metadata', 'code'], phases: [], profiles: [], functionsCalled: 0, filesScanned: { old: 1, new: 1 }, parseErrors: [{ version: 'new', file: EVIL, message: EVIL }], notTested: [] },
    advice: [], outDir: 'out/x',
  };
}

test('esc() escapes the five HTML special characters', () => {
  assert.equal(esc(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  assert.equal(esc(null), '');
});

test('report.html escapes package names, titles, file names, hosts, paths and package/file from logs', () => {
  const gh = by('env-gh');
  const dir = makeAnalysis('html-evil', {
    'old-dev': {},
    'new-dev': {
      events: [
        httpEvent(gh, { host: `x${EVIL}.test`, pkg: `pkg${EVIL}`, file: `f${EVIL}.js` }),
        { type: 'exec', command: EVIL, args: [EVIL], envKeys: null, blocked: true },
      ],
    },
  });
  const { files } = buildReport(staticReport(), dir);
  const html = fs.readFileSync(files.html, 'utf8');
  assert.ok(!html.includes('<script'), 'no script tag at all');
  assert.ok(!html.includes('<img'), 'no injected element');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'the text is shown, escaped');
});

test('report.html is self-contained: no external files, no scripts; it has every required section', () => {
  const dir = makeAnalysis('html-sections', { 'old-dev': {}, 'new-dev': { events: [httpEvent(by('env-npm'))] } });
  const { files } = buildReport(staticReport(), dir);
  const html = fs.readFileSync(files.html, 'utf8');
  assert.match(html, /^<!DOCTYPE html>/);
  assert.doesNotMatch(html, /<[^>]*\s(src|href)\s*=/i, 'no element links to another file');
  assert.doesNotMatch(html, /<link|@import|url\(/i);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  for (const section of ['HOLD FOR REVIEW', 'Package and versions', 'Findings by level', 'Metadata changes', 'Pre-existing behaviour',
    'Where the fake secrets were found', 'Coverage: what was tested', 'What was not tested', 'Advice', 'never reached the real network']) {
    assert.ok(html.includes(section), section);
  }
  assert.doesNotMatch(html.replace(/never says "safe"|never &quot;safe&quot;/g, ''), /\bsafe\b/i, 'never claims "safe"');
});
