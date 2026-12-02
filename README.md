# MuseEmberHackathon — AI-Powered CI-CD Failure Analyzer (`ci-fix-agent`)

AI-powered CI-CD failure analyzer that repairs CI broken by dependency upgrades. A deterministic triage + parallel Muse Ember workers propose minimal patches, guards block cheats, Docker proves green, and a PR opens only on green.

## Problem

A dependency upgrade (`zod 3.23.8 → 4.0.0`) breaks Node/TypeScript CI (`required_error` removed). Version bots raise the version but can't patch breaking call sites; SAST never reads the upgrade diff. The build stays red until a human adapts the code. This agent does that adaptation under a hard budget.

## What it does

`CLI → slices (log tail + lockfile diff) → triage → parallel Ember workers → guards → Docker install+build+test → gh PR on green`. Up to 3 attempts, 100k tokens/run hard cap (200k/request guard, $9.50 USD stop), PR only when the container proof passes. Scope: npm/TypeScript (the hackathon track); one seeded demo case (Patro `zod` v4). No measured success rate / time-saved study in this repo.

## Meta AI tooling

- **Model only:** `muse-ember-1.0` via [Meta Model API](https://dev.meta.ai/docs) `https://api.meta.ai/v1` (`/chat/completions`).
- **Env:** `MUSE_EMBER_API_KEY` (fallback `MODEL_API_KEY`), `MUSE_EMBER_BASE_URL`, `MUSE_EMBER_MODEL` (default `muse-ember-1.0`).
- **Harness:** Muse Code, TypeScript / Node 20+ (no Python). No `search_grounding` — repair uses local log/diff context.
- **Offline demo makes no model call** (`--mock`); live mode calls Ember.

## Quick start

### Offline judge demo (no key, no Docker, 60s)

```bash
cd final-demo
./demo
```

Stages: build → 13 agent tests → triage/slices → guards → budget → parallel **mock** workers → recap. Ends `fixed` (dry-run) on the 3 Patro files. Start: `cd final-demo && ./demo`, then open the terminal output/error (there are no code steps to open).

### Live repair (needs Wi-Fi + Docker + key)

```bash
export MUSE_EMBER_API_KEY=...
cd final-demo
./demo --live
# or directly:
node dist/cli.js repair --repo broken-patro \
  --log fixtures/patro-zod-v4/ci.log --diff fixtures/patro-zod-v4/upgrade.diff \
  --package zod --version 4.0.0 --human-lines 30 --workers 3
```

Single-worker (default) and `--workers N` share the same budget, guards, container, and PR gate. Full rules (eval contract): see [hackathon/README.md](hackathon/README.md).

## Sample result

```
node dist/cli.js repair --repo broken-patro \
  --log fixtures/patro-zod-v4/ci.log --diff fixtures/patro-zod-v4/upgrade.diff \
  --package zod --version 4.0.0 --human-lines 30 --workers 3 --mock --dry-run
→ fixed (3 mock workers, guards passed, mock container skipped, dry-run PR)
```

Real-run proof (trajectory export + API usage screenshot) is **not yet in the repo** — the design doc checklist marks both pending. The offline demo is the only end-to-end evidence today.

## Repo layout

- `final-demo/` — judge-ready offline demo (mock + optional live). Target repo: `broken-patro/` (clone of `abhinavsporika/patro`).
- `hackathon/` — the `ci-fix-agent` package (`src/` = tokens, slices, guards, container, LLM, repair loop, workers).
- `docs/DESIGN_DOCUMENT.md` (in each) — architecture, Meta tooling, submission checklist.

## Safety (and its limits)

Guards block downgrade/pin-back (upgrade must stay installed), test/CI edits, test skipping, `tsconfig`/eslint/script tampering, `@ts-ignore` / `as any` suppressions, and oversized diffs. Out of scope: peer/lockfile conflicts are routed out (no auto-fix), and only npm/TS is covered.
