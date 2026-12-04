#!/usr/bin/env node
'use strict';
// CanaryDiff command-line entry (M11). All logic lives in src/cli/main.js.
const { main } = require('../src/cli/main');

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (err) => {
    process.stderr.write(`canarydiff: ${err && err.message ? err.message : err}\n`);
    process.exitCode = 1;
  },
);
