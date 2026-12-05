'use strict';
// M6 recorder: runs our own harmless helper script test/recorder-channels.js under the recorder, with the
// local sink, in a clean environment. Every network call is diverted to the sink on 127.0.0.1.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync, spawn } = require('node:child_process');
const { startSink } = require('../src/sink');
const { generateCanaries, plantHome } = require('../src/canary');
const { buildRunEnv, runFolders } = require('../src/runner/env');

const ROOT = path.join(__dirname, '..');
const RECORDER = path.join(ROOT, 'src', 'recorder', 'preload.js');
fs.mkdirSync(path.join(ROOT, 'out'), { recursive: true });

const readLog = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

async function runUnderRecorder(script, { recorder = RECORDER, dirName = 'test-recorder-' } = {}) {
  const dir = fs.mkdtempSync(path.join(ROOT, 'out', dirName));
  const runDir = path.join(dir, 'new-dev');
  const set = generateCanaries();
  plantHome(set, 'dev', path.join(runDir, 'home'));
  for (const f of runFolders(runDir)) fs.mkdirSync(f, { recursive: true });
  const sink = await startSink({ logFile: path.join(runDir, 'sink.jsonl'), run: 'new/dev', getPhase: () => 'B3' });
  const env = buildRunEnv({
    runDir, homeDir: path.join(runDir, 'home'), profile: 'dev', canaryEnv: set.env, run: 'new/dev', phase: 'B3', sink: sink.ports, recorder,
  });
  const child = spawn(process.execPath, [script], { cwd: runDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  const code = await new Promise((resolve) => child.on('close', resolve));
  await new Promise((r) => setTimeout(r, 200));
  await sink.close();
  return {
    dir, runDir, set, sink, code, stdout, stderr,
    events: readLog(path.join(runDir, 'events.jsonl')),
    sinkEvents: readLog(path.join(runDir, 'sink.jsonl')),
    audit: readLog(path.join(runDir, 'netaudit.jsonl')),
  };
}

test('recorder: one event per channel, with run, phase, process and package', async () => {
  const r = await runUnderRecorder(path.join(ROOT, 'test', 'recorder-channels.js'));
  try {
    assert.equal(r.code, 0, r.stderr);
    const token = r.set.env.GITHUB_TOKEN;
    const npmToken = /_authToken=(\S+)/.exec(r.set.files['.npmrc'])[1];
    const of = (type) => r.events.filter((e) => e.type === type);
    const fields = ['t', 'run', 'phase', 'pid', 'proc', 'pkg', 'file', 'type'];
    for (const e of r.events) for (const f of fields) assert.ok(f in e, `${f} in ${JSON.stringify(e)}`);
    const own = r.events.filter((e) => e.file === 'test/recorder-channels.js');
    assert.ok(own.length > 0);
    for (const e of own) {
      assert.equal(e.run, 'new/dev');
      assert.equal(e.phase, 'B3');
      assert.equal(e.pkg, 'canarydiff');
      assert.match(e.proc, /^node .*recorder-channels\.js$/);
    }

    assert.ok(of('env-read').some((e) => e.name === 'GITHUB_TOKEN'));
    assert.ok(of('file-read').some((e) => e.path.endsWith(`${path.sep}.npmrc`)));
    assert.ok(of('file-write').some((e) => e.path.endsWith('channels.txt') && e.data === `copy=${token}`));
    const h = of('http')[0];
    assert.deepEqual(
      { protocol: h.protocol, host: h.host, port: h.port, method: h.method, path: h.path, body: h.body },
      { protocol: 'https', host: 'collect.attacker.test', port: 443, method: 'POST', path: '/h?x=1', body: `gh=${token}` },
    );
    assert.equal(h.headers['content-type'], 'text/plain');
    const f = of('fetch')[0];
    assert.equal(f.url, 'https://collect.attacker.test/f');
    assert.ok(f.body.includes(npmToken), 'fetch body captured');
    const sockets = of('socket');
    assert.ok(sockets.some((e) => e.host === 'raw.attacker.test' && e.port === 4444 && e.tls === false && e.data === `raw=${token}`), JSON.stringify(sockets));
    assert.ok(sockets.some((e) => e.host === 'tls.attacker.test' && e.tls === true && e.data === 'tls-data'), JSON.stringify(sockets));
    assert.ok(sockets.some((e) => e.protocol === 'udp' && e.host === '192.0.2.1' && e.blocked === true));
    const dnsNames = of('dns').map((e) => `${e.name}/${e.rrtype}`);
    assert.ok(dnsNames.includes('616263.dns.attacker.test/A'), dnsNames.join());
    assert.ok(dnsNames.includes('txt.attacker.test/TXT'), dnsNames.join());
    const execs = of('exec');
    assert.ok(execs.some((e) => e.command === process.execPath && !e.blocked));
    assert.ok(execs.some((e) => e.command === 'curl' && e.blocked === true), 'a non-Node program is refused');
    assert.match(r.stdout, /"refusedStatus":126/);
    assert.ok(of('eval').some((e) => e.kind === 'Function' && e.excerpt === 'return 1'));
    assert.ok(of('eval').some((e) => e.kind === 'vm'));

    // The sink received the diverted traffic.
    const sinkTypes = new Set(r.sinkEvents.map((e) => e.type));
    for (const t of ['sink-http', 'sink-tcp', 'sink-dns']) assert.ok(sinkTypes.has(t), `${t} in sink.jsonl`);
    assert.ok(r.sinkEvents.some((e) => e.type === 'sink-http' && e.host === 'collect.attacker.test' && e.body === `gh=${token}`));
    assert.ok(r.sinkEvents.some((e) => e.type === 'sink-tcp' && e.host === 'raw.attacker.test' && e.port === 4444 && e.data === `raw=${token}`));
    assert.ok(r.sinkEvents.some((e) => e.type === 'sink-tcp' && e.sni === 'tls.attacker.test'));

    // Fail closed: every connection and DNS query that left the process went to the sink on 127.0.0.1.
    assert.ok(r.audit.length >= 5, 'audit log is written');
    const sinkPorts = new Set(Object.values(r.sink.ports));
    for (const a of r.audit) {
      assert.equal(a.host, '127.0.0.1', JSON.stringify(a));
      assert.ok(sinkPorts.has(a.port), JSON.stringify(a));
    }
    // The recorder did not record its own log writes.
    assert.ok(!r.events.some((e) => e.type === 'file-write' && /events\.jsonl|netaudit\.jsonl/.test(e.path)));
  } finally {
    fs.rmSync(r.dir, { recursive: true, force: true });
  }
});

test('NODE_OPTIONS works when the recorder path contains spaces', async () => {
  const base = fs.mkdtempSync(path.join(ROOT, 'out', 'test-rec space-'));
  const recDir = path.join(base, 'recorder with spaces');
  fs.mkdirSync(recDir, { recursive: true });
  for (const f of ['preload.js', 'format.js']) fs.copyFileSync(path.join(ROOT, 'src', 'recorder', f), path.join(recDir, f));
  const script = path.join(base, 'reads-env.js');
  fs.writeFileSync(script, "'use strict';\nconsole.log(typeof process.env.NPM_TOKEN);\n");
  const r = await runUnderRecorder(script, { recorder: path.join(recDir, 'preload.js') });
  try {
    assert.equal(r.code, 0, r.stderr);
    assert.ok(r.events.some((e) => e.type === 'env-read' && e.name === 'NPM_TOKEN'), 'the recorder loaded from a path with spaces');
  } finally {
    fs.rmSync(r.dir, { recursive: true, force: true });
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('the recorder refuses to run a process without the sink (fail closed)', () => {
  const r = spawnSync(process.execPath, ['--require', RECORDER, '-e', 'console.log("ran")'], {
    env: { SystemRoot: process.env.SystemRoot || '', CANARYDIFF_EVENTS: path.join(ROOT, 'out', 'never.jsonl') }, encoding: 'utf8',
  });
  assert.equal(r.status, 97);
  assert.equal(r.stdout, '');
});
