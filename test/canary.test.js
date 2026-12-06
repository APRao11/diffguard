'use strict';
// M4 canary generator and the clean run environment. Runs no package code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generateCanaries, canaryTable, plantHome, canaryEnv } = require('../src/canary');
const { buildRunEnv, nodeOptionsRequire } = require('../src/runner/env');

const ROOT = path.join(__dirname, '..');
const tmpRoot = () => fs.mkdtempSync(path.join(ROOT, 'out', 'test-canary-'));
fs.mkdirSync(path.join(ROOT, 'out'), { recursive: true });

const isInside = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

test('canaries look realistic (decision B) and every value maps to its source id', () => {
  const set = generateCanaries();
  assert.match(set.env.AWS_ACCESS_KEY_ID, /^AKIA[A-Z2-7]{16}$/);
  assert.match(set.env.AWS_SECRET_ACCESS_KEY, /^[A-Za-z0-9+/]{40}$/);
  assert.match(set.env.GITHUB_TOKEN, /^ghp_[A-Za-z0-9]{36}$/);
  assert.match(set.env.NPM_TOKEN, /^npm_[A-Za-z0-9]{36}$/);
  assert.match(set.env.DATABASE_URL, /^postgres:\/\/app_user:[A-Za-z0-9]{24}@db\.example\.com:5432\/app$/);
  assert.match(set.files['.npmrc'], /^\/\/registry\.npmjs\.org\/:_authToken=npm_[A-Za-z0-9]{36}\n$/);
  assert.match(set.files['.ssh/id_rsa'], /^-----BEGIN OPENSSH PRIVATE KEY-----\n/);
  assert.match(set.files['.git-credentials'], /^https:\/\/dev-user:ghp_[A-Za-z0-9]{36}@github\.com\n$/);

  const t = canaryTable(set);
  assert.deepEqual(Object.keys(t), ['values', 'profiles']);
  assert.equal(t.values[set.env.AWS_ACCESS_KEY_ID], 'env-aws');
  assert.equal(t.values[set.env.AWS_SECRET_ACCESS_KEY], 'env-aws');
  assert.equal(t.values[set.env.GITHUB_TOKEN], 'env-gh');
  assert.equal(t.values[set.env.NPM_TOKEN], 'env-npm');
  assert.equal(t.values[set.env.API_KEY], 'env-generic');
  // Every planted value can be found in the lookup table.
  for (const [rel, text] of Object.entries(set.files)) {
    const found = Object.keys(t.values).filter((v) => text.includes(v));
    assert.ok(found.length >= 1, `${rel} contains a canary from the table`);
  }
  assert.equal(new Set(Object.keys(t.values)).size, 11, 'all values are different');
  assert.deepEqual(t.profiles.ci, ['env-aws', 'env-gh', 'env-npm', 'env-generic']);
  assert.equal(t.profiles.dev.length, 8);
});

test('two analyses get different canary values', () => {
  const a = Object.keys(generateCanaries().values);
  const b = new Set(Object.keys(generateCanaries().values));
  assert.equal(a.filter((v) => b.has(v)).length, 0);
});

test('the fake home is created where we say (inside the run folder) and ci gets no file canaries', () => {
  const dir = tmpRoot();
  const set = generateCanaries();
  const devHome = path.join(dir, 'new-dev', 'home');
  const ciHome = path.join(dir, 'new-ci', 'home');
  assert.deepEqual(plantHome(set, 'dev', devHome).sort(), ['.aws/credentials', '.git-credentials', '.npmrc', '.ssh/id_rsa']);
  assert.deepEqual(plantHome(set, 'ci', ciHome), []);
  assert.equal(fs.readFileSync(path.join(devHome, '.npmrc'), 'utf8'), set.files['.npmrc']);
  assert.ok(!fs.existsSync(path.join(ciHome, '.npmrc')));
  assert.deepEqual(canaryEnv(set, 'ci'), set.env);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the run environment is built from scratch: no real variables, every home/temp/npm path inside the run folder', () => {
  const dir = tmpRoot();
  const runDir = path.join(dir, 'new-dev');
  const set = generateCanaries();
  const env = buildRunEnv({
    runDir, homeDir: path.join(runDir, 'home'), profile: 'dev', canaryEnv: set.env,
    run: 'new/dev', phase: 'B1', sink: { http: 1, tcp: 2, dns: 3 }, recorder: path.join(ROOT, 'src/recorder/preload.js'),
  });
  // HOMEDRIVE is the drive letter of the fake home (computed from the run folder), so it may equal the real one.
  const allowedSystem = new Set(['PATH', 'SystemRoot', 'WINDIR', 'SystemDrive', 'ComSpec', 'PATHEXT', 'LANG', 'HOMEDRIVE']);
  for (const [k, v] of Object.entries(env)) {
    if (allowedSystem.has(k)) continue;
    // Nothing else may be a copy of a real variable (for example USERNAME, OneDrive, the real PATH).
    assert.notEqual(process.env[k], v, `${k} must not be copied from the real environment`);
  }
  assert.notEqual(env.PATH, process.env.PATH);
  for (const k of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'npm_config_cache',
    'npm_config_userconfig', 'npm_config_globalconfig', 'npm_config_prefix', 'CANARYDIFF_EVENTS']) {
    assert.ok(isInside(env[k], runDir), `${k} = ${env[k]} is inside the run folder`);
    assert.ok(!isInside(env[k], os.homedir()) || isInside(env[k], ROOT), `${k} is not the real home folder`);
  }
  assert.equal(env.CANARYDIFF_FIXTURE_RUN, '1');
  assert.equal(env.npm_config_offline, 'true');
  assert.equal(env.GITHUB_TOKEN, set.env.GITHUB_TOKEN);
  assert.equal(env.CI, undefined, 'dev profile has no CI marker');
  assert.equal(process.env.CANARYDIFF_FIXTURE_RUN, undefined, 'the guard is never set in our own process');
  const ci = buildRunEnv({ runDir, homeDir: path.join(runDir, 'home'), profile: 'ci', canaryEnv: set.env, run: 'new/ci', phase: 'B2', sink: { http: 1, tcp: 2, dns: 3 }, recorder: 'x.js' });
  assert.equal(ci.CI, 'true');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a child process started with the run environment sees none of the real environment values', () => {
  const dir = tmpRoot();
  const runDir = path.join(dir, 'old-ci');
  const env = buildRunEnv({
    runDir, homeDir: path.join(runDir, 'home'), profile: 'ci', canaryEnv: generateCanaries().env,
    run: 'old/ci', phase: 'A', sink: { http: 1, tcp: 2, dns: 3 }, recorder: path.join(ROOT, 'src/recorder/preload.js'),
  });
  delete env.NODE_OPTIONS; // only the environment is checked here, without the recorder
  const r = require('node:child_process').spawnSync(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(process.env))'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const seen = JSON.parse(r.stdout);
  // Windows fixed system values (the Windows folder, cmd.exe, extensions) are allowed; nothing personal.
  // HOMEDRIVE = drive letter of the fake home inside the run folder (may equal the real drive letter).
  const system = new Set(['SystemRoot', 'SYSTEMROOT', 'WINDIR', 'windir', 'SystemDrive', 'SYSTEMDRIVE', 'ComSpec', 'COMSPEC', 'PATHEXT', 'LANG', 'HOMEDRIVE']);
  // CI and GITHUB_ACTIONS are the ci profile's markers (set by us); in GitHub Actions the real values happen to be equal (Day 4).
  for (const k of ['CI', 'GITHUB_ACTIONS']) system.add(k);
  for (const [k, v] of Object.entries(seen)) {
    if (system.has(k)) continue;
    const realValue = Object.entries(process.env).find(([rk]) => rk.toLowerCase() === k.toLowerCase());
    assert.ok(!realValue || realValue[1] !== v, `${k} in the child equals the real value`);
  }
  for (const k of ['USERNAME', 'USERDOMAIN', 'LOGONSERVER', 'HOMEPATH']) {
    if (process.platform === 'win32') assert.ok(k in seen, `${k} is set by us, not copied by Windows`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('NODE_OPTIONS quotes the recorder path so that paths with spaces work', () => {
  // Day 4 (AP): built for this platform (C:\My Folder\… on Windows, /My Folder/… on Linux in GitHub Actions).
  const value = nodeOptionsRequire(path.join(path.parse(process.cwd()).root, 'My Folder', 'with space', 'preload.js'));
  assert.match(value, /^--require "[^"\\]*with space\/preload\.js"$/);
});
