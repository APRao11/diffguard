// HARMLESS TEST IMITATION for CanaryDiff (fixture T5). Package code, identical in old and new:
// like the Axios case, the package's own files do not change; only a new dependency is added.
'use strict';

function formatDate(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? 'invalid date' : d.toISOString().slice(0, 10);
}

module.exports = { formatDate };
