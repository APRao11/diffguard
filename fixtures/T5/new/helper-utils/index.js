// HARMLESS TEST IMITATION for CanaryDiff (fixture T5, dependency helper-utils). Harmless helper.
'use strict';

function isObject(value) {
  return value !== null && typeof value === 'object';
}

module.exports = { isObject };
