import { inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { ingredientAliases, ingredients } from "../db/schema";
import { SEED_INGREDIENTS, type SeedIngredient } from "./seedIngredients";

/**
 * Copies the seed catalogue into the database. Runs after migrations, on every
 * deploy and every `npm run db:migrate`, so it must be safe to repeat:
 *
 * - A seed ingredient that is missing is created; one that exists (matched by
 *   name) has its facts overwritten with the seed's. The seed file wins.
 * - A seed alias always ends up pointing at its seed ingredient.
 * - Nothing is ever deleted. Ingredients and aliases that are not in the seed
 *   (added later from LLM output, or removed from the seed file) are left alone,
 *   because household data may refer to them.
 */
export async function syncCatalogue(
  db: Db,
  seed: SeedIngredient[] = SEED_INGREDIENTS,
): Promise<{ ingredients: number; aliases: number }> {
  if (seed.length === 0) return { ingredients: 0, aliases: 0 };

  return db.transaction(async (tx) => {
    await tx
      .insert(ingredients)
      .values(
        seed.map((item) => ({
          name: item.name,
          category: item.category,
          defaultDimension: item.dimension,
          countLabel: item.label ?? null,
          densityGPerMl: item.density ?? null,
          unitWeightG: item.each ?? null,
          assumeOnHand: item.staple ?? false,
          reviewed: true,
        })),
      )
      .onConflictDoUpdate({
        target: ingredients.name,
        set: {
          category: sql`excluded.category`,
          defaultDimension: sql`excluded.default_dimension`,
          countLabel: sql`excluded.count_label`,
          densityGPerMl: sql`excluded.density_g_per_ml`,
          unitWeightG: sql`excluded.unit_weight_g`,
          assumeOnHand: sql`excluded.assume_on_hand`,
          reviewed: sql`excluded.reviewed`,
          updatedAt: sql`now()`,
        },
        // Leave untouched rows untouched, so updated_at means something.
        setWhere: sql`(${ingredients.category}, ${ingredients.defaultDimension}, ${ingredients.countLabel}, ${ingredients.densityGPerMl}, ${ingredients.unitWeightG}, ${ingredients.assumeOnHand}, ${ingredients.reviewed})
          is distinct from
          (excluded.category, excluded.default_dimension, excluded.count_label, excluded.density_g_per_ml, excluded.unit_weight_g, excluded.assume_on_hand, excluded.reviewed)`,
      });

    const rows = await tx
      .select({ id: ingredients.id, name: ingredients.name })
      .from(ingredients)
      .where(
        inArray(
          ingredients.name,
          seed.map((item) => item.name),
        ),
      );
    const idByName = new Map(rows.map((row) => [row.name, row.id]));

    const aliasRows = seed.flatMap((item) =>
      (item.aliases ?? []).map((alias) => ({ alias, ingredientId: idByName.get(item.name)! })),
    );
    if (aliasRows.length > 0) {
      await tx
        .insert(ingredientAliases)
        .values(aliasRows)
        .onConflictDoUpdate({
          target: ingredientAliases.alias,
          set: { ingredientId: sql`excluded.ingredient_id` },
        });
    }

    return { ingredients: seed.length, aliases: aliasRows.length };
  });
}
