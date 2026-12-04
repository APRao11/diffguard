'use strict';
// Evidence levels (brief §10.10). Data files store the word ("red"); the terminal shows the emoji.

const LEVELS = {
  red: { emoji: '🔴', label: 'Observed leak', rank: 0 },
  orange: { emoji: '🟠', label: 'Observed new behaviour', rank: 1 },
  yellow: { emoji: '🟡', label: 'Code hint', rank: 2 },
  white: { emoji: '⚪', label: 'Informational', rank: 3 },
};

const LAYER_ORDER = { metadata: 0, code: 1, runtime: 2 };

function emojiFor(level) {
  if (!LEVELS[level]) throw new Error(`Unknown level: ${level}`);
  return LEVELS[level].emoji;
}

/** Counts findings per level: { red, orange, yellow, white }. */
function countLevels(findings) {
  const counts = { red: 0, orange: 0, yellow: 0, white: 0 };
  for (const f of findings) {
    if (!(f.level in counts)) throw new Error(`Unknown level: ${f.level}`);
    counts[f.level] += 1;
  }
  return counts;
}

module.exports = { LEVELS, LAYER_ORDER, emojiFor, countLevels };
