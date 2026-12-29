import { z } from "zod";
import { ingredientSchema } from "./ingredient";
import { needsReportSchema } from "./needs";
import { unitSchema } from "./units";

// A shopping period: the recipes a household plans to cook before its next shop,
// plus anything else it needs ("extras"). The needs report is worked out from it.

export const PERIOD_STATUSES = ["planning", "shopping", "done"] as const;
export type PeriodStatus = (typeof PERIOD_STATUSES)[number];

export const PERIOD_NAME_MAX_CHARS = 80;
export const PERIOD_MAX_RECIPES = 50;
export const PERIOD_MAX_EXTRAS = 100;
export const PERIOD_MAX_SERVINGS = 1000;
export const EXTRA_LABEL_MAX_CHARS = 80;
export const EXTRA_MAX_AMOUNT = 100_000;

const day = (message: string) => z.iso.date(message);

/** Body of `POST /api/periods` and `PUT /api/periods/:id`. Days are "2027-01-04". */
export const periodSaveRequestSchema = z
  .object({
    name: z
      .string("Give the period a name.")
      .trim()
      .min(1, "Give the period a name.")
      .max(PERIOD_NAME_MAX_CHARS, `Keep the name under ${PERIOD_NAME_MAX_CHARS} characters.`),
    startsOn: day("Choose the first day."),
    endsOn: day("Choose the last day."),
  })
  .refine((period) => period.endsOn >= period.startsOn, {
    path: ["endsOn"],
    message: "The last day cannot be before the first.",
  });
export type PeriodSaveRequest = z.infer<typeof periodSaveRequestSchema>;

/**
 * Body of `PUT /api/periods/:id/recipes/:recipeId`: plan this recipe, for this many
 * servings. Null (or left out) means the recipe as written.
 */
export const periodRecipeSetRequestSchema = z.object({
  servings: z
    .number("Enter servings as a number.")
    .finite("Enter servings as a number.")
    // Servings are kept to two decimal places.
    .min(0.01, "Servings must be more than zero.")
    .max(PERIOD_MAX_SERVINGS, "That is too many servings.")
    .nullable()
    .default(null),
});
export type PeriodRecipeSetRequest = z.infer<typeof periodRecipeSetRequestSchema>;

const NUMBER_MESSAGE = "Enter an amount as a number.";

/**
 * Body of `POST /api/periods/:id/extras` and `PUT /api/periods/:id/extras/:extraId`.
 * An extra is either a catalogue ingredient, with or without an amount ("1 gallon
 * of milk", "coffee"), or a line of free text for anything else ("paper towels").
 */
export const periodExtraSaveRequestSchema = z
  .object({
    ingredientId: z.uuid("Choose an ingredient from the list.").nullable(),
    label: z
      .string()
      .trim()
      .min(1, "Say what the item is.")
      .max(EXTRA_LABEL_MAX_CHARS, `Keep it under ${EXTRA_LABEL_MAX_CHARS} characters.`)
      .nullable(),
    amount: z
      .number(NUMBER_MESSAGE)
      .finite(NUMBER_MESSAGE)
      .min(0.001, "An amount must be more than zero.")
      .max(EXTRA_MAX_AMOUNT, "That amount is too large.")
      .nullable(),
    unit: unitSchema.nullable(),
  })
  .refine((extra) => (extra.ingredientId === null) !== (extra.label === null), {
    path: ["label"],
    message: "Choose an ingredient, or type what the item is.",
  })
  .refine((extra) => (extra.amount === null) === (extra.unit === null), {
    path: ["unit"],
    message: "An amount needs a unit, and a unit needs an amount.",
  })
  .refine((extra) => extra.ingredientId !== null || extra.amount === null, {
    path: ["amount"],
    message: "Put the amount in the text: “2 rolls of paper towels”.",
  });
export type PeriodExtraSaveRequest = z.infer<typeof periodExtraSaveRequestSchema>;

/** A recipe planned for a period. */
export const periodRecipeSchema = z.object({
  recipeId: z.string(),
  title: z.string(),
  /** How many the recipe makes as written. Null when the recipe does not say. */
  recipeServings: z.number().nullable(),
  /** How many it is planned for. Null means as written. */
  servings: z.number().nullable(),
  /** Null until the recipe is cooked. Cooked recipes are left out of the report. */
  cookedAt: z.string().nullable(),
  lineCount: z.number(),
  /** Lines with no catalogue ingredient chosen; the report lists them apart. */
  unmatchedCount: z.number(),
});
export type PeriodRecipe = z.infer<typeof periodRecipeSchema>;

export const periodExtraSchema = z.object({
  id: z.string(),
  /** Null for a free-text item. */
  ingredient: ingredientSchema.nullable(),
  /** The free text. Null when `ingredient` is set. */
  label: z.string().nullable(),
  /** Null: any amount will do. */
  amount: z.number().nullable(),
  unit: unitSchema.nullable(),
});
export type PeriodExtra = z.infer<typeof periodExtraSchema>;

const periodFields = {
  id: z.string(),
  name: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  status: z.enum(PERIOD_STATUSES),
};

/** A period with everything planned for it. Recipes and extras in the order added. */
export const periodSchema = z.object({
  ...periodFields,
  recipes: z.array(periodRecipeSchema),
  extras: z.array(periodExtraSchema),
});
export type Period = z.infer<typeof periodSchema>;

export const periodSummarySchema = z.object({
  ...periodFields,
  recipeCount: z.number(),
  extraCount: z.number(),
});
export type PeriodSummary = z.infer<typeof periodSummarySchema>;

/** Response body of `GET /api/periods`. Latest first. */
export const periodListResponseSchema = z.object({ periods: z.array(periodSummarySchema) });
export type PeriodListResponse = z.infer<typeof periodListResponseSchema>;

/** Response body of `GET /api/periods/:id/needs`. */
export const periodNeedsResponseSchema = z.object({
  period: periodSummarySchema,
  report: needsReportSchema,
});
export type PeriodNeedsResponse = z.infer<typeof periodNeedsResponseSchema>;
