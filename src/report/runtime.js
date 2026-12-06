'use strict';
// M10, runtime part: turns the differential engine's NEW signatures into findings (ARCHITECTURE.md §5.3).
//   🔴 leak          a fake secret was seen leaving, and the old version did not do that (same profile)
//   🟠 new-behaviour  new runtime behaviour without a leak: new address, new endpoint, new command, new file
//                     written, a secret read that was not seen leaving, generated code
//   ⚪ new-behaviour  new read of an ordinary environment variable (no secret in it)
// 🟠 is only ever produced here, from behaviour seen while running (decision N2/N2a); static findings never are.

const { leakTarget } = require('../diff');

/** Plain-language names of the fake secrets (M4, brief §10.4). */
const SOURCE_LABEL = {
  'env-aws': 'AWS keys (environment variables AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY)',
  'env-gh': 'GitHub token (environment variable GITHUB_TOKEN)',
  'env-npm': 'npm token (environment variable NPM_TOKEN)',
  'env-generic': 'API key / database password (environment variables API_KEY, DATABASE_URL)',
  'file-npmrc': 'npm token (~/.npmrc)',
  'file-ssh': 'SSH private key (~/.ssh/id_rsa)',
  'file-aws': 'AWS keys (~/.aws/credentials)',
  'file-git': 'GitHub token (~/.git-credentials)',
  'all-environment-variables': 'all environment variables (including every secret in them)',
};

/** Short names, for one-sentence reasons. */
const SHORT_LABEL = {
  'env-aws': 'AWS keys', 'env-gh': 'GitHub token', 'env-npm': 'npm token', 'env-generic': 'API key / database password',
  'file-npmrc': 'npm token from ~/.npmrc', 'file-ssh': 'SSH private key', 'file-aws': 'AWS keys from ~/.aws/credentials', 'file-git': 'GitHub token from ~/.git-credentials',
};

const PHASE_LABEL = {
  A: 'preparation (A)', B1: 'installation (B1)', B2: 'loading (B2)', B3: 'calling exported functions (B3)', B4: 'the waiting phase (B4)',
};

const FORM_WORDS = {
  plain: 'in plain text',
  base64: 'Base64-encoded',
  base64url: 'Base64URL-encoded',
  hex: 'hex-encoded',
  url: 'URL-encoded',
  reversed: 'reversed',
  'json-escaped': 'JSON-escaped',
  'dns-labels': 'hidden in DNS name labels',
};

/** "base64>plain" → "inside a Base64-encoded block (base64>plain)" */
function formWords(form) {
  if (!form.includes('>')) return FORM_WORDS[form] || form;
  const outer = form.split('>')[0];
  return `inside a ${(FORM_WORDS[outer] || outer).replace(/^in /, '')} block, form ${form}`;
}

const phasesText = (phases) => phases.map((p) => PHASE_LABEL[p] || p).join(' and ');
const uniq = (a) => [...new Set(a.filter((x) => x !== null && x !== undefined))];
const pkgOf = (causedBy) => String(causedBy).split(' (')[0];

function channelWords(sightings) {
  const words = uniq(sightings.map((s) => {
    const ch = s.channel.replace(/^sink-/, '');
    if (ch === 'http' || ch === 'fetch') return null; // described with method + protocol below
    return { socket: 'a raw network connection', dns: 'DNS lookups', 'file-write': 'writing a file', exec: 'a command\'s arguments', tcp: 'a raw network connection' }[ch] || ch;
  }));
  const http = sightings.filter((s) => ['http', 'fetch', 'sink-http'].includes(s.channel));
  if (http.length) {
    const port = String(http[0].destination).split(':').pop();
    words.unshift(`${port === '443' ? 'HTTPS' : 'HTTP'} request`);
  }
  return words.join(' and ');
}

/**
 * What the old version did, in one sentence, for a destination host.
 * @param oldRuns  Map per profile of the old version's signatures (from diffAnalysis().runs)
 */
function comparedWithOld(oldVersion, allProfiles, oldRuns, host, unfinished = []) {
  // Day 4 (AP): only profiles whose old run finished every phase count as "identical conditions".
  const profiles = allProfiles.filter((p) => !unfinished.includes(`old/${p}`));
  const note = unfinishedNote(oldVersion, allProfiles, unfinished);
  if (!profiles.length) return `${oldVersion} did not finish every phase in any profile, so it could not be compared.${note}`;
  return comparedSentence(oldVersion, profiles, oldRuns, host) + note;
}

/** Sentence added when an old run did not finish: that profile was not really compared. */
function unfinishedNote(oldVersion, profiles, unfinished) {
  const missing = profiles.filter((p) => unfinished.includes(`old/${p}`));
  return missing.length
    ? ` The ${oldVersion} run in the ${missing.join(', ')} profile did not finish every phase, so that profile was not fully compared (see "What was not tested").`
    : '';
}

function comparedSentence(oldVersion, profiles, oldRuns, host) {
  const contacted = profiles.some((p) => oldRuns[p] && [...oldRuns[p].keys()].some((s) => s === `net:${host}` || s.startsWith(`dns:${host}`)));
  const anyNet = profiles.some((p) => oldRuns[p] && [...oldRuns[p].keys()].some((s) => s.startsWith('net:')));
  const anyLeak = profiles.some((p) => oldRuns[p] && [...oldRuns[p].keys()].some((s) => s.startsWith('leak:')));
  const cond = `In ${oldVersion}, under identical conditions (profile${profiles.length > 1 ? 's' : ''} ${profiles.join(', ')})`;
  if (!anyNet && !anyLeak) return `${cond}: no contact with any external address; no fake secret left.`;
  if (contacted) return `${cond}: ${host} was contacted too, but this secret was not sent.`;
  return `${cond}: no contact with ${host}; ${anyLeak ? 'other leaks were seen (see pre-existing behaviour)' : 'no fake secret left'}.`;
}

/** Finds the install script that started a package's code, from the static findings (to explain "caused by"). */
function installScriptOf(pkg, staticFindings, mainName) {
  const dep = staticFindings.find((f) => f.kind === 'dependency-install-script' && f.details && f.details.dependency === pkg);
  if (dep) return `the ${dep.details.script} script of the new dependency ${pkg}${dep.details.oldCommand ? ' (changed)' : ''}`;
  const own = staticFindings.find((f) => (f.kind === 'new-install-script' || f.kind === 'install-script-changed') && f.details);
  if (own && pkg === mainName) return `the ${own.details.script || 'install'} script of ${pkg}${own.kind === 'new-install-script' ? ' (new in this version)' : ' (changed)'}`;
  return null;
}

/** Signatures that only explain a leak (the same package, the same phase) are shown inside that leak. */
const FOLDABLE = new Set(['secret-read', 'env', 'cmd', 'net', 'http', 'dns']);

function describeSignature(n, ctx) {
  const v = n.signature.slice(n.kind.length + 1);
  switch (n.kind) {
    case 'net': return `First contact with a new address: ${v}`;
    case 'http': return ctx.hostKnown ? `New request to an address the old version already used: ${v}` : `New request: ${v}`;
    case 'dns': return `New DNS lookup: ${v}`;
    case 'cmd': return `New command started: ${v}`;
    case 'file-write': return `New file written: ${v}`;
    case 'secret-read': return `Read the ${SOURCE_LABEL[v] || v} (not seen leaving)`;
    case 'file-read': return `Read a file in the home folder: ${v}`;
    case 'eval': return `New generated code at runtime (${v})`;
    case 'env': return `Reads the environment variable ${v} (it holds no secret)`;
    default: return n.signature;
  }
}

/** Short words for a folded signature, used in "seen in other profiles" notes. */
function shortSignature(sig) {
  const [kind, ...rest] = sig.split(':');
  const v = rest.join(':');
  return {
    'secret-read': `read the ${SOURCE_LABEL[v] || v}`, env: `read the variable ${v}`, cmd: `started "${v}"`,
    net: `contacted ${v}`, http: `sent ${v}`, dns: `looked up ${v}`,
  }[kind] || sig;
}

/**
 * @param o.diff         result of diffAnalysis
 * @param o.sightings    tracer sightings
 * @param o.staticFindings  findings of the static layer (for "caused by")
 * @param o.versions     { old: '1.0.0', new: '1.0.1', name: 't5-example' }
 * @param o.mode         'local-demo' | 'docker'
 * @param o.unfinished   runs that did not finish every phase, e.g. ['old/ci'] (Day 4)
 * @returns findings (ARCHITECTURE §5.3), red first, then orange, then white
 */
function runtimeFindings({ diff, sightings, staticFindings = [], versions, mode = 'local-demo', unfinished = [] }) {
  const oldRuns = {};
  for (const p of diff.profiles) oldRuns[p] = diff.runs[`old/${p}`];
  const preSigs = new Set(diff.preExisting.map((p) => p.signature));
  const leaks = diff.newBehaviour.filter((n) => n.kind === 'leak');
  const others = diff.newBehaviour.filter((n) => n.kind !== 'leak');
  const findings = [];
  const folded = new Set();

  const captured = mode === 'docker'
    ? 'captured by the fake sink inside the network-less container; it never reached the real network.'
    : 'captured by the local sink on 127.0.0.1 (local-demo mode: every destination is redirected there); it never reached the real network.';

  for (const leak of leaks) {
    const { source, target } = leak.details;
    const mine = sightings.filter((s) => s.source === source && leak.profiles.includes(s.run.split('/')[1])
      && s.run.startsWith('new/') && leak.signature === `leak:${source}→${leakTarget(s)}`);
    const phases = uniq(leak.profiles.flatMap((p) => leak.perProfile[p].phases)).sort();
    const causes = uniq(leak.profiles.flatMap((p) => leak.perProfile[p].causedBy));
    const pkgs = uniq(causes.map(pkgOf));
    const forms = uniq(mine.map((s) => s.form));
    const joined = mine.some((s) => s.joined);
    const script = pkgs.length === 1 && phases.includes('B1') ? installScriptOf(pkgs[0], staticFindings, versions.name) : null;

    // Explaining behaviour from the same package and phase is shown inside this leak, not as its own 🟠.
    const related = others.filter((n) => FOLDABLE.has(n.kind)
      && (!['net', 'http', 'dns'].includes(n.kind) || n.signature.includes(target))
      && n.profiles.some((p) => n.perProfile[p].causedBy.some((c) => pkgs.includes(pkgOf(c)))
        && n.perProfile[p].phases.some((ph) => phases.includes(ph))));
    related.forEach((n) => folded.add(n.signature));
    const endpoints = related.filter((n) => n.kind === 'http').map((n) => n.signature.slice(5));

    // Profiles where this leak did NOT happen: say what the same package did there (T5 ci, T8 dev).
    const notSeenIn = {};
    for (const p of diff.profiles.filter((x) => !leak.profiles.includes(x))) {
      const there = related.filter((n) => n.profiles.includes(p)).map((n) => shortSignature(n.signature));
      let text = there.length ? `${pkgs.join(', ')} ${there.join(', ')}, but sent no fake secret.` : 'This secret was not seen leaving.';
      if (related.some((n) => ['env:CI', 'env:GITHUB_ACTIONS'].includes(n.signature)) && p === 'dev') {
        text += ' The behaviour depends on the CI variable, which is set only in the ci profile (CI=true).';
      }
      if (source.startsWith('file-') && p === 'ci') text += ' The ci profile has no secret files in its home folder (brief §10.4).';
      notSeenIn[p] = text;
    }

    const formText = forms.map(formWords).join(' / ');
    const parts = Math.max(0, ...mine.filter((s) => s.joined).map((s) => s.evidence.filter((e) => e.log.endsWith('events.jsonl')).length));
    const joinedText = joined ? `, split across ${parts} requests and joined by the tracer` : '';
    findings.push({
      id: `run.leak.${source}.${target}`,
      level: 'red',
      layer: 'runtime',
      kind: 'leak',
      title: `Attempted to send the fake ${SOURCE_LABEL[source] || source} to ${target} (${formText}${joinedText}) by ${channelWords(mine)} during ${phasesText(phases)}`,
      where: [...uniq(mine.map((s) => s.destination)), ...endpoints].join(' · ') || target,
      when: phases.join(', '),
      causedBy: `${causes.join(', ')}${script ? `, started by ${script}` : ''}`,
      profiles: leak.profiles,
      comparedWithOld: comparedWithOld(versions.old, diff.profiles, oldRuns, target, unfinished),
      details: {
        source,
        sourceLabel: SOURCE_LABEL[source] || source,
        shortLabel: SHORT_LABEL[source] || source,
        target,
        forms,
        joined,
        channels: uniq(mine.map((s) => s.channel)),
        destinations: uniq(mine.map((s) => s.destination)),
        endpoints,
        captured: `The package attempted to send this fake secret to ${target}, which was ${captured}`,
        relatedBehaviour: related.map((n) => ({ signature: n.signature, profiles: n.profiles })),
        notSeenIn,
      },
      evidence: mine.map(({ canary, source: src, form, joined: j, channel, destination, run, phase, pkg, file, evidence }) => ({
        canary, source: src, form, joined: j, channel, destination, run, phase, pkg, file, evidence,
      })),
    });
  }

  // 🟠 / ⚪ for everything else that is new. A new endpoint on a host that is itself new is shown inside the host.
  const newHosts = new Set(others.filter((n) => n.kind === 'net').map((n) => n.signature.slice(4)));
  for (const n of others) {
    if (folded.has(n.signature)) continue;
    if (n.kind === 'http' && newHosts.has(n.details.host) && !folded.has(`net:${n.details.host}`)) continue;
    const phases = uniq(n.profiles.flatMap((p) => n.perProfile[p].phases)).sort();
    const causes = uniq(n.profiles.flatMap((p) => n.perProfile[p].causedBy));
    const hostKnown = n.kind === 'http' && preSigs.has(`net:${n.details.host}`);
    const endpoints = n.kind === 'net' ? others.filter((o) => o.kind === 'http' && o.details.host === n.signature.slice(4)).map((o) => o.signature.slice(5)) : [];
    const profileNote = n.profiles.length < diff.profiles.length ? ` Seen only in the ${n.profiles.join(', ')} profile.` : '';
    findings.push({
      id: `run.new.${n.signature}`,
      level: n.level,
      layer: 'runtime',
      kind: 'new-behaviour',
      title: `${describeSignature(n, { hostKnown })}${phases.length ? ` during ${phasesText(phases)}` : ''}`,
      where: n.kind === 'net' && endpoints.length ? endpoints.join(', ') : n.signature.slice(n.kind.length + 1),
      when: phases.join(', ') || null,
      causedBy: causes.join(', ') || null,
      profiles: n.profiles,
      comparedWithOld: `Not seen in ${versions.old} under identical conditions${hostKnown ? `; ${versions.old} already contacted ${n.details.host} (pre-existing)` : ''}.${profileNote}${unfinishedNote(versions.old, n.profiles, unfinished)}`,
      details: { signature: n.signature, ...(endpoints.length ? { endpoints } : {}), ...n.details },
      evidence: n.profiles.flatMap((p) => n.perProfile[p].evidence).slice(0, 20),
    });
  }
  const rank = { red: 0, orange: 1, yellow: 2, white: 3 };
  return findings.sort((a, b) => rank[a.level] - rank[b.level]);
}

module.exports = { runtimeFindings, SOURCE_LABEL, SHORT_LABEL, PHASE_LABEL, formWords, phasesText };
