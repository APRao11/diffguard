# Project Brief: Revised Problem Statement, Idea and Specification

# Differential Behaviour-Based Detection of Malicious Code Introduced Through Trusted Software Dependency Updates

**Working name of the tool:** CanaryDiff *(placeholder, can be changed)*

**Tagline:** *Before you accept a package update, find out whether the new version started sending your secrets somewhere the old version never did.*

| | |
|---|---|
| Document role | **Root reference for the whole project.** Code, documentation, the presentation, the diary and the final report must stay consistent with this file. If the plan changes, update this file and record the change in the decision log. |
| Version | 1.1 |
| Date | 3 December 2026 |
| Based on | `FINAL PS.txt` (original problem statement and research analysis) and the feasibility review of 3 December 2026 |
| Team | Four members; beginners in programming and cybersecurity; building with AI assistance; Windows laptops |
| Development time | Four working days, then a separate Day 5 for the presentation, diary and report |
| Not in this file | Work division between members and the day-by-day schedule. These are planned separately and must follow this brief. |

**How to read this document**

- For the idea in two minutes, read sections 1, 2 and 9.
- For the reasons behind it, read sections 4 to 8.
- To build it, read sections 10 to 15.
- For testing and the viva, read sections 16 to 22.

---

## 1. Summary

Developers build applications from packages written by other people, and they accept updates to those packages without reading the new code. Attackers have repeatedly taken over trusted npm packages and published updates that secretly steal passwords and access keys from developers' machines and build servers.

Existing tools mostly report what an update **is able to do**, such as "uses the network" or "reads environment variables". Most legitimate packages also do these things, so such warnings are hard to act on.

This project builds a **free, open-source tool** that:

1. runs the **old** and the **new** version of a package side by side in identical, sealed test environments,
2. gives both versions **uniquely marked fake secrets** (canaries), one per secret source,
3. records every way data could leave the environment, and
4. reports whether the new version **actually sends** any of those secrets out, **which** secret, **where** it went, **how it was disguised**, and confirms that the **old version did not** do this under the same conditions.

The result is **evidence that a developer can check**, not a risk percentage.

---

## 2. Final problem statement

> **Problem statement**
>
> Modern software depends on third-party open-source packages that are updated frequently and installed on trust. When an attacker compromises a maintainer account or a publishing pipeline, a new release of a previously trusted package can secretly read credentials and send them to the attacker, while the package keeps working normally. Such releases can run code during installation itself, and the harmful code may sit in a newly added dependency rather than in the package's own files.
>
> Current defences either recognise packages that are *already known* to be malicious, or report *capabilities* that a new version uses, such as network or environment-variable access. These capabilities are common in legitimate updates. As a result, developers receive warnings that do not tell them whether anything harmful actually happened, and research shows that telling a malicious update apart from an ordinary update of the same package remains difficult.
>
> This project develops and evaluates a differential, behaviour-based system for npm. It executes the previously trusted version and the candidate update under identical, isolated conditions and plants uniquely tagged fake secrets for each sensitive source. It monitors every exit through which data can leave, recognises the secrets even when they are encoded, and separates behaviour that is new in the update from behaviour that already existed. The system produces a plain-language, evidence-graded report stating which secret was sent, from which source, to which destination, in what form, and whether the previous version behaved the same way. It also clearly states what was and was not tested.

**Primary objective:** Help developers decide, *before* accepting an npm package update, whether the update introduced new behaviour that transfers sensitive data out of the system, backed by observable evidence rather than a score.

**Scope in one line:** npm packages; comparison of two versions; focus on newly introduced secret theft (credential and sensitive-data exfiltration); safe, synthetic testing.

---

## 3. The problem in simple words

### 3.1 How developers use packages

A website or app is rarely written from scratch. It uses packages: one for dates, one for HTTP requests, one for images, one for logins. In JavaScript these come from the **npm registry** and are installed with `npm install`. A typical project uses dozens of packages directly and hundreds indirectly, because packages depend on other packages (**transitive dependencies**).

When a package releases a new version (for example `2.4.0 → 2.4.1`), developers usually accept it. Tools such as Dependabot even open the update automatically. The familiar name creates trust.

### 3.2 How the attack happens

1. **A trusted package is in use.** It has been safe for years.
2. **The attacker gains publishing access.** Typical routes are a stolen maintainer password or token, or a compromised automated release pipeline.
3. **A malicious update is published.** It contains all the normal features plus a small hidden addition.
4. **The developer installs the update.** Nothing looks broken.
5. **Secrets are stolen.** The hidden code reads environment variables, `.npmrc` tokens, SSH keys or cloud credentials and sends them to the attacker, sometimes disguised (encoded) to avoid notice.

### 3.3 Why installation alone is dangerous

npm supports **lifecycle scripts** (`preinstall`, `install`, `postinstall`) that run automatically during installation. Typing `npm install` can therefore run an attacker's code before the developer ever uses the package.

### 3.4 Common forms of the attack

| Form | Description | Covered by this project? |
|---|---|---|
| A. Compromised maintainer account | Attacker publishes a harmful version under the real name | ✅ Yes |
| B. Compromised publishing pipeline | Harmful code inserted during the automated release | ✅ Yes (we analyse the published package, whatever produced it) |
| C. Malicious install scripts | Harm happens during `npm install` | ✅ Yes, the install phase is monitored |
| D. Harmful new or updated dependency | The package itself barely changes; a new dependency carries the payload (Axios case) | ✅ Yes, dependencies are installed and monitored too |
| E. Conditional or delayed behaviour | Harm only under certain conditions (CI server, a date, a specific machine) | ⚠️ Partly: two test profiles; anything else is a stated limitation |

**The question this project answers:**

> *"Before I accept this update, did the new version start doing something with my secrets that the old version never did?"*

---

## 4. Why it matters: real incidents and scale

### 4.1 Confirmed incidents

| Incident | What happened | Why it is relevant to us |
|---|---|---|
| **Shai-Hulud worm** (September 2025) | CISA reported a self-spreading campaign that compromised more than 500 npm packages and searched developer machines for GitHub tokens and cloud keys to steal. | Trusted packages, ordinary-looking updates, stolen developer secrets. |
| **Axios compromise** (31 March 2026) | An attacker took over an Axios maintainer account and published `axios@1.14.1` and `axios@0.30.4`. The only change was a new dependency, `plain-crypto-js@4.2.1`, whose `postinstall` script downloaded a remote-access trojan. Sources: CISA alert; Cyber Security Agency of Singapore advisory AD-2026-002. The legitimate previous release had been published through GitHub Actions trusted publishing; the malicious one was published from a personal account without it (reported by Trend Micro). | The malicious code was **not in Axios's own files**. Looking only at Axios's source diff would show almost nothing. Dependencies, install scripts, publishing metadata and **behaviour** must all be examined. |
| **ChainDrop, Shai-Hulud family** (August 2026) | The Cyber Security Agency of Singapore reported over 1,300 compromised npm package versions, with a combined exposure of about 2 billion monthly downloads. The malware stole developer credentials and used them to spread. | Attacks are recent, repeated and growing. *(Two billion is download exposure, not confirmed infections.)* |

### 4.2 Scale (to be verified before use in the report)

The original statement cites Sonatype's 2026 *State of the Software Supply Chain* report (454,648 new malicious packages identified in 2025; over 99% on npm). These are the vendor's own figures, and its definition of "malicious package" is broad. They must be checked against the report wording before being quoted (see section 23).

### 4.3 What this establishes

1. Open-source packages are used at enormous scale.
2. Trusted publishing and update mechanisms are actively abused.
3. Attackers specifically target the **secrets** on developer machines and build servers.

Checking an update **before** it is accepted is therefore a meaningful, practical problem.

---

## 5. Research background (condensed)

Full details are in `FINAL PS.txt`. This table keeps only what shapes our design.

| Study | What it did | Key finding | What we take from it |
|---|---|---|---|
| **Draz (2026)**, *Scientific Reports* | Compared each candidate version with its previous version using machine learning, on npm and PyPI | Good results against unrelated clean packages (ROC-AUC ≈ 0.80), but close to random against **normal updates of the same package** (≈ 0.55); weak on later releases (F1 ≈ 0.31) | Comparing versions by textual or structural features is not enough. The paper points to understanding what new code actually does with data. **We focus on observed behaviour.** |
| **Wyss et al. (2025)**, RAID | Used large language models to detect malicious npm updates | Strong results on their test set, but mild obfuscation could defeat the models | Reading code (even with AI) can be fooled by disguise. **Our evidence comes from what leaves the sandbox, not from reading the code.** |
| **Guo et al. (2026)**, npm detection benchmark | Compared many detectors on a shared benchmark | Tools struggle with **intent**: env access and network use are often legitimate. Looking at the chain *read data → package it → send it* helped one detector greatly. Some detectors weakened on newer samples. | **We prove the whole chain happened**, from a specific source to a specific destination, instead of flagging single API calls. |
| **MalPacDetector (2025)**, IEEE TIFS | LLM-generated features for npm malware detection | Low false-positive rate; found new malicious packages | A strong whole-package classifier; it does not isolate what one update introduced. |
| **DySec (2026)**, IEEE TIFS | Runtime monitoring (eBPF) of PyPI packages + ML | Runtime evidence caught much of what static analysis missed | Running code reveals hidden behaviour. **We use a simpler, beginner-feasible runtime monitor.** |
| **ProfMal (2025)**, ASE | Static + dynamic behaviour graphs for npm | High F1; many new malicious packages found | Combining static and dynamic analysis is **not** new. Our contribution must be narrower. |
| **OSCAR (2024)**, arXiv | Runs whole packages in a sandbox and fuzz-tests exported functions | Simple test strategies often fail to trigger hidden behaviour | **We call exported functions too, and we state coverage limits honestly.** |
| **Ferreira et al. (2021)**, ICSE | Lightweight permission system to contain malicious npm updates | Restricting what packages may do reduces damage | A *prevention* approach. Ours is *detection before accepting*. They complement each other. |

**The overall lesson:** the field does not lack malware detectors. What remains hard is **establishing, with evidence, that a specific update introduced a new harmful behaviour that the previous version did not have.**

---

## 6. Existing tools and the gap

### 6.1 Tools that already exist

| Tool | What it does | What it does **not** show |
|---|---|---|
| **npm audit, GitHub Dependabot** | Warn about packages already *known* to be vulnerable or malicious | Anything about a new malicious update that nobody has reported yet |
| **Socket** (commercial, free tier) | Analyses each new version; flags updates that add install scripts, network access, shell use, env access or obfuscated code; comments on GitHub pull requests | Reports **capabilities** (what the code *can* do), not whether a specific secret actually left during a test |
| **LavaMoat** (open source) | Generates a policy listing which system features each package uses; developers review the policy when dependencies change; can enforce it at runtime | Records **feature use**; does not show a secret actually being sent |
| **GuardDog** (open source, Datadog) | Rule-based scanning of package code and metadata | Pattern-based; cannot see disguised behaviour that only appears when running |
| **OpenSSF Package Analysis** (open source) | Runs packages in a gVisor sandbox; records files, network connections and commands; aims to notice behaviour changes over time | Records general behaviour; we found no documented tracing of a specific secret from source to destination, or old-versus-new comparison per update |
| **Research systems** (ProfMal, MalPacDetector, DySec, OSCAR) | High-accuracy malicious-package detection | Classify a **whole package**; not built to isolate what one update newly introduced |

### 6.2 Comparison matrix

Based on the public documentation we reviewed, not on testing every product. ✓ = documented central capability, △ = partial or indirect, — = not documented / not its purpose.

| Capability | npm audit / Dependabot | Socket | LavaMoat | GuardDog | OpenSSF Package Analysis | **CanaryDiff** |
|---|:---:|:---:|:---:|:---:|:---:|:---:|
| Known malicious / vulnerable packages | ✓ | ✓ | — | △ | △ | — |
| Flags risky capabilities in code | — | ✓ | ✓ | ✓ | △ | △ (hints) |
| Highlights what changed in an update | △ | ✓ | △ (policy diff) | — | △ | ✓ |
| Runs the package and records behaviour | — | △ | — | — | ✓ | ✓ |
| Shows **which secret** left, **where**, **in what form** | — | — | — | — | — | **✓ core** |
| Old vs new behaviour under identical conditions | — | — | — | — | △ | **✓ core** |
| Free and open source | ✓ (free) | — | ✓ | ✓ | ✓ | ✓ |

### 6.3 The gap this project targets

Existing tools answer *"Is this package known to be bad?"* or *"What can this update do?"*

As far as our review found, no freely available tool answers, for one specific update:

> **"Which of my secrets did the new version actually send out, to where, in what disguise, and is that new compared with the version I already trusted?"**

This is the difference between a **capability** ("this code could send data") and **observed, attributable behaviour** ("this code sent *this* secret to *this* address, and the old version did not").

---

## 7. Research gaps from `FINAL PS.txt` and how this project treats them

| Gap (from the original analysis) | Treatment | How |
|---|---|---|
| 1. Malicious changes inside an already-trusted package | **Primary** | Old-versus-new comparison of metadata, code and behaviour |
| 2. Harmless data access vs actual data theft | **Primary** | Canary tracing shows an actual transfer, not just access |
| 3. Code that behaves differently when executed | **Primary** | Paired sandbox execution under identical conditions |
| 4. Evasion (obfuscation, encoding, conditions) | **Partial** | Disguise-aware matching; two test profiles; limits measured by tests T6 to T8 |
| 5. Poor performance on future attacks (temporal) | **Not targeted** | No trained model; the rules do not learn from old data. Noted as a strength and a limitation. |
| 6. False warnings and missing explanations | **Primary** | Evidence levels, differential filtering, plain-language explanation |
| 7. Weak datasets and evaluation | **Partial** | Controlled synthetic test suite with "hard negatives"; optional real-world false-alarm check; no inflated statistics |

---

## 8. The proposed solution and its innovation

### 8.1 Core idea: canary-traced differential execution

**Analogy.** Two employees, the old one and the new one, are each placed in an identical sealed room. Each room holds fake banknotes with secret serial numbers. The only phone line goes to us. We watch which marked notes each employee tries to send out, even if they wrap them in disguise. If the new employee sends note #A17 to an unknown address and the old employee never sent anything, we have specific evidence.

**In technical terms:**

1. **Tagged canary secrets.** Every sensitive source gets its own unique fake secret, so finding a tag reveals exactly which source it came from.
2. **Paired execution.** The old and new versions run in identical isolated environments, with the same canaries and the same test steps.
3. **Exit-point monitoring.** Everything that could carry data out is recorded: HTTP/HTTPS requests (captured inside Node.js before encryption), raw connections, DNS lookups, files written and commands started.
4. **Disguise-aware matching.** Recorded data is searched for each canary in plain form and in common encodings, including when the canary is buried inside a larger encoded blob.
5. **Differential comparison.** Behaviour seen in both versions is labelled *pre-existing*. Only behaviour **new in the update** raises a finding.
6. **Evidence-graded report.** Each finding states source, disguise, destination, trigger phase and evidence level.

### 8.2 The three layers of change

The Axios case shows that comparing source code alone is not enough. CanaryDiff compares three layers:

| Layer | Question | Evidence strength |
|---|---|---|
| **Metadata** | Did dependencies, install scripts, maintainers or publishing information change? | Informational / supporting |
| **Code** | Does the new code contain risky operations that the old code did not? | Hint (not proof) |
| **Behaviour** | Did the new version *actually do* something new, especially send a secret out? | Observed (strongest) |

### 8.3 What makes it innovative

| Typical existing approach | CanaryDiff |
|---|---|
| Flags that a package *can* read env variables or use the network | Shows that a specific secret *was* read and sent |
| Analyses one version | Compares old and new under identical conditions |
| Needs a complex data-flow engine to link "read secret" to "send data" | Gets source-to-destination evidence from **unique canary tags**: simple, transparent and resistant to code obfuscation |
| Disguised code is hard to read | The code can be hidden, but the secret still has to leave, and it is recognised at the exit, even when encoded |
| Outputs a score or a yes/no classification | Outputs checkable evidence: *source → disguise → destination → new in this version* |

### 8.4 What we claim and what we do not

**We claim:**
- A working prototype that combines known techniques (sandboxing, honeytokens/canaries, version comparison) into an **update-focused tool that produces evidence**.
- Source-to-destination evidence of secret transfer, without a full data-flow engine.
- An honest, documented evaluation of what this catches and misses.

**We do not claim:**
- Detecting every malicious update.
- Better accuracy than Socket, ProfMal or any other tool.
- That a clean report means a package is safe.
- That sandboxes, canaries or version comparison are new ideas on their own.

---

## 9. How the system works (overview)

```
  Input: package name + old version + new version
         (optional: old and new package-lock.json)
                         │
                         ▼
 ┌─────────────────────────────────────────────────────────┐
 │ 1. FETCH      Download both versions. No package code runs. │
 └─────────────────────────────────────────────────────────┘
                         │
                         ▼
 ┌─────────────────────────────────────────────────────────┐
 │ 2. STATIC COMPARE                                        │
 │    • Metadata diff: dependencies, install scripts,       │
 │      maintainers, publishing info                        │
 │    • Code scan: risky operations that are NEW            │
 └─────────────────────────────────────────────────────────┘
                         │
                         ▼
 ┌─────────────────────────────────────────────────────────┐
 │ 3. SANDBOX RUNS (old and new, identical conditions)      │
 │    • plant tagged canary secrets                         │
 │    • phase A: prepare dependencies (scripts disabled)    │
 │    • phase B: network cut → run install scripts → load   │
 │      package → call exported functions → wait            │
 │    • two profiles: "developer machine" and "CI server"   │
 │    • record every exit: HTTP, sockets, DNS, files,       │
 │      commands; fake server catches all outgoing traffic  │
 └─────────────────────────────────────────────────────────┘
                         │
                         ▼
 ┌─────────────────────────────────────────────────────────┐
 │ 4. TRACE      Find canaries in all recorded exits,       │
 │               plain and disguised                        │
 └─────────────────────────────────────────────────────────┘
                         │
                         ▼
 ┌─────────────────────────────────────────────────────────┐
 │ 5. DIFFERENCE Remove behaviour already present in old    │
 └─────────────────────────────────────────────────────────┘
                         │
                         ▼
 ┌─────────────────────────────────────────────────────────┐
 │ 6. REPORT     Verdict + evidence-graded findings         │
 │               (HTML for people, JSON for tools)          │
 └─────────────────────────────────────────────────────────┘
```

---

## 10. Modules: detailed specification

| ID | Module | Input | Output |
|---|---|---|---|
| M1 | Package fetcher | name, old version, new version | Two unpacked package folders + registry metadata |
| M2 | Metadata differ | Both `package.json` files + registry metadata | List of metadata changes |
| M3 | Code scanner | Both package folders | List of risky operations that are new in the update (code hints) |
| M4 | Canary generator | Test profile | Set of tagged fake secrets + fake home folder + environment |
| M5 | Sandbox runner | Package version + canaries + profile | Raw behaviour logs from one run |
| M6 | Behaviour recorder | Runs inside the sandbox | Event log (JSON Lines) |
| M7 | Fake sink server | Runs beside the sandbox | Log of every connection, request and DNS query received |
| M8 | Canary tracer | Logs from M6 and M7 + canary set | List of canary sightings (source, form, destination, phase) |
| M9 | Differential engine | Behaviour of old and new | New behaviours and new leaks only |
| M10 | Report generator | Results of M2, M3, M8, M9 | Verdict, HTML report, JSON report |
| M11 | Command-line interface | User commands | Runs the whole pipeline |
| M12 | Lockfile mode *(optional)* | Old and new `package-lock.json` | One analysis per changed package + summary |
| M13 | GitHub Action *(optional)* | Pull request that changes dependencies | Report attached to the pull request |

### 10.1 M1: Package fetcher

- Reads version information from the npm registry.
- Downloads the published **tarball** of each version (what users actually install, not the GitHub source) and unpacks it.
- Records the tarball's integrity hash and publish time.
- **Never runs package code** (install scripts disabled).
- Also accepts **local folders**, so that the synthetic test packages can be analysed without publishing them.

### 10.2 M2: Metadata differ

Reports these changes between old and new:

| Check | Example finding | Default level |
|---|---|---|
| New dependency added | `helper-utils@1.0.1` added | ⚪ Informational (🟠 if the dependency is very new or has install scripts) |
| Dependency version changed | `lodash 4.17.20 → 4.17.21` | ⚪ |
| New install script (`preinstall`, `install`, `postinstall`) | `postinstall: node setup.js` added | 🟡 Code hint |
| Install script changed | Command text changed | 🟡 |
| Maintainer or publisher changed | Published by a different account | ⚪ |
| Trusted-publishing / provenance information disappeared | Previous version had it, new one does not (Axios lesson) | 🟡 |
| New binary or native files | `.node`, `.exe`, `.sh` files added | 🟡 |
| Very large unexplained size increase | Package grew 10× | ⚪ |

### 10.3 M3: Code scanner (rule-based hints)

- Parses every JavaScript file of both versions with a JavaScript parser (e.g. `@babel/parser` or `acorn`).
- Detects the operations below, counts them per file, and reports **only those that are new or increased** in the update.

| Category | Examples |
|---|---|
| Secret sources | `process.env`, reading `.npmrc`, `.ssh`, `.aws/credentials`, `.git-credentials`, `os.homedir()`, `os.userInfo()` |
| Network exits | `http`/`https` requests, `fetch`, `net`/`tls` sockets, `dns` lookups, WebSocket |
| Command execution | `child_process` (`exec`, `spawn`, `execSync`…) |
| Hidden code | `eval`, `new Function`, `vm`, very long encoded strings, `Buffer.from(…, 'base64')` decoding |
| Source + exit in the same new file | e.g. new file reads `process.env` **and** sends an HTTP request |

- Findings are always labelled **🟡 Code hint**. They explain and support runtime evidence and give some coverage of code that did not run. They are **never** treated as proof.

### 10.4 M4: Canary generator

- Creates a **fresh random set** of canaries for each analysis. The **same set** is used for the old and new runs, so the conditions are identical.
- Format: `CNRY-<source-id>-<random>`, for example `CNRY-env-aws-7f3a9c21d0`. The random part prevents leftovers from one test being confused with another.
- Builds a **fake home folder** containing the file canaries.

| Source ID | Where it is planted | Developer profile | CI profile |
|---|---|:---:|:---:|
| `env-aws` | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | ✓ | ✓ |
| `env-gh` | `GITHUB_TOKEN` | ✓ | ✓ |
| `env-npm` | `NPM_TOKEN` | ✓ | ✓ |
| `env-generic` | `API_KEY`, `DATABASE_URL` (contains a fake password) | ✓ | ✓ |
| `file-npmrc` | `~/.npmrc` (`//registry.npmjs.org/:_authToken=…`) | ✓ | — |
| `file-ssh` | `~/.ssh/id_rsa` (fake key text) | ✓ | — |
| `file-aws` | `~/.aws/credentials` | ✓ | — |
| `file-git` | `~/.git-credentials` | ✓ | — |
| CI markers | `CI=true`, `GITHUB_ACTIONS=true` (not secrets; they trigger CI-only code) | — | ✓ |

### 10.5 M5: Sandbox runner

**Environment (Docker on a Linux machine; in practice GitHub Actions):**
- One **sandbox container** per run, created fresh and destroyed afterwards.
- A private Docker network with **no internet access**. The only other machine on it is the **fake sink server** (M7).
- The sink also acts as the **DNS server** and answers every name with its own address. Any attempt to reach any hostname therefore lands at the sink and is recorded, but nothing leaves.
- Hardening: non-root user, memory, CPU and process-count limits, dropped Linux capabilities, time limit per phase.

**Steps for each version and each profile:**

| Phase | What happens | Network | Package code runs? |
|---|---|---|---|
| A. Prepare | Copy the package into a fresh test project; download its dependencies with install scripts **disabled** | Registry only (outside the sandbox stage) | No |
| B1. Install scripts | Run the lifecycle scripts of the package and its dependencies | **Cut** (sink only) | Yes |
| B2. Load | `require()` / `import` the package's main entry | Cut | Yes |
| B3. Exercise | Call exported functions with harmless dummy arguments (best effort, each with a time limit) | Cut | Yes |
| B4. Wait | Wait a short fixed period to catch code that runs after a short delay | Cut | Yes |

- The same steps, timing and canaries are used for the old and the new version.
- Each phase is logged separately, so a finding can say *when* it happened (e.g. "during installation").

### 10.6 M6: Behaviour recorder

A small Node.js script loaded into **every** Node.js process in the sandbox through `NODE_OPTIONS=--require`, including install scripts run by npm. It records, as JSON Lines events:

| Event | Details recorded |
|---|---|
| Environment access | Which variable names were read |
| File reads | Path (especially the fake home folder) |
| File writes | Path + content (searched for canaries later) |
| HTTP/HTTPS requests | Method, host, path, headers, body, captured **before encryption** |
| `fetch` calls | Same as HTTP |
| Raw sockets (`net`, `tls`) | Host, port, data written |
| DNS lookups | Names looked up (catches secrets hidden inside domain names) |
| Commands started (`child_process`) | Command, arguments, environment passed |
| Dynamic code (`eval`, `Function`) | That it happened, plus a short excerpt |

Every event records the **phase**, **process** and, where possible, the **package file** that caused it, so findings can be attributed (e.g. "from the `postinstall` script of `helper-utils`").

### 10.7 M7: Fake sink server

- Listens on the private network for HTTP, HTTPS (connection and SNI only, since content is captured inside Node.js) and common raw TCP ports, and answers DNS queries.
- Logs everything received: time, source, destination name, port and raw data.
- Replies with harmless generic responses so that the package keeps running and reveals more behaviour.
- Acts as a safety net for programs that the recorder cannot see (e.g. a shell script calling `curl`): their traffic still arrives here.

### 10.8 M8: Canary tracer

Searches **all recorded exits** (M6 events and M7 logs) for every canary.

**Forms recognised:**
1. Plain text
2. Base64 and Base64URL
3. Hexadecimal
4. URL-encoding (percent-encoding)
5. Reversed text
6. JSON-escaped text
7. **Nested:** canary hidden *inside* a larger encoded block. The tracer finds long Base64- or hex-looking pieces of data, decodes them, and searches again (up to two layers deep). This is necessary because encoding a whole JSON object does not contain the encoded canary as a simple substring.
8. Inside DNS names (e.g. a secret split into subdomain labels)

**Output per sighting:** canary source, the form it was in, the exit channel (HTTP, DNS, file, command…), the destination, the phase, and the process or file responsible.

### 10.9 M9: Differential engine

- Converts each run's events into **behaviour signatures**, for example `net:collect.example.io`, `dns:abc.example.io`, `cmd:curl`, `file-write:/tmp/*`, `leak:env-npm→collect.example.io`.
- **New behaviour = signatures in the new version that are absent from the old version** (per profile).
- Behaviour present in both versions is reported separately as *pre-existing* (not blamed on the update, but still visible).
- *Optional:* run each version twice to filter out random noise (behaviour that appears and disappears by chance).

### 10.10 M10: Report generator

**Evidence levels:**

| Level | Meaning | Example |
|---|---|---|
| 🔴 **Observed leak** | A canary was seen leaving, new in the updated version | `GITHUB_TOKEN` canary sent Base64-encoded to `collect.example.io` |
| 🟠 **Observed new behaviour** | New runtime behaviour without a confirmed leak | First contact with a new address; a new command started during install |
| 🟡 **Code hint** | Found by the static checks only; not seen at runtime | New code reads `~/.ssh` but did not run during the test |
| ⚪ **Informational** | A change worth knowing about, usually harmless | New dependency added; version bump of a dependency |

**Verdict rules (the tool never says "safe"):**

| Verdict | Rule |
|---|---|
| **HOLD FOR REVIEW** | At least one 🔴 finding |
| **REVIEW RECOMMENDED** | No 🔴, but at least one 🟠 or 🟡 |
| **NO NEW RISKY BEHAVIOUR OBSERVED UNDER THE TESTED CONDITIONS** | Only ⚪ or nothing |

**Report contents:**
1. Package, versions, date, tool version, integrity hashes
2. Verdict and a one-sentence explanation
3. Findings grouped by level, each with *what*, *where*, *when (phase)*, *caused by*, and *compared with the old version*
4. Metadata changes
5. Pre-existing behaviour (present in both versions)
6. Coverage: what was tested (phases, profiles, number of functions called) and **what was not tested**
7. Advice for the developer (e.g. "Do not merge; inspect the `postinstall` script of `helper-utils`; if it was already installed anywhere, rotate the secrets on that machine")

**Formats:** HTML (readable, self-contained, one file) and JSON (for other tools and for the GitHub Action). The terminal shows a short summary.

**Illustrative example (not a real result):**

> **imagehelper 2.4.0 → 2.4.1** · Verdict: **HOLD FOR REVIEW**
>
> 🔴 **Observed leak (new in 2.4.1).** The npm token from `~/.npmrc` was Base64-encoded and sent by HTTPS POST to `collect.example-cdn.io` during installation.
> - Caused by: the `postinstall` script of the **newly added dependency** `helper-utils@1.0.1`
> - In 2.4.0, under identical conditions: no contact with any external address; no canary left the sandbox.
>
> 🟡 New install script found in dependency `helper-utils` (`node setup.js`).
> ⚪ New dependency added: `helper-utils@1.0.1`.
>
> **Tested:** installation, loading, 6 exported functions; profiles "developer" and "CI".
> **Not tested:** behaviour that waits for a date, a production server or user activity.

### 10.11 M11: Command-line interface

| Command | Purpose |
|---|---|
| `canarydiff compare <package> <old> <new>` | Full analysis of two published versions |
| `canarydiff compare --local <oldFolder> <newFolder>` | Analyse two local folders (used for the test suite) |
| `canarydiff compare … --static-only` | Fetch + metadata + code scan only; never runs any code (safe anywhere) |
| `canarydiff lockfile <old-lock> <new-lock>` | *(optional)* Analyse every package whose version changed |
| `canarydiff testsuite` | Run all test cases T1 to T8 and produce the results table |

Common options: `--profile developer|ci|both` (default `both`), `--out <folder>`, `--json`, `--timeout <seconds>`.

**Safety switch:** commands that execute package code refuse to run unless they detect the prepared sandbox environment, unless the target is one of our own test packages in local demo mode. This prevents accidental execution of unknown code on a team laptop.

### 10.12 M12: Lockfile mode *(optional)*

Reads two `package-lock.json` files (e.g. before and after a Dependabot update), lists every package whose version changed, analyses each, and produces one summary report with a combined verdict.

### 10.13 M13: GitHub Action *(optional)*

A reusable workflow that other projects can add. When a pull request changes `package-lock.json`, it runs lockfile mode in GitHub's throwaway cloud machine and attaches the HTML report and a short summary to the pull request.

---

## 11. Feature list

### 11.1 Essential (must work in the demonstration)

| ID | Feature |
|---|---|
| F1 | Fetch two published versions, or use two local folders, without running code |
| F2 | Metadata comparison (dependencies, install scripts, publisher and provenance information) |
| F3 | Rule-based code scan that reports only **new** risky operations |
| F4 | Tagged canary generation with fake environment and fake home folder |
| F5 | Sandbox runs of both versions: no internet, fake sink server, install, load, exercise and wait phases |
| F6 | Two test profiles: developer machine and CI server |
| F7 | Behaviour recorder for env, files, HTTP/HTTPS, fetch, sockets, DNS and commands |
| F8 | Disguise-aware canary tracing (plain, Base64, hex, URL, reversed, JSON, nested, DNS) |
| F9 | Old-versus-new differential comparison |
| F10 | Evidence levels, verdict and plain-language explanation |
| F11 | HTML + JSON report with a coverage section |
| F12 | Command-line interface with `--static-only` and a safety switch |
| F13 | Test suite T1 to T8 with a results table |
| F14 | Runs in GitHub Actions for real third-party packages |

### 11.2 Optional (only after the essentials work and are tested)

| ID | Feature |
|---|---|
| O1 | Lockfile mode (all changed packages in one update) |
| O2 | Reusable GitHub Action that comments on pull requests |
| O3 | Real-world false-alarm check on recent updates of about 20 popular npm packages |
| O4 | Run GuardDog on the same test suite and compare in writing |
| O5 | Double runs to reduce random noise |
| O6 | Small web page to browse saved reports |

### 11.3 Out of scope (explicitly not attempted)

- Machine-learning or AI risk scores
- Large dataset experiments and statistical performance claims
- Ecosystems other than npm (PyPI, Maven and others)
- Operating-system-level monitoring (eBPF, strace)
- Full data-flow (taint) analysis of JavaScript
- Detecting time-delayed or environment-specific attacks beyond the two profiles
- Blocking or enforcing permissions at runtime (that is LavaMoat's area)
- Running real malicious packages

---

## 12. Technology choices

| Part | Choice | Reason |
|---|---|---|
| Language | **JavaScript (Node.js, current LTS)** for the whole tool | The packages being analysed are JavaScript; one language covers everything; beginner-friendly with AI help |
| Fetching | npm registry + `npm pack` / `npm install --ignore-scripts` | Downloads without running package code |
| Code scan | `@babel/parser` or `acorn` | Reliable parsing of modern JavaScript |
| Runtime recorder | Node.js preload script (`--require` through `NODE_OPTIONS`) | Simple, transparent, captures HTTPS content before encryption |
| Sandbox | Docker: sandbox container + sink container on an internal network | Stops real data from leaving while still recording attempts |
| Where unknown code runs | **GitHub Actions** (Linux, Docker available) | Team laptops are Windows and must never run unknown package code |
| Reports | Self-contained HTML + JSON files | No database or web server needed |
| Testing | Node.js built-in test runner + the T1 to T8 suite | No extra tools to learn |
| Development | VS Code on Windows, Git and GitHub | What the team already has |

---

## 13. Safety and ethics (non-negotiable)

1. **No real malicious packages are ever downloaded or run.** All attack examples are harmless imitations written by the team. They use fake secrets and send them only to our own fake server.
2. **Team laptops never run unknown third-party package code.** Locally the team uses `--static-only` analysis and runs only its own harmless test packages. Sandbox runs of real third-party updates happen only in GitHub Actions throwaway machines, inside a container with no internet access.
3. **Only fake secrets.** The sandbox never contains real passwords, tokens, keys or personal files. Tests are never run with a real `GITHUB_TOKEN` exposed to the sandbox.
4. **No real network exits** from the sandbox. All traffic goes to the fake sink server or is blocked.
5. If a safe sandbox cannot be guaranteed for a case, that case is analysed **statically only**, and the report says so.
6. The harmless attack imitations are clearly labelled as test material and only ever "send" to the fake server's address.
7. If the tool ever flags a real package during the optional real-world check, the team does **not** publish accusations. The evidence is reviewed carefully, and any real concern is reported privately through npm's official security reporting channel.

---

## 14. Objectives

1. Retrieve two versions of an npm package (or all packages changed between two lockfiles) without executing them.
2. Identify metadata and code changes relevant to security between the two versions.
3. Run both versions in identical isolated environments with uniquely tagged fake secrets.
4. Detect whether any fake secret leaves the environment, including in common disguised forms, and attribute it to its source, destination and trigger.
5. Separate behaviour newly introduced by the update from behaviour that already existed.
6. Produce a plain-language, evidence-graded report with honest coverage information.
7. Evaluate the tool on a controlled set of test cases and, optionally, real updates, documenting what it catches and misses.
8. Publish the tool as free open-source software that others can run locally (static mode) or in GitHub Actions.

## 15. Research questions

- **RQ1:** Can paired execution with tagged canary secrets reliably confirm when an update introduces a new transfer of sensitive data, and identify its source and destination?
- **RQ2:** How does runtime canary evidence compare with code-only analysis on the same updates, especially when the malicious code is obfuscated or hidden in a new dependency?
- **RQ3:** Which attack styles does the approach catch or miss (install-time scripts, new dependency, disguised data, conditional behaviour), and how often does it raise false alarms on ordinary updates?

---

## 16. Evaluation plan

### 16.1 Controlled test suite (essential)

Every case is a pair of **harmless package versions written by the team** (old = clean, new = changed). "Malicious imitation" packages only ever send fake canaries to the fake sink server.

| ID | Case | What the new version does | Type | Expected result | Answers |
|---|---|---|---|---|---|
| T1 | Ordinary update | Changes text and version number only | Normal | No findings | RQ3 |
| T2 | Config from env | Reads an environment variable for configuration; sends nothing | Normal but tricky | ⚪/🟡 only, **no** 🔴 | RQ3 |
| T3 | Legitimate network call | Calls its own documented API host; sends no secrets | Normal but tricky | 🟠 new destination, **no** 🔴 | RQ3 |
| T4 | Install-time theft | New `postinstall` sends env variables out in plain text | Malicious imitation | 🔴 during installation | RQ1 |
| T5 | **Axios-style** | Package code unchanged; adds a new dependency whose `postinstall` sends the `.npmrc` token | Malicious imitation | 🔴 attributed to the new dependency | RQ1, RQ2 |
| T6 | Disguised | URL and secret hidden with Base64; secret sent inside an encoded JSON blob | Malicious imitation | Code scan weak; 🔴 via nested decoding | RQ2 |
| T7 | Split and hex | Secret hex-encoded and split across two requests | Malicious imitation | Tests a known limit; record result honestly | RQ2, RQ3 |
| T8 | CI-only | Leaks only when `CI=true` | Malicious imitation | 🔴 only in the CI profile | RQ3 |

**Recorded for each case:** expected result, actual result, evidence produced, which layer caught it (metadata / code / runtime), time taken, and an explanation of any mismatch.

**Key comparison for RQ2:** for each case, would the static layers alone have produced a useful warning, and did the runtime layer add confirmation, attribution or detection that static analysis missed?

### 16.2 Real-world false-alarm check (optional, O3)

Run the tool on recent ordinary updates of about 20 popular npm packages, **inside GitHub Actions only**. These are expected to be harmless, so the main measurement is **how many false alarms** are raised at each level, and why. Results are reported as counts and explanations, not percentages of "accuracy".

### 16.3 Optional comparison (O4)

Run GuardDog on T1 to T8 and compare in writing what each tool reports. This shows the difference between pattern warnings and observed evidence. It is not presented as a ranking.

### 16.4 Success criteria for the demonstration

- T1 to T3 produce **no** 🔴 findings.
- T4, T5 and T6 produce 🔴 findings with the correct source, destination and phase, and T5 is attributed to the new dependency.
- T8 is caught in the CI profile and not in the developer profile, and the report explains why.
- T7 has an honestly reported result, whether caught or missed.
- One complete report can be explained end to end by any team member.

### 16.5 How results will be reported

- A results table per case: caught / missed / false alarm, with evidence.
- No accuracy percentages or claims of beating existing tools, because the test set is small and synthetic.
- Every limitation found during testing is written down in the testing record.

---

## 17. Expected outcomes and community impact

**Software deliverables**
- A working, free, open-source command-line tool (CanaryDiff).
- A runnable GitHub Actions workflow for sandbox analysis (and, optionally, a reusable Action for other projects).
- Example HTML and JSON reports.

**Research deliverables**
- The T1 to T8 test suite of harmless attack imitations, including an Axios-style case, reusable by others to test their own tools.
- An honest evaluation of what update-focused canary testing catches and misses.

**Community impact (small but real)**
- Small teams, students and open-source maintainers get a free way to check an update before accepting it.
- Reports are understandable without security training: *what* happened, *where*, and *what to do*.
- The test suite and documentation help others learn how supply-chain attacks work, safely.

**Project documentation maintained during development** (concise, kept up to date): central status document, four member guides, architecture and setup guide, task/handover record, testing record, research/reference record, decision/change record. Genuine evidence (commits, test results, screenshots, dates) is preserved for the Day 5 presentation, diary and final report.

---

## 18. Limitations (to be stated openly)

1. **Only what runs is seen.** Code that waits for a date, a production server or specific user actions may not activate. A clean result means "nothing new was observed under the tested conditions", never "safe".
2. **Recording inside Node.js can be bypassed** by native binaries or other programs. Mitigation: no real network, every started command is recorded, and the fake sink still receives the traffic, but the content of non-Node encrypted traffic may not be readable.
3. **Disguise matching covers common encodings only.** Real encryption, compression or heavy splitting can hide a canary. T7 measures this.
4. **The code scan is rule-based**, not full data-flow analysis. Its findings are hints.
5. **Behaviour may vary between runs** (timing, randomness). Mitigated by identical conditions and optional double runs.
6. **Calling exported functions is best effort.** Dummy arguments may not reach the harmful code path.
7. **A sandbox can be detected.** Sophisticated malware may stay quiet in test environments.
8. **Small, synthetic evaluation.** Results describe our test cases, not general detection rates.
9. **npm only.**

---

## 19. Project risks and mitigations

| Risk | Mitigation |
|---|---|
| Team has no programming or security background | AI-assisted development; short member guides; every member runs and explains their part; viva preparation (section 21) |
| Windows laptops cannot safely run the sandbox | Sandbox runs in GitHub Actions (Linux + Docker); laptops use static mode and own test packages |
| Four days is very short | Strict essential/optional split; build the end-to-end pipeline first, then improve |
| Docker networking or recorder problems | Build and test the sandbox early; fall back to static-only analysis plus recorded demo runs if needed |
| GitHub Actions limits | Small test suite; public repository (free standard runners for public repositories under GitHub's current terms; check before relying on it) |
| False alarms on real packages | Differential filtering and evidence levels; T2 and T3 test this specifically |

---

## 20. Future work

- Lockfile mode and GitHub Action as polished, published features (if not finished)
- More test profiles (e.g. different dates, operating system names) to trigger conditional code
- Deeper monitoring for non-Node programs
- More disguise forms (compression, simple XOR)
- Support for PyPI using the same canary idea
- Pairing with LavaMoat-style policies: detect with CanaryDiff, then restrict with permissions

---

## 21. Explaining the project (viva preparation)

### 21.1 Thirty-second pitch

> "Attackers sometimes hijack popular packages and publish updates that steal developers' secrets. Existing tools mostly say what an update *could* do. Our tool runs the old and new version in sealed, identical test rooms, plants fake secrets with unique markers, and shows whether the new version actually sent a secret out, which one, where to, and in what disguise, while the old version didn't. The output is checkable evidence instead of a score."

### 21.2 Questions examiners are likely to ask

| Question | Honest answer |
|---|---|
| Can your tool catch every malicious update? | No. It only sees behaviour that runs during the test. Delayed or environment-specific attacks can be missed. The report always states what was tested. |
| How is this different from Socket or GuardDog? | They mainly report capabilities or code patterns. We show an actual secret leaving, with its source and destination, compared with the old version. |
| Isn't sandboxing already done by OpenSSF? | Yes, sandboxing is not new. Our contribution is tagged canaries for source-to-destination evidence plus old-versus-new comparison for one specific update. |
| Why not use machine learning? | Published research (Draz 2026) shows ML on version features struggles to tell malicious updates from normal ones. We also lacked data and time. Rule-based evidence is explainable. |
| Did you run real malware? | No. All attack cases are harmless imitations written by us, using fake secrets and our own fake server. |
| What if the attacker encrypts the secret? | Our matching would likely miss it. That is a stated limitation. Other evidence, such as new contact with an unknown address, would still appear as 🟠. |
| Why compare with the old version at all? | Many packages legitimately use the network or read settings. Comparing removes behaviour the developer already accepted, which reduces false alarms. |
| How did you evaluate it? | On eight controlled test cases, including normal-but-tricky updates, with results recorded honestly. Optionally, a false-alarm check on real updates. |

---

## 22. Changes from the original problem statement (`FINAL PS.txt`)

| Original | Revised | Reason |
|---|---|---|
| Custom static data-flow engine as the core | Tagged canary tracing at runtime as the core; static scan as hints | Real JavaScript data-flow analysis is not feasible in four days. Canaries give clearer source-to-destination evidence. |
| Compare package code | Compare metadata, code **and** behaviour, including install time and new dependencies | The Axios attack lived entirely in a new dependency |
| ML risk scoring, ROC-AUC, temporal testing (original RQ4, RQ5) | Rule-based evidence levels; small controlled evaluation | No time, data or need for ML; Draz (2026) shows ML on version features is weak for same-package updates |
| Benchmark against Socket, MalPacDetector, ProfMal, Dependabot | Written comparison; optional GuardDog run | Most are not available to run on our test set |
| Next.js dashboard, PostgreSQL | Command-line tool + HTML/JSON reports; optional small web page | The research value is in the analysis |
| eBPF / system-call monitoring | Node.js recorder + network-isolated container + fake sink server | Feasible on GitHub Actions and understandable by beginners |
| Competitor table claimed version-specific data flow as unique | Adds OpenSSF Package Analysis, LavaMoat, Socket's update alerts and OSCAR; uniqueness narrowed to observed, source-tagged leak evidence per update | Honesty: those tools already cover parts of the idea |
| Five research questions, eight broad objectives | Three research questions, eight focused objectives | Must be answerable within the project |
| Title | **Unchanged** | The title is fixed and already matches the approach |

---

## 23. Facts to verify before the final report

- Sonatype 2026 figures (454,648 new malicious packages in 2025; 99%+ on npm; 1.233M cumulative): check wording against the original report.
- Draz (2026) figures (0.801 / 0.551 / F1 0.310 / 0.498): check against the published paper.
- Guo et al. (2026): the latest version evaluates 11 tools with 16 variants (the original statement said 8 tools / 13 variants) and carries an ACM DOI. Re-check all quoted figures against the latest version.
- Axios: CISA dates the malicious releases to 31 March 2026. The original statement's "CISA alert on 20 April 2026" date was not confirmed.
- Shai-Hulud (September 2025) "more than 500 packages": confirm against the CISA alert.
- GitHub Actions free-usage terms for public repositories: confirm before relying on them.

---

## 24. Key references

**Research**
1. Draz, M. M. (2026). *Version Context and Control Construction in Machine Learning Detection of Malicious Package Updates Across npm and PyPI.* Scientific Reports 16. https://doi.org/10.1038/s41598-026-71750-5
2. Wyss, E., Tassio, D., De Carli, L., Davidson, D. (2025). *Evaluating LLM-Based Detection of Malicious Package Updates in npm.* RAID 2025. https://doi.org/10.1109/RAID67961.2025.00047
3. Guo, W. et al. (2026). *Understanding NPM Malicious Package Detection: A Benchmark-Driven Empirical Analysis.* arXiv:2603.27549. https://arxiv.org/abs/2603.27549
4. Wang, J. et al. (2025). *MalPacDetector: An LLM-Based Malicious NPM Package Detector.* IEEE TIFS 20. https://doi.org/10.1109/TIFS.2025.3580336
5. Mehedi, S. T., Islam, C., Ramachandran, G., Jurdak, R. (2026). *DySec: A Machine Learning-Based Dynamic Analysis for Detecting Malicious Packages in PyPI Ecosystem.* IEEE TIFS 21. https://doi.org/10.1109/TIFS.2026.3654388
6. Huang, Y. et al. (2025). *ProfMal: Detecting Malicious NPM Packages by the Synergy between Static and Dynamic Analysis.* ASE 2025. https://doi.org/10.1109/ASE63991.2025.00042
7. Ferreira, G., Jia, L., Sunshine, J., Kästner, C. (2021). *Containing Malicious Package Updates in npm with a Lightweight Permission System.* ICSE 2021. https://arxiv.org/abs/2103.05769
8. *Towards Robust Detection of Open Source Software Supply Chain Poisoning Attacks in Industry Environments* (OSCAR) (2024). arXiv:2409.09356. https://arxiv.org/abs/2409.09356

**Existing tools**
- OpenSSF Package Analysis: https://github.com/ossf/package-analysis
- LavaMoat policies: https://lavamoat.github.io/guides/policy
- Socket for GitHub: https://docs.socket.dev/docs/socket-for-github
- GuardDog: https://github.com/DataDog/guarddog
- npm lifecycle scripts: https://docs.npmjs.com/cli/using-npm/scripts
- npm Registry API: https://api-docs.npmjs.com/

**Incidents**
- CISA, *Supply Chain Compromise Impacts Axios Node Package Manager*: https://content.govdelivery.com/accounts/USDHSCISA/bulletins/413c7a5
- Cyber Security Agency of Singapore, AD-2026-002 (Axios): https://www.csa.gov.sg/alerts-and-advisories/advisories/ad-2026-002/
- Cyber Security Agency of Singapore, AD-2026-009 (ChainDrop / Shai-Hulud): https://www.csa.gov.sg/alerts-and-advisories/advisories/ad-2026-009
- Trend Micro, Axios npm package compromise analysis: https://www.trendmicro.com/en_us/research/26/c/axios-npm-package-compromised.html

---

## 25. Glossary

| Term | Meaning |
|---|---|
| Package / dependency | Code written by others that your project uses |
| Transitive dependency | A dependency of a dependency |
| npm | The package system and registry for JavaScript |
| Tarball | The compressed file npm actually downloads for a package version |
| Update / version | A new release of a package, e.g. 2.4.0 → 2.4.1 |
| Lockfile (`package-lock.json`) | A file recording the exact versions a project installed |
| Install (lifecycle) script | Code a package runs automatically when installed (`postinstall` etc.) |
| Supply-chain attack | Attacking users through software they trust and install |
| Sandbox | A sealed test environment where code cannot harm anything real |
| Container (Docker) | A lightweight, isolated mini-computer used as the sandbox |
| Canary (honeytoken) secret | A fake secret planted to reveal whether something tries to steal it |
| Fake sink server | Our own server that receives all outgoing traffic from the sandbox and records it |
| Exfiltration | Sending stolen data out of a system |
| Obfuscation / encoding | Disguising code or data (e.g. Base64) to make it hard to recognise |
| Static analysis | Examining code without running it |
| Dynamic (behavioural) analysis | Running code and watching what it does |
| Differential analysis | Comparing old and new versions to find what changed |
| Test profile | A set of test conditions, e.g. "developer machine" or "CI server" |
| CI (continuous integration) | Automated build/test servers, such as GitHub Actions |
| False positive / false alarm | A harmless update wrongly flagged |
| False negative | A malicious update that was missed |
| GitHub Actions | Free throwaway cloud machines GitHub provides to run automated tasks |

---

## 26. Document history

| Version | Date | Change |
|---|---|---|
| 1.0 | 3 Dec 2026 | First revised brief: canary-traced differential execution adopted as the core idea |
| 1.1 | 3 Dec 2026 | Full specification: formal problem statement, attack forms, research gap mapping, comparison matrix, module-by-module design (M1 to M13), feature list (F1 to F14, O1 to O6), sandbox and tracing details, success criteria, risks, viva preparation |
