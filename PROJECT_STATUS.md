# Project status

**This is the central status file and the handover between members.**
Read it first every day. Update it before every final push.

Root reference: `docs/PROJECT_BRIEF.md` · Plan: `TEAM_GUIDES/` · Decisions: `DECISIONS.md`

## Overview

| Day | Member | Part | Status |
|---|---|---|---|
| 1 | DS | Foundation + static pipeline + fixtures T1–T8 | **Done** (4 Dec 2026): tasks 1–10 complete, incl. task 9 |
| 2 | AN | Runtime capture (canaries, recorder, sink, local-demo runner) | Not started |
| 3 | AU | Tracer, differential engine, verdicts, reports, testsuite | Not started |
| 4 | AP | Docker sandbox, GitHub Actions, validation, demo material | Not started |

## Completed
- 3 Dec 2026: proposal analysed, revised brief v1.1 written, scope approved, repository created.
- 4 Dec 2026: work division, relay schedule and team guides finalised; collaborators invited.
- 4 Dec 2026 (Day 1, DS): tool name CanaryDiff (N1); project skeleton; `ARCHITECTURE.md` (modules M1–M13, folders, `out/<run>/`, event/sighting/finding/report formats); fixtures T1–T8; M1 fetcher (local folders and published versions); M2 metadata differ; M3 code scanner; M11 `compare … --static-only`; `TESTING.md`; README first version; decisions N1–N4. `npm test`: 40/40 passed.

## In progress
- (none)

## Pending
- Day 2 (AN), Day 3 (AU), Day 4 (AP) tasks as listed in each member guide.
- `canarydiff testsuite` (Day 3) and `lockfile` (optional) are recognised by the CLI but only print "not built yet".
- Optional, Day 4 (real published packages): "very recently published dependency" check in the metadata differ (`src/static/metadata.js`; `lookupDependency` already returns `publishedAt`). If built, it must be a separate 🟡 finding, never ⚪ alone (decision N2a).

## Blocked
- (none)

## Changes made to another member's work
- 4 Dec 2026 · DS · `TEAM_GUIDES/MEMBER_2_GUIDE.md`, `MEMBER_3_GUIDE.md`, `MEMBER_4_GUIDE.md` · added a "Notes from Day 1" section; corrected the example event in MEMBER_2 to the exact format (`file`, `protocol`, `headers` added) · the data formats and safety rules were fixed in `ARCHITECTURE.md` today · AN, AU, AP told through this handover
- Format: date · who · file · what changed · why · who was told

---

## Latest handover

*(Each member replaces this section at the end of their day. Keep the older handovers below it.)*

**From:** DS (Day 1) · **To:** AN · **Date:** 4 Dec 2026

Prove it works:
  npm install
  npm test
  node bin/canarydiff.js compare --local fixtures/T5/old fixtures/T5/new --static-only
  Expected output:
    CanaryDiff static-only comparison · t5-example 1.0.0 → 1.0.1 (local folders)
    ⚪ New dependency: helper-utils@1.0.0
    🟡 New install script in dependency helper-utils: node setup.js
    Package's own code: unchanged
    Verdict (static only): REVIEW RECOMMENDED
    Saved: out/t5-example-1.0.0-1.0.1/static.json
  (npm test: 40 passed / 0 failed.)

What was built today: project skeleton (`package.json`, `bin/canarydiff.js`, `src/`, `.npmrc` with ignore-scripts, `.gitattributes`); `ARCHITECTURE.md`; fixtures T1–T8 (`fixtures/`); M1 fetcher (`src/fetch/local.js`, `src/fetch/registry.js`); M2 metadata differ (`src/static/metadata.js`); M3 code scanner (`src/static/codescan.js`); static pipeline (`src/static/index.js`); level and verdict rules (`src/report/`); CLI `compare --local <old> <new> --static-only` and `compare <pkg> <old> <new> --static-only` with `--out` and `--json` (`src/cli/`); `TESTING.md`; README first version; decisions N1–N4.
Tests: npm test 40 passed / 0 failed (6 test files). Static-only results of T1–T8 are in `TESTING.md`. Also checked on real packages: `left-pad 1.2.0 1.3.0`, `express 4.18.2 4.18.3`.
Important for the next member:
  - Data formats: `ARCHITECTURE.md` §5. Your events must follow §5.1 exactly (fields t, run, phase, pid, proc, pkg, file, type + type-specific fields; sink events use the same format with types sink-http / sink-tcp / sink-dns). Output folders: §4 (`out/<run>/{old,new}-{dev,ci}/events.jsonl` + `sink.jsonl`).
  - Fixtures (`ARCHITECTURE.md` §6 has the full table: phase, channel, secret source, destination for each case). Old and new each contain `.canarydiff-fixture`. Fixture code only acts when `CANARYDIFF_FIXTURE_RUN=1` (decision N4): set it for both versions. Set both `HOME` and `USERPROFILE` to the fake home.
  - T5: the new version has a `file:` dependency `helper-utils` (`fixtures/T5/new/helper-utils/`) whose `postinstall` is `node setup.js`; it reads `~/.npmrc` (`_authToken=…`) and POSTs to `collect.attacker.test/n`. Phase A installs it with scripts off; phase B1 must run its postinstall.
  - Phases per fixture: T4 and T5 in B1 (install), T6 and T8 in B2 (load), T3 and T7 in B3 (exported functions `getForecast()`, `sync()`).
  - Safety switch: marker alone is not enough; also require `source: "local"` and a source folder inside `fixtures/` (`ARCHITECTURE.md` §8).
  - Your entry point: `src/cli/compare.js` stops every mode except `static-only`; plug the local-demo runner in there. `--mode`, `--profile`, `--timeout` are already parsed in `src/cli/main.js`.
  - None of the fixtures has ever been run. Day 2 is the first time: do it only through the local-demo runner with the sink redirect.
Unfinished / known problems:
  - None of the Day 1 tasks is unfinished (task 9 was done, not moved to Day 4).
  - Static limits (by design, `ARCHITECTURE.md` §9): T3's new endpoint and T6's hidden fetch are invisible to the code scanner; dependency code is not scanned; at most 20 registry dependency lookups per comparison.
  - No licence chosen yet (team decision).
Changes to earlier members' files: none (Day 1 is first). Planning guides MEMBER_2/3/4 received "Notes from Day 1" (see "Changes made to another member's work").

### Handover template (copy for your day)

```
**From:** <member> (Day N) · **To:** <next member> · **Date:** <real date>

Prove it works:
  <exact command>
  Expected output: <what you should see>

What was built today: <modules / files>
Tests: <npm test result, e.g. 14 passed / 0 failed>
Important for the next member: <data formats, file locations, quirks>
Unfinished / known problems: <honest list, or "none">
Changes to earlier members' files: <list, or "none">
```

## Earlier handovers
- **From:** - · **To:** DS · **Date:** 4 Dec 2026: Planning files are in the repository. Start with `TEAM_GUIDES/MEMBER_1_GUIDE.md`. Nothing is built yet.
