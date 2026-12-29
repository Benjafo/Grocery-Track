import { ingredientSearchQuerySchema, type IngredientSearchResponse } from "@grocery-track/shared";
import type { FastifyInstance } from "fastify";
import { authOf, requireSession } from "../auth/context";
import type { Db } from "../db/client";
import { parseOrReply } from "../http/validate";
import { searchIngredients } from "./search";

/**
 * The ingredient catalogue is global and read-only to users. The household is
 * passed to the search only so that it can hide unchecked ingredients other
 * households' recipes created (see `findIngredients`).
 */
export function registerCatalogueRoutes(app: FastifyInstance, db: Db): void {
  app.get("/api/ingredients", { preHandler: requireSession }, async (request, reply) => {
    const query = parseOrReply(ingredientSearchQuerySchema, request.query, reply);
    if (!query) return reply;

    const body: IngredientSearchResponse = {
      ingredients: await searchIngredients(db, query.q, query.limit, authOf(request).householdId),
    };
    return body;
  });
}
