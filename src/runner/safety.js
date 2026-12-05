'use strict';
// Safety switch for local-demo mode (decision D, ARCHITECTURE.md §8).
// On a laptop, CanaryDiff may EXECUTE a package folder only if ALL of these hold:
//   1. it came from a local folder (not from the registry),
//   2. the source folder is inside this repository's fixtures/ folder (checked on the real path, so a
//      link or junction that points elsewhere does not count), and
//   3. it contains the .canarydiff-fixture marker.
// The marker alone is not enough: anyone could put that file into a published package.
// Published packages run only inside the Day 4 sandbox (docker mode), never on a laptop.

const fs = require('node:fs');
const path = require('node:path');
const { FIXTURE_MARKER, isInside, toDisplayPath } = require('../fetch/files');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const FIXTURES_DIR = path.join(REPO_ROOT, 'fixtures');

class SafetyError extends Error {}

const PUBLISHED_REFUSAL = 'Local-demo mode refuses published packages: it only runs the team\'s own fixtures '
  + '(folders inside fixtures/ with a .canarydiff-fixture marker). Published packages are only ever run in the '
  + 'Day 4 sandbox (docker mode, in GitHub Actions). On a laptop use --static-only. Nothing was downloaded or run.';

/** Throws SafetyError unless the source folder may be executed in local-demo mode. Returns its real path. */
function assertFixtureFolder(sourceDir) {
  let real;
  try {
    real = fs.realpathSync.native(path.resolve(sourceDir));
  } catch {
    throw new SafetyError(`Local-demo mode refused: folder not found: ${toDisplayPath(sourceDir)}`);
  }
  const fixtures = fs.realpathSync.native(FIXTURES_DIR);
  if (real === fixtures || !isInside(real, fixtures)) {
    throw new SafetyError(`Local-demo mode refused: ${toDisplayPath(sourceDir)} is not inside this repository's fixtures/ folder. `
      + 'Only the team\'s own harmless fixtures may run on a laptop. Use --static-only for anything else. Nothing was run.');
  }
  if (!fs.statSync(real).isDirectory() || !fs.existsSync(path.join(real, FIXTURE_MARKER))) {
    throw new SafetyError(`Local-demo mode refused: ${toDisplayPath(sourceDir)} has no ${FIXTURE_MARKER} marker. Nothing was run.`);
  }
  return real;
}

/** Checks a fetched version (M1 info) before any of its code runs. */
function assertLocalDemoAllowed(info, sourceDir) {
  if (!info || info.source !== 'local') throw new SafetyError(PUBLISHED_REFUSAL);
  return assertFixtureFolder(sourceDir);
}

module.exports = { assertFixtureFolder, assertLocalDemoAllowed, SafetyError, PUBLISHED_REFUSAL, FIXTURES_DIR, REPO_ROOT };
