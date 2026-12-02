// One Ember worker per referenced file. All workers share the run's
// TokenBudget (shared cap across workers); outputs are validated against
// the WorkerChangeList contract before integration.

import type { TokenBudget } from "../tokenBudget.js";
import type { FileSnippet } from "../sliceSnippets.js";
import type { CandidatePatch } from "../guards.js";
import { requestFix, mockFix, mockFixForFile } from "../llm.js";

export interface WorkerContext {
  modelContext: string;
  budget: TokenBudget;
  mock?: boolean;
}

export async function runWorkers(snippets: FileSnippet[], ctx: WorkerContext): Promise<CandidatePatch[][]> {
  const out: CandidatePatch[][] = [];
  for (let i = 0; i < snippets.length; i += 1) {
    const s = snippets[i];
    const fileCtx = `${ctx.modelContext}\n\n--- ${s.path} (lines ${s.startLine}-${s.endLine}) ---\n${s.snippet}`;
    let fix: { patches: CandidatePatch[]; summary: string };
    if (ctx.mock) {
      const perFile = mockFixForFile(s.path);
      fix = perFile.patches.length
        ? perFile
        : (() => {
            void mockFix;
            return mockFix(fileCtx);
          })();
    } else {
      fix = await requestFix(fileCtx, { budget: ctx.budget }, i + 1);
    }
    out.push(fix.patches.filter((p) => p.path && typeof p.newContent === "string"));
  }
  return out;
}
