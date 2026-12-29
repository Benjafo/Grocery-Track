import { z } from "zod";
import { conversionFactsOf, ingredientSchema, type Ingredient } from "./ingredient";
import {
  BASE_UNIT,
  convertToDimension,
  convertToUnit,
  quantitySchema,
  roundAmount,
  unitSchema,
  type ConversionFailure,
  type Quantity,
  type Unit,
} from "./units";

// The needs calculation: what a period's recipes and extras require, set against
// the pantry. A pure function, described in "The needs calculation" in
// docs/DATA_MODEL.md. The API builds the report with it; nothing else adds up
// required amounts (rule 2 in CLAUDE.md).
//
// The rule it exists to keep (rule 3): an amount that cannot be converted is never
// guessed at and never dropped. Its row becomes "check manually" and carries the
// amounts as they were stated.

export const NEED_STATUSES = [
  /** Needed, and the pantry has none. */
  "missing",
  /** The pantry has some, but not enough. */
  "partly_covered",
  /** The pantry has enough. */
  "covered",
  /** Some amount could not be compared; the person has to look. */
  "check_manually",
  /** A staple the pantry does not track (salt, water): listed apart, not bought. */
  "assumed_on_hand",
] as const;
export type NeedStatus = (typeof NEED_STATUSES)[number];

/** Why one stated amount could not be added to an ingredient's total. */
export const NEED_PART_PROBLEMS = [
  "invalid_amount",
  "missing_density",
  "missing_unit_weight",
  /** The period sets servings for a recipe that does not say how many it makes. */
  "unknown_servings",
] as const satisfies readonly (ConversionFailure | "unknown_servings")[];
export type NeedPartProblem = (typeof NEED_PART_PROBLEMS)[number];

export const needSourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("recipe"),
    recipeId: z.string(),
    title: z.string(),
    /** The line as the recipe wrote it. */
    rawText: z.string(),
  }),
  z.object({ kind: z.literal("extra"), extraId: z.string() }),
]);
export type NeedSource = z.infer<typeof needSourceSchema>;

/** One recipe line or extra that asks for an ingredient. */
export const needPartSchema = z.object({
  source: needSourceSchema,
  /**
   * The amount as stated, in its own unit, scaled to the period's servings. Null
   * when no amount was stated ("salt, to taste"). With the problem
   * `unknown_servings` it is the amount as written, not scaled.
   */
  quantity: quantitySchema.nullable(),
  /** Set when this amount is not part of the row's `required` total. */
  problem: z.enum(NEED_PART_PROBLEMS).nullable(),
});
export type NeedPart = z.infer<typeof needPartSchema>;

/**
 * One ingredient of the report. `required`, `onHand` and `toBuy` are all in the
 * same unit, so the row can be checked by eye: to buy is required minus on hand.
 */
export const needRowSchema = z.object({
  ingredient: ingredientSchema,
  status: z.enum(NEED_STATUSES),
  /**
   * The total of the parts that could be added up. Null when none could, or none
   * stated an amount. In a "check manually" row this is only the part of the need
   * that could be counted.
   */
  required: quantitySchema.nullable(),
  /**
   * What the pantry has, in the row's unit: zero when it has none. Null when it is
   * not compared: an assumed staple, or a pantry amount that cannot be converted.
   */
  onHand: quantitySchema.nullable(),
  /** Null when there is no number to give: see `status` and `unquantified`. */
  toBuy: quantitySchema.nullable(),
  /** The pantry row exactly as the household keeps it. Null when there is none. */
  pantry: quantitySchema.nullable(),
  /** At least one part asks for this ingredient in no stated amount. */
  unquantified: z.boolean(),
  /**
   * What is in the cart on this trip, in the row's unit: zero when there is none.
   * Null when a cart amount cannot be converted; the row is then "check manually".
   */
  inCart: quantitySchema.nullable(),
  /** To buy, less what is in the cart. Null whenever `toBuy` is. */
  remaining: quantitySchema.nullable(),
  /**
   * Still something to do about this ingredient on this trip: more to put in the
   * cart, or a row the person has to judge. False once the cart covers it.
   */
  outstanding: z.boolean(),
  parts: z.array(needPartSchema),
});
export type NeedRow = z.infer<typeof needRowSchema>;

/** A recipe line with no catalogue ingredient chosen: it cannot be counted. */
export const unmatchedLineSchema = z.object({
  recipeId: z.string(),
  title: z.string(),
  rawText: z.string(),
  /** What the line's amount is multiplied by for this period. Null: not known. */
  scale: z.number().nullable(),
});
export type UnmatchedLine = z.infer<typeof unmatchedLineSchema>;

/** An optional recipe line left out of the totals. */
export const skippedLineSchema = z.object({
  recipeId: z.string(),
  title: z.string(),
  rawText: z.string(),
});
export type SkippedLine = z.infer<typeof skippedLineSchema>;

/** A free-text extra ("paper towels"): always to buy, compared with nothing. */
export const otherItemSchema = z.object({
  extraId: z.string(),
  label: z.string(),
  /** Ticked off on this trip. */
  inCart: z.boolean(),
});
export type OtherItem = z.infer<typeof otherItemSchema>;

export const needsReportSchema = z.object({
  /** One row per ingredient, by name. */
  rows: z.array(needRowSchema),
  unmatched: z.array(unmatchedLineSchema),
  otherItems: z.array(otherItemSchema),
  optionalSkipped: z.array(skippedLineSchema),
});
export type NeedsReport = z.infer<typeof needsReportSchema>;

// ---- What goes in ----

export interface NeedsLine {
  rawText: string;
  /** Null when the line is not matched to a catalogue ingredient. */
  ingredientId: string | null;
  /** Amount and unit are null together: needed, in no stated amount. */
  amount: number | null;
  unit: Unit | null;
  optional: boolean;
}

export interface NeedsRecipe {
  recipeId: string;
  title: string;
  /** How many the recipe makes as written. Null when it does not say. */
  recipeServings: number | null;
  /** How many it is planned for in this period. Null means as written. */
  targetServings: number | null;
  /** A cooked recipe needs nothing more: it is left out. */
  cooked: boolean;
  lines: NeedsLine[];
}

export interface NeedsExtra {
  extraId: string;
  /** Null for a free-text item. */
  ingredientId: string | null;
  label: string | null;
  amount: number | null;
  unit: Unit | null;
}

export interface NeedsPantryItem {
  ingredientId: string;
  /** As the household entered it. Converted here, so a corrected fact is never stale. */
  amount: number;
  unit: Unit;
}

/** Something put in the cart on this trip and not yet moved to the pantry. */
export interface NeedsCartItem {
  ingredientId: string;
  amount: number;
  unit: Unit;
}

export interface NeedsInput {
  recipes: NeedsRecipe[];
  extras: NeedsExtra[];
  pantry: NeedsPantryItem[];
  /** What is in the cart now. Left out, the cart is empty. */
  cart?: NeedsCartItem[];
  /** The free-text extras ticked off on this trip. */
  cartExtraIds?: string[];
  /** Every ingredient the recipes, extras and pantry refer to. */
  ingredients: Ingredient[];
}

/** What a period asks for and what the pantry holds: everything `needs` reads but the cart. */
export type NeedsPlan = Omit<NeedsInput, "cart" | "cartExtraIds">;

// ---- The plan, sent to the web app ----
//
// The shopping screen works the report out itself, with this same function, so
// the list can follow the cart while the phone has no connection. JSON has no
// not-a-number: an amount the API could not read (see `stated` in the API) arrives
// as null beside a unit. A stated amount and its unit are otherwise null together,
// so that pairing is unambiguous, and it is turned back here.

const unreadableRestored = <Row extends { amount: number | null; unit: Unit | null }>(
  row: Row,
): Row => (row.amount === null && row.unit !== null ? { ...row, amount: Number.NaN } : row);

const needsLineSchema = z
  .object({
    rawText: z.string(),
    ingredientId: z.string().nullable(),
    amount: z.number().nullable(),
    unit: unitSchema.nullable(),
    optional: z.boolean(),
  })
  .transform(unreadableRestored);

const needsExtraSchema = z
  .object({
    extraId: z.string(),
    ingredientId: z.string().nullable(),
    label: z.string().nullable(),
    amount: z.number().nullable(),
    unit: unitSchema.nullable(),
  })
  .transform(unreadableRestored);

/** A `NeedsPlan` as the API sends it. Parsing gives back exactly what the API held. */
export const needsPlanSchema = z.object({
  recipes: z.array(
    z.object({
      recipeId: z.string(),
      title: z.string(),
      recipeServings: z.number().nullable(),
      targetServings: z.number().nullable(),
      cooked: z.boolean(),
      lines: z.array(needsLineSchema),
    }),
  ),
  extras: z.array(needsExtraSchema),
  pantry: z.array(z.object({ ingredientId: z.string(), amount: z.number(), unit: unitSchema })),
  ingredients: z.array(ingredientSchema),
}) satisfies z.ZodType<NeedsPlan>;

export interface NeedsOptions {
  /** Count optional recipe lines too. Off by default: they are listed apart. */
  includeOptional?: boolean;
}

const positive = (value: number | null): value is number =>
  value !== null && Number.isFinite(value) && value > 0;

/**
 * What a recipe's amounts are multiplied by: target servings over the servings it
 * makes as written. No target means as written. Null when a target is set but the
 * recipe does not say how many it makes, so there is nothing to scale from.
 */
export function servingsScale(
  targetServings: number | null,
  recipeServings: number | null,
): number | null {
  if (targetServings === null) return 1;
  if (!positive(targetServings) || !positive(recipeServings)) return null;
  return targetServings / recipeServings;
}

/** Below this, an amount reads badly ("0.012 gallons") and a smaller unit is tried. */
const READABLE_FROM = 0.25;

interface Tally {
  ingredient: Ingredient;
  parts: NeedPart[];
  /** Sum of the convertible parts, in the base unit of the ingredient's dimension. */
  sumBase: number;
  /** The units those parts were stated in, in order. */
  countedUnits: Unit[];
  problems: number;
  unquantified: boolean;
  /** What is in the cart, in the base unit, and the units it was added in. */
  cartBase: number;
  cartUnits: Unit[];
  /** Cart amounts that could not be converted. */
  cartProblems: number;
}

/** `units` with the most used first; ties keep the order they were first seen in. */
function byFrequency(units: Unit[]): Unit[] {
  const counts = new Map<Unit, number>();
  for (const unit of units) counts.set(unit, (counts.get(unit) ?? 0) + 1);
  return [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!);
}

function toRow(tally: Tally, pantry: Quantity | null): NeedRow {
  const { ingredient } = tally;
  const facts = conversionFactsOf(ingredient);
  const baseUnit = BASE_UNIT[ingredient.defaultDimension];

  const pantryConverted = pantry
    ? convertToDimension(pantry, ingredient.defaultDimension, facts)
    : null;
  /** Null: the pantry has an amount that cannot be compared. */
  const onHandBase =
    pantryConverted === null ? 0 : pantryConverted.ok ? pantryConverted.amount : null;
  const requiredBase = tally.countedUnits.length > 0 ? tally.sumBase : null;

  const inUnit = (base: number, unit: Unit): number | null => {
    const converted = convertToUnit({ amount: base, unit: baseUnit }, unit, facts);
    return converted.ok ? converted.amount : null;
  };

  // The unit the row is shown in: the one the household keeps this ingredient in,
  // else the one the recipes mostly use, unless the need would read as a sliver
  // of it; then the first unit that reads well, or failing that the smallest.
  const candidates = [
    ...(pantry && pantryConverted?.ok ? [pantry.unit] : []),
    ...byFrequency(tally.countedUnits),
    // Only reached when no recipe or pantry row gives a unit: what was bought.
    ...byFrequency(tally.cartUnits),
    baseUnit,
  ];
  const reference = (requiredBase ?? onHandBase ?? 0) || tally.cartBase;
  let unit = candidates[0]!;
  if (reference > 0) {
    let best = -1;
    for (const candidate of candidates) {
      const value = inUnit(reference, candidate);
      if (value === null) continue;
      if (value >= READABLE_FROM) {
        unit = candidate;
        break;
      }
      if (value > best) {
        best = value;
        unit = candidate;
      }
    }
  }
  const show = (base: number): Quantity => {
    const value = inUnit(base, unit);
    return value === null
      ? { amount: roundAmount(base), unit: baseUnit }
      : { amount: roundAmount(value), unit };
  };

  const required = requiredBase === null ? null : show(requiredBase);
  // A staple counts as on hand until the household starts tracking it. Once it has
  // a pantry row, even one at zero, it is compared like anything else.
  const assumed = ingredient.assumeOnHand && pantry === null;
  const onHand = assumed || onHandBase === null ? null : show(onHandBase);

  const inCart = tally.cartProblems > 0 ? null : show(tally.cartBase);

  let status: NeedStatus;
  let toBuy: Quantity | null = null;
  if (assumed) {
    status = "assumed_on_hand";
  } else if (tally.problems > 0 || onHand === null || inCart === null) {
    status = "check_manually";
  } else if (required === null) {
    // Needed in no stated amount: it is enough to have any.
    status = onHand.amount > 0 ? "covered" : "missing";
  } else {
    // Subtracted in the row's own unit, from the rounded amounts it shows.
    toBuy = {
      amount: roundAmount(Math.max(required.amount - onHand.amount, 0)),
      unit: required.unit,
    };
    status = toBuy.amount === 0 ? "covered" : onHand.amount === 0 ? "missing" : "partly_covered";
  }

  // Subtracted, like to buy, from the amounts the row shows.
  const remaining =
    toBuy && inCart
      ? { amount: roundAmount(Math.max(toBuy.amount - inCart.amount, 0)), unit: toBuy.unit }
      : null;
  let outstanding: boolean;
  if (status === "check_manually") outstanding = true;
  else if (status === "covered" || status === "assumed_on_hand") outstanding = false;
  // Needed in no stated amount: any in the cart will do.
  else outstanding = remaining ? remaining.amount > 0 : (inCart?.amount ?? 0) === 0;

  return {
    ingredient,
    status,
    required,
    onHand,
    toBuy,
    pantry: pantry ? { amount: pantry.amount, unit: pantry.unit } : null,
    unquantified: tally.unquantified,
    inCart,
    remaining,
    outstanding,
    parts: tally.parts,
  };
}

/**
 * Works out the needs report: for each ingredient the period's uncooked recipes and
 * extras ask for, how much is required, how much the pantry has, how much is to
 * buy, and how much of that is already in the cart.
 */
export function needs(input: NeedsInput, options: NeedsOptions = {}): NeedsReport {
  const ingredients = new Map(input.ingredients.map((ingredient) => [ingredient.id, ingredient]));
  const tallies = new Map<string, Tally>();
  const ticked = new Set(input.cartExtraIds ?? []);
  const unmatched: UnmatchedLine[] = [];
  const optionalSkipped: SkippedLine[] = [];
  const otherItems: OtherItem[] = [];

  function add(
    ingredient: Ingredient,
    source: NeedSource,
    stated: Quantity | null,
    scale: number | null,
  ): void {
    let tally = tallies.get(ingredient.id);
    if (!tally) {
      tally = {
        ingredient,
        parts: [],
        sumBase: 0,
        countedUnits: [],
        problems: 0,
        unquantified: false,
        cartBase: 0,
        cartUnits: [],
        cartProblems: 0,
      };
      tallies.set(ingredient.id, tally);
    }

    if (stated === null) {
      tally.unquantified = true;
      tally.parts.push({ source, quantity: null, problem: null });
      return;
    }
    if (!Number.isFinite(stated.amount) || stated.amount < 0) {
      tally.problems += 1;
      tally.parts.push({ source, quantity: null, problem: "invalid_amount" });
      return;
    }
    if (scale === null) {
      tally.problems += 1;
      tally.parts.push({
        source,
        quantity: { amount: roundAmount(stated.amount), unit: stated.unit },
        problem: "unknown_servings",
      });
      return;
    }

    const scaled = { amount: stated.amount * scale, unit: stated.unit };
    const quantity = { amount: roundAmount(scaled.amount), unit: scaled.unit };
    const converted = convertToDimension(
      scaled,
      ingredient.defaultDimension,
      conversionFactsOf(ingredient),
    );
    if (!converted.ok) {
      tally.problems += 1;
      tally.parts.push({ source, quantity, problem: converted.reason });
      return;
    }
    tally.sumBase += converted.amount;
    tally.countedUnits.push(stated.unit);
    tally.parts.push({ source, quantity, problem: null });
  }

  for (const recipe of input.recipes) {
    if (recipe.cooked) continue;
    const scale = servingsScale(recipe.targetServings, recipe.recipeServings);
    const { recipeId, title } = recipe;

    for (const line of recipe.lines) {
      if (line.optional && !options.includeOptional) {
        optionalSkipped.push({ recipeId, title, rawText: line.rawText });
        continue;
      }
      const ingredient =
        line.ingredientId === null ? undefined : ingredients.get(line.ingredientId);
      if (!ingredient) {
        unmatched.push({ recipeId, title, rawText: line.rawText, scale });
        continue;
      }
      const stated =
        line.amount !== null && line.unit !== null
          ? { amount: line.amount, unit: line.unit }
          : null;
      add(ingredient, { kind: "recipe", recipeId, title, rawText: line.rawText }, stated, scale);
    }
  }

  for (const extra of input.extras) {
    const ingredient =
      extra.ingredientId === null ? undefined : ingredients.get(extra.ingredientId);
    if (!ingredient) {
      otherItems.push({
        extraId: extra.extraId,
        label: extra.label ?? "",
        inCart: ticked.has(extra.extraId),
      });
      continue;
    }
    const stated =
      extra.amount !== null && extra.unit !== null
        ? { amount: extra.amount, unit: extra.unit }
        : null;
    add(ingredient, { kind: "extra", extraId: extra.extraId }, stated, 1);
  }

  // The cart counts only against what the plan asks for. Something bought that
  // nothing planned needs has no row here; the cart itself lists it.
  for (const item of input.cart ?? []) {
    const tally = tallies.get(item.ingredientId);
    if (!tally) continue;
    const converted = convertToDimension(
      { amount: item.amount, unit: item.unit },
      tally.ingredient.defaultDimension,
      conversionFactsOf(tally.ingredient),
    );
    if (!converted.ok) {
      tally.cartProblems += 1;
      continue;
    }
    tally.cartBase += converted.amount;
    tally.cartUnits.push(item.unit);
  }

  const pantry = new Map(
    input.pantry.map((item) => [item.ingredientId, { amount: item.amount, unit: item.unit }]),
  );
  const rows = [...tallies.values()]
    .map((tally) => toRow(tally, pantry.get(tally.ingredient.id) ?? null))
    .sort((a, b) => a.ingredient.name.localeCompare(b.ingredient.name));

  return { rows, unmatched, otherItems, optionalSkipped };
}
