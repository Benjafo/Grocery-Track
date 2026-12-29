import { COUNT_UNIT, type Quantity, type Unit } from "./definitions";

// Reading amounts and units that a person typed ("1 1/2 cups", "500g", "3").
// Free-form recipe lines are not parsed here: the server does that with an LLM and
// hands back an amount and one of the unit names understood below.

const UNICODE_FRACTIONS: Record<string, string> = {
  "½": "1/2",
  "⅓": "1/3",
  "⅔": "2/3",
  "¼": "1/4",
  "¾": "3/4",
  "⅕": "1/5",
  "⅖": "2/5",
  "⅗": "3/5",
  "⅘": "4/5",
  "⅙": "1/6",
  "⅚": "5/6",
  "⅛": "1/8",
  "⅜": "3/8",
  "⅝": "5/8",
  "⅞": "7/8",
};
const UNICODE_FRACTION_PATTERN = new RegExp(`[${Object.keys(UNICODE_FRACTIONS).join("")}]`, "g");

/**
 * Reads a non-negative amount: "2", "1.5", ".5", "1,000", "3/4", "1 1/2", "1-1/2",
 * "½", "1½". Returns null for anything else, including ranges ("2-3") and a decimal
 * comma ("1,5"), because guessing which number was meant could be silently wrong.
 */
export function parseAmount(text: string): number | null {
  const cleaned = text
    .replace(UNICODE_FRACTION_PATTERN, (char) => ` ${UNICODE_FRACTIONS[char]}`)
    .trim()
    .replace(/\s+/g, " ");

  let value: number | null = null;
  let match: RegExpExecArray | null;

  if (/^(\d+\.?\d*|\.\d+)$/.test(cleaned)) {
    value = Number(cleaned);
  } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    value = Number(cleaned.replaceAll(",", ""));
  } else if ((match = /^(\d+)\/(\d+)$/.exec(cleaned))) {
    value = Number(match[1]) / Number(match[2]);
  } else if ((match = /^(\d+)[ -](\d+)\/(\d+)$/.exec(cleaned))) {
    value = Number(match[1]) + Number(match[2]) / Number(match[3]);
  }

  // A zero denominator gives Infinity or NaN, which is not an amount.
  return value !== null && Number.isFinite(value) ? value : null;
}

const UNIT_WORDS: Record<string, Unit> = {};
function words(unit: Unit, ...spellings: string[]) {
  for (const spelling of spellings) UNIT_WORDS[spelling] = unit;
}
words("g", "g", "gram", "grams", "gm", "gms");
words("kg", "kg", "kgs", "kilo", "kilos", "kilogram", "kilograms");
words("oz", "oz", "ounce", "ounces");
words("lb", "lb", "lbs", "pound", "pounds", "#");
words("ml", "ml", "mls", "milliliter", "milliliters", "millilitre", "millilitres", "cc");
words("l", "l", "liter", "liters", "litre", "litres");
words("tsp", "tsp", "tsps", "teaspoon", "teaspoons");
words("tbsp", "tbsp", "tbsps", "tbs", "tbl", "tablespoon", "tablespoons");
words("fl oz", "fl oz", "floz", "fluid oz", "fluid ounce", "fluid ounces");
words("cup", "cup", "cups", "c");
words("pint", "pint", "pints", "pt", "pts");
words("quart", "quart", "quarts", "qt", "qts");
words("gallon", "gallon", "gallons", "gal", "gals");
words(COUNT_UNIT, "", "each", "ea", "piece", "pieces", "pc", "pcs", "whole", "count", "ct");
words(COUNT_UNIT, "unit", "units", "item", "items");

/** Plural spellings of a count label: "clove" gives cloves; "bunch", bunches; "berry", berries. */
function plurals(label: string): string[] {
  const forms = [`${label}s`, `${label}es`];
  if (label.endsWith("y")) forms.push(`${label.slice(0, -1)}ies`);
  if (label.endsWith("f")) forms.push(`${label.slice(0, -1)}ves`);
  return forms;
}

/**
 * Reads a unit name or abbreviation. An empty string means a bare count ("3").
 * `countLabel` is the ingredient's own counting word, so "cloves" is understood for
 * garlic and nowhere else. Returns null when the word is not a unit the app knows.
 */
export function parseUnit(text: string, countLabel?: string | null): Unit | null {
  const trimmed = text.trim();
  // The one place capitals matter: recipe shorthand "T" is a tablespoon, "t" a teaspoon.
  if (trimmed === "T") return "tbsp";
  if (trimmed === "t") return "tsp";

  const word = trimmed.toLowerCase().replaceAll(".", "").replace(/\s+/g, " ").trim();
  const unit = UNIT_WORDS[word];
  if (unit) return unit;

  const label = countLabel?.trim().toLowerCase();
  if (label && (word === label || plurals(label).includes(word))) return COUNT_UNIT;
  return null;
}

export type ParseFailure =
  /** Nothing was typed. */
  | "empty"
  /** The number could not be read (see `parseAmount`). */
  | "invalid_amount"
  /** The number was fine but the unit is not one the app knows. */
  | "unknown_unit";

export type ParseResult = { ok: true; quantity: Quantity } | { ok: false; reason: ParseFailure };

/**
 * Reads an amount followed by an optional unit: "2 cups", "1 1/2 lb", "500g", "3",
 * "2 cloves" (with `countLabel` "clove"). Fails explicitly rather than guessing.
 */
export function parseQuantity(text: string, countLabel?: string | null): ParseResult {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, reason: "empty" };

  // The unit starts at the first letter (or "#", shorthand for pounds).
  const unitStart = trimmed.search(/[A-Za-z#]/);
  const amountText = unitStart === -1 ? trimmed : trimmed.slice(0, unitStart);
  const unitText = unitStart === -1 ? "" : trimmed.slice(unitStart);

  const amount = parseAmount(amountText);
  if (amount === null) return { ok: false, reason: "invalid_amount" };

  const unit = parseUnit(unitText, countLabel);
  if (unit === null) return { ok: false, reason: "unknown_unit" };

  return { ok: true, quantity: { amount, unit } };
}

/**
 * Splits a recipe line that starts with an amount: "1 1/2 cups flour, sifted" gives
 * 1.5 cups and "flour, sifted". Only the plain cases are read. Anything else (a
 * range, "a pinch of", a size in brackets) comes back whole with no quantity, so
 * a person or the line parser on the server decides instead of a guess being made.
 */
export function splitLeadingQuantity(text: string): { quantity: Quantity | null; rest: string } {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  // Longest first, so "1 1/2 cups" wins over "1".
  for (let count = Math.min(4, tokens.length); count >= 1; count--) {
    const parsed = parseQuantity(tokens.slice(0, count).join(" "));
    if (parsed.ok && parsed.quantity.amount > 0) {
      return { quantity: parsed.quantity, rest: tokens.slice(count).join(" ") };
    }
  }
  return { quantity: null, rest: tokens.join(" ") };
}
