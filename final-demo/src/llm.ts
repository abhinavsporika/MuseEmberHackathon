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
// no-op for unknown contexts; teaches the Patro Zod v4 fix so the
// offline judge demo can end FIXED with no key and no Docker.
export function mockFix(modelContext?: string): { patches: CandidatePatch[]; summary: string } {
  if (modelContext && modelContext.includes("patro-zod-v4")) {
    return mockPatroAllFix();
  }
  if (modelContext && modelContext.includes("Upgraded: zod 3.23.8 -> 4.0.0")) {
    return mockPatroAllFix();
  }
  return { patches: [], summary: "mock (no-op)" };
}

const FIXED_PROFILE = `// Patro profile schema — validates user profile on import.
// Fixed for zod v4: v3 legacy params replaced with v4 error params.
import { z } from "zod";

export const ProfileSchema = z.object({
  name: z.string({ error: "Name is required" }).min(1, "Name is required"),
  email: z.string({ error: "Email is required" }).email("Email must be valid"),
  wpmGoal: z.number({ error: "WPM goal is required" }).int().positive("WPM goal must be positive"),
});

export type Profile = z.infer<typeof ProfileSchema>;

export function parseProfile(input: unknown): Profile {
  return ProfileSchema.parse(input);
}
`;

const FIXED_SETTINGS = `// Patro settings schema — validates typing settings on save.
// Fixed for zod v4: v3 legacy params replaced with v4 error params.
import { z } from "zod";

export const SettingsSchema = z.object({
  theme: z.string({ error: "Theme is required" }).min(1, "Theme is required"),
  ghostWpm: z.number({ error: "Ghost WPM is required" }).int().positive("Ghost WPM must be positive"),
  streamerMode: z.boolean({ error: "Streamer mode is required" }).default(false),
});

export type Settings = z.infer<typeof SettingsSchema>;

export function parseSettings(input: unknown): Settings {
  return SettingsSchema.parse(input);
}
`;

const FIXED_PATTERN = `// Patro pattern schema — validates imported typing patterns.
// Fixed for zod v4: v3 legacy params replaced with v4 error params.
import { z } from "zod";

export const PatternSchema = z.object({
  language: z.string({ error: "Language is required" }).min(1, "Language is required"),
  prompt: z.string({ error: "Prompt is required" }).min(1, "Prompt is required"),
  difficulty: z.number({ error: "Difficulty is required" }).int().min(1).max(5),
});

export type Pattern = z.infer<typeof PatternSchema>;

export function parsePattern(input: unknown): Pattern {
  return PatternSchema.parse(input);
}
`;

export function mockPatroAllFix(): { patches: CandidatePatch[]; summary: string } {
  return {
    patches: [
      { path: "src/lib/profileSchema.ts", newContent: FIXED_PROFILE },
      { path: "src/lib/settingsSchema.ts", newContent: FIXED_SETTINGS },
      { path: "src/lib/patternSchema.ts", newContent: FIXED_PATTERN },
    ],
    summary: "mock: Patro zod v4 fix — legacy params -> error (3 files)",
  };
}

export function mockFixForFile(filePath: string): { patches: CandidatePatch[]; summary: string } {
  const normalized = filePath.replace(/^\.\//, "");
  if (normalized === "src/lib/profileSchema.ts") {
    return { patches: [{ path: normalized, newContent: FIXED_PROFILE }], summary: "mock worker: profileSchema zod v4 fix" };
  }
  if (normalized === "src/lib/settingsSchema.ts") {
    return { patches: [{ path: normalized, newContent: FIXED_SETTINGS }], summary: "mock worker: settingsSchema zod v4 fix" };
  }
  if (normalized === "src/lib/patternSchema.ts") {
    return { patches: [{ path: normalized, newContent: FIXED_PATTERN }], summary: "mock worker: patternSchema zod v4 fix" };
  }
  if (normalized === "src/profile.ts" || normalized === "src/lib/profile.ts") {
    return {
      patches: [{ path: normalized, newContent: FIXED_PROFILE }],
      summary: "mock worker: profile zod v4 fix",
    };
  }
  return { patches: [], summary: `mock: no fix for ${normalized}` };
}
