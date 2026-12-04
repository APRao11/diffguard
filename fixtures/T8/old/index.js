// HARMLESS TEST IMITATION for CanaryDiff (fixture T8, old version). Ordinary code; sends nothing.
'use strict';

function banner(name) {
  return `== ${typeof name === 'string' ? name : 'build'} ==`;
}

module.exports = { banner };
