'use strict';
// Verdict rules (brief §10.10). The tool never says "safe".
const { countLevels } = require('./levels');

const VERDICTS = {
  HOLD_FOR_REVIEW: 'HOLD FOR REVIEW',
  REVIEW_RECOMMENDED: 'REVIEW RECOMMENDED',
  NO_NEW_RISKY_BEHAVIOUR_OBSERVED: 'NO NEW RISKY BEHAVIOUR OBSERVED UNDER THE TESTED CONDITIONS',
};

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** @returns {{ code, text, reason }} */
function computeVerdict(findings) {
  const c = countLevels(findings);
  if (c.red > 0) {
    return { code: 'HOLD_FOR_REVIEW', text: VERDICTS.HOLD_FOR_REVIEW, reason: `${plural(c.red, 'observed leak')} (🔴) of a fake secret, new in this version.` };
  }
  if (c.orange > 0 || c.yellow > 0) {
    const parts = [];
    if (c.orange) parts.push(`${plural(c.orange, 'new runtime behaviour')} (🟠)`);
    if (c.yellow) parts.push(`${plural(c.yellow, 'code hint')} (🟡)`);
    return { code: 'REVIEW_RECOMMENDED', text: VERDICTS.REVIEW_RECOMMENDED, reason: `No observed leak, but ${parts.join(' and ')} ${c.orange + c.yellow === 1 ? 'needs' : 'need'} a look.` };
  }
  return {
    code: 'NO_NEW_RISKY_BEHAVIOUR_OBSERVED',
    text: VERDICTS.NO_NEW_RISKY_BEHAVIOUR_OBSERVED,
    reason: c.white ? `Only ${plural(c.white, 'informational change')} (⚪). This is not a guarantee of safety.` : 'Nothing new was found. This is not a guarantee of safety.',
  };
}

module.exports = { VERDICTS, computeVerdict };
