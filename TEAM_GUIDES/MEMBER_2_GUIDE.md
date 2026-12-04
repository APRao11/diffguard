# Member 2 guide: AN, Day 2

**Your day:** Day 2, runtime capture.
**Modules:** M4 canary generator, M6 behaviour recorder, M7 fake sink server, M5 runner in **local-demo mode**, safety switch, test profiles.
**Read before your day:** brief §8.1, §10.4–10.7, §13, §18 (limitations 2, 6, 7); `DECISIONS.md` (A, B, C, D); `ARCHITECTURE.md`; `TEAM_GUIDES/README.md`.

## Your job in one sentence

Plant fake secrets, run the old and new versions of our own fixtures safely on a laptop, and record **every** way data tries to leave.

## Start-of-day prompt for your VS Code agent

> Read `docs/PROJECT_BRIEF.md`, `DECISIONS.md`, `ARCHITECTURE.md`, `PROJECT_STATUS.md` (handover) and `TEAM_GUIDES/MEMBER_2_GUIDE.md`. Today is Day 2. First run the Day 1 "prove it works" command. Then build the Day 2 task list in order, following the data formats in `ARCHITECTURE.md` exactly. Local-demo mode may only run folders containing `.canarydiff-fixture`, and must redirect all traffic to the local sink. Test after each step, and commit at milestones. Do not add co-author lines or tool attribution to commits.

## Tasks in order

| # | Task | Done when |
|---|---|---|
| 1 | Check Day 1 works (handover command); note any problem in `PROJECT_STATUS.md` | Static run OK |
| 2 | M4 canaries: fresh set per analysis; **realistic-looking** fakes (`AKIA…`, `ghp_…`, `npm_…`) plus a lookup table value → source id; fake home folder (`.npmrc`, `.ssh/id_rsa`, `.aws/credentials`, `.git-credentials`); profiles `developer` and `ci` (brief §10.4) | `test/canary.test.js` passes; two analyses give different values |
| 3 | M7 sink: HTTP and raw TCP on a few ports, answers every DNS name, logs to `sink.jsonl`, replies harmlessly | A test request appears in `sink.jsonl` |
| 4 | M6 recorder (`--require` preload): HTTP/HTTPS (body captured before encryption), `fetch`, sockets, DNS lookups, commands started, file writes; then env reads, file reads, `eval`. Tag every event with run, phase, process and package. Do not log its own writes; filter npm's own activity | `test/recorder-channels.js` (harmless) gives one event per channel |
| 5 | Local-demo redirect: every destination goes to the local sink; nothing reaches the real network | T4: request in `sink.jsonl`; real network untouched |
| 6 | M5 runner, local-demo mode: phase A (prepare test project, scripts **off**) → B1 run install scripts → B2 load → B3 call exported functions with dummy arguments → B4 short wait; time limit per phase; same canaries and steps for old and new; runs dev and ci profiles | `out/<run>/{old,new}-{dev,ci}/events.jsonl` + `sink.jsonl` exist |
| 7 | Safety switch: refuse to execute any folder without the `.canarydiff-fixture` marker unless inside the sandbox image (Day 4) | `test/safety.test.js` passes |
| 8 | CLI: `compare --local <old> <new> --mode local-demo` runs static + runtime and saves the logs | Works on T1–T8 |
| 9 | Handover, `EVIDENCE_LOG.md` entry, final push | Pushed |

**Fallback:** if a channel is hard to hook, record it as a limitation in `ARCHITECTURE.md` and move on. If `npm rebuild` doesn't run a `file:` dependency's install script, run each package's lifecycle scripts directly in dependency order.

## Key ideas (simple words)

- **Canary:** a fake secret with a unique value. If that exact value turns up outside, we know exactly which source it came from.
- **Preload recorder:** Node lets us load our script before the package's code. It wraps built-in functions so each call is logged first. `fetch` is wrapped separately (it doesn't use `http`), and `module.syncBuiltinESMExports()` makes `import`-style packages see the wrapped versions.
- **Sink:** the only "server" the package can reach. It records everything, and replies so the package keeps running and reveals more.
- Programs that aren't Node (e.g. `curl` in a shell script) bypass the recorder, but the command itself is recorded, and their traffic can't leave.

## Commands to understand

| Command | Meaning |
|---|---|
| `node bin/canarydiff.js compare --local fixtures/T4/old fixtures/T4/new --mode local-demo --out out/T4` | Your Day 2 result |
| `$env:NODE_OPTIONS="--require ./src/recorder/preload.js"` (PowerShell) | How the recorder is loaded into Node |
| `npm rebuild --foreground-scripts` | Runs install scripts of installed packages |
| `Get-Content out\T4\new-dev\events.jsonl` | Read the event log |

## Expected output (one event, `out/T4/new-dev/events.jsonl`)

```
{"t":1764849600123,"run":"new/dev","phase":"B1","pid":412,"proc":"node install.js","pkg":"t4-example","file":"install.js","type":"http","protocol":"https","host":"collect.attacker.test","port":443,"method":"POST","path":"/c","headers":{"content-type":"text/plain"},"body":"AWS_ACCESS_KEY_ID=AKIA…"}
```
The old version's log for the same phase has no such event. That is what AU will turn into a finding.
The exact event fields for every type (and for `sink.jsonl`) are in `ARCHITECTURE.md` §5.1.

## Notes from Day 1 (DS)

- **Fixture guard (decision N4):** fixture code sends nothing unless `CANARYDIFF_FIXTURE_RUN=1`. The runner must set it for the old **and** the new version. Reads of `CANARYDIFF_*` variables will appear in the logs; they are ours, not the package's.
- **Fake home folder:** fixtures use `os.homedir()`. On Windows that reads `USERPROFILE`, on Linux `HOME`, so set **both** to the fake home.
- **T5:** `helper-utils` is a `file:` dependency in `fixtures/T5/new/helper-utils/`; its `postinstall` is `node setup.js` and must run with the dependency's folder as current folder.
- **Safety switch (task 7):** the marker alone is not enough, because anyone could put it into a published package. Allow execution only if the package came from a local folder (`source: "local"`), the source folder is inside this repository's `fixtures/`, **and** it contains `.canarydiff-fixture` (`ARCHITECTURE.md` §8). Downloaded packages already have any marker removed.
- **CLI:** `src/cli/main.js` already parses `--mode`, `--profile` and `--timeout`. Today any mode other than `static-only` stops in `src/cli/compare.js`; replace that stop with your `local-demo` runner. Run folders: `out/<run>/{old,new}-{dev,ci}/` with `events.jsonl` and `sink.jsonl` in **each** run folder (`ARCHITECTURE.md` §4).
- **Tests:** `npm test` runs only `test/**/*.test.js`. So `test/recorder-channels.js` is not run automatically, which is what you want for a script that makes real calls.

## Handover to AU

- "Prove it works" command, and which log lines show the T4 and T5 leaks.
- Canary lookup table location and format.
- Known gaps (channels not yet captured, flaky timing).

## Viva: be ready to explain

- Honeytokens/canaries, and why one unique value per source gives **source-to-destination evidence without a data-flow engine**.
- Why the fakes look realistic (decision B).
- How HTTPS content is captured (before encryption, inside Node).
- The phases, and why the install phase matters.
- Why two profiles (T8: CI-only theft), and what still isn't covered (dates, specific machines).
- What the recorder cannot see, and why local-demo mode only runs our own fixtures.
