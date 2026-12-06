'use strict';
// M5 sandbox runner, docker mode: the part that runs INSIDE the sandbox container (Day 4, AP).
// Entry point of docker/Dockerfile:   node /opt/canarydiff/src/runner/sandbox.js prepare|run   (settings as JSON on stdin)
//
//   prepare  Phase A for one version. Container WITH network (to download dependencies from the npm registry),
//            install scripts OFF: `npm install --ignore-scripts`. No fake secrets, no recorder, and no code of the
//            package or its dependencies runs here.
//   run      Phases B1-B4 for one version × one profile, in a FRESH container started with --network none.
//            The fake sink runs here on 127.0.0.1; the same runner code as local-demo mode (runOne) is used,
//            with the same canaries, phases and time limits for old and new.
//
// The settings come on stdin, so they are not left in a file or an environment variable that package code could read.
// Before anything else, the safety check (src/runner/safety.js, lock 2) must pass, or the program exits with code 3.

const fs = require('node:fs');
const path = require('node:path');
const { assertInsideSandbox, SafetyError } = require('./safety');

const REFUSED_EXIT = 3;

function readStdin(stream = process.stdin) {
  return new Promise((resolve, reject) => {
    let text = '';
    stream.setEncoding('utf8');
    stream.on('data', (d) => { text += d; });
    stream.on('end', () => resolve(text));
    stream.on('error', reject);
  });
}

/** Makes everything we created readable and removable by the host's user (the runner is another user id). */
function openUp(dir) {
  const walk = (p) => {
    let st;
    try { st = fs.lstatSync(p); } catch { return; }
    if (st.isSymbolicLink()) return;
    try { fs.chmodSync(p, st.isDirectory() ? 0o777 : (st.mode & 0o111 ? 0o777 : 0o666)); } catch { /* not ours */ }
    if (st.isDirectory()) for (const e of fs.readdirSync(p)) walk(path.join(p, e));
  };
  walk(dir);
}

function assertFolder(dir, what) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new Error(`${what} is not an existing absolute folder: ${JSON.stringify(dir)}`);
  }
}

/** Phase A: download the package's dependencies, scripts off. Writes <prepDir>/prepare.json. */
async function prepare({ prepDir, name, limitMs }) {
  const { runProcess, writeTestProject, findNpmCli } = require('./index');
  assertFolder(prepDir, 'prepDir');
  assertFolder(path.join(prepDir, 'package'), 'prepDir/package');
  const project = path.join(prepDir, 'project');
  writeTestProject(project, name, 'docker');
  const home = path.join(prepDir, 'home'); // empty: no fake secrets exist in phase A
  const tmp = path.join(prepDir, 'tmp');
  const npmDir = path.join(prepDir, 'npm');
  for (const d of [home, tmp, path.join(npmDir, 'cache'), path.join(npmDir, 'prefix')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(npmDir, 'npmrc'), '');
  fs.writeFileSync(path.join(npmDir, 'global-npmrc'), '');
  const env = {
    PATH: [path.dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
    LANG: 'C.UTF-8',
    HOME: home,
    USERPROFILE: home,
    TMPDIR: tmp,
    npm_config_cache: path.join(npmDir, 'cache'),
    npm_config_userconfig: path.join(npmDir, 'npmrc'),
    npm_config_globalconfig: path.join(npmDir, 'global-npmrc'),
    npm_config_prefix: path.join(npmDir, 'prefix'),
    npm_config_registry: 'https://registry.npmjs.org/',
    npm_config_ignore_scripts: 'true',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_update_notifier: 'false',
    npm_config_loglevel: 'warn',
  };
  const outputFile = path.join(prepDir, 'output.txt');
  fs.writeFileSync(outputFile, '');
  const a = await runProcess({
    args: [findNpmCli(), 'install', '--ignore-scripts', '--install-links', '--no-audit', '--no-fund'],
    cwd: project, env, limitMs, outputFile, label: 'A: npm install --ignore-scripts --install-links (network on, no package code runs)',
  });
  const result = { ok: a.ok, ms: a.ms, code: a.code, timedOut: a.timedOut };
  fs.writeFileSync(path.join(prepDir, 'prepare.json'), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

/** Phases B1-B4 of one run, with no network. Writes the run folder (run.json, events.jsonl, sink.jsonl …). */
async function runSealed({ runDir, prepDir, version, profile, set, name, limits, phaseA }) {
  const { runOne, findNpmCli } = require('./index');
  assertFolder(runDir, 'runDir');
  assertFolder(prepDir, 'prepDir');
  if (!['old', 'new'].includes(version) || !['dev', 'ci'].includes(profile)) throw new Error('version must be old|new and profile dev|ci');
  const copy = (from, to) => fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
  return runOne({
    runDir, version, profile, set, name, limits, npmCli: findNpmCli(), mode: 'docker', phaseA,
    setup: (dir) => {
      copy(path.join(prepDir, 'package'), path.join(dir, 'package'));
      if (fs.existsSync(path.join(prepDir, 'project'))) copy(path.join(prepDir, 'project'), path.join(dir, 'project'));
    },
  });
}

async function main(argv = process.argv.slice(2), { check = assertInsideSandbox, stdin = process.stdin, err = process.stderr } = {}) {
  const command = argv[0];
  if (!['prepare', 'run'].includes(command)) {
    err.write('usage: sandbox.js prepare|run   (settings as JSON on stdin; only inside the CanaryDiff sandbox image)\n');
    return 2;
  }
  try {
    check({ needNoNetwork: command === 'run' }); // lock 2: before reading or running anything
  } catch (e) {
    if (e instanceof SafetyError) {
      err.write(`canarydiff sandbox: ${e.message}\n`);
      return REFUSED_EXIT;
    }
    throw e;
  }
  process.umask(0); // files must stay readable/removable by the host's user after the container ends
  const input = JSON.parse(await readStdin(stdin));
  const target = command === 'prepare' ? input.prepDir : input.runDir;
  try {
    if (command === 'prepare') await prepare(input);
    else await runSealed(input);
  } finally {
    if (typeof target === 'string' && fs.existsSync(target)) openUp(target);
  }
  return 0;
}

if (require.main === module) {
  main().then((code) => process.exit(code), (e) => {
    process.stderr.write(`canarydiff sandbox: ${e && e.stack ? e.stack : e}\n`);
    process.exit(1);
  });
}

module.exports = { main, prepare, runSealed, openUp, REFUSED_EXIT };
