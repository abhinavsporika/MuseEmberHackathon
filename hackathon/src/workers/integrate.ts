// Serial integrator: merge per-worker change lists onto one tree.
// Conflicting edits (two patches for the same path) = failure; the caller
// retries with feedback or, after the last attempt, gives up.

import type { CandidatePatch } from "../guards.js";

export interface Integration {
  ok: boolean;
  patches: CandidatePatch[];
  reason?: string;
}

export function integrate(workerPatches: CandidatePatch[][]): Integration {
  const seen = new Map<string, number>();
  const merged: CandidatePatch[] = [];
  for (const list of workerPatches) {
    for (const p of list) {
      const key = p.path;
      if (seen.has(key)) {
        return { ok: false, patches: [], reason: `conflicting edits to ${key} (workers ${seen.get(key)} + current)` };
      }
      seen.set(key, merged.length + 1);
      merged.push(p);
    }
  }
  if (merged.length === 0) return { ok: false, patches: [], reason: "workers returned no patches" };
  return { ok: true, patches: merged };
}
