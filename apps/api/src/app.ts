import cookie from "@fastify/cookie";
import type { HealthResponse } from "@grocery-track/shared";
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
import { registerProductRoutes, type ProductOptions } from "./products/routes";
import { registerRecipeRoutes, type RecipeOptions } from "./recipes/routes";
import { registerShoppingRoutes } from "./shopping/routes";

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
  /**
   * Barcode lookup settings. When omitted, barcodes are answered only from what
   * the database already holds: no outside product database, no LLM.
   */
  products?: ProductOptions;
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
    const products = registerProductRoutes(app, deps.accounts.db, {
      now: deps.accounts.now,
      ...(deps.products ?? { sources: null, mapper: null }),
    });
    registerShoppingRoutes(app, deps.accounts.db, { now: deps.accounts.now, products });
  }

  if (deps.devRoutes) {
    registerDevScanLog(app);
    const outbox = deps.devOutbox;
    if (outbox) app.get("/api/dev/emails", async () => ({ emails: outbox.list() }));
  }

  return app;
}
