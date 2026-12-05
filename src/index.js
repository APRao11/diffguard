'use strict';
// Public functions of each module (ARCHITECTURE.md §2). Later days add their modules here.

module.exports = {
  ...require('./fetch/local'), // M1 local: fetchLocal, describeLocal
  ...require('./static/metadata'), // M2: diffMetadata
  ...require('./static/codescan'), // M3: scanCode, scanPackage, diffCode
  ...require('./static'), // static pipeline: analyseStatic
  ...require('./report/levels'), // M10 (part): LEVELS, emojiFor, countLevels
  ...require('./report/verdict'), // M10 (part): computeVerdict
  ...require('./canary'), // M4: generateCanaries, canaryTable, plantHome, canaryEnv
  ...require('./sink'), // M7: startSink
  ...require('./runner'), // M5 local-demo: runLocalDemo, runProcess, findNpmCli, killTree
  ...require('./runner/env'), // M5: buildRunEnv, nodeOptionsRequire
  ...require('./runner/safety'), // safety switch: assertFixtureFolder, assertLocalDemoAllowed
};
