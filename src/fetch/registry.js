'use strict';
// M1 package fetcher, published versions (brief §10.1). Uses ONLY:
//   npm view <pkg>@<ver> --json                                   (registry information)
//   npm pack <pkg>@<ver> --ignore-scripts --pack-destination <dir> (downloads the tarball)
//   tar -xzf <file>                                                (unpacks it)
// No package code is ever run. npm is started without a shell, and names/versions are validated first.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const {
  FIXTURE_MARKER, readManifest, listFiles, assertSafeOut, runName,
} = require('./files');

const execFileAsync = promisify(execFile);

const NAME_RE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[A-Za-z0-9][A-Za-z0-9._~-]*$/;
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const RANGE_RE = /^[0-9A-Za-z.^~<>=|* +-]+$/;

function assertName(name) {
  if (typeof name !== 'string' || name.length > 214 || !NAME_RE.test(name)) throw new Error(`Not a valid npm package name: ${JSON.stringify(name)}`);
}
function assertVersion(version) {
  if (typeof version !== 'string' || !VERSION_RE.test(version)) {
    throw new Error(`Not an exact version: ${JSON.stringify(version)} (use for example 1.2.0, not a range or tag)`);
  }
}

/** How to start npm without a shell: node + npm-cli.js. */
function npmCommand() {
  const candidates = [
    process.env.npm_execpath,
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  for (const c of candidates) {
    if (c && /npm-cli\.js$/.test(c) && fs.existsSync(c)) return { file: process.execPath, prefix: [c] };
  }
  if (process.platform !== 'win32') return { file: 'npm', prefix: [] };
  throw new Error('Could not find npm-cli.js next to node.exe; is npm installed with Node.js?');
}

/** Runs npm with the given arguments (no shell). Lifecycle scripts are switched off in every case. */
async function runNpm(args, { cwd } = {}) {
  const { file, prefix } = npmCommand();
  const env = {
    ...process.env,
    npm_config_ignore_scripts: 'true',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_update_notifier: 'false',
  };
  const { stdout } = await execFileAsync(file, [...prefix, ...args], {
    cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 180000, windowsHide: true,
  });
  return stdout;
}

function tarCommand() {
  const windowsTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  return process.platform === 'win32' && fs.existsSync(windowsTar) ? windowsTar : 'tar';
}

/** Publisher name without the e-mail address ("alice <a@x>" or { name: "alice" } -> "alice"). */
function personName(p) {
  if (!p) return null;
  if (typeof p === 'string') return p.replace(/\s*<[^>]*>\s*/g, '').replace(/\s*\([^)]*\)\s*/g, '').trim() || null;
  return p.name || null;
}

/** Extracts what M2 needs from `npm view <pkg>@<ver> --json`. */
function infoFromView(view) {
  const dist = view.dist || {};
  const npmUser = view._npmUser;
  return {
    integrity: dist.integrity || (dist.shasum ? `sha1:${dist.shasum}` : null),
    publishedAt: (view.time && view.time[view.version]) || null,
    publisher: personName(npmUser),
    maintainers: Array.isArray(view.maintainers) ? view.maintainers.map(personName).filter(Boolean).sort() : null,
    provenance: Boolean((dist.attestations && dist.attestations.provenance) || (npmUser && typeof npmUser === 'object' && npmUser.trustedPublisher)),
  };
}

/** Checks the downloaded file against the registry's hash (sha512 integrity, or the old sha1 shasum). */
function verifyIntegrity(file, dist = {}) {
  const bytes = fs.readFileSync(file);
  if (typeof dist.integrity === 'string' && dist.integrity.startsWith('sha512-')) {
    const actual = `sha512-${crypto.createHash('sha512').update(bytes).digest('base64')}`;
    if (actual !== dist.integrity) throw new Error(`Integrity check failed for ${path.basename(file)}: expected ${dist.integrity}, got ${actual}`);
    return actual;
  }
  if (typeof dist.shasum === 'string') {
    const actual = crypto.createHash('sha1').update(bytes).digest('hex');
    if (actual !== dist.shasum) throw new Error(`Checksum failed for ${path.basename(file)}`);
    return `sha1:${actual}`;
  }
  return null;
}

/** Unpacks a .tgz into destDir (the tarball's single top folder, usually "package/", becomes destDir). */
async function unpack(tgzFile, destDir) {
  const tmp = `${destDir}.unpack`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  // Relative file name + cwd: works with Windows bsdtar and GNU tar (which misreads "C:" in -f paths).
  await execFileAsync(tarCommand(), ['-xzf', path.basename(tgzFile), '-C', path.resolve(tmp)], { cwd: path.dirname(tgzFile), windowsHide: true });
  const entries = fs.readdirSync(tmp, { withFileTypes: true });
  if (entries.length !== 1 || !entries[0].isDirectory()) throw new Error(`Unexpected tarball layout in ${path.basename(tgzFile)}`);
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.renameSync(path.join(tmp, entries[0].name), destDir);
  fs.rmSync(tmp, { recursive: true, force: true });
}

/** Deletes any fixture marker from a download, so it can never unlock local-demo mode (ARCHITECTURE.md §8). */
function removeFixtureMarkers(dir) {
  const removed = [];
  for (const f of listFiles(dir)) {
    if (path.basename(f.rel) === FIXTURE_MARKER) {
      fs.rmSync(f.abs, { force: true });
      removed.push(f.rel);
    }
  }
  return removed;
}

function parseJsonOutput(text, what) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Unexpected output from ${what}`);
  }
}

async function fetchVersion(name, version, outDir, which, npm) {
  const view = parseJsonOutput(await npm(['view', `${name}@${version}`, '--json']), 'npm view');
  const meta = Array.isArray(view) ? view[view.length - 1] : view;
  if (!meta || meta.version !== version) throw new Error(`Version ${name}@${version} was not found in the npm registry`);

  const tarballs = path.join(outDir, 'tarballs');
  const packed = parseJsonOutput(
    await npm(['pack', `${name}@${version}`, '--ignore-scripts', '--pack-destination', tarballs, '--json'], { cwd: tarballs }),
    'npm pack',
  );
  const tgz = path.join(tarballs, packed[0] && packed[0].filename ? path.basename(packed[0].filename) : '');
  if (!fs.existsSync(tgz) || !fs.statSync(tgz).isFile()) throw new Error(`npm pack did not produce a tarball for ${name}@${version}`);
  const verified = verifyIntegrity(tgz, meta.dist);

  const dir = path.join(outDir, which);
  await unpack(tgz, dir);
  const fixtureMarkersRemoved = removeFixtureMarkers(dir);
  const manifest = readManifest(dir);
  if (manifest.name !== name || manifest.version !== version) {
    throw new Error(`The tarball's package.json says ${manifest.name}@${manifest.version}, expected ${name}@${version}`);
  }
  return {
    name,
    version,
    source: 'registry',
    path: `${name}@${version}`,
    dir,
    manifest,
    isFixture: false,
    ...infoFromView(meta),
    integrity: verified || infoFromView(meta).integrity,
    tarball: path.basename(tgz),
    fixtureMarkersRemoved,
  };
}

/**
 * @returns {{ outDir, old, new, lookupDependency }}  old/new: version info (ARCHITECTURE.md §5.4)
 * options.npm: function (args, { cwd }) => Promise<stdout>, replaceable in tests.
 */
async function fetchPublished(name, oldVersion, newVersion, { outDir, npm = runNpm } = {}) {
  assertName(name);
  assertVersion(oldVersion);
  assertVersion(newVersion);
  const out = assertSafeOut(outDir || path.join('out', runName(name, oldVersion, newVersion)), []);
  for (const sub of ['old', 'new', 'tarballs']) fs.rmSync(path.join(out, sub), { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'tarballs'), { recursive: true });

  const result = { outDir: out };
  result.old = await fetchVersion(name, oldVersion, out, 'old', npm);
  result.new = await fetchVersion(name, newVersion, out, 'new', npm);
  result.lookupDependency = (depName, spec) => lookupDependency(depName, spec, npm);
  return result;
}

/**
 * Registry information for a dependency range (used by M2 to find install scripts of new
 * dependencies, the Axios lesson). Returns { version, scripts, publishedAt } or null.
 */
async function lookupDependency(name, spec, npm = runNpm) {
  try {
    assertName(name);
    if (typeof spec !== 'string' || spec.startsWith('-') || !RANGE_RE.test(spec)) return null;
    const view = parseJsonOutput(await npm(['view', `${name}@${spec.trim()}`, '--json']), 'npm view');
    const meta = Array.isArray(view) ? view[view.length - 1] : view;
    if (!meta || !meta.version) return null;
    return { version: meta.version, scripts: meta.scripts || {}, publishedAt: (meta.time && meta.time[meta.version]) || null };
  } catch {
    return null;
  }
}

module.exports = {
  fetchPublished, lookupDependency, infoFromView, verifyIntegrity, assertName, assertVersion, runNpm, unpack,
};
