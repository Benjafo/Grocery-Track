import { conversionFactsOf, type Ingredient } from "./ingredient";
import { servingsScale, type NeedsRecipe } from "./needs";
import {
  BASE_UNIT,
  convertToDimension,
  convertToUnit,
  roundAmount,
  type ConversionFailure,
  type Quantity,
  type Unit,
} from "./units";

// Moving amounts in and out of the pantry: adding what was bought when a trip is
// finished, taking away what a cooked recipe used, and the quick adjust on the
// pantry screen. Pure functions; the API reads and writes the rows (rule 2).

/** An amount of one ingredient, as someone stated it. */
export interface StatedAmount {
  ingredientId: string;
  amount: number;
  unit: Unit;
}

export interface IngredientTotal {
  ingredientId: string;
  /** In the base unit (g, ml or each) of the ingredient's default dimension. */
  baseAmount: number;
  /** The unit of the first amount added: the one to show a new pantry row in. */
  unit: Unit;
}

export interface NotCounted<T> {
  item: T;
  reason: ConversionFailure | "unknown_ingredient";
}

/**
 * Adds up stated amounts per ingredient, each converted to the base unit of its
 * ingredient's default dimension. An amount that cannot be converted is not
 * guessed at: it comes back in `notCounted`, and the caller must say so.
 */
export function totalsByIngredient<T extends StatedAmount>(
  items: T[],
  ingredients: Ingredient[],
): { totals: IngredientTotal[]; notCounted: NotCounted<T>[] } {
  const catalogue = new Map(ingredients.map((ingredient) => [ingredient.id, ingredient]));
  const totals = new Map<string, IngredientTotal>();
  const notCounted: NotCounted<T>[] = [];

  for (const item of items) {
    const ingredient = catalogue.get(item.ingredientId);
    if (!ingredient) {
      notCounted.push({ item, reason: "unknown_ingredient" });
      continue;
    }
    const converted = convertToDimension(
      { amount: item.amount, unit: item.unit },
      ingredient.defaultDimension,
      conversionFactsOf(ingredient),
    );
    if (!converted.ok) {
      notCounted.push({ item, reason: converted.reason });
      continue;
    }
    const total = totals.get(ingredient.id);
    if (total) total.baseAmount += converted.amount;
    else {
      totals.set(ingredient.id, {
        ingredientId: ingredient.id,
        baseAmount: converted.amount,
        unit: item.unit,
      });
    }
  }
  return { totals: [...totals.values()], notCounted };
}

/** Why a recipe line takes nothing out of the pantry when the recipe is cooked. */
export type LineNotUsedReason =
  /** No catalogue ingredient chosen. */
  | "unmatched"
  /** "Salt, to taste": there is no amount to take away. */
  | "no_amount"
  /** Optional lines are not counted when planning, so not when cooking either. */
  | "optional"
  /** Servings are set but the recipe does not say how many it makes. */
  | "unknown_servings";

export interface RecipeUse {
  /** What cooking the recipe uses, scaled to the servings it was planned for. */
  used: (StatedAmount & { rawText: string })[];
  notUsed: { rawText: string; reason: LineNotUsedReason }[];
}

/**
 * What a planned recipe uses when it is cooked: each line's amount times the same
 * scale the needs report applies. Lines with nothing to take away are listed, not
 * dropped.
 */
export function recipeUse(
  recipe: Pick<NeedsRecipe, "recipeServings" | "targetServings" | "lines">,
): RecipeUse {
  const scale = servingsScale(recipe.targetServings, recipe.recipeServings);
  const used: RecipeUse["used"] = [];
  const notUsed: RecipeUse["notUsed"] = [];

  for (const line of recipe.lines) {
    const skip = (reason: LineNotUsedReason) => notUsed.push({ rawText: line.rawText, reason });
    if (line.optional) skip("optional");
    else if (line.ingredientId === null) skip("unmatched");
    else if (line.amount === null || line.unit === null) skip("no_amount");
    else if (scale === null) skip("unknown_servings");
    else {
      used.push({
        ingredientId: line.ingredientId,
        amount: line.amount * scale,
        unit: line.unit,
        rawText: line.rawText,
      });
    }
  }
  return { used, notUsed };
}

/** A pantry row's amounts: as the household sees it, and in the base unit. */
export interface PantryAmounts {
  amount: number;
  unit: Unit;
  baseAmount: number;
  /**
   * How much of an amount to take away was not there to take, in the base unit.
   * Zero unless the row ran out.
   */
  shortBy: number;
}

/**
 * A pantry row after `deltaBase` (in the ingredient's base unit; negative to take
 * away) is added to it. The row keeps the unit it had; a new row takes `newUnit`.
 * The result never goes below zero.
 *
 * What the row holds now is its amount and unit, converted afresh, so a density
 * corrected since it was saved is used (decision 37). The stored base amount is
 * used only while it still says the same thing as the amount shown, because it
 * is the more precise of the two: a gallon row adjusted a teaspoon at a time
 * would otherwise lose a little at every step. `current.unit` is null when the
 * stored unit could not be read; the stored base amount is all there is then.
 */
export function pantryAfterChange(
  ingredient: Ingredient,
  current: { amount: number; unit: Unit | null; baseAmount: number } | null,
  deltaBase: number,
  newUnit: Unit,
): PantryAmounts {
  const facts = conversionFactsOf(ingredient);
  const baseUnit = BASE_UNIT[ingredient.defaultDimension];

  let currentBase = current?.baseAmount ?? 0;
  if (current && current.unit !== null) {
    const fresh = convertToDimension(
      { amount: current.amount, unit: current.unit },
      ingredient.defaultDimension,
      facts,
    );
    if (fresh.ok) {
      const stored = convertToUnit(
        { amount: current.baseAmount, unit: baseUnit },
        current.unit,
        facts,
      );
      const storedAgrees = stored.ok && roundAmount(stored.amount) === roundAmount(current.amount);
      if (!storedAgrees) currentBase = fresh.amount;
    }
  }

  const baseAmount = roundAmount(Math.max(0, currentBase + deltaBase));
  const shortBy = roundAmount(Math.max(0, -(currentBase + deltaBase)));
  const keptUnit = current ? current.unit : newUnit;
  const shown: Quantity = { amount: baseAmount, unit: baseUnit };
  if (keptUnit !== null) {
    const inKept = convertToUnit(shown, keptUnit, facts);
    // If the unit can no longer be converted (the ingredient's facts changed),
    // the amount is shown in the base unit instead of a stale number.
    if (inKept.ok) {
      return { amount: roundAmount(inKept.amount), unit: keptUnit, baseAmount, shortBy };
    }
  }
  return { ...shown, baseAmount, shortBy };
}
