// Patro settings schema — validates typing settings on save.
// BREAKS on zod v4: required_error / invalid_type_error were removed.
// v4 uses a plain string message or { error: "..." }.
import { z } from "zod";

export const SettingsSchema = z.object({
  theme: z
    .string({ required_error: "Theme is required", invalid_type_error: "Theme must be a string" })
    .min(1, "Theme is required"),
  ghostWpm: z
    .number({ required_error: "Ghost WPM is required", invalid_type_error: "Ghost WPM must be a number" })
    .int()
    .positive("Ghost WPM must be positive"),
  streamerMode: z
    .boolean({ required_error: "Streamer mode is required", invalid_type_error: "Streamer mode must be a boolean" })
    .default(false),
});

export type Settings = z.infer<typeof SettingsSchema>;

export function parseSettings(input: unknown): Settings {
  return SettingsSchema.parse(input);
}
