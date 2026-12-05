'use strict';
// M7 fake sink. The test talks only to the sink on 127.0.0.1; runs no package code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const tls = require('node:tls');
const dns = require('node:dns');
const { startSink } = require('../src/sink');

const ROOT = path.join(__dirname, '..');
fs.mkdirSync(path.join(ROOT, 'out'), { recursive: true });

const readLog = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const waitFor = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  return fn();
};

test('sink binds to 127.0.0.1 only and logs HTTP, raw TCP, TLS server name and DNS', async () => {
  const dir = fs.mkdtempSync(path.join(ROOT, 'out', 'test-sink-'));
  const logFile = path.join(dir, 'sink.jsonl');
  let phase = 'B1';
  const sink = await startSink({ logFile, run: 'new/dev', getPhase: () => phase });
  try {
    for (const a of Object.values(sink.addresses)) assert.equal(a.address, '127.0.0.1');

    // HTTP: answered harmlessly; original destination passed in x-canarydiff-* headers is logged, headers removed.
    const status = await new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1', port: sink.ports.http, method: 'POST', path: '/c?x=1',
        headers: { host: 'collect.attacker.test', 'x-canarydiff-port': '443', 'x-canarydiff-phase': 'B2', 'content-type': 'text/plain' },
      }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject);
      req.end('hello=fake');
    });
    assert.equal(status, 200);

    // Raw TCP with the recorder's first line.
    await new Promise((resolve) => {
      const s = net.connect(sink.ports.tcp, '127.0.0.1', () => { s.write('CANARYDIFF raw.example.test 9999 B3\n'); s.end('ping-data'); });
      s.on('close', resolve);
      s.on('error', resolve);
      s.resume();
    });

    // TLS: the sink cannot decrypt; it logs the server name only.
    await new Promise((resolve) => {
      const s = tls.connect({ host: '127.0.0.1', port: sink.ports.tcp, servername: 'tls.attacker.test', rejectUnauthorized: true });
      s.on('error', resolve);
      s.on('close', resolve);
    });

    // DNS: every A question gets 127.0.0.1.
    phase = 'B4';
    const resolver = new dns.promises.Resolver();
    resolver.setServers([`127.0.0.1:${sink.ports.dns}`]);
    assert.deepEqual(await resolver.resolve4('anything.attacker.test'), ['127.0.0.1']);

    const events = await waitFor(() => { const e = readLog(logFile); return e.length >= 4 ? e : null; });
    const byType = (t) => events.filter((e) => e.type === t);
    const h = byType('sink-http')[0];
    assert.deepEqual(
      { run: h.run, phase: h.phase, pid: h.pid, proc: h.proc, pkg: h.pkg, file: h.file, host: h.host, port: h.port, method: h.method, path: h.path, body: h.body },
      { run: 'new/dev', phase: 'B2', pid: null, proc: 'sink', pkg: null, file: null, host: 'collect.attacker.test', port: 443, method: 'POST', path: '/c?x=1', body: 'hello=fake' },
    );
    assert.equal(h.headers['x-canarydiff-port'], undefined);
    assert.equal(typeof h.t, 'number');
    const tcp = byType('sink-tcp');
    const plain = tcp.find((e) => e.data === 'ping-data');
    assert.ok(plain, JSON.stringify(tcp));
    assert.equal(plain.host, 'raw.example.test');
    assert.equal(plain.port, 9999);
    assert.equal(plain.phase, 'B3');
    assert.ok(tcp.find((e) => e.sni === 'tls.attacker.test'), JSON.stringify(tcp));
    const d = byType('sink-dns')[0];
    assert.equal(d.name, 'anything.attacker.test');
    assert.equal(d.rrtype, 'A');
    assert.equal(d.phase, 'B4');
  } finally {
    await sink.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
