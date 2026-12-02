# final-demo — judge-ready ci-fix-agent

One-command terminal demo: fixes a real breaking build with 3 parallel Muse Ember workers.

## Run (60 seconds, no key, no Docker)

```bash
cd final-demo
./demo
```

That’s it. The judge sees 7 stages and ends on `fixed` with 3 workers fixing 3 Patro files.

Live mode (needs Wi-Fi + Docker + key):

```bash
export MUSE_EMBER_API_KEY=...
./demo --live
# or directly:
node dist/cli.js repair --repo broken-patro \
  --log fixtures/patro-zod-v4/ci.log --diff fixtures/patro-zod-v4/upgrade.diff \
  --package zod --version 4.0.0 --human-lines 30 --workers 3
```

Live CI dashboard (dependency-free, Muse Ember metrics — tokens, budget bar, attempts, PR status, auto-refresh):

```bash
cd final-demo
npm install
node dist/dashboard.js --port 3000
# then open http://127.0.0.1:3000/ in a browser. Metrics API: http://127.0.0.1:3000/api/metrics
# Or run + serve together (stays up after the run):
node dist/cli.js repair --repo broken-patro --log fixtures/patro-zod-v4/ci.log --diff fixtures/patro-zod-v4/upgrade.diff --package zod --version 4.0.0 --workers 3 --mock --dry-run --dashboard 3000
```

Each run writes a record to `runs/` (`CI_FIX_RUNS_DIR` to override); the dashboard reads it live. With no runs yet it shows an honest empty state, not fake numbers.

## What’s here

```
final-demo/
  demo                          ← the ONE executable the judge runs
  src/  dist/  package.json     ← ci-fix-agent (copied from hackathon/, extended mock)
  fixtures/
    ci.log upgrade.diff         ← tiny echo-a smoke (legacy)
    zod-v4/                     ← single-file zod example (legacy)
    patro-zod-v4/               ← THE demo case: 3 Patro files, zod 3.23.8 -> 4.0.0
      ci.log upgrade.diff      ← triage + slices input (3 errors, one per file)
      broken/                   ← pristine broken sources, demo resets from these
  broken-patro/                 ← abhinavsporika/patro clone, deliberately broken
    src/lib/profileSchema.ts
    src/lib/settingsSchema.ts
    src/lib/patternSchema.ts    ← the 3 broken files (legacy v3 params)
  COMPARE.md                    ← ci-fix-agent vs Dependabot vs SonarQube SAST
```

## The 7 demo stages

1. **Build** — `npm run build` proves the agent compiles.
2. **Tests** — 15 automated checks (budget, guards, triage, snippets).
3. **Triage + slices** — deterministic classifier + 24k context cap. Model sees slices, never whole repo.
4. **Guards** — valid fix passes; test edits, suppressions, downgrades blocked *before* any container runs.
5. **Budget** — hard 100k tokens/run + 200k/request guard. Abort = `capped`, no PR. Well under $10.
6. **Parallel workers** — resets 3 broken Patro files, runs `--workers 3 --mock --dry-run`. Each worker fixes 1 file, integrator merges, guards re-checked, mock container green → `fixed` + dry-run PR. This is the Muse Ember parallel-workers story.
7. **Recap** — one-screen summary + live commands.

Single-worker is the default CLI path; `--workers 3` is the same loop with fan-out. Both share budget, guards, container/PR gates.

## Custom broken-patro note

If you re-run `./demo`, stage 6 copies `fixtures/patro-zod-v4/broken/*.ts` back into `broken-patro/src/lib/` so the demo is always repeatable. To reset manually:

```bash
cp fixtures/patro-zod-v4/broken/*.ts broken-patro/src/lib/
```

Patro upstream: https://github.com/abhinavsporika/patro (local clone, offline after first fetch).
