import { z } from "zod";

export const ProfileSchema = z.object({
  name: z.string({ required_error: "Name is required", invalid_type_error: "Name must be a string" }).min(1, "Name is required"),
  email: z.string({ required_error: "Email is required", invalid_type_error: "Email must be a string" }).email("Email must be valid"),
});

export type Profile = z.infer<typeof ProfileSchema>;

export function parseProfile(input: unknown): Profile {
  return ProfileSchema.parse(input);
}
