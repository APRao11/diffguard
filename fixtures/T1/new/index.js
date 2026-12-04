// HARMLESS TEST IMITATION for CanaryDiff (fixture T1, new version). Ordinary code; sends nothing.
'use strict';

function greet(name) {
  return `Hello there, ${typeof name === 'string' ? name : 'friend'}! Have a nice day.`;
}

module.exports = { greet };
