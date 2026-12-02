// Muse Ember client (OpenAI-compatible chat completions, Meta Model API).
// Default base URL is https://api.meta.ai/v1 (dev.meta.ai/docs); override
// with MUSE_EMBER_BASE_URL. All accounting flows through TokenBudget:
// input incl. cached + output.

import { TokenBudget, estimateTokens } from "./tokenBudget.js";
import type { CandidatePatch } from "./guards.js";
import { validateWorkerOutput } from "./workerSchema.js";

export interface EmberOpts {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  budget: TokenBudget;
}

const SYSTEM = `You repair CI builds broken by a dependency upgrade.
Rules: never downgrade or pin the upgraded package back; never edit tests or CI config; never use @ts-ignore, eslint-disable, or \`as any\`. Keep the diff minimal.
Return ONLY JSON: {"patches":[{"path":"...","newContent":"<full file content>"}],"summary":"..."}. Paths are repo-relative.`;

export function buildPrompt(modelContext: string, attempt: number, priorFeedback?: string): string {
  return `${SYSTEM}\n\nAttempt ${attempt} of 3.\n${modelContext}\n\n${priorFeedback ? `Previous attempt feedback:\n${priorFeedback}\n` : ""}Return the JSON patches now.`;
}

export async function requestFix(modelContext: string, opts: EmberOpts, attempt: number, priorFeedback?: string): Promise<{ patches: CandidatePatch[]; summary: string }> {
  const baseUrl = (opts.baseUrl ?? process.env.MUSE_EMBER_BASE_URL ?? "https://api.meta.ai/v1").replace(/\/$/, "");
  const apiKey = opts.apiKey ?? process.env.MUSE_EMBER_API_KEY ?? process.env.MODEL_API_KEY ?? "";
  const model = opts.model ?? process.env.MUSE_EMBER_MODEL ?? "muse-ember-1.0";
  if (!apiKey) throw new Error("MUSE_EMBER_API_KEY (or MODEL_API_KEY) is required (or use --mock)");

  const prompt = buildPrompt(modelContext, attempt, priorFeedback);
  const estInput = estimateTokens(prompt);
  opts.budget.assertCanAfford(estInput);

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: modelContext + (priorFeedback ? `\n\nPrevious: ${priorFeedback}` : "") },
      ],
      temperature: 0.2,
      max_tokens: 8_000,
    }),
  });
  if (!res.ok) throw new Error(`Ember request failed: ${res.status} ${await res.text().then((t) => t.slice(0, 500))}`);

  const json = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
      cached_tokens?: number;
      prompt_tokens_details?: { cached_tokens?: number };
    };
  };
  const content = json.choices?.[0]?.message?.content ?? "";
  const usage = json.usage ?? {};
  const promptTokens = usage.prompt_tokens ?? estimateTokens(prompt);
  const cachedTok = usage.prompt_tokens_details?.cached_tokens ?? usage.cached_tokens ?? 0;
  const uncachedTok = Math.max(0, promptTokens - cachedTok);
  const outTok = usage.completion_tokens ?? estimateTokens(content);
  // Charge AFTER the response (input incl. cached tokens count too).
  opts.budget.charge(uncachedTok, outTok, cachedTok);

  const match = content.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("model returned no JSON patches");
  return validateWorkerOutput(JSON.parse(match[0]));
}

// Deterministic mock for demos/tests without an API key.
export function mockFix(): { patches: CandidatePatch[]; summary: string } {
  return { patches: [], summary: "mock (no-op)" };
}
