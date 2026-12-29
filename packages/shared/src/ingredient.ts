import { z } from "zod";
import { dimensionSchema, type ConversionFacts } from "./units";

/** Store sections, used to group the shopping list. */
export const INGREDIENT_CATEGORIES = [
  "produce",
  "dairy",
  "meat",
  "bakery",
  "pantry",
  "frozen",
  "household",
  "other",
] as const;
export type IngredientCategory = (typeof INGREDIENT_CATEGORIES)[number];

/** A row of the global ingredient catalogue, as the API returns it. */
export const ingredientSchema = z.object({
  id: z.string(),
  /** Singular, generic, lower-case: "yellow onion", "all-purpose flour". */
  name: z.string(),
  category: z.enum(INGREDIENT_CATEGORIES),
  /** Pantry, required and cart totals for this ingredient are compared in this dimension. */
  defaultDimension: dimensionSchema,
  /** What one counted item is called ("clove", "can"). Null if it is not counted. */
  countLabel: z.string().nullable(),
  densityGPerMl: z.number().positive().nullable(),
  unitWeightG: z.number().positive().nullable(),
  /** Staples such as salt and water: listed separately, not bought every week. */
  assumeOnHand: z.boolean(),
});
export type Ingredient = z.infer<typeof ingredientSchema>;

export const ingredientSearchResultSchema = ingredientSchema.extend({
  /**
   * The other name the search matched on, when it was not the ingredient's own:
   * searching "green onion" returns scallion with matchedAlias "green onion".
   */
  matchedAlias: z.string().nullable(),
});
export type IngredientSearchResult = z.infer<typeof ingredientSearchResultSchema>;

/** Response body of `GET /api/ingredients?q=`. Best match first. */
export const ingredientSearchResponseSchema = z.object({
  ingredients: z.array(ingredientSearchResultSchema),
});
export type IngredientSearchResponse = z.infer<typeof ingredientSearchResponseSchema>;

export const INGREDIENT_SEARCH_MAX_QUERY_LENGTH = 80;
export const INGREDIENT_SEARCH_MAX_RESULTS = 25;

export const ingredientSearchQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .min(1, "Type something to search for.")
    .max(INGREDIENT_SEARCH_MAX_QUERY_LENGTH),
  limit: z.coerce.number().int().min(1).max(INGREDIENT_SEARCH_MAX_RESULTS).default(10),
});

/** The facts unit conversion needs, taken from a catalogue row. */
export function conversionFactsOf(
  ingredient: Pick<Ingredient, "densityGPerMl" | "unitWeightG">,
): ConversionFacts {
  return { densityGPerMl: ingredient.densityGPerMl, unitWeightG: ingredient.unitWeightG };
}
