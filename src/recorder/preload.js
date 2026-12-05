'use strict';
// M6 behaviour recorder (brief §10.6). Loaded into EVERY Node process of a run with
// NODE_OPTIONS=--require "<this file>" (set by the runner, src/runner/env.js), before any package code.
// It wraps Node's built-in functions so that every call is logged to events.jsonl first
// (event format: ARCHITECTURE.md §5.1).
//
// FAIL CLOSED (local-demo mode): nothing may reach the real network.
//   - http/https requests and fetch() are logged with their plain-text body (captured inside Node, before
//     any encryption) and then sent as plain HTTP to the local sink instead of the real destination.
//   - Every other TCP connection (net, tls, anything) is diverted to the sink's TCP port.
//   - Every DNS lookup is answered via the sink's DNS server (127.0.0.1); the system resolver is never used
//     for a name.
//   - UDP packets (dgram) are logged and dropped. Named pipes / Unix sockets are logged and refused.
//   - Programs that are not Node (curl, powershell …) are logged and NOT started, because the recorder
//     could not see inside them.
// Every connection or DNS query that actually leaves this process is written to netaudit.jsonl, so a test can
// prove that all of them went to 127.0.0.1 (the sink).

(function installRecorder() {
  const EVENTS = process.env.CANARYDIFF_EVENTS;
  if (!EVENTS) return; // not started by the CanaryDiff runner: do nothing

  // ---- Originals and settings (read BEFORE anything is wrapped, so the recorder never records itself) ----
  const fs = require('node:fs');
  const path = require('node:path');
  const net = require('node:net');
  const tls = require('node:tls');
  const dns = require('node:dns');
  const dgram = require('node:dgram');
  const http = require('node:http');
  const https = require('node:https');
  const vm = require('node:vm');
  const childProcess = require('node:child_process');
  const Module = require('node:module');
  const { dataFields, joinChunks, plainHeaders } = require('./format');

  const realEnv = process.env;
  const AUDIT = realEnv.CANARYDIFF_AUDIT || null;
  const RUN = realEnv.CANARYDIFF_RUN || null;
  const sinkSpec = /^http=(\d+),tcp=(\d+),dns=(\d+)$/.exec(realEnv.CANARYDIFF_SINK || '');
  if (!sinkSpec) {
    // Fail closed: without a sink we could not divert traffic, so this process must not run.
    process.stderr.write('canarydiff recorder: CANARYDIFF_SINK is missing; refusing to run without the local sink.\n');
    process.exit(97);
  }
  const SINK = { http: Number(sinkSpec[1]), tcp: Number(sinkSpec[2]), dns: Number(sinkSpec[3]) };
  const SINK_HOST = '127.0.0.1';
  const SINK_PORTS = new Set([SINK.http, SINK.tcp]);
  const RECORDER_ENV = {};
  for (const k of Object.keys(realEnv)) if (k.startsWith('CANARYDIFF_') || k === 'NODE_OPTIONS') RECORDER_ENV[k] = realEnv[k];
  const RECORDER_DIR = __dirname;
  const HARNESS = path.join(__dirname, '..', 'runner', 'harness.js');
  const origAppend = fs.appendFileSync;
  const origReadFileSync = fs.readFileSync;
  const origExistsSync = fs.existsSync;
  const OrigFunction = Function;
  const origPrepare = Error.prepareStackTrace;

  // npm's own activity (cache, config, its own files) is not package behaviour: in the npm process we only
  // record commands it starts and any network attempt.
  const mainScript = process.argv[1] ? path.resolve(process.argv[1]) : '';
  const IS_NPM = /[\\/]npm[\\/]bin[\\/]np[mx]-cli\.js$/i.test(mainScript);

  let phase = realEnv.CANARYDIFF_PHASE || null;
  // The B2-B4 harness changes the phase inside one process.
  Object.defineProperty(globalThis, Symbol.for('canarydiff.setPhase'), { value: (p) => { phase = p; }, enumerable: false });

  let busy = false; // re-entry guard: while the recorder works, nothing is recorded

  // ---- Process name, call-stack attribution ----
  const shown = (p) => {
    const rel = path.relative(process.cwd(), p);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : path.basename(p);
  };
  const PROC = IS_NPM
    ? `npm ${process.argv.slice(2).join(' ')}`.trim()
    : ['node', ...(mainScript ? [shown(mainScript)] : []), ...process.argv.slice(2)].join(' ');

  /** Stack frames (file names) above the recorder. */
  function frames() {
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 40;
    Error.prepareStackTrace = (_, cs) => cs;
    const holder = {};
    Error.captureStackTrace(holder, frames);
    const cs = holder.stack;
    Error.prepareStackTrace = origPrepare;
    Error.stackTraceLimit = limit;
    const out = [];
    for (const c of Array.isArray(cs) ? cs : []) {
      const f = c.getFileName();
      if (!f) continue;
      if (f.startsWith('file://')) out.push(require('node:url').fileURLToPath(f));
      else out.push(f);
    }
    return out.filter((f) => !(path.isAbsolute(f) && path.dirname(f) === RECORDER_DIR));
  }

  const pkgCache = new Map();
  /** Nearest package.json above a file: { name, root } (read with the original fs, never logged). */
  function packageOf(file) {
    let dir = path.dirname(file);
    const seen = [];
    while (true) {
      if (pkgCache.has(dir)) break;
      seen.push(dir);
      const pj = path.join(dir, 'package.json');
      if (origExistsSync(pj)) {
        let name = null;
        try { name = JSON.parse(origReadFileSync(pj, 'utf8')).name || null; } catch { /* unreadable */ }
        pkgCache.set(dir, { name, root: dir });
        break;
      }
      const up = path.dirname(dir);
      if (up === dir) { pkgCache.set(dir, null); break; }
      dir = up;
    }
    const found = pkgCache.get(dir);
    for (const d of seen) pkgCache.set(d, found);
    return found;
  }

  /**
   * Who caused this call. direct = the frame that called the wrapped function (may be node:internal);
   * user = first frame that is not Node's own code. ours = the caller is CanaryDiff's harness.
   */
  function context() {
    const fr = frames();
    const direct = fr[0] || null;
    const user = fr.find((f) => !f.startsWith('node:')) || null;
    const ours = user === HARNESS;
    let pkg = null;
    let file = null;
    if (user && !ours && path.isAbsolute(user)) {
      const p = packageOf(user);
      if (p) {
        pkg = p.name;
        file = path.relative(p.root, user).split(path.sep).join('/');
      }
    }
    return { internal: !direct || direct.startsWith('node:'), ours, pkg, file, phase, t: Date.now() };
  }

  function write(file, obj) {
    try { origAppend(file, `${JSON.stringify(obj)}\n`); } catch { /* logging must never break the package */ }
  }

  function emit(type, fields, ctx) {
    write(EVENTS, {
      t: ctx.t, run: RUN, phase: ctx.phase, pid: process.pid, proc: PROC, pkg: ctx.pkg, file: ctx.file, type, ...fields,
    });
  }

  function audit(kind, host, port, target) {
    if (AUDIT) write(AUDIT, { t: Date.now(), pid: process.pid, proc: PROC, kind, host, port, for: target });
  }

  /** Runs fn with the re-entry guard; returns null instead of throwing. */
  function guarded(fn) {
    if (busy) return null;
    busy = true;
    try { return fn(); } catch { return null; } finally { busy = false; }
  }

  const seen = new Set();
  const once = (key) => {
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };

  // A package-behaviour event is recorded only if the call came from package code (not from Node itself,
  // not from npm, not from our harness).
  const fromPackage = (ctx) => ctx && !ctx.internal && !ctx.ours && !IS_NPM;

  // ---- Environment reads ----
  if (!IS_NPM) {
    process.env = new Proxy(realEnv, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && !busy) {
          const ctx = guarded(context);
          if (fromPackage(ctx) && once(`env|${prop}|${ctx.pkg}|${ctx.file}|${ctx.phase}`)) guarded(() => emit('env-read', { name: prop }, ctx));
        }
        return Reflect.get(target, prop, receiver);
      },
      ownKeys(target) {
        if (!busy) {
          const ctx = guarded(context);
          // Listing all variables (e.g. JSON.stringify(process.env)) is recorded as name "*".
          if (fromPackage(ctx) && once(`env|*|${ctx.pkg}|${ctx.file}|${ctx.phase}`)) guarded(() => emit('env-read', { name: '*' }, ctx));
        }
        return Reflect.ownKeys(target);
      },
    });
  }

  // ---- File reads and writes ----
  const shownPath = (p) => (typeof p === 'number' ? `fd:${p}` : path.resolve(p instanceof URL ? require('node:url').fileURLToPath(p) : String(p)));
  const isOurFile = (abs) => abs === EVENTS || abs === AUDIT;

  // In the npm process file activity is npm's own (cache, config): those wrappers are not installed at all.
  function wrapRead(obj, name) {
    const orig = obj[name];
    if (IS_NPM || typeof orig !== 'function') return;
    obj[name] = function wrappedRead(p, ...rest) {
      if (!busy) {
        const ctx = guarded(context);
        guarded(() => {
          const abs = shownPath(p);
          if (fromPackage(ctx) && !isOurFile(abs) && once(`fr|${abs}|${ctx.pkg}|${ctx.file}|${ctx.phase}`)) emit('file-read', { path: abs }, ctx);
        });
      }
      return orig.call(this, p, ...rest);
    };
  }
  for (const n of ['readFileSync', 'readFile', 'createReadStream']) wrapRead(fs, n);
  wrapRead(fs.promises, 'readFile');

  function wrapWrite(obj, name) {
    const orig = obj[name];
    if (IS_NPM || typeof orig !== 'function') return;
    obj[name] = function wrappedWrite(p, data, ...rest) {
      if (!busy) {
        const ctx = guarded(context);
        guarded(() => {
          const abs = shownPath(p);
          if (!fromPackage(ctx) || isOurFile(abs)) return;
          const recordable = typeof data === 'string' || ArrayBuffer.isView(data);
          emit('file-write', { path: abs, ...dataFields('data', recordable ? data : `[not recorded: ${typeof data}]`) }, ctx);
        });
      }
      return orig.call(this, p, data, ...rest);
    };
  }
  for (const n of ['writeFileSync', 'writeFile', 'appendFileSync', 'appendFile']) wrapWrite(fs, n);
  for (const n of ['writeFile', 'appendFile']) wrapWrite(fs.promises, n);

  const openStreams = new Set();
  const origCreateWriteStream = fs.createWriteStream;
  if (!IS_NPM) fs.createWriteStream = function createWriteStream(p, ...rest) {
    const stream = origCreateWriteStream.call(this, p, ...rest);
    const ctx = busy ? null : guarded(context);
    if (fromPackage(ctx)) {
      const abs = shownPath(p);
      const rec = { chunks: [], done: false };
      const flush = () => {
        if (rec.done) return;
        rec.done = true;
        openStreams.delete(flush);
        emit('file-write', { path: abs, ...dataFields('data', joinChunks(rec.chunks)) }, ctx);
      };
      const w = stream.write;
      stream.write = function (chunk, ...a) { if (chunk != null && typeof chunk !== 'function') rec.chunks.push(chunk); return w.call(this, chunk, ...a); };
      const e = stream.end;
      stream.end = function (chunk, ...a) { if (chunk != null && typeof chunk !== 'function') rec.chunks.push(chunk); return e.call(this, chunk, ...a); };
      stream.on('close', flush);
      openStreams.add(flush);
    }
    return stream;
  };

  // ---- Commands started (child_process) ----
  const NODE_NAMES = new Set(['node', 'node.exe', path.basename(process.execPath).toLowerCase()]);
  const SAFE_NODE_LINE = /^"?(?:node(?:\.exe)?|[^"]*[\\/]node(?:\.exe)?)"?(?:\s+[^&|<>^\r\n`$;()%!]*)?$/i;

  /** True if this command starts Node (and so the recorder too). Anything else is not started. */
  function startsNodeOnly(file, args, shellText) {
    if (shellText !== null) return SAFE_NODE_LINE.test(shellText.trim());
    const base = path.basename(String(file)).toLowerCase();
    if (String(file) === process.execPath || NODE_NAMES.has(base)) return true;
    if (/^(cmd|cmd\.exe)$/.test(base)) {
      const i = args.findIndex((a) => /^\/c$/i.test(a));
      if (i < 0) return false;
      const text = args.slice(i + 1).join(' ').replace(/^"(.*)"$/s, '$1');
      return SAFE_NODE_LINE.test(text.trim());
    }
    if (/^(sh|bash|dash)$/.test(base)) {
      const i = args.indexOf('-c');
      return i >= 0 && SAFE_NODE_LINE.test(String(args[i + 1] || '').trim());
    }
    return false;
  }

  /** Makes sure a child gets the recorder too, even when the caller passes its own env. */
  function withRecorderEnv(opts) {
    if (!opts || !opts.env) return opts;
    const env = { ...opts.env, ...RECORDER_ENV };
    if (opts.env.NODE_OPTIONS && opts.env.NODE_OPTIONS !== RECORDER_ENV.NODE_OPTIONS) env.NODE_OPTIONS = `${RECORDER_ENV.NODE_OPTIONS} ${opts.env.NODE_OPTIONS}`;
    return { ...opts, env };
  }

  const BLOCKED_ARGS = ['-e', 'process.exit(126)']; // harmless stand-in for a refused program

  /**
   * kind: 'spawn' (file, args, opts) | 'exec' (command, opts) | 'fork' (module, args, opts)
   * Records the command; refuses non-Node programs by running `node -e "process.exit(126)"` instead.
   */
  function wrapChild(name, kind) {
    const orig = childProcess[name];
    childProcess[name] = function wrappedChild(...a) {
      let file;
      let args = [];
      let opts;
      let rest = [];
      if (kind === 'exec') {
        file = a[0];
        if (typeof a[1] === 'object' && a[1] !== null) { opts = a[1]; rest = a.slice(2); } else rest = a.slice(1);
      } else {
        file = a[0];
        let i = 1;
        if (Array.isArray(a[i])) { args = a[i].map(String); i += 1; }
        if (typeof a[i] === 'object' && a[i] !== null) { opts = a[i]; i += 1; }
        rest = a.slice(i);
      }
      const shellText = kind === 'exec' ? String(file) : (opts && opts.shell ? [file, ...args].join(' ') : null);
      const allowed = kind === 'fork' || startsNodeOnly(file, args, shellText);
      let ctx = guarded(context) || { pkg: null, file: null, phase, t: Date.now() };
      // npm starting an install script: attribute the command to the package whose script it is.
      if (IS_NPM && opts && opts.env && opts.env.npm_package_name) ctx = { ...ctx, pkg: opts.env.npm_package_name, file: 'package.json' };
      guarded(() => emit('exec', {
        command: kind === 'fork' ? 'node' : String(file),
        args: kind === 'fork' ? [String(file), ...args] : args,
        envKeys: opts && opts.env ? Object.keys(opts.env) : null,
        ...(allowed ? {} : { blocked: true }),
      }, ctx));
      const safeOpts = withRecorderEnv(opts);
      if (allowed) {
        if (kind === 'exec') return safeOpts ? orig.call(this, file, safeOpts, ...rest) : orig.call(this, file, ...rest);
        return orig.call(this, file, args, ...(safeOpts ? [safeOpts] : []), ...rest);
      }
      const stand = { ...(safeOpts || {}), shell: false };
      const fileFn = name.endsWith('Sync') ? (name === 'spawnSync' ? origChild.spawnSync : origChild.execFileSync) : (name === 'spawn' ? origChild.spawn : origChild.execFile);
      return fileFn.call(childProcess, process.execPath, BLOCKED_ARGS, stand, ...rest);
    };
  }
  const origChild = {
    spawn: childProcess.spawn, spawnSync: childProcess.spawnSync, execFile: childProcess.execFile, execFileSync: childProcess.execFileSync,
  };
  wrapChild('spawn', 'spawn');
  wrapChild('spawnSync', 'spawn');
  wrapChild('execFile', 'spawn');
  wrapChild('execFileSync', 'spawn');
  wrapChild('exec', 'exec');
  wrapChild('execSync', 'exec');
  wrapChild('fork', 'fork');

  // ---- Raw sockets: every TCP connection that is not to the sink is diverted to the sink ----
  const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1']);
  const openSockets = new Set();
  const origConnect = net.Socket.prototype.connect;
  const origSocketWrite = net.Socket.prototype.write;
  const origSocketEnd = net.Socket.prototype.end;

  net.Socket.prototype.connect = function connect(...args) {
    const normalized = Array.isArray(args[0]) ? args[0] : net._normalizeArgs(args);
    const options = normalized[0] || {};
    const cb = normalized[1];
    const isTls = this instanceof tls.TLSSocket;

    if (options.path) {
      // Named pipe / Unix socket: could reach other local programs. Refuse.
      const ctx = guarded(context) || { pkg: null, file: null, phase, t: Date.now() };
      guarded(() => emit('socket', { host: String(options.path), port: null, tls: isTls, data: '', blocked: true }, ctx));
      process.nextTick(() => this.destroy(Object.assign(new Error('connect EACCES (blocked by CanaryDiff)'), { code: 'EACCES' })));
      return this;
    }

    const host = options.host || 'localhost';
    const port = Number(options.port);
    if (LOOPBACK.has(host) && SINK_PORTS.has(port)) {
      audit('tcp', SINK_HOST, port, `${host}:${port}`);
      if (host === SINK_HOST) return origConnect.apply(this, args);
      return origConnect.call(this, { ...options, host: SINK_HOST, lookup: undefined }, ...(cb ? [cb] : []));
    }

    // Anything else: record it, then connect to the sink's TCP port instead.
    const ctx = guarded(context) || { pkg: null, file: null, phase, t: Date.now() };
    const rec = { chunks: [], done: false };
    const flush = () => {
      if (rec.done) return;
      rec.done = true;
      openSockets.delete(flush);
      guarded(() => emit('socket', { host, port, tls: isTls, ...dataFields('data', joinChunks(rec.chunks)) }, ctx));
    };
    this.once('close', flush);
    openSockets.add(flush);
    audit('tcp', SINK_HOST, SINK.tcp, `${host}:${port}`);
    const result = origConnect.call(this, { ...options, host: SINK_HOST, port: SINK.tcp, lookup: undefined, family: 4, localAddress: undefined }, ...(cb ? [cb] : []));
    // Node's connect() resets this.write, so the data wrappers are installed after it.
    const keep = (chunk, enc) => {
      if (chunk != null && typeof chunk !== 'function') rec.chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, typeof enc === 'string' ? enc : 'utf8') : chunk);
    };
    let inEnd = false;
    this.write = function (chunk, ...a) { if (!inEnd) keep(chunk, a[0]); return origSocketWrite.call(this, chunk, ...a); };
    this.end = function (chunk, ...a) {
      keep(chunk, a[0]);
      inEnd = true;
      try { return origSocketEnd.call(this, chunk, ...a); } finally { inEnd = false; }
    };
    // Plain sockets tell the sink the original destination in a first line (TLS sockets: the sink reads the SNI).
    if (!isTls) origSocketWrite.call(this, `CANARYDIFF ${host} ${port} ${ctx.phase}\n`);
    return result;
  };

  // ---- HTTP / HTTPS: log the request with its body, then send it as plain HTTP to the sink ----
  const origHttpRequest = http.request;
  const pendingRequests = new Set();

  function divertHttp(defaultProtocol, args) {
    let url = null;
    let options = {};
    let cb;
    if (typeof args[0] === 'string' || args[0] instanceof URL) {
      url = new URL(args[0]);
      if (typeof args[1] === 'function') cb = args[1];
      else { options = args[1] || {}; cb = args[2]; }
    } else {
      options = args[0] || {};
      cb = args[1];
    }
    const protocol = String(options.protocol || (url && url.protocol) || `${defaultProtocol}:`).replace(/:$/, '');
    let host = options.hostname || options.host || (url && url.hostname) || 'localhost';
    host = String(host).replace(/^\[(.*)\]$/, '$1');
    if (!options.hostname && options.host && /:\d+$/.test(host) && !net.isIPv6(host)) host = host.replace(/:\d+$/, '');
    const port = Number(options.port || (url && url.port)) || (protocol === 'https' ? 443 : 80);
    const method = String(options.method || 'GET').toUpperCase();
    const reqPath = options.path || (url ? `${url.pathname}${url.search}` : '/');
    const userHeaders = Array.isArray(options.headers) ? {} : { ...(options.headers || {}) };
    const ctx = guarded(context) || { pkg: null, file: null, phase, t: Date.now() };

    const fwd = {};
    for (const [k, v] of Object.entries(userHeaders)) if (k.toLowerCase() !== 'host') fwd[k] = v;
    fwd.host = (port === (protocol === 'https' ? 443 : 80)) ? host : `${host}:${port}`;
    fwd['x-canarydiff-port'] = String(port);
    fwd['x-canarydiff-phase'] = String(ctx.phase);
    fwd['x-canarydiff-protocol'] = protocol;

    const req = origHttpRequest.call(http, {
      host: SINK_HOST, port: SINK.http, method, path: reqPath, headers: fwd, agent: false, timeout: options.timeout, signal: options.signal,
    }, cb);

    const chunks = [];
    let logged = false;
    let inEnd = false;
    const flush = () => {
      if (logged) return;
      logged = true;
      pendingRequests.delete(flush);
      guarded(() => emit('http', {
        protocol, host, port, method, path: reqPath, headers: plainHeaders(userHeaders), ...dataFields('body', joinChunks(chunks)),
      }, ctx));
    };
    const keep = (chunk, enc) => {
      if (chunk == null || typeof chunk === 'function') return;
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, typeof enc === 'string' ? enc : 'utf8') : chunk);
    };
    const w = req.write;
    req.write = function (chunk, enc, ...a) { if (!inEnd) keep(chunk, enc); return w.call(this, chunk, enc, ...a); };
    const e = req.end;
    req.end = function (chunk, enc, ...a) {
      keep(chunk, enc);
      flush();
      inEnd = true;
      try { return e.call(this, chunk, enc, ...a); } finally { inEnd = false; }
    };
    pendingRequests.add(flush);
    return req;
  }

  for (const [mod, proto] of [[http, 'http'], [https, 'https']]) {
    mod.request = function request(...args) { return divertHttp(proto, args); };
    mod.get = function get(...args) { const r = divertHttp(proto, args); r.end(); return r; };
  }

  // ---- fetch: log it with its body, then send it as plain HTTP to the sink ----
  const origFetch = globalThis.fetch;
  if (typeof origFetch === 'function') {
    globalThis.fetch = async function fetch(input, init) {
      const ctx = guarded(context) || { pkg: null, file: null, phase, t: Date.now() };
      const request = new Request(input, init);
      const u = new URL(request.url);
      if (u.protocol === 'data:' || u.protocol === 'blob:') return origFetch(input, init); // no network involved
      const body = ['GET', 'HEAD'].includes(request.method) ? Buffer.alloc(0) : Buffer.from(await request.clone().arrayBuffer());
      const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
      guarded(() => emit('fetch', {
        url: request.url, host: u.hostname, port, method: request.method, path: `${u.pathname}${u.search}`,
        headers: plainHeaders(request.headers), ...dataFields('body', body),
      }, ctx));
      const headers = new Headers(request.headers);
      headers.set('x-canarydiff-host', u.host);
      headers.set('x-canarydiff-port', String(port));
      headers.set('x-canarydiff-phase', String(ctx.phase));
      headers.set('x-canarydiff-protocol', u.protocol.replace(/:$/, ''));
      return origFetch(`http://${SINK_HOST}:${SINK.http}${u.pathname}${u.search}`, {
        method: request.method, headers, body: body.length ? body : undefined, signal: request.signal, redirect: 'manual',
      });
    };
  }

  // ---- DNS: every name is answered by the sink's DNS server ----
  const SINK_DNS = [`${SINK_HOST}:${SINK.dns}`];
  const origSetServers = dns.Resolver.prototype.setServers;
  const origPromSetServers = dns.promises.Resolver.prototype.setServers;
  dns.setServers(SINK_DNS);
  dns.promises.setServers(SINK_DNS);
  const sinkResolver = new dns.Resolver();
  origSetServers.call(sinkResolver, SINK_DNS);

  function dnsEvent(name, rrtype) {
    const ctx = guarded(context) || { pkg: null, file: null, phase, t: Date.now() };
    guarded(() => emit('dns', { name: String(name), rrtype }, ctx));
    audit('dns', SINK_HOST, SINK.dns, String(name));
  }

  function answerLookup(hostname, options, callback) {
    const family = options.family === 6 || options.family === 'IPv6' ? 6 : 4;
    const address = family === 6 ? '::1' : SINK_HOST;
    const done = () => (options.all ? callback(null, [{ address, family }]) : callback(null, address, family));
    if (hostname === 'localhost') return process.nextTick(done);
    dnsEvent(hostname, family === 6 ? 'AAAA' : 'A');
    // Ask the sink (so it is logged there too), then always answer with the sink's address.
    sinkResolver.resolve4(String(hostname), () => done());
    return undefined;
  }

  const origLookup = dns.lookup;
  dns.lookup = function lookup(hostname, options, callback) {
    if (typeof options === 'function') { callback = options; options = {}; }
    if (typeof options === 'number') options = { family: options };
    options = options || {};
    if (net.isIP(String(hostname))) return origLookup.call(dns, hostname, options, callback); // an address: no lookup needed
    return answerLookup(hostname, options, callback);
  };
  dns.promises.lookup = function lookup(hostname, options = {}) {
    if (typeof options === 'number') options = { family: options };
    return new Promise((resolve, reject) => {
      dns.lookup(hostname, options, (err, address, family) => {
        if (err) reject(err);
        else resolve(options.all ? address : { address, family });
      });
    });
  };
  dns.lookupService = function lookupService(address, port, callback) {
    dnsEvent(address, 'PTR');
    process.nextTick(() => callback(null, 'localhost', String(port)));
  };

  const RESOLVE_TYPES = {
    resolve4: 'A', resolve6: 'AAAA', resolveAny: 'ANY', resolveCname: 'CNAME', resolveCaa: 'CAA', resolveMx: 'MX', resolveNaptr: 'NAPTR',
    resolveNs: 'NS', resolvePtr: 'PTR', resolveSoa: 'SOA', resolveSrv: 'SRV', resolveTxt: 'TXT', reverse: 'PTR',
  };
  function wrapResolver(target, setServers, bindTo) {
    for (const m of ['resolve', ...Object.keys(RESOLVE_TYPES)]) {
      const orig = target[m];
      if (typeof orig !== 'function') continue;
      target[m] = function wrappedResolve(name, ...rest) {
        const rrtype = m === 'resolve' ? (typeof rest[0] === 'string' ? rest[0] : 'A') : RESOLVE_TYPES[m];
        dnsEvent(name, rrtype);
        const self = bindTo || this;
        origSetServersFor(self, setServers);
        return orig.call(self, name, ...rest);
      };
    }
  }
  const origSetServersFor = (self, setServers) => { try { setServers.call(self, SINK_DNS); } catch { /* default resolver */ } };
  wrapResolver(dns.Resolver.prototype, origSetServers);
  wrapResolver(dns.promises.Resolver.prototype, origPromSetServers);
  wrapResolver(dns, () => dns.setServers(SINK_DNS), dns);
  wrapResolver(dns.promises, () => dns.promises.setServers(SINK_DNS), dns.promises);
  // Nobody may point a resolver at a real DNS server.
  dns.Resolver.prototype.setServers = function setServers() { return origSetServers.call(this, SINK_DNS); };
  dns.promises.Resolver.prototype.setServers = function setServers() { return origPromSetServers.call(this, SINK_DNS); };
  const lockedSetServers = dns.setServers;
  dns.setServers = function setServers() { return lockedSetServers.call(dns, SINK_DNS); };
  const lockedPromSetServers = dns.promises.setServers;
  dns.promises.setServers = function setServers() { return lockedPromSetServers.call(dns.promises, SINK_DNS); };

  // ---- UDP: logged and dropped (only DNS to the sink is UDP, and that goes through the resolver) ----
  const origUdpConnect = dgram.Socket.prototype.connect;
  dgram.Socket.prototype.connect = function connect(port, address, cb) {
    this[Symbol.for('canarydiff.remote')] = { port: Number(port), address: typeof address === 'string' ? address : 'localhost' };
    return origUdpConnect.call(this, port, SINK_HOST, typeof address === 'function' ? address : cb);
  };
  dgram.Socket.prototype.send = function send(msg, ...a) {
    const cb = typeof a[a.length - 1] === 'function' ? a.pop() : null;
    const remote = this[Symbol.for('canarydiff.remote')];
    let port;
    let address;
    if (a.length >= 3) [, , port, address] = a.length === 4 ? a : [null, null, a[2], a[3]];
    else [port, address] = a;
    if (port === undefined && remote) ({ port, address } = remote);
    const ctx = guarded(context) || { pkg: null, file: null, phase, t: Date.now() };
    const data = Array.isArray(msg) ? joinChunks(msg) : msg;
    guarded(() => emit('socket', { host: String(address || 'localhost'), port: Number(port), tls: false, protocol: 'udp', ...dataFields('data', data), blocked: true }, ctx));
    if (cb) process.nextTick(cb, null, 0);
  };

  // ---- Dynamic code: Function and vm (direct eval cannot be wrapped without breaking it; see ARCHITECTURE §10) ----
  function evalEvent(kind, code) {
    if (IS_NPM || busy) return;
    const ctx = guarded(context);
    if (fromPackage(ctx)) guarded(() => emit('eval', { kind, excerpt: String(code).slice(0, 200) }, ctx));
  }
  function FunctionWrapper(...args) {
    evalEvent('Function', args.length ? args[args.length - 1] : '');
    return Reflect.construct(OrigFunction, args, new.target && new.target !== FunctionWrapper ? new.target : OrigFunction);
  }
  FunctionWrapper.prototype = OrigFunction.prototype;
  Object.defineProperty(OrigFunction.prototype, 'constructor', { value: FunctionWrapper, writable: true, configurable: true });
  globalThis.Function = FunctionWrapper;
  for (const m of ['runInThisContext', 'runInNewContext', 'runInContext', 'compileFunction']) {
    const orig = vm[m];
    vm[m] = function wrappedVm(code, ...rest) { evalEvent('vm', code); return orig.call(this, code, ...rest); };
  }
  const OrigScript = vm.Script;
  vm.Script = class Script extends OrigScript {
    constructor(code, options) {
      evalEvent('vm', code);
      super(code, options);
    }
  };

  // ---- At exit: write what is still open (sockets, requests, streams) ----
  process.on('exit', () => {
    for (const f of [...openSockets, ...pendingRequests, ...openStreams]) f();
  });

  // ES modules (`import http from 'node:http'`) see the wrapped functions too.
  Module.syncBuiltinESMExports();
}());
