# CanaryDiff architecture

Root reference: `docs/PROJECT_BRIEF.md` (v1.1) plus `DECISIONS.md` (decisions override the brief).
This file is the **contract between the four build days**. Days 2–4 must be buildable from this file alone.
If you change a path, command or data format below, update this file, the affected member guides and `DECISIONS.md`.

Contents: 1. Pipeline · 2. Modules M1–M13 · 3. Folder layout · 4. `out/<run>/` structure · 5. Data formats (event, sighting, finding, report; 5.5 signatures, 5.6 tracer forms) · 6. Fixtures T1–T8 · 7. Command-line contract · 8. Safety rules in code · 9. Known limits of the static layer · 10. Runtime layer (Day 2): how it works and its limits · 11. Docker mode and GitHub Actions (Day 4)

---

## 1. Pipeline (brief §9)

```
fetch (M1) ──► static compare (M2 metadata + M3 code) ──► static.json        ← Day 1, works today
          └──► canaries (M4) ──► runs old/new × dev/ci (M5 + M6 recorder + M7 sink) ──► events.jsonl, sink.jsonl   ← Day 2
                                   └──► trace (M8) ──► sightings ──► difference (M9) ──► report (M10) ──► report.json / report.html   ← Day 3
                                                                                          Docker + GitHub Actions for real packages   ← Day 4 (section 11)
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
| M5 | Sandbox runner | `src/runner/` (`local-demo` mode Day 2; `docker` mode Day 4: `docker.js` on the host, `sandbox.js` inside the container, `docker/Dockerfile`) | Day 2 / Day 4 | AN / AP | package folder + canaries + profile → one run folder with logs |
| M6 | Behaviour recorder | `src/recorder/preload.js` (loaded with `NODE_OPTIONS=--require …`) | Day 2 | AN | runs inside every Node process → `events.jsonl` |
| M7 | Fake sink server | `src/sink/` | Day 2 | AN | runs beside the package → `sink.jsonl` (same event format) |
| M8 | Canary tracer | `src/trace/index.js`, `src/trace/forms.js` | Day 3 | AU | events + canaries → sightings (§5.6) |
| M9 | Differential engine | `src/diff/index.js` (signatures §5.5) | Day 3 | AU | old and new events/sightings → new behaviour + pre-existing behaviour |
| M10 | Report generator | `src/report/`: `levels.js`, `verdict.js` (Day 1), `runtime.js` (runtime findings), `build.js` (report.json), `html.js`, `summary.js` (terminal) | Day 3 | AU | findings → `report.json`, `report.html`, terminal summary |
| M11 | Command-line interface | `bin/canarydiff.js`, `src/cli/` | Day 1, extended Day 2–3 | DS, AN, AU | user command → runs the pipeline |
| M12 | Lockfile mode *(optional)* | `src/lockfile/` | Day 4 if time | AP | two `package-lock.json` → one analysis per changed package |
| M13 | GitHub workflows (built Day 4; a reusable Action for other projects was not built) | `.github/workflows/testsuite.yml`, `.github/workflows/analyse.yml` | Day 4 | AP | push / manual run → reports as workflow artifacts |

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

All folders above exist except `src/lockfile/` (M12, optional, not built). Day 4 added `.dockerignore` (only `bin/`, `src/` and the package files go into the image).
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
    home/               fake home folder (.npmrc, .ssh/id_rsa, .aws/credentials, .git-credentials; ci profile: empty, brief §10.4)
    package/            copy of out/<run>/old (the package the test project installs)              (added Day 2)
    project/            test project the package is installed into (phase A); depends on "file:../package"
    npm/                npm cache, user config (npm/npmrc, empty), global config, prefix — never the real ones   (added Day 2)
    tmp/                TEMP / TMP of every process in this run                                     (added Day 2)
    events.jsonl        M6: one event per line (section 5.1)
    sink.jsonl          M7: one event per line, types sink-* (section 5.1)
    netaudit.jsonl      M6: every connection / DNS query that actually left a process (all go to the sink on 127.0.0.1)   (added Day 2)
    output.txt          M5: stdout/stderr of every phase, for debugging                             (added Day 2)
    run.json            M5: {"run":"old/dev","phases":{"A":{"ok":true,"ms":812},…},"functionsCalled":3,"calls":[{"name":"add","outcome":"ok"}],"errors":[],"sink":{"host":"127.0.0.1","ports":{"http":…,"tcp":…,"dns":…}}}
  old-ci/  new-dev/  new-ci/   same structure
  sightings.json        M8: array of sightings (section 5.2)                                       Day 3
  report.json           M10: full report (section 5.4)                                             Day 3
  report.html           M10: the same report for people, one self-contained file                   Day 3
  prep-old/  prep-new/  docker mode only: phase A of each version (package/, project/ with node_modules, prepare.json {ok, ms, code, timedOut}, output.txt)   Day 4
  docker.log            docker mode only: every `docker run` command line and the containers' own output   Day 4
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

**Additions on Day 2 (AN). All are optional extra fields; every field above is unchanged.**
- `blocked: true` on an `exec` or `socket` event: the recorder stopped it (a non-Node program, a UDP packet, a named pipe). The event still shows what was attempted.
- `socket` events for UDP have `protocol: "udp"` (TCP socket events have no `protocol` field) and are always `blocked`.
- `env-read` with `name: "*"`: the code listed all variables (for example `JSON.stringify(process.env)`). Identical reads (same name, package, file, phase) are logged once per process.
- `sink-tcp` has an extra `host`: the original destination (from the recorder's first line for plain sockets, or the TLS server name), or `null`. For TLS connections `data` is `""`: the sink cannot decrypt; the content is in the recorder's `socket` event.
- `exec` events from npm starting an install script have `pkg` = the package whose script it is (npm's `npm_package_name`) and `file: "package.json"`.
- Events caused by CanaryDiff itself (the B2–B4 harness, Node's module loader, npm's own files) are not logged. Reads of `CANARYDIFF_FIXTURE_RUN` by fixtures **are** logged (decision N4); M9 must ignore `CANARYDIFF_*` names.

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

**Additions on Day 3 (AU). Optional extra fields only; every field above is unchanged.**
- `report.json` in `local-demo` (and later `docker`) mode has an extra object `runtime`: `runs` (per run: `run`, `phases`, `functionsCalled`, `calls`, `errors`, `events`, `sinkEntries`, `connections`, `connectionsOutsideSink` from `netaudit.jsonl`), `gone` (signatures only the old version showed, `{signature, profiles}`), `secretSources` (source id → plain-language name), `network` (one sentence: did everything go to the sink?).
- Runtime findings (`layer: "runtime"`): `kind: "leak"` (🔴) has `details` = `source`, `sourceLabel`, `shortLabel`, `target`, `forms`, `joined`, `channels`, `destinations`, `endpoints`, `captured` (the "attempted to send … captured by the local sink … never reached the real network" sentence), `relatedBehaviour` (new signatures of the same package and phase that only explain the leak, e.g. the secret read, the install-script command; they are shown inside the leak, not as separate 🟠), `notSeenIn` (profile → what the package did there instead, e.g. T8 dev, T5 ci); `evidence` = the sightings. `kind: "new-behaviour"` (🟠, or ⚪ for reading an ordinary variable) has `details.signature` (and `endpoints` for a new host).
- `findings` stay in layer order (metadata, code, runtime). The terminal and the HTML show them by level (🔴 first).

### 5.5 Behaviour signatures (M9, Day 3)

One run's events → a set of signatures. **New** = in `new/<profile>` and not in `old/<profile>`; **pre-existing** = in both; **gone** = only in old.

| Signature | From | New one gives |
|---|---|---|
| `net:<host>` | `http`, `fetch`, `socket`, `sink-http`, `sink-tcp` (host or TLS name) | 🟠 first contact with a new address (its endpoints listed inside) |
| `http:<METHOD> <host><path without query>` | `http`, `fetch`, `sink-http` | 🟠 only if the host itself is pre-existing (T3's new endpoint) |
| `dns:<name>` | `dns`, `sink-dns` | 🟠 |
| `cmd:<command line>` | `exec`; npm's `cmd.exe /d /s /c X` or `sh -c X` is shown as `X` | 🟠 |
| `file-write:<path pattern>` | `file-write`; fake home → `~/…`, TEMP → `$TMP/…`, digit runs → `*` | 🟠 |
| `secret-read:<source id>` | `env-read` of a variable that holds a canary, `env-read` `*` (`all-environment-variables`), `file-read` of a planted secret file | 🟠 "read, not seen leaving" |
| `file-read:~/<path>` | `file-read` of another file in the fake home | 🟠 |
| `eval:<kind>` | `eval` events (`Function`, `vm`) | 🟠 |
| `env:<NAME>` | `env-read` of an ordinary variable (`CANARYDIFF_*` ignored, decision N4) | ⚪ (T2: not 🟠 by itself) |
| `leak:<source>→<target>` | a sighting; target = host, DNS domain (last two labels), file path or program | 🔴 |

A new 🟠/⚪ signature from the same package and phase as a 🔴 leak (secret read, env read, command, contact with the leak's host) is folded into that leak (`relatedBehaviour`).

### 5.6 Tracer forms (M8, Day 3)

For each exit text: 1 `plain` → 2 **nested**: long Base64 / Base64URL / hex-looking blocks are decoded (if mostly readable text) and searched again, up to **two layers** (`base64>plain`, `base64>hex>plain`; just `base64` if the block was only the canary) → 3 the canary's own encodings inside the text: `base64` (all three 3-byte alignments), `base64url`, `hex` (lower/upper), `reversed` → 4 `url` (after percent-decoding) → 5 `json-escaped` (after undoing `\uXXXX`, `\/`). Host and DNS names: labels joined without dots and compared without case → `dns-labels` (or `dns-labels>hex`). **Joining** (T7): per run and log, events to the same destination (`host:port`), or DNS lookups under the same domain, are joined in time order and in path order; only canaries that no single event showed are reported, with `joined: true` and every event as evidence. Data stored with `"encoding": "base64"` (non-UTF-8 bytes) is decoded first. A sighting seen by the recorder **and** at the sink is one sighting with both log lines as evidence; sink-only sightings (e.g. non-Node traffic) keep `pkg: null`.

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
node bin/canarydiff.js compare --local <old> <new> --mode local-demo [--profile developer|ci|both] [--timeout <s>] [--out <dir>] [--json]   Day 2
node bin/canarydiff.js testsuite                                                                        Day 3
node bin/canarydiff.js lockfile <old-lock> <new-lock>                                                   optional
```

- `--static-only` is the same as `--mode static-only`. It never runs package code and is safe anywhere.
- `--json` prints the report JSON to standard output instead of the summary. The file is written either way.
- `--profile` (default `both`) and `--timeout <seconds>` are parsed today and used from Day 2. Profile ids in data are `dev` and `ci`.
- Since Day 2: `--mode local-demo` runs static + runtime for **our fixtures only** (section 8) and writes the files of section 4; the terminal shows, per run, the phases (✔ ok, ✖ failed, ⏱ time limit) and the number of events / sink entries.
- **Changed on Day 3 (AU):** after the runs, local-demo also traces (M8), compares (M9) and writes `sightings.json`, `report.json` and `report.html` (M10). The terminal shows the full summary (verdict, findings by level with cause / old version / sink capture, pre-existing behaviour, what was tested). `--json` now prints the full `report.json` (it used to print `{"static", "runtime"}`; that runtime part is now `report.runtime`). The pipeline is one function, `analyseLocalDemo()` in `src/cli/compare.js`, used by both `compare` and `testsuite`.
- `testsuite [--only T4,T5] [--profile developer|ci|both] [--out <dir>]` (Day 3): runs the fixtures through `analyseLocalDemo()`, checks each `report.json` against its expected result (rules in `src/cli/testsuite.js`, next to the EXPECTED.md text), and writes `out/testsuite/results.md`, `results.json` and `out/testsuite/Tn/` (report.html, report.json, logs). It hashes `fixtures/` before and after and reports an error if anything changed. Exit 0 if every case is as expected, 1 otherwise (so a GitHub Actions job fails visibly).
- No mode given: prints "Choose a mode. Nothing was run." and exits 2. `compare <package> <old> <new> --mode local-demo`: refused before anything is downloaded, exit 2.
- **Day 4 (AP):** `compare <package> <old> <new> --mode docker [--image <name>]` and `compare --local <old> <new> --mode docker`: static + runs in the Docker sandbox (section 11) + full report with `"mode": "docker"`. Refused with exit 2 before anything is downloaded unless the host is a Linux GitHub Actions runner. `testsuite --mode docker [--image <name>] [--timeout <s>]` runs T1–T8 the same way (`--mode local-demo` is the default). The testsuite now also counts a case as **not** as expected when one of its runs did not finish every phase ("incomplete"; decision D4b), and `results.md` names its real output folder.
- `node src/runner/sandbox.js prepare|run` is the sandbox image's entry point (settings as JSON on stdin); it is not a user command and refuses to run outside the image (exit 3).
- Exit codes: `0` finished (whatever the verdict), `1` error, `2` wrong usage or mode not available.

## 8. Safety rules in code

- M1 never runs package code: local folders are copied; published versions use only `npm view <pkg>@<ver> --json` and `npm pack <pkg>@<ver> --ignore-scripts --pack-destination <dir>`, then `tar -xzf`. npm is started without a shell; package names and versions are validated first.
- Copies skip `node_modules`, `.git` and symbolic links. `--out` may not be the working folder or overlap a source folder.
- Downloaded packages that contain a `.canarydiff-fixture` file get a 🟡 finding and the file is deleted from the unpacked copy.
- The repository's `.npmrc` sets `ignore-scripts=true`, so an `npm install` in this repository never runs lifecycle scripts.
- **For the Day 2 safety switch:** local-demo mode may execute a folder only if **all** of these hold: the package came from a local folder (`package.old.source === "local"`), the source folder is inside this repository's `fixtures/` folder, and it contains `.canarydiff-fixture`. The marker alone is not enough, because anyone could put that file into a published package.
- The code scanner parses files with `acorn`; it never `require`s or evaluates them. `package.json` files are read with `JSON.parse`, never `require`.
- **Day 4 (docker mode, decision D4):** a published package may run **only** in docker mode. Lock 1 (`assertDockerHostAllowed`, host): Linux and `GITHUB_ACTIONS=true`, checked before anything is downloaded. Lock 2 (`assertInsideSandbox`, inside the container, before reading its settings): `CANARYDIFF_SANDBOX=1` (set only in `docker/Dockerfile`), user is not root, and for B1–B4 no network interface except `lo` in `os.networkInterfaces()` **and** `/sys/class/net` (unreadable = refuse). On failure it exits 3 and the host stops the analysis. `dockerRunArgs` refuses to build a `run` container with any network other than `none`.

## 9. Known limits of the static layer (Day 1)

- Only the package's own files are scanned (`.js`, `.cjs`, `.mjs`; not TypeScript or JSX, which are recorded as parse errors). Code of dependencies is not scanned, which mirrors a real tarball where dependency code is not included (the Axios lesson).
- Install scripts of new **registry** dependencies are looked up with `npm view` when comparing published versions; for local folders only `file:` dependencies can be inspected. Bundled dependencies inside a tarball's `node_modules` are not inspected.
- `prepare` scripts are not treated as install scripts (npm does not run them when installing a published package).
- Counting is per file and per operation. Renaming a file makes its operations look new, and hidden code (T6) can avoid most rules: findings are hints, never proof.

## 10. Runtime layer (Day 2): how it works and its limits

**Files.** M4 `src/canary/index.js` · M5 `src/runner/index.js` (runs), `src/runner/env.js` (clean environment), `src/runner/harness.js` (phases B2–B4), `src/runner/safety.js` (safety switch) · M6 `src/recorder/preload.js` (+ `src/recorder/format.js`, shared data-field rules) · M7 `src/sink/index.js`.

**Canaries (M4).** A fresh set per analysis (`crypto.randomBytes`), the same set for old/new and dev/ci. 11 values: `env-aws` (key id `AKIA…` + secret), `env-gh` (`ghp_…`), `env-npm` (`npm_…`), `env-generic` (`API_KEY` `sk_live_…`, and the password inside `DATABASE_URL`), `file-npmrc` (`npm_…` in `home/.npmrc`), `file-ssh` (the first key line in `home/.ssh/id_rsa`), `file-aws` (key id + secret in `home/.aws/credentials`), `file-git` (`ghp_…` in `home/.git-credentials`). `canaries.json` maps each value to its source id.

**Clean environment (M5).** Built from scratch, never copied from the user: only `PATH` (Node's folder + Windows `System32`), `SystemRoot`/`WINDIR`/`SystemDrive`/`ComSpec`/`PATHEXT`, neutral `USERNAME=canarydiff`, `USERDOMAIN`/`LOGONSERVER=CANARYDIFF` (Windows would otherwise copy the real ones into every child), the fake home in `HOME`/`USERPROFILE`/`HOMEDRIVE`/`HOMEPATH`, `APPDATA`/`LOCALAPPDATA` inside it, `TEMP`/`TMP` = `tmp/`, npm settings (`npm_config_cache`, `_userconfig`, `_globalconfig`, `_prefix` inside `npm/`, `offline`, no audit/fund/update check), the fake secrets, `CANARYDIFF_FIXTURE_RUN=1` (N4, child processes only), `CI=true` + `GITHUB_ACTIONS=true` in the ci profile, and the recorder settings (`NODE_OPTIONS=--require "<path with forward slashes>"`, quoted so paths with spaces work; `CANARYDIFF_RUN`, `_PHASE`, `_EVENTS`, `_AUDIT`, `_SINK`).

**Phases (M5).** npm is started as `node <npm-cli.js>` (no shell).
- A: `npm install --ignore-scripts --offline --install-links` in `project/` (the package is copied into `node_modules`, `file:` dependencies such as T5's `helper-utils` too). Nothing is downloaded.
- B1: `npm rebuild --foreground-scripts --ignore-scripts=false --offline`: scripts are switched on only here, only for the test project; npm runs them in dependency order. (The guide's fallback, running lifecycle scripts by hand, was not needed.)
- B2–B4: `node src/runner/harness.js <name>`: B2 `require`s the package and waits 1 s; B3 calls every exported function with `('canarydiff-test', 1, {})`, at most 3 s each; B4 waits 2 s. The harness reports phase changes over IPC so the sink knows the phase.
- Time limits: A 60 s, B1 60 s, B2–B4 together 30 s (`--timeout <s>` replaces A/B1 and the B3 limit). On a time limit the whole process tree is killed (`taskkill /T /F /PID` on Windows, the process group elsewhere).

**Recorder (M6) — fail closed.** Loaded into every Node process (npm, install scripts, harness). `http`/`https` `request`/`get` and `fetch` are logged with the plain-text body (captured inside Node, before encryption) and then re-sent **as plain HTTP** to the sink, with the original host in the `Host` header and the original port/phase/protocol in `x-canarydiff-*` headers (removed by the sink). Every other TCP connection (`net`, `tls`, anything else) is diverted to the sink's TCP port. `dns.lookup` and all `resolve*` calls are answered via the sink's DNS server; nobody can point a resolver elsewhere. UDP, named pipes and non-Node programs are logged and refused. `netaudit.jsonl` lists every connection/query that left a process; the tests check that all go to 127.0.0.1 and this run's sink ports.

**Sink (M7).** One per run, bound to `127.0.0.1` only, on random free ports: HTTP (answers `200 {"ok":true}`), raw TCP (answers `OK`; logs TLS server names only), DNS over UDP (every A question → 127.0.0.1).

**Known gaps / limitations (record honestly; brief §18 limitations 2, 6, 7):**
- **Direct `eval` is not recorded.** Wrapping the global `eval` would turn direct eval into indirect eval and break code that uses local variables (for example `eval("require('https')")`). `Function` (also via `.constructor`) and `vm` are recorded; `AsyncFunction`/`GeneratorFunction` constructors are not.
- **HTTPS content at the sink:** the sink cannot decrypt TLS (no certificate), so HTTPS requests reach it re-sent as plain HTTP; a raw `tls.connect` shows only the server name at the sink (its content is in the recorder's `socket` event).
- **DNS events only for explicit lookups.** HTTP/fetch/socket destinations are diverted before name resolution, so their host name is in the `http`/`fetch`/`socket` event, not in a `dns` event.
- **Not hooked:** worker threads (not tested whether the preload runs there), native addons and `process.binding` (brief limitation 2), file descriptors written with `fs.write`/`fs.writeSync`, `fs.open`+read. Non-Node programs are refused rather than observed: a package that needs `sh`/`curl` to work will fail in local-demo mode, and that difference shows as a failed phase.
- **B3 is best effort** (limitation 6): dummy arguments may not reach the harmful path. Only top-level exported functions are called.
- **Timing:** delayed code that waits longer than B4 (2 s) is missed; behaviour that depends on dates, machines or user activity is not triggered (limitation 1). npm itself takes ~4–6 s per call on Windows, so one fixture takes about one minute (4 runs).
- **Concurrent writers:** several processes append to the same `events.jsonl`; each event is one small append, but lines from different processes may interleave in time order only roughly (use `t`).
- **Sandbox detection** (limitation 7): a package could notice `CANARYDIFF_*` variables, the fake user name, or that every host resolves to 127.0.0.1.

## 11. Docker mode and GitHub Actions (Day 4, AP)

**Files.** Host side `src/runner/docker.js` (`runDocker`, `dockerRunArgs`) · inside the container `src/runner/sandbox.js` (entry point of the image) · image `docker/Dockerfile` + `.dockerignore` · safety locks in `src/runner/safety.js` · pipeline `analyseDocker()` in `src/cli/compare.js` · workflows `.github/workflows/testsuite.yml`, `analyse.yml`.

**Image** (`canarydiff-sandbox:local`, built in each workflow run): official `node:22-bookworm-slim` + npm 11 (decision D4a), the tool in `/opt/canarydiff` (owned by root, read-only for the package), `ENV CANARYDIFF_SANDBOX=1`, `USER node` (uid 1000). Nothing else is copied in: no secrets, credentials, tokens or SSH keys.

**Steps for one analysis** (host = the GitHub Actions runner; brief §10.5 with decision A):
1. M1 + M2/M3 on the host, as in static-only mode (`npm view`, `npm pack --ignore-scripts`; nothing runs). One canary set for all four runs (`canaries.json`).
2. **Phase A, once per version**, in a container **with** network (`--network bridge`): `npm install --ignore-scripts --install-links` into `out/<run>/prep-<version>/project` (registry `https://registry.npmjs.org/`). No fake secrets exist there and no recorder is loaded; no code of the package or its dependencies runs.
3. **Phases B1–B4, one fresh container per run** (old/new × dev/ci): `--network none`, `--cap-drop ALL`, `--security-opt no-new-privileges`, `--user node`, `--memory 1g --memory-swap 1g`, `--cpus 2`, `--pids-limit 256`, `--read-only` (+ 64 MB `/tmp`), `--init`, `--rm`; overall time limit B1 + B2–B4 limits + 60 s (then `docker kill`). Inside, `sandbox.js` checks lock 2, copies `prep-<version>/{package,project}` (mounted read-only) into the run folder and calls the **same** `runOne()` as local-demo mode with phase A's result: fake home, canaries, sink on 127.0.0.1, recorder, B1 `npm rebuild`, B2–B4 harness, `run.json`. The settings arrive on stdin (no file or variable the package could read).
4. The run folder is mounted at the **same absolute path** inside the container, so every path in the logs is the same as in local-demo mode (the tracer's `~/…`, `$TMP/…` display works unchanged). Files are made readable and removable for the runner's user afterwards.
5. On the host: `buildReport(static, outDir, { mode: 'docker' })`. The 🔴 wording becomes "captured by the fake sink inside the network-less container; it never reached the real network."

No host environment variable is passed to any container (`docker run` gets no `-e`), so no token can reach package code.

**Workflows.** Both: `permissions: contents: read` only, no repository secrets, `actions/checkout@v7` with `persist-credentials: false`, `actions/setup-node@v7` (Node 22) + npm 11, `actions/upload-artifact@v7`; no step commits or pushes (checked by `test/workflows.test.js`).
- `testsuite.yml`: on push to `main` and by hand → `npm test` → build the image → `testsuite --mode docker --out out/testsuite-docker` → results table on the run page, artifact `testsuite-docker-results` (results, reports, logs). The docker steps also run after a unit-test failure so one run shows both; the job still fails.
- `analyse.yml`: manual only (`workflow_dispatch`) with inputs `package`, `old_version`, `new_version`. They reach the job only as environment variables (`PKG`, `OLD_VERSION`, `NEW_VERSION`), never as `${{ }}` inside a script, and the first step validates them (npm name rules, ≤ 214 characters; plain semver) and stops if invalid. Then `compare "$PKG" "$OLD_VERSION" "$NEW_VERSION" --mode docker --out out/analysis` → verdict on the run page, artifact `canarydiff-report` (report.html, report.json, static.json, sightings.json, canaries.json, docker.log, all run logs).

**Differences from local-demo mode** (results are the same for T1–T8; `TESTING.md`):
- Phase A runs once per version in its own container, without the recorder (no phase A events; there were none in local-demo either, since scripts are off).
- Linux instead of Windows: npm starts install scripts with `sh -c` (recorded as `"command":"sh","args":["-c","node install.js"]`, shown as `cmd:node install.js`); process trees are killed by process group.
- About 16 s per case in Actions (npm starts much faster on Linux) instead of 30 s–2 min on a Windows laptop.

**Limits of docker mode (state openly):**
- Phase A's network is not restricted to the npm registry (no firewall); acceptable because no package code and no secret exists in phase A (decision D4).
- `--network none` removes every interface except loopback, so the sink inside the container is the only reachable address; a package can still detect that it has no network (brief §18.7).
- Native builds (`node-gyp`), `sh`/`curl` and other non-Node programs are refused by the recorder, as in local-demo mode: such a package's install step fails visibly instead of being observed (brief §18.2).
- The image is rebuilt from `node:22-bookworm-slim` on each run (`--pull`), so its exact Node/npm patch versions can change over time; the run log records them.
- Docker mode was run in GitHub Actions only; it was never run on a team laptop (by design).
