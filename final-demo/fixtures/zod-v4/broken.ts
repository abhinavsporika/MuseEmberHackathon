// Pre-fix source: Zod v3 style. Fails to compile against zod v4 because
// `required_error` / `invalid_type_error` string params were removed.
import { z } from "zod";

export const ProfileSchema = z.object({
  name: z.string({ required_error: "Name is required", invalid_type_error: "Name must be a string" }).min(1, "Name is required"),
  email: z.string({ required_error: "Email is required", invalid_type_error: "Email must be a string" }).email("Email must be valid"),
  age: z.number({ required_error: "Age is required", invalid_type_error: "Age must be a number" }).int().positive(),
});

export type Profile = z.infer<typeof ProfileSchema>;

export function parseProfile(input: unknown): Profile {
  return ProfileSchema.parse(input);
}
