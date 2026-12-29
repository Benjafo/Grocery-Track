import {
  BASE_UNIT,
  unitSchema,
  type NeedsLine,
  type NeedsPantryItem,
  type NeedsPlan,
  type PeriodSummary,
  type Unit,
} from "@grocery-track/shared";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { toIngredient } from "../catalogue/ingredient";
import type { Db } from "../db/client";
import {
  ingredients,
  pantryItems,
  periodExtras,
  periodRecipes,
  periods,
  recipeIngredients,
  recipes,
} from "../db/schema";
import { ownedBy } from "../household/scope";

// Reads a period out of the database in the shapes the needs calculation and the
// screens work from. Used by the needs report and by the shopping trip, so both
// are built from the same rows.

/** The household's periods, latest first, or just the one with this id. */
export async function periodSummaries(
  db: Db,
  householdId: string,
  id?: string,
): Promise<PeriodSummary[]> {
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

/**
 * An amount as stored, for the calculation. Only units that passed unitSchema
 * are ever written. If a row somehow holds anything else its amount means
 * nothing, so it is passed on as not-a-number: the row becomes "check
 * manually", where dropping the amount could make it read as covered.
 */
export function stated(row: { amount: number | null; unit: string | null }): {
  amount: number | null;
  unit: Unit | null;
} {
  if (row.amount === null || row.unit === null) return { amount: null, unit: null };
  const unit = unitSchema.safeParse(row.unit);
  return unit.success
    ? { amount: row.amount, unit: unit.data }
    : { amount: Number.NaN, unit: "each" as const };
}

/**
 * Everything the needs calculation reads for one period, except the cart: the
 * planned recipes with their lines, the extras, the pantry rows for the
 * ingredients involved, and those ingredients.
 */
export async function gatherPlan(
  db: Db,
  householdId: string,
  periodId: string,
): Promise<NeedsPlan> {
  const planned = await db
    .select({
      recipeId: recipes.id,
      title: recipes.title,
      recipeServings: recipes.servings,
      targetServings: periodRecipes.servings,
      cookedAt: periodRecipes.cookedAt,
    })
    .from(periodRecipes)
    .innerJoin(recipes, and(eq(recipes.id, periodRecipes.recipeId), ownedBy(recipes, householdId)))
    .where(and(ownedBy(periodRecipes, householdId), eq(periodRecipes.periodId, periodId)))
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
              ownedBy(recipeIngredients, householdId),
              inArray(recipeIngredients.recipeId, recipeIds),
            ),
          )
          .orderBy(asc(recipeIngredients.position));

  const extraRows = await db
    .select()
    .from(periodExtras)
    .where(and(ownedBy(periodExtras, householdId), eq(periodExtras.periodId, periodId)))
    .orderBy(asc(periodExtras.createdAt), asc(periodExtras.id));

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
                ownedBy(pantryItems, householdId),
                inArray(pantryItems.ingredientId, ingredientIds),
              ),
            ),
        ]);
  const catalogue = ingredientRows.map(toIngredient);
  const dimensionOfIngredient = new Map(
    catalogue.map((ingredient) => [ingredient.id, ingredient.defaultDimension]),
  );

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

  return {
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
    ingredients: catalogue,
  };
}
