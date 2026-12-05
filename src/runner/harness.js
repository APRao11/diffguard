'use strict';
// Phases B2-B4 inside the test project (brief §10.5). Started by the runner as
//   node harness.js <packageName> <b2WaitMs> <b3CallMs> <b4WaitMs>
// with the recorder preloaded. B2 loads the package; B3 calls every exported function with harmless dummy
// arguments (best effort, each with a time limit); B4 waits a short fixed time for delayed code.
// It tells the runner each phase change over the IPC channel, so the sink knows the current phase.

const setPhase = globalThis[Symbol.for('canarydiff.setPhase')] || (() => {});
const DUMMY_ARGS = ['canarydiff-test', 1, {}];

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const send = (msg) => { if (process.send) process.send(msg); };

function enter(phase) {
  setPhase(phase);
  send({ phase });
}

/** Exported functions: the export itself if it is a function, plus its own function properties. */
function exportedFunctions(exp) {
  const out = [];
  if (typeof exp === 'function') out.push(['(module)', exp]);
  if (exp && (typeof exp === 'object' || typeof exp === 'function')) {
    for (const key of Object.keys(exp)) {
      if (typeof exp[key] === 'function') out.push([key, exp[key]]);
    }
  }
  return out;
}

async function callWithLimit(fn, self, ms) {
  let timer;
  const limit = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), ms); });
  try {
    const result = fn.apply(self, DUMMY_ARGS);
    const settled = await Promise.race([Promise.resolve(result).then(() => 'ok', () => 'rejected'), limit]);
    return settled;
  } catch {
    return 'threw';
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const [name, b2Wait, b3Call, b4Wait] = process.argv.slice(2);
  const phases = {};
  const errors = [];
  let functionsCalled = 0;

  enter('B2');
  let start = Date.now();
  let exported;
  try {
    exported = require(require.resolve(name, { paths: [process.cwd()] }));
  } catch (err) {
    errors.push(`B2 load failed: ${err && err.message}`);
  }
  await sleep(Number(b2Wait)); // code started on load gets time to run while we are still in B2
  phases.B2 = { ok: errors.length === 0, ms: Date.now() - start };

  enter('B3');
  start = Date.now();
  const calls = [];
  for (const [key, fn] of exportedFunctions(exported)) {
    const outcome = await callWithLimit(fn, exported, Number(b3Call));
    functionsCalled += 1;
    calls.push({ name: key, outcome });
  }
  phases.B3 = { ok: true, ms: Date.now() - start };

  enter('B4');
  start = Date.now();
  await sleep(Number(b4Wait));
  phases.B4 = { ok: true, ms: Date.now() - start };

  send({ done: true, phases, functionsCalled, calls, errors });
  process.exit(0);
}

main();
