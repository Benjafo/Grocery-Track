import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string({ error: "is not set" }).min(1, "is empty"),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default("0.0.0.0"),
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
  return parsed.data;
}
