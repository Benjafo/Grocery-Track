import {
  recipeImportRequestSchema,
  recipeSaveRequestSchema,
  roundAmount,
  unitSchema,
  type Recipe,
  type RecipeLine,
  type RecipeListResponse,
  type RecipeSaveRequest,
} from "@grocery-track/shared";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { authOf, requireSession, type Limit } from "../auth/context";
import { createAttemptLimiter } from "../auth/limiter";
import { toIngredient } from "../catalogue/ingredient";
import type { Db } from "../db/client";
import { ingredients, recipeIngredients, recipes } from "../db/schema";
import { ownedBy } from "../household/scope";
import { parseOrReply, tooManyRequests } from "../http/validate";
import type { LineReader } from "../llm/lineReader";
import { DEFAULT_LLM_LIMITS, type LlmLimits } from "../llm/usage";
import { createGuardedFetch, type GuardedFetch } from "../net/guardedFetch";
import {
  ImportError,
  importFromText,
  importFromUrl,
  type ImportDeps,
  type ImportFailure,
} from "./importRecipe";

export interface RecipeOptions {
  /** Reads ingredient lines with an LLM. Null: no API key, so lines are never read automatically. */
  lineReader: LineReader | null;
  /** Fetches a recipe page. Defaults to the guarded fetcher; tests pass a fake. */
  fetchPage?: GuardedFetch;
  llmLimits?: Partial<LlmLimits>;
  /** Imports one person may start, whether or not the LLM is used. */
  importsPerUser?: Limit;
  now?: () => Date;
}

const recipeParams = z.object({ id: z.uuid() });

const PASTE_INSTEAD = "Paste the ingredient list instead.";
const IMPORT_MESSAGES: Record<ImportFailure, string> = {
  bad_address: "The app cannot open that address. Use the https:// address of a recipe page.",
  site_refused: `That site did not let the app read the page. ${PASTE_INSTEAD}`,
  unreachable: `The app could not open that page. Check the address, or paste the ingredient list instead.`,
  no_recipe: `The app could not find an ingredient list on that page. ${PASTE_INSTEAD}`,
  no_lines: "Paste the ingredient list, one ingredient per line.",
};

export function registerRecipeRoutes(app: FastifyInstance, db: Db, options: RecipeOptions): void {
  const now = options.now ?? (() => new Date());
  const importLimiter = createAttemptLimiter(...(options.importsPerUser ?? [30, 60 * 60 * 1000]));
  const fetchPage = options.fetchPage ?? createGuardedFetch();
  const limits = { ...DEFAULT_LLM_LIMITS, ...options.llmLimits };

  /**
   * Reads a recipe from a web address or from pasted text and returns it for
   * review. Saves nothing for the household. When the lines cannot be read
   * automatically (no key, a limit reached, a failure) the draft still comes
   * back, with the lines as written and `readingSkipped` saying why.
   */
  app.post("/api/recipes/import", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const body = parseOrReply(recipeImportRequestSchema, request.body, reply);
    if (!body) return reply;
    if (!importLimiter.allow(auth.userId)) return tooManyRequests(reply);

    const deps: ImportDeps = {
      db,
      fetchPage,
      lineReader: options.lineReader,
      limits,
      now,
      log: request.log,
    };
    try {
      return body.kind === "url"
        ? await importFromUrl(deps, auth, body.url)
        : await importFromText(deps, auth, body.text);
    } catch (error) {
      if (!(error instanceof ImportError)) throw error;
      const field = body.kind === "url" ? "url" : "text";
      const message = IMPORT_MESSAGES[error.reason];
      return reply
        .code(error.reason === "bad_address" || error.reason === "no_lines" ? 400 : 422)
        .send({ error: message, fields: { [field]: message } });
    }
  });

  /** Checks that every ingredient a recipe points at exists. Sends a 400 and returns false if not. */
  async function ingredientsExist(body: RecipeSaveRequest, reply: FastifyReply): Promise<boolean> {
    const ids = [...new Set(body.ingredients.flatMap((line) => line.ingredientId ?? []))];
    if (ids.length === 0) return true;
    const found = await db
      .select({ id: ingredients.id })
      .from(ingredients)
      .where(inArray(ingredients.id, ids));
    if (found.length === ids.length) return true;
    void reply.code(400).send({ error: "One of the chosen ingredients no longer exists." });
    return false;
  }

  const lineValues = (body: RecipeSaveRequest, recipeId: string, householdId: string) =>
    body.ingredients.map((line, position) => ({
      recipeId,
      householdId,
      position,
      rawText: line.rawText,
      ingredientId: line.ingredientId,
      amount: line.amount === null ? null : roundAmount(line.amount),
      unit: line.unit,
      preparation: line.preparation === "" ? null : line.preparation,
      optional: line.optional,
    }));

  async function loadRecipe(householdId: string, id: string): Promise<Recipe | null> {
    const [recipe] = await db
      .select()
      .from(recipes)
      .where(and(ownedBy(recipes, householdId), eq(recipes.id, id)));
    if (!recipe) return null;

    const rows = await db
      .select({ line: recipeIngredients, ingredient: ingredients })
      .from(recipeIngredients)
      .leftJoin(ingredients, eq(ingredients.id, recipeIngredients.ingredientId))
      .where(and(ownedBy(recipeIngredients, householdId), eq(recipeIngredients.recipeId, id)))
      .orderBy(asc(recipeIngredients.position));

    const lines: RecipeLine[] = rows.map(({ line, ingredient }) => {
      // Only values that passed unitSchema are written; if a row somehow holds
      // anything else, show the line without an amount rather than a wrong one.
      const unit = unitSchema.nullable().catch(null).parse(line.unit);
      return {
        rawText: line.rawText,
        ingredient: ingredient ? toIngredient(ingredient) : null,
        amount: unit === null ? null : line.amount,
        unit,
        preparation: line.preparation,
        optional: line.optional,
      };
    });
    return {
      id: recipe.id,
      title: recipe.title,
      sourceUrl: recipe.sourceUrl,
      imageUrl: recipe.imageUrl,
      servings: recipe.servings,
      notes: recipe.notes,
      lines,
      updatedAt: recipe.updatedAt.toISOString(),
    };
  }

  /** The household's recipes, by title. */
  app.get("/api/recipes", { preHandler: requireSession }, async (request) => {
    const auth = authOf(request);
    const rows = await db
      .select({
        id: recipes.id,
        title: recipes.title,
        sourceUrl: recipes.sourceUrl,
        servings: recipes.servings,
        lineCount: sql<number>`count(${recipeIngredients.id})::int`,
        unmatchedCount: sql<number>`(count(${recipeIngredients.id}) - count(${recipeIngredients.ingredientId}))::int`,
      })
      .from(recipes)
      .leftJoin(
        recipeIngredients,
        and(
          eq(recipeIngredients.recipeId, recipes.id),
          ownedBy(recipeIngredients, auth.householdId),
        ),
      )
      .where(ownedBy(recipes, auth.householdId))
      .groupBy(recipes.id)
      .orderBy(asc(sql`lower(${recipes.title})`), asc(recipes.createdAt));

    const body: RecipeListResponse = { recipes: rows };
    return body;
  });

  /** Saves a reviewed draft, or a recipe typed in by hand. */
  app.post("/api/recipes", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const body = parseOrReply(recipeSaveRequestSchema, request.body, reply);
    if (!body) return reply;
    if (!(await ingredientsExist(body, reply))) return reply;

    const id = await db.transaction(async (tx) => {
      const [recipe] = await tx
        .insert(recipes)
        .values({
          householdId: auth.householdId,
          title: body.title,
          sourceUrl: body.sourceUrl,
          imageUrl: body.imageUrl,
          servings: body.servings,
          notes: body.notes === "" ? null : body.notes,
        })
        .returning({ id: recipes.id });
      const values = lineValues(body, recipe!.id, auth.householdId);
      if (values.length > 0) await tx.insert(recipeIngredients).values(values);
      return recipe!.id;
    });
    return reply.code(201).send(await loadRecipe(auth.householdId, id));
  });

  app.get("/api/recipes/:id", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const params = parseOrReply(recipeParams, request.params, reply);
    if (!params) return reply;
    const recipe = await loadRecipe(auth.householdId, params.id);
    // The same answer whether the recipe does not exist or belongs to another household.
    if (!recipe) return reply.code(404).send({ error: "That recipe does not exist." });
    return recipe;
  });

  /** Replaces a recipe: its details and all of its lines. */
  app.put("/api/recipes/:id", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const params = parseOrReply(recipeParams, request.params, reply);
    if (!params) return reply;
    const body = parseOrReply(recipeSaveRequestSchema, request.body, reply);
    if (!body) return reply;
    if (!(await ingredientsExist(body, reply))) return reply;

    const updated = await db.transaction(async (tx) => {
      const [recipe] = await tx
        .update(recipes)
        .set({
          title: body.title,
          sourceUrl: body.sourceUrl,
          imageUrl: body.imageUrl,
          servings: body.servings,
          notes: body.notes === "" ? null : body.notes,
          updatedAt: now(),
        })
        .where(and(ownedBy(recipes, auth.householdId), eq(recipes.id, params.id)))
        .returning({ id: recipes.id });
      if (!recipe) return false;

      await tx
        .delete(recipeIngredients)
        .where(
          and(
            ownedBy(recipeIngredients, auth.householdId),
            eq(recipeIngredients.recipeId, recipe.id),
          ),
        );
      const values = lineValues(body, recipe.id, auth.householdId);
      if (values.length > 0) await tx.insert(recipeIngredients).values(values);
      return true;
    });
    if (!updated) return reply.code(404).send({ error: "That recipe does not exist." });
    return loadRecipe(auth.householdId, params.id);
  });

  /** Deletes a recipe and its lines. Deleting one that is not there is not an error. */
  app.delete("/api/recipes/:id", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const params = parseOrReply(recipeParams, request.params, reply);
    if (!params) return reply;
    await db
      .delete(recipes)
      .where(and(ownedBy(recipes, auth.householdId), eq(recipes.id, params.id)));
    return reply.code(204).send();
  });
}
