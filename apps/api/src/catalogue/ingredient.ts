import {
  INGREDIENT_CATEGORIES,
  type Ingredient,
  type IngredientCategory,
} from "@grocery-track/shared";
import type { ingredients } from "../db/schema";

const isCategory = (value: string): value is IngredientCategory =>
  (INGREDIENT_CATEGORIES as readonly string[]).includes(value);

/** A catalogue section the app does not know is shown under "other" rather than breaking. */
export function toCategory(value: string): IngredientCategory {
  return isCategory(value) ? value : "other";
}

/** A catalogue row in the shape the API returns. */
export function toIngredient(row: typeof ingredients.$inferSelect): Ingredient {
  return {
    id: row.id,
    name: row.name,
    category: toCategory(row.category),
    defaultDimension: row.defaultDimension,
    countLabel: row.countLabel,
    densityGPerMl: row.densityGPerMl,
    unitWeightG: row.unitWeightG,
    assumeOnHand: row.assumeOnHand,
  };
}
