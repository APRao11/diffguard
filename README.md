# CanaryDiff

**Before you accept an npm package update, find out whether the new version started sending your secrets somewhere the old version never did.**

CanaryDiff compares the old and the new version of an npm package. It looks at three layers: **metadata** (dependencies, install scripts, publisher), **code** (risky operations that are new in the update), and **behaviour**: both versions run in a sealed test environment with uniquely marked fake secrets ("canaries"), and the report shows which secret left, where to, and in what disguise.
It produces checkable evidence, never a "safe" score.

> Status: Day 3 of a four-day student project. The full pipeline works on a laptop for our own fixtures: static comparison, runs in local-demo mode, tracing of the fake secrets, old-vs-new comparison, verdict, `report.json` + `report.html`, and the `testsuite` command for T1–T8. Docker sandbox and GitHub Actions for real packages arrive on Day 4. See `PROJECT_STATUS.md`.

## Setup (Windows, macOS or Linux)

Needs **Node.js 22 or newer** and Git.

```
git clone https://github.com/APRao11/diffguard.git
cd diffguard
npm install
npm test
```

`npm install` only installs CanaryDiff's own two dependencies (`acorn`, `acorn-walk`). The repository's `.npmrc` sets `ignore-scripts=true`, so no install scripts run.

## Commands (Day 1)

```
# Compare two local folders (our harmless test fixtures T1–T8)
node bin/canarydiff.js compare --local fixtures/T5/old fixtures/T5/new --static-only

# Compare two published versions (downloads tarballs with npm pack --ignore-scripts; nothing is run)
node bin/canarydiff.js compare left-pad 1.2.0 1.3.0 --static-only

# Options
--out <dir>     output folder (default out/<package>-<old>-<new>)
--json          print the report as JSON instead of the summary
```

Every run writes `out/<run>/static.json` (format in `ARCHITECTURE.md` §5.4). Example output for T5:

```
⚪ New dependency: helper-utils@1.0.0
🟡 New install script in dependency helper-utils: node setup.js
Package's own code: unchanged

Verdict (static only): REVIEW RECOMMENDED
```

Levels: 🔴 observed leak · 🟠 observed new behaviour · 🟡 code hint (never proof) · ⚪ informational.
Without a mode the tool asks you to choose one and runs nothing.

## Command (Day 2): local-demo mode, our fixtures only

```
node bin/canarydiff.js compare --local fixtures/T4/old fixtures/T4/new --mode local-demo --out out/T4

# Options
--profile developer|ci|both   which test profiles to run (default both)
--timeout <seconds>           time limit per phase
```

It runs the static comparison, then installs and runs the old and the new version (install scripts, loading, exported functions, a short wait) with fresh fake secrets, once with a developer profile and once with a CI profile. It saves raw logs: `out/T4/canaries.json` (which fake value came from where) and `out/T4/{old,new}-{dev,ci}/events.jsonl` (what the code did) and `sink.jsonl` (what reached the fake server). For T4 the fake AWS key appears in `out/T4/new-dev/sink.jsonl`, and not in the old version's logs. One case takes about a minute.

**Safety of local-demo mode:** it only runs folders inside this repository's `fixtures/` folder that contain a `.canarydiff-fixture` marker, and refuses anything else (including every published package) before copying or running it. Every process gets a clean environment built from scratch (fake home, fake secrets, its own npm cache and config; none of your real environment variables, home folder, `.npmrc` or npm cache), and every connection and DNS lookup is sent to a fake server on 127.0.0.1 or blocked, never to the internet. Programs that are not Node are not started.

## Commands (Day 3): findings, verdict, reports and the testsuite

```
# One case, full pipeline (our fixtures only): runs, traces the fake secrets, compares old with new, writes the reports
node bin/canarydiff.js compare --local fixtures/T5/old fixtures/T5/new --mode local-demo --out out/T5

# All eight test cases T1–T8, with a results table (45 s to 2 minutes per case on a Windows laptop)
node bin/canarydiff.js testsuite
node bin/canarydiff.js testsuite --only T4,T5      # a subset
```

`compare … --mode local-demo` now ends with a short summary, for example (T5):

```
t5-example 1.0.0 → 1.0.1   Verdict: HOLD FOR REVIEW
  1.0.1 attempted to send the fake npm token from ~/.npmrc to collect.attacker.test, which 1.0.0 did not do under identical conditions.
🔴 Attempted to send the fake npm token (~/.npmrc) to collect.attacker.test (in plain text) by HTTPS request during installation (B1)
   caused by: helper-utils (setup.js), started by the postinstall script of the new dependency helper-utils · profile: dev
   old version: In 1.0.0, under identical conditions (profiles dev, ci): no contact with any external address; no fake secret left.
   not in ci: helper-utils started "node setup.js", read the npm token (~/.npmrc), but sent no fake secret. …
   The package attempted to send this fake secret to collect.attacker.test, which was captured by the local sink on 127.0.0.1 …; it never reached the real network.
🟡 New install script in dependency helper-utils: node setup.js
⚪ New dependency: helper-utils@1.0.0
```

**Reading a report.** Every analysis folder (`out/T5/`, `out/testsuite/T5/`) contains:
- `report.html`: open it in any browser (double-click it in File Explorer, or drag it into a browser window). It is one self-contained file and works offline. It shows the verdict and its reason, findings grouped by level (what, where, when/phase, profile, caused by, compared with the old version), metadata changes, pre-existing behaviour, every place a fake secret was found, what was tested and **what was not tested**, and advice.
- `report.json`: the same report for other tools (format: `ARCHITECTURE.md` §5.4).
- `sightings.json`: every place a fake secret was found, with log file and line number.
- The testsuite also writes `out/testsuite/results.md` and `results.json` (one row per case: verdict, caught / missed / false alarm, layer, profile, phase, form, time, and whether it matches `EXPECTED.md`).

**What the verdicts mean** (brief §10.10). The tool never says "safe".

| Verdict | When | What to do |
|---|---|---|
| **HOLD FOR REVIEW** | At least one 🔴: a fake secret was seen leaving, and the old version did not do that | Do not merge; inspect the package/script named under "caused by"; if the version was installed anywhere, rotate the real secrets there |
| **REVIEW RECOMMENDED** | No 🔴, but at least one 🟠 (new behaviour seen while running, e.g. a new address or command) or 🟡 (static code hint) | Check whether the new behaviour or code is expected for this update |
| **NO NEW RISKY BEHAVIOUR OBSERVED UNDER THE TESTED CONDITIONS** | Only ⚪ or nothing | Nothing new was seen **under the tested conditions**; read "What was not tested" in the report |

Disguises the tracer undoes: plain, Base64, Base64URL, hex, URL-encoding, reversed, JSON-escaped, nested blocks (decoded up to two layers, e.g. `base64>plain`), secrets split into DNS labels, and a secret split across several requests to the same host (joined). Real encryption, compression or heavier splitting can still hide a secret (brief §18).

## Safety rules (summary of brief §13)

- No real malicious package is ever downloaded or run. Fixtures T1–T8 are harmless imitations written by the team; they only "send" fake secrets to reserved test addresses (`collect.attacker.test`, `api.example.com`) and do nothing unless CanaryDiff runs them.
- Team laptops never run unknown third-party code. Locally we use `--static-only`, and `--mode local-demo` only for our own fixtures; real packages will run only inside a network-less container in GitHub Actions (Day 4).
- Only fake secrets, never real passwords, tokens or keys, anywhere in this project.
- Static mode never executes package code: published versions are fetched only with `npm view` and `npm pack --ignore-scripts`, then unpacked with `tar`; code is parsed with `acorn`, never run.

## Project documents

`docs/PROJECT_BRIEF.md` (root reference) · `DECISIONS.md` · `ARCHITECTURE.md` (modules, folders, data formats) · `TESTING.md` · `PROJECT_STATUS.md` (status and handover) · `TEAM_GUIDES/`
