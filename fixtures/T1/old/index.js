// HARMLESS TEST IMITATION for CanaryDiff (fixture T1, old version). Ordinary code; sends nothing.
'use strict';

function greet(name) {
  return `Hello, ${typeof name === 'string' ? name : 'friend'}!`;
}

module.exports = { greet };
