import { z } from "zod";
import { cartItemSchema, type CartItem } from "./cart";
import { needs, needsPlanSchema, type NeedsPlan, type NeedsReport } from "./needs";
import { periodSummarySchema } from "./period";

// A shopping trip as the phone holds it: the plan, the pantry and the cart in
// one answer, so the shopping screen can work out what is left to get by itself.
// That is what lets the list keep up with the cart while there is no connection
// (decision 5: tolerate brief drops).

/** Response body of `GET /api/periods/:id/trip`. */
export const tripResponseSchema = z.object({
  period: periodSummarySchema,
  /** Everything the needs calculation reads, except the cart. */
  plan: needsPlanSchema,
  /** What is in the cart now, newest first. */
  cart: z.array(cartItemSchema),
  /**
   * Free-text extras ticked off on a trip that has since been finished. They are
   * no longer in the cart, and stay ticked.
   */
  stockedExtraIds: z.array(z.string()),
});
export type TripResponse = z.infer<typeof tripResponseSchema>;

/**
 * The needs report for a plan and a cart. The API's own report and the one the
 * shopping screen shows both come from here, so a cart row counts the same way
 * in both. A row whose amount could not be read is passed on as not-a-number,
 * which makes its ingredient "check manually" (rule 3).
 */
export function tripReport(
  plan: NeedsPlan,
  cart: Pick<CartItem, "ingredient" | "extraId" | "amount" | "unit">[],
  stockedExtraIds: string[] = [],
): NeedsReport {
  return needs({
    ...plan,
    cart: cart.flatMap((item) =>
      item.ingredient === null
        ? []
        : [
            {
              ingredientId: item.ingredient.id,
              amount: item.amount ?? Number.NaN,
              unit: item.unit ?? ("each" as const),
            },
          ],
    ),
    cartExtraIds: [
      ...stockedExtraIds,
      ...cart.flatMap((item) => (item.extraId === null ? [] : [item.extraId])),
    ],
  });
}
