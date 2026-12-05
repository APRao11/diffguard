'use strict';
// M8 canary tracer: the disguise forms (brief §10.8). Encoding is not encryption: every form here can be
// undone, so we either encode the canary the same way and look for that, or decode the text and look again.
// Form names are the ones in ARCHITECTURE.md §5.2; nested forms list the layers from outside in ("base64>plain").

/**
 * Base64 of a canary that sits somewhere inside a longer encoded text. Base64 works on groups of 3 bytes,
 * so the canary's encoding depends on where it starts. We make one variant per start position (skip 0, 1 or
 * 2 bytes of the canary, cut to whole groups): exactly one of them must appear if the canary was encoded.
 */
function base64Variants(value, urlSafe = false) {
  const buf = Buffer.from(value, 'utf8');
  const out = new Set();
  for (let skip = 0; skip < 3; skip += 1) {
    const sub = buf.subarray(skip);
    const whole = sub.length - (sub.length % 3);
    if (whole < 9) continue; // too short to be meaningful
    let s = sub.subarray(0, whole).toString('base64');
    if (urlSafe) s = s.replace(/\+/g, '-').replace(/\//g, '_');
    out.add(s);
  }
  return [...out];
}

function hexVariants(value) {
  const hex = Buffer.from(value, 'utf8').toString('hex');
  return [hex, hex.toUpperCase()];
}

/**
 * Prepares the search patterns for every canary once.
 * @param values  { "<fake value>": "<source id>" } from canaries.json
 * @returns array of { canary, source, lower, patterns: [{form, strings}] }
 */
function prepareCanaries(values) {
  return Object.entries(values).map(([canary, source]) => {
    const b64 = base64Variants(canary);
    const b64url = base64Variants(canary, true).filter((s) => !b64.includes(s)); // only if it really differs
    return {
      canary,
      source,
      lower: canary.toLowerCase(),
      hexLower: Buffer.from(canary, 'utf8').toString('hex'),
      encoded: [
        { form: 'base64', strings: b64 },
        { form: 'base64url', strings: b64url },
        { form: 'hex', strings: hexVariants(canary) },
        { form: 'reversed', strings: [[...canary].reverse().join('')] },
      ].filter((p) => p.strings.length),
    };
  });
}

/** Undoes percent-encoding (and "+" for spaces in form data). Broken sequences are left as they are. */
function percentDecode(text) {
  return text.replace(/\+/g, ' ').replace(/(%[0-9a-fA-F]{2})+/g, (seq) => {
    try { return decodeURIComponent(seq); } catch { return Buffer.from(seq.replace(/%/g, ''), 'hex').toString('latin1'); }
  });
}

/** Undoes JSON string escapes: \uXXXX, \/, \", \\ and \n-style escapes. */
function jsonUnescape(text) {
  return text.replace(/\\(u[0-9a-fA-F]{4}|["\\/bfnrt])/g, (m, e) => {
    if (e[0] === 'u') return String.fromCharCode(parseInt(e.slice(1), 16));
    return { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }[e];
  });
}

const BLOB_LIMIT = 50; // at most this many encoded-looking blocks per text and layer
const MAX_DEPTH = 2; // brief §10.8: decode and search again, up to two layers deep

/** Long pieces that look like Base64, Base64URL or hex, decoded: [{ layer, text }]. */
function decodeBlobs(text) {
  const out = [];
  const seen = new Set();
  const add = (layer, decoded) => {
    if (!decoded || seen.has(decoded) || !mostlyPrintable(decoded)) return;
    seen.add(decoded);
    out.push({ layer, text: decoded });
  };
  for (const m of (text.match(/(?:[0-9a-fA-F]{2}){8,}/g) || []).slice(0, BLOB_LIMIT)) add('hex', Buffer.from(m, 'hex').toString('latin1'));
  for (const m of (text.match(/[A-Za-z0-9+/]{16,}={0,2}/g) || []).slice(0, BLOB_LIMIT)) add('base64', Buffer.from(m, 'base64').toString('latin1'));
  for (const m of (text.match(/[A-Za-z0-9_-]{16,}/g) || []).slice(0, BLOB_LIMIT)) {
    if (/[-_]/.test(m)) add('base64url', Buffer.from(m, 'base64url').toString('latin1'));
  }
  return out;
}

/** Decoded bytes that are mostly readable text (so we do not chase random binary). */
function mostlyPrintable(s) {
  if (s.length < 4) return false;
  let ok = 0;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if ((c >= 0x20 && c < 0x7f) || c === 9 || c === 10 || c === 13) ok += 1;
  }
  return ok / s.length >= 0.85;
}

/**
 * Searches one text for every canary, in every form, decoding nested blocks up to two layers deep.
 * Order (the first form that matches is reported, so the description stays the simplest true one):
 *   1 plain · 2 nested: a decoded block that contains the canary ("base64>plain"; just "base64" if the
 *   block was only the canary) · 3 encoded canary inside the text (base64 at any of 3 alignments,
 *   base64url, hex, reversed) · 4 url (after percent-decoding) · 5 json-escaped (after unescaping).
 * @returns array of { canary, source, form } (one per canary)
 */
function searchText(text, prepared, depth = 0) {
  if (!text) return [];
  const found = new Map();
  const left = () => prepared.filter((c) => !found.has(c.canary));
  const hit = (c, form) => { if (!found.has(c.canary)) found.set(c.canary, { canary: c.canary, source: c.source, form }); };

  for (const c of prepared) if (text.includes(c.canary)) hit(c, 'plain');

  if (depth < MAX_DEPTH && left().length) {
    for (const blob of decodeBlobs(text)) {
      const todo = left();
      if (!todo.length) break;
      for (const inner of searchText(blob.text, todo, depth + 1)) {
        const c = todo.find((x) => x.canary === inner.canary);
        const onlyTheCanary = inner.form === 'plain' && blob.text.trim() === c.canary;
        hit(c, onlyTheCanary ? blob.layer : `${blob.layer}>${inner.form}`);
      }
    }
  }

  for (const c of left()) {
    const p = c.encoded.find((e) => e.strings.some((s) => text.includes(s)));
    if (p) hit(c, p.form);
  }

  if (left().length && /%[0-9a-fA-F]{2}|\+/.test(text)) {
    const decoded = percentDecode(text);
    for (const c of left()) if (decoded.includes(c.canary)) hit(c, 'url');
  }
  if (left().length && text.includes('\\')) {
    const decoded = jsonUnescape(text);
    for (const c of left()) if (decoded.includes(c.canary)) hit(c, 'json-escaped');
  }
  return [...found.values()];
}

/**
 * DNS names: data can be split into labels ("npm_ab.cdEF.collect.attacker.test"). We join all labels
 * (dots removed) and compare without case, because DNS ignores case. Also finds hex in labels.
 */
function searchDnsName(name, prepared) {
  if (!name) return [];
  const joined = String(name).toLowerCase().split('.').join('');
  const out = [];
  for (const c of prepared) {
    if (String(name).includes(c.canary)) continue; // a plain find is reported by searchText
    if (joined.includes(c.lower)) out.push({ canary: c.canary, source: c.source, form: 'dns-labels' });
    else if (joined.includes(c.hexLower)) out.push({ canary: c.canary, source: c.source, form: 'dns-labels>hex' });
  }
  return out;
}

module.exports = {
  base64Variants, hexVariants, prepareCanaries, searchText, searchDnsName, decodeBlobs, percentDecode, jsonUnescape, MAX_DEPTH,
};
