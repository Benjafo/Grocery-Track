import { convertToDimension } from "./convert";
import {
  COUNT_UNIT,
  UNITS,
  type ConversionFacts,
  type Dimension,
  type Quantity,
  type Unit,
} from "./definitions";

// Choosing and showing units for an ingredient. Display only: nothing here changes
// what an amount is worth.

/** The parts of a catalogue ingredient that decide which units make sense for it. */
export interface UnitContext extends ConversionFacts {
  defaultDimension: Dimension;
  countLabel?: string | null;
}

/**
 * The units an amount of this ingredient can be entered in: those that convert to
 * its default dimension with the facts it has. Flour (weighed, with a density) can
 * be entered by weight or volume; spinach (weighed, no density) only by weight.
 * Offering only these means a stored amount can always be compared.
 */
export function usableUnits(ingredient: UnitContext): Unit[] {
  return UNITS.filter(
    (unit) => convertToDimension({ amount: 1, unit }, ingredient.defaultDimension, ingredient).ok,
  );
}

const IRREGULAR_PLURALS: Record<string, string> = {
  potato: "potatoes",
  "sweet potato": "sweet potatoes",
  tomato: "tomatoes",
  mango: "mangoes",
  leaf: "leaves",
  loaf: "loaves",
  // Said the same for one or many.
  zucchini: "zucchini",
  squash: "squash",
  naan: "naan",
};

/** "clove" gives "cloves", "bunch" gives "bunches", "potato" gives "potatoes". */
export function pluralise(word: string): string {
  const irregular = IRREGULAR_PLURALS[word];
  if (irregular) return irregular;
  if (/(s|x|z|ch|sh)$/.test(word)) return `${word}es`;
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`;
  return `${word}s`;
}

/**
 * The word to show after an amount: "cups", "lb", "cloves". Abbreviations (g, oz,
 * tsp) are the same for any amount; words are pluralised unless the amount is 1.
 * A count with no label has no word at all: "3".
 */
export function unitText(unit: Unit, amount: number, countLabel?: string | null): string {
  const singular = amount === 1;
  if (unit === COUNT_UNIT) {
    if (!countLabel) return "";
    return singular ? countLabel : pluralise(countLabel);
  }
  if (unit === "cup" || unit === "pint" || unit === "quart" || unit === "gallon") {
    return singular ? unit : `${unit}s`;
  }
  return unit;
}

/**
 * An amount for display, rounded to what is useful to read: 3 decimals below 1 (so
 * an eighth of a teaspoon reads 0.125, not 0.13), 2 below 10, 1 below 100, none
 * above. Never used for storage or arithmetic.
 */
export function formatAmount(amount: number): string {
  const magnitude = Math.abs(amount);
  const decimals = magnitude >= 100 ? 0 : magnitude >= 10 ? 1 : magnitude >= 1 ? 2 : 3;
  // Number() drops trailing zeros: "1.50" becomes "1.5".
  return String(Number(amount.toFixed(decimals)));
}

/** "2 cloves", "1.5 lb", "3". */
export function formatQuantity(quantity: Quantity, countLabel?: string | null): string {
  const word = unitText(quantity.unit, quantity.amount, countLabel);
  const number = formatAmount(quantity.amount);
  return word ? `${number} ${word}` : number;
}

const ADJUST_STEPS: Record<Unit, number> = {
  g: 50,
  kg: 0.25,
  oz: 1,
  lb: 0.25,
  ml: 50,
  l: 0.25,
  tsp: 0.5,
  tbsp: 0.5,
  "fl oz": 1,
  cup: 0.25,
  pint: 0.5,
  quart: 0.5,
  gallon: 0.25,
  each: 1,
};

/** How much one tap of plus or minus changes an amount in this unit. */
export function adjustStep(unit: Unit): number {
  return ADJUST_STEPS[unit];
}
