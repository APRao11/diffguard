'use strict';
// M1 package fetcher, local folders: copies two package folders to out/<run>/old and out/<run>/new
// and reads their package.json. Used for our fixtures T1-T8. Never runs any code from the folders.

const fs = require('node:fs');
const path = require('node:path');
const {
  FIXTURE_MARKER, readManifest, copyPackage, assertSafeOut, toDisplayPath, runName,
} = require('./files');

/**
 * @param {string} oldDir  folder of the old version (must contain package.json)
 * @param {string} newDir  folder of the new version
 * @param {{ outDir?: string }} [options]  default out/<name>-<old>-<new>
 * @returns {{ outDir, old: VersionInfo, new: VersionInfo }}  (see ARCHITECTURE.md §5.4 "package")
 */
function fetchLocal(oldDir, newDir, options = {}) {
  const sources = { old: path.resolve(oldDir), new: path.resolve(newDir) };
  for (const [which, dir] of Object.entries(sources)) {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      throw new Error(`The ${which} folder does not exist: ${toDisplayPath(dir)}`);
    }
  }
  const manifests = { old: readManifest(sources.old), new: readManifest(sources.new) };
  const name = manifests.new.name || manifests.old.name || path.basename(sources.new);
  const outDir = assertSafeOut(
    options.outDir || path.join('out', runName(name, manifests.old.version || 'old', manifests.new.version || 'new')),
    [sources.old, sources.new],
  );

  const result = { outDir };
  for (const which of ['old', 'new']) {
    const dest = path.join(outDir, which);
    fs.rmSync(dest, { recursive: true, force: true });
    copyPackage(sources[which], dest);
    result[which] = {
      name: manifests[which].name || null,
      version: manifests[which].version || null,
      source: 'local',
      path: toDisplayPath(sources[which]),
      dir: dest,
      manifest: manifests[which],
      isFixture: fs.existsSync(path.join(sources[which], FIXTURE_MARKER)),
      integrity: null,
      publishedAt: null,
      publisher: null,
      maintainers: null,
      provenance: null,
    };
  }
  return result;
}

module.exports = { fetchLocal };
