'use strict';
// M11 command-line interface. See ARCHITECTURE.md §7 for the contract.

const { version } = require('../../package.json');

const HELP = `CanaryDiff ${version}: did the new version of a package start sending secrets out?

Usage:
  canarydiff compare --local <oldFolder> <newFolder> --static-only [--out <dir>] [--json]
  canarydiff compare <package> <oldVersion> <newVersion> --static-only [--out <dir>] [--json]
  canarydiff compare --local <oldFolder> <newFolder> --mode local-demo [--profile <p>] [--timeout <s>] [--out <dir>] [--json]
  canarydiff compare <package> <oldVersion> <newVersion> --mode docker [--image <name>] [--profile <p>] [--timeout <s>] [--out <dir>] [--json]
  canarydiff testsuite [--mode local-demo|docker] [--only T4,T5] [--profile <p>] [--out <dir>]   run fixtures T1-T8, write a results table
  canarydiff help | --help        canarydiff --version

Options:
  --static-only        Metadata + code comparison only. Never runs package code (same as --mode static-only).
  --mode <mode>        static-only, or local-demo: also RUNS old and new, but only the team's own fixtures
                       (folders inside fixtures/ with a .canarydiff-fixture marker); all traffic goes to a
                       local fake server. Published packages are refused.
                       docker: RUNS old and new in the sealed Docker sandbox (a fresh container per run, no
                       network). Only on a Linux GitHub Actions runner (the analyse workflow); refused elsewhere.
  --image <name>       Sandbox image for docker mode (default canarydiff-sandbox:local, from docker/Dockerfile).
  --out <dir>          Output folder (default out/<package>-<old>-<new>).
  --json               Print the report as JSON instead of the summary.
  --profile <p>        developer | ci | both (default both). --timeout <seconds>: time limit per phase.

Reports: out/<run>/report.html (open it in a browser) and report.json.
Exit codes: 0 finished, 1 error (testsuite: also a case not as expected), 2 wrong usage or mode not available yet.`;

class UsageError extends Error {}

/** Splits arguments into positionals and options. Unknown options are an error. */
function parseArgs(argv) {
  const opts = { local: false, staticOnly: false, json: false, mode: null, out: null, profile: 'both', timeout: null, image: null };
  const positionals = [];
  const valueOf = (i, flag) => {
    if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new UsageError(`${flag} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    switch (a) {
      case '--local': opts.local = true; break;
      case '--static-only': opts.staticOnly = true; break;
      case '--json': opts.json = true; break;
      case '--mode': opts.mode = valueOf(i, a); i += 1; break;
      case '--out': opts.out = valueOf(i, a); i += 1; break;
      case '--profile': opts.profile = valueOf(i, a); i += 1; break;
      case '--timeout': opts.timeout = Number(valueOf(i, a)); i += 1; break;
      case '--image': opts.image = valueOf(i, a); i += 1; break;
      default:
        if (a.startsWith('--')) throw new UsageError(`Unknown option ${a}`);
        positionals.push(a);
    }
  }
  if (!['developer', 'ci', 'both'].includes(opts.profile)) throw new UsageError('--profile must be developer, ci or both');
  if (opts.timeout !== null && !(opts.timeout > 0)) throw new UsageError('--timeout must be a positive number of seconds');
  if (opts.image !== null && !/^[a-z0-9][a-z0-9._/-]*(?::[A-Za-z0-9._-]+)?$/.test(opts.image)) throw new UsageError('--image must be a Docker image name such as canarydiff-sandbox:local');
  if (opts.staticOnly && opts.mode && opts.mode !== 'static-only') throw new UsageError('--static-only cannot be combined with another --mode');
  opts.mode = opts.staticOnly ? 'static-only' : (opts.mode || 'full');
  return { positionals, opts };
}

async function main(argv, io = { out: process.stdout, err: process.stderr }) {
  const [command, ...rest] = argv;
  try {
    if (!command || command === 'help' || command === '--help' || command === '-h') {
      io.out.write(`${HELP}\n`);
      return command ? 0 : 2;
    }
    if (command === '--version' || command === '-v') {
      io.out.write(`${version}\n`);
      return 0;
    }
    if (command === 'compare') {
      return await require('./compare').compareCommand(parseArgs(rest), io);
    }
    if (command === 'testsuite') {
      return await require('./testsuite').testsuiteCommand(rest, io);
    }
    if (command === 'lockfile') {
      io.err.write('Lockfile mode is optional and not built yet (brief §10.12).\n');
      return 2;
    }
    throw new UsageError(`Unknown command "${command}"`);
  } catch (err) {
    if (err instanceof UsageError) {
      io.err.write(`canarydiff: ${err.message}\nRun "canarydiff help" for usage.\n`);
      return 2;
    }
    throw err;
  }
}

module.exports = { main, parseArgs, UsageError };
