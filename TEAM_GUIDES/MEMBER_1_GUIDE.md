# Member 1 guide: DS, Day 1

**Your day:** Day 1, foundation and static pipeline.
**Modules:** project skeleton, data contracts, M11 command-line interface, M1 package fetcher, M2 metadata differ, M3 code scanner, test fixtures T1–T8.
**Read before your day:** brief §3, §8.2, §9, §10.1–10.3, §10.11, §16.1; `DECISIONS.md`; `TEAM_GUIDES/README.md`.

## Why your day matters most

Everyone after you builds on your skeleton, your data formats and your fixtures. If these are clear, Days 2–4 go smoothly.

## Start-of-day prompt for your VS Code agent

> Read `docs/PROJECT_BRIEF.md`, `DECISIONS.md`, `TEAM_GUIDES/README.md` and `TEAM_GUIDES/MEMBER_1_GUIDE.md`. Today is Day 1. Build everything in the Day 1 task list, in order, in JavaScript (Node 22, CommonJS), using only `acorn` and Node built-ins unless a dependency is truly needed. Never run any package code. Run tests after each step, and commit at milestones with short descriptive messages. Do not add co-author lines or tool attribution to commits.

## Tasks in order

| # | Task | Done when |
|---|---|---|
| 1 | Settle the tool name (CanaryDiff or DiffGuard) with the team; use it everywhere | Name in `README.md` and `package.json` |
| 2 | Skeleton: `package.json` (bin entry, `npm test` with Node's test runner), folders from `ARCHITECTURE.md`, `.gitignore` (`node_modules/`, `out/`) | `npm test` runs (zero tests is fine) |
| 3 | **`ARCHITECTURE.md`**: module list, folder layout, and the four data formats (event, sighting, finding, report) with one example each | Every later module can be written from this file alone |
| 4 | M1 fetcher, **local folders**: copy both folders to `out/<run>/old` and `out/<run>/new`, read `package.json` | Unit test passes |
| 5 | **Fixtures T1–T8**, each with `old/` and `new/`, a `.canarydiff-fixture` marker file and a one-line `EXPECTED.md` (from brief §16.1). Fakes only; destinations only `collect.attacker.test` / `api.example.com`. T5 uses a `file:` dependency `helper-utils` with a `postinstall` | All eight folders exist; nothing in them runs today |
| 6 | M2 metadata differ: new or changed dependencies, new or changed install scripts (including in `file:` dependencies), publisher change, provenance lost, new binary files, large size jump | `test/metadata.test.js` passes; T5 shows the new dependency and its install script |
| 7 | M3 code scanner with `acorn`: secret sources, network exits, commands, hidden code (brief §10.3); report only **new or increased** uses; label all as 🟡 hints | T1 gives nothing; T4 and T6 give hints |
| 8 | M11 CLI: `compare --local <old> <new> --static-only`, `--out`, `--json`; prints a short summary and writes `static.json` | Works on all eight fixtures |
| 9 | M1 fetcher, **published versions**: `npm pack <pkg>@<ver>` (never runs code), unpack, record integrity hash and publish time from `npm view` | `compare left-pad 1.2.0 1.3.0 --static-only` works |
| 10 | Write the handover, `TESTING.md` (expected results table for T1–T8; actual results column empty) and your `EVIDENCE_LOG.md` entry | Final push done |

**Fallback if short of time:** task 9 (published versions) can move to Day 4. Tasks 1–8 cannot.

## Your files

```
package.json  bin/  src/fetch/  src/static/  fixtures/T1…T8/
test/metadata.test.js  test/codescan.test.js  ARCHITECTURE.md  TESTING.md  README.md (first version)
```

## Commands to understand

| Command | Meaning |
|---|---|
| `npm pack <pkg>@<ver>` | Download the published tarball without running it |
| `tar -xzf <file>.tgz` | Unpack it (Windows 10+ has `tar`) |
| `npm view <pkg> time dist --json` | Publish times, integrity hash, attestations |
| `node bin/canarydiff.js compare --local fixtures/T5/old fixtures/T5/new --static-only` | Your Day 1 result |
| `npm test` | All unit tests |

## Expected output (T5, static only)

```
⚪ New dependency: helper-utils@1.0.0
🟡 New install script in dependency helper-utils: node setup.js
Package's own code: unchanged
```

## Handover to AN (write in `PROJECT_STATUS.md`)

- "Prove it works" command, plus what output to expect.
- Where the data formats are (`ARCHITECTURE.md`) and anything AN must know about the fixtures.
- What is unfinished, if anything.

## Viva: be ready to explain

- The real problem, and the **Axios case**: why comparing source code alone misses a malicious new dependency.
- Lifecycle scripts, and why `npm install` alone can run attacker code.
- Tarball vs GitHub source; transitive dependencies; provenance / trusted publishing.
- Static analysis, and why code findings are only **hints**.
- The fixtures: what each of T1–T8 tests and why "normal but tricky" cases (T2, T3) matter.
