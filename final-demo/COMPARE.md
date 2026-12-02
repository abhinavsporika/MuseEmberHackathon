# Head-to-head: ci-fix-agent vs Dependabot vs SonarQube SAST

Each tool solves a different problem. "Faster/smarter" below means *for the specific job of fixing a dependency-upgrade breakage*, not better in general.

| | ci-fix-agent | Dependabot | SonarQube SAST |
|---|---|---|---|
| Trigger | red CI after upgrade | new version / vuln | scan on push/PR |
| Fixes versions | yes (new version kept) | yes | no |
| Fixes breaking code | yes, model patch | no, human patches | no (security rules only) |
| Proves green first | yes, Docker test | no, PR is the test | no, static only |
| Opens PR | only when passing | always | no (or suggestions) |

## Why the agent is faster *for this job*

1. **Small context.** Slices cap at ~24k chars vs whole-repo SAST scans or full-log dumps. Fewer input tokens = cheaper, faster retries.
2. **Bounded work.** 3 attempts + 100k cap vs open-ended human queues (Dependabot PRs waiting red) or full-codebase SAST runs.
3. **Verify-first.** Container green before PR; Dependabot spends the PR itself as the test, so broken upgrades still wake reviewers.

## Why it is smarter *for this job*

1. **Upgrade-faithful.** Guards reject pin-back cheats that would mask the breakage.
2. **Test-safe.** Never edits tests/CI to fake green — a cheat both SAST-oriented fixers and free-form LLM loops can make.
3. **Honest cost.** Every request is charged; breaching the cap aborts with a `capped` log instead of quietly burning budget.

## What it does *not* replace

- Dependabot still wins at scale: always-on version tracking, grouped updates, zero marginal cost.
- SonarQube still wins at breadth: whole-codebase security and quality gates, compliance reporting.
- This agent wins at the narrow, high-leverage step between them: turn a red upgrade build into a green PR, under a hard budget.
