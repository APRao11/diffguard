'use strict';
// Shared helpers for the event format (ARCHITECTURE.md §5.1), used by the recorder (M6) and the sink (M7).
// Only Node built-ins; loaded by the recorder BEFORE it wraps anything, so it never records itself.

const LIMIT = 64 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Data field (`body` or `data`): text as a UTF-8 string; bytes that are not valid UTF-8 as Base64 with
 * `"encoding": "base64"`; anything longer than 64 KiB is cut and gets `"truncated": true`.
 */
function dataFields(name, value) {
  let text;
  let encoding = null;
  if (value === undefined || value === null) text = '';
  else if (typeof value === 'string') text = value;
  else {
    const buf = Buffer.isBuffer(value) ? value : Buffer.from(value.buffer ? value.buffer : value, value.byteOffset || 0, value.byteLength);
    try {
      text = utf8.decode(buf);
    } catch {
      text = buf.toString('base64');
      encoding = 'base64';
    }
  }
  const out = { [name]: text.length > LIMIT ? text.slice(0, LIMIT) : text };
  if (encoding) out.encoding = encoding;
  if (text.length > LIMIT) out.truncated = true;
  return out;
}

/** Joins chunks (strings or bytes) into one Buffer. */
function joinChunks(chunks) {
  return Buffer.concat(chunks.map((c) => (typeof c === 'string' ? Buffer.from(c, 'utf8') : Buffer.from(c))));
}

/** Lower-cases header names and turns values into strings (arrays are joined with ", "). */
function plainHeaders(headers) {
  const out = {};
  if (!headers) return out;
  const entries = typeof headers.entries === 'function' && !Array.isArray(headers) ? [...headers.entries()] : Object.entries(headers);
  for (const [k, v] of entries) out[String(k).toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
  return out;
}

module.exports = { dataFields, joinChunks, plainHeaders, LIMIT };
