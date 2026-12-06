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

// ---- Docker mode (Day 4, AP; decision A, brief §10.5 and §13) ----
// Real (published) packages may run ONLY in docker mode, and docker mode has two locks:
//   1. HOST: it starts only on a Linux GitHub Actions runner (a throwaway machine), never on a team laptop.
//   2. INSIDE the container (src/runner/sandbox.js): our image sets CANARYDIFF_SANDBOX=1, the user is not root,
//      and for phases B1-B4 there is no network interface except loopback (--network none). If any check
//      fails, it refuses before any package code runs (fail closed).

const DOCKER_HOST_REFUSAL = 'Docker mode runs only on a Linux GitHub Actions runner (the testsuite and analyse workflows), '
  + 'never on a team laptop. On this computer use --static-only for published packages, or --mode local-demo for the '
  + 'team\'s own fixtures. Nothing was downloaded or run.';

/** Host check (lock 1). Throws SafetyError unless this is a Linux GitHub Actions runner. */
function assertDockerHostAllowed({ platform = process.platform, env = process.env } = {}) {
  if (platform !== 'linux' || env.GITHUB_ACTIONS !== 'true') throw new SafetyError(DOCKER_HOST_REFUSAL);
}

/** Network interface names of this machine from /sys/class/net (Linux), or null if they cannot be read. */
function listSysNet() {
  try { return fs.readdirSync('/sys/class/net'); } catch { return null; }
}

/**
 * Interfaces other than loopback. ifaces = os.networkInterfaces(); sysNet = names in /sys/class/net (or null).
 * With --network none, Docker gives a container only "lo".
 */
function nonLoopbackInterfaces(ifaces, sysNet) {
  const bad = new Set();
  for (const [name, addrs] of Object.entries(ifaces || {})) {
    if (name !== 'lo' || (addrs || []).some((a) => !a.internal)) bad.add(name);
  }
  for (const name of sysNet || []) if (name !== 'lo') bad.add(name);
  return [...bad].sort();
}

/**
 * Container check (lock 2). Throws SafetyError unless this process runs inside the CanaryDiff sandbox image.
 * needNoNetwork: phases B1-B4 (the package's code runs) need --network none; phase A (download, scripts off) does not.
 */
function assertInsideSandbox({
  needNoNetwork, platform = process.platform, env = process.env,
  uid = typeof process.getuid === 'function' ? process.getuid() : null,
  ifaces = require('node:os').networkInterfaces(), sysNet = listSysNet(),
} = {}) {
  const refuse = (why) => { throw new SafetyError(`Sandbox check failed: ${why}. Refusing to run any package code (fail closed).`); };
  if (platform !== 'linux') refuse(`this is not the Linux sandbox container (platform ${platform})`);
  if (env.CANARYDIFF_SANDBOX !== '1') refuse('this is not the CanaryDiff sandbox image (CANARYDIFF_SANDBOX is not set)');
  if (uid === 0 || uid === null) refuse('the process runs as root (or the user is unknown); package code must run as the non-root user "node"');
  if (needNoNetwork) {
    if (sysNet === null) refuse('the network interfaces could not be listed (/sys/class/net)');
    const bad = nonLoopbackInterfaces(ifaces, sysNet);
    if (bad.length) refuse(`network interface(s) other than loopback exist: ${bad.join(', ')} (the container must be started with --network none)`);
  }
}

module.exports = {
  assertFixtureFolder, assertLocalDemoAllowed, SafetyError, PUBLISHED_REFUSAL, FIXTURES_DIR, REPO_ROOT,
  DOCKER_HOST_REFUSAL, assertDockerHostAllowed, assertInsideSandbox, nonLoopbackInterfaces, listSysNet,
};
