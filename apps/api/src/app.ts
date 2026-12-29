import cookie from "@fastify/cookie";
import { normalizeGtin, type HealthResponse } from "@grocery-track/shared";
import Fastify from "fastify";
import { registerSessionResolver, type AccountsOptions } from "./auth/context";
import { registerAuthRoutes } from "./auth/routes";
import { registerCatalogueRoutes } from "./catalogue/routes";
import { registerDevScanLog } from "./devScanLog";
import type { DevOutbox } from "./email/sender";
import { registerHouseholdRoutes } from "./household/routes";
import { registerOriginCheck } from "./http/originCheck";
import { registerPantryRoutes } from "./pantry/routes";
import { registerPeriodRoutes } from "./periods/routes";
import { ProductLookupError, type ProductLookup } from "./products/lookup";
import { registerRecipeRoutes, type RecipeOptions } from "./recipes/routes";

export interface AppDeps {
  /** Resolves true when the database answers a trivial query. May reject. */
  checkDb: () => Promise<boolean>;
  /** Accounts, sessions and households. When omitted, those routes are not registered. */
  accounts?: AccountsOptions;
  /**
   * Recipe import settings. When omitted, recipes still work but ingredient lines
   * are never read by the LLM (as when no API key is configured).
   */
  recipes?: RecipeOptions;
  /** Barcode lookup. When omitted, the product route is not registered. */
  lookupProduct?: ProductLookup;
  logger?: boolean;
  /** Registers development-only routes under /api/dev. Must be false in production. */
  devRoutes?: boolean;
  /** With `devRoutes`, exposes emails "sent" in development at /api/dev/emails. */
  devOutbox?: DevOutbox;
  /** Set when a reverse proxy sits in front, so `request.ip` is the real client address. */
  trustProxy?: boolean;
}

/** Builds the Fastify app without starting it, so tests can call routes with `app.inject`. */
export function buildApp(deps: AppDeps) {
  const app = Fastify({ logger: deps.logger ?? false, trustProxy: deps.trustProxy ?? false });

  app.register(cookie);
  registerOriginCheck(app);

  app.get("/api/health", async (_request, reply) => {
    const db = await deps.checkDb().catch(() => false);
    const body: HealthResponse = { status: db ? "ok" : "degraded", db };
    return reply.code(db ? 200 : 503).send(body);
  });

  if (deps.accounts) {
    registerSessionResolver(app, deps.accounts);
    registerAuthRoutes(app, deps.accounts);
    registerHouseholdRoutes(app, deps.accounts);
    registerCatalogueRoutes(app, deps.accounts.db);
    registerPantryRoutes(app, deps.accounts.db);
    registerPeriodRoutes(app, deps.accounts.db, { now: deps.accounts.now });
    registerRecipeRoutes(app, deps.accounts.db, {
      now: deps.accounts.now,
      ...(deps.recipes ?? { lineReader: null }),
    });
  }

  const lookupProduct = deps.lookupProduct;
  if (lookupProduct) {
    // Not yet behind a session or rate limit: limits arrive in M8, and M6 puts this
    // behind sign-in. Both must be in place before the app is reachable from the internet.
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

  if (deps.devRoutes) {
    registerDevScanLog(app);
    const outbox = deps.devOutbox;
    if (outbox) app.get("/api/dev/emails", async () => ({ emails: outbox.list() }));
  }

  return app;
}
