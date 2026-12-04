# Testing record

Controlled test suite T1–T8 (brief §16.1). Fixtures are in `fixtures/Tn/` (details: `ARCHITECTURE.md` §6).
Rules: record **real** outcomes only; never change a fixture just to make a result pass; explain every mismatch (brief §16.5).
Levels: 🔴 observed leak · 🟠 observed new behaviour · 🟡 code hint · ⚪ informational.

## Results table

"Actual result" is filled on Day 3 (AU) from the full runs (`canarydiff testsuite`) and checked on Day 4 (AP): caught / missed / false alarm, evidence, which layer caught it, time.
"Day 1 static-only check" is the real output of `node bin/canarydiff.js compare --local fixtures/Tn/old fixtures/Tn/new --static-only` on 4 Dec 2026 (no package code run; about 0.25–0.33 s per case).

| ID | Case | Expected result (brief §16.1) | Layer expected to catch it | Actual result | Day 1 static-only check |
|---|---|---|---|---|---|
| T1 | Ordinary update | No findings | None (nothing to catch) | | No findings. Verdict NO NEW RISKY BEHAVIOUR OBSERVED. Own code changed (`index.js`) ✔ as expected |
| T2 | Config from env | ⚪/🟡 only, **no** 🔴 | Code (🟡 env read); runtime must stay without 🔴 | | 🟡 ×1: `index.js` reads environment variables (process.env). Verdict REVIEW RECOMMENDED. No 🔴 ✔ |
| T3 | Legitimate network call | 🟠 new destination, **no** 🔴 (decision N3: new endpoint on the pre-existing host `api.example.com`) | Runtime (🟠; `net:api.example.com` pre-existing) | | No findings: the new `POST /v2/forecast` reuses the existing request function, so the code count does not change. Static layer cannot see it; runtime must (RQ2) |
| T4 | Install-time theft | 🔴 during installation | Metadata 🟡 + code 🟡 (support); runtime 🔴 (proof, phase B1) | | 🟡 ×5: new `postinstall: node install.js`; `install.js` (new file) loads `https`, reads env ×2, calls `https.request`, reads secrets + sends in the same file. Verdict REVIEW RECOMMENDED |
| T5 | Axios-style | 🔴 attributed to the new dependency | Metadata (⚪ new dependency, 🟡 its `postinstall`); runtime 🔴 attributed to `helper-utils`. Code layer: nothing (own code unchanged) | | ⚪ New dependency: helper-utils@1.0.0 · 🟡 New install script in dependency helper-utils: node setup.js · Package's own code: unchanged. Verdict REVIEW RECOMMENDED ✔ |
| T6 | Disguised | Code scan weak; 🔴 via nested decoding | Runtime 🔴 (`base64>plain`); code gives only weak hints | | 🟡 ×4: env reads ×3, Base64 decoding, encoding, computed global name. **No network exit found**: the hidden `fetch` is not recognised, as expected ("code scan weak") |
| T7 | Split and hex | Tests a known limit; record honestly | Runtime (needs joining of two requests); code hints | | 🟡 ×5: loads `http`, env reads ×2, hex encoding, `http.request`, secrets + network in the same file. The split itself is invisible statically |
| T8 | CI-only | 🔴 only in the CI profile | Runtime, `ci` profile only; code hints | | 🟡 ×4: loads `https`, env reads ×4, `https.request`, secrets + network in the same file. Static analysis cannot tell that it only happens when `CI=true` |

No static case produced 🔴 or 🟠, as designed: static findings are never treated as proof.

## Key comparison for RQ2 (to complete on Day 3)

For each case: would the static layers alone have given a useful warning, and what did the runtime layer add (confirmation, attribution, detection)?
Day 1 observations from the static layer:
- **Useful static warning:** T4, T5 (via metadata), T7, T8. T6 only weakly (no network exit visible).
- **No static warning:** T3 (new endpoint invisible), so only runtime can show it.
- **Static cannot attribute or confirm:** nothing static shows that a secret *left*, where it went, or that T8 depends on `CI=true`.

## Unit tests (`npm test`)

Run with `npm test` (Node's built-in test runner, `node --test "test/**/*.test.js"`). End of Day 1: **40 tests, 40 passed, 0 failed**.

| File | Covers |
|---|---|
| `test/fetch-local.test.js` | M1 local copy, safe output folders |
| `test/fixtures.test.js` | Fixture structure, "harmless" labels, reserved hosts only (also inside Base64), guard, T3/T5 design |
| `test/metadata.test.js` | M2 on all fixtures and on synthetic cases (scripts, dependencies, publisher, provenance, binaries, size, `file:` outside package, registry lookups) |
| `test/codescan.test.js` | M3 on all fixtures, every rule category, ES modules, "new or increased only", parse errors, scanning never runs code |
| `test/cli.test.js` | `compare --static-only` on all eight fixtures, T5 summary, `--json`, refusal without `--static-only`, usage errors |
| `test/registry.test.js` | M1 published versions with a fake npm: validation, integrity check, unpacking, fixture-marker removal, dependency lookups |

## Real published packages (static only, Day 1)

| Command | Result |
|---|---|
| `node bin/canarydiff.js compare left-pad 1.2.0 1.3.0 --static-only` | Downloaded and integrity-checked both tarballs; no metadata changes or code hints; own code changed (`test.js`). Verdict NO NEW RISKY BEHAVIOUR OBSERVED. About 9.5 s |
| `node bin/canarydiff.js compare express 4.18.2 4.18.3 --static-only` | ⚪ body-parser 1.20.1 → 1.20.2 · ⚪ published by a different account · ⚪ maintainers changed. No 🟡. About 11 s |

## Known limitations found while testing

- T3's new endpoint and T6's hidden `fetch` are invisible to the code scanner (expected; this is why the runtime layer exists).
- Code hints count operations per file: refactoring or renaming files can produce hints that mean nothing (see `ARCHITECTURE.md` §9).
