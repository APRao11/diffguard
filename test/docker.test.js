'use strict';
// Day 4 (AP): docker mode safety. These tests need no Docker: they check the two safety locks, the container
// flags, and that a laptop still refuses to run any published package. The real docker run is the
// testsuite workflow in GitHub Actions (.github/workflows/testsuite.yml).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { dockerRunArgs } = require('../src/runner/docker');
const {
  assertDockerHostAllowed, assertInsideSandbox, nonLoopbackInterfaces, SafetyError,
} = require('../src/runner/safety');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'canarydiff.js');

/** Environment of a team laptop: no GitHub Actions marker, no sandbox marker. */
function laptopEnv() {
  const env = { ...process.env };
  delete env.GITHUB_ACTIONS;
  delete env.CANARYDIFF_SANDBOX;
  return env;
}
const cli = (args) => spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8', env: laptopEnv(), timeout: 60000 });

const valueAfter = (args, flag) => args[args.indexOf(flag) + 1];

test('sealed container (B1-B4): no network, all capabilities dropped, no new privileges, non-root, limits', () => {
  const args = dockerRunArgs({
    name: 'c1', network: 'none', command: 'run',
    mounts: [{ path: '/home/runner/work/out/T4/new-dev' }, { path: '/home/runner/work/out/T4/prep-new', readOnly: true }],
  });
  assert.equal(valueAfter(args, '--network'), 'none');
  assert.equal(valueAfter(args, '--cap-drop'), 'ALL');
  assert.equal(valueAfter(args, '--security-opt'), 'no-new-privileges');
  assert.equal(valueAfter(args, '--user'), 'node');
  for (const flag of ['--memory', '--cpus', '--pids-limit', '--read-only', '--rm', '--init']) assert.ok(args.includes(flag), flag);
  assert.ok(args.includes('type=bind,source=/home/runner/work/out/T4/new-dev,target=/home/runner/work/out/T4/new-dev'), 'run folder at the same path');
  assert.ok(args.includes('type=bind,source=/home/runner/work/out/T4/prep-new,target=/home/runner/work/out/T4/prep-new,readonly'));
  assert.equal(args[args.length - 1], 'run');
  assert.ok(!args.some((a) => /^(-e|--env|--env-file|--privileged|--network=host)$/.test(a)), 'no host variables, never privileged');
});

test('package code may never run with network: "run" with a network is refused; phase A gets the same hardening', () => {
  assert.throws(() => dockerRunArgs({ name: 'c', network: 'bridge', command: 'run', mounts: [] }), /--network none/);
  const a = dockerRunArgs({ name: 'c', network: 'bridge', command: 'prepare', mounts: [{ path: '/w/prep-old' }] });
  assert.equal(valueAfter(a, '--network'), 'bridge');
  assert.equal(valueAfter(a, '--user'), 'node');
  assert.equal(valueAfter(a, '--cap-drop'), 'ALL');
  assert.throws(() => dockerRunArgs({ name: 'c', network: 'none', command: 'run', mounts: [{ path: 'relative/dir' }] }), /Unsafe mount/);
  assert.throws(() => dockerRunArgs({ name: 'c', network: 'none', command: 'run', mounts: [{ path: '/w/a,readonly=false' }] }), /Unsafe mount/);
});

test('lock 1 (host): docker mode only on a Linux GitHub Actions runner', () => {
  assert.throws(() => assertDockerHostAllowed({ platform: 'win32', env: { GITHUB_ACTIONS: 'true' } }), SafetyError);
  assert.throws(() => assertDockerHostAllowed({ platform: 'linux', env: {} }), SafetyError);
  assert.doesNotThrow(() => assertDockerHostAllowed({ platform: 'linux', env: { GITHUB_ACTIONS: 'true' } }));
});

test('lock 2 (inside the container): image marker, non-root user, and only loopback for B1-B4 (fail closed)', () => {
  const lo = { lo: [{ address: '127.0.0.1', internal: true }] };
  const good = { platform: 'linux', env: { CANARYDIFF_SANDBOX: '1' }, uid: 1000, ifaces: lo, sysNet: ['lo'] };
  assert.doesNotThrow(() => assertInsideSandbox({ ...good, needNoNetwork: true }));
  assert.throws(() => assertInsideSandbox({ ...good, needNoNetwork: true, platform: 'win32' }), /not the Linux sandbox/);
  assert.throws(() => assertInsideSandbox({ ...good, needNoNetwork: true, env: {} }), /not the CanaryDiff sandbox image/);
  assert.throws(() => assertInsideSandbox({ ...good, needNoNetwork: true, uid: 0 }), /root/);
  const eth = { ...lo, eth0: [{ address: '172.17.0.2', internal: false }] };
  assert.throws(() => assertInsideSandbox({ ...good, needNoNetwork: true, ifaces: eth, sysNet: ['eth0', 'lo'] }), /eth0/);
  assert.throws(() => assertInsideSandbox({ ...good, needNoNetwork: true, sysNet: ['lo', 'eth0'] }), /eth0/, 'an interface without an address counts too');
  assert.throws(() => assertInsideSandbox({ ...good, needNoNetwork: true, sysNet: null }), /could not be listed/);
  // Phase A (download, scripts off) runs with a network on purpose.
  assert.doesNotThrow(() => assertInsideSandbox({ ...good, needNoNetwork: false, ifaces: eth, sysNet: ['eth0', 'lo'] }));
  assert.deepEqual(nonLoopbackInterfaces(eth, ['lo']), ['eth0']);
});

test('sandbox.js refuses outside the sandbox image (exit 3) and creates nothing', () => {
  const runDir = path.join(ROOT, 'out', 'test-sandbox-refusal');
  fs.rmSync(runDir, { recursive: true, force: true });
  fs.mkdirSync(runDir, { recursive: true });
  const r = spawnSync(process.execPath, [path.join(ROOT, 'src', 'runner', 'sandbox.js'), 'run'], {
    input: JSON.stringify({ runDir, prepDir: runDir }), encoding: 'utf8', env: laptopEnv(),
  });
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /Sandbox check failed: .*Refusing to run any package code \(fail closed\)/);
  assert.deepEqual(fs.readdirSync(runDir), []);
});

test('on a laptop, a published package is refused in docker mode before anything is downloaded', () => {
  const out = path.join('out', 'test-docker-refusal');
  fs.rmSync(path.join(ROOT, out), { recursive: true, force: true });
  const r = cli(['compare', 'left-pad', '1.2.0', '1.3.0', '--mode', 'docker', '--out', out]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Docker mode runs only on a Linux GitHub Actions runner.*Nothing was downloaded or run/);
  assert.equal(fs.existsSync(path.join(ROOT, out)), false);
});

test('on a laptop, local-demo still refuses published packages, and docker testsuite / local folders are refused too', () => {
  const r1 = cli(['compare', 'left-pad', '1.2.0', '1.3.0', '--mode', 'local-demo']);
  assert.equal(r1.status, 2);
  assert.match(r1.stderr, /refuses published packages.*Nothing was downloaded or run/);
  const r2 = cli(['testsuite', '--mode', 'docker']);
  assert.equal(r2.status, 2);
  assert.match(r2.stderr, /Docker mode runs only on a Linux GitHub Actions runner/);
  const r3 = cli(['compare', '--local', 'fixtures/T4/old', 'fixtures/T4/new', '--mode', 'docker']);
  assert.equal(r3.status, 2);
});

test('the sandbox image: official Node 22 image, marker set, non-root user, only bin/ src/ and package files copied', () => {
  const dockerfile = fs.readFileSync(path.join(ROOT, 'docker', 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /^FROM node:22[-\w.]*$/m);
  assert.match(dockerfile, /^ENV CANARYDIFF_SANDBOX=1$/m);
  assert.match(dockerfile, /^USER node$/m);
  assert.doesNotMatch(dockerfile, /^(COPY|ADD) \. /m, 'never copies the whole folder');
  assert.doesNotMatch(dockerfile, /^(ARG|ENV) .*(SECRET|TOKEN|PASSWORD|KEY)/im, 'no secret is built into the image');
  const ignore = fs.readFileSync(path.join(ROOT, '.dockerignore'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  assert.equal(ignore[0], '*', 'everything is excluded first');
  assert.deepEqual(ignore.slice(1).sort(), ['!.npmrc', '!bin/', '!package-lock.json', '!package.json', '!src/']);
});
