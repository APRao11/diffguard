'use strict';
// M2 metadata differ (brief §10.2, decision N2). Compares package.json files, local `file:`
// dependencies, registry information and file lists. Never runs package code.

const fs = require('node:fs');
const path = require('node:path');
const { listFiles, isInside, FIXTURE_MARKER } = require('../fetch/files');

const DEP_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies'];
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall'];
const BINARY_EXTENSIONS = ['.node', '.exe', '.dll', '.so', '.dylib', '.sh', '.bat', '.cmd', '.ps1', '.bin', '.wasm'];
const SIZE_FACTOR = 10;
const SIZE_MIN_GROWTH = 50 * 1024;
const MAX_FILE_DEP_DEPTH = 3;
const MAX_REGISTRY_LOOKUPS = 20;

function finding({ id, level, kind, title, where = null, causedBy = null, comparedWithOld, details = {} }) {
  return { id, level, layer: 'metadata', kind, title, where, when: null, causedBy, profiles: [], comparedWithOld, details, evidence: [] };
}

/** name -> { spec, field } over all install-relevant dependency fields (first field wins). */
function dependencyMap(manifest) {
  const map = new Map();
  for (const field of DEP_FIELDS) {
    for (const [name, spec] of Object.entries((manifest && manifest[field]) || {})) {
      if (!map.has(name)) map.set(name, { spec: String(spec), field });
    }
  }
  return map;
}

function installScripts(manifest) {
  const scripts = (manifest && manifest.scripts) || {};
  const out = {};
  for (const s of INSTALL_SCRIPTS) if (typeof scripts[s] === 'string') out[s] = scripts[s];
  return out;
}

function isLocalSpec(spec) {
  return spec.startsWith('file:') || spec.startsWith('./') || spec.startsWith('../');
}

/**
 * Resolves a local `file:` dependency to a folder inside the package.
 * Returns { dir, manifest } or { problem } (outside the package, missing, unreadable).
 */
function resolveFileDependency(packageRoot, fromDir, spec) {
  const target = path.resolve(fromDir, spec.replace(/^file:/, ''));
  if (!isInside(target, packageRoot)) return { problem: 'points outside the package folder, so it was not inspected' };
  try {
    return { dir: target, manifest: JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8')) };
  } catch {
    return { problem: 'has no readable package.json, so it was not inspected' };
  }
}

/**
 * All local `file:` packages reachable from a package (up to 3 levels deep).
 * Returns { packages: Map(name -> { dir, manifest, parent }), problems: [{ name, spec, parent, problem }] }.
 */
function collectFilePackages(info) {
  const packages = new Map();
  const problems = [];
  const visit = (dir, manifest, parent, depth) => {
    if (depth > MAX_FILE_DEP_DEPTH) return;
    for (const [name, { spec }] of dependencyMap(manifest)) {
      if (!isLocalSpec(spec) || packages.has(name)) continue;
      const r = resolveFileDependency(info.dir, dir, spec);
      if (r.problem) { problems.push({ name, spec, parent, problem: r.problem }); continue; }
      packages.set(name, { dir: r.dir, manifest: r.manifest, parent });
      visit(r.dir, r.manifest, name, depth + 1);
    }
  };
  visit(info.dir, info.manifest, null, 1);
  return { packages, problems };
}

function versionLabel(info) {
  return info.version || 'the old version';
}

/** Compares the install scripts of one package (old manifest may be null). */
function scriptFindings({ oldManifest, newManifest, who, oldInfo }) {
  const out = [];
  const before = installScripts(oldManifest);
  const after = installScripts(newManifest);
  for (const [script, command] of Object.entries(after)) {
    const isDep = who !== null;
    const base = isDep ? `meta.dep-install-script.${who}.${script}` : `meta.install-script.${script}`;
    const where = `${isDep ? `${who}/` : ''}package.json → scripts.${script}`;
    if (!(script in before)) {
      out.push(finding({
        id: base,
        level: 'yellow',
        kind: isDep ? 'dependency-install-script' : 'new-install-script',
        title: isDep ? `New install script in dependency ${who}: ${command}` : `New install script (${script}): ${command}`,
        where,
        causedBy: who,
        comparedWithOld: isDep
          ? (oldManifest ? `${who} had no ${script} script in ${versionLabel(oldInfo)}` : `${who} is not a dependency of ${versionLabel(oldInfo)}`)
          : `No ${script} script in ${versionLabel(oldInfo)}`,
        details: { ...(isDep ? { dependency: who } : {}), script, command, oldCommand: null },
      }));
    } else if (before[script] !== command) {
      out.push(finding({
        id: `${base}.changed`,
        level: 'yellow',
        kind: isDep ? 'dependency-install-script' : 'install-script-changed',
        title: isDep ? `Install script changed in dependency ${who} (${script}): ${command}` : `Install script changed (${script}): ${command}`,
        where,
        causedBy: who,
        comparedWithOld: `Was: ${before[script]}`,
        details: { ...(isDep ? { dependency: who } : {}), script, command, oldCommand: before[script] },
      }));
    }
  }
  return out;
}

async function registryLookups(oldDeps, newDeps, lookupDependency, oldInfo) {
  const out = [];
  if (typeof lookupDependency !== 'function') return out;
  let budget = MAX_REGISTRY_LOOKUPS;
  for (const [name, { spec }] of newDeps) {
    if (isLocalSpec(spec)) continue;
    const before = oldDeps.get(name);
    if (before && before.spec === spec) continue;
    if (budget <= 0) break;
    budget -= 1;
    const now = await lookupDependency(name, spec);
    if (!now) continue;
    let oldManifest = null; // null = not a dependency of the old version
    if (before) {
      if (isLocalSpec(before.spec) || budget <= 0) continue;
      budget -= 1;
      oldManifest = await lookupDependency(name, before.spec);
      if (!oldManifest) continue; // unknown old state: do not guess
    }
    out.push(...scriptFindings({ oldManifest, newManifest: now, who: name, oldInfo }));
  }
  return out;
}

/**
 * @param oldInfo, newInfo  version info from M1 (dir, manifest, version, source, publisher, maintainers, provenance)
 * @param options.lookupDependency  optional async (name, spec) => { version, scripts, publishedAt } | null (published packages)
 * @returns Promise<finding[]>
 */
async function diffMetadata(oldInfo, newInfo, { lookupDependency } = {}) {
  const findings = [];
  const oldDeps = dependencyMap(oldInfo.manifest);
  const newDeps = dependencyMap(newInfo.manifest);
  const oldFile = collectFilePackages(oldInfo);
  const newFile = collectFilePackages(newInfo);

  // 1. Dependencies added or changed (top level).
  for (const [name, { spec, field }] of newDeps) {
    const before = oldDeps.get(name);
    const local = newFile.packages.get(name);
    if (!before) {
      const version = local ? local.manifest.version : null;
      findings.push(finding({
        id: `meta.new-dependency.${name}`,
        level: 'white',
        kind: 'new-dependency',
        title: `New dependency: ${name}@${version || spec}`,
        where: `package.json → ${field}`,
        comparedWithOld: `Not a dependency of ${versionLabel(oldInfo)}`,
        details: { name, spec, version, field },
      }));
    } else if (before.spec !== spec) {
      findings.push(finding({
        id: `meta.dependency-changed.${name}`,
        level: 'white',
        kind: 'dependency-changed',
        title: `Dependency version changed: ${name} ${before.spec} → ${spec}`,
        where: `package.json → ${field}`,
        comparedWithOld: `${versionLabel(oldInfo)} used ${name}@${before.spec}`,
        details: { name, oldSpec: before.spec, spec, field },
      }));
    }
  }

  // 2. New dependencies of local file: dependencies (deeper levels).
  for (const [name, pkg] of newFile.packages) {
    if (pkg.parent === null || oldFile.packages.has(name)) continue;
    findings.push(finding({
      id: `meta.new-dependency.${pkg.parent}.${name}`,
      level: 'white',
      kind: 'new-dependency',
      title: `New dependency of ${pkg.parent}: ${name}@${pkg.manifest.version || '?'}`,
      where: `${pkg.parent}/package.json`,
      causedBy: pkg.parent,
      comparedWithOld: `Not present in ${versionLabel(oldInfo)}`,
      details: { name, version: pkg.manifest.version || null, parent: pkg.parent },
    }));
  }
  for (const p of newFile.problems) {
    findings.push(finding({
      id: `meta.dependency-not-inspected.${p.name}`,
      level: 'white',
      kind: 'dependency-not-inspected',
      title: `Local dependency ${p.name} (${p.spec}) ${p.problem}`,
      where: p.parent ? `${p.parent}/package.json` : 'package.json',
      causedBy: p.parent,
      comparedWithOld: '—',
      details: p,
    }));
  }

  // 3. Install scripts: the package's own, then those of local file: dependencies, then registry lookups.
  findings.push(...scriptFindings({ oldManifest: oldInfo.manifest, newManifest: newInfo.manifest, who: null, oldInfo }));
  for (const [name, pkg] of newFile.packages) {
    const before = oldFile.packages.get(name);
    findings.push(...scriptFindings({ oldManifest: before ? before.manifest : null, newManifest: pkg.manifest, who: name, oldInfo }));
  }
  findings.push(...await registryLookups(oldDeps, newDeps, lookupDependency, oldInfo));

  // 4. Publisher, maintainers, provenance (published packages only; null for local folders).
  if (oldInfo.publisher && newInfo.publisher && oldInfo.publisher !== newInfo.publisher) {
    findings.push(finding({
      id: 'meta.publisher-changed',
      level: 'white',
      kind: 'publisher-changed',
      title: `Published by a different account: ${oldInfo.publisher} → ${newInfo.publisher}`,
      where: 'registry: _npmUser',
      comparedWithOld: `${versionLabel(oldInfo)} was published by ${oldInfo.publisher}`,
      details: { old: oldInfo.publisher, new: newInfo.publisher },
    }));
  }
  if (Array.isArray(oldInfo.maintainers) && Array.isArray(newInfo.maintainers)) {
    const added = newInfo.maintainers.filter((m) => !oldInfo.maintainers.includes(m));
    const removed = oldInfo.maintainers.filter((m) => !newInfo.maintainers.includes(m));
    if (added.length || removed.length) {
      findings.push(finding({
        id: 'meta.maintainers-changed',
        level: 'white',
        kind: 'maintainers-changed',
        title: `Maintainers changed${added.length ? `: added ${added.join(', ')}` : ''}${removed.length ? `${added.length ? ';' : ':'} removed ${removed.join(', ')}` : ''}`,
        where: 'registry: maintainers',
        comparedWithOld: `${versionLabel(oldInfo)} maintainers: ${oldInfo.maintainers.join(', ') || 'none'}`,
        details: { added, removed },
      }));
    }
  }
  if (oldInfo.provenance === true && newInfo.provenance === false) {
    findings.push(finding({
      id: 'meta.provenance-lost',
      level: 'yellow',
      kind: 'provenance-lost',
      title: 'Trusted-publishing / provenance information disappeared (the old version had it, the new one does not)',
      where: 'registry: dist.attestations / _npmUser.trustedPublisher',
      comparedWithOld: `${versionLabel(oldInfo)} was published with provenance`,
      details: {},
    }));
  }

  // 5. Files: new binary/native files, native build, size jump, fixture marker in a download.
  const oldFiles = listFiles(oldInfo.dir);
  const newFiles = listFiles(newInfo.dir);
  const oldSet = new Set(oldFiles.map((f) => f.rel));
  for (const f of newFiles) {
    if (oldSet.has(f.rel)) continue;
    const ext = path.extname(f.rel).toLowerCase();
    if (BINARY_EXTENSIONS.includes(ext)) {
      findings.push(finding({
        id: `meta.new-binary-file.${f.rel}`,
        level: 'yellow',
        kind: 'new-binary-file',
        title: `New binary or script file: ${f.rel}`,
        where: f.rel,
        comparedWithOld: `Not present in ${versionLabel(oldInfo)}`,
        details: { file: f.rel, size: f.size },
      }));
    } else if (path.basename(f.rel) === 'binding.gyp') {
      findings.push(finding({
        id: `meta.native-build.${f.rel}`,
        level: 'yellow',
        kind: 'native-build',
        title: `New native build file ${f.rel}: npm will run node-gyp during installation`,
        where: f.rel,
        comparedWithOld: `Not present in ${versionLabel(oldInfo)}`,
        details: { file: f.rel },
      }));
    }
  }
  const oldSize = oldFiles.reduce((n, f) => n + f.size, 0);
  const newSize = newFiles.reduce((n, f) => n + f.size, 0);
  if (newSize >= SIZE_FACTOR * Math.max(oldSize, 1) && newSize - oldSize >= SIZE_MIN_GROWTH) {
    findings.push(finding({
      id: 'meta.size-jump',
      level: 'white',
      kind: 'size-jump',
      title: `Package grew ${(newSize / Math.max(oldSize, 1)).toFixed(1)}× (${oldSize} → ${newSize} bytes)`,
      where: 'all files',
      comparedWithOld: `${versionLabel(oldInfo)}: ${oldSize} bytes in ${oldFiles.length} files`,
      details: { oldBytes: oldSize, newBytes: newSize, oldFiles: oldFiles.length, newFiles: newFiles.length },
    }));
  }
  for (const info of [oldInfo, newInfo]) {
    for (const rel of info.fixtureMarkersRemoved || []) {
      findings.push(finding({
        id: `meta.fixture-marker-in-download.${info === oldInfo ? 'old' : 'new'}.${rel}`,
        level: 'yellow',
        kind: 'fixture-marker-in-download',
        title: `Downloaded ${info.version} contains a ${FIXTURE_MARKER} file (${rel}); it was removed so it cannot unlock local-demo mode`,
        where: rel,
        comparedWithOld: '—',
        details: { version: info.version, file: rel },
      }));
    }
  }

  return findings;
}

module.exports = { diffMetadata, dependencyMap, installScripts, collectFilePackages, INSTALL_SCRIPTS };
