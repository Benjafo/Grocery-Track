import {
  isStoreInternalCode,
  normalizeGtin,
  productOverrideRequestSchema,
  roundAmount,
  type ConfirmedProductsResponse,
  type ProductLookup,
} from "@grocery-track/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { authOf, requireSession, type Limit } from "../auth/context";
import { createAttemptLimiter } from "../auth/limiter";
import { toBaseOrReply } from "../catalogue/comparable";
import { toIngredient } from "../catalogue/ingredient";
import type { Db } from "../db/client";
import { ingredients, productOverrides } from "../db/schema";
import { parseOrReply, tooManyRequests } from "../http/validate";
import type { ProductMapper } from "../llm/productMapper";
import { DEFAULT_LLM_LIMITS, type LlmLimits } from "../llm/usage";
import { createProductService, type ProductService } from "./service";
import type { ProductSources } from "./sources";

export interface ProductOptions {
  /** The outside product databases. Null: only barcodes already known can be found. */
  sources: ProductSources | null;
  /** Matches a product to an ingredient with an LLM. Null: no API key. */
  mapper: ProductMapper | null;
  llmLimits?: Partial<LlmLimits>;
  /**
   * Barcode lookups one person may make. Each can cause a request to an outside
   * database, so this is what keeps the app a polite client of them.
   */
  lookupsPerUser?: Limit;
  now?: () => Date;
}

/** The 14-digit number named in the path, or null after sending a 400. */
function gtinFor(params: unknown, reply: FastifyReply): string | null {
  const raw = (params as { gtin?: unknown }).gtin;
  const gtin = typeof raw === "string" ? normalizeGtin(raw) : null;
  if (gtin === null) void reply.code(400).send({ error: "Not a valid product number." });
  return gtin;
}

export function registerProductRoutes(
  app: FastifyInstance,
  db: Db,
  options: ProductOptions,
): ProductService {
  const now = options.now ?? (() => new Date());
  const service = createProductService(db, {
    sources: options.sources,
    mapper: options.mapper,
    limits: { ...DEFAULT_LLM_LIMITS, ...options.llmLimits },
    now,
  });
  const lookupLimiter = createAttemptLimiter(...(options.lookupsPerUser ?? [300, 60 * 60 * 1000]));

  /**
   * The barcodes this household has confirmed. The shopping screen keeps them on
   * the phone, so a product scanned before still goes in the cart when there is
   * no connection to ask over.
   */
  app.get("/api/products/confirmed", { preHandler: requireSession }, async (request) => {
    const body: ConfirmedProductsResponse = {
      products: await service.confirmed(authOf(request).householdId),
    };
    return body;
  });

  /**
   * What a barcode is, for this household: its own answer if it has given one,
   * otherwise what the product databases say and the app's suggestion for which
   * ingredient it is. Always answers 200 for a valid number; `outcome` says
   * whether anything is known.
   */
  app.get("/api/products/:gtin", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const gtin = gtinFor(request.params, reply);
    if (gtin === null) return reply;
    if (!lookupLimiter.allow(auth.userId)) return tooManyRequests(reply);
    return service.lookup(auth, gtin, request.log);
  });

  /**
   * Records this household's answer for a barcode: which ingredient it is and how
   * much one package holds. From then on a scan of it goes straight to the cart.
   * The shared `products` table is not touched (decision 7).
   */
  app.put(
    "/api/products/:gtin/override",
    { preHandler: requireSession },
    async (request, reply) => {
      const auth = authOf(request);
      const gtin = gtinFor(request.params, reply);
      if (gtin === null) return reply;
      const body = parseOrReply(productOverrideRequestSchema, request.body, reply);
      if (!body) return reply;
      if (isStoreInternalCode(gtin)) {
        // The number changes with every weighing, so there is nothing to remember.
        return reply.code(400).send({
          error: "This label was printed by the store and is different each time. Add it by hand.",
        });
      }

      const [row] = await db
        .select()
        .from(ingredients)
        .where(eq(ingredients.id, body.ingredientId));
      if (!row) {
        const message = "That ingredient does not exist.";
        return reply.code(400).send({ error: message, fields: { ingredientId: message } });
      }
      const ingredient = toIngredient(row);
      // The household's own statement, so it must be comparable (decision 21).
      if (toBaseOrReply(ingredient, body, reply) === null) return reply;

      const values = {
        ingredientId: ingredient.id,
        packageAmount: roundAmount(body.amount),
        packageUnit: body.unit,
        confirmedAt: now(),
      };
      await db
        .insert(productOverrides)
        .values({ householdId: auth.householdId, gtin, ...values })
        .onConflictDoUpdate({
          target: [productOverrides.householdId, productOverrides.gtin],
          set: values,
        });

      const product = await service.productRow(gtin);
      const answer: ProductLookup = {
        gtin,
        outcome: product ? "found" : "not_found",
        product: product
          ? {
              name: product.name,
              brand: product.brand,
              quantity: product.quantityText,
              source: product.source,
            }
          : null,
        ingredient,
        package: { amount: values.packageAmount, unit: values.packageUnit },
        confirmed: true,
      };
      return answer;
    },
  );

  return service;
}
