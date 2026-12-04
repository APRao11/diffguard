'use strict';
// Tests the published-package fetcher with a fake `npm` function and a locally made tarball:
// no network, no real npm calls, and no package code is run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const {
  fetchPublished, lookupDependency, infoFromView, assertName, assertVersion,
} = require('../src/fetch/registry');

const TAR = process.platform === 'win32' && fs.existsSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'))
  ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
  : 'tar';

/** Builds <dir>/<name>-<version>.tgz with a "package/" folder, like npm does. Returns its sha512 integrity. */
function makeTarball(dir, name, version, files) {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-tgz-'));
  fs.mkdirSync(path.join(src, 'package'));
  fs.writeFileSync(path.join(src, 'package', 'package.json'), JSON.stringify({ name, version }));
  for (const [rel, text] of Object.entries(files)) fs.writeFileSync(path.join(src, 'package', rel), text);
  const file = `${name}-${version}.tgz`;
  execFileSync(TAR, ['-czf', file, 'package'], { cwd: src });
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(src, file), path.join(dir, file));
  fs.rmSync(src, { recursive: true, force: true });
  return `sha512-${crypto.createHash('sha512').update(fs.readFileSync(path.join(dir, file))).digest('base64')}`;
}

/** A fake npm: `view` answers from `views`, `pack` copies a prepared tarball into --pack-destination. */
function fakeNpm(store, views, calls = []) {
  return async (args) => {
    calls.push(args.join(' '));
    const spec = args[1];
    if (args[0] === 'view') return JSON.stringify(views[spec]);
    if (args[0] === 'pack') {
      assert.ok(args.includes('--ignore-scripts'), 'npm pack must always use --ignore-scripts');
      const dest = args[args.indexOf('--pack-destination') + 1];
      const file = `${spec.replace('@', '-')}.tgz`;
      fs.copyFileSync(path.join(store, file), path.join(dest, file));
      return JSON.stringify([{ filename: file }]);
    }
    throw new Error(`unexpected npm call ${args.join(' ')}`);
  };
}

test('names and versions are validated before npm is started', () => {
  for (const bad of ['../x', '--foo', 'a b', 'x;rm -rf', 'x&calc', '']) assert.throws(() => assertName(bad), /package name/, bad);
  for (const ok of ['left-pad', '@scope/pkg', 'JSONStream']) assert.doesNotThrow(() => assertName(ok));
  for (const bad of ['^1.0.0', 'latest', '1.0', '1.0.0 && calc', '1.0.0;x']) assert.throws(() => assertVersion(bad), /exact version/, bad);
  assert.doesNotThrow(() => assertVersion('1.2.3-beta.1'));
});

test('infoFromView reads integrity, publish time, publisher (without e-mail) and provenance', () => {
  const info = infoFromView({
    version: '1.0.1',
    time: { '1.0.1': '2026-03-31T00:21:00.000Z' },
    dist: { integrity: 'sha512-abc', attestations: { provenance: { predicateType: 'https://slsa.dev/provenance/v1' } } },
    _npmUser: 'alice <alice@example.com>',
    maintainers: ['bob <bob@example.com>', { name: 'alice', email: 'alice@example.com' }],
  });
  assert.deepEqual(info, {
    integrity: 'sha512-abc', publishedAt: '2026-03-31T00:21:00.000Z', publisher: 'alice', maintainers: ['alice', 'bob'], provenance: true,
  });
  assert.equal(infoFromView({ version: '1.0.0', dist: {} }).provenance, false);
});

test('fetchPublished downloads with --ignore-scripts, verifies integrity, unpacks and removes fixture markers', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-reg-'));
  const store = path.join(tmp, 'store');
  const i1 = makeTarball(store, 'demo-pkg', '1.0.0', { 'index.js': '// old\n' });
  const i2 = makeTarball(store, 'demo-pkg', '1.0.1', { 'index.js': '// new\n', '.canarydiff-fixture': 'trying to unlock local-demo' });
  const views = {
    'demo-pkg@1.0.0': { name: 'demo-pkg', version: '1.0.0', dist: { integrity: i1, attestations: { provenance: {} } }, _npmUser: 'alice <a@example.com>', time: { '1.0.0': '2026-01-01T00:00:00.000Z' } },
    'demo-pkg@1.0.1': { name: 'demo-pkg', version: '1.0.1', dist: { integrity: i2 }, _npmUser: 'mallory <m@example.com>', time: { '1.0.1': '2026-02-01T00:00:00.000Z' } },
  };
  const calls = [];
  const r = await fetchPublished('demo-pkg', '1.0.0', '1.0.1', { outDir: path.join(tmp, 'out'), npm: fakeNpm(store, views, calls) });

  assert.equal(r.old.source, 'registry');
  assert.equal(r.new.integrity, i2);
  assert.equal(r.old.provenance, true);
  assert.equal(r.new.publisher, 'mallory');
  assert.equal(fs.readFileSync(path.join(r.new.dir, 'index.js'), 'utf8'), '// new\n');
  assert.deepEqual(r.new.fixtureMarkersRemoved, ['.canarydiff-fixture']);
  assert.equal(fs.existsSync(path.join(r.new.dir, '.canarydiff-fixture')), false);
  assert.ok(calls.every((c) => c.startsWith('view ') || c.startsWith('pack ')), 'only npm view and npm pack are used');

  const { analyseStatic } = require('../src/static');
  const report = await analyseStatic(r);
  const kinds = report.findings.map((f) => f.kind).sort();
  assert.deepEqual(kinds, ['fixture-marker-in-download', 'provenance-lost', 'publisher-changed']);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('a tarball that does not match the registry integrity is rejected', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-reg-'));
  const store = path.join(tmp, 'store');
  makeTarball(store, 'demo-pkg', '1.0.0', {});
  const views = { 'demo-pkg@1.0.0': { name: 'demo-pkg', version: '1.0.0', dist: { integrity: 'sha512-AAAA' } } };
  await assert.rejects(
    fetchPublished('demo-pkg', '1.0.0', '1.0.0', { outDir: path.join(tmp, 'out'), npm: fakeNpm(store, views) }),
    /Integrity check failed/,
  );
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('lookupDependency returns scripts for registry ranges and ignores unsafe or non-registry specs', async () => {
  const views = { 'plain-crypto-js@^4.2.1': [{ version: '4.2.0', scripts: {} }, { version: '4.2.1', scripts: { postinstall: 'node setup.js' }, time: { '4.2.1': '2026-03-30T00:00:00.000Z' } }] };
  const npm = async (args) => JSON.stringify(views[args[1]]);
  assert.deepEqual(await lookupDependency('plain-crypto-js', '^4.2.1', npm), { version: '4.2.1', scripts: { postinstall: 'node setup.js' }, publishedAt: '2026-03-30T00:00:00.000Z' });
  assert.equal(await lookupDependency('x', 'git+https://github.com/a/b.git', npm), null);
  assert.equal(await lookupDependency('x', '--registry=http://evil', npm), null);
  assert.equal(await lookupDependency('bad name', '1.0.0', npm), null);
});
