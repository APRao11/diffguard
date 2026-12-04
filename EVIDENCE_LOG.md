# Evidence log

Real, dated record of work done, for the Day 5 presentation, diary and final report.
**Rules:** real dates only; describe only what actually happened; link commits, test results, screenshots and workflow runs. Never back-date or invent entries.
Planning and development were done with AI assistance, as stated in the project brief.

| Date | Member(s) | Work actually done | Evidence (commits, files, screenshots, links) |
|---|---|---|---|
| 3 Dec 2026 | Team | Read and analysed the original problem statement (`FINAL PS.txt`); feasibility review; revised brief v1.0 → v1.1; approved decisions A–E; created GitHub repository `APRao11/diffguard` | `docs/PROJECT_BRIEF.md` (v1.1, document history) |
| 4 Dec 2026 | Team | Finalised work division, four-day relay schedule and member guides; invited collaborators; prepared planning files for the repository | `TEAM_GUIDES/`, `DECISIONS.md` |
| 4 Dec 2026 | DS | Day 1 relay. Checked setup (Git identity, Node 24.19, npm 11.17); pushed the planning files; chose the name CanaryDiff (decision N1) and recorded decisions N2–N4; built the project skeleton, `ARCHITECTURE.md` (modules M1–M13, folder layout, `out/<run>/` structure, event / sighting / finding / report formats), harmless fixtures T1–T8, M1 fetcher (local folders and published versions via `npm view` / `npm pack --ignore-scripts`, integrity checked), M2 metadata differ, M3 code scanner (acorn), CLI `compare … --static-only` with `--out` / `--json`; wrote `TESTING.md` (expected results + real Day 1 static-only results), README first version and the handover to AN. No fixture or package code was run. `npm test`: 40 passed / 0 failed. Static check on real packages: left-pad 1.2.0→1.3.0, express 4.18.2→4.18.3 | Commits: `024ff94` add project plan and team guides · `39db795` add project skeleton and architecture · `5c554b7` add test fixtures T1-T8 · `fe41756` add metadata differ · `5b1a71a` add code scanner · `a59fdf4` add static compare command · `1a9124a` add published package fetcher · final commit `add day 1 handover and testing plan` (hash in `git log`). Files: `ARCHITECTURE.md`, `TESTING.md`, `fixtures/`, `src/`, `test/` |
