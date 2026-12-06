'use strict';
// M5 sandbox runner, docker mode: the HOST side (Day 4, AP; brief §10.5, decision A).
// Runs on a Linux GitHub Actions runner only (safety lock 1). For one analysis it starts, for each version,
//   1. a phase A container WITH network:  npm install --ignore-scripts  (downloads dependencies; no package code runs)
// and then, for each version × profile, a FRESH sealed container for phases B1-B4:
//   2. --network none (only loopback), --cap-drop ALL, --security-opt no-new-privileges, --user node,
//      memory / CPU / process-count limits, read-only root file system, an overall time limit.
//      The fake sink runs inside it on 127.0.0.1 (src/runner/sandbox.js → runOne, the same code as local-demo).
// The run folder is mounted at the SAME absolute path inside the container, so every path in the logs looks
// exactly as in local-demo mode and the tracer's ~/… and $TMP/… display works unchanged.
// No environment variable of the host (and so no token or secret) is passed into any container.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { generateCanaries, canaryTable } = require('../canary');
const { limitsFor } = require('./index');
const { assertDockerHostAllowed } = require('./safety');
const { copyPackage, toDisplayPath } = require('../fetch/files');

const DEFAULT_IMAGE = 'canarydiff-sandbox:local';
const LIMITS = { memory: '1g', cpus: '2', pids: '256' };
const REFUSED_EXIT = 3; // src/runner/sandbox.js: the sandbox check failed
const CONTAINER_MARGIN_MS = 60000; // container start + copying, on top of the phase time limits

/** Hardening flags used for EVERY container (phase A and B1-B4). */
function hardeningArgs() {
  return [
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--user', 'node',
    '--memory', LIMITS.memory, '--memory-swap', LIMITS.memory,
    '--cpus', LIMITS.cpus,
    '--pids-limit', LIMITS.pids,
    '--read-only', '--tmpfs', '/tmp:rw,nosuid,nodev,size=64m',
    '--init',
  ];
}

/**
 * Full `docker run` arguments (pure function, unit-tested on Windows).
 * @param o.network  'none' for B1-B4 (sealed), 'bridge' only for phase A (download, scripts off)
 * @param o.mounts   [{ path, readOnly }]: mounted at the same absolute path
 * @param o.command  'prepare' | 'run' (argument of src/runner/sandbox.js, the image's entry point)
 */
function dockerRunArgs({ name, image = DEFAULT_IMAGE, network, mounts, command }) {
  if (!['none', 'bridge'].includes(network)) throw new Error(`Unknown network "${network}"`);
  if (!['prepare', 'run'].includes(command)) throw new Error(`Unknown sandbox command "${command}"`);
  if (command === 'run' && network !== 'none') throw new Error('Package code (phases B1-B4) may only run with --network none');
  const mountArgs = mounts.flatMap((m) => {
    if (!path.isAbsolute(m.path) || /[,=\n"]/.test(m.path)) throw new Error(`Unsafe mount path: ${JSON.stringify(m.path)}`);
    return ['--mount', `type=bind,source=${m.path},target=${m.path}${m.readOnly ? ',readonly' : ''}`];
  });
  return ['run', '--rm', '-i', '--name', name, '--network', network, ...hardeningArgs(), ...mountArgs, image, command];
}

/** Starts one container, sends the settings on stdin, waits; kills it after limitMs. */
function runContainer({ args, name, input, limitMs, logFile, label, docker = 'docker' }) {
  return new Promise((resolve) => {
    const start = Date.now();
    fs.appendFileSync(logFile, `\n===== ${label}\n$ docker ${args.join(' ')}\n`);
    // Only PATH and HOME of the host are given to the docker client itself (never to the container).
    const env = Object.fromEntries(Object.entries({ PATH: process.env.PATH, HOME: process.env.HOME }).filter(([, val]) => val !== undefined));
    const child = spawn(docker, args, { shell: false, stdio: ['pipe', 'pipe', 'pipe'], env });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      spawnSync(docker, ['kill', name], { stdio: 'ignore' });
    }, limitMs);
    child.stdout.on('data', (d) => fs.appendFileSync(logFile, d));
    child.stderr.on('data', (d) => fs.appendFileSync(logFile, d));
    child.on('error', (err) => fs.appendFileSync(logFile, `[docker] could not start: ${err.message}\n`));
    child.on('close', (code) => {
      clearTimeout(timer);
      const ms = Date.now() - start;
      fs.appendFileSync(logFile, `[docker] exit code ${code}${timedOut ? `, killed after the ${limitMs} ms overall time limit` : ''}\n`);
      resolve({ code, ms, timedOut });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(input));
  });
}

/** A folder the container's user (node, another user id than the runner) may write into. */
function freshSharedFolder(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.chmodSync(dir, 0o777);
}

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const countLines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0);

function refusedError(logFile) {
  return new Error(`The sandbox container refused to run (its safety check failed); nothing of the package ran. See ${toDisplayPath(logFile)}.`);
}

/** Phase A for one version in its own container (network on, scripts off). Returns {ok, ms, code, timedOut}. */
async function prepareVersion({ outDir, version, name, limits, image, logFile, docker }) {
  const prepDir = path.resolve(outDir, `prep-${version}`);
  freshSharedFolder(prepDir);
  copyPackage(path.join(outDir, version), path.join(prepDir, 'package'));
  const cname = `canarydiff-a-${version}-${crypto.randomBytes(4).toString('hex')}`;
  const r = await runContainer({
    args: dockerRunArgs({ name: cname, image, network: 'bridge', mounts: [{ path: prepDir }], command: 'prepare' }),
    name: cname, input: { prepDir, name, limitMs: limits.A }, limitMs: limits.A + CONTAINER_MARGIN_MS, logFile,
    label: `phase A, ${version}: download dependencies (network on, install scripts off)`, docker,
  });
  if (r.code === REFUSED_EXIT) throw refusedError(logFile);
  const result = readJson(path.join(prepDir, 'prepare.json'));
  return { prepDir, phaseA: result || { ok: false, ms: r.ms, code: r.code, timedOut: r.timedOut } };
}

/** Phases B1-B4 of one run in a fresh sealed container. Returns the run summary (like runOne). */
async function runSealedContainer({ outDir, version, profile, set, name, limits, image, prep, logFile, docker }) {
  const run = `${version}/${profile}`;
  const runDir = path.resolve(outDir, `${version}-${profile}`);
  freshSharedFolder(runDir);
  const cname = `canarydiff-b-${version}-${profile}-${crypto.randomBytes(4).toString('hex')}`;
  const r = await runContainer({
    args: dockerRunArgs({ name: cname, image, network: 'none', mounts: [{ path: runDir }, { path: prep.prepDir, readOnly: true }], command: 'run' }),
    name: cname,
    input: { runDir, prepDir: prep.prepDir, version, profile, set, name, limits, phaseA: prep.phaseA },
    limitMs: limits.B1 + limits.harness + CONTAINER_MARGIN_MS, logFile,
    label: `phases B1-B4, ${run}: sealed container (--network none)`, docker,
  });
  if (r.code === REFUSED_EXIT) throw refusedError(logFile);
  let result = readJson(path.join(runDir, 'run.json'));
  if (!result) {
    // The container ended before the runner wrote run.json (time limit, crash): record it honestly as unfinished.
    result = {
      run, phases: { A: prep.phaseA }, functionsCalled: 0, calls: [],
      errors: [`container ended with exit ${r.code}${r.timedOut ? ' (overall time limit, container killed)' : ''}; see docker.log`], sink: null,
    };
    try { fs.writeFileSync(path.join(runDir, 'run.json'), `${JSON.stringify(result, null, 2)}\n`); } catch { /* folder not writable */ }
  }
  return {
    ...result,
    dir: toDisplayPath(runDir),
    events: countLines(path.join(runDir, 'events.jsonl')),
    sinkEntries: countLines(path.join(runDir, 'sink.jsonl')),
  };
}

/**
 * Runs old and new in the Docker sandbox (docker mode). Works for published packages and for fixtures.
 * @param fetched  M1 result (fetchLocal or fetchPublished)
 * @param o.profiles ['dev','ci'] · o.timeout seconds per phase · o.image sandbox image · o.onRun progress callback
 */
async function runDocker(fetched, o = {}) {
  assertDockerHostAllowed(o.hostCheck); // lock 1: Linux GitHub Actions runner only
  const docker = o.docker || 'docker';
  const image = o.image || DEFAULT_IMAGE;
  const v = spawnSync(docker, ['image', 'inspect', image], { stdio: 'ignore' });
  if (v.status !== 0) throw new Error(`The sandbox image ${image} was not found: build it first with "docker build -t ${image} -f docker/Dockerfile ."`);
  if (fetched.old.name !== fetched.new.name) throw new Error('The old and new versions have different package names.');
  const name = fetched.new.name;
  const profiles = o.profiles || ['dev', 'ci'];
  const limits = limitsFor(o.timeout);
  const outDir = path.resolve(fetched.outDir);
  const logFile = path.join(outDir, 'docker.log');
  fs.writeFileSync(logFile, `CanaryDiff docker mode · image ${image} · limits ${JSON.stringify(LIMITS)}\n`);
  const set = generateCanaries();
  const canariesFile = path.join(outDir, 'canaries.json');
  fs.writeFileSync(canariesFile, `${JSON.stringify(canaryTable(set), null, 2)}\n`);

  // Phase A once per version (identical for both profiles), then one fresh sealed container per run.
  const prep = {};
  for (const version of ['old', 'new']) prep[version] = await prepareVersion({ outDir, version, name, limits, image, logFile, docker });
  const runs = [];
  for (const profile of profiles) {
    for (const version of ['old', 'new']) {
      const r = await runSealedContainer({ outDir, version, profile, set, name, limits, image, prep: prep[version], logFile, docker });
      runs.push(r);
      if (o.onRun) o.onRun(r);
    }
  }
  return { canariesFile: toDisplayPath(canariesFile), limits, runs, image, dockerLog: toDisplayPath(logFile) };
}

module.exports = { runDocker, dockerRunArgs, hardeningArgs, DEFAULT_IMAGE, LIMITS, REFUSED_EXIT };
