'use strict';
// Shared file helpers for M1 (fetcher) and M2/M3 (static analysis).
// Nothing here ever runs package code: files are only listed, copied, hashed and read as text.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FIXTURE_MARKER = '.canarydiff-fixture';
const SKIP_DIRS = new Set(['node_modules', '.git']);

/** Reads and parses <dir>/package.json without require() (never executes anything). */
function readManifest(dir) {
  const file = path.join(dir, 'package.json');
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    throw new Error(`No package.json found in ${toDisplayPath(dir)}`);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`package.json in ${toDisplayPath(dir)} is not valid JSON: ${err.message}`);
  }
}

/**
 * Lists the files of a package folder.
 * Skips node_modules, .git and symbolic links. With nestedPackages: false, it also skips
 * sub-folders that contain their own package.json (for example a local `file:` dependency),
 * so that only the package's *own* files are returned.
 * Returns [{ rel: 'lib/a.js', abs: 'C:/…/lib/a.js', size: 123 }] sorted by rel (rel uses '/').
 */
function listFiles(root, { nestedPackages = true } = {}) {
  const out = [];
  const walk = (dir, relDir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const abs = path.join(dir, entry.name);
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        if (!nestedPackages && fs.existsSync(path.join(abs, 'package.json'))) continue;
        walk(abs, rel);
      } else if (entry.isFile()) {
        out.push({ rel, abs, size: fs.statSync(abs).size });
      }
    }
  };
  walk(root, '');
  return out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

/** Copies a package folder, skipping node_modules, .git and symbolic links. */
function copyPackage(src, dest) {
  fs.cpSync(src, dest, {
    recursive: true,
    filter: (from) => {
      const st = fs.lstatSync(from);
      if (st.isSymbolicLink()) return false;
      return !(st.isDirectory() && SKIP_DIRS.has(path.basename(from)));
    },
  });
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** Returns true if `child` is `parent` or inside it. */
function isInside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Refuses dangerous output folders, because M1 deletes and recreates <out>/old and <out>/new.
 * The output folder may not be the working folder, a drive root, or overlap any source folder.
 */
function assertSafeOut(outDir, sources = []) {
  const out = path.resolve(outDir);
  if (out === path.parse(out).root) throw new Error(`Refusing to use a drive root as output folder: ${out}`);
  if (out === path.resolve(process.cwd())) throw new Error('Refusing to use the working folder itself as output folder; use for example --out out/my-run');
  for (const src of sources) {
    if (isInside(out, src) || isInside(src, out)) {
      throw new Error(`Output folder ${toDisplayPath(out)} overlaps the source folder ${toDisplayPath(src)}`);
    }
  }
  return out;
}

/** Path for reports and messages: relative to the working folder when inside it, with '/'. */
function toDisplayPath(p) {
  const abs = path.resolve(p);
  const rel = path.relative(process.cwd(), abs);
  const shown = rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : abs;
  return shown.split(path.sep).join('/') || '.';
}

/** Turns a package name and versions into a safe folder name, e.g. @a/b 1.0.0 2.0.0 -> a-b-1.0.0-2.0.0 */
function runName(name, oldVersion, newVersion) {
  return `${name}-${oldVersion}-${newVersion}`.replace(/^@/, '').replace(/[^A-Za-z0-9._-]+/g, '-');
}

module.exports = {
  FIXTURE_MARKER,
  readManifest,
  listFiles,
  copyPackage,
  sha256File,
  isInside,
  assertSafeOut,
  toDisplayPath,
  runName,
};
