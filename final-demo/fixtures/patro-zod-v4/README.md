# Patro + Zod v4 demo case

Three real Patro lib files, upgraded from `zod 3.23.8 → 4.0.0`.

- `broken-patro/src/lib/profileSchema.ts`
- `broken-patro/src/lib/settingsSchema.ts`
- `broken-patro/src/lib/patternSchema.ts`

Each uses v3-only `required_error` / `invalid_type_error` params.
In v4 those keys were removed — `tsc` fails with `required_error does not exist`.
The v4 form is a plain string or `{ error: "…" }`.

Run (from `final-demo/`):

    node dist/cli.js repair --repo broken-patro \
      --log fixtures/patro-zod-v4/ci.log --diff fixtures/patro-zod-v4/upgrade.diff \
      --package zod --version 4.0.0 --human-lines 30 --workers 3 --mock --dry-run

Or simply run the top-level `./demo` executable, which does this plus
build, guards, budget, and single-vs-parallel comparison.
