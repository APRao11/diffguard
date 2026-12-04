'use strict';
// Public functions of each module (ARCHITECTURE.md §2). Later days add their modules here.

module.exports = {
  ...require('./fetch/local'), // M1 local: fetchLocal, describeLocal
  ...require('./static/metadata'), // M2: diffMetadata
  ...require('./static/codescan'), // M3: scanCode, scanPackage, diffCode
  ...require('./static'), // static pipeline: analyseStatic
  ...require('./report/levels'), // M10 (part): LEVELS, emojiFor, countLevels
  ...require('./report/verdict'), // M10 (part): computeVerdict
};
