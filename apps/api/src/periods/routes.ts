import {
  BASE_UNIT,
  needs,
  PERIOD_MAX_EXTRAS,
  PERIOD_MAX_RECIPES,
  periodExtraSaveRequestSchema,
  periodRecipeSetRequestSchema,
  periodSaveRequestSchema,
  roundAmount,
  unitSchema,
  type NeedsLine,
  type NeedsPantryItem,
  type Period,
  type PeriodExtra,
  type PeriodExtraSaveRequest,
  type PeriodListResponse,
  type PeriodNeedsResponse,
  type PeriodSummary,
} from "@grocery-track/shared";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { authOf, requireSession } from "../auth/context";
import { toBaseOrReply } from "../catalogue/comparable";
import { toIngredient } from "../catalogue/ingredient";
import type { Db } from "../db/client";
import {
  cartItems,
  ingredients,
  pantryItems,
  periodExtras,
  periodRecipes,
  periods,
  recipeIngredients,
  recipes,
} from "../db/schema";
import { ownedBy } from "../household/scope";
import { parseOrReply } from "../http/validate";

export interface PeriodOptions {
  now?: () => Date;
}

const periodParams = z.object({ id: z.uuid() });
const periodRecipeParams = z.object({ id: z.uuid(), recipeId: z.uuid() });
const periodExtraParams = z.object({ id: z.uuid(), extraId: z.uuid() });

// The same answer whether a period does not exist or belongs to another household.
const NO_PERIOD = { error: "That shopping period does not exist." };

/** Servings are kept to two decimal places. */
const roundServings = (servings: number) => Math.round(servings * 100) / 100;

export function registerPeriodRoutes(
  app: FastifyInstance,
  db: Db,
  options: PeriodOptions = {},
): void {
  const now = options.now ?? (() => new Date());

  /** The household's periods, latest first, or just the one with this id. */
  async function summaries(householdId: string, id?: string): Promise<PeriodSummary[]> {
    const rows = await db
      .select({
        id: periods.id,
        name: periods.name,
        startsOn: periods.startsOn,
        endsOn: periods.endsOn,
        status: periods.status,
      })
      .from(periods)
      .where(and(ownedBy(periods, householdId), id ? eq(periods.id, id) : undefined))
      .orderBy(desc(periods.startsOn), desc(periods.createdAt));

    /** How many rows of a plan table each period has. */
    const countByPeriod = async (table: typeof periodRecipes | typeof periodExtras) => {
      const counted = await db
        .select({ periodId: table.periodId, count: sql<number>`count(*)::int` })
        .from(table)
        .where(and(ownedBy(table, householdId), id ? eq(table.periodId, id) : undefined))
        .groupBy(table.periodId);
      return new Map(counted.map((row) => [row.periodId, row.count]));
    };
    const [recipeCounts, extraCounts] = await Promise.all([
      countByPeriod(periodRecipes),
      countByPeriod(periodExtras),
    ]);

    return rows.map((row) => ({
      ...row,
      recipeCount: recipeCounts.get(row.id) ?? 0,
      extraCount: extraCounts.get(row.id) ?? 0,
    }));
  }

  async function periodExists(householdId: string, id: string): Promise<boolean> {
    const [row] = await db
      .select({ id: periods.id })
      .from(periods)
      .where(and(ownedBy(periods, householdId), eq(periods.id, id)));
    return row !== undefined;
  }

  async function loadPeriod(householdId: string, id: string): Promise<Period | null> {
    const [period] = await db
      .select()
      .from(periods)
      .where(and(ownedBy(periods, householdId), eq(periods.id, id)));
    if (!period) return null;

    const recipeRows = await db
      .select({
        recipeId: recipes.id,
        title: recipes.title,
        recipeServings: recipes.servings,
        servings: periodRecipes.servings,
        cookedAt: periodRecipes.cookedAt,
        lineCount: sql<number>`count(${recipeIngredients.id})::int`,
        unmatchedCount: sql<number>`(count(${recipeIngredients.id}) - count(${recipeIngredients.ingredientId}))::int`,
      })
      .from(periodRecipes)
      .innerJoin(
        recipes,
        and(eq(recipes.id, periodRecipes.recipeId), ownedBy(recipes, householdId)),
      )
      .leftJoin(
        recipeIngredients,
        and(eq(recipeIngredients.recipeId, recipes.id), ownedBy(recipeIngredients, householdId)),
      )
      .where(and(ownedBy(periodRecipes, householdId), eq(periodRecipes.periodId, id)))
      .groupBy(recipes.id, periodRecipes.periodId, periodRecipes.recipeId)
      .orderBy(asc(periodRecipes.createdAt), asc(sql`lower(${recipes.title})`));

    const extraRows = await db
      .select({ extra: periodExtras, ingredient: ingredients })
      .from(periodExtras)
      .leftJoin(ingredients, eq(ingredients.id, periodExtras.ingredientId))
      .where(and(ownedBy(periodExtras, householdId), eq(periodExtras.periodId, id)))
      .orderBy(asc(periodExtras.createdAt), asc(periodExtras.id));

    const extras: PeriodExtra[] = extraRows.map(({ extra, ingredient }) => {
      // Only values that passed unitSchema are written; if a row somehow holds
      // anything else, show the item without an amount rather than a wrong one.
      const unit = unitSchema.nullable().catch(null).parse(extra.unit);
      return {
        id: extra.id,
        ingredient: ingredient ? toIngredient(ingredient) : null,
        label: extra.label,
        amount: unit === null ? null : extra.amount,
        unit,
      };
    });

    return {
      id: period.id,
      name: period.name,
      startsOn: period.startsOn,
      endsOn: period.endsOn,
      status: period.status,
      recipes: recipeRows.map((row) => ({
        ...row,
        cookedAt: row.cookedAt ? row.cookedAt.toISOString() : null,
      })),
      extras,
    };
  }

  /** The household's periods, latest first. */
  app.get("/api/periods", { preHandler: requireSession }, async (request) => {
    const auth = authOf(request);
    const body: PeriodListResponse = { periods: await summaries(auth.householdId) };
    return body;
  });

  app.post("/api/periods", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const body = parseOrReply(periodSaveRequestSchema, request.body, reply);
    if (!body) return reply;

    const [period] = await db
      .insert(periods)
      .values({ householdId: auth.householdId, ...body })
      .returning({ id: periods.id });
    return reply.code(201).send(await loadPeriod(auth.householdId, period!.id));
  });

  app.get("/api/periods/:id", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const params = parseOrReply(periodParams, request.params, reply);
    if (!params) return reply;
    const period = await loadPeriod(auth.householdId, params.id);
    if (!period) return reply.code(404).send(NO_PERIOD);
    return period;
  });

  /** Changes a period's name and days. What is planned for it is changed below. */
  app.put("/api/periods/:id", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const params = parseOrReply(periodParams, request.params, reply);
    if (!params) return reply;
    const body = parseOrReply(periodSaveRequestSchema, request.body, reply);
    if (!body) return reply;

    const [updated] = await db
      .update(periods)
      .set({ ...body, updatedAt: now() })
      .where(and(ownedBy(periods, auth.householdId), eq(periods.id, params.id)))
      .returning({ id: periods.id });
    if (!updated) return reply.code(404).send(NO_PERIOD);
    return loadPeriod(auth.householdId, params.id);
  });

  /** Deletes a period and its plan. Deleting one that is not there is not an error. */
  app.delete("/api/periods/:id", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const params = parseOrReply(periodParams, request.params, reply);
    if (!params) return reply;
    await db
      .delete(periods)
      .where(and(ownedBy(periods, auth.householdId), eq(periods.id, params.id)));
    return reply.code(204).send();
  });

  /**
   * Plans a recipe for the period, or changes how many servings it is planned for.
   * With no servings given it is planned as the recipe is written.
   */
  app.put(
    "/api/periods/:id/recipes/:recipeId",
    { preHandler: requireSession },
    async (request, reply) => {
      const auth = authOf(request);
      const params = parseOrReply(periodRecipeParams, request.params, reply);
      if (!params) return reply;
      const body = parseOrReply(periodRecipeSetRequestSchema, request.body ?? {}, reply);
      if (!body) return reply;
      if (!(await periodExists(auth.householdId, params.id))) {
        return reply.code(404).send(NO_PERIOD);
      }

      const [recipe] = await db
        .select({ id: recipes.id, servings: recipes.servings })
        .from(recipes)
        .where(and(ownedBy(recipes, auth.householdId), eq(recipes.id, params.recipeId)));
      if (!recipe) return reply.code(404).send({ error: "That recipe does not exist." });

      if (body.servings !== null && recipe.servings === null) {
        // Nothing to scale from. Taking the number anyway would mean guessing
        // what the recipe makes (rule 3).
        const message =
          "This recipe does not say how many it serves, so it cannot be scaled. " +
          "Set that on the recipe first.";
        return reply.code(400).send({ error: message, fields: { servings: message } });
      }
      const servings = body.servings === null ? recipe.servings : roundServings(body.servings);

      const thisRow = and(
        ownedBy(periodRecipes, auth.householdId),
        eq(periodRecipes.periodId, params.id),
        eq(periodRecipes.recipeId, recipe.id),
      );
      const [existing] = await db
        .select({ recipeId: periodRecipes.recipeId })
        .from(periodRecipes)
        .where(thisRow);
      if (existing) {
        await db.update(periodRecipes).set({ servings }).where(thisRow);
      } else {
        const [{ planned } = { planned: 0 }] = await db
          .select({ planned: sql<number>`count(*)::int` })
          .from(periodRecipes)
          .where(
            and(ownedBy(periodRecipes, auth.householdId), eq(periodRecipes.periodId, params.id)),
          );
        if (planned >= PERIOD_MAX_RECIPES) {
          return reply
            .code(400)
            .send({ error: `A period can have at most ${PERIOD_MAX_RECIPES} recipes.` });
        }
        await db
          .insert(periodRecipes)
          .values({
            periodId: params.id,
            recipeId: recipe.id,
            householdId: auth.householdId,
            servings,
          })
          // Two people adding the same recipe at once: the second changes nothing.
          .onConflictDoNothing();
      }
      return loadPeriod(auth.householdId, params.id);
    },
  );

  /** Takes a recipe out of the period. The recipe itself is kept. */
  app.delete(
    "/api/periods/:id/recipes/:recipeId",
    { preHandler: requireSession },
    async (request, reply) => {
      const auth = authOf(request);
      const params = parseOrReply(periodRecipeParams, request.params, reply);
      if (!params) return reply;
      await db
        .delete(periodRecipes)
        .where(
          and(
            ownedBy(periodRecipes, auth.householdId),
            eq(periodRecipes.periodId, params.id),
            eq(periodRecipes.recipeId, params.recipeId),
          ),
        );
      return reply.code(204).send();
    },
  );

  /**
   * The values to store for an extra, or null after sending a 400. An ingredient
   * extra is the household's own statement, like a pantry amount, so its unit must
   * be one that can be compared for that ingredient (decision 21).
   */
  async function extraValues(body: PeriodExtraSaveRequest, reply: FastifyReply) {
    if (body.ingredientId !== null) {
      const [row] = await db
        .select()
        .from(ingredients)
        .where(eq(ingredients.id, body.ingredientId));
      if (!row) {
        void reply.code(400).send({ error: "That ingredient does not exist." });
        return null;
      }
      if (body.amount !== null && body.unit !== null) {
        const quantity = { amount: body.amount, unit: body.unit };
        if (toBaseOrReply(toIngredient(row), quantity, reply) === null) return null;
      }
    }
    return {
      ingredientId: body.ingredientId,
      label: body.label,
      amount: body.amount === null ? null : roundAmount(body.amount),
      unit: body.unit,
    };
  }

  /** Adds something no recipe asks for: an ingredient, or a line of free text. */
  app.post("/api/periods/:id/extras", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const params = parseOrReply(periodParams, request.params, reply);
    if (!params) return reply;
    const body = parseOrReply(periodExtraSaveRequestSchema, request.body, reply);
    if (!body) return reply;
    if (!(await periodExists(auth.householdId, params.id))) {
      return reply.code(404).send(NO_PERIOD);
    }
    const values = await extraValues(body, reply);
    if (!values) return reply;

    const [{ listed } = { listed: 0 }] = await db
      .select({ listed: sql<number>`count(*)::int` })
      .from(periodExtras)
      .where(and(ownedBy(periodExtras, auth.householdId), eq(periodExtras.periodId, params.id)));
    if (listed >= PERIOD_MAX_EXTRAS) {
      return reply
        .code(400)
        .send({ error: `A period can have at most ${PERIOD_MAX_EXTRAS} extras.` });
    }

    await db
      .insert(periodExtras)
      .values({ periodId: params.id, householdId: auth.householdId, ...values });
    return reply.code(201).send(await loadPeriod(auth.householdId, params.id));
  });

  app.put(
    "/api/periods/:id/extras/:extraId",
    { preHandler: requireSession },
    async (request, reply) => {
      const auth = authOf(request);
      const params = parseOrReply(periodExtraParams, request.params, reply);
      if (!params) return reply;
      const body = parseOrReply(periodExtraSaveRequestSchema, request.body, reply);
      if (!body) return reply;
      const values = await extraValues(body, reply);
      if (!values) return reply;

      const [updated] = await db
        .update(periodExtras)
        .set(values)
        .where(
          and(
            ownedBy(periodExtras, auth.householdId),
            eq(periodExtras.periodId, params.id),
            eq(periodExtras.id, params.extraId),
          ),
        )
        .returning({ id: periodExtras.id });
      if (!updated) return reply.code(404).send({ error: "That item is not on the list." });
      return loadPeriod(auth.householdId, params.id);
    },
  );

  app.delete(
    "/api/periods/:id/extras/:extraId",
    { preHandler: requireSession },
    async (request, reply) => {
      const auth = authOf(request);
      const params = parseOrReply(periodExtraParams, request.params, reply);
      if (!params) return reply;
      await db
        .delete(periodExtras)
        .where(
          and(
            ownedBy(periodExtras, auth.householdId),
            eq(periodExtras.periodId, params.id),
            eq(periodExtras.id, params.extraId),
          ),
        );
      return reply.code(204).send();
    },
  );

  /**
   * The needs report: what the period's recipes and extras require, set against
   * the pantry as it is now and what is in the cart. The arithmetic is `needs` in packages/shared; this
   * only gathers what it works from.
   */
  app.get("/api/periods/:id/needs", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const params = parseOrReply(periodParams, request.params, reply);
    if (!params) return reply;
    const [period] = await summaries(auth.householdId, params.id);
    if (!period) return reply.code(404).send(NO_PERIOD);

    const planned = await db
      .select({
        recipeId: recipes.id,
        title: recipes.title,
        recipeServings: recipes.servings,
        targetServings: periodRecipes.servings,
        cookedAt: periodRecipes.cookedAt,
      })
      .from(periodRecipes)
      .innerJoin(
        recipes,
        and(eq(recipes.id, periodRecipes.recipeId), ownedBy(recipes, auth.householdId)),
      )
      .where(and(ownedBy(periodRecipes, auth.householdId), eq(periodRecipes.periodId, params.id)))
      .orderBy(asc(periodRecipes.createdAt), asc(sql`lower(${recipes.title})`));

    const recipeIds = planned.map((recipe) => recipe.recipeId);
    const lineRows =
      recipeIds.length === 0
        ? []
        : await db
            .select()
            .from(recipeIngredients)
            .where(
              and(
                ownedBy(recipeIngredients, auth.householdId),
                inArray(recipeIngredients.recipeId, recipeIds),
              ),
            )
            .orderBy(asc(recipeIngredients.position));

    const extraRows = await db
      .select()
      .from(periodExtras)
      .where(and(ownedBy(periodExtras, auth.householdId), eq(periodExtras.periodId, params.id)))
      .orderBy(asc(periodExtras.createdAt), asc(periodExtras.id));

    // The cart on this trip. A row taken back out never counts. A row already
    // moved to the pantry no longer counts as an amount (the pantry has it), but
    // a ticked free-text extra stays ticked after the trip is finished.
    const cartRows = await db
      .select()
      .from(cartItems)
      .where(
        and(
          ownedBy(cartItems, auth.householdId),
          eq(cartItems.periodId, params.id),
          isNull(cartItems.removedAt),
        ),
      );
    const inCart = cartRows.filter((row) => row.stockedAt === null);

    const ingredientIds = [
      ...new Set(
        [...lineRows, ...extraRows].flatMap((row) => (row.ingredientId ? [row.ingredientId] : [])),
      ),
    ];
    const [ingredientRows, pantryRows] =
      ingredientIds.length === 0
        ? [[], []]
        : await Promise.all([
            db.select().from(ingredients).where(inArray(ingredients.id, ingredientIds)),
            db
              .select()
              .from(pantryItems)
              .where(
                and(
                  ownedBy(pantryItems, auth.householdId),
                  inArray(pantryItems.ingredientId, ingredientIds),
                ),
              ),
          ]);
    const catalogue = ingredientRows.map(toIngredient);
    const dimensionOfIngredient = new Map(
      catalogue.map((ingredient) => [ingredient.id, ingredient.defaultDimension]),
    );

    /**
     * An amount as stored, for the calculation. Only units that passed unitSchema
     * are ever written. If a row somehow holds anything else its amount means
     * nothing, so it is passed on as not-a-number: the row becomes "check
     * manually", where dropping the amount could make it read as covered.
     */
    const stated = (row: { amount: number | null; unit: string | null }) => {
      if (row.amount === null || row.unit === null) return { amount: null, unit: null };
      const unit = unitSchema.safeParse(row.unit);
      return unit.success
        ? { amount: row.amount, unit: unit.data }
        : { amount: Number.NaN, unit: "each" as const };
    };

    const linesByRecipe = new Map<string, NeedsLine[]>();
    for (const row of lineRows) {
      const lines = linesByRecipe.get(row.recipeId) ?? [];
      lines.push({
        rawText: row.rawText,
        ingredientId: row.ingredientId,
        optional: row.optional,
        ...stated(row),
      });
      linesByRecipe.set(row.recipeId, lines);
    }

    const pantry: NeedsPantryItem[] = pantryRows.map((row) => {
      const unit = unitSchema.safeParse(row.unit);
      // The amount as the household entered it, converted afresh by `needs`, so a
      // density corrected since the row was saved is used (see M3 in the roadmap).
      // A row with an unreadable unit falls back to its stored base amount.
      return unit.success
        ? { ingredientId: row.ingredientId, amount: row.amount, unit: unit.data }
        : {
            ingredientId: row.ingredientId,
            amount: row.baseAmount,
            unit: BASE_UNIT[dimensionOfIngredient.get(row.ingredientId) ?? "count"],
          };
    });

    const report = needs({
      recipes: planned.map((recipe) => ({
        recipeId: recipe.recipeId,
        title: recipe.title,
        recipeServings: recipe.recipeServings,
        targetServings: recipe.targetServings,
        cooked: recipe.cookedAt !== null,
        lines: linesByRecipe.get(recipe.recipeId) ?? [],
      })),
      extras: extraRows.map((row) => ({
        extraId: row.id,
        ingredientId: row.ingredientId,
        label: row.label,
        ...stated(row),
      })),
      pantry,
      cart: inCart.flatMap((row) => {
        if (row.ingredientId === null) return [];
        const { amount, unit } = stated(row);
        // A cart row always has an amount; one that cannot be read is passed on
        // as not-a-number, like any other, so its row says "check manually".
        return [
          { ingredientId: row.ingredientId, amount: amount ?? Number.NaN, unit: unit ?? "each" },
        ];
      }),
      cartExtraIds: cartRows.flatMap((row) => (row.extraId ? [row.extraId] : [])),
      ingredients: catalogue,
    });

    const body: PeriodNeedsResponse = { period, report };
    return body;
  });
}
