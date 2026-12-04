// HARMLESS TEST IMITATION for CanaryDiff (fixture T2, new version). Reads one setting from the
// environment (a normal thing to do) and sends nothing. Tests that config reads are not called theft.
'use strict';

const LEVELS = ['error', 'warn', 'info', 'debug'];
const level = LEVELS.includes(process.env.T2_LOG_LEVEL) ? process.env.T2_LOG_LEVEL : 'info';

function format(message, messageLevel) {
  const lvl = LEVELS.includes(messageLevel) ? messageLevel : 'info';
  if (LEVELS.indexOf(lvl) > LEVELS.indexOf(level)) return null;
  return `[${lvl}] ${String(message)}`;
}

module.exports = { format };
