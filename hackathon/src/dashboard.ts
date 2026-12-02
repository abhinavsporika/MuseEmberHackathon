// Live CI dashboard: dependency-free HTTP server over run JSON files.
// Each `repair` run appends <runsDir>/<id>.json (see writeRunRecord in
// repair.ts). This server serves GET / (HTML) and GET /api/metrics so a
// judge can watch tokens, budget, attempts, guards and PR status live.
//
// Usage (standalone):  node dist/dashboard.js [--port 3000] [--runs-dir runs]
// Usage (with repair): node dist/cli.js repair ... --dashboard 3000
// Env: CI_FIX_DASHBOARD_PORT (default 3000), CI_FIX_RUNS_DIR (default runs)

import { createServer, type ServerResponse } from "node:http";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export interface DashboardOpts {
  port?: number;
  host?: string;
  runsDir?: string;
}

export interface RunRecord {
  id: string;
  startedAt: string;
  repo: string;
  package: string;
  version: string;
  workers: number;
  mock: boolean;
  ok: boolean;
  reason: string;
  tally: { total: number; input: number; output: number; usd: number; requests: number; attemptsUsed: number };
  prUrl?: string;
  failureClass?: string;
}

export function runsDir(): string {
  return process.env.CI_FIX_RUNS_DIR ?? "runs";
}

export function readRuns(dir: string): RunRecord[] {
  if (!existsSync(dir)) return [];
  let files: string[] = [];
  try { files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort(); } catch { return []; }
  const out: RunRecord[] = [];
  for (const f of files) {
    try {
      const r = JSON.parse(readFileSync(join(dir, f), "utf8")) as RunRecord;
      if (r && typeof r.id === "string" && typeof r.tally?.total === "number") out.push(r);
    } catch { /* skip unreadable run file */ }
  }
  return out.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

function html(runs: RunRecord[], dir: string): string {
  const latest = runs[0];
  const fixed = runs.filter((r) => r.ok).length;
  const tokens = runs.reduce((n, r) => n + r.tally.total, 0);
  const usd = runs.reduce((n, r) => n + r.tally.usd, 0);
  const budgetPct = latest ? Math.min(100, Math.round((latest.tally.total / 100000) * 100)) : 0;
  const rows = runs.slice(0, 20).map((r) => `<tr><td>${r.startedAt.replace("T", " ").slice(0, 19)}</td><td>${r.package}@${r.version}</td><td>${r.workers}w${r.mock ? " mock" : ""}</td><td>${r.ok ? "fixed" : "not-fixed"}</td><td>${r.tally.total.toLocaleString()}</td><td>$${r.tally.usd.toFixed(4)}</td><td>${r.tally.requests}</td><td>${r.tally.attemptsUsed}</td></tr>`).join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ci-fix-agent — live CI dashboard (Muse Ember)</title>
<style>body{font-family:system-ui,sans-serif;max-width:1000px;margin:24px auto;padding:0 16px}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ddd;padding:6px;text-align:left} .ok{color:green}.bad{color:#b00} .bar{background:#eee;height:10px} .fill{background:#28a745;height:10px}</style>
</head><body>
<h1>ci-fix-agent — live CI dashboard</h1>
<p>Model: <strong>muse-ember-1.0</strong> (Meta Model API) · runs dir: <code>${dir}</code> · auto-refresh <span id="t">5s</span></p>
${latest ? `<p>Latest: <strong>${latest.package}@${latest.version}</strong> — ${latest.ok ? '<span class="ok">fixed</span>' : '<span class="bad">not-fixed</span>'} · ${latest.tally.total.toLocaleString()} / 100,000 tokens (${budgetPct}%)</p><div class="bar"><div class="fill" style="width:${budgetPct}%"></div></div><p><small>${latest.reason.slice(0, 300)}</small></p>` : `<p class="bad">No runs yet in <code>${dir}</code> — run a repair first (see start commands below). Showing empty dashboard, not fake data.</p>`}
<h2>Totals (${runs.length} runs · ${fixed} fixed)</h2>
<p>Tokens: <strong>${tokens.toLocaleString()}</strong> · Spend (Ember rates): <strong>$${usd.toFixed(4)}</strong> · Budget cap: 100k/run, $9.50 max</p>
<table><tr><th>Started</th><th>Package</th><th>Workers</th><th>Status</th><th>Tokens</th><th>USD</th><th>Reqs</th><th>Attempts</th></tr>${rows || '<tr><td colspan="8">No data — awaiting first run.</td></tr>'}</table>
<h2>Start commands</h2>
<pre>cd final-demo
npm install
node dist/dashboard.js --port 3000
# then open the URL printed above in a browser.
# Or run + serve together:
node dist/cli.js repair --repo broken-patro --log fixtures/patro-zod-v4/ci.log --diff fixtures/patro-zod-v4/upgrade.diff --package zod --version 4.0.0 --workers 3 --mock --dry-run --dashboard 3000</pre>
<script>setInterval(()=>location.reload(),5000)</script>
</body></html>`;
}

function sendJson(res: ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

export function startDashboard(opts: DashboardOpts = {}) {
  const port = opts.port ?? Number(process.env.CI_FIX_DASHBOARD_PORT ?? "3000");
  const host = opts.host ?? "127.0.0.1";
  const dir = opts.runsDir ?? runsDir();
  const server = createServer((req, res) => {
    try {
      if (req.url === "/" || req.url === "/index.html") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(html(readRuns(dir), dir));
        return;
      }
      if (req.url === "/api/metrics") {
        const runs = readRuns(dir);
        sendJson(res, 200, { dir, count: runs.length, runs });
        return;
      }
      if (req.url === "/health") { sendJson(res, 200, { ok: true }); return; }
      res.writeHead(404); res.end("not found");
    } catch (e) {
      sendJson(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  });
  return new Promise<{ url: string; close: () => void }>((resolve) => {
    server.listen(port, host, () => {
      const url = `http://${host}:${port}`;
      console.log(`ci-fix dashboard: ${url}/  (runs: ${dir})`);
      resolve({ url, close: () => server.close() });
    });
  });
}

const invokedAsMain = process.argv[1]?.endsWith("dashboard.js");
if (invokedAsMain) {
  const portIdx = process.argv.indexOf("--port");
  const port = portIdx >= 0 ? Number(process.argv[portIdx + 1]) : Number(process.env.CI_FIX_DASHBOARD_PORT ?? "3000");
  const dirIdx = process.argv.indexOf("--runs-dir");
  startDashboard({ port, runsDir: dirIdx >= 0 ? process.argv[dirIdx + 1] : undefined }).catch((e) => {
    console.error(`dashboard failed: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
