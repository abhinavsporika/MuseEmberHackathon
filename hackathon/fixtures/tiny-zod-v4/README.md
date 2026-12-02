# Tiny live-run case: zod 3.23.8 -> 4.0.0 in src/index.ts

Standalone minimal repo for one **real Muse Ember** run (needs key + Docker).
Patro is too heavy for the first live proof; this tiny repo is the target.

## Layout

- `repo/` — broken app under test (`package.json` zod ^4.0.0, `src/index.ts` v3 style, `tsconfig.json`)
- `ci.log` — `tsc` failure for `src/index.ts`
- `upgrade.diff` — lockfile diff `zod 3.23.8 -> 4.0.0`

## Run live (key + Docker required)

```sh
export MUSE_EMBER_API_KEY=...
docker info   # daemon must be running
npm install
npm run build

node dist/cli.js repair --repo fixtures/tiny-zod-v4/repo \
  --log fixtures/tiny-zod-v4/ci.log --diff fixtures/tiny-zod-v4/upgrade.diff \
  --package zod --version 4.0.0 --human-lines 8 \
  --failure-class breaking-api --test-cmd "npm ci --no-audit --no-fund && npm run build"
```

Expected live path: Ember patches `src/index.ts` to v4 (`{ error: "…" }`), guards pass (upgrade kept, no test/CI edits), Docker `npm ci && npm run build` goes green, branch pushed + `gh pr create` (add `--dry-run` to skip git/gh and only prove the fix).

Dry smoke without key/Docker:

```sh
node dist/cli.js repair --repo fixtures/tiny-zod-v4/repo \
  --log fixtures/tiny-zod-v4/ci.log --diff fixtures/tiny-zod-v4/upgrade.diff \
  --package zod --version 4.0.0 --human-lines 8 --mock --dry-run
```

(Mock returns no patches today, so this exits `not-fixed` — it only proves slicing/guards wiring. The live run is the proof.)
