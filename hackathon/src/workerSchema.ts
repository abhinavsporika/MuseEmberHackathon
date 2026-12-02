// Worker output contract: the change-list JSON the model must return.
// Enforced in llm.ts before any patch reaches guards.

export const WORKER_OUTPUT_SCHEMA = {
  $schema: "http://json-schema.org/draft-07/schema#",
  title: "WorkerChangeList",
  type: "object",
  properties: {
    patches: {
      type: "array",
      items: {
        type: "object",
        properties: {
          path: { type: "string", minLength: 1 },
          newContent: { type: "string" },
        },
        required: ["path", "newContent"],
        additionalProperties: false,
      },
    },
    summary: { type: "string" },
  },
  required: ["patches"],
} as const;

export interface WorkerOutput {
  patches: { path: string; newContent: string }[];
  summary: string;
}

export function validateWorkerOutput(value: unknown): WorkerOutput {
  if (typeof value !== "object" || value === null) throw new Error("worker output must be an object");
  const v = value as Record<string, unknown>;
  if (!Array.isArray(v.patches)) throw new Error("worker output missing patches[]");
  for (const p of v.patches) {
    if (typeof p !== "object" || p === null) throw new Error("patch must be an object");
    const q = p as Record<string, unknown>;
    if (typeof q.path !== "string" || q.path.length === 0) throw new Error("patch.path required");
    if (typeof q.newContent !== "string") throw new Error("patch.newContent required");
  }
  const summary = typeof v.summary === "string" ? v.summary : "";
  return { patches: v.patches as WorkerOutput["patches"], summary };
}
