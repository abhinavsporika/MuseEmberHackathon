# ci-fix-agent

Muse Ember agent that fixes CI builds broken by Node/TypeScript dependency upgrades. It slices the error log and lockfile diff, proposes a minimal fix (dependency pins for the *new* version + code patches for breaking API changes), tests it in Docker, and opens a PR only when the build passes.

## Rules (eval contract)

- Fix repertoire: patch code for breaking API changes; add a missing dependency to the manifest; sync an override or lockfile entry to the **new** version.
- **Upgrade preserved:** the new version must still be installed. Pinning/downgrading the upgraded package back fails the eval.
- No test or CI-config edits, no `@ts-ignore` / `eslint-disable` / `as any`, no test skipping (`.skip()` / `.only()` / `xit` / `fit`).
- Manifest edits only for missing-dependency; config tampering (tsconfig strictness, eslint, script rewrites) is banned.
- Diff cap: `max(50 lines, 2x the human fix)`.
- Up to **3 attempts** per run, then human review.
- **Token budget (hard):** 100k tokens/run total (input incl. cached + output, across all workers and attempts). No single request may exceed 200k input tokens (above that the whole request bills at 3x, so it is refused). On exceed: abort the run, no further attempts, no PR, log as `capped` with the tally. Well under the $10 budget.

## Usage

```sh
npm install
npm run build

export MUSE_EMBER_API_KEY=...        # or --mock for demos
export MUSE_EMBER_MODEL=muse-ember-1.0

node dist/cli.js repair \
  --repo /path/to/repo \
  --log ci.log --diff upgrade.diff \
  --package echo-a --version 2.0.0 \
  --human-lines 15 \
  --test-cmd "npm test" \
  [--dry-run]
```

The container step runs `docker run --rm -v <repo>:/work -w /work node:20-alpine sh -c "<testCmd>"` (override image with `CI_FIX_IMAGE`). Default pipeline is install + build + test. Candidates are applied to the worktree, tested, and reverted on failure; `gh pr create` runs only on a green build. Single-worker is the default and the demo path; `--workers N` (N>1) adds deterministic triage + per-file fan-out with the same guards/container/PR gate.

## Demo without an API key

```sh
node dist/cli.js repair --repo . --log fixtures/ci.log --diff fixtures/upgrade.diff --package echo-a --version 2.0.0 --mock
node dist/cli.js --help
npm run build && node --test dist/*.test.js
```

## Layout

- `src/tokenBudget.ts` — 100k run cap + 200k request guard + `capped` logging
- `src/slices.ts` — bounded log tail + lockfile diff summary
- `src/guards.ts` — upgrade-preserved / test+CI / suppression / diff-cap checks
- `src/container.ts` — Docker-only test execution
- `src/llm.ts` — Ember chat client (accounted through the budget)
- `src/repair.ts` — single-worker 3-attempt loop (default) + opt-in multi-worker path, PR only on green
- `src/triage.ts`, `src/sliceSnippets.ts`, `src/workers/` — triage, ±40-line snippets, fan-out pool, serial integrator
- `src/workerSchema.ts` — WorkerChangeList output contract
- `src/pr.ts` — `git` branch/commit + `gh pr create`
