# Member 3 guide: AU, Day 3

**Your day:** Day 3, evidence and report.
**Modules:** M8 canary tracer, M9 differential engine, M10 report generator (verdicts, HTML, JSON), `testsuite` command.
**Read before your day:** brief §6.3, §8.3–8.4, §10.8–10.10, §16; `ARCHITECTURE.md`; `TEAM_GUIDES/README.md`.

## Your job in one sentence

Turn Day 2's raw logs into findings: which secret left, in what disguise, to where, during which phase, and whether the old version did the same. Then prove it on all eight test cases. **By tonight the full demo must work on a laptop.**

## Start-of-day prompt for your VS Code agent

> Read `docs/PROJECT_BRIEF.md`, `DECISIONS.md`, `ARCHITECTURE.md`, `PROJECT_STATUS.md` (handover) and `TEAM_GUIDES/MEMBER_3_GUIDE.md`. Today is Day 3. First run the Day 2 "prove it works" command. Then build the Day 3 task list in order, using the existing log formats and canary lookup table. Never change a fixture just to make a test pass; record real outcomes. Test after each step, and commit at milestones. Do not add co-author lines or tool attribution to commits.

## Tasks in order

| # | Task | Done when |
|---|---|---|
| 1 | Check Day 2 works; cross-check AN's logs (source, phase, package) on T4, T5, T8 | Notes in `PROJECT_STATUS.md` |
| 2 | M8 tracer, plain + Base64/Base64URL + hex, searched in HTTP bodies, URLs, headers, socket data, DNS names, file writes, command arguments, sink logs | `test/tracer.test.js` passes per form; T4 caught |
| 3 | M9 differential engine: events → signatures (`net:host`, `cmd:curl`, `leak:env-npm→host`…); new = in new and not in old (per profile); the rest = pre-existing | `test/diff.test.js` passes; T3's old destination shows as pre-existing |
| 4 | Verdict rules + JSON report (brief §10.10): 🔴 → HOLD FOR REVIEW; 🟠/🟡 → REVIEW RECOMMENDED; otherwise NO NEW RISKY BEHAVIOUR OBSERVED UNDER THE TESTED CONDITIONS. Never "safe" | T4 and T5 JSON show HOLD FOR REVIEW; T1 shows the no-new-behaviour verdict |
| 5 | Tracer: URL-encoding, reversed, JSON-escaped, **nested** (decode Base64/hex blobs up to 2 layers and search again), DNS labels joined; try joining payloads to the same host for T7 | T6 caught; T7 result recorded honestly |
| 6 | HTML report (one self-contained file): verdict, findings by level with what / where / when / caused by / old version, metadata changes, pre-existing behaviour, coverage **and what was not tested**, advice | `report.html` opens offline and reads clearly |
| 7 | `canarydiff testsuite`: runs T1–T8 in local-demo mode, writes the results table | Table produced |
| 8 | Fill the "actual" column of `TESTING.md` (caught / missed / false alarm, which layer caught it, time) and explain every mismatch | Written |
| 9 | Handover, `EVIDENCE_LOG.md` entry (screenshot of a report), final push | Pushed |

**Fallback:** nested decoding and the T7 attempt (task 5) can be finished on Day 4 by AP. Tasks 2–4 and 6–7 cannot slip, because the demo depends on them.

## Key ideas (simple words)

- **Encoding is not encryption.** Base64, hex and URL-encoding only disguise data, so we undo them and look for the canary.
- **Nested:** if a whole JSON object is Base64-encoded, the canary's own Base64 form is *not* inside it. So we decode suspicious blobs first, then search again.
- **Differential:** if the old version already contacted `api.example.com`, the update did not introduce that, so it is listed as *pre-existing*.
- **Evidence levels:** 🔴 observed leak, 🟠 observed new behaviour, 🟡 code hint, ⚪ informational.

## Commands to understand

| Command | Meaning |
|---|---|
| `node bin/canarydiff.js compare --local fixtures/T6/old fixtures/T6/new --mode local-demo --out out/T6` | One full run |
| `node bin/canarydiff.js testsuite` | All eight cases + results table |
| `node -e "console.log(Buffer.from('text').toString('base64'))"` | Try an encoding yourself |

## Expected output (T5, terminal summary)

```
t5-example 1.0.0 → 1.0.1   Verdict: HOLD FOR REVIEW
🔴 npm token (~/.npmrc) sent by HTTP POST to collect.attacker.test during installation
   caused by: postinstall of new dependency helper-utils · old version: no external contact
🟡 New install script in dependency helper-utils
⚪ New dependency helper-utils@1.0.0
Tested: install, load, N exported functions · profiles dev + ci
```

## Notes from Day 1 (DS)

- **Formats:** sighting, finding and report formats are fixed in `ARCHITECTURE.md` §5.2–5.4. `static.json` already uses the report format (`mode: "static-only"`), so your `report.json` can start from `analyseStatic()` in `src/static/index.js` and add runtime findings, `sightings` and `preExisting`.
- **Ready-made:** `src/report/levels.js` (emoji, counts) and `src/report/verdict.js` (the three verdict rules) exist and are tested through the CLI. Reuse them.
- **Levels (decision N2):** a new dependency stays ⚪ and its install script is a separate 🟡; 🟠 is only for behaviour observed at runtime.
- **T3 (decision N3):** both versions call `api.example.com`; only the new one calls `POST /v2/forecast`. `net:api.example.com` must be listed as pre-existing; the new endpoint may be 🟠 if your signatures include method and path.
- **Ignore our own variables:** reads of `CANARYDIFF_*` variables (fixture guard, decision N4) are not package behaviour.
- **Static-only results per fixture** are already in the "Day 1 static-only check" column of `TESTING.md`.

## Notes from Day 2 (AN)

- **Logs:** `out/<run>/{old,new}-{dev,ci}/events.jsonl` and `sink.jsonl` exactly as `ARCHITECTURE.md` §5.1, plus a few **optional** extra fields (listed in §5.1 "Additions on Day 2"): `blocked: true`, `protocol: "udp"`, `env-read` name `"*"`, and `host` on `sink-tcp`. Nothing you rely on was renamed or removed.
- **Canary lookup table:** `out/<run>/canaries.json` = `{"values": {"<fake value>": "<source id>"}, "profiles": {...}}`. `file-ssh` is registered as the first line of the fake key; `env-generic` includes the password inside `DATABASE_URL`.
- **Ignore our own noise:** reads of `CANARYDIFF_FIXTURE_RUN` (decision N4) appear in every run that sends something; the first event of B1 is npm's `exec` of `cmd.exe /d /s /c "node install.js"` (attributed to the package whose script it is).
- **Where to look:** T4 → `new-*/events.jsonl` type `http`, phase B1, `t4-example`/`install.js`; T5 → phase B1, `helper-utils`/`setup.js`; T6 → `fetch` (Base64 JSON), B2; T7 → two `http` events (hex halves) in B3; T8 → only `new-ci`, B2. Facts for all eight are in `TESTING.md` ("Day 2 runtime log check").
- **HTTPS at the sink** arrives as plain HTTP (the recorder re-sends it; original port in the event). A raw TLS socket shows only the server name at the sink. Details and other gaps: `ARCHITECTURE.md` §10.
- `run.json` has `sink.ports`; `netaudit.jsonl` proves every connection went to the sink.

## Handover to AP

- The testsuite command, plus the current results table (which cases pass, and any that don't).
- Anything in the report still unfinished.
- What AP must make work identically inside Docker.

## Viva: be ready to explain

- Capability vs **observed** behaviour: the project's gap (brief §6.3).
- Each disguise form, and the limits: encryption or heavy splitting can hide a canary (T7).
- Why comparing with the old version reduces false alarms (T2, T3).
- Evidence levels and verdicts, and why "no findings" ≠ safe.
- Walk through one report end to end.
