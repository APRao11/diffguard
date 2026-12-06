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
  ...require('./runner/safety'), // safety switch: assertFixtureFolder, assertLocalDemoAllowed; Day 4: assertDockerHostAllowed, assertInsideSandbox
  ...require('./runner/docker'), // M5 docker mode (Day 4): runDocker, dockerRunArgs (inside the container: src/runner/sandbox.js)
  ...require('./trace'), // M8 (Day 3): traceAnalysis, traceRun, searchEvent, displayPath, …
  ...require('./diff'), // M9 (Day 3): diffAnalysis, runSignatures, signaturesOf
  ...require('./report/runtime'), // M10 (Day 3): runtimeFindings
  ...require('./report/build'), // M10 (Day 3): buildReport (report.json + report.html + sightings.json)
  ...require('./report/html'), // M10 (Day 3): renderHtml, esc
  ...require('./report/summary'), // M10 (Day 3): terminalSummary
  analyseLocalDemo: require('./cli/compare').analyseLocalDemo, // whole local-demo pipeline (Day 3)
  analyseDocker: require('./cli/compare').analyseDocker, // whole docker-mode pipeline (Day 4)
};
