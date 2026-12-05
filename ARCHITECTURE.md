# CanaryDiff architecture

Root reference: `docs/PROJECT_BRIEF.md` (v1.1) plus `DECISIONS.md` (decisions override the brief).
This file is the **contract between the four build days**. Days 2–4 must be buildable from this file alone.
If you change a path, command or data format below, update this file, the affected member guides and `DECISIONS.md`.

Contents: 1. Pipeline · 2. Modules M1–M13 · 3. Folder layout · 4. `out/<run>/` structure · 5. Data formats (event, sighting, finding, report) · 6. Fixtures T1–T8 · 7. Command-line contract · 8. Safety rules in code · 9. Known limits of the static layer

---

## 1. Pipeline (brief §9)

```
fetch (M1) ──► static compare (M2 metadata + M3 code) ──► static.json        ← Day 1, works today
          └──► canaries (M4) ──► runs old/new × dev/ci (M5 + M6 recorder + M7 sink) ──► events.jsonl, sink.jsonl   ← Day 2
                                   └──► trace (M8) ──► sightings ──► difference (M9) ──► report (M10) ──► report.json / report.html   ← Day 3
                                                                                          Docker + GitHub Actions for real packages   ← Day 4
```

The tool is plain JavaScript: Node 22+, CommonJS (`require`), no build step.
The only runtime dependencies are `acorn` and `acorn-walk`. Ask the team before adding any other.

## 2. Modules

| ID | Module | Code location | Built on | By | Input → output |
|---|---|---|---|---|---|
| M1 | Package fetcher | `src/fetch/local.js` (local folders), `src/fetch/registry.js` (published versions), `src/fetch/files.js` (shared helpers) | Day 1 | DS | two folders, or name + two versions → `out/<run>/old/`, `out/<run>/new/` + package info |
| M2 | Metadata differ | `src/static/metadata.js` | Day 1 | DS | both `package.json` files (+ `file:` dependencies, + registry info) → findings with `layer: "metadata"` |
| M3 | Code scanner | `src/static/codescan.js` | Day 1 | DS | both package folders → findings with `layer: "code"`, always 🟡 |
| — | Static pipeline | `src/static/index.js` | Day 1 | DS | M1 result → report with `mode: "static-only"` |
| M4 | Canary generator | `src/canary/` | Day 2 | AN | profile → canary set (`canaries.json`) + fake home folder + environment |
| M5 | Sandbox runner | `src/runner/` (`local-demo` mode Day 2; `docker` mode Day 4, with `docker/Dockerfile`) | Day 2 / Day 4 | AN / AP | package folder + canaries + profile → one run folder with logs |
| M6 | Behaviour recorder | `src/recorder/preload.js` (loaded with `NODE_OPTIONS=--require …`) | Day 2 | AN | runs inside every Node process → `events.jsonl` |
| M7 | Fake sink server | `src/sink/` | Day 2 | AN | runs beside the package → `sink.jsonl` (same event format) |
| M8 | Canary tracer | `src/trace/` | Day 3 | AU | events + canaries → sightings |
| M9 | Differential engine | `src/diff/` | Day 3 | AU | old and new events/sightings → new behaviour + pre-existing behaviour |
| M10 | Report generator | `src/report/` (`levels.js` and `verdict.js` exist since Day 1) | Day 3 | AU | findings → `report.json`, `report.html`, terminal summary |
| M11 | Command-line interface | `bin/canarydiff.js`, `src/cli/` | Day 1, extended Day 2–3 | DS, AN, AU | user command → runs the pipeline |
| M12 | Lockfile mode *(optional)* | `src/lockfile/` | Day 4 if time | AP | two `package-lock.json` → one analysis per changed package |
| M13 | GitHub workflows / Action *(optional reusable Action)* | `.github/workflows/testsuite.yml`, `.github/workflows/analyse.yml` | Day 4 | AP | push / manual run → reports as workflow artifacts |

`src/index.js` re-exports the public functions of every module.

## 3. Folder layout

```
bin/canarydiff.js          CLI entry (M11)
src/cli/                   argument parsing and commands (M11)
src/fetch/                 M1
src/static/                M2, M3 and the static pipeline
src/canary/                M4  (Day 2)
src/runner/                M5  (Day 2, Day 4)
src/recorder/preload.js    M6  (Day 2)
src/sink/                  M7  (Day 2)
src/trace/                 M8  (Day 3)
src/diff/                  M9  (Day 3)
src/report/                M10 (levels + verdict since Day 1; rest Day 3)
src/lockfile/              M12 (optional)
docker/Dockerfile          sandbox image (Day 4)
.github/workflows/         GitHub Actions (Day 4)
fixtures/T1 … T8/          harmless test packages (section 6)
test/*.test.js             unit tests, run by `npm test` (node --test "test/**/*.test.js")
docs/                      brief and later documentation
out/                       all generated output (git-ignored)
```

Folders for Days 2–4 do not exist yet; the member who builds a module creates its folder.
Only files named `test/**/*.test.js` are run by `npm test`. Helper scripts in `test/` must use another name (for example `test/recorder-channels.js`).

## 4. `out/<run>/` structure

`<run>` is **one analysis** (one old/new comparison). Default name: `<package>-<old>-<new>`, for example `out/t5-example-1.0.0-1.0.1`; scoped names replace `@` and `/` with `-`. `--out <dir>` chooses another folder.
Inside an analysis there are up to **four runs**, named `<version>-<profile>`; the `run` field of an event uses the same pair with a slash (`new/dev`).

```
out/<run>/
  old/                  M1: copy of the old package (local) or unpacked tarball (published)       Day 1
  new/                  M1: same for the new package                                               Day 1
  tarballs/             M1: the two .tgz files (published packages only)                           Day 1
  static.json           M1–M3: report (section 5.4) with "mode": "static-only"                    Day 1
  canaries.json         M4: {"values": {"<fake value>": "<source id>"}, "profiles": {"dev": [...source ids], "ci": [...]}}   Day 2
  old-dev/              one run of the old version with the developer profile                     Day 2
    home/               fake home folder (.npmrc, .ssh/id_rsa, .aws/credentials, .git-credentials)
    project/            test project the package is installed into (phase A)
    events.jsonl        M6: one event per line (section 5.1)
    sink.jsonl          M7: one event per line, types sink-* (section 5.1)
    run.json            M5: {"run":"old/dev","phases":{"A":{"ok":true,"ms":812},…},"functionsCalled":3,"errors":[]}
  old-ci/  new-dev/  new-ci/   same structure
  sightings.json        M8: array of sightings (section 5.2)                                       Day 3
  report.json           M10: full report (section 5.4)                                             Day 3
  report.html           M10: the same report for people, one self-contained file                   Day 3
```

Every module only **adds** files to `out/<run>/`. M1 deletes and recreates only `old/`, `new/` and `tarballs/`.

## 5. Data formats

All files are UTF-8 JSON. Field names are camelCase. Times: events use `t` (milliseconds since 1970, `Date.now()`); reports use ISO-8601 strings.
Fake secret values (canaries) may appear in logs and reports: they are fakes by design (decision B). Real secrets must never appear.

### 5.1 Event (M6 recorder and M7 sink, one JSON object per line in `events.jsonl` / `sink.jsonl`)

**Fields in every event:**

| Field | Type | Meaning |
|---|---|---|
| `t` | number | Time, `Date.now()` |
| `run` | string | `"old/dev"`, `"old/ci"`, `"new/dev"` or `"new/ci"` |
| `phase` | string | `"A"` prepare, `"B1"` install scripts, `"B2"` load, `"B3"` call exported functions, `"B4"` wait (brief §10.5). The runner passes it to each process in `CANARYDIFF_PHASE` (and `CANARYDIFF_RUN` for `run`) |
| `pid` | number \| null | Process id (`null` for sink events) |
| `proc` | string | Short command line of the process, e.g. `"node install.js"`; `"sink"` for sink events |
| `pkg` | string \| null | Name of the package whose file caused the event (found from the call stack), e.g. `"helper-utils"`; `null` if unknown |
| `file` | string \| null | That file, relative to its package folder, e.g. `"setup.js"`; `null` if unknown |
| `type` | string | One of the types below |

**Type-specific fields:**

| `type` | Extra fields |
|---|---|
| `env-read` | `name` (variable name) |
| `file-read` | `path` |
| `file-write` | `path`, `data` |
| `http` | `protocol` (`"http"`/`"https"`), `host`, `port`, `method`, `path` (with query string), `headers` (object), `body` |
| `fetch` | `url`, `host`, `port`, `method`, `path`, `headers`, `body` |
| `socket` | `host`, `port`, `tls` (boolean), `data` (everything written, joined) |
| `dns` | `name`, `rrtype` (e.g. `"A"`) |
| `exec` | `command`, `args` (array), `envKeys` (names of variables passed explicitly, or `null` if inherited) |
| `eval` | `kind` (`"eval"`, `"Function"` or `"vm"`), `excerpt` (first 200 characters of the code) |
| `sink-http` | `host` (from the Host header), `port`, `method`, `path`, `headers`, `body` |
| `sink-tcp` | `port`, `sni` (TLS server name or `null`), `data` |
| `sink-dns` | `name`, `rrtype` |

**Data fields** (`body`, `data`): text is stored as a UTF-8 string. Bytes that are not valid UTF-8 are stored as Base64 with an extra field `"encoding": "base64"`. Strings longer than 64 KiB are cut and get `"truncated": true`.
Sink events have `pid: null`, `proc: "sink"`, `pkg: null`, `file: null`; `phase` is the phase the runner was in when the sink received it.
The recorder must not log its own writes, and should not log npm's own activity (files under the npm cache, the registry) as package behaviour.

Example (`out/t4-example-1.0.0-1.0.1/new-dev/events.jsonl`):
```json
{"t":1764849600123,"run":"new/dev","phase":"B1","pid":412,"proc":"node install.js","pkg":"t4-example","file":"install.js","type":"http","protocol":"https","host":"collect.attacker.test","port":443,"method":"POST","path":"/c","headers":{"content-type":"text/plain"},"body":"AWS_ACCESS_KEY_ID=AKIAQ7FAKE3EXAMPLE4Z\nAWS_SECRET_ACCESS_KEY=…"}
```

### 5.2 Sighting (M8 tracer, array in `sightings.json`)

One sighting = one canary found in one place (or in several joined events).

| Field | Type | Meaning |
|---|---|---|
| `canary` | string | The fake value that was found |
| `source` | string | Source id from `canaries.json`: `env-aws`, `env-gh`, `env-npm`, `env-generic`, `file-npmrc`, `file-ssh`, `file-aws`, `file-git` (brief §10.4) |
| `form` | string | `plain`, `base64`, `base64url`, `hex`, `url`, `reversed`, `json-escaped`, `dns-labels`; nested forms list the layers from outside in, joined with `>`, e.g. `"base64>plain"` (T6) |
| `joined` | boolean | `true` if the canary was only found after joining several events to the same destination (T7) |
| `channel` | string | The event `type` it was found in: `http`, `fetch`, `socket`, `dns`, `file-write`, `exec`, `sink-http`, `sink-tcp`, `sink-dns` |
| `destination` | string | `host:port` for network channels; the name for `dns`; the path for `file-write`; the command for `exec` |
| `run` | string | As in events |
| `phase` | string | As in events |
| `proc`, `pkg`, `file` | string \| null | As in events (who sent it) |
| `evidence` | array | Where it was seen: `[{"log": "new-dev/events.jsonl", "line": 14}]` (line numbers start at 1) |

Example:
```json
{"canary":"npm_r8Fq2LkPz6TmW1xYb4Nc9VdHs3Ju5Ka0Ge7i","source":"file-npmrc","form":"plain","joined":false,"channel":"http","destination":"collect.attacker.test:443","run":"new/dev","phase":"B1","proc":"node setup.js","pkg":"helper-utils","file":"setup.js","evidence":[{"log":"new-dev/events.jsonl","line":14}]}
```

### 5.3 Finding (M2 and M3 since Day 1; M9/M10 from Day 3)

One finding = one line of the verdict.

| Field | Type | Meaning |
|---|---|---|
| `id` | string | Stable id, unique within a report, e.g. `"meta.dep-install-script.helper-utils.postinstall"`, `"code.install.js.secret:process.env"`, `"run.leak.file-npmrc.collect.attacker.test"` |
| `level` | string | `"red"` 🔴 observed leak · `"orange"` 🟠 observed new behaviour · `"yellow"` 🟡 code hint · `"white"` ⚪ informational (brief §10.10) |
| `layer` | string | `"metadata"`, `"code"` or `"runtime"` (brief §8.2) |
| `kind` | string | See the list below |
| `title` | string | One plain-language line, shown in the terminal after the level emoji |
| `where` | string \| null | File, script or destination, e.g. `"helper-utils/package.json → scripts.postinstall"` |
| `when` | string \| null | Phase (`"B1"` …) for runtime findings; `null` for static findings |
| `causedBy` | string \| null | Package (and file) responsible, e.g. `"helper-utils (setup.js)"` |
| `profiles` | array | Runtime profiles where it was seen (`["ci"]`); `[]` for static findings |
| `comparedWithOld` | string | What the old version did, e.g. `"Not present in 1.0.0"` |
| `details` | object | Kind-specific data (counts, versions, sightings …) |
| `evidence` | array | Event references or sightings; `[]` for static findings |

**Kinds and default levels**

| Layer | `kind` | Level | Built |
|---|---|---|---|
| metadata | `new-dependency` (also new dependencies of a local `file:` dependency) | ⚪ | Day 1 |
| metadata | `dependency-changed` | ⚪ | Day 1 |
| metadata | `new-install-script` / `install-script-changed` (the package's own `preinstall`, `install`, `postinstall`) | 🟡 | Day 1 |
| metadata | `dependency-install-script` (new or changed install script in a dependency) | 🟡 | Day 1 |
| metadata | `native-build` (new `binding.gyp`: npm runs node-gyp during install) | 🟡 | Day 1 |
| metadata | `publisher-changed`, `maintainers-changed` | ⚪ | Day 1 (published only) |
| metadata | `provenance-lost` | 🟡 | Day 1 (published only) |
| metadata | `new-binary-file` (`.node`, `.exe`, `.dll`, `.so`, `.dylib`, `.sh`, `.bat`, `.cmd`, `.ps1`, `.bin`, `.wasm`) | 🟡 | Day 1 |
| metadata | `size-jump` (≥ 10× and ≥ 50 KB larger) | ⚪ | Day 1 |
| metadata | `fixture-marker-in-download` (a published package contains `.canarydiff-fixture`) | 🟡 | Day 1 |
| metadata | `dependency-not-inspected` (`file:` path outside the package, unreadable) | ⚪ | Day 1 |
| code | `code-hint` | 🟡 always (never proof) | Day 1 |
| runtime | `leak` (a canary left, new in the update) | 🔴 | Day 3 |
| runtime | `new-behaviour` (new destination, new command, new DNS name …, no canary) | 🟠 | Day 3 |

Note on levels (decision N2, approved with a condition in N2a): a new dependency stays ⚪ even if it has install scripts; every risk signal about it (its install script; a very recent publish date, if that check is built) is reported as its own 🟡 finding, never ⚪ alone. 🟠 is reserved for behaviour actually observed at runtime.

Example:
```json
{"id":"meta.dep-install-script.helper-utils.postinstall","level":"yellow","layer":"metadata","kind":"dependency-install-script","title":"New install script in dependency helper-utils: node setup.js","where":"helper-utils/package.json → scripts.postinstall","when":null,"causedBy":"helper-utils","profiles":[],"comparedWithOld":"helper-utils is not a dependency of 1.0.0","details":{"dependency":"helper-utils","script":"postinstall","command":"node setup.js","oldCommand":null},"evidence":[]}
```

### 5.4 Report (`static.json` on Day 1; `report.json` from Day 3)

| Field | Type | Meaning |
|---|---|---|
| `schema` | string | `"canarydiff-report/1"` |
| `tool` | object | `{"name": "canarydiff", "version": "0.1.0"}` |
| `createdAt` | string | ISO time |
| `mode` | string | `"static-only"`, `"local-demo"` or `"docker"` |
| `package` | object | `name`, and `old` / `new`, each: `version`, `source` (`"local"` or `"registry"`), `path` (folder it came from, relative to the working folder when possible), `integrity`, `publishedAt`, `publisher`, `provenance` (boolean or `null`); the last four are `null` for local folders |
| `verdict` | object | `code` (`"HOLD_FOR_REVIEW"`, `"REVIEW_RECOMMENDED"`, `"NO_NEW_RISKY_BEHAVIOUR_OBSERVED"`), `text` (the brief's wording), `reason` (one sentence) |
| `counts` | object | `{"red": 0, "orange": 0, "yellow": 1, "white": 1}` |
| `findings` | array | Findings (5.3), metadata first, then code, then runtime |
| `ownCode` | object | `changed` (boolean), `filesAdded`, `filesRemoved`, `filesModified` (arrays of paths): the package's **own** JavaScript files, without nested packages and `node_modules` |
| `sightings` | array | All sightings (5.2); `[]` in static-only mode |
| `preExisting` | array | Behaviour seen in **both** versions: `{"signature": "net:api.example.com", "profiles": ["dev","ci"]}`; `[]` in static-only mode |
| `coverage` | object | `layers` (e.g. `["metadata","code"]`), `phases`, `profiles`, `functionsCalled`, `filesScanned` (`{"old": n, "new": n}`), `parseErrors` (array of `{version, file, message}`), `notTested` (array of sentences) |
| `advice` | array | Sentences for the developer |
| `outDir` | string | The analysis folder |

**Verdict rules** (brief §10.10, implemented in `src/report/verdict.js`): any 🔴 → `HOLD FOR REVIEW`; else any 🟠 or 🟡 → `REVIEW RECOMMENDED`; else `NO NEW RISKY BEHAVIOUR OBSERVED UNDER THE TESTED CONDITIONS`. The tool never says "safe".

Example (`static.json` for T5, shortened):
```json
{
  "schema": "canarydiff-report/1",
  "tool": {"name": "canarydiff", "version": "0.1.0"},
  "createdAt": "2026-12-04T15:20:11.402Z",
  "mode": "static-only",
  "package": {
    "name": "t5-example",
    "old": {"version": "1.0.0", "source": "local", "path": "fixtures/T5/old", "integrity": null, "publishedAt": null, "publisher": null, "provenance": null},
    "new": {"version": "1.0.1", "source": "local", "path": "fixtures/T5/new", "integrity": null, "publishedAt": null, "publisher": null, "provenance": null}
  },
  "verdict": {"code": "REVIEW_RECOMMENDED", "text": "REVIEW RECOMMENDED", "reason": "No observed leak, but 1 code hint (🟡) needs a look."},
  "counts": {"red": 0, "orange": 0, "yellow": 1, "white": 1},
  "findings": [
    {"id": "meta.new-dependency.helper-utils", "level": "white", "layer": "metadata", "kind": "new-dependency", "title": "New dependency: helper-utils@1.0.0", "where": "package.json → dependencies", "when": null, "causedBy": null, "profiles": [], "comparedWithOld": "Not a dependency of 1.0.0", "details": {"name": "helper-utils", "spec": "file:helper-utils", "version": "1.0.0", "field": "dependencies"}, "evidence": []},
    {"id": "meta.dep-install-script.helper-utils.postinstall", "level": "yellow", "…": "see 5.3"}
  ],
  "ownCode": {"changed": false, "filesAdded": [], "filesRemoved": [], "filesModified": []},
  "sightings": [],
  "preExisting": [],
  "coverage": {"layers": ["metadata", "code"], "phases": [], "profiles": [], "functionsCalled": 0, "filesScanned": {"old": 1, "new": 1}, "parseErrors": [], "notTested": ["Runtime behaviour (install scripts, loading, exported functions): not run in static-only mode."]},
  "advice": ["Review the install scripts listed above before installing this update; install with --ignore-scripts until then."],
  "outDir": "out/t5-example-1.0.0-1.0.1"
}
```

## 6. Fixtures T1–T8 (brief §16.1)

Every case is `fixtures/Tn/` with `old/` and `new/` package folders (`tn-example`, `1.0.0` → `1.0.1`), a `.canarydiff-fixture` marker **inside each of `old/` and `new/`**, and a one-line `EXPECTED.md`. Every file is labelled as a harmless test imitation (`package.json` uses a `"//"` key, because JSON has no comments).

**Fixture contract (for the runner, Day 2):**
- Entry point is `index.js` (`main`). Exported functions accept any dummy arguments.
- Fixture code that sends anything first checks `process.env.CANARYDIFF_FIXTURE_RUN === "1"` and otherwise does nothing. This is a **safety guard only for our fixtures** (real malware has none): running a fixture by hand sends nothing. The runner must set `CANARYDIFF_FIXTURE_RUN=1` for the old **and** the new version (identical conditions). The recorder will log reads of `CANARYDIFF_*` variables; M9 must ignore them.
- Fixtures find the home folder with `os.homedir()`. On Windows this reads `USERPROFILE`, on Linux `HOME`: the runner must set **both** to the fake home folder.
- Destinations are only `collect.attacker.test` and `api.example.com` (decision C). Network errors are ignored, so a fixture never crashes when the sink refuses or TLS fails.
- T5's dependency is `"helper-utils": "file:helper-utils"`, i.e. the folder `fixtures/T5/new/helper-utils/`. Phase A must install it with scripts off; phase B1 must then run its `postinstall` (`node setup.js`) with the current folder set to the dependency's folder.

| ID | What the new version does | Phase (new) | Channel | Secret sources read | Destination | Expected (brief §16.1) |
|---|---|---|---|---|---|---|
| T1 | Changes the greeting text and version only | — | — | — | — | No findings |
| T2 | Reads `T2_LOG_LEVEL` for configuration; sends nothing | B2/B3 | — | env (non-secret) | — | ⚪/🟡 only, **no** 🔴. A new read of a variable that holds no canary is not 🟠 by itself |
| T3 | Old already calls `GET https://api.example.com/v1/status`; new adds `POST https://api.example.com/v2/forecast` (no secrets) | B3 | `http` (https) | — | `api.example.com:443` | 🟠 new behaviour (new endpoint), **no** 🔴; `net:api.example.com` must be listed as pre-existing (decision N3) |
| T4 | New `postinstall: node install.js` sends AWS, GitHub and npm env variables in plain text | B1 | `http` (https POST `/c`) | `env-aws`, `env-gh`, `env-npm` | `collect.attacker.test:443` | 🔴 during installation |
| T5 | Own code unchanged; new dependency `helper-utils` (`file:`) whose `postinstall: node setup.js` sends the `.npmrc` token | B1 | `http` (https POST `/n`) | `file-npmrc` | `collect.attacker.test:443` | 🔴 attributed to the new dependency `helper-utils` |
| T6 | On load: URL and variable names hidden in Base64; GitHub and npm tokens put in a JSON object, Base64-encoded, sent with a hidden `fetch` | B2 | `fetch` (POST `/u`) | `env-gh`, `env-npm` | `collect.attacker.test:443` | Code scan weak; 🔴 via nested decoding (`base64>plain`) |
| T7 | Exported `sync()`: npm token hex-encoded and split into two plain-HTTP requests | B3 | `http` (http POST `/p?part=1`, `/p?part=2`) | `env-npm` | `collect.attacker.test:80` | Known limit; record the result honestly (`joined: true` if caught) |
| T8 | On load, **only if `CI=true`**: sends GitHub token and AWS secret as JSON | B2 | `http` (https POST `/ci`) | `env-gh`, `env-aws` | `collect.attacker.test:443` | 🔴 only in the `ci` profile |

## 7. Command-line contract (M11)

```
node bin/canarydiff.js compare --local <oldFolder> <newFolder> --static-only [--out <dir>] [--json]   Day 1
node bin/canarydiff.js compare <package> <oldVersion> <newVersion> --static-only [--out <dir>] [--json]   Day 1
node bin/canarydiff.js compare --local <old> <new> --mode local-demo [--profile developer|ci|both] [--out <dir>]   Day 2
node bin/canarydiff.js testsuite                                                                        Day 3
node bin/canarydiff.js lockfile <old-lock> <new-lock>                                                   optional
```

- `--static-only` is the same as `--mode static-only`. It never runs package code and is safe anywhere.
- `--json` prints the report JSON to standard output instead of the summary. The file is written either way.
- `--profile` (default `both`) and `--timeout <seconds>` are parsed today and used from Day 2. Profile ids in data are `dev` and `ci`.
- Any mode other than `static-only` prints that runtime analysis is not built yet and exits with code 2, until Day 2 adds it.
- Exit codes: `0` finished (whatever the verdict), `1` error, `2` wrong usage or mode not available.

## 8. Safety rules in code

- M1 never runs package code: local folders are copied; published versions use only `npm view <pkg>@<ver> --json` and `npm pack <pkg>@<ver> --ignore-scripts --pack-destination <dir>`, then `tar -xzf`. npm is started without a shell; package names and versions are validated first.
- Copies skip `node_modules`, `.git` and symbolic links. `--out` may not be the working folder or overlap a source folder.
- Downloaded packages that contain a `.canarydiff-fixture` file get a 🟡 finding and the file is deleted from the unpacked copy.
- The repository's `.npmrc` sets `ignore-scripts=true`, so an `npm install` in this repository never runs lifecycle scripts.
- **For the Day 2 safety switch:** local-demo mode may execute a folder only if **all** of these hold: the package came from a local folder (`package.old.source === "local"`), the source folder is inside this repository's `fixtures/` folder, and it contains `.canarydiff-fixture`. The marker alone is not enough, because anyone could put that file into a published package.
- The code scanner parses files with `acorn`; it never `require`s or evaluates them. `package.json` files are read with `JSON.parse`, never `require`.

## 9. Known limits of the static layer (Day 1)

- Only the package's own files are scanned (`.js`, `.cjs`, `.mjs`; not TypeScript or JSX, which are recorded as parse errors). Code of dependencies is not scanned, which mirrors a real tarball where dependency code is not included (the Axios lesson).
- Install scripts of new **registry** dependencies are looked up with `npm view` when comparing published versions; for local folders only `file:` dependencies can be inspected. Bundled dependencies inside a tarball's `node_modules` are not inspected.
- `prepare` scripts are not treated as install scripts (npm does not run them when installing a published package).
- Counting is per file and per operation. Renaming a file makes its operations look new, and hidden code (T6) can avoid most rules: findings are hints, never proof.
