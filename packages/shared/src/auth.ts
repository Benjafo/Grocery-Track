import { z } from "zod";

// Request and response shapes for accounts and households (milestone M1).
// The API validates requests with these; the web app parses responses with them.

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 200;

// Trim and lower-case first, then validate, so " Ana@Example.com " is accepted and normalised.
const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email("Enter a valid email address."));

const password = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters.`)
  .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters.`);

const token = z.string().min(20).max(200);

export const signupRequestSchema = z.object({
  email,
  password,
  displayName: z.string().trim().min(1, "Enter your name.").max(80),
});
export type SignupRequest = z.infer<typeof signupRequestSchema>;

export const loginRequestSchema = z.object({
  email,
  // Not length-checked on login: the rule may have changed since the password was set.
  password: z.string().min(1, "Enter your password.").max(PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const forgotPasswordRequestSchema = z.object({ email });
export type ForgotPasswordRequest = z.infer<typeof forgotPasswordRequestSchema>;

export const resetPasswordRequestSchema = z.object({ token, password });
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;

export const verifyEmailRequestSchema = z.object({ token });
export type VerifyEmailRequest = z.infer<typeof verifyEmailRequestSchema>;

export const householdMemberSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  email: z.string(),
});
export type HouseholdMember = z.infer<typeof householdMemberSchema>;

export const householdSchema = z.object({
  id: z.string(),
  name: z.string(),
  members: z.array(householdMemberSchema),
});
export type Household = z.infer<typeof householdSchema>;

/** Response body of `GET /api/me` and `POST /api/auth/login`. */
export const meResponseSchema = z.object({
  user: z.object({
    id: z.string(),
    email: z.string(),
    displayName: z.string(),
    emailVerified: z.boolean(),
  }),
  household: householdSchema,
});
export type MeResponse = z.infer<typeof meResponseSchema>;

/** An invitation that has not been used or revoked. The secret link is only returned on creation. */
export const inviteSummarySchema = z.object({
  id: z.string(),
  createdByName: z.string(),
  expiresAt: z.string(),
});
export type InviteSummary = z.infer<typeof inviteSummarySchema>;

/** Response body of `POST /api/household/invites`. */
export const inviteCreatedSchema = inviteSummarySchema.extend({
  /** Full link to send to the person being invited. Shown once. */
  url: z.string(),
});
export type InviteCreated = z.infer<typeof inviteCreatedSchema>;

export const inviteListSchema = z.object({ invites: z.array(inviteSummarySchema) });

/** Response body of `GET /api/invites/:token`: what the invited person sees before accepting. */
export const invitePreviewSchema = z.object({
  /** Lets the page tell someone they already belong to this household. */
  householdId: z.string(),
  householdName: z.string(),
  invitedByName: z.string(),
});
export type InvitePreview = z.infer<typeof invitePreviewSchema>;

/** Body of every 4xx/5xx JSON response. `fields` maps a form field to its problem. */
export const apiErrorSchema = z.object({
  error: z.string(),
  fields: z.record(z.string(), z.string()).optional(),
});
export type ApiErrorBody = z.infer<typeof apiErrorSchema>;
