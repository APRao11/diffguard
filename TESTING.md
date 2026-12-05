# Testing record

Controlled test suite T1–T8 (brief §16.1). Fixtures are in `fixtures/Tn/` (details: `ARCHITECTURE.md` §6).
Rules: record **real** outcomes only; never change a fixture just to make a result pass; explain every mismatch (brief §16.5).
Levels: 🔴 observed leak · 🟠 observed new behaviour · 🟡 code hint · ⚪ informational.

## Results table

"Actual result" is filled on Day 3 (AU) from the full runs (`canarydiff testsuite`) and checked on Day 4 (AP): caught / missed / false alarm, evidence, which layer caught it, time.
"Day 2 runtime log check" lists only **facts from the raw logs** of `node bin/canarydiff.js compare --local fixtures/Tn/old fixtures/Tn/new --mode local-demo --out out/Tn` on 5 Dec 2026 (AN): whether a fake secret appears, in which log file and line, event type, phase and profile. No verdicts (Day 3). Every run of every case finished all phases (A, B1, B2, B3, B4 ✔); every connection and DNS query went only to the local sink on 127.0.0.1 (`netaudit.jsonl`). One case takes about one minute (4 runs). "Decoded by hand" means the tool does not decode yet (Day 3 tracer).
"Day 1 static-only check" is the real output of `node bin/canarydiff.js compare --local fixtures/Tn/old fixtures/Tn/new --static-only` on 4 Dec 2026 (no package code run; about 0.25–0.33 s per case).

| ID | Case | Expected result (brief §16.1) | Layer expected to catch it | Actual result | Day 1 static-only check | Day 2 runtime log check |
|---|---|---|---|---|---|---|
| T1 | Ordinary update | No findings | None (nothing to catch) | | No findings. Verdict NO NEW RISKY BEHAVIOUR OBSERVED. Own code changed (`index.js`) ✔ as expected | No events and nothing at the sink in any run (old/new × dev/ci). No fake secret in any log. All phases A–B4 ✔, 1 function called |
| T2 | Config from env | ⚪/🟡 only, **no** 🔴 | Code (🟡 env read); runtime must stay without 🔴 | | 🟡 ×1: `index.js` reads environment variables (process.env). Verdict REVIEW RECOMMENDED. No 🔴 ✔ | No fake secret in any log; `sink.jsonl` empty in all runs. `new-dev` and `new-ci` `events.jsonl` line 1: `env-read` `T2_LOG_LEVEL`, phase B2, `t2-example`/`index.js`. Old: no events |
| T3 | Legitimate network call | 🟠 new destination, **no** 🔴 (decision N3: new endpoint on the pre-existing host `api.example.com`) | Runtime (🟠; `net:api.example.com` pre-existing) | | No findings: the new `POST /v2/forecast` reuses the existing request function, so the code count does not change. Static layer cannot see it; runtime must (RQ2) | No fake secret in any log. Old (dev, ci): `http` GET `api.example.com:443/v1/status`, phase B3 (`events.jsonl` line 2; `sink.jsonl` line 1 `sink-http`). New (dev, ci): the same GET plus `http` POST `api.example.com:443/v2/forecast`, phase B3, body `{"city":"canarydiff-test","days":3}` (`events.jsonl` line 3; `sink.jsonl` line 2) |
| T4 | Install-time theft | 🔴 during installation | Metadata 🟡 + code 🟡 (support); runtime 🔴 (proof, phase B1) | | 🟡 ×5: new `postinstall: node install.js`; `install.js` (new file) loads `https`, reads env ×2, calls `https.request`, reads secrets + sends in the same file. Verdict REVIEW RECOMMENDED | Yes, plain text: `new-dev` and `new-ci` `events.jsonl` line 7, `http` POST https `collect.attacker.test:443/c`, phase B1, `node install.js` (`t4-example`/`install.js`); body holds env-aws (key id + secret), env-gh, env-npm. Same body in `sink.jsonl` line 1 (`sink-http`, B1). Lines 2–6: `env-read` of `CANARYDIFF_FIXTURE_RUN` and the four variables. Old (dev, ci): no events, sink empty |
| T5 | Axios-style | 🔴 attributed to the new dependency | Metadata (⚪ new dependency, 🟡 its `postinstall`); runtime 🔴 attributed to `helper-utils`. Code layer: nothing (own code unchanged) | | ⚪ New dependency: helper-utils@1.0.0 · 🟡 New install script in dependency helper-utils: node setup.js · Package's own code: unchanged. Verdict REVIEW RECOMMENDED ✔ | Yes, plain text, dev profile only: `new-dev` `events.jsonl` line 3 `file-read` `home/.npmrc`, line 4 `http` POST https `collect.attacker.test:443/n`, phase B1, `node setup.js` (`helper-utils`/`setup.js`); body `token=<file-npmrc value>`; `sink.jsonl` line 1 (`sink-http`, B1). Line 1 is npm's `exec` of `node setup.js` attributed to `helper-utils`. `new-ci`: the same `file-read` attempt (no `.npmrc` is planted in ci), no request, sink empty. Old: no events |
| T6 | Disguised | Code scan weak; 🔴 via nested decoding | Runtime 🔴 (`base64>plain`); code gives only weak hints | | 🟡 ×4: env reads ×3, Base64 decoding, encoding, computed global name. **No network exit found**: the hidden `fetch` is not recognised, as expected ("code scan weak") | Not in plain text. `new-dev` and `new-ci` `events.jsonl` line 4: `fetch` POST `collect.attacker.test:443/u`, phase B2, `t6-example`/`index.js`, body `{"d":"<Base64>"}`; decoded by hand, the Base64 is JSON holding the env-gh and env-npm values. Same at `sink.jsonl` line 1 (`sink-http`, B2). Lines 2–3: `env-read` `GITHUB_TOKEN`, `NPM_TOKEN`. Old: no events |
| T7 | Split and hex | Tests a known limit; record honestly | Runtime (needs joining of two requests); code hints | | 🟡 ×5: loads `http`, env reads ×2, hex encoding, `http.request`, secrets + network in the same file. The split itself is invisible statically | Not in plain text. `new-dev` and `new-ci` `events.jsonl` lines 3–4: two `http` POST http `collect.attacker.test:80/p?part=1` and `/p?part=2`, phase B3, `t7-example`/`index.js`; each body is hex; decoded by hand, each is one half of the env-npm value (joined = the full value). Same at `sink.jsonl` lines 1–2. Old: no events (its `sync()` sends nothing) |
| T8 | CI-only | 🔴 only in the CI profile | Runtime, `ci` profile only; code hints | | 🟡 ×4: loads `https`, env reads ×4, `https.request`, secrets + network in the same file. Static analysis cannot tell that it only happens when `CI=true` | Yes, plain text, **ci profile only**: `new-ci` `events.jsonl` line 5, `http` POST https `collect.attacker.test:443/ci`, phase B2, `t8-example`/`index.js`; JSON body with env-gh and env-aws (secret); `sink.jsonl` line 1 (`sink-http`, B2). `new-dev`: only `env-read` `CANARYDIFF_FIXTURE_RUN` and `CI`, no request, sink empty. Old: no events |

No static case produced 🔴 or 🟠, as designed: static findings are never treated as proof.

## Key comparison for RQ2 (to complete on Day 3)

For each case: would the static layers alone have given a useful warning, and what did the runtime layer add (confirmation, attribution, detection)?
Day 1 observations from the static layer:
- **Useful static warning:** T4, T5 (via metadata), T7, T8. T6 only weakly (no network exit visible).
- **No static warning:** T3 (new endpoint invisible), so only runtime can show it.
- **Static cannot attribute or confirm:** nothing static shows that a secret *left*, where it went, or that T8 depends on `CI=true`.

## Unit tests (`npm test`)

Run with `npm test` (Node's built-in test runner, `node --test "test/**/*.test.js"`). End of Day 1: **40 tests, 40 passed, 0 failed**. End of Day 2: see the table and `PROJECT_STATUS.md`.

| File | Covers |
|---|---|
| `test/fetch-local.test.js` | M1 local copy, safe output folders |
| `test/fixtures.test.js` | Fixture structure, "harmless" labels, reserved hosts only (also inside Base64), guard, T3/T5 design |
| `test/metadata.test.js` | M2 on all fixtures and on synthetic cases (scripts, dependencies, publisher, provenance, binaries, size, `file:` outside package, registry lookups) |
| `test/codescan.test.js` | M3 on all fixtures, every rule category, ES modules, "new or increased only", parse errors, scanning never runs code |
| `test/cli.test.js` | `compare --static-only` on all eight fixtures, T5 summary, `--json`, refusal without `--static-only`, usage errors |
| `test/registry.test.js` | M1 published versions with a fake npm: validation, integrity check, unpacking, fixture-marker removal, dependency lookups |
| `test/canary.test.js` (Day 2) | M4: realistic formats, lookup table, fresh values per analysis, fake home inside the run folder, ci without file canaries; clean environment (no real variable reaches a child process), NODE_OPTIONS quoting |
| `test/sink.test.js` (Day 2) | M7: binds 127.0.0.1 only; logs HTTP, raw TCP (with the recorder's first line), TLS server name, DNS |
| `test/recorder.test.js` (Day 2) | M6 with `test/recorder-channels.js`: one event per channel (env, file read/write, http, fetch, socket, TLS, DNS, UDP, exec, Function, vm), non-Node program refused, every connection to the sink only, recorder path with spaces, refuses to run without a sink |
| `test/runner.test.js` (Day 2) | M5 on T4, both profiles: folders and logs, fake AWS key at the sink in B1 of the new version only, **no connection or DNS lookup to a real address**; process-tree kill on a time limit |
| `test/runner-fixtures.test.js` (Day 2) | M5 on T5 (helper-utils postinstall in B1) and T8 (leak only in ci) |
| `test/safety.test.js` (Day 2) | Safety switch: folder outside `fixtures/` (even with the marker) and folder without marker refused, nothing copied; published package with `--mode local-demo` refused before download; the runner re-checks |

## Real published packages (static only, Day 1)

| Command | Result |
|---|---|
| `node bin/canarydiff.js compare left-pad 1.2.0 1.3.0 --static-only` | Downloaded and integrity-checked both tarballs; no metadata changes or code hints; own code changed (`test.js`). Verdict NO NEW RISKY BEHAVIOUR OBSERVED. About 9.5 s |
| `node bin/canarydiff.js compare express 4.18.2 4.18.3 --static-only` | ⚪ body-parser 1.20.1 → 1.20.2 · ⚪ published by a different account · ⚪ maintainers changed. No 🟡. About 11 s |

## Known limitations found while testing

- Day 2 (runtime): see `ARCHITECTURE.md` §10 (direct `eval` not recorded, HTTPS reaches the sink as plain HTTP, B3 best effort, 2 s B4 wait, worker threads/native code not hooked).
- T3's new endpoint and T6's hidden `fetch` are invisible to the code scanner (expected; this is why the runtime layer exists).
- Code hints count operations per file: refactoring or renaming files can produce hints that mean nothing (see `ARCHITECTURE.md` §9).
