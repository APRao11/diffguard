'use strict';
// M9 differential engine (brief §10.9). Turns each run's events into short "behaviour signatures"
// (net:host, http:POST host/path, dns:name, cmd:node install.js, file-write:~/x, secret-read:env-gh,
// leak:env-npm→host …) and compares the new version with the old one, profile by profile:
//   new behaviour  = signature in new/<profile> and not in old/<profile>
//   pre-existing   = signature in both (not blamed on the update, but still shown)
//   gone           = signature only in the old version (shown for completeness)

const path = require('node:path');
const { readLog, displayPath, commandLine } = require('../trace');

/** Environment variables that hold fake secrets (as planted by M4, src/canary). */
const ENV_SOURCES = {
  AWS_ACCESS_KEY_ID: 'env-aws',
  AWS_SECRET_ACCESS_KEY: 'env-aws',
  GITHUB_TOKEN: 'env-gh',
  NPM_TOKEN: 'env-npm',
  API_KEY: 'env-generic',
  DATABASE_URL: 'env-generic',
};
/** Files in the fake home that hold fake secrets. */
const FILE_SOURCES = { '~/.npmrc': 'file-npmrc', '~/.ssh/id_rsa': 'file-ssh', '~/.aws/credentials': 'file-aws', '~/.git-credentials': 'file-git' };

/** Which level a new signature of this kind gets: 🟠 observed new behaviour, or ⚪ informational. */
const KIND_LEVEL = {
  leak: 'red', net: 'orange', http: 'orange', dns: 'orange', cmd: 'orange', 'file-write': 'orange',
  'secret-read': 'orange', 'file-read': 'orange', eval: 'orange', env: 'white',
};

/** "collect.attacker.test:443" → "collect.attacker.test" */
const hostOf = (destination) => String(destination).replace(/:\d+$/, '');

/** The last two labels of a DNS name: data hidden in sub-labels all goes to the same domain. */
const domainOf = (name) => String(name).toLowerCase().split('.').filter(Boolean).slice(-2).join('.');

/** Where a leak went, for its signature: a host, a DNS domain, a file pattern or a program. */
function leakTarget(s) {
  if (['dns', 'sink-dns'].includes(s.channel)) return domainOf(s.destination);
  if (s.channel === 'file-write') return s.destination;
  if (s.channel === 'exec') return String(s.destination).split(' ')[0];
  return hostOf(s.destination);
}

/** Replaces runs of digits in a file path so random temp names compare equal (file-write:$TMP/x-*.txt). */
const pathPattern = (p) => String(p).replace(/\d{2,}/g, '*');

/**
 * Behaviour signatures of one event: [{ signature, kind, host? }]. CanaryDiff's own variables
 * (CANARYDIFF_*, decision N4) and reads outside the fake home are not package behaviour.
 */
function signaturesOf(event, runDir) {
  const out = [];
  const add = (kind, value, extra = {}) => out.push({ signature: `${kind}:${value}`, kind, ...extra });
  switch (event.type) {
    case 'http': case 'fetch': case 'sink-http': {
      if (!event.host) break;
      add('net', event.host);
      const p = String(event.path || '/').split('?')[0];
      add('http', `${event.method || 'GET'} ${event.host}${p}`, { host: event.host });
      break;
    }
    case 'socket': case 'sink-tcp': {
      const host = event.host || event.sni;
      if (host) add('net', host);
      break;
    }
    case 'dns': case 'sink-dns':
      if (event.name) add('dns', String(event.name).toLowerCase());
      break;
    case 'exec':
      add('cmd', commandLine(event).slice(0, 120));
      break;
    case 'file-write':
      add('file-write', pathPattern(displayPath(event.path, runDir)));
      break;
    case 'env-read': {
      const name = String(event.name);
      if (name.startsWith('CANARYDIFF_')) break;
      if (name === '*') add('secret-read', 'all-environment-variables');
      else if (ENV_SOURCES[name]) add('secret-read', ENV_SOURCES[name], { variable: name });
      else add('env', name);
      break;
    }
    case 'file-read': {
      const shown = displayPath(event.path, runDir);
      if (FILE_SOURCES[shown]) add('secret-read', FILE_SOURCES[shown], { path: shown });
      else if (shown === '~' || shown.startsWith('~/')) add('file-read', shown);
      break;
    }
    case 'eval':
      add('eval', event.kind || 'unknown');
      break;
    default:
  }
  return out;
}

/**
 * All signatures of one run, with where they were seen.
 * @returns Map signature → { signature, kind, level, host, phases:Set, causedBy:Set, evidence:[{log,line}], details }
 */
function runSignatures(outDir, runFolder, sightings) {
  const runDir = path.join(outDir, runFolder);
  const sigs = new Map();
  const note = (entry, phase, causedBy, evidence) => {
    if (!sigs.has(entry.signature)) {
      const { signature, kind, ...details } = entry;
      sigs.set(signature, { signature, kind, level: KIND_LEVEL[kind], phases: new Set(), causedBy: new Set(), evidence: [], details });
    }
    const s = sigs.get(entry.signature);
    if (phase) s.phases.add(phase);
    if (causedBy) s.causedBy.add(causedBy);
    s.evidence.push(...evidence);
  };
  for (const log of ['events.jsonl', 'sink.jsonl']) {
    for (const { event, line } of readLog(path.join(runDir, log))) {
      const by = event.pkg ? `${event.pkg}${event.file ? ` (${event.file})` : ''}` : null;
      for (const entry of signaturesOf(event, runDir)) note(entry, event.phase, by, [{ log: `${runFolder}/${log}`, line }]);
    }
  }
  const run = runFolder.replace('-', '/');
  for (const s of sightings.filter((x) => x.run === run)) {
    const by = s.pkg ? `${s.pkg}${s.file ? ` (${s.file})` : ''}` : null;
    note({ signature: `leak:${s.source}→${leakTarget(s)}`, kind: 'leak', source: s.source, target: leakTarget(s) }, s.phase, by, s.evidence);
  }
  return sigs;
}

const plain = (s) => ({ ...s, phases: [...s.phases].sort(), causedBy: [...s.causedBy] });

/**
 * Compares old and new, per profile.
 * @param outDir     analysis folder (out/<run>)
 * @param sightings  from the tracer
 * @returns {{ profiles: string[], runs: Object<string, Map>, newBehaviour: object[], preExisting: object[], gone: object[] }}
 *   newBehaviour entries: { signature, kind, level, host?, profiles: [...], perProfile: { dev: {phases, causedBy, evidence} } }
 */
function diffAnalysis(outDir, sightings, profiles = ['dev', 'ci']) {
  const fs = require('node:fs');
  const tested = profiles.filter((p) => fs.existsSync(path.join(outDir, `old-${p}`)) && fs.existsSync(path.join(outDir, `new-${p}`)));
  const runs = {};
  for (const p of tested) for (const v of ['old', 'new']) runs[`${v}/${p}`] = runSignatures(outDir, `${v}-${p}`, sightings);

  const newMap = new Map();
  const preMap = new Map();
  const goneMap = new Map();
  for (const p of tested) {
    const oldS = runs[`old/${p}`];
    const newS = runs[`new/${p}`];
    for (const [sig, s] of newS) {
      if (oldS.has(sig)) {
        if (!preMap.has(sig)) preMap.set(sig, { signature: sig, kind: s.kind, profiles: [] });
        preMap.get(sig).profiles.push(p);
      } else {
        if (!newMap.has(sig)) newMap.set(sig, { signature: sig, kind: s.kind, level: s.level, details: s.details, profiles: [], perProfile: {} });
        const n = newMap.get(sig);
        n.profiles.push(p);
        n.perProfile[p] = plain(s);
      }
    }
    for (const [sig, s] of oldS) {
      if (newS.has(sig)) continue;
      if (!goneMap.has(sig)) goneMap.set(sig, { signature: sig, kind: s.kind, profiles: [] });
      goneMap.get(sig).profiles.push(p);
    }
  }
  return { profiles: tested, runs, newBehaviour: [...newMap.values()], preExisting: [...preMap.values()], gone: [...goneMap.values()] };
}

module.exports = { diffAnalysis, runSignatures, signaturesOf, leakTarget, hostOf, domainOf, ENV_SOURCES, FILE_SOURCES, KIND_LEVEL };
