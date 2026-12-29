import { z } from "zod";

/** Response body of `GET /api/health`. */
export const healthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  db: z.boolean(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
