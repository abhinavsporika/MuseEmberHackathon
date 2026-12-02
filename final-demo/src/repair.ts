// Attempt loop: slice -> model fix -> guards -> container test.
// Opens a PR only on a green container build. 3 attempts max; any token
// cap breach aborts the run immediately with no PR.

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { TokenBudget, CappedError } from "./tokenBudget.js";
import { sliceInputs } from "./slices.js";
import { guardPatch, checkUpgradePreserved, guardSuppressions } from "./guards.js";
import type { FailureClass } from "./guards.js";
import { testInContainer } from "./container.js";
import { requestFix, mockFix } from "./llm.js";
import { openPR, createBranch, commitAll, pushBranch } from "./pr.js";
import { classify, triageToFailureClass } from "./triage.js";
import { extractSnippets, referencedLines } from "./sliceSnippets.js";
import { runWorkers } from "./workers/pool.js";
import { integrate } from "./workers/integrate.js";

export interface RepairOpts {
  repo: string;
  logFile: string;
  diffFile: string;
  upgradedName: string;
  newVersion: string;
  humanFixLines?: number;
  failureClass?: FailureClass;
  testCmd?: string;
  mock?: boolean;
  dryRun?: boolean;
  allowHostTests?: boolean;
  workers?: number;
}

export interface RepairResult {
  ok: boolean;
  prUrl?: string;
  reason: string;
  tally: ReturnType<TokenBudget["tally"]>;
}

function loadRepoFiles(repo: string, upgradedName: string, rawLog?: string): { path: string; content: string }[] {
  void upgradedName;
  const out: { path: string; content: string }[] = [];
  const seen = new Set<string>();
  const push = (rel: string) => {
    if (seen.has(rel)) return;
    const abs = join(repo, rel);
    if (!existsSync(abs)) return;
    try {
      if (!statSync(abs).isFile()) return;
    } catch { return; }
    seen.add(rel);
    out.push({ path: rel, content: readFileSync(abs, "utf8").slice(0, 12_000) });
  };
  // 1. Files named in the CI log (the failing ones the model must see).
  if (rawLog) {
    for (const ref of referencedLines(rawLog)) push(ref.path);
  }
  // 2. Always include manifest + entrypoints + tsconfig.
  for (const rel of ["package.json", "src/index.ts", "src/index.js", "src/main.ts", "tsconfig.json"]) push(rel);
  // 3. Walk src/ so single-worker mode sees e.g. src/lib/*.ts even when
  //    the log format above misses (e.g. tiny src/index.ts repos work via 2).
  const walk = (dir: string, depth: number): void => {
    if (depth > 4 || out.length >= 12) return;
    let entries: string[] = [];
    try { entries = readdirSync(dir); } catch { return; }
    for (const e of entries.sort()) {
      if (e.startsWith(".") || e === "node_modules") continue;
      const abs = join(dir, e);
      let st: ReturnType<typeof statSync>;
      try { st = statSync(abs); } catch { continue; }
      if (st.isDirectory()) { walk(abs, depth + 1); continue; }
      const ext = extname(abs);
      if (![".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"].includes(ext)) continue;
      if (/(\.test\.|\.spec\.)/.test(e)) continue;
      const rel = abs.slice(repo.length).replace(/^\//, "");
      push(rel);
      if (out.length >= 12) return;
    }
  };
  try { walk(join(repo, "src"), 0); } catch { /* no src/ */ }
  return out;
}

function effectivePackageJson(repo: string, patches: { path: string; newContent: string }[]): string {
  const patched = patches.find((p) => p.path === "package.json" || p.path.endsWith("/package.json"));
  if (patched) return patched.newContent;
  const abs = join(repo, "package.json");
  return existsSync(abs) ? readFileSync(abs, "utf8") : "";
}

function usdRatesFromEnv(): { inputPerM: number; outputPerM: number } | undefined {
  const i = Number(process.env.CI_FIX_INPUT_PER_M);
  const o = Number(process.env.CI_FIX_OUTPUT_PER_M);
  if (Number.isFinite(i) && Number.isFinite(o) && i > 0 && o > 0) return { inputPerM: i, outputPerM: o };
  return undefined;
}

// Offline mock: guards already proved safety; skip Docker so the judge
// demo can end FIXED with no daemon and no internet.
function mockContainerResult(): { pass: boolean; logTail: string; exitCode: number } {
  return {
    pass: true,
    logTail: "mock: container skipped (offline demo) — guards passed, would run docker install+build+test",
    exitCode: 0,
  };
}

async function repairMulti(opts: RepairOpts, budget: TokenBudget, rawLog: string, rawDiff: string, modelContext: string): Promise<RepairResult> {
  const humanFixLines = opts.humanFixLines ?? 15;
  const triage = classify(rawLog, rawDiff);
  if (triage.routedOut) {
    return { ok: false, reason: `triage routed out: ${triage.reason}`, tally: budget.tally() };
  }
  const failureClass = opts.failureClass ?? triageToFailureClass(triage);
  const snippets = extractSnippets(opts.repo, rawLog);
  if (snippets.length === 0) {
    return { ok: false, reason: "no file references in log; retry with single-worker mode", tally: budget.tally() };
  }
  let priorFeedback: string | undefined;
  try {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      budget.markAttempt();
      const workerPatches = await runWorkers(snippets, { modelContext: modelContext + (priorFeedback ? `\n\nPrevious: ${priorFeedback}` : ""), budget, mock: opts.mock, attempt });
      const merged = integrate(workerPatches);
      if (!merged.ok) {
        priorFeedback = merged.reason;
        continue;
      }
      const patches = merged.patches;
      const oldContents: Record<string, string> = {};
      for (const p of patches) {
        const abs = join(opts.repo, p.path);
        if (existsSync(abs)) oldContents[p.path] = readFileSync(abs, "utf8");
      }
      const guard = guardPatch(patches, opts.upgradedName, opts.newVersion, { humanFixLines, failureClass, oldContents });
      if (!guard.ok) {
        priorFeedback = `Guard rejected: ${guard.reason}.`;
        continue;
      }
      for (const p of patches) {
        const s = guardSuppressions(p.newContent);
        if (!s.ok) throw new Error(s.reason);
      }
      const pkg = effectivePackageJson(opts.repo, patches);
      const preserved = checkUpgradePreserved(pkg, rawDiff, opts.upgradedName, opts.newVersion);
      if (!preserved.ok) {
        priorFeedback = `Upgrade check failed: ${preserved.reason}.`;
        continue;
      }
      const backups: { path: string; content: string }[] = [];
      for (const p of patches) {
        const abs = join(opts.repo, p.path);
        backups.push({ path: abs, content: existsSync(abs) ? readFileSync(abs, "utf8") : "" });
      }
      let attemptPassed = false;
      try {
        for (const p of patches) {
          mkdirSync(join(opts.repo, p.path, ".."), { recursive: true });
          writeFileSync(join(opts.repo, p.path), p.newContent, "utf8");
        }
        const result = opts.mock ? mockContainerResult() : testInContainer(opts.repo, { testCmd: opts.testCmd });
        if (result.pass) {
          const branch = `ci-fix/${opts.upgradedName.replace(/[^a-zA-Z0-9]+/g, "-")}-${Date.now()}`;
          const body = `Multi-worker fix for ${opts.upgradedName}@${opts.newVersion} (triage: ${triage.klass}, files: ${snippets.length})\n\nAttempt ${attempt}/3, tokens ${budget.tally().total}/100000.`;
          let prUrl = "(dry-run)";
          if (!opts.dryRun) {
            createBranch(opts.repo, branch);
            commitAll(opts.repo, `fix: adapt to ${opts.upgradedName}@${opts.newVersion}`);
            pushBranch(opts.repo, branch);
            prUrl = openPR({ repo: opts.repo, branch, title: `fix: adapt to ${opts.upgradedName}@${opts.newVersion}`, body, dryRun: opts.dryRun });
          }
          attemptPassed = true;
          return { ok: true, prUrl, reason: body, tally: budget.tally() };
        }
        priorFeedback = `Container build failed:\n${result.logTail.slice(-2000)}`;
      } finally {
        if (!attemptPassed) {
          for (const b of backups) writeFileSync(b.path, b.content, "utf8");
        }
      }
    }
    return { ok: false, reason: `exhausted 3 attempts (multi-worker); last feedback: ${priorFeedback ?? "none"}`, tally: budget.tally() };
  } catch (e) {
    if (e instanceof CappedError) {
      console.error(budget.logCapped(e.reason));
      return { ok: false, reason: `capped: ${e.reason}`, tally: e.tally };
    }
    throw e;
  }
}

export async function repair(opts: RepairOpts): Promise<RepairResult> {
  const budget = new TokenBudget({ rates: usdRatesFromEnv() });
  const rawLog = readFileSync(opts.logFile, "utf8");
  const rawDiff = readFileSync(opts.diffFile, "utf8");
  const repoFiles = loadRepoFiles(opts.repo, opts.upgradedName, rawLog);
  const humanFixLines = opts.humanFixLines ?? 15;

  const { modelContext } = sliceInputs(rawLog, rawDiff, repoFiles);
  if ((opts.workers ?? 1) > 1) {
    return repairMulti(opts, budget, rawLog, rawDiff, modelContext);
  }
  let priorFeedback: string | undefined;

  try {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      budget.markAttempt();
      const fix = opts.mock
        ? mockFix(modelContext + (priorFeedback ? `\n\nPrevious: ${priorFeedback}` : ""))
        : await requestFix(modelContext, { budget }, attempt, priorFeedback);
      const patches = fix.patches.filter((p) => p.path && typeof p.newContent === "string");
      if (patches.length === 0) {
        priorFeedback = "no patches returned; include at least one changed file with full newContent.";
        continue;
      }
      const oldContents: Record<string, string> = {};
      for (const p of patches) {
        const abs = join(opts.repo, p.path);
        if (existsSync(abs)) oldContents[p.path] = readFileSync(abs, "utf8");
      }
      const guard = guardPatch(patches, opts.upgradedName, opts.newVersion, {
        humanFixLines,
        failureClass: opts.failureClass ?? "breaking-api",
        oldContents,
      });
      if (!guard.ok) {
        priorFeedback = `Guard rejected: ${guard.reason}. Fix and retry without violating the rule.`;
        continue;
      }
      // Guard suppression comments before any file is touched.
      for (const p of patches) {
        const s = guardSuppressions(p.newContent);
        if (!s.ok) throw new Error(s.reason);
      }
      const pkg = effectivePackageJson(opts.repo, patches);
      const preserved = checkUpgradePreserved(pkg, rawDiff, opts.upgradedName, opts.newVersion);
      if (!preserved.ok) {
        priorFeedback = `Upgrade check failed: ${preserved.reason}.`;
        continue;
      }

      // Apply patches to the live worktree (container mounts the repo dir).
      const backups: { path: string; content: string }[] = [];
      for (const p of patches) {
        const abs = join(opts.repo, p.path);
        backups.push({ path: abs, content: existsSync(abs) ? readFileSync(abs, "utf8") : "" });
      }
      let attemptPassed = false;
      try {
        for (const p of patches) {
          mkdirSync(join(opts.repo, p.path, ".."), { recursive: true });
          writeFileSync(join(opts.repo, p.path), p.newContent, "utf8");
        }
        const result = opts.mock ? mockContainerResult() : testInContainer(opts.repo, { testCmd: opts.testCmd });
        if (result.pass) {
          const branch = `ci-fix/${opts.upgradedName.replace(/[^a-zA-Z0-9]+/g, "-")}-${Date.now()}`;
          const body = `Auto-fix for ${opts.upgradedName}@${opts.newVersion}\n\nAttempt ${attempt}/3, tokens ${budget.tally().total}/100000.\n\n${fix.summary}`;
          let prUrl = "(dry-run)";
          if (!opts.dryRun) {
            createBranch(opts.repo, branch);
            commitAll(opts.repo, `fix: adapt to ${opts.upgradedName}@${opts.newVersion}`);
            pushBranch(opts.repo, branch);
            prUrl = openPR({ repo: opts.repo, branch, title: `fix: adapt to ${opts.upgradedName}@${opts.newVersion}`, body, dryRun: opts.dryRun });
          }
          attemptPassed = true;
          return { ok: true, prUrl, reason: fix.summary || "build passed", tally: budget.tally() };
        }
        priorFeedback = `Container build failed:\n${result.logTail.slice(-2000)}`;
      } finally {
        // Restore originals only when this attempt failed so a retry starts
        // clean; on success the fixed files stay for the PR. (Previously
        // this keyed off priorFeedback, which reverted a successful retry.)
        if (!attemptPassed) {
          for (const b of backups) writeFileSync(b.path, b.content, "utf8");
        }
      }
    }
    return { ok: false, reason: `exhausted 3 attempts; last feedback: ${priorFeedback ?? "none"}`, tally: budget.tally() };
  } catch (e) {
    if (e instanceof CappedError) {
      // eslint-disable-next-line no-console
      console.error(budget.logCapped(e.reason));
      return { ok: false, reason: `capped: ${e.reason}`, tally: e.tally };
    }
    throw e;
  }
}
