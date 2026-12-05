'use strict';
// M5 sandbox runner, local-demo mode (brief §10.5, decision D). Runs ONLY the team's own fixtures.
// For each profile (dev, ci) and each version (old, new) it makes one run folder out/<run>/<version>-<profile>/:
//   home/      fake home with the file canaries (M4)         npm/  npm cache + config (inside the run folder)
//   package/   copy of the package (from out/<run>/<version>) tmp/  TEMP/TMP
//   project/   test project that installs the package        events.jsonl, sink.jsonl, netaudit.jsonl, run.json, output.txt
// Phases: A prepare (npm install, scripts OFF, offline) → B1 install scripts (npm rebuild, scripts ON only here)
//         → B2 load → B3 call exported functions → B4 wait. Same canaries, steps and time limits for old and new.

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { generateCanaries, canaryTable, plantHome, canaryEnv } = require('../canary');
const { startSink } = require('../sink');
const { buildRunEnv, runFolders } = require('./env');
const { assertLocalDemoAllowed } = require('./safety');
const { copyPackage, toDisplayPath } = require('../fetch/files');

const RECORDER = path.join(__dirname, '..', 'recorder', 'preload.js');
const HARNESS = path.join(__dirname, 'harness.js');

/** Default time limits in milliseconds. --timeout <s> replaces the A, B1, B2 and B3 limits. */
const DEFAULT_LIMITS = { A: 60000, B1: 60000, B2wait: 1000, B3call: 3000, B4wait: 2000, harness: 30000 };

function limitsFor(timeoutSec) {
  if (!timeoutSec) return { ...DEFAULT_LIMITS };
  const ms = Math.round(timeoutSec * 1000);
  return { ...DEFAULT_LIMITS, A: ms, B1: ms, B3call: Math.min(ms, DEFAULT_LIMITS.B3call), harness: Math.max(ms, 10000) };
}

/** npm's own JavaScript entry next to this Node, so npm is started without any shell. */
function findNpmCli() {
  const nodeDir = path.dirname(process.execPath);
  const candidates = [
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  const found = candidates.find((c) => fs.existsSync(c));
  if (!found) throw new Error(`npm was not found next to Node (${nodeDir}).`);
  return found;
}

/** Kills a process and all its children. Windows: taskkill /T /F; elsewhere: the process group. */
function killTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    spawnSync(taskkill, ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore', windowsHide: true });
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

/**
 * Starts one process with a time limit. Output goes to output.txt.
 * @returns {Promise<{ok:boolean, ms:number, code:number|null, timedOut:boolean, messages:object[]}>}
 */
function runProcess({ args, cwd, env, limitMs, outputFile, label, ipc = false, onMessage = () => {} }) {
  return new Promise((resolve) => {
    const start = Date.now();
    fs.appendFileSync(outputFile, `\n===== ${label}\n`);
    const child = spawn(process.execPath, args, {
      cwd, env, windowsHide: true, shell: false, detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe', ...(ipc ? ['ipc'] : [])],
    });
    const messages = [];
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, limitMs);
    child.stdout.on('data', (d) => fs.appendFileSync(outputFile, d));
    child.stderr.on('data', (d) => fs.appendFileSync(outputFile, d));
    if (ipc) child.on('message', (m) => { messages.push(m); onMessage(m); });
    child.on('error', (err) => fs.appendFileSync(outputFile, `[runner] could not start: ${err.message}\n`));
    child.on('close', (code) => {
      clearTimeout(timer);
      const ms = Date.now() - start;
      fs.appendFileSync(outputFile, `[runner] exit code ${code}${timedOut ? `, killed after the ${limitMs} ms time limit` : ''}\n`);
      resolve({ ok: code === 0 && !timedOut, ms, code, timedOut, messages });
    });
  });
}

const countLines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0);

/** One run: one version × one profile. */
async function runOne({ outDir, version, profile, set, name, limits, npmCli }) {
  const run = `${version}/${profile}`;
  const runDir = path.join(outDir, `${version}-${profile}`);
  fs.rmSync(runDir, { recursive: true, force: true });
  fs.mkdirSync(runDir, { recursive: true });
  const home = path.join(runDir, 'home');
  plantHome(set, profile, home);
  for (const dir of runFolders(runDir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'npm', 'npmrc'), '');
  fs.writeFileSync(path.join(runDir, 'npm', 'global-npmrc'), '');
  for (const f of ['events.jsonl', 'sink.jsonl', 'netaudit.jsonl', 'output.txt']) fs.writeFileSync(path.join(runDir, f), '');

  // The package (copied from the M1 copy) and a test project that depends on it.
  copyPackage(path.join(outDir, version), path.join(runDir, 'package'));
  const project = path.join(runDir, 'project');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'package.json'), `${JSON.stringify({
    name: 'canarydiff-test-project', version: '1.0.0', private: true,
    description: 'Test project made by CanaryDiff (local-demo mode)', dependencies: { [name]: 'file:../package' },
  }, null, 2)}\n`);

  let current = 'A';
  const sink = await startSink({ logFile: path.join(runDir, 'sink.jsonl'), run, getPhase: () => current });
  const envFor = (phase) => buildRunEnv({
    runDir, homeDir: home, profile, canaryEnv: canaryEnv(set, profile), run, phase, sink: sink.ports, recorder: RECORDER,
  });
  const outputFile = path.join(runDir, 'output.txt');
  const phases = {};
  const errors = [];
  let functionsCalled = 0;
  let calls = [];

  try {
    // A: prepare. Scripts OFF, offline: fixtures have no registry dependencies, so nothing is downloaded.
    const a = await runProcess({
      args: [npmCli, 'install', '--ignore-scripts', '--offline', '--no-audit', '--no-fund', '--install-links'],
      cwd: project, env: envFor('A'), limitMs: limits.A, outputFile, label: 'A: npm install --ignore-scripts --offline --install-links',
    });
    phases.A = { ok: a.ok, ms: a.ms, ...(a.timedOut ? { timedOut: true } : {}) };
    if (!a.ok) errors.push(`A: npm install failed (exit ${a.code}${a.timedOut ? ', time limit' : ''}); see output.txt`);

    if (a.ok) {
      // B1: install scripts. The repository .npmrc says ignore-scripts=true; here, and only here, scripts are
      // switched on for the test project. npm runs them in dependency order (helper-utils before t5-example).
      current = 'B1';
      const b1 = await runProcess({
        args: [npmCli, 'rebuild', '--foreground-scripts', '--ignore-scripts=false', '--offline', '--no-audit', '--no-fund'],
        cwd: project, env: envFor('B1'), limitMs: limits.B1, outputFile, label: 'B1: npm rebuild --foreground-scripts --ignore-scripts=false',
      });
      phases.B1 = { ok: b1.ok, ms: b1.ms, ...(b1.timedOut ? { timedOut: true } : {}) };
      if (!b1.ok) errors.push(`B1: install scripts failed (exit ${b1.code}${b1.timedOut ? ', time limit' : ''}); see output.txt`);

      // B2-B4: load, call exported functions, wait (one process, the harness reports each phase change).
      current = 'B2';
      const h = await runProcess({
        args: [HARNESS, name, String(limits.B2wait), String(limits.B3call), String(limits.B4wait)],
        cwd: project, env: envFor('B2'), limitMs: limits.harness, outputFile, label: 'B2-B4: load, call exported functions, wait',
        ipc: true, onMessage: (m) => { if (m && m.phase) current = m.phase; },
      });
      const report = h.messages.find((m) => m && m.done);
      if (report) {
        Object.assign(phases, report.phases);
        functionsCalled = report.functionsCalled;
        calls = report.calls;
        errors.push(...report.errors);
      }
      if (!h.ok) errors.push(`B2-B4: harness ended with exit ${h.code}${h.timedOut ? ' (time limit, process tree killed)' : ''}; see output.txt`);
      if (h.timedOut) for (const p of ['B2', 'B3', 'B4']) if (!phases[p]) phases[p] = { ok: false, timedOut: true };
    }
    await new Promise((r) => setTimeout(r, 300)); // let the sink finish writing what is in flight
  } finally {
    await sink.close();
  }

  const result = { run, phases, functionsCalled, calls, errors, sink: { host: sink.host, ports: sink.ports } };
  fs.writeFileSync(path.join(runDir, 'run.json'), `${JSON.stringify(result, null, 2)}\n`);
  return {
    ...result,
    dir: toDisplayPath(runDir),
    events: countLines(path.join(runDir, 'events.jsonl')),
    sinkEntries: countLines(path.join(runDir, 'sink.jsonl')),
  };
}

/**
 * Runs old and new of a LOCAL FIXTURE in local-demo mode.
 * @param fetched  M1 result (fetchLocal)
 * @param o.sources  { old, new } source folders, re-checked by the safety switch before anything runs
 * @param o.profiles  ['dev', 'ci'] (default both)
 * @param o.timeout  seconds per phase (optional)
 * @param o.onRun  progress callback (run result)
 */
async function runLocalDemo(fetched, o) {
  for (const which of ['old', 'new']) assertLocalDemoAllowed(fetched[which], o.sources[which]);
  const profiles = o.profiles || ['dev', 'ci'];
  const limits = limitsFor(o.timeout);
  const npmCli = findNpmCli();
  const set = generateCanaries();
  const canariesFile = path.join(fetched.outDir, 'canaries.json');
  fs.writeFileSync(canariesFile, `${JSON.stringify(canaryTable(set), null, 2)}\n`);
  const name = fetched.new.name || fetched.old.name;
  if (fetched.old.name !== fetched.new.name) throw new Error('The old and new folders have different package names.');

  const runs = [];
  for (const profile of profiles) {
    for (const version of ['old', 'new']) {
      const r = await runOne({ outDir: fetched.outDir, version, profile, set, name, limits, npmCli });
      runs.push(r);
      if (o.onRun) o.onRun(r);
    }
  }
  return { canariesFile: toDisplayPath(canariesFile), limits, runs };
}

module.exports = { runLocalDemo, runProcess, findNpmCli, killTree, limitsFor, DEFAULT_LIMITS };
