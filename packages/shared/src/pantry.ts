import { z } from "zod";
import { ingredientSchema } from "./ingredient";
import { unitSchema } from "./units";

/** The largest amount accepted in any one unit. Far beyond a kitchen; keeps numbers storable. */
export const PANTRY_MAX_AMOUNT = 100_000;

const NUMBER_MESSAGE = "Enter an amount as a number.";

/** Body of `PUT /api/pantry/:ingredientId`: this is how much we have now. */
export const pantrySetRequestSchema = z.object({
  amount: z
    .number(NUMBER_MESSAGE)
    .finite(NUMBER_MESSAGE)
    .min(0, "An amount cannot be less than zero.")
    .max(PANTRY_MAX_AMOUNT, "That amount is too large."),
  unit: unitSchema,
});
export type PantrySetRequest = z.infer<typeof pantrySetRequestSchema>;

/**
 * Body of `POST /api/pantry/:ingredientId/adjust`: add this much (or, if negative,
 * take it away). The unit may differ from the one the pantry row is kept in.
 */
export const pantryAdjustRequestSchema = z.object({
  amount: z
    .number(NUMBER_MESSAGE)
    .finite(NUMBER_MESSAGE)
    .min(-PANTRY_MAX_AMOUNT, "That amount is too large.")
    .max(PANTRY_MAX_AMOUNT, "That amount is too large.")
    .refine((amount) => amount !== 0, "Enter an amount other than zero."),
  unit: unitSchema,
});
export type PantryAdjustRequest = z.infer<typeof pantryAdjustRequestSchema>;

export const pantryItemSchema = z.object({
  ingredient: ingredientSchema,
  /** How much there is, in the unit the household keeps this row in. */
  amount: z.number(),
  unit: unitSchema,
  /** The same amount in the base unit of the ingredient's default dimension. */
  baseAmount: z.number(),
  updatedAt: z.string(),
});
export type PantryItem = z.infer<typeof pantryItemSchema>;

/** Response body of `GET /api/pantry`. Ordered by ingredient name. */
export const pantryResponseSchema = z.object({ items: z.array(pantryItemSchema) });
export type PantryResponse = z.infer<typeof pantryResponseSchema>;
