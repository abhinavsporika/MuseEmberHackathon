// Patro pattern schema — validates imported typing patterns.
// BREAKS on zod v4: required_error / invalid_type_error were removed.
// v4 uses a plain string message or { error: "..." }.
import { z } from "zod";

export const PatternSchema = z.object({
  language: z
    .string({ required_error: "Language is required", invalid_type_error: "Language must be a string" })
    .min(1, "Language is required"),
  prompt: z
    .string({ required_error: "Prompt is required", invalid_type_error: "Prompt must be a string" })
    .min(1, "Prompt is required"),
  difficulty: z
    .number({ required_error: "Difficulty is required", invalid_type_error: "Difficulty must be a number" })
    .int()
    .min(1)
    .max(5),
});

export type Pattern = z.infer<typeof PatternSchema>;

export function parsePattern(input: unknown): Pattern {
  return PatternSchema.parse(input);
}
