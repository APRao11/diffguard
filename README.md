# CanaryDiff

**Before you accept an npm package update, find out whether the new version started sending your secrets somewhere the old version never did.**

CanaryDiff compares the old and the new version of an npm package. It looks at three layers: **metadata** (dependencies, install scripts, publisher), **code** (risky operations that are new in the update), and, from Day 2, **behaviour**: both versions run in a sealed test environment with uniquely marked fake secrets ("canaries"), and the report shows which secret left, where to, and in what disguise.
It produces checkable evidence, never a "safe" score.

> Status: Day 1 of a four-day student project. The static comparison (metadata + code) works; runtime analysis arrives on Day 2. See `PROJECT_STATUS.md`.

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
Without `--static-only` the tool explains that runtime analysis is not built yet and runs nothing.

## Safety rules (summary of brief §13)

- No real malicious package is ever downloaded or run. Fixtures T1–T8 are harmless imitations written by the team; they only "send" fake secrets to reserved test addresses (`collect.attacker.test`, `api.example.com`) and do nothing unless CanaryDiff runs them.
- Team laptops never run unknown third-party code. Locally we use `--static-only`; real packages will run only inside a network-less container in GitHub Actions (Day 4).
- Only fake secrets, never real passwords, tokens or keys, anywhere in this project.
- Static mode never executes package code: published versions are fetched only with `npm view` and `npm pack --ignore-scripts`, then unpacked with `tar`; code is parsed with `acorn`, never run.

## Project documents

`docs/PROJECT_BRIEF.md` (root reference) · `DECISIONS.md` · `ARCHITECTURE.md` (modules, folders, data formats) · `TESTING.md` · `PROJECT_STATUS.md` (status and handover) · `TEAM_GUIDES/`
