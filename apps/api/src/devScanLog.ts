// Development-only support for the /scan-test page (milestone M0). The page posts a
// running summary of what the phone's camera decoded so it can be read back from the
// computer. Never registered in production. Delete together with the scan-test page.
import type { FastifyInstance } from "fastify";
import { z } from "zod";

const scanReportSchema = z.object({
  session: z.string().min(1).max(40),
  engine: z.string().max(20).nullable(),
  userAgent: z.string().max(400),
  accepted: z
    .array(z.object({ gtin: z.string().max(14), scans: z.number().int().nonnegative() }))
    .max(200),
  reads: z
    .array(
      z.object({
        value: z.string().max(40),
        format: z.string().max(20),
        gtin: z.string().max(14).nullable(),
        reads: z.number().int().nonnegative(),
        confirmed: z.boolean(),
      }),
    )
    .max(200),
});

type ScanReport = z.infer<typeof scanReportSchema> & { receivedAt: string };

const MAX_SESSIONS = 20;

export function registerDevScanLog(app: FastifyInstance) {
  // Latest report per session, oldest session dropped first. Memory only.
  const sessions = new Map<string, ScanReport>();

  app.post("/api/dev/scan-log", async (request, reply) => {
    const parsed = scanReportSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid scan report" });

    sessions.delete(parsed.data.session);
    sessions.set(parsed.data.session, { ...parsed.data, receivedAt: new Date().toISOString() });
    while (sessions.size > MAX_SESSIONS) {
      const oldest = sessions.keys().next().value;
      if (oldest === undefined) break;
      sessions.delete(oldest);
    }
    return reply.code(204).send();
  });

  app.get("/api/dev/scan-log", async () => ({ sessions: [...sessions.values()] }));
}
