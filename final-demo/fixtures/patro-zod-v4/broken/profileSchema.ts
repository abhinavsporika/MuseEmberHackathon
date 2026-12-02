// Patro profile schema — validates user profile on import.
// BREAKS on zod v4: required_error / invalid_type_error were removed.
// v4 uses a plain string message or { error: "..." }.
import { z } from "zod";

export const ProfileSchema = z.object({
  name: z
    .string({ required_error: "Name is required", invalid_type_error: "Name must be a string" })
    .min(1, "Name is required"),
  email: z
    .string({ required_error: "Email is required", invalid_type_error: "Email must be a string" })
    .email("Email must be valid"),
  wpmGoal: z
    .number({ required_error: "WPM goal is required", invalid_type_error: "WPM goal must be a number" })
    .int()
    .positive("WPM goal must be positive"),
});

export type Profile = z.infer<typeof ProfileSchema>;

export function parseProfile(input: unknown): Profile {
  return ProfileSchema.parse(input);
}
