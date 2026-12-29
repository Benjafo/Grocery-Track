import {
  dimensionOf,
  parseAmount,
  parseQuantity,
  unitText,
  usableUnits,
  type Ingredient,
  type IngredientCategory,
  type PantryItem,
  type Quantity,
  type Unit,
} from "@grocery-track/shared";

// What the pantry screen shows and in what order. No amounts are computed here:
// all quantity maths comes from @grocery-track/shared.

/** Store sections in the order a shop is usually walked, with the names shown on screen. */
export const SECTIONS: { id: IngredientCategory; name: string }[] = [
  { id: "produce", name: "Produce" },
  { id: "dairy", name: "Dairy and eggs" },
  { id: "meat", name: "Meat and seafood" },
  { id: "bakery", name: "Bakery" },
  // The catalogue calls this category "pantry"; on a screen already called Pantry
  // that would read as "everything", so it gets the name of where it is kept.
  { id: "pantry", name: "Cupboard" },
  { id: "frozen", name: "Freezer" },
  { id: "household", name: "Household" },
  { id: "other", name: "Everything else" },
];

export interface PantrySection {
  id: IngredientCategory;
  name: string;
  items: PantryItem[];
}

/** Items under their store section, sections in shop order, empty sections left out. */
export function groupBySection(items: PantryItem[]): PantrySection[] {
  return SECTIONS.map((section) => ({
    ...section,
    items: items
      .filter((item) => item.ingredient.category === section.id)
      .sort((a, b) => a.ingredient.name.localeCompare(b.ingredient.name)),
  })).filter((section) => section.items.length > 0);
}

// US kitchen habits first, then metric.
export const UNIT_ORDER: Unit[] = [
  "each",
  "lb",
  "oz",
  "cup",
  "fl oz",
  "tbsp",
  "tsp",
  "pint",
  "quart",
  "gallon",
  "g",
  "kg",
  "ml",
  "l",
];

// Counting words that name the package a thing is sold in. "2 cans of beans" is how
// people say it; "2 slices of bacon" or "2 potatoes" is not how those are bought.
const PACKAGE_LABELS = new Set([
  "can",
  "packet",
  "package",
  "stick",
  "jar",
  "bottle",
  "box",
  "bag",
  "carton",
  "tub",
]);

/** The unit a new amount of this ingredient most likely comes in, as it is bought. */
export function defaultUnit(ingredient: Ingredient): Unit {
  if (ingredient.defaultDimension === "count") return "each";
  if (
    ingredient.countLabel !== null &&
    PACKAGE_LABELS.has(ingredient.countLabel) &&
    usableUnits(ingredient).includes("each")
  ) {
    return "each";
  }
  if (ingredient.defaultDimension === "volume") return "fl oz";
  return ingredient.category === "meat" || ingredient.category === "produce" ? "lb" : "oz";
}

/**
 * The units to offer for this ingredient: `first` (the one already in use, or the
 * likely default), then the rest of the ingredient's own dimension, then the others.
 */
export function unitChoices(ingredient: Ingredient, first: Unit = defaultUnit(ingredient)): Unit[] {
  const usable = usableUnits(ingredient);
  const rank = (unit: Unit) =>
    (unit === first ? 0 : dimensionOf(unit) === ingredient.defaultDimension ? 100 : 200) +
    UNIT_ORDER.indexOf(unit);
  return [...usable].sort((a, b) => rank(a) - rank(b));
}

/** The words on a unit button: "cloves" for garlic's count, "count" for an unlabelled one. */
export function unitChoiceLabel(unit: Unit, ingredient: Ingredient): string {
  if (unit === "each") return unitText(unit, 2, ingredient.countLabel) || "count";
  return unitText(unit, 2);
}

export type AmountEntry = { ok: true; quantity: Quantity } | { ok: false; message: string };

/**
 * Reads what was typed in the amount box. A bare number takes the selected unit;
 * "2 lb" or "3 cloves" carries its own, if this ingredient can be measured that way.
 */
export function readAmountEntry(text: string, selected: Unit, ingredient: Ingredient): AmountEntry {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, message: "Enter an amount." };

  if (!/[A-Za-z#]/.test(trimmed)) {
    const amount = parseAmount(trimmed);
    if (amount === null) {
      return { ok: false, message: "Enter a number, like 2, 1.5 or 1 1/2." };
    }
    return { ok: true, quantity: { amount, unit: selected } };
  }

  const parsed = parseQuantity(trimmed, ingredient.countLabel);
  if (!parsed.ok) {
    return {
      ok: false,
      message:
        parsed.reason === "unknown_unit"
          ? "That unit is not one the app knows. Type just the number and choose one of the units shown."
          : "Enter a number, like 2, 1.5 or 1 1/2.",
    };
  }
  if (!usableUnits(ingredient).includes(parsed.quantity.unit)) {
    return {
      ok: false,
      message: `${ingredient.name.charAt(0).toUpperCase()}${ingredient.name.slice(1)} cannot be measured in ${unitText(parsed.quantity.unit, 2) || "a count"}. Choose one of the units shown.`,
    };
  }
  return parsed;
}
