import { ingredientSearchQuerySchema, type IngredientSearchResponse } from "@grocery-track/shared";
import type { FastifyInstance } from "fastify";
import { requireSession } from "../auth/context";
import type { Db } from "../db/client";
import { parseOrReply } from "../http/validate";
import { searchIngredients } from "./search";

/**
 * The ingredient catalogue is global: the same for every household, and read-only
 * to users. So there is no household filter here, but a session is still required.
 */
export function registerCatalogueRoutes(app: FastifyInstance, db: Db): void {
  app.get("/api/ingredients", { preHandler: requireSession }, async (request, reply) => {
    const query = parseOrReply(ingredientSearchQuerySchema, request.query, reply);
    if (!query) return reply;

    const body: IngredientSearchResponse = {
      ingredients: await searchIngredients(db, query.q, query.limit),
    };
    return body;
  });
}
