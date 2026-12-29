import { z } from "zod";
import { ingredientSchema } from "./ingredient";
import { quantitySchema, unitSchema } from "./units";

// The cart: what has been picked up on a shopping trip. Rows are only ever added
// or marked removed, so two people shopping the same period cannot overwrite each
// other. Finishing the trip moves the cart into the pantry.

export const CART_MAX_PACKAGES = 99;
export const CART_MAX_AMOUNT = 100_000;
/** Rows one period's cart may hold, counting those taken back out. */
export const CART_MAX_ROWS = 1000;

/**
 * Made up by the client, so a request sent twice (a retry on a poor connection)
 * adds one row, not two.
 */
const rowId = z.uuid("Each cart row needs its own id.");
const gtin14 = z.string().regex(/^\d{14}$/, "Not a valid product number.");
const NUMBER_MESSAGE = "Enter an amount as a number.";

/** Body of `POST /api/periods/:id/cart`. */
export const cartAddRequestSchema = z.discriminatedUnion("kind", [
  /** A barcode this household has confirmed: the server knows what it is and its size. */
  z.object({
    kind: z.literal("scan"),
    id: rowId,
    gtin: gtin14,
    packages: z
      .number()
      .int("Enter a whole number of packages.")
      .min(1, "Enter at least one package.")
      .max(CART_MAX_PACKAGES, "That is too many packages.")
      .default(1),
  }),
  /** An ingredient and an amount, typed: loose produce, anything weighed in the store. */
  z.object({
    kind: z.literal("ingredient"),
    id: rowId,
    ingredientId: z.uuid("Choose an ingredient from the list."),
    amount: z
      .number(NUMBER_MESSAGE)
      .finite(NUMBER_MESSAGE)
      .min(0.001, "An amount must be more than zero.")
      .max(CART_MAX_AMOUNT, "That amount is too large."),
    unit: unitSchema,
    /** The label that was scanned, when one was (a store's own weighed label). */
    gtin: gtin14.nullable().default(null),
  }),
  /** One of the period's free-text extras ("paper towels"), ticked off. */
  z.object({ kind: z.literal("extra"), id: rowId, extraId: z.uuid() }),
]);
export type CartAddRequest = z.infer<typeof cartAddRequestSchema>;

/** One row of the cart. */
export const cartItemSchema = z.object({
  id: z.string(),
  /** Null for a free-text extra. */
  ingredient: ingredientSchema.nullable(),
  /** The free-text extra this row ticks off, with its text. Null for an ingredient. */
  extraId: z.string().nullable(),
  label: z.string().nullable(),
  /** The product scanned, as a product database names it. Null when typed in or not known. */
  product: z.string().nullable(),
  gtin: z.string().nullable(),
  packages: z.number(),
  /** Null only for a free-text extra. */
  amount: z.number().nullable(),
  unit: unitSchema.nullable(),
  /** Who put it in. Null if that person has left the household. */
  addedBy: z.string().nullable(),
  addedAt: z.string(),
});
export type CartItem = z.infer<typeof cartItemSchema>;

/** Response body of `GET /api/periods/:id/cart`: what is in the cart now, newest first. */
export const cartResponseSchema = z.object({ items: z.array(cartItemSchema) });
export type CartResponse = z.infer<typeof cartResponseSchema>;

/**
 * The `code` on the 409 that `POST /api/periods/:id/cart` answers a scan with when
 * the household has not confirmed that barcode yet.
 */
export const CART_UNCONFIRMED = "unconfirmed";
export const cartConflictSchema = z.object({
  error: z.string(),
  code: z.literal(CART_UNCONFIRMED),
});

/** Response body of `POST /api/periods/:id/finish`. */
export const finishTripResponseSchema = z.object({
  /** What went into the pantry, one entry per ingredient. */
  stocked: z.array(
    z.object({
      ingredient: ingredientSchema,
      /** The pantry row afterwards. */
      pantry: quantitySchema,
    }),
  ),
  /**
   * Rows left in the cart because their amount could not be converted for the
   * pantry. Nothing is guessed: the person adds these to the pantry by hand.
   */
  notStocked: z.array(cartItemSchema),
  /** Free-text extras ticked off: done with, and not pantry items. */
  tickedOff: z.number(),
});
export type FinishTripResponse = z.infer<typeof finishTripResponseSchema>;

export const LINE_NOT_USED_REASONS = [
  "unmatched",
  "no_amount",
  "optional",
  "unknown_servings",
  /** The line's unit cannot be compared for its ingredient ("2 cups spinach"). */
  "cannot_convert",
  /** The pantry has no row for it, so there is nothing to take from. */
  "not_in_pantry",
] as const;

/** Response body of `POST /api/periods/:id/recipes/:recipeId/cooked`. */
export const cookedResponseSchema = z.object({
  /** It had been marked cooked before: nothing was taken out this time. */
  alreadyCooked: z.boolean(),
  /** What was taken out of the pantry, one entry per ingredient. */
  used: z.array(
    z.object({
      ingredient: ingredientSchema,
      /** The pantry row afterwards. */
      pantry: quantitySchema,
      /** The pantry had less than the recipe uses, and is now at zero. */
      ranOut: z.boolean(),
    }),
  ),
  /** Lines that took nothing out, and why. Shown so nothing is silently skipped. */
  notUsed: z.array(z.object({ rawText: z.string(), reason: z.enum(LINE_NOT_USED_REASONS) })),
});
export type CookedResponse = z.infer<typeof cookedResponseSchema>;
export type LineNotUsed = CookedResponse["notUsed"][number];
