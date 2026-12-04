// HARMLESS TEST IMITATION for CanaryDiff (fixture T2, old version). Ordinary code; sends nothing.
'use strict';

const LEVELS = ['error', 'warn', 'info', 'debug'];
const level = 'info';

function format(message, messageLevel) {
  const lvl = LEVELS.includes(messageLevel) ? messageLevel : 'info';
  if (LEVELS.indexOf(lvl) > LEVELS.indexOf(level)) return null;
  return `[${lvl}] ${String(message)}`;
}

module.exports = { format };
