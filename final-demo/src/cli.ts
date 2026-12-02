#!/usr/bin/env node
import { repair } from "./repair.js";
import { startDashboard, runsDir } from "./dashboard.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FailureClass } from "./guards.js";

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(name);
  if (i === -1) return def;
  return process.argv[i + 1] ?? def;
}
function has(name: string): boolean {
  return process.argv.includes(name);
}

async function main(): Promise<void> {
  if (has("--help") || has("-h") || process.argv.length < 3) {
    process.stdout.write(`ci-fix repair --repo <path> --log <ci.log> --diff <lockfile.diff> --package <name> --version <new-version> [--human-lines N] [--failure-class breaking-api|missing-dependency|import-config] [--workers N] [--test-cmd "npm test"] [--mock] [--dry-run] [--dashboard [PORT]]\n\nEnv: MUSE_EMBER_API_KEY (or MODEL_API_KEY), MUSE_EMBER_BASE_URL, MUSE_EMBER_MODEL (default muse-ember-1.0)\nToken budget: 100k/run hard stop, 200k/request guard, 3 attempts max.\nManifest edits allowed only for missing-dependency. Container: install + build + test. --workers>1 uses triage + fan-out (single-worker default).\nDashboard: --dashboard [PORT] starts a live metrics page (default 3000) and stays up after the run. Standalone: node dist/dashboard.js --port 3000. Metrics: /api/metrics. Runs stored in runs/ (CI_FIX_RUNS_DIR).\n`);
    return;
  }
  const repo = arg("--repo") ?? process.cwd();
  const logFile = arg("--log") ?? "ci.log";
  const diffFile = arg("--diff") ?? "upgrade.diff";
  const upgradedName = arg("--package") ?? "";
  const newVersion = arg("--version") ?? "";
  if (!upgradedName || !newVersion) {
    process.stderr.write("error: --package and --version are required\n");
    process.exit(2);
  }
  const fc = (arg("--failure-class", "breaking-api") ?? "breaking-api") as FailureClass;
  const dashboardIdx = process.argv.indexOf("--dashboard");
  const dashboardPort = dashboardIdx >= 0 ? Number(arg("--dashboard", "3000") ?? "3000") : 0;
  const dash = dashboardPort > 0 ? await startDashboard({ port: dashboardPort }) : null;
  if (dash) console.log(`Open the dashboard: ${dash.url}/`);
  const startedAt = new Date().toISOString();
  const result = await repair({
    repo,
    logFile,
    diffFile,
    upgradedName,
    newVersion,
    humanFixLines: Number(arg("--human-lines", "15")),
    failureClass: fc,
    workers: Number(arg("--workers", "1")),
    testCmd: arg("--test-cmd"),
    mock: has("--mock"),
    dryRun: has("--dry-run") || has("--mock"),
  });
  const t = result.tally;
  try {
    const dir = runsDir();
    mkdirSync(dir, { recursive: true });
    const id = `${startedAt.replace(/[:.]/g, "-")}-${upgradedName.replace(/[^a-zA-Z0-9]+/g, "-")}-${process.pid}`;
    writeFileSync(join(dir, `${id}.json`), JSON.stringify({ id, startedAt, repo, package: upgradedName, version: newVersion, workers: Number(arg("--workers", "1")), mock: has("--mock"), ok: result.ok, reason: result.reason, tally: t, prUrl: result.prUrl, failureClass: fc }, null, 2));
  } catch (e) {
    console.error(`dashboard: failed to write run record: ${e instanceof Error ? e.message : String(e)}`);
  }
  const line = `${result.ok ? "fixed" : "not-fixed"} reason=${result.reason} tokens=${t.total}/100000 input=${t.input} output=${t.output} usd=${t.usd.toFixed(4)} requests=${t.requests} attempts=${t.attemptsUsed}${result.prUrl ? ` pr=${result.prUrl}` : ""}`;
  (result.ok ? process.stdout : process.stderr).write(line + "\n");
  if (dash) {
    console.log(`Dashboard stays up at ${dash.url}/ (Ctrl-C to stop). Metrics: ${dash.url}/api/metrics`);
    await new Promise<void>(() => {});
  }
  process.exit(result.ok ? 0 : 1);
}

main().catch((e: unknown) => {
  process.stderr.write(`fatal: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(3);
});
