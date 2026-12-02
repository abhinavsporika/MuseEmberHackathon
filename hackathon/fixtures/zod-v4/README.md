# Seeded migration: Zod v3 -> v4 (Breaking API change)

Real upgrade, not a synthetic placeholder. Runs:

```sh
node dist/cli.js repair --repo . \
  --log fixtures/zod-v4/ci.log --diff fixtures/zod-v4/upgrade.diff \
  --package zod --version 4.0.0 --human-lines 8 \
  --failure-class breaking-api --mock      # remove --mock for a live fix
```

## What broke

`broken.ts` uses v3-only validation messages (`required_error` / `invalid_type_error` keys in `z.string({...})`). In v4 those keys are removed; the build fails with excess-property / type errors (see `ci.log`). The v4 form is a plain string message or `{ error: "…" }`.

The human fix is ~8 lines in one file, no manifest or config edits — exactly the Breaking-API shape: manifest edits are a hard fail, only code changes are allowed.

## Files

- `broken.ts` — pre-fix source (v3 style, fails on `@zod 4.0.0`)
- `ci.log` — failing build output
- `upgrade.diff` — lockfile diff `zod 3.23.8 -> 4.0.0`

`echo-a` fixtures stay as a minimal smoke test only.
