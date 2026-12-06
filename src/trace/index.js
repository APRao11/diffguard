'use strict';
// M8 canary tracer (brief §10.8). Reads the raw logs of every run (events.jsonl from the recorder,
// sink.jsonl from the fake server) and looks for every fake secret (canary) in every exit:
// HTTP bodies, URLs and headers, socket data, DNS names, file writes and command arguments.
// Each find is a "sighting" (ARCHITECTURE.md §5.2): which canary, in what disguise, through which
// channel, to where, in which run and phase, and which process / package / file sent it.

const fs = require('node:fs');
const path = require('node:path');
const { prepareCanaries, searchText, searchDnsName } = require('./forms');

const RUNS = ['old-dev', 'new-dev', 'old-ci', 'new-ci'];

/** Event types that are exits (data leaves the package). Reads (env-read, file-read) are not exits. */
const EXIT_TYPES = new Set(['http', 'fetch', 'socket', 'dns', 'file-write', 'exec', 'sink-http', 'sink-tcp', 'sink-dns']);

/** Reads a .jsonl log: [{ event, line }] with line numbers starting at 1. Broken lines are skipped. */
function readLog(file) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  fs.readFileSync(file, 'utf8').split('\n').forEach((text, i) => {
    if (!text.trim()) return;
    try { out.push({ event: JSON.parse(text), line: i + 1 }); } catch { /* a cut-off last line: ignore */ }
  });
  return out;
}

/** A data field as text. Non-UTF-8 bytes are stored as Base64 with "encoding": "base64" (ARCHITECTURE §5.1). */
function dataText(event, field) {
  const v = event[field];
  if (v === undefined || v === null) return '';
  if (event.encoding === 'base64' && (field === 'body' || field === 'data')) return Buffer.from(String(v), 'base64').toString('latin1');
  return String(v);
}

/** Every text of an event that could carry a secret out, by channel. */
function textsOf(event) {
  const headerValues = (h) => (h && typeof h === 'object' ? Object.values(h).map(String) : []);
  switch (event.type) {
    case 'http':
    case 'sink-http':
      return [dataText(event, 'body'), event.path, event.host, ...headerValues(event.headers)];
    case 'fetch':
      return [dataText(event, 'body'), event.url, event.path, event.host, ...headerValues(event.headers)];
    case 'socket':
      return [dataText(event, 'data'), event.host];
    case 'sink-tcp':
      return [dataText(event, 'data'), event.sni, event.host];
    case 'dns':
    case 'sink-dns':
      return [event.name];
    case 'file-write':
      return [dataText(event, 'data'), event.path];
    case 'exec':
      return [event.command, ...(Array.isArray(event.args) ? event.args : [])];
    default:
      return [];
  }
}

/**
 * Shows a path from a run folder the way a reader understands it: the fake home becomes "~",
 * TEMP becomes "$TMP", the test project "project/". Other paths are kept with forward slashes.
 */
function displayPath(p, runDir) {
  if (!p) return p;
  const norm = (s) => path.resolve(s).replace(/\\/g, '/').toLowerCase();
  const full = path.resolve(p);
  const abs = full.replace(/\\/g, '/');
  const lower = norm(full);
  if (runDir) {
    for (const [sub, label] of [['home', '~'], ['tmp', '$TMP'], ['project', 'project'], ['package', 'package']]) {
      const base = norm(path.join(runDir, sub));
      if (lower === base) return label;
      if (lower.startsWith(`${base}/`)) return `${label}/${abs.slice(base.length + 1)}`;
    }
  }
  return String(p).replace(/\\/g, '/');
}

/** The command an exec event really started: npm wraps install scripts in cmd.exe /c or sh -c. */
function commandLine(event) {
  const args = Array.isArray(event.args) ? event.args : [];
  // Split at / and \ on every platform (Day 4: path.basename on Linux does not split Windows paths).
  const prog = String(event.command || '').split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '');
  if (prog === 'cmd') {
    const i = args.findIndex((a) => String(a).toLowerCase() === '/c');
    if (i >= 0) return args.slice(i + 1).join(' ');
  }
  if (['sh', 'bash', 'dash', 'zsh'].includes(prog)) {
    const i = args.indexOf('-c');
    if (i >= 0) return args.slice(i + 1).join(' ');
  }
  return [prog, ...args].join(' ');
}

/** Where the data went, in the words of ARCHITECTURE §5.2 "destination". */
function destinationOf(event, runDir) {
  switch (event.type) {
    case 'http': case 'fetch': case 'socket': case 'sink-http':
      return `${event.host}:${event.port}`;
    case 'sink-tcp':
      return `${event.host || event.sni || 'unknown'}:${event.port}`;
    case 'dns': case 'sink-dns':
      return event.name;
    case 'file-write':
      return displayPath(event.path, runDir);
    case 'exec':
      return commandLine(event);
    default:
      return null;
  }
}

/** Looks for all canaries in one event. Returns [{canary, source, form}], one per canary. */
function searchEvent(event, prepared) {
  const found = new Map();
  for (const text of textsOf(event)) {
    for (const hit of searchText(text, prepared)) if (!found.has(hit.canary)) found.set(hit.canary, hit);
  }
  // Host and DNS names: a secret may be split into DNS labels (abc.def.collect.attacker.test).
  for (const name of [event.name, event.host, event.sni]) {
    for (const hit of searchDnsName(name, prepared)) if (!found.has(hit.canary)) found.set(hit.canary, hit);
  }
  return [...found.values()];
}

const NET_TYPES = new Set(['http', 'fetch', 'socket', 'sink-http', 'sink-tcp']);
const DNS_TYPES = new Set(['dns', 'sink-dns']);
const byTime = (a, b) => (a.event.t - b.event.t) || (a.line - b.line);
const byPath = (a, b) => String(a.event.path || '').localeCompare(String(b.event.path || ''), 'en', { numeric: true }) || byTime(a, b);

/**
 * Joining (T7, brief §18.3): a secret split over several requests to the SAME destination in the same run.
 * Per destination with 2+ events, the payloads are joined (in time order, then in path order) and searched
 * again; per DNS domain, the sub-labels of all lookups are joined. Only canaries that no single event showed
 * are reported, with joined: true and every event of the group as evidence. This is a simple heuristic:
 * reordering, padding or mixing with other data still hides a secret.
 */
function joinedSightings(entries, prepared, logName, runDir, alreadyFound) {
  const groups = new Map();
  for (const entry of entries) {
    const { event } = entry;
    let key = null;
    if (NET_TYPES.has(event.type)) key = `net ${destinationOf(event, runDir)}`;
    else if (DNS_TYPES.has(event.type) && event.name) key = `dns ${String(event.name).toLowerCase().split('.').slice(-2).join('.')}`;
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  const out = [];
  for (const [key, group] of groups) {
    if (group.length < 2) continue;
    const seen = new Set(group.flatMap((g) => alreadyFound.get(g.line) || []));
    const todo = prepared.filter((c) => !seen.has(c.canary));
    if (!todo.length) continue;
    const hits = new Map();
    for (const order of [byTime, byPath]) {
      const sorted = [...group].sort(order);
      if (key.startsWith('dns ')) {
        const domain = key.slice(4);
        const labels = sorted.map((g) => String(g.event.name).split('.').slice(0, -2).join('')).join('');
        for (const h of searchDnsName(`${labels}.${domain}`, todo)) if (!hits.has(h.canary)) hits.set(h.canary, h);
        for (const h of searchText(labels, todo)) if (!hits.has(h.canary)) hits.set(h.canary, h);
      } else {
        const field = (e) => dataText(e, e.type === 'socket' || e.type === 'sink-tcp' ? 'data' : 'body');
        const bodies = sorted.map((g) => field(g.event)).join('');
        const queries = sorted.map((g) => String(g.event.path || '').split('?').slice(1).join('?')).join('');
        for (const text of [bodies, queries]) for (const h of searchText(text, todo)) if (!hits.has(h.canary)) hits.set(h.canary, h);
      }
    }
    const first = [...group].sort(byTime)[0];
    for (const h of hits.values()) {
      out.push(makeSighting(h, first.event, logName, first.line, runDir, {
        joined: true,
        evidence: [...group].sort(byTime).map((g) => ({ log: logName, line: g.line })),
      }));
    }
  }
  return out;
}

function makeSighting(hit, event, logName, line, runDir, extra = {}) {
  return {
    canary: hit.canary,
    source: hit.source,
    form: hit.form,
    joined: false,
    channel: event.type,
    destination: destinationOf(event, runDir),
    run: event.run,
    phase: event.phase,
    proc: event.proc ?? null,
    pkg: event.pkg ?? null,
    file: event.file ?? null,
    evidence: [{ log: logName, line }],
    ...extra,
  };
}

/**
 * The sink receives (a copy of) what the recorder already logged. One leak = one sighting: a sink sighting
 * is added as extra evidence to the recorder sighting with the same canary, destination and phase. Sink
 * sightings without a match stay on their own (traffic the recorder could not see, e.g. from non-Node code).
 */
function mergeSinkSightings(recorder, sink) {
  const merged = recorder.map((s) => ({ ...s, evidence: [...s.evidence] }));
  const used = new Set();
  const out = [...merged];
  for (const s of sink) {
    const plainChannel = s.channel.replace(/^sink-/, '');
    const match = merged.find((r, i) => !used.has(i) && r.canary === s.canary && r.destination === s.destination
      && r.phase === s.phase && (r.channel === plainChannel || (plainChannel === 'http' && r.channel === 'fetch')));
    if (match) {
      used.add(merged.indexOf(match));
      match.evidence.push(...s.evidence);
    } else {
      out.push(s);
    }
  }
  return out;
}

/** All sightings of one run folder (e.g. out/T4/new-dev). */
function traceRun(runDir, prepared, { trace = {} } = {}) {
  const name = path.basename(runDir);
  const perLog = {};
  for (const log of ['events.jsonl', 'sink.jsonl']) {
    const logName = `${name}/${log}`;
    const entries = readLog(path.join(runDir, log)).filter(({ event }) => EXIT_TYPES.has(event.type));
    const sightings = [];
    const foundAt = new Map(); // line → canaries found in that single event
    for (const { event, line } of entries) {
      const hits = searchEvent(event, prepared);
      foundAt.set(line, hits.map((h) => h.canary));
      for (const hit of hits) sightings.push(makeSighting(hit, event, logName, line, runDir));
    }
    if (trace.join !== false) sightings.push(...joinedSightings(entries, prepared, logName, runDir, foundAt));
    perLog[log] = sightings;
  }
  return mergeSinkSightings(perLog['events.jsonl'], perLog['sink.jsonl']);
}

/**
 * Traces a whole analysis folder: reads canaries.json and every run folder that exists.
 * @returns {{ sightings: object[], runs: string[] }}
 */
function traceAnalysis(outDir, options = {}) {
  const table = JSON.parse(fs.readFileSync(path.join(outDir, 'canaries.json'), 'utf8'));
  const prepared = prepareCanaries(table.values);
  const runs = RUNS.filter((r) => fs.existsSync(path.join(outDir, r)));
  const sightings = [];
  for (const r of runs) sightings.push(...traceRun(path.join(outDir, r), prepared, options));
  return { sightings, runs };
}

/** Writes sightings.json beside the runs (ARCHITECTURE §4). */
function writeSightings(outDir, sightings) {
  const file = path.join(outDir, 'sightings.json');
  fs.writeFileSync(file, `${JSON.stringify(sightings, null, 2)}\n`);
  return file;
}

module.exports = {
  traceAnalysis, traceRun, searchEvent, textsOf, readLog, displayPath, destinationOf, commandLine,
  mergeSinkSightings, joinedSightings, writeSightings, RUNS, EXIT_TYPES,
};
