'use strict';
// M7 fake sink server (brief §10.7, decision A). The ONLY place a package can send anything to in
// local-demo mode. It binds to 127.0.0.1 only, answers every request harmlessly so the package keeps
// running, and logs everything to sink.jsonl (event format ARCHITECTURE.md §5.1, types sink-*).
//
//   HTTP  : any method/path → 200 {"ok":true}; logs host, port, method, path, headers, body.
//   TCP   : raw connections; logs the data. A first line "CANARYDIFF <host> <port> <phase>" written by the
//           recorder (plain sockets only) tells the original destination and is removed from the data.
//           TLS connections are not decrypted: only the server name (SNI) from the ClientHello is logged.
//   DNS   : UDP; answers every A question with 127.0.0.1 (other types: no answer); logs the name.

const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const dgram = require('node:dgram');
const { dataFields, joinChunks } = require('../recorder/format');

const HOST = '127.0.0.1';
const RRTYPES = { 1: 'A', 2: 'NS', 5: 'CNAME', 12: 'PTR', 15: 'MX', 16: 'TXT', 28: 'AAAA', 33: 'SRV', 255: 'ANY' };
const TCP_IDLE_MS = 2000;

/**
 * Starts the sink.
 * @param {{ logFile: string, run: string, getPhase?: () => string }} o
 * @returns {Promise<{ ports: {http:number,tcp:number,dns:number}, host: string, close: () => Promise<void> }>}
 */
async function startSink({ logFile, run, getPhase = () => null }) {
  const log = (type, fields, phase) => {
    const event = { t: Date.now(), run, phase: phase || getPhase(), pid: null, proc: 'sink', pkg: null, file: null, type, ...fields };
    fs.appendFileSync(logFile, `${JSON.stringify(event)}\n`);
  };

  // HTTP
  const httpServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const headers = { ...req.headers };
      const meta = {};
      for (const k of Object.keys(headers)) {
        if (k.startsWith('x-canarydiff-')) {
          meta[k.slice('x-canarydiff-'.length)] = headers[k];
          delete headers[k];
        }
      }
      if (meta.host) headers.host = meta.host;
      const hostHeader = headers.host || '';
      const m = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(hostHeader);
      const host = m ? m[1] : hostHeader || null;
      const port = Number(meta.port) || (m && m[2] ? Number(m[2]) : httpServer.address().port);
      log('sink-http', {
        host, port, method: req.method, path: req.url, headers, ...dataFields('body', joinChunks(chunks)),
      }, meta.phase);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
    req.on('error', () => {});
  });
  httpServer.on('clientError', (err, socket) => socket.destroy());

  // Raw TCP
  const sockets = new Set();
  const tcpServer = net.createServer((socket) => {
    sockets.add(socket);
    const chunks = [];
    let logged = false;
    let replied = false;
    const finish = () => {
      if (logged) return;
      logged = true;
      sockets.delete(socket);
      let buf = joinChunks(chunks);
      let host = null;
      let port = tcpServer.address() ? tcpServer.address().port : null;
      let phase = null;
      let sni = null;
      const pre = /^CANARYDIFF (\S+) (\d+) (\S+)\n/.exec(buf.subarray(0, 512).toString('latin1'));
      if (pre) {
        [, host, port, phase] = pre;
        port = Number(port);
        buf = buf.subarray(Buffer.byteLength(pre[0], 'latin1'));
      }
      if (buf[0] === 0x16) {
        sni = parseSni(buf);
        host = host || sni;
        buf = Buffer.alloc(0); // encrypted: the content is captured by the recorder instead
      }
      log('sink-tcp', { host, port, sni, ...dataFields('data', buf) }, phase);
    };
    socket.setTimeout(TCP_IDLE_MS, () => socket.destroy());
    socket.on('data', (c) => {
      chunks.push(c);
      if (c[0] === 0x16 && chunks.length === 1) {
        // TLS ClientHello: we cannot answer TLS, so log the server name and close.
        socket.destroy();
        return;
      }
      if (!replied) {
        replied = true;
        socket.write('OK\r\n');
      }
    });
    socket.on('error', () => {});
    socket.on('close', finish);
  });

  // DNS (UDP)
  const dns = dgram.createSocket('udp4');
  dns.on('message', (msg, rinfo) => {
    const q = parseDnsQuestion(msg);
    if (!q) return;
    log('sink-dns', { name: q.name, rrtype: RRTYPES[q.qtype] || `TYPE${q.qtype}` });
    dns.send(dnsAnswer(msg, q), rinfo.port, rinfo.address);
  });
  dns.on('error', () => {});

  await new Promise((resolve, reject) => { httpServer.once('error', reject); httpServer.listen(0, HOST, resolve); });
  await new Promise((resolve, reject) => { tcpServer.once('error', reject); tcpServer.listen(0, HOST, resolve); });
  await new Promise((resolve, reject) => { dns.once('error', reject); dns.bind(0, HOST, resolve); });

  const ports = { http: httpServer.address().port, tcp: tcpServer.address().port, dns: dns.address().port };
  const close = async () => {
    for (const s of sockets) s.destroy();
    httpServer.closeAllConnections();
    await Promise.all([
      new Promise((r) => httpServer.close(() => r())),
      new Promise((r) => tcpServer.close(() => r())),
      new Promise((r) => dns.close(() => r())),
    ]);
  };
  return { ports, host: HOST, addresses: { http: httpServer.address(), tcp: tcpServer.address(), dns: dns.address() }, close };
}

/** Reads the server name (SNI) from a TLS ClientHello, or null. */
function parseSni(buf) {
  try {
    let p = 5; // record header
    if (buf[p] !== 0x01) return null; // ClientHello
    p += 4 + 2 + 32; // handshake header, version, random
    p += 1 + buf[p]; // session id
    p += 2 + buf.readUInt16BE(p); // cipher suites
    p += 1 + buf[p]; // compression methods
    const end = p + 2 + buf.readUInt16BE(p);
    p += 2;
    while (p + 4 <= end && p + 4 <= buf.length) {
      const type = buf.readUInt16BE(p);
      const len = buf.readUInt16BE(p + 2);
      if (type === 0) {
        const nameLen = buf.readUInt16BE(p + 7);
        return buf.subarray(p + 9, p + 9 + nameLen).toString('ascii');
      }
      p += 4 + len;
    }
  } catch {
    // malformed or cut ClientHello
  }
  return null;
}

/** Parses the first question of a DNS query: { name, qtype, end } or null. */
function parseDnsQuestion(msg) {
  if (msg.length < 12 || msg.readUInt16BE(4) < 1) return null;
  const labels = [];
  let p = 12;
  while (p < msg.length && msg[p] !== 0) {
    const len = msg[p];
    if (len > 63 || p + 1 + len > msg.length) return null;
    labels.push(msg.subarray(p + 1, p + 1 + len).toString('latin1'));
    p += 1 + len;
  }
  if (p + 5 > msg.length) return null;
  return { name: labels.join('.'), qtype: msg.readUInt16BE(p + 1), end: p + 5 };
}

/** Answer: same id and question; for A questions one answer 127.0.0.1 (TTL 60). */
function dnsAnswer(msg, q) {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(msg.readUInt16BE(0), 0); // id
  header.writeUInt16BE(0x8180, 2); // response, recursion desired + available, no error
  header.writeUInt16BE(1, 4); // questions
  header.writeUInt16BE(q.qtype === 1 ? 1 : 0, 6); // answers
  const question = msg.subarray(12, q.end);
  if (q.qtype !== 1) return Buffer.concat([header, question]);
  const answer = Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 127, 0, 0, 1]);
  return Buffer.concat([header, question, answer]);
}

module.exports = { startSink, parseSni, parseDnsQuestion };
