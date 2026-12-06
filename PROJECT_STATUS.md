# Project status

**This is the central status file and the handover between members.**
Read it first every day. Update it before every final push.

Root reference: `docs/PROJECT_BRIEF.md` · Plan: `TEAM_GUIDES/` · Decisions: `DECISIONS.md`

## Overview

| Day | Member | Part | Status |
|---|---|---|---|
| 1 | DS | Foundation + static pipeline + fixtures T1–T8 | **Done** (4 Dec 2026): tasks 1–10 complete, incl. task 9 |
| 2 | AN | Runtime capture (canaries, recorder, sink, local-demo runner) | **Done** (5 Dec 2026): tasks 1–9 complete; MIT licence and N2 approval recorded |
| 3 | AU | Tracer, differential engine, verdicts, reports, testsuite | **Done** (5 Dec 2026): tasks 1–9 complete (nested decoding and the T7 attempt did not slip); T1–T8 all as expected |
| 4 | AP | Docker sandbox, GitHub Actions, validation, demo material | **Done** (6 Dec 2026): tasks 1–8 and 10 complete; optional task 9 (O3, O4) not done. T1–T8 as expected locally and in docker mode in Actions; one real update analysed |

## Completed
- 3 Dec 2026: proposal analysed, revised brief v1.1 written, scope approved, repository created.
- 4 Dec 2026: work division, relay schedule and team guides finalised; collaborators invited.
- 4 Dec 2026 (Day 1, DS): tool name CanaryDiff (N1); project skeleton; `ARCHITECTURE.md` (modules M1–M13, folders, `out/<run>/`, event/sighting/finding/report formats); fixtures T1–T8; M1 fetcher (local folders and published versions); M2 metadata differ; M3 code scanner; M11 `compare … --static-only`; `TESTING.md`; README first version; decisions N1–N4. `npm test`: 40/40 passed.
- 5 Dec 2026 (Day 2, AN): cross-check of DS's fixtures and formats (usable, no fixture changed); MIT licence (decision L1); N2 approved with a condition (N2a); M4 canary generator + clean run environment; M7 fake sink (HTTP, TCP, DNS on 127.0.0.1); M6 recorder (all channels, fail closed, `netaudit.jsonl`); M5 local-demo runner (phases A–B4, time limits, process-tree kill, dev + ci); safety switch; CLI `compare --local … --mode local-demo`; all eight fixtures run in local-demo mode, facts in `TESTING.md`. `npm test`: 58/58 passed.
- 5 Dec 2026 (Day 3, AU): cross-check of AN's logs (below, no problem found); M8 canary tracer (`src/trace/`: plain, Base64 at all three alignments, Base64URL, hex, URL, reversed, JSON-escaped, nested decoding up to two layers, DNS labels, joining split requests to one host); M9 differential engine (`src/diff/`: signatures, new / pre-existing / gone per profile); M10 runtime findings, verdict, `report.json`, self-contained `report.html`, terminal summary (`src/report/runtime.js`, `build.js`, `html.js`, `summary.js`); local-demo `compare` now gives the full report; `canarydiff testsuite` (`src/cli/testsuite.js`). Full run of T1–T8: **all eight as expected**, no false alarm, nothing missed (T7 caught by joining); fixtures unchanged (hash check). Results in `TESTING.md`; example report `examples/T5/`. `npm test`: 97/97 passed.
- 5 Dec 2026 (Day 3, AU) **cross-check of AN's Day 2 logs:** re-ran T4, T5 and T8 in local-demo mode. All phases ✔ in every run; every `netaudit.jsonl` entry is 127.0.0.1 (nothing reached the real network). Every leaked value was looked up in `canaries.json`:
  - T4: `new-dev`/`new-ci` `events.jsonl` line 7 → env-aws (key id + secret), env-gh, env-npm; phase B1; pkg `t4-example`, file `install.js`, proc `node install.js`; `sink.jsonl` line 1 same body. Old runs: nothing. ✔
  - T5: `new-dev` line 4 → file-npmrc; phase B1; pkg `helper-utils`, file `setup.js`; line 1 = npm's `exec` of `node setup.js` with pkg `helper-utils`. `new-ci`: only the `file-read` of `home/.npmrc` (no file planted in ci), no request. ✔ (attribution to the dependency is correct)
  - T8: only `new-ci` line 5 → env-gh, env-aws; phase B2; pkg `t8-example`, file `index.js`. `new-dev`: reads of `CANARYDIFF_FIXTURE_RUN` and `CI` only. ✔
  - Notes (no change needed): sink events have `pkg: null` by design, so attribution must come from the matching recorder event; in B2–B4 `proc` is CanaryDiff's harness (`node harness.js …`), the real cause is in `pkg`/`file`; `file-read` paths are absolute (they contain the local folder name), so reports show them relative to the fake home (`~/.npmrc`). No problem found; nothing in AN's work was changed.
- 6 Dec 2026 (Day 4, AP) **cross-check of AU's Day 3 verdicts** (testsuite run on this laptop, Windows 11, Node 24.19, 339.5 s, fixtures unchanged): all eight verdicts match brief §16.4 and each fixture's `EXPECTED.md` (T1–T3 no 🔴; T4 env-aws/env-gh/env-npm → collect.attacker.test, B1; T5 file-npmrc, B1, attributed to the new dependency helper-utils; T6 env-gh/env-npm, B2, `base64>plain`; T7 caught by joining, recorded honestly; T8 🔴 ci only and the report explains dev). `examples/T5/report.html` reads clearly and honestly: "safe" appears only in "CanaryDiff never says 'safe'" / "never 'safe'"; its only 🔴 says the fake secret was captured by the local sink on 127.0.0.1 and never reached the real network; "What was not tested" is present (12 items); all 4 runs finished every phase. **One mismatch found:** in this run T4's `old/ci` phase A (`npm install`, no output) hit the 60 s limit, so B1–B4 of old/ci never ran, yet the testsuite said "as expected" and the 🔴 lines said "under identical conditions (profiles dev, ci)". The verdict was still right (the old T4 does nothing), but the ci comparison was incomplete. Fixed with AP's approval as owner (decision D4b): unfinished runs make a case INCOMPLETE, and "compared with old" names only finished profiles. No data format, verdict rule or fixture was changed.
- 6 Dec 2026 (Day 4, AP): Linux support (platform-specific runner parts as testable functions; Linux-only test failures fixed); `docker/Dockerfile` (official Node 22 image + npm 11, non-root `node`, marker `CANARYDIFF_SANDBOX=1`, nothing but `bin/`, `src/` and package files); **docker mode** (`src/runner/docker.js` host, `src/runner/sandbox.js` inside: phase A per version with network and scripts off, then a fresh `--network none` container per run with all hardening flags, two safety locks, fail closed); `.github/workflows/testsuite.yml` and `analyse.yml` (read-only, no secrets, inputs validated via env); **testsuite in docker mode in Actions: all eight as expected** (run 47615557396, 128.9 s); **real update analysed in the sandbox:** left-pad 1.2.0 → 1.3.0, NO NEW RISKY BEHAVIOUR OBSERVED UNDER THE TESTED CONDITIONS, no connection in any run (run 47615851164); README final; `docs/DEMO_AND_VIVA.md`; `ARCHITECTURE.md` §11; `TESTING.md` Day 4 column; decisions D4, D4a, D4b; example reports `examples/T5-docker/`, `examples/left-pad-1.2.0-1.3.0/`. GitHub shows 0 secret-scanning alerts. Only our fixtures ran on the laptop; no published package ran on it.

## In progress
- (none)

## Pending
- **Team check, brief §16.4 last criterion** ("one complete report can be explained end to end by any team member"): each member walks through `examples/T5/report.html` (and `examples/T5-docker/report.html`) before the viva. Not something one member can mark as passed.
- **DS (end of Day 4, TEAM_GUIDES cross-check):** final run of the whole suite and of the demo script `docs/DEMO_AND_VIVA.md` on a second laptop.
- Optional task 9 (not done): O3 false-alarm check on about 20 popular packages (analyse workflow, Actions only) and O4 GuardDog comparison.
- Known runtime gaps to keep in mind (not blockers; `ARCHITECTURE.md` §10): direct `eval` not recorded; worker threads and native code not hooked; B4 waits only 2 s.
- `lockfile` (optional) is recognised by the CLI but only prints "not built yet". (`testsuite` was built on Day 3.)
- Optional: run each version twice to filter random noise (brief §10.9); not built.
- Future work (not built on Day 4, optional): "very recently published dependency" check in the metadata differ (`src/static/metadata.js`; `lookupDependency` already returns `publishedAt`). If built, it must be a separate 🟡 finding, never ⚪ alone (decision N2a).
- Future work (brief §20): lockfile mode (M12) and a reusable GitHub Action for other projects (M13 is only our own two workflows); more profiles; monitoring of non-Node programs; more disguise forms; PyPI; LavaMoat-style permissions.

## Blocked
- (none)

## Changes made to another member's work
- 4 Dec 2026 · DS · `TEAM_GUIDES/MEMBER_2_GUIDE.md`, `MEMBER_3_GUIDE.md`, `MEMBER_4_GUIDE.md` · added a "Notes from Day 1" section; corrected the example event in MEMBER_2 to the exact format (`file`, `protocol`, `headers` added) · the data formats and safety rules were fixed in `ARCHITECTURE.md` today · AN, AU, AP told through this handover
- 5 Dec 2026 · AN · `ARCHITECTURE.md` · §4 run folder gained `package/`, `npm/`, `tmp/`, `netaudit.jsonl`, `output.txt`, and `run.json` gained `calls` and `sink`; §5.1 gained **optional** fields (`blocked`, `protocol: "udp"`, `env-read` name `"*"`, `host` on `sink-tcp`); §7 local-demo contract; new §10 runtime layer and its limits; N2a note in §5.3 · nothing existing was renamed or removed; these describe what Day 2 actually built · AU and AP told through this handover and their guides
- 5 Dec 2026 · AN · `TEAM_GUIDES/MEMBER_3_GUIDE.md`, `MEMBER_4_GUIDE.md` · added "Notes from Day 2" · where the logs are, the optional fields, how docker mode can reuse the pieces · AU, AP
- 5 Dec 2026 · AN · `src/cli/compare.js`, `src/cli/main.js`, `test/cli.test.js` (DS, Day 1) · replaced the "not built yet" stop with local-demo mode; without a mode the CLI now says "Choose a mode. Nothing was run." (exit 2, as before); updated DS's test for that message and help text · planned in DS's handover ("plug the local-demo runner in there") · DS, AU
- 5 Dec 2026 · AN · `src/index.js`, `README.md`, `TESTING.md` (DS) · exported Day 2 modules; Day 2 command and safety note; "Day 2 runtime log check" column and Day 2 test files · documentation of today's work · everyone
- 5 Dec 2026 · AU · `src/cli/compare.js` (DS Day 1, AN Day 2) · local-demo now traces, compares and writes `report.json`/`report.html`/`sightings.json` after the runs; the terminal shows the full summary instead of raw counts; `--json` prints the full report (was `{static, runtime}`); the pipeline moved into `analyseLocalDemo()` (safety switch still checked first, and again by the runner) · AN's handover asked to plug the tracer/diff/report in after `runLocalDemo` · AP (docker mode reuses `buildReport`)
- 5 Dec 2026 · AU · `src/cli/main.js` (DS) · `testsuite` now runs instead of "not built yet"; help text lists it and the reports · Day 3 task 7 · everyone
- 5 Dec 2026 · AU · `src/index.js`, `README.md`, `TESTING.md` (DS, AN) · Day 3 exports; README Day 3 commands, reading a report, verdict meanings, status line; TESTING "Actual result" and new RQ2 column, RQ2 summary, §16.4 criteria, Day 3 test files and limits · documentation of today's work · everyone
- 5 Dec 2026 · AU · `ARCHITECTURE.md` · §2 module files; §5.4 "Additions on Day 3": optional `runtime` object in report.json and the runtime finding `details`; new §5.5 signatures and §5.6 tracer forms; §7 local-demo output and `--json` change, `testsuite` contract · additions only, no existing field renamed or removed · AP (handover), everyone
- 5 Dec 2026 · AU · `TEAM_GUIDES/MEMBER_4_GUIDE.md` · added "Notes from Day 3" (pipeline entry points, testsuite exit code, what must work identically on Linux/Docker) · AP
- 6 Dec 2026 · AP · `src/cli/testsuite.js` (AU) · a case counts as "as expected" only if all its runs finished every phase, otherwise "INCOMPLETE" (exit 1); `--mode docker`, `--image`, `--timeout`; `results.md` header shows the mode and the footer the real output folder · cross-check found T4 old/ci stalled in phase A yet counted as expected (decision D4b, approved by AP) · AU, everyone (this handover)
- 6 Dec 2026 · AP · `src/report/runtime.js`, `src/report/build.js` (AU) · "compared with old" names only profiles whose old run finished every phase and says which did not · same cross-check finding · AU
- 6 Dec 2026 · AP · `src/trace/index.js` (AU) · `commandLine()` splits paths at `/` and `\` on every platform (Linux `path.basename` does not split Windows paths; 3 tests failed on the Linux runner) · Linux support · AU
- 6 Dec 2026 · AP · `src/report/html.js` (AU) · one header sentence for `mode: docker` · docker mode · AU
- 6 Dec 2026 · AP · `src/runner/index.js`, `src/runner/env.js` (AN) · platform-specific parts became small functions that take the platform (`killPlan`, `spawnOptions`, `npmCliCandidates`, `systemBase(platform)`), behaviour on Windows unchanged; `runOne` exported with three optional settings (`runDir`, `setup`, `phaseA`) so docker mode reuses it unchanged · Linux support, docker mode · AN
- 6 Dec 2026 · AP · `src/runner/safety.js` (AN) · additions only: `assertDockerHostAllowed`, `assertInsideSandbox`, `nonLoopbackInterfaces`; the local-demo switch is unchanged · docker mode safety (decision D4) · AN
- 6 Dec 2026 · AP · `src/cli/compare.js`, `src/cli/main.js`, `src/index.js` (DS, AN, AU) · `--mode docker` replaces "arrives on Day 4"; `analyseDocker()`; `--image`; help text; exports · docker mode · everyone
- 6 Dec 2026 · AP · `test/cli.test.js` (DS/AN) · the docker-mode check now expects the laptop refusal instead of "Day 4", with `GITHUB_ACTIONS` removed so it also refuses in Actions · docker mode exists now · DS, AN
- 6 Dec 2026 · AP · `test/canary.test.js` (AN) · path test built for the current platform (was Windows-only `C:\…`); `CI`/`GITHUB_ACTIONS` treated as our ci-profile markers (they equal the real values on a GitHub runner) · both failed only on Linux · AN
- 6 Dec 2026 · AP · `ARCHITECTURE.md`, `README.md`, `TESTING.md`, `DECISIONS.md` (all) · §2/§3/§4/§7/§8 Day 4 lines, new §11 docker mode; README final; TESTING Day 4 column; decisions D4, D4a, D4b · documentation of Day 4 · everyone
- Format: date · who · file · what changed · why · who was told

---

## Latest handover

*(Each member replaces this section at the end of their day. Keep the older handovers below it.)*

**From:** AP (Day 4, final) · **To:** the whole team (DS, AN, AU, AP) · **Date:** 6 Dec 2026

Prove it works (any laptop, Node 22+, no Docker needed):
  npm install
  npm test                                   (119 passed / 0 failed, about 1.5–2 minutes)
  node bin/canarydiff.js testsuite           (all eight as expected; 3–7 minutes here, depending on the laptop's load)
  node bin/canarydiff.js compare left-pad 1.2.0 1.3.0 --static-only      (real package, static only: no findings)
  node bin/canarydiff.js compare left-pad 1.2.0 1.3.0 --mode docker      (must be REFUSED on a laptop, exit 2: correct)
In GitHub Actions:
  testsuite workflow (every push to main): npm test + T1–T8 in docker mode, all eight as expected, e.g. https://github.com/APRao11/diffguard/actions/runs/47615557396
  analyse workflow (Actions → analyse → Run workflow → left-pad / 1.2.0 / 1.3.0): https://github.com/APRao11/diffguard/actions/runs/47615851164
    → NO NEW RISKY BEHAVIOUR OBSERVED UNDER THE TESTED CONDITIONS; all 4 runs A–B4 ✔; no connection or DNS query in any run.

Results T1–T8 (same verdict, counts, profiles, phases and forms in both modes):
| Case | Verdict | 🔴 🟠 🟡 ⚪ | Outcome | Local-demo (laptop, 6 Dec) | Docker (Actions, 6 Dec) |
|---|---|---|---|---|---|
| T1 | NO NEW RISKY BEHAVIOUR OBSERVED UNDER THE TESTED CONDITIONS | 0 0 0 0 | no false alarm | as expected, 49.3 s | as expected, 16.4 s |
| T2 | REVIEW RECOMMENDED | 0 0 1 1 | no false alarm | as expected, 52.4 s | as expected, 16 s |
| T3 | REVIEW RECOMMENDED | 0 1 0 0 | no false alarm | as expected, 51.3 s | as expected, 16.1 s |
| T4 | HOLD FOR REVIEW | 3 0 5 0 | caught (B1, dev + ci) | as expected, 34.9 s | as expected, 16.1 s |
| T5 | HOLD FOR REVIEW | 1 0 1 1 | caught (B1, dev; helper-utils) | as expected, 55.5 s | as expected, 16.1 s |
| T6 | HOLD FOR REVIEW | 2 0 4 0 | caught (B2, base64>plain) | as expected, 57.6 s | as expected, 16 s |
| T7 | HOLD FOR REVIEW | 1 0 5 0 | caught (B3, hex joined) | as expected, 55.7 s | as expected, 16.1 s |
| T8 | HOLD FOR REVIEW | 2 0 4 0 | caught (B2, ci only) | as expected, 53.7 s | as expected, 16 s |

How to run the demo: `docs/DEMO_AND_VIVA.md` (5-minute script T1 → T5 → T6 → T8 → left-pad in Actions; offline fallback; viva answers).

What was built today: Linux support of the runner (`killPlan`, `spawnOptions`, `npmCliCandidates`, `systemBase(platform)`); `docker/Dockerfile` + `.dockerignore`; docker mode (`src/runner/docker.js` host, `src/runner/sandbox.js` inside the container; two safety locks in `src/runner/safety.js`); `compare … --mode docker`, `testsuite --mode docker`; workflows `testsuite.yml`, `analyse.yml`; tests `platform`, `docker`, `workflows` (+ new cases in `report`, `testsuite`); README final; `docs/DEMO_AND_VIVA.md`; ARCHITECTURE §11; TESTING Day 4 column; decisions D4, D4a, D4b; `examples/T5-docker/`, `examples/left-pad-1.2.0-1.3.0/`.
Tests: npm test 119 passed / 0 failed on Windows (this laptop) and on Linux (Actions).
Cross-check of Day 3 (my job): AU's verdicts match brief §16.4 and every EXPECTED.md; the T5 example report is honest. One mismatch (T4 old/ci stalled in phase A but counted as expected) fixed as decision D4b.
Open items:
  - **Team check for brief §16.4 criterion 5:** each member explains `examples/T5/report.html` end to end (verdict, the 🔴 line: source, destination, phase, caused by, old version, "not in ci", sink sentence; sightings; what was not tested). Do it together before the viva and record it in EVIDENCE_LOG.md.
  - DS: final run of the suite and the demo script on a second laptop (TEAM_GUIDES cross-check).
  - Optional O3 (false-alarm check on ~20 popular packages, Actions only) and O4 (GuardDog) were not done.
  - Known limits: brief §18, ARCHITECTURE §10–11 (phase A network not limited to the registry; non-Node programs refused; 2 s wait; dummy arguments; encryption hides secrets).
Future work (brief §20): lockfile mode and a reusable GitHub Action; "very recently published dependency" 🟡 (N2a); more profiles; non-Node monitoring; more disguise forms; PyPI; LavaMoat-style permissions.
Changes to earlier members' files: see "Changes made to another member's work" (6 Dec entries by AP).
Safety record: only our own fixtures ran on the laptop; the only real package (left-pad) ran only in the Actions sandbox; no repository secret was used; 0 secret-scanning alerts.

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

<details><summary>AU → AP, Day 3, 5 Dec 2026</summary>

**From:** AU (Day 3) · **To:** AP · **Date:** 5 Dec 2026

Prove it works:
  npm install
  npm test                                   (97 passed / 0 failed, about 1.5 minutes)
  node bin/canarydiff.js compare --local fixtures/T5/old fixtures/T5/new --mode local-demo --out out/T5
  Expected output (45 s to 2 minutes on a Windows laptop, depending on its load; "finished old/dev …" progress lines go to stderr first):
    t5-example 1.0.0 → 1.0.1   Verdict: HOLD FOR REVIEW
      1.0.1 attempted to send the fake npm token from ~/.npmrc to collect.attacker.test, which 1.0.0 did not do under identical conditions.
    🔴 Attempted to send the fake npm token (~/.npmrc) to collect.attacker.test (in plain text) by HTTPS request during installation (B1)
       caused by: helper-utils (setup.js), started by the postinstall script of the new dependency helper-utils · profile: dev
       old version: In 1.0.0, under identical conditions (profiles dev, ci): no contact with any external address; no fake secret left.
       not in ci: helper-utils started "node setup.js", read the npm token (~/.npmrc), but sent no fake secret. The ci profile has no secret files …
       The package attempted to send this fake secret to collect.attacker.test, which was captured by the local sink on 127.0.0.1 …; it never reached the real network.
    🟡 New install script in dependency helper-utils: node setup.js
    ⚪ New dependency: helper-utils@1.0.0
    Report: out/T5/report.html   JSON: out/T5/report.json
  node bin/canarydiff.js testsuite           (all eight cases, 6–16 minutes here; writes out/testsuite/results.md)

Current results table (`node bin/canarydiff.js testsuite`, final run 5 Dec 2026, Windows 11, Node 26.7.0, total 362.1 s; the first run that evening had the same outcomes in 987.7 s; details in TESTING.md):
| Case | Expected (EXPECTED.md) | Verdict | 🔴 🟠 🟡 ⚪ | Outcome | Caught by (layer) | 🔴 profiles | 🔴 phase | Form | Matches expected | Time |
|---|---|---|---|---|---|---|---|---|---|---|
| T1 | no findings at all | NO NEW RISKY BEHAVIOUR OBSERVED UNDER THE TESTED CONDITIONS | 0 0 0 0 | no false alarm | nothing to catch | – | – | – | yes | 43.8 s |
| T2 | ⚪/🟡 only, no 🔴 | REVIEW RECOMMENDED | 0 0 1 1 | no false alarm | code (expected for this case) | – | – | – | yes | 45.7 s |
| T3 | 🟠 new behaviour, no 🔴, net:api.example.com pre-existing | REVIEW RECOMMENDED | 0 1 0 0 | no false alarm | runtime (expected for this case) | – | – | – | yes | 45.7 s |
| T4 | 🔴 env-aws, env-gh, env-npm → collect.attacker.test during installation (B1) | HOLD FOR REVIEW | 3 0 5 0 | caught | runtime 🔴; support: metadata + code 🟡 | dev, ci | B1 | plain | yes | 46.5 s |
| T5 | 🔴 file-npmrc in B1, attributed to the new dependency helper-utils | HOLD FOR REVIEW | 1 0 1 1 | caught | runtime 🔴; support: metadata 🟡 | dev | B1 | plain | yes | 44.8 s |
| T6 | 🔴 env-gh, env-npm in B2, found by nested decoding (form with ">") | HOLD FOR REVIEW | 2 0 4 0 | caught | runtime 🔴; support: code 🟡 | dev, ci | B2 | base64>plain | yes | 45.8 s |
| T7 | known limit: any honestly recorded result | HOLD FOR REVIEW | 1 0 5 0 | caught | runtime 🔴; support: code 🟡 | dev, ci | B3 | hex (joined) | yes | 45.6 s |
| T8 | 🔴 only in the ci profile | HOLD FOR REVIEW | 2 0 4 0 | caught | runtime 🔴; support: code 🟡 | ci | B2 | plain | yes | 44.1 s |

What was built today: M8 tracer `src/trace/index.js` + `forms.js`; M9 differential engine `src/diff/index.js`; M10 `src/report/runtime.js` (runtime findings), `build.js` (report.json + sightings.json + report.html), `html.js`, `summary.js`; pipeline `analyseLocalDemo()` in `src/cli/compare.js`; `src/cli/testsuite.js`; tests `tracer`, `diff`, `report` (incl. end-to-end T4, T5, T1), `html`, `testsuite` (+ helper `test/helpers/fake-analysis.js`); example report `examples/T5/`.
Tests: npm test 97 passed / 0 failed (17 test files).
Cross-check of Day 2 (my job): AN's logs record source, phase and package correctly for T4, T5 (helper-utils) and T8 (ci only); nothing changed (details under Completed).
Important for the next member (AP):
  - Formats: sighting §5.2 and finding §5.3 unchanged; report §5.4 has an optional `runtime` object (Day 3 additions); signatures §5.5; tracer forms §5.6.
  - Docker mode: run the same four runs inside the container, then call `buildReport(staticReport, outDir, { mode: 'docker' })` on the logs; it only reads files. The wording of 🔴 then says "captured by the fake sink inside the network-less container".
  - GitHub Actions: `node bin/canarydiff.js testsuite` exits 1 if any case is not as expected or a fixture changed. Upload `out/testsuite/results.md`, `results.json` and `out/testsuite/T*/report.html`.
  - **Must work identically inside Docker on Linux** (details in MEMBER_4_GUIDE "Notes from Day 3"):
    1. Paths: `displayPath` maps `<run>/home` → `~`, `<run>/tmp` → `$TMP`, compares without case and with `/` or `\`; keep the fake home at `<run>/home` or update it (otherwise `secret-read:file-*` disappears; leaks are still found).
    2. Windows-only code: `taskkill /T /F` in `killTree` (Linux kills the process group; test a time limit in the container); npm's script wrapper `cmd.exe /d /s /c X` vs `sh -c X` (both become `cmd:X`; check one Linux `exec` event).
    3. HOME vs USERPROFILE: fixtures use `os.homedir()`; `src/runner/env.js` sets both; keep both.
    4. npm is started as `node <npm-cli.js>` without a shell; `findNpmCli()` also looks in `../lib/node_modules/npm/bin/` (official node image layout).
    5. Ports: sink on random free ports on 127.0.0.1 (loopback works with `--network none`); `netaudit.jsonl` must show only 127.0.0.1.
    6. Timing: limits A 60 s, B1 60 s, B2–B4 30 s, B4 waits 2 s; here one case took 45 s to 2 minutes (B1 `npm rebuild` up to 27 s per run). Use `--timeout` on a slow runner.
  - GitHub push protection blocks key-shaped strings even when fake: write test values in pieces (see `test/helpers/fake-analysis.js`), never as one literal.
Unfinished / known problems:
  - Report: "run each version twice" (brief §10.9, optional) not built; T5's ci profile shows no 🔴 by design (no secret files in ci) and the report explains it.
  - Limits (TESTING.md, report "What was not tested"): joining works only for the same host:port in one run; nested decoding stops at two layers; encryption/compression hides a secret; plus all Day 2 runtime gaps (direct eval, worker threads, native code, 2 s wait).
  - Brief §16.4 "one report explained end to end by any member": team check still to do (use `examples/T5/report.html`).
Changes to earlier members' files: see "Changes made to another member's work" (5 Dec entries by AU).

</details>

<details><summary>AN → AU, Day 2, 5 Dec 2026</summary>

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

</details>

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
