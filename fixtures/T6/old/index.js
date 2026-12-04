// HARMLESS TEST IMITATION for CanaryDiff (fixture T6, old version). Ordinary code; sends nothing.
'use strict';

function clean(value) {
  return String(value).trim().replace(/\s+/g, ' ');
}

module.exports = { clean };
