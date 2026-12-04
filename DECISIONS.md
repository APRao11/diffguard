# Decisions

Important scope and design decisions, with reasons. Root reference: `docs/PROJECT_BRIEF.md` (v1.1).
Add a new entry whenever the plan changes. Never edit an old entry; add a new one that replaces it.

| ID | Date | Decision | Reason | Changes the brief? |
|---|---|---|---|---|
| S1 | 3 Dec 2026 | Core idea is canary-traced differential execution (brief §8); npm only; JavaScript/Node.js throughout | A real JavaScript data-flow engine is not feasible in four days; canaries give clearer source-to-destination evidence | Replaces the original `FINAL PS.txt` plan (see brief §22) |
| A | 3–4 Dec 2026 | Sandbox = **one** Docker container with `--network none`; the fake sink server runs **inside** it on `127.0.0.1` and answers DNS | Simpler and safer than a two-container private network: nothing can physically leave | Yes: simplifies brief §10.5 (sink container on a private network) |
| B | 3–4 Dec 2026 | Fake secrets look **realistic** (`AKIA…`, `ghp_…`, `npm_…`), with a lookup table mapping each value to its source id | Real malware may only steal values that look like real keys; a lookup table still gives exact source attribution | Yes: replaces the `CNRY-<source>-<random>` format in brief §10.4 |
| C | 3–4 Dec 2026 | Test fixtures only "send" to reserved test addresses (`*.test`, `example.com`, e.g. `collect.attacker.test`, `api.example.com`) | These names can never belong to a real server, so nothing can reach a real third party even by mistake | Adds detail to brief §13 |
| D | 3–4 Dec 2026 | **Local-demo mode**: on a laptop, the tool may execute only the team's own fixtures (folders with a `.canarydiff-fixture` marker), with all traffic redirected to the local sink | Lets the full demo work on Windows laptops without Docker; real third-party code still runs only in GitHub Actions | Adds a mode to brief §10.11 safety switch |
| E | 3–4 Dec 2026 | **Two-tier essentials**: tier 1 = full pipeline on our fixtures in local-demo mode (must work by end of Day 3); tier 2 = Docker sandbox + GitHub Actions for real packages (Day 4) | If tier 2 fails, the demo and evaluation still work; tier 2 then falls back to `--static-only` for real packages | Orders brief §11.1 priorities |
| W1 | 4 Dec 2026 | Four-day relay: DS (Day 1), AN (Day 2), AU (Day 3), AP (Day 4); everyone works on `main`; handover written in `PROJECT_STATUS.md` | One builder per day means no merge conflicts and a clear record of who built what | No |
| N1 | Day 1 | Tool name: *to be confirmed by DS on Day 1* (CanaryDiff or DiffGuard) | Repository is named `diffguard`; the brief uses CanaryDiff as a placeholder | Update this row on Day 1 |
