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
  attempt?: number;
}

export async function runWorkers(snippets: FileSnippet[], ctx: WorkerContext): Promise<CandidatePatch[][]> {
  const attempt = ctx.attempt ?? 1;
  // Workers run concurrently (Promise.all) and share the run budget.
  return Promise.all(
    snippets.map(async (s) => {
      const cushion = `${ctx.modelContext}\n\n--- ${s.path} (lines ${s.startLine}-${s.endLine}) ---\n${s.snippet}`;
      let fix: { patches: CandidatePatch[]; summary: string };
      if (ctx.mock) {
        const perFile = mockFixForFile(s.path);
        fix = perFile.patches.length
          ? perFile
          : (() => {
              void mockFix;
              return mockFix(cushion);
            })();
      } else {
        fix = await requestFix(cushion, { budget: ctx.budget }, attempt);
      }
      return fix.patches.filter((p) => p.path && typeof p.newContent === "string");
    }),
  );
}
