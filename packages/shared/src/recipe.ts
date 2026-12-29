import { z } from "zod";
import { ingredientSchema } from "./ingredient";
import { unitSchema } from "./units";

// Limits on what is sent to the line reader (an LLM), which bound what one import
// can cost, and on what a saved recipe may hold.
export const RECIPE_MAX_LINES_READ = 60;
export const RECIPE_LINE_MAX_CHARS = 200;
export const RECIPE_MAX_INGREDIENTS = 100;
export const RECIPE_TEXT_MAX_CHARS = 20_000;
export const RECIPE_MAX_AMOUNT = 100_000;
const RAW_TEXT_MAX_CHARS = 500;

const webAddress = (message: string) =>
  z
    .string(message)
    .trim()
    .max(2000, "That address is too long.")
    // Only a rough shape check: the server decides what it will actually open.
    .regex(/^https?:\/\/[^\s/?#]+\.[^\s]+$/i, message);

/** Body of `POST /api/recipes/import`: a recipe page's address, or pasted ingredient lines. */
export const recipeImportRequestSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("url"),
    url: webAddress("Enter the web address of a recipe, starting with https://"),
  }),
  z.object({
    kind: z.literal("text"),
    text: z
      .string("Paste the ingredient list.")
      .max(RECIPE_TEXT_MAX_CHARS, "That is too much text. Paste only the ingredient list.")
      .refine((value) => value.trim() !== "", "Paste the ingredient list."),
  }),
]);
export type RecipeImportRequest = z.infer<typeof recipeImportRequestSchema>;

/** One ingredient line of a recipe, as shown for review and on the recipe's page. */
export const recipeLineSchema = z.object({
  /** The line as the recipe wrote it. Always kept. */
  rawText: z.string(),
  /** Null when the line has not been matched to a catalogue ingredient. */
  ingredient: ingredientSchema.nullable(),
  /** Null for "salt, to taste": needed, but in no stated amount. */
  amount: z.number().nullable(),
  unit: unitSchema.nullable(),
  /** "finely diced" */
  preparation: z.string().nullable(),
  optional: z.boolean(),
});
export type RecipeLine = z.infer<typeof recipeLineSchema>;

/**
 * Why the lines of an import were not read automatically. Each one leaves the
 * person to fill the lines in by hand; none of them fails the import.
 */
export const READING_SKIPPED_REASONS = [
  /** The server has no key for the line reader. */
  "not_configured",
  /** The account's email address is not confirmed yet. */
  "unverified",
  /** This person has used today's automatic imports. */
  "daily_limit",
  /** The whole app has used this month's budget. */
  "monthly_budget",
  /** The reader failed, declined or returned something unusable. */
  "failed",
] as const;
export type ReadingSkippedReason = (typeof READING_SKIPPED_REASONS)[number];

/**
 * Response body of `POST /api/recipes/import`: a recipe ready for review. Nothing
 * is saved until it is sent back through `POST /api/recipes`.
 */
export const recipeDraftSchema = z.object({
  title: z.string(),
  sourceUrl: z.string().nullable(),
  imageUrl: z.string().nullable(),
  servings: z.number().nullable(),
  lines: z.array(recipeLineSchema),
  /** Null when the lines were read automatically. */
  readingSkipped: z.enum(READING_SKIPPED_REASONS).nullable(),
  /**
   * Lines left for the person to fill in although reading ran: those beyond the
   * reader's limits, and those it returned nothing for.
   */
  linesNotRead: z.number(),
});
export type RecipeDraft = z.infer<typeof recipeDraftSchema>;

const NUMBER_MESSAGE = "Enter an amount as a number.";

const savedLineSchema = z
  .object({
    rawText: z
      .string()
      .trim()
      .min(1, "Each line needs its text.")
      .max(RAW_TEXT_MAX_CHARS, "That line is too long."),
    ingredientId: z.uuid("Choose an ingredient from the list.").nullable(),
    amount: z
      .number(NUMBER_MESSAGE)
      .finite(NUMBER_MESSAGE)
      // Amounts are kept to three decimal places; anything smaller would round to nothing.
      .min(0.001, "An amount must be more than zero.")
      .max(RECIPE_MAX_AMOUNT, "That amount is too large.")
      .nullable(),
    unit: unitSchema.nullable(),
    preparation: z.string().trim().max(200, "Keep the note under 200 characters.").nullable(),
    optional: z.boolean(),
  })
  .refine((line) => (line.amount === null) === (line.unit === null), {
    path: ["unit"],
    message: "An amount needs a unit, and a unit needs an amount.",
  });

/** Body of `POST /api/recipes` and `PUT /api/recipes/:id`. */
export const recipeSaveRequestSchema = z.object({
  title: z
    .string("Give the recipe a name.")
    .trim()
    .min(1, "Give the recipe a name.")
    .max(200, "Keep the name under 200 characters."),
  sourceUrl: webAddress("Enter a web address starting with https://").nullable(),
  imageUrl: webAddress("Enter a web address starting with https://").nullable(),
  servings: z
    .number("Enter servings as a number.")
    .min(1, "Servings must be at least 1.")
    .max(1000, "That is too many servings.")
    .nullable(),
  notes: z.string().trim().max(2000, "Keep notes under 2,000 characters.").nullable(),
  ingredients: z
    .array(savedLineSchema)
    .max(RECIPE_MAX_INGREDIENTS, `A recipe can have at most ${RECIPE_MAX_INGREDIENTS} lines.`),
});
export type RecipeSaveRequest = z.infer<typeof recipeSaveRequestSchema>;

/** A saved recipe. Instructions are never stored: `sourceUrl` links to them. */
export const recipeSchema = z.object({
  id: z.string(),
  title: z.string(),
  sourceUrl: z.string().nullable(),
  imageUrl: z.string().nullable(),
  servings: z.number().nullable(),
  notes: z.string().nullable(),
  lines: z.array(recipeLineSchema),
  updatedAt: z.string(),
});
export type Recipe = z.infer<typeof recipeSchema>;

export const recipeSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  sourceUrl: z.string().nullable(),
  servings: z.number().nullable(),
  lineCount: z.number(),
  /** Lines with no catalogue ingredient chosen; the needs report cannot count these. */
  unmatchedCount: z.number(),
});
export type RecipeSummary = z.infer<typeof recipeSummarySchema>;

/** Response body of `GET /api/recipes`. Ordered by title. */
export const recipeListResponseSchema = z.object({ recipes: z.array(recipeSummarySchema) });
export type RecipeListResponse = z.infer<typeof recipeListResponseSchema>;

/**
 * Splits pasted text into ingredient lines: one per non-empty line, with list
 * bullets and numbering ("- ", "• ", "1. ") removed.
 */
export function splitIngredientText(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*(?:[-*•·▢☐□]+|\d+[.)])\s+/, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((line) => line !== "");
}
