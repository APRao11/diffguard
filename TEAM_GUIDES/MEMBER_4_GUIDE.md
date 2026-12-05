# Member 4 guide: AP, Day 4

**Your day:** Day 4, sandbox, release and demo readiness.
**Modules:** M5 runner in **docker mode**, `docker/Dockerfile`, GitHub Actions workflows (F14), final validation, demo and viva material.
**Read before your day:** brief §10.5, §13, §16.4, §18, §19, §21; `DECISIONS.md` (A, D); `ARCHITECTURE.md`; `TEAM_GUIDES/README.md`.
**Also (repository owner, before Day 1):** add collaborators and push the planning files; see the end of this guide.

## Your job in one sentence

Make the tool safe for **real** third-party packages by running them only in a sealed container in GitHub Actions, then make sure everything works, is documented, and is ready to demonstrate.

## Start-of-day prompt for your VS Code agent

> Read `docs/PROJECT_BRIEF.md`, `DECISIONS.md`, `ARCHITECTURE.md`, `PROJECT_STATUS.md` (handover), `TESTING.md` and `TEAM_GUIDES/MEMBER_4_GUIDE.md`. Today is Day 4. First run the Day 3 testsuite command. Then build the Day 4 task list in order. The sandbox must use one container with `--network none`, a non-root user and resource limits; the sink runs inside it on 127.0.0.1. Never run third-party package code on this laptop. Never give workflows repository secrets. Test after each step, and commit at milestones. Do not add co-author lines or tool attribution to commits.

## Tasks in order

| # | Task | Done when |
|---|---|---|
| 1 | Run the Day 3 testsuite; cross-check AU's verdicts against brief §16.4 | Mismatches listed in `PROJECT_STATUS.md` |
| 2 | `docker/Dockerfile`: Node 22, the tool, recorder and sink inside; non-root user for package code | Builds in GitHub Actions |
| 3 | Runner **docker mode**: phase A with network (`npm install --ignore-scripts`, registry only); then a fresh container with `--network none`, `--cap-drop ALL`, memory/CPU/process limits, time limits; sink on `127.0.0.1` answers DNS; same phases and canaries as local-demo. Safety switch: real packages allowed only inside this image | T4 in Actions gives the same leak as locally |
| 4 | `.github/workflows/testsuite.yml`: runs T1–T8 in docker mode on each push to `main`; uploads reports | Green run |
| 5 | `.github/workflows/analyse.yml`: manual workflow, inputs package / old / new; uploads `report.html` + `report.json`; **no repository secrets** | One real published update analysed; run link in `EVIDENCE_LOG.md` |
| 6 | Final validation: full suite in both modes; fix bugs (any file; tell its builder); complete `TESTING.md` | Results final and honest |
| 7 | `README.md` final (what it is, setup, commands, safety); example reports in `examples/` | A new person can run it from the README |
| 8 | `docs/DEMO_AND_VIVA.md`: 5-minute demo script (T1 clean → T5 Axios-style → T6 disguised → T8 CI-only → real package in Actions) and likely viva questions with answers | Whole team has read it |
| 9 | Optional, only if 1–8 are done: O3 (false-alarm check on popular packages), O4 (GuardDog comparison) | Recorded in `TESTING.md` |
| 10 | Handover/final status, `EVIDENCE_LOG.md` entry, final push | Pushed |

**Fallback:** if Docker or Actions fails by midday, stop and document it in `DECISIONS.md`. The demo then uses local-demo mode for fixtures and `--static-only` for real packages. Spend the afternoon on tasks 6–8.

## Notes from Day 1 (DS)

- Published versions already work in static mode: `node bin/canarydiff.js compare <pkg> <old> <new> --static-only`. It uses only `npm view` and `npm pack --ignore-scripts`, checks the tarball's integrity, and unpacks it to `out/<run>/old|new` (`src/fetch/registry.js`). `analyse.yml` can use this as the fallback when the sandbox is not available.
- The repository's `.npmrc` sets `ignore-scripts=true` and `.gitattributes` keeps LF line endings (good for `Dockerfile` and shell scripts).
- Docker mode must set `CANARYDIFF_FIXTURE_RUN=1` for fixtures (decision N4) and both `HOME` and `USERPROFILE` to the fake home.
- `npm test` = `node --test "test/**/*.test.js"`; Day 1 ended with 40/40 passing.

## Notes from Day 2 (AN)

- Docker mode should reuse local-demo's pieces unchanged: `src/canary`, `src/sink` (bind 127.0.0.1 inside the container), `src/recorder/preload.js` (it already diverts every connection and DNS lookup to the sink and refuses non-Node programs), `src/runner/env.js` (clean environment; on Linux it sets `HOME`, `TMPDIR`, `PATH=<node dir>:/usr/bin:/bin`) and `src/runner/harness.js` (B2–B4).
- The safety switch is `src/runner/safety.js`: `compare <pkg> <old> <new> --mode local-demo` is refused today with "only runs in the Day 4 sandbox". Docker mode must allow published packages **only inside the image**.
- `--mode docker` currently prints "arrives on Day 4" in `src/cli/compare.js`.
- One fixture in local-demo mode takes about a minute on Windows (npm is slow to start); `npm test` takes about 1.5 minutes because it runs T4, T5 and T8 for real.
- `src/runner/index.js` kills the process tree with `taskkill /T /F` on Windows and the process group on Linux (spawned `detached`).

## Notes from Day 3 (AU)

- **Whole pipeline in one call:** `analyseLocalDemo(oldDir, newDir, {outDir, profiles, timeout})` in `src/cli/compare.js` = copy → static.json → runs → tracer (`src/trace`) → differential engine (`src/diff`) → `buildReport()` (`src/report/build.js`) → `report.json`, `report.html`, `sightings.json`. For docker mode, run the same runs inside the container, then call `buildReport(staticReport, outDir, { mode: 'docker' })`: it only reads the log files, so it works on logs copied out of the container. `mode: 'docker'` changes the 🔴 wording to "captured by the fake sink inside the network-less container".
- **Testsuite:** `node bin/canarydiff.js testsuite` runs T1–T8 (45 s to 2 minutes per case on a Windows laptop, depending on its load; B1 `npm rebuild` alone took up to 27 s there). It exits **1** if a case is not as expected or a fixture changed, so it can fail a GitHub Actions job. Upload `out/testsuite/results.md`, `results.json` and `out/testsuite/T*/report.html` as artifacts. `--only T4,T5` runs a subset.
- **Must behave identically on Linux / in Docker (please check each one):**
  - Paths: the tracer shows run-folder paths as `~/…` (fake home), `$TMP/…`, `project/…`, comparing without case and with `/` or `\` (`displayPath` in `src/trace/index.js`). It assumes the fake home is `<run>/home`; if the container uses another home folder, update `displayPath`, or `secret-read:file-*` signatures (and "read, not seen leaving") disappear. Leaks are still found.
  - Commands: npm starts install scripts with `cmd.exe /d /s /c "node x.js"` on Windows and `sh -c "node x.js"` on Linux; `commandLine()` turns both into `cmd:node x.js`. Check one T4 `exec` event on Linux to be sure the recorder logs `command: "/bin/sh"` (or `sh`), `args: ["-c", …]`.
  - Process kill: `taskkill` is Windows-only (`killTree` in `src/runner/index.js`); on Linux it kills the process group. Test a time limit inside the container.
  - HOME vs USERPROFILE: fixtures use `os.homedir()` (Linux reads `HOME`, Windows `USERPROFILE`); `src/runner/env.js` sets both. Keep it that way.
  - npm: started as `node <npm-cli.js>` without a shell (`findNpmCli()` looks next to Node, then `../lib/node_modules/npm/bin/npm-cli.js`, which is the layout of the official `node` image).
  - Ports: the sink uses random free ports on 127.0.0.1; `--network none` keeps the loopback interface, so this should work unchanged. `netaudit.jsonl` must still show only 127.0.0.1 (the report says so in `runtime.network`).
  - Timing: limits A 60 s, B1 60 s, B2–B4 30 s, B4 waits 2 s. A slow CI runner may need `--timeout`.
- **Expected results today (Windows, local-demo):** see `TESTING.md` and `out/testsuite/results.md`; all eight cases are as expected, and T7 is caught by joining.

## Key ideas (simple words)

- **Container:** a throwaway mini-Linux computer. `--network none` means it has no network at all except its own loopback, so nothing can physically leave.
- **Why GitHub Actions:** Linux machines with Docker that are wiped after each job. Team laptops are Windows and must never run unknown code.
- **Phase A vs B:** dependencies are downloaded with scripts disabled while the network is on; then the network is cut, and only then may package code run.
- **Identical conditions:** same image, canaries, phases and timing for old and new.

## Commands to understand

| Command | Meaning |
|---|---|
| `docker run --rm --network none --user node --memory 512m --pids-limit 256 --cap-drop ALL …` | The sandbox settings (runs in Actions, not on your laptop) |
| GitHub → **Actions** → *analyse* → **Run workflow** | Analyse a real update in the cloud |
| `node bin/canarydiff.js testsuite` | Local check of all eight cases |

## Viva: be ready to explain

- How the sandbox is kept safe: no network, non-root, limits, fresh container, fake secrets only, no repository secrets, safety switch.
- Why unknown code never runs on laptops.
- What is implemented vs future work (brief §20), and the limitations (brief §18).
- The demo flow, and how to answer "can it catch every malicious update?" (No, and why.)

## Before Day 1: repository owner tasks

1. Add DS, AN and AU as collaborators (repository → **Settings** → **Collaborators** → **Add people**).
2. Download `PROJECT_BRIEF.md` from the team's planning space and add it as `docs/PROJECT_BRIEF.md`.
3. Push the planning files (this guide folder, `DECISIONS.md`, `PROJECT_STATUS.md`, `EVIDENCE_LOG.md`) as the first commit: `add project plan and team guides`.
