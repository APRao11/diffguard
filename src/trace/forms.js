'use strict';
// M8 canary tracer: the disguise forms (brief §10.8). Encoding is not encryption: every form here can be
// undone, so we either encode the canary the same way and look for that, or decode the text and look again.
// Form names are the ones in ARCHITECTURE.md §5.2.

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
 * @returns array of { canary, source, patterns: [{form, strings}] }
 */
function prepareCanaries(values) {
  return Object.entries(values).map(([canary, source]) => {
    const b64 = base64Variants(canary);
    const b64url = base64Variants(canary, true).filter((s) => !b64.includes(s)); // only if it really differs
    return {
      canary,
      source,
      patterns: [
        { form: 'plain', strings: [canary] },
        { form: 'base64', strings: b64 },
        { form: 'base64url', strings: b64url },
        { form: 'hex', strings: hexVariants(canary) },
      ].filter((p) => p.strings.length),
    };
  });
}

/**
 * Searches one text for every canary in the single-layer forms.
 * @returns array of { canary, source, form } (one per canary: the simplest form that matched)
 */
function searchText(text, prepared) {
  if (!text) return [];
  const found = [];
  for (const c of prepared) {
    for (const p of c.patterns) {
      if (p.strings.some((s) => text.includes(s))) {
        found.push({ canary: c.canary, source: c.source, form: p.form });
        break;
      }
    }
  }
  return found;
}

module.exports = { base64Variants, hexVariants, prepareCanaries, searchText };
