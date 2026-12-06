# CanaryDiff: 5-minute demo and viva answers

For: every team member (DS, AN, AU, AP). Each of us must be able to give this demo and explain `examples/T5/report.html` end to end.

## Before the demo (10 minutes earlier)

1. `git pull`, then `npm install` and `npm test` (about 1.5 min; must end with `fail 0`).
2. Pre-run the four cases, so the demo does not wait for npm (one case takes 30 s to 2 min on a laptop):
   ```
   node bin/canarydiff.js testsuite --only T1,T5,T6,T8
   ```
   This writes `out/testsuite/T1/report.html` … `T8/report.html`. Open them in browser tabs, in that order.
3. In a fifth tab, open the latest green **analyse** run on GitHub (Actions → analyse), for example the left-pad run linked in `EVIDENCE_LOG.md`. Download its artifact `canarydiff-report` and open `report.html` in a sixth tab.
4. Keep a terminal open in the repository folder.

## The 5-minute script

| Time | Show | Say / point at |
|---|---|---|
| 0:00–0:30 | Nothing; just talk | Pitch: "Attackers hijack popular packages and publish updates that steal secrets. Most tools say what an update *could* do. We run the old and new version under identical conditions with fake secrets that carry unique markers, and show whether the new version actually sent one out, which one, where to, and in what disguise." |
| 0:30–1:00 | Terminal: `node bin/canarydiff.js compare --local fixtures/T1/old fixtures/T1/new --static-only` (instant), then the **T1** report tab | T1 = ordinary update (text changed). Verdict **NO NEW RISKY BEHAVIOUR OBSERVED UNDER THE TESTED CONDITIONS**, 0 findings. Point at "What was not tested": we never say "safe". |
| 1:00–2:15 | **T5** report tab (Axios-style) | Own code unchanged; a new dependency `helper-utils` was added. Verdict **HOLD FOR REVIEW**. Point at the 🔴 line: *which* secret (fake npm token from `~/.npmrc`), *where to* (`collect.attacker.test`), *when* (B1, installation), *who* ("helper-utils (setup.js), started by the postinstall script of the new dependency"), *old version*: "no contact with any external address". Then the sentence "captured by the local sink on 127.0.0.1 … never reached the real network". Then "not in ci": the ci profile has no secret files, so nothing to steal. Static layer alone: only 🟡 "new install script in dependency". |
| 2:15–3:00 | **T6** report tab (disguised) | The secret was Base64 inside JSON, sent by a hidden `fetch`. Form **`base64>plain`** = we decoded two layers. Code scan only gave weak 🟡 hints and saw no network call at all: the runtime layer is what caught it. |
| 3:00–3:40 | **T8** report tab (CI-only) | 🔴 only in profile **ci**. Point at "not in dev": the package read the variable `CI` but sent nothing, because it only attacks on CI machines. That is why we run two profiles. |
| 3:40–4:40 | GitHub tab: the **analyse** run, then its `report.html` | Real published update (left-pad 1.2.0 → 1.3.0), run only in GitHub Actions. Show the green steps: "Validate the inputs", "Build the sandbox image", "Analyse the update in the Docker sandbox". Say: phase A downloads with install scripts off; then each of 4 runs gets a fresh container with **no network**, non-root, no capabilities, limits; the fake server is inside the container. Result: no new risky behaviour observed, and not a single connection in any run. Mention: the **testsuite** workflow runs all eight cases in this sandbox on every push (all as expected). |
| 4:40–5:00 | `TESTING.md` results table | 8 of 8 as expected in both modes; T7 (split + hex) caught by joining, but we say honestly that it is a known limit. "It cannot catch everything: see the limitations." |

## Fallback demo if the internet fails (local only)

Everything except the GitHub step works offline:
- Use the pre-run reports from `out/testsuite/` (step 2 above). If they are missing: `node bin/canarydiff.js compare --local fixtures/T5/old fixtures/T5/new --mode local-demo --out out/T5` (30 s–2 min) and open `out/T5/report.html`.
- Instead of the live GitHub run, open the saved copies: `examples/T5-docker/report.html` (T5 in the Docker sandbox in Actions) and `examples/left-pad-1.2.0-1.3.0/report.html` (the real update). Say clearly that these were produced earlier in GitHub Actions (links in `EVIDENCE_LOG.md`).
- A real published package on the laptop: **only** `node bin/canarydiff.js compare left-pad 1.2.0 1.3.0 --static-only` (needs the internet for the download). Never run a real package in local-demo mode; the tool refuses anyway.

## Likely viva questions and short honest answers

| Question | Answer |
|---|---|
| Can it catch every malicious update? | **No.** It only sees what runs during the test: install, load, calling exported functions with dummy arguments, a 2-second wait. Code that waits for a date, a production server or a user action is missed; encrypted or heavily split secrets can be missed; a package could detect the sandbox and stay quiet. That is why a clean result says "under the tested conditions", never "safe". |
| How is it different from Socket or GuardDog? | They mainly report what code *could* do (patterns, capabilities). We show an actual fake secret leaving, its source and destination, and that the old version did not do it. |
| Sandboxing is not new (OpenSSF Package Analysis). What is yours? | Tagged fake secrets give source-to-destination evidence, and the old-versus-new comparison removes behaviour the developer already accepted. |
| How is the sandbox kept safe? | Real packages run only in GitHub Actions throwaway machines. Phase A downloads with install scripts off. Then each run gets a fresh container: `--network none`, non-root user, all capabilities dropped, no new privileges, memory/CPU/process limits, read-only file system, time limit. Inside, our program refuses to start if it is not our image, runs as root, or sees any network interface except loopback. No repository secrets, read-only token, inputs validated. |
| Why never run packages on the laptops? | A laptop has real secrets (SSH keys, tokens, browser sessions) and real network access. One mistake would leak them. On laptops we only run `--static-only` and our own harmless fixtures, with all traffic sent to a fake server. |
| Did you run real malware? | No. T4–T8 are harmless imitations we wrote; they send fake secrets to reserved test addresses (`*.test`, `example.com`). The only real package we ran was left-pad, a well-known library, and only in the sandbox. |
| What if the attacker encrypts the secret? | We would likely miss the secret (stated limitation). The new contact with an unknown address would still show as 🟠 new behaviour. |
| Why compare with the old version? | Many packages legitimately use the network or read settings. T3 shows it: the host `api.example.com` was already used by the old version, so only the new endpoint is reported (🟠), not a false 🔴. |
| What do the levels mean? | 🔴 a fake secret was seen leaving (proof under test conditions) · 🟠 new behaviour seen while running · 🟡 a code hint, never proof · ⚪ information. Verdicts: any 🔴 → HOLD FOR REVIEW; any 🟠/🟡 → REVIEW RECOMMENDED; else NO NEW RISKY BEHAVIOUR OBSERVED UNDER THE TESTED CONDITIONS. |
| How did you evaluate it? | Eight controlled cases (two normal, one tricky-normal network case, five attack imitations): all eight as expected on a laptop and in the Docker sandbox, no false alarm. Plus one real update analysed. No accuracy percentages: the set is small and synthetic. |
| Why is T7 "a known limit" if it was caught? | It was caught only because both halves went to the same host in order. Split across two hosts, shuffled or padded, it would be missed. We report that honestly. |
| Why did T5 show no 🔴 in the CI profile? | The CI profile has no secret files in the home folder (like a real CI machine), so `~/.npmrc` had nothing to steal. The report explains this instead of calling it a miss. |
| What went wrong on Day 4? | Three real problems: (1) on a busy laptop one `npm install` stalled, and the testsuite still said "as expected"; we fixed the check so unfinished runs count as incomplete. (2) Some tests were Windows-only and failed on Linux; fixed. (3) Node 22's npm 10 could not install T5's nested local dependency; the sandbox now uses npm 11, like our laptops. |
| What is future work? | Lockfile mode and a reusable GitHub Action; more profiles (dates, OS names); monitoring non-Node programs; more disguise forms (compression, XOR); a "very recently published dependency" warning; PyPI; pairing with LavaMoat-style permissions (brief §20). |
| Why no machine learning? | Research shows ML on version features struggles to separate malicious from normal updates; we also lacked data and time. Rule-based evidence is explainable. |

## Who explains what (suggestion)

DS: static layer and fixtures · AN: canaries, recorder, fake server, local-demo safety · AU: tracer, old-vs-new comparison, report · AP: Docker sandbox, GitHub Actions, real package. **Everyone**: the T5 report end to end (brief §16.4, last criterion).
