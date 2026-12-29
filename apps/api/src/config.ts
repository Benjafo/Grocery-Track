import { z } from "zod";

const flag = (fallback: "true" | "false") =>
  z
    .enum(["true", "false"])
    .default(fallback)
    .transform((value) => value === "true");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string({ error: "is not set" }).min(1, "is empty"),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default("0.0.0.0"),
  // Public address of the web app, used in emailed links. Required in production.
  // Unset in development: links then follow the address the browser used.
  APP_ORIGIN: z.url().optional(),
  // The session cookie is HTTPS-only unless this is "false" (plain-HTTP local use only).
  COOKIE_SECURE: flag("true"),
  // "true" when a reverse proxy sits in front of the API, so client IPs are read from it.
  TRUST_PROXY: flag("false"),
  // Open Food Facts asks clients to identify themselves. Keep personal details out of it.
  PRODUCT_LOOKUP_USER_AGENT: z.string().min(1).default("GroceryTrack/0.1 (development)"),
});

export type Config = z.infer<typeof envSchema>;

/** Reads and validates configuration from environment variables. Throws with a readable message if invalid. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(
      `Invalid environment configuration: ${problems}. ` +
        "When running outside Docker, copy .env.example to .env in the repository root.",
    );
  }
  if (parsed.data.NODE_ENV === "production" && !parsed.data.APP_ORIGIN) {
    throw new Error("Invalid environment configuration: APP_ORIGIN is required in production.");
  }
  return parsed.data;
}
