// PR opening via `gh`. Called only after the container test passes.
// No PR is ever opened on a capped/aborted run or a failed build.

import { spawnSync } from "node:child_process";

export function openPR(opts: { repo: string; branch: string; title: string; body: string; dryRun?: boolean }): string {
  if (opts.dryRun) return `dry-run: gh pr create --title "${opts.title}" --body-file - (skipped)`;
  const body = spawnSync(
    "gh",
    ["pr", "create", "--title", opts.title, "--body", opts.body, "--base", "main"],
    { cwd: opts.repo, encoding: "utf8", timeout: 60_000 },
  );
  if ((body.status ?? 1) !== 0) throw new Error(`gh pr create failed: ${(body.stderr ?? "").slice(0, 800)}`);
  return (body.stdout ?? "").trim();
}

export function createBranch(repo: string, branch: string): void {
  const r = spawnSync("git", ["checkout", "-b", branch], { cwd: repo, encoding: "utf8" });
  if ((r.status ?? 1) !== 0) throw new Error(`git checkout -b ${branch} failed: ${(r.stderr ?? "").slice(0, 400)}`);
}

export function commitAll(repo: string, message: string): void {
  for (const argv of [["add", "-A"], ["commit", "-m", message]]) {
    const r = spawnSync("git", argv, { cwd: repo, encoding: "utf8" });
    if ((r.status ?? 1) !== 0) throw new Error(`git ${argv.join(" ")} failed: ${(r.stderr ?? "").slice(0, 400)}`);
  }
}

export function pushBranch(repo: string, branch: string): void {
  const r = spawnSync("git", ["push", "-u", "origin", branch], {
    cwd: repo,
    encoding: "utf8",
    timeout: 60_000,
  });
  if ((r.status ?? 1) !== 0) throw new Error(`git push ${branch} failed: ${(r.stderr ?? "").slice(0, 800)}`);
}
