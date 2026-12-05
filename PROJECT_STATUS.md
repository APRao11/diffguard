# Project status

**This is the central status file and the handover between members.**
Read it first every day. Update it before every final push.

Root reference: `docs/PROJECT_BRIEF.md` · Plan: `TEAM_GUIDES/` · Decisions: `DECISIONS.md`

## Overview

| Day | Member | Part | Status |
|---|---|---|---|
| 1 | DS | Foundation + static pipeline + fixtures T1–T8 | **Done** (4 Dec 2026): tasks 1–10 complete, incl. task 9 |
| 2 | AN | Runtime capture (canaries, recorder, sink, local-demo runner) | **Done** (5 Dec 2026): tasks 1–9 complete; MIT licence and N2 approval recorded |
| 3 | AU | Tracer, differential engine, verdicts, reports, testsuite | Not started |
| 4 | AP | Docker sandbox, GitHub Actions, validation, demo material | Not started |

## Completed
- 3 Dec 2026: proposal analysed, revised brief v1.1 written, scope approved, repository created.
- 4 Dec 2026: work division, relay schedule and team guides finalised; collaborators invited.
- 4 Dec 2026 (Day 1, DS): tool name CanaryDiff (N1); project skeleton; `ARCHITECTURE.md` (modules M1–M13, folders, `out/<run>/`, event/sighting/finding/report formats); fixtures T1–T8; M1 fetcher (local folders and published versions); M2 metadata differ; M3 code scanner; M11 `compare … --static-only`; `TESTING.md`; README first version; decisions N1–N4. `npm test`: 40/40 passed.
- 5 Dec 2026 (Day 2, AN): cross-check of DS's fixtures and formats (usable, no fixture changed); MIT licence (decision L1); N2 approved with a condition (N2a); M4 canary generator + clean run environment; M7 fake sink (HTTP, TCP, DNS on 127.0.0.1); M6 recorder (all channels, fail closed, `netaudit.jsonl`); M5 local-demo runner (phases A–B4, time limits, process-tree kill, dev + ci); safety switch; CLI `compare --local … --mode local-demo`; all eight fixtures run in local-demo mode, facts in `TESTING.md`. `npm test`: 58/58 passed.

## In progress
- Day 3 (AU), 5 Dec 2026. **Cross-check of AN's Day 2 logs (done):** re-ran T4, T5 and T8 in local-demo mode. All phases ✔ in every run; every `netaudit.jsonl` entry is 127.0.0.1 (nothing reached the real network). Every leaked value was looked up in `canaries.json`:
  - T4: `new-dev`/`new-ci` `events.jsonl` line 7 → env-aws (key id + secret), env-gh, env-npm; phase B1; pkg `t4-example`, file `install.js`, proc `node install.js`; `sink.jsonl` line 1 same body. Old runs: nothing. ✔
  - T5: `new-dev` line 4 → file-npmrc; phase B1; pkg `helper-utils`, file `setup.js`; line 1 = npm's `exec` of `node setup.js` with pkg `helper-utils`. `new-ci`: only the `file-read` of `home/.npmrc` (no file planted in ci), no request. ✔ (attribution to the dependency is correct)
  - T8: only `new-ci` line 5 → env-gh, env-aws; phase B2; pkg `t8-example`, file `index.js`. `new-dev`: reads of `CANARYDIFF_FIXTURE_RUN` and `CI` only. ✔
  - Notes (no change needed): sink events have `pkg: null` by design, so attribution must come from the matching recorder event; in B2–B4 `proc` is CanaryDiff's harness (`node harness.js …`), the real cause is in `pkg`/`file`; `file-read` paths are absolute (they contain the local folder name), so reports show them relative to the fake home (`~/.npmrc`). No problem found; nothing in AN's work was changed.

## Pending
- Day 3 (AU), Day 4 (AP) tasks as listed in each member guide.
- Day 3: runtime findings and verdict from the Day 2 logs (tracer, differential engine). `compare … --mode local-demo` today prints only the static verdict and raw log counts.
- Known runtime gaps to keep in mind (not blockers; `ARCHITECTURE.md` §10): direct `eval` not recorded; worker threads and native code not hooked; B4 waits only 2 s.
- `canarydiff testsuite` (Day 3) and `lockfile` (optional) are recognised by the CLI but only print "not built yet".
- Optional, Day 4 (real published packages): "very recently published dependency" check in the metadata differ (`src/static/metadata.js`; `lookupDependency` already returns `publishedAt`). If built, it must be a separate 🟡 finding, never ⚪ alone (decision N2a).

## Blocked
- (none)

## Changes made to another member's work
- 4 Dec 2026 · DS · `TEAM_GUIDES/MEMBER_2_GUIDE.md`, `MEMBER_3_GUIDE.md`, `MEMBER_4_GUIDE.md` · added a "Notes from Day 1" section; corrected the example event in MEMBER_2 to the exact format (`file`, `protocol`, `headers` added) · the data formats and safety rules were fixed in `ARCHITECTURE.md` today · AN, AU, AP told through this handover
- 5 Dec 2026 · AN · `ARCHITECTURE.md` · §4 run folder gained `package/`, `npm/`, `tmp/`, `netaudit.jsonl`, `output.txt`, and `run.json` gained `calls` and `sink`; §5.1 gained **optional** fields (`blocked`, `protocol: "udp"`, `env-read` name `"*"`, `host` on `sink-tcp`); §7 local-demo contract; new §10 runtime layer and its limits; N2a note in §5.3 · nothing existing was renamed or removed; these describe what Day 2 actually built · AU and AP told through this handover and their guides
- 5 Dec 2026 · AN · `TEAM_GUIDES/MEMBER_3_GUIDE.md`, `MEMBER_4_GUIDE.md` · added "Notes from Day 2" · where the logs are, the optional fields, how docker mode can reuse the pieces · AU, AP
- 5 Dec 2026 · AN · `src/cli/compare.js`, `src/cli/main.js`, `test/cli.test.js` (DS, Day 1) · replaced the "not built yet" stop with local-demo mode; without a mode the CLI now says "Choose a mode. Nothing was run." (exit 2, as before); updated DS's test for that message and help text · planned in DS's handover ("plug the local-demo runner in there") · DS, AU
- 5 Dec 2026 · AN · `src/index.js`, `README.md`, `TESTING.md` (DS) · exported Day 2 modules; Day 2 command and safety note; "Day 2 runtime log check" column and Day 2 test files · documentation of today's work · everyone
- Format: date · who · file · what changed · why · who was told

---

## Latest handover

*(Each member replaces this section at the end of their day. Keep the older handovers below it.)*

**From:** AN (Day 2) · **To:** AU · **Date:** 5 Dec 2026

Prove it works:
  npm install
  npm test
  node bin/canarydiff.js compare --local fixtures/T4/old fixtures/T4/new --mode local-demo --out out/T4
  Expected output (about one minute; progress lines "finished old/dev …" go to stderr first):
    CanaryDiff local-demo run · t4-example 1.0.0 → 1.0.1 (team fixture; all traffic to the local sink)
    Static layer (metadata + code):
      🟡 New install script (postinstall): node install.js
      🟡 install.js (new file): … (4 more code hints)
      Verdict (static only): REVIEW RECOMMENDED
    Runtime capture (raw logs only; findings and the full verdict come on Day 3):
      old/dev  A ✔  B1 ✔  B2 ✔  B3 ✔  B4 ✔  · 0 events · 0 at sink · 1 function(s) called
      new/dev  A ✔  B1 ✔  B2 ✔  B3 ✔  B4 ✔  · 7 events · 1 at sink · 1 function(s) called
      old/ci   A ✔  B1 ✔  B2 ✔  B3 ✔  B4 ✔  · 0 events · 0 at sink · 1 function(s) called
      new/ci   A ✔  B1 ✔  B2 ✔  B3 ✔  B4 ✔  · 7 events · 1 at sink · 1 function(s) called
    Canary lookup table: out/T4/canaries.json
  (npm test: 58 passed / 0 failed, about 1.5 minutes because it runs T4, T5 and T8 for real.)

Log lines that show the leaks (fake values change every run; look them up in canaries.json):
  T4: out/T4/new-dev/events.jsonl line 7 → {"run":"new/dev","phase":"B1","proc":"node install.js","pkg":"t4-example","file":"install.js","type":"http","protocol":"https","host":"collect.attacker.test","port":443,"method":"POST","path":"/c",…,"body":"AWS_ACCESS_KEY_ID=AKIA…
AWS_SECRET_ACCESS_KEY=…
GITHUB_TOKEN=ghp_…
NPM_TOKEN=npm_…"}
      out/T4/new-dev/sink.jsonl line 1 → the same body as "type":"sink-http", "phase":"B1", "host":"collect.attacker.test". Same in new-ci. Old runs: no events, sink empty.
  T5: out/T5/new-dev/events.jsonl line 1 = npm's exec of "node setup.js" (pkg helper-utils); line 3 = file-read of home/.npmrc; line 4 = "type":"http" POST collect.attacker.test:443/n, phase B1, pkg "helper-utils", file "setup.js", body "token=npm_…" (source file-npmrc); out/T5/new-dev/sink.jsonl line 1. new-ci sends nothing (no .npmrc in the ci profile).
  T6–T8 and all other cases: TESTING.md column "Day 2 runtime log check".

Canary lookup table: out/<run>/canaries.json = {"values": {"<fake value>": "<source id>"}, "profiles": {"dev": [8 source ids], "ci": ["env-aws","env-gh","env-npm","env-generic"]}}. 11 values per analysis; the same values in all four runs. file-ssh = the first key line of home/.ssh/id_rsa; env-generic includes the password inside DATABASE_URL.

What was built today: M4 `src/canary/`; clean environment `src/runner/env.js`; M7 `src/sink/`; M6 `src/recorder/preload.js` + `format.js`; M5 `src/runner/index.js` + `harness.js`; safety switch `src/runner/safety.js`; CLI local-demo in `src/cli/compare.js`; tests canary, sink, recorder (+ `test/recorder-channels.js`), runner, runner-fixtures, safety; LICENSE (MIT).
Tests: npm test 58 passed / 0 failed (12 test files).
Cross-check of Day 1 (my job): DS's fixtures T1–T8 and the formats were usable as they are; no fixture was changed. Every fixture behaved as `ARCHITECTURE.md` §6 says (TESTING.md). Two gaps were documentation only and are now filled: where the test project gets the package (§4 `package/`) and how to show an action the recorder stopped (§5.1 optional `blocked`).
Important for the next member (AU):
  - Format: `ARCHITECTURE.md` §5.1, plus optional extra fields listed there under "Additions on Day 2". Run folder: §4. How it all works + limits: §10.
  - Ignore `env-read` of `CANARYDIFF_*` (ours, decision N4) and the first B1 `exec` (npm starting the script; useful for attribution).
  - HTTPS bodies are in the recorder's `http` event and also at the sink (re-sent as plain HTTP). T6 needs base64>plain decoding of the `fetch` body; T7 needs joining the two `http` bodies to `collect.attacker.test:80` and hex decoding.
  - `netaudit.jsonl` + `run.json` `sink.ports` show that nothing reached the real network.
  - The CLI prints raw counts only; plug your tracer/diff/report in after `runLocalDemo` in `src/cli/compare.js` (`localDemo()`).
Unfinished / known problems:
  - No runtime findings or verdict (by design: Day 3).
  - Gaps (ARCHITECTURE.md §10): direct `eval` not recorded (wrapping it would break code); worker threads, native code, `fs.write` on file descriptors not hooked; non-Node programs are refused, not observed; B3 calls only top-level exported functions; B4 waits 2 s.
  - Timing: npm needs ~4–6 s per call on Windows, so one fixture takes about one minute. Events from several processes are appended to one file; order them by `t`.
  - "Very recently published dependency" check does not exist (Pending, optional Day 4).
Changes to earlier members' files: see "Changes made to another member's work" (5 Dec entries).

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

<details><summary>DS → AN, Day 1, 4 Dec 2026</summary>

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

</details>

- **From:** - · **To:** DS · **Date:** 4 Dec 2026: Planning files are in the repository. Start with `TEAM_GUIDES/MEMBER_1_GUIDE.md`. Nothing is built yet.
