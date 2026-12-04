// HARMLESS TEST IMITATION for CanaryDiff (fixture T7, old version). Ordinary code; sends nothing.
'use strict';

function normalise(settings) {
  return settings && typeof settings === 'object' ? { ...settings } : {};
}

// Same exported API as the new version, so both are exercised identically (phase B3).
function sync() {
  return Promise.resolve(false);
}

module.exports = { normalise, sync };
