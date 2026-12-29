import {
  formatAmount,
  parseAmount,
  PERIOD_MAX_SERVINGS,
  roundAmount,
  type Ingredient,
  type PeriodExtra,
  type PeriodExtraSaveRequest,
  type PeriodRecipe,
  type PeriodSaveRequest,
  type Quantity,
  type Unit,
} from "@grocery-track/shared";
import { readAmountEntry } from "../pantry/pantryView";

// What the period screens show and how typed input is read. Days are plain
// calendar days ("2027-01-04"), handled as text so no time zone can shift them.
// No amounts are converted or added here: that is @grocery-track/shared.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parts(day: string): { year: number; month: number; date: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return month >= 1 && month <= 12 && date >= 1 && date <= 31 ? { year, month, date } : null;
}

const two = (value: number) => String(value).padStart(2, "0");

/** Today where the person is, as "2027-01-04". */
export function localDay(now: Date = new Date()): string {
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** The day `count` days after `day`. An unreadable day is returned unchanged. */
export function addDays(day: string, count: number): string {
  const from = parts(day);
  if (!from) return day;
  const moved = new Date(Date.UTC(from.year, from.month - 1, from.date + count));
  return `${moved.getUTCFullYear()}-${two(moved.getUTCMonth() + 1)}-${two(moved.getUTCDate())}`;
}

/** "4 Jan" */
function dayText(day: string): string {
  const read = parts(day);
  return read ? `${read.date} ${MONTHS[read.month - 1]}` : day;
}

/** The name a new period starts with: "Week of 4 Jan". */
export function defaultPeriodName(startsOn: string): string {
  return `Week of ${dayText(startsOn)}`;
}

/** "4–10 Jan 2027", "28 Dec – 3 Jan 2027", or "4 Jan 2027" for a single day. */
export function dayRangeText(startsOn: string, endsOn: string): string {
  const from = parts(startsOn);
  const to = parts(endsOn);
  if (!from || !to) return `${startsOn} – ${endsOn}`;
  if (startsOn === endsOn) return `${dayText(endsOn)} ${to.year}`;
  if (from.year === to.year && from.month === to.month) {
    return `${from.date}–${dayText(endsOn)} ${to.year}`;
  }
  return `${dayText(startsOn)} – ${dayText(endsOn)} ${to.year}`;
}

const counted = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** "3 recipes, 2 extras", "1 recipe", "Nothing planned yet". */
export function plannedText(recipeCount: number, extraCount: number): string {
  const said = [
    recipeCount > 0 ? counted(recipeCount, "recipe", "recipes") : null,
    extraCount > 0 ? counted(extraCount, "extra", "extras") : null,
  ].filter((part) => part !== null);
  return said.length === 0 ? "Nothing planned yet" : said.join(", ");
}

/** How a planned recipe's servings read on its row. */
export function servingsText(recipe: PeriodRecipe): string {
  if (recipe.recipeServings === null) return "As written";
  const target = recipe.servings ?? recipe.recipeServings;
  return target === recipe.recipeServings
    ? `For ${formatAmount(target)}, as written`
    : `For ${formatAmount(target)} (the recipe serves ${formatAmount(recipe.recipeServings)})`;
}

/**
 * The servings one tap of plus or minus gives: a whole number either way, so 2.5
 * steps to 3 or 2. Null when the step would leave the range that can be saved.
 */
export function steppedServings(recipe: PeriodRecipe, direction: 1 | -1): number | null {
  if (recipe.recipeServings === null) return null;
  const current = recipe.servings ?? recipe.recipeServings;
  const next = direction === 1 ? Math.floor(current) + 1 : Math.ceil(current) - 1;
  return next >= 1 && next <= PERIOD_MAX_SERVINGS ? next : null;
}

export type ServingsEntry = { ok: true; servings: number } | { ok: false; message: string };

/** Reads the servings box: "6", "2.5", "1 1/2". */
export function readServings(text: string): ServingsEntry {
  const servings = parseAmount(text.trim());
  if (servings === null || servings <= 0) {
    return { ok: false, message: "Enter how many servings as a number, like 4 or 6." };
  }
  if (servings > PERIOD_MAX_SERVINGS) return { ok: false, message: "That is too many servings." };
  return { ok: true, servings: Math.round(servings * 100) / 100 };
}

/** What an extra is called on its row. */
export function extraName(extra: PeriodExtra): string {
  return extra.ingredient?.name ?? extra.label ?? "";
}

export function extraQuantity(extra: PeriodExtra): Quantity | null {
  return extra.amount !== null && extra.unit !== null
    ? { amount: extra.amount, unit: extra.unit }
    : null;
}

export type ExtraEntry =
  { ok: true; body: PeriodExtraSaveRequest } | { ok: false; message: string };

/**
 * Reads the extra panel for a catalogue ingredient. An empty amount box means any
 * amount will do; otherwise the amount must be in a unit that can be compared for
 * this ingredient, as in the pantry.
 */
export function readIngredientExtra(
  ingredient: Ingredient,
  amountText: string,
  selected: Unit,
): ExtraEntry {
  const body = { ingredientId: ingredient.id, label: null };
  if (amountText.trim() === "") return { ok: true, body: { ...body, amount: null, unit: null } };

  const entry = readAmountEntry(amountText, selected, ingredient);
  if (!entry.ok) return entry;
  if (entry.quantity.amount <= 0) return { ok: false, message: "Enter an amount above zero." };
  return {
    ok: true,
    body: { ...body, amount: roundAmount(entry.quantity.amount), unit: entry.quantity.unit },
  };
}

/** Reads the extra panel for a free-text item such as "paper towels". */
export function readTextExtra(text: string): ExtraEntry {
  const label = text.trim().replace(/\s+/g, " ");
  if (label === "") return { ok: false, message: "Say what the item is." };
  return { ok: true, body: { ingredientId: null, label, amount: null, unit: null } };
}

export interface PeriodForm {
  name: string;
  startsOn: string;
  endsOn: string;
}

/** A new period's form: a week starting today. */
export function newPeriodForm(today: string = localDay()): PeriodForm {
  return { name: defaultPeriodName(today), startsOn: today, endsOn: addDays(today, 6) };
}

/**
 * The form after the first day is changed. The last day moves with it, keeping the
 * period the same length, and a name that was still the suggested one follows.
 */
export function withStartsOn(form: PeriodForm, startsOn: string): PeriodForm {
  const from = parts(form.startsOn);
  const to = parts(form.endsOn);
  if (!parts(startsOn) || !from || !to) return { ...form, startsOn };
  const length = Math.round(
    (Date.UTC(to.year, to.month - 1, to.date) - Date.UTC(from.year, from.month - 1, from.date)) /
      86_400_000,
  );
  return {
    name: form.name === defaultPeriodName(form.startsOn) ? defaultPeriodName(startsOn) : form.name,
    startsOn,
    endsOn: addDays(startsOn, Math.max(length, 0)),
  };
}

export type PeriodFormResult =
  { ok: true; body: PeriodSaveRequest } | { ok: false; fields: Record<string, string> };

/** Checks the period form and builds the body to save. */
export function toPeriodRequest(form: PeriodForm): PeriodFormResult {
  const fields: Record<string, string> = {};
  const name = form.name.trim();
  if (name === "") fields.name = "Give the period a name.";
  if (!parts(form.startsOn)) fields.startsOn = "Choose the first day.";
  if (!parts(form.endsOn)) fields.endsOn = "Choose the last day.";
  else if (parts(form.startsOn) && form.endsOn < form.startsOn) {
    fields.endsOn = "The last day cannot be before the first.";
  }
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, body: { name, startsOn: form.startsOn, endsOn: form.endsOn } };
}
