import { normalizeGtin, type HealthResponse } from "@grocery-track/shared";
import Fastify from "fastify";
import { registerDevScanLog } from "./devScanLog";
import { ProductLookupError, type ProductLookup } from "./products/lookup";

export interface AppDeps {
  /** Resolves true when the database answers a trivial query. May reject. */
  checkDb: () => Promise<boolean>;
  /** Barcode lookup. When omitted, the product route is not registered. */
  lookupProduct?: ProductLookup;
  logger?: boolean;
  /** Registers development-only routes under /api/dev. Must be false in production. */
  devRoutes?: boolean;
}

/** Builds the Fastify app without starting it, so tests can call routes with `app.inject`. */
export function buildApp(deps: AppDeps) {
  const app = Fastify({ logger: deps.logger ?? false });

  app.get("/api/health", async (_request, reply) => {
    const db = await deps.checkDb().catch(() => false);
    const body: HealthResponse = { status: db ? "ok" : "degraded", db };
    return reply.code(db ? 200 : 503).send(body);
  });

  const lookupProduct = deps.lookupProduct;
  if (lookupProduct) {
    // Not yet behind a session or rate limit: sign-in arrives in M1 and limits in M8.
    // Both must cover this route before the app is reachable from the internet.
    app.get<{ Params: { gtin: string } }>("/api/products/:gtin", async (request, reply) => {
      const gtin = normalizeGtin(request.params.gtin);
      if (gtin === null) {
        return reply.code(400).send({ error: "Not a valid product number." });
      }
      try {
        return await lookupProduct(gtin);
      } catch (error) {
        if (error instanceof ProductLookupError) {
          request.log.warn({ err: error, gtin }, "product lookup failed");
          return reply.code(502).send({ error: "The product database could not be reached." });
        }
        throw error;
      }
    });
  }

  if (deps.devRoutes) registerDevScanLog(app);

  return app;
}
