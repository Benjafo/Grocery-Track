import {
  BASE_UNIT,
  conversionFactsOf,
  convertToDimension,
  convertToUnit,
  pantryAdjustRequestSchema,
  pantrySetRequestSchema,
  roundAmount,
  unitSchema,
  usableUnits,
  type Ingredient,
  type PantryItem,
  type PantryResponse,
  type Quantity,
} from "@grocery-track/shared";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { authOf, requireSession } from "../auth/context";
import { toIngredient } from "../catalogue/ingredient";
import type { Db } from "../db/client";
import { ingredients, pantryItems } from "../db/schema";
import { ownedBy } from "../household/scope";
import { parseOrReply } from "../http/validate";

const ingredientParams = z.object({ ingredientId: z.uuid() });

const DIMENSION_WORDS = { mass: "weight", volume: "volume", count: "count" } as const;

function toPantryItem(row: typeof pantryItems.$inferSelect, ingredient: Ingredient): PantryItem {
  return {
    ingredient,
    amount: row.amount,
    // Only values that passed unitSchema are ever written; fall back to the base
    // unit rather than fail if a row somehow holds anything else.
    unit: unitSchema.catch(BASE_UNIT[ingredient.defaultDimension]).parse(row.unit),
    baseAmount: row.baseAmount,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function registerPantryRoutes(app: FastifyInstance, db: Db): void {
  /** The catalogue ingredient named in the path, or null after sending a 400 or 404. */
  async function ingredientFor(params: unknown, reply: FastifyReply): Promise<Ingredient | null> {
    const parsed = parseOrReply(ingredientParams, params, reply);
    if (!parsed) return null;
    const [row] = await db
      .select()
      .from(ingredients)
      .where(eq(ingredients.id, parsed.ingredientId))
      .limit(1);
    if (!row) {
      void reply.code(404).send({ error: "That ingredient does not exist." });
      return null;
    }
    return toIngredient(row);
  }

  /**
   * The quantity in the base unit of the ingredient's default dimension, or null
   * after sending a 400 that says which units this ingredient can be measured in.
   * Refusing here is what keeps every stored pantry amount comparable (rule 3).
   */
  function toBase(ingredient: Ingredient, quantity: Quantity, reply: FastifyReply): number | null {
    const result = convertToDimension(
      quantity,
      ingredient.defaultDimension,
      conversionFactsOf(ingredient),
    );
    if (result.ok) return result.amount;

    const tracked = DIMENSION_WORDS[ingredient.defaultDimension];
    const allowed = usableUnits(ingredient).join(", ");
    void reply.code(400).send({
      error:
        `${ingredient.name} is kept by ${tracked}, and there is no dependable way to ` +
        `convert ${quantity.unit} for it. Use one of: ${allowed}.`,
      fields: { unit: `Use one of: ${allowed}.` },
    });
    return null;
  }

  /** Everything in the household's pantry, by ingredient name. */
  app.get("/api/pantry", { preHandler: requireSession }, async (request) => {
    const auth = authOf(request);
    const rows = await db
      .select({ item: pantryItems, ingredient: ingredients })
      .from(pantryItems)
      .innerJoin(ingredients, eq(ingredients.id, pantryItems.ingredientId))
      .where(ownedBy(pantryItems, auth.householdId))
      .orderBy(asc(ingredients.name));

    const body: PantryResponse = {
      items: rows.map((row) => toPantryItem(row.item, toIngredient(row.ingredient))),
    };
    return body;
  });

  /** Sets how much the household has, replacing whatever was recorded. */
  app.put("/api/pantry/:ingredientId", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const ingredient = await ingredientFor(request.params, reply);
    if (!ingredient) return reply;
    const body = parseOrReply(pantrySetRequestSchema, request.body, reply);
    if (!body) return reply;
    const base = toBase(ingredient, body, reply);
    if (base === null) return reply;

    const values = {
      amount: roundAmount(body.amount),
      unit: body.unit,
      baseAmount: roundAmount(base),
    };
    const [row] = await db
      .insert(pantryItems)
      .values({ householdId: auth.householdId, ingredientId: ingredient.id, ...values })
      .onConflictDoUpdate({
        target: [pantryItems.householdId, pantryItems.ingredientId],
        set: { ...values, updatedAt: new Date() },
      })
      .returning();
    return toPantryItem(row!, ingredient);
  });

  /**
   * Adds to (or, with a negative amount, takes from) what the household has. The
   * amount may be in a different unit from the pantry row: both are converted to
   * the ingredient's default dimension and combined there. The row keeps the unit
   * it already had. The result never goes below zero.
   */
  app.post(
    "/api/pantry/:ingredientId/adjust",
    { preHandler: requireSession },
    async (request, reply) => {
      const auth = authOf(request);
      const ingredient = await ingredientFor(request.params, reply);
      if (!ingredient) return reply;
      const body = parseOrReply(pantryAdjustRequestSchema, request.body, reply);
      if (!body) return reply;
      const magnitude = toBase(
        ingredient,
        { amount: Math.abs(body.amount), unit: body.unit },
        reply,
      );
      if (magnitude === null) return reply;
      const delta = Math.sign(body.amount) * magnitude;

      const thisRow = and(
        ownedBy(pantryItems, auth.householdId),
        eq(pantryItems.ingredientId, ingredient.id),
      );

      const updated = await db.transaction(async (tx) => {
        if (delta > 0) {
          // Make sure there is a row to lock, without disturbing one that exists.
          await tx
            .insert(pantryItems)
            .values({
              householdId: auth.householdId,
              ingredientId: ingredient.id,
              amount: 0,
              unit: body.unit,
              baseAmount: 0,
            })
            .onConflictDoNothing();
        }
        // Locked, so two people adjusting at once both count.
        const [current] = await tx.select().from(pantryItems).where(thisRow).for("update");
        if (!current) return null;

        const baseAmount = roundAmount(Math.max(0, current.baseAmount + delta));
        const baseUnit = BASE_UNIT[ingredient.defaultDimension];
        const keptUnit = unitSchema.safeParse(current.unit);
        const inKeptUnit = keptUnit.success
          ? convertToUnit(
              { amount: baseAmount, unit: baseUnit },
              keptUnit.data,
              conversionFactsOf(ingredient),
            )
          : null;
        // If the row's unit can no longer be converted (the ingredient's facts
        // changed), show the amount in the base unit instead of a stale number.
        const shown = inKeptUnit?.ok
          ? { amount: roundAmount(inKeptUnit.amount), unit: inKeptUnit.unit }
          : { amount: baseAmount, unit: baseUnit };

        const [row] = await tx
          .update(pantryItems)
          .set({ ...shown, baseAmount, updatedAt: new Date() })
          .where(thisRow)
          .returning();
        return row!;
      });

      if (!updated) {
        return reply.code(404).send({ error: `${ingredient.name} is not in your pantry.` });
      }
      return toPantryItem(updated, ingredient);
    },
  );

  /** Takes the ingredient out of the pantry. Removing one that is not there is not an error. */
  app.delete(
    "/api/pantry/:ingredientId",
    { preHandler: requireSession },
    async (request, reply) => {
      const auth = authOf(request);
      const params = parseOrReply(ingredientParams, request.params, reply);
      if (!params) return reply;

      await db
        .delete(pantryItems)
        .where(
          and(
            ownedBy(pantryItems, auth.householdId),
            eq(pantryItems.ingredientId, params.ingredientId),
          ),
        );
      return reply.code(204).send();
    },
  );
}
