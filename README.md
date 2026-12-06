# CanaryDiff

**Before you accept an npm package update, find out whether the new version started sending your secrets somewhere the old version never did.**

CanaryDiff compares the old and the new version of an npm package on three layers:

- **metadata**: new dependencies, install scripts, publisher and provenance changes;
- **code**: risky operations that are new in the update (rule-based hints, never proof);
- **behaviour**: both versions are installed and run under identical conditions with uniquely marked **fake** secrets ("canaries"). The report shows which fake secret left, where it was sent, in which phase, by which package and file, in what disguise, and that the old version did not do it.

It produces checkable evidence, never a "safe" score.

> Status (6 Dec 2026, end of the four-day build): complete. `npm test` 119/119 on Windows and on Linux (GitHub Actions); the eight test cases T1–T8 give their expected result in local-demo mode on a laptop **and** in docker mode in GitHub Actions; one real published update (left-pad 1.2.0 → 1.3.0) was analysed in the sandbox. Details: `TESTING.md`, `PROJECT_STATUS.md`.

## Setup

You need **Node.js 22 or newer** and Git (Windows, macOS or Linux). You do **not** need Docker.

```
git clone https://github.com/APRao11/diffguard.git
cd diffguard
npm install
npm test
```

`npm install` installs only CanaryDiff's two dependencies (`acorn`, `acorn-walk`). The repository's `.npmrc` sets `ignore-scripts=true`, so no install script runs. `npm test` takes about 1.5 minutes (it runs fixtures T4, T5 and T8 for real).

## Commands

There are three ways to analyse an update, plus the testsuite. Without a mode the tool runs nothing and asks you to choose one.

| Mode | Runs package code? | Where | For what |
|---|---|---|---|
| `--static-only` | **Never** | anywhere | any package, published or local |
| `--mode local-demo` | yes, with every connection redirected to a fake server on 127.0.0.1 | a laptop | **only** the team's own fixtures in `fixtures/` |
| `--mode docker` | yes, in a sealed container with no network | **only** GitHub Actions (the analyse workflow) | real published packages |

### 1. Static comparison (safe for any package)

```
node bin/canarydiff.js compare left-pad 1.2.0 1.3.0 --static-only
node bin/canarydiff.js compare --local fixtures/T5/old fixtures/T5/new --static-only
```

Published versions are fetched only with `npm view` and `npm pack --ignore-scripts` (integrity checked) and unpacked; the code is parsed with `acorn`, never run. Output: `out/<package>-<old>-<new>/static.json`.

### 2. Local-demo mode (our fixtures only)

```
node bin/canarydiff.js compare --local fixtures/T5/old fixtures/T5/new --mode local-demo --out out/T5
```

It runs the static comparison, then installs and runs the old and the new version four times (old/new × developer/CI profile) through five phases: **A** prepare (scripts off), **B1** install scripts, **B2** load, **B3** call exported functions, **B4** wait 2 s. Then it traces the fake secrets, compares old with new and writes the reports. One case takes 30 s to 2 minutes on a Windows laptop.

### 3. Testsuite (T1–T8)

```
node bin/canarydiff.js testsuite                # all eight cases, about 6 minutes on a laptop
node bin/canarydiff.js testsuite --only T4,T5   # a subset
```

It writes `out/testsuite/results.md` (one row per case: verdict, caught / missed / false alarm, layer, profile, phase, disguise form, time, matches `EXPECTED.md`). It exits with 1 if any case is not as expected, if a run did not finish every phase, or if a fixture changed.

### 4. A real published update: the analyse workflow (GitHub Actions)

1. Open the repository on GitHub → **Actions** → **analyse** → **Run workflow**.
2. Enter the package name and two exact versions (for example `left-pad`, `1.2.0`, `1.3.0`) → **Run workflow**.
3. When the run is green, open it: the verdict is on the run page; download the artifact **canarydiff-report** and open `report.html`.

Inside the workflow this runs `node bin/canarydiff.js compare <package> <old> <new> --mode docker`. On a laptop the same command is refused ("Docker mode runs only on a Linux GitHub Actions runner"). The **testsuite** workflow runs `npm test` and T1–T8 in docker mode on every push to `main` (results table on the run page, reports as the artifact `testsuite-docker-results`).

Options: `--out <dir>` output folder · `--json` print the report as JSON · `--profile developer|ci|both` (default both) · `--timeout <seconds>` time limit per phase · `--image <name>` sandbox image (docker mode).

## Reading a report

Every analysis folder contains `report.html` (open it in any browser; one self-contained file, works offline), `report.json` (same content for tools; format in `ARCHITECTURE.md` §5.4), `sightings.json` (every place a fake secret was found, with log file and line) and the raw logs of each run (`old-dev/`, `new-dev/`, `old-ci/`, `new-ci/`: `events.jsonl`, `sink.jsonl`, `netaudit.jsonl`, `run.json`). Examples: `examples/T5/` (local-demo), `examples/T5-docker/` (docker mode in Actions), `examples/left-pad-1.2.0-1.3.0/` (the real update).

Levels: 🔴 observed leak · 🟠 observed new behaviour · 🟡 code hint (never proof) · ⚪ informational.

| Verdict | When | What to do |
|---|---|---|
| **HOLD FOR REVIEW** | At least one 🔴: a fake secret was seen leaving, and the old version did not do that under identical conditions | Do not merge; inspect the package/file under "caused by"; if the version was installed anywhere, rotate the real secrets there |
| **REVIEW RECOMMENDED** | No 🔴, but at least one 🟠 (e.g. a new address or command seen while running) or 🟡 (code hint) | Check whether the new behaviour or code is expected for this update (release notes) |
| **NO NEW RISKY BEHAVIOUR OBSERVED UNDER THE TESTED CONDITIONS** | Only ⚪ or nothing | Nothing new was seen **under the tested conditions**. It does not mean "safe": read "What was not tested" |

## Safety rules

- **No real malicious package is ever downloaded or run.** T1–T8 are harmless imitations written by the team. They only "send" fake secrets to reserved test addresses (`collect.attacker.test`, `api.example.com`), and only when CanaryDiff runs them.
- **Team laptops never run third-party code.** On a laptop: `--static-only`, and `--mode local-demo` only for folders inside `fixtures/` with a `.canarydiff-fixture` marker. Everything else is refused before anything is copied or downloaded.
- **Real packages run only in docker mode in GitHub Actions**, behind two locks: the host must be a Linux GitHub Actions runner, and inside the container the program checks our image marker, a non-root user and that **no network interface except loopback** exists, or it refuses (fail closed). Phase A downloads dependencies with scripts **off**; then each run gets a **fresh** container with `--network none`, `--cap-drop ALL`, `--security-opt no-new-privileges`, user `node`, memory/CPU/process limits, a read-only file system and time limits. The fake server runs inside it on 127.0.0.1.
- **Only fake secrets.** No real password, token or key is anywhere in this project. The workflows have read-only permissions and **no repository secrets**; no token reaches the container; inputs are validated before use; no workflow commits or pushes.
- Every process gets a clean environment built from scratch (fake home folder, own npm cache and config); none of your real environment variables, home folder or `.npmrc` is used.

## Limitations (stated openly; brief §18, `ARCHITECTURE.md` §10–11)

- **Only what runs is seen.** Code that waits for a date, a production server, user actions, or longer than the 2 s wait is not triggered. A clean result means "nothing new observed under the tested conditions", never "safe".
- Exported functions are called with dummy arguments only; the harmful path may not be reached.
- Recording happens inside Node.js: direct `eval`, worker threads, native addons and non-Node programs are not observed (non-Node programs are refused, so a package that needs `sh`/`curl` fails visibly).
- Disguise matching covers common encodings (plain, Base64, Base64URL, hex, URL, reversed, JSON-escaped, two nested layers, DNS labels, joining requests to one host). Real encryption, compression or heavy splitting can hide a secret.
- The code scan is rule-based; its findings are hints.
- Behaviour can vary between runs; each version runs once per profile. A careful package could detect the test environment and stay quiet.
- In docker mode, phase A (download, scripts off) has general network access, not only the npm registry; no package code runs there. The sandbox uses npm 11 on Node 22.
- The evaluation is small and synthetic (eight cases, one real update): results describe these cases, not a detection rate. npm only.

## Project documents

`docs/PROJECT_BRIEF.md` (root reference) · `DECISIONS.md` · `ARCHITECTURE.md` (modules, folders, data formats, limits) · `TESTING.md` (results) · `docs/DEMO_AND_VIVA.md` (demo script, viva answers) · `PROJECT_STATUS.md` (status, handover) · `EVIDENCE_LOG.md` · `TEAM_GUIDES/`

## Licence

MIT (`LICENSE`), copyright "CanaryDiff contributors", 2026.
