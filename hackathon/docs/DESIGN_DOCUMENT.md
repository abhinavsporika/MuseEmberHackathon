# ci-fix-agent — Architecture & Design Document

*Submitted for the Muse Ember Hackathon | Expo: Muse Ember (muse-ember-1.0)*

## 1. Executive Summary

**Problem:** a dependency upgrade breaks Node/TypeScript CI (`zod 3.23.8 → 4.0.0`, `required_error` removed). Version bots (Dependabot) raise the version but cannot patch breaking call sites; SAST (SonarQube) never reads the upgrade diff. The build stays red until a human adapts the code.

**Solution:** a local CLI agent that slices the error log and lockfile diff, proposes a minimal adaptation with Muse Ember, enforces eval guards, proves the fix green in Docker, and opens a PR only on green. 3 attempts max, then human review.

## 2. Use of Meta AI Tooling

- **Model:** `muse-ember-1.0` only (Expo proof: Muse trajectory export). Scaffold written under Ember turns in the authoring session.
- **API:** Meta Model API `https://api.meta.ai/v1` (OpenAI-compatible `/chat/completions`); key via `MUSE_EMBER_API_KEY` (falls back to `MODEL_API_KEY`), base URL via `MUSE_EMBER_BASE_URL`. Docs: dev.meta.ai.
- **Harness:** Muse Code, TypeScript/Node 20+ runtime (no Python). No `search_grounding` dependency — CI repair needs local log/diff context, not web facts.
- **Spend control:** primary hard cap **100k tokens/run** (input incl. cached + output) with a 200k/request guard; secondary USD stop at $9.50 using Ember rates ($0.10 input, $0.004 cached, $0.50 output per M) via `CI_FIX_INPUT_PER_M` / `CI_FIX_OUTPUT_PER_M` overrides. Spark rates and output-cheaper-than-input accounting are rejected.

## 3. Technical Depth

Flow (single-worker default): `CLI → slices (8k log + 8k diff) → Ember (WorkerChangeList patches) → guards → Docker install+build+test → gh PR on green`. Guards block downgrades (upgrade-preserved), test/CI edits, test skipping (`.skip()`/`.only()`), config tampering (tsconfig strictness, eslint, script rewrites), manifest edits outside Missing-dependency, suppressions (`@ts-ignore`, `as any`), and oversized diffs. The loop is deterministic (3 tries with verifier feedback), not a second LLM grader. Opt-in `--workers N`: deterministic triage (breaking-api / missing-dependency / import-config; peer/lockfile routed out) + ±40-line per-file fan-out (parallel via `Promise.all`) + serial integrator (conflicts = failure), sharing the same budget/guards/container/PR gate. The offline judge demo (`final-demo/demo`) runs `--workers 3 --mock --dry-run`: parallel mock workers, mock container — no model call, no Docker. Live mode (`--live`) runs the same fan-out against `muse-ember-1.0` with Docker proof.

## 4. Repository

```text
ci-fix-agent/
  src/ tokenBudget.ts slices.ts guards.ts container.ts llm.ts repair.ts pr.ts cli.ts
  fixtures/ ci.log upgrade.diff (echo-a smoke) zod-v4/ (seeded breaking-API case)
  docs/DESIGN_DOCUMENT.md
```

Pending: fold the Nov 25 harness `eval/` assets (`fixture-schema.json`, `ci-failures.json`, `EMBER.md`, mining script) into this tree once located — one repo for demo and submission.

## 5. Submission Checklist

- [x] Public repo + README with setup and demo commands
- [x] Trajectory export proving Ember authorship (local `muse export` JSON)
- [ ] 3-minute demo video (record `bash ../ci-fix-agent-demo/demo.sh` + live Zod run)
- [ ] Model API usage screenshot, Nov 23–Dec 2, ≤ $10
- [ ] Harness `eval/` merged (see §4)
