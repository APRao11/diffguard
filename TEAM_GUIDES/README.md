# Team guides: overview

Root reference: `docs/PROJECT_BRIEF.md` (v1.1) plus the approved changes in `DECISIONS.md`.
Everyone must be able to explain the **whole** tool, not only their own day.

## How we work: a four-day relay

One member builds per day. Each member finishes their **whole** part on their day, pushes it under their own GitHub account, and leaves a clear handover so the next member can start immediately.

| Day | Member | Builds | End of day, this must work |
|---|---|---|---|
| 1 | **DS** | Foundation + static pipeline: project skeleton, data contracts, fetcher, metadata diff, code scanner, CLI, **all test fixtures T1–T8** | `compare … --static-only` on any fixture or published package prints metadata changes and code hints |
| 2 | **AN** | Runtime capture: fake secrets (canaries), recorder, fake sink server, runner in **local-demo mode**, safety switch, both profiles | A local-demo run of T4 produces raw logs in which the stolen fake secret is visible |
| 3 | **AU** | Evidence & report: canary tracer (all disguise forms), old-vs-new difference engine, verdicts, HTML + JSON report, `testsuite` command | Full end-to-end run on a laptop: T1–T8 give reports; results table written |
| 4 | **AP** | Sandbox & release: Docker sandbox (`--network none`), GitHub Actions workflows, real-package run, final validation, demo and viva material | Test suite green locally and in GitHub Actions; one real update analysed; demo ready |

Each day's work builds on the previous day's. Order of priority: on Day 3 evening the demo already works on a laptop; Day 4 adds the sandbox for real packages and polish. If Day 4's sandbox fails, the demo still works (local-demo mode).

## On your day

1. Morning: `git pull`, read the previous handover in `PROJECT_STATUS.md`, run its "prove it works" command.
2. Give your VS Code agent the start-of-day prompt in your guide.
3. Work directly on `main` (the relay means only one builder at a time, so no branches are needed). Commit at sensible milestones and push at least at midday and at the end.
4. Before your final push: `npm test` passes, your "done when" checks pass, `PROJECT_STATUS.md` handover written, `EVIDENCE_LOG.md` entry added.

## On the other days

- **The day before yours:** read your guide and the brief sections it lists.
- **The day after yours:** be reachable. If the next member finds a bug in your part, either fix it yourself (commit under your account) or explain it to them.
- **Every day:** run the latest `main`, understand what was added, and add to your viva notes. Everyone must be able to demo the whole tool.

## Cross-checks

| Checker | Checks | When |
|---|---|---|
| AN | DS's fixtures and contracts are usable | Start of Day 2 |
| AU | AN's logs: source, phase and package recorded correctly | Start of Day 3 |
| AP | AU's verdicts match brief §16.4 | Start of Day 4 |
| DS | Final run of the whole suite and the demo script | End of Day 4 |

## One-time setup (everyone, Windows)

1. Install **Git** (https://git-scm.com), **Node.js 22 LTS** (https://nodejs.org) and **VS Code**.
2. Accept the GitHub collaborator invitation for `APRao11/diffguard` (email, or github.com/APRao11/diffguard/invitations).
3. Tell Git who you are. Use your GitHub **private noreply email** from github.com/settings/emails, so your commits link to your profile:
   ```
   git config --global user.name  "<your GitHub username>"
   git config --global user.email "<id>+<username>@users.noreply.github.com"
   ```
4. Clone and open:
   ```
   git clone https://github.com/APRao11/diffguard.git
   cd diffguard
   code .
   ```
   The first push opens a browser window asking you to sign in to GitHub. Sign in yourself; never type your password or a token into the agent chat.
5. From Day 2 onwards: `npm install`, then `npm test`.

You do **not** need Docker on your laptop. Unknown third-party package code never runs on a laptop; it runs only in GitHub Actions. Locally we use `--static-only` and our own harmless fixtures in local-demo mode.

## If you are blocked

1. Write the blocker in `PROJECT_STATUS.md` → *Blocked*, with what you tried.
2. Ask the member who built the part you depend on.
3. Use the fallback in your guide. Finish what you can, so the next member is never left with nothing.

## Safety rules (brief §13)

- Never run a real or unknown third-party package on your laptop.
- Never put a real password, token or key anywhere in this project or in a test.
- Fixtures only "send" fake secrets to reserved test addresses (`*.test`, `example.com`).
- Never add repository secrets to the analysis workflow.
