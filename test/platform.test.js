'use strict';
// Day 4 (AP): the platform-specific parts of the runner. Each function takes the platform as an argument,
// so the Linux behaviour used inside the Docker sandbox is checked here on Windows too (and for real in Actions).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { killPlan, spawnOptions, npmCliCandidates } = require('../src/runner');
const { buildRunEnv } = require('../src/runner/env');
const { commandLine } = require('../src/trace');

test('process-tree kill: taskkill /T /F on Windows, SIGKILL to the whole process group on Linux', () => {
  const win = killPlan(1234, 'win32', 'C:\\Windows');
  assert.equal(win.kind, 'taskkill');
  assert.equal(win.file, 'C:\\Windows\\System32\\taskkill.exe');
  assert.deepEqual(win.args, ['/T', '/F', '/PID', '1234']);
  const linux = killPlan(1234, 'linux');
  assert.deepEqual(linux, { kind: 'group', pid: -1234, signal: 'SIGKILL' });
});

test('children lead their own process group on Linux (so the group can be killed), not on Windows', () => {
  assert.equal(spawnOptions('linux').detached, true);
  assert.equal(spawnOptions('win32').detached, false);
  for (const p of ['linux', 'win32']) assert.equal(spawnOptions(p).shell, false, 'npm and node are never started through a shell');
});

test('npm is found next to Node: Windows installer layout and the official node Docker image layout', () => {
  assert.ok(npmCliCandidates('C:\\Program Files\\nodejs\\node.exe', 'win32').includes('C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js'));
  assert.ok(npmCliCandidates('/usr/local/bin/node', 'linux').includes('/usr/local/lib/node_modules/npm/bin/npm-cli.js'));
});

const envFor = (platform, profile = 'dev') => buildRunEnv({
  runDir: path.join('out', 'x', 'new-dev'), homeDir: path.join('out', 'x', 'new-dev', 'home'), profile,
  canaryEnv: { NPM_TOKEN: 'fake' }, run: 'new/dev', phase: 'B1', sink: { http: 1, tcp: 2, dns: 3 }, recorder: 'src/recorder/preload.js', platform,
});

test('Linux environment: HOME and USERPROFILE both point to the fake home; sh can be found; no Windows variables', () => {
  const env = envFor('linux');
  const home = path.resolve('out', 'x', 'new-dev', 'home');
  assert.equal(env.HOME, home);
  assert.equal(env.USERPROFILE, home);
  assert.equal(env.TMPDIR, path.resolve('out', 'x', 'new-dev', 'tmp'));
  assert.ok(env.PATH.endsWith(':/usr/bin:/bin'), 'npm starts install scripts with sh -c, found in /usr/bin or /bin');
  for (const k of ['SystemRoot', 'ComSpec', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME']) assert.equal(k in env, false, `${k} is Windows-only`);
  assert.equal(env.CANARYDIFF_FIXTURE_RUN, '1');
  assert.equal(env.CI, undefined);
  assert.equal(envFor('linux', 'ci').CI, 'true');
});

test('Windows environment keeps its Windows-only values (unchanged from Day 2)', () => {
  const env = envFor('win32');
  assert.equal(env.HOME, env.USERPROFILE);
  assert.ok('HOMEDRIVE' in env && 'ComSpec' in env && env.USERNAME === 'canarydiff');
  assert.ok(env.PATH.includes(';'));
});

test('npm\'s script wrapper is read the same on both platforms: sh -c (Linux) and cmd.exe /d /s /c (Windows)', () => {
  assert.equal(commandLine({ command: 'sh', args: ['-c', 'node setup.js'] }), 'node setup.js');
  assert.equal(commandLine({ command: '/bin/sh', args: ['-c', 'node setup.js'] }), 'node setup.js');
  assert.equal(commandLine({ command: 'C:\\Windows\\system32\\cmd.exe', args: ['/d', '/s', '/c', 'node setup.js'] }), 'node setup.js');
});
