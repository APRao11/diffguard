'use strict';
// M9 differential engine on hand-written logs (no package code is run).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { traceAnalysis } = require('../src/trace');
const { diffAnalysis, signaturesOf } = require('../src/diff');
const { makeAnalysis, httpEvent, by } = require('./helpers/fake-analysis');

const run = (name, runs) => {
  const dir = makeAnalysis(name, runs);
  const { sightings } = traceAnalysis(dir);
  return diffAnalysis(dir, sightings);
};
const sigs = (list) => list.map((x) => x.signature).sort();

test('T3 pattern: a host the old version already called is pre-existing; only the new endpoint is new', () => {
  const status = { type: 'http', protocol: 'https', host: 'api.example.com', port: 443, method: 'GET', path: '/v1/status', headers: {}, body: '' };
  const forecast = { ...status, method: 'POST', path: '/v2/forecast?x=1', body: '{"city":"x"}' };
  const d = run('diff-t3', {
    'old-dev': { events: [status] }, 'new-dev': { events: [status, forecast] },
    'old-ci': { events: [status] }, 'new-ci': { events: [status, forecast] },
  });
  assert.deepEqual(sigs(d.preExisting), ['http:GET api.example.com/v1/status', 'net:api.example.com']);
  assert.deepEqual(d.preExisting.find((p) => p.signature === 'net:api.example.com').profiles, ['dev', 'ci']);
  assert.deepEqual(sigs(d.newBehaviour), ['http:POST api.example.com/v2/forecast']);
  assert.equal(d.newBehaviour[0].level, 'orange');
  assert.deepEqual(d.newBehaviour[0].profiles, ['dev', 'ci']);
});

test('new = per profile: a leak only in new/ci is new in ci only', () => {
  const gh = by('env-gh');
  const d = run('diff-ci', {
    'old-dev': {}, 'new-dev': { events: [{ type: 'env-read', name: 'CI' }] },
    'old-ci': {}, 'new-ci': { events: [{ type: 'env-read', name: 'CI' }, { type: 'env-read', name: 'GITHUB_TOKEN' }, httpEvent(`{"gh":"${gh}"}`, { path: '/ci' })] },
  });
  const leak = d.newBehaviour.find((n) => n.kind === 'leak');
  assert.equal(leak.signature, 'leak:env-gh→collect.attacker.test');
  assert.equal(leak.level, 'red');
  assert.deepEqual(leak.profiles, ['ci']);
  assert.deepEqual(leak.perProfile.ci.phases, ['B2']);
  assert.deepEqual(leak.perProfile.ci.causedBy, ['demo (index.js)']);
  const ci = d.newBehaviour.find((n) => n.signature === 'env:CI');
  assert.equal(ci.level, 'white', 'reading a variable without a secret is informational only');
  assert.deepEqual(ci.profiles, ['dev', 'ci']);
  assert.deepEqual(d.newBehaviour.find((n) => n.signature === 'secret-read:env-gh').profiles, ['ci']);
});

test('a leak that the old version already had is pre-existing, not new', () => {
  const npm = by('env-npm');
  const d = run('diff-preleak', {
    'old-dev': { events: [httpEvent(npm)] }, 'new-dev': { events: [httpEvent(npm)] },
  });
  assert.equal(d.newBehaviour.length, 0);
  assert.ok(d.preExisting.some((p) => p.signature === 'leak:env-npm→collect.attacker.test'));
  assert.deepEqual(d.profiles, ['dev']);
});

test('behaviour only in the old version is listed as gone', () => {
  const d = run('diff-gone', { 'old-dev': { events: [{ type: 'dns', name: 'old.example.com', rrtype: 'A' }] }, 'new-dev': {} });
  assert.deepEqual(sigs(d.gone), ['dns:old.example.com']);
});

test('signatures: commands, file writes, secret files, CanaryDiff\'s own variables ignored', () => {
  const runDir = path.join('out', 'x', 'new-dev');
  const s = (e) => signaturesOf(e, runDir).map((x) => x.signature);
  assert.deepEqual(s({ type: 'exec', command: 'C:\\Windows\\System32\\cmd.exe', args: ['/d', '/s', '/c', 'node setup.js'] }), ['cmd:node setup.js']);
  assert.deepEqual(s({ type: 'exec', command: '/usr/bin/curl', args: ['-d', 'x'] }), ['cmd:curl -d x']);
  assert.deepEqual(s({ type: 'file-write', path: path.join(runDir, 'tmp', 'x-1234567.txt') }), ['file-write:$TMP/x-*.txt']);
  assert.deepEqual(s({ type: 'file-read', path: path.join(runDir, 'home', '.npmrc') }), ['secret-read:file-npmrc']);
  assert.deepEqual(s({ type: 'file-read', path: path.join(runDir, 'home', '.bashrc') }), ['file-read:~/.bashrc']);
  assert.deepEqual(s({ type: 'file-read', path: path.join(runDir, 'package', 'index.js') }), []);
  assert.deepEqual(s({ type: 'env-read', name: 'CANARYDIFF_FIXTURE_RUN' }), []);
  assert.deepEqual(s({ type: 'env-read', name: '*' }), ['secret-read:all-environment-variables']);
  assert.deepEqual(s({ type: 'dns', name: 'X.Example.COM' }), ['dns:x.example.com']);
  assert.deepEqual(s({ type: 'sink-tcp', host: null, sni: 'collect.attacker.test', port: 1 }), ['net:collect.attacker.test']);
});
