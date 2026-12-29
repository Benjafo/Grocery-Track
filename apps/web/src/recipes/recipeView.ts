import {
  formatQuantity,
  parseAmount,
  parseQuantity,
  roundAmount,
  splitLeadingQuantity,
  unitText,
  usableUnits,
  type Ingredient,
  type Quantity,
  type ReadingSkippedReason,
  type RecipeLine,
  type RecipeSaveRequest,
  type Unit,
} from "@grocery-track/shared";
import { UNIT_ORDER, unitChoices } from "../pantry/pantryView";

// What the recipe screens show and how typed input is read. As in the pantry, no
// amounts are converted or added here: quantity maths lives in @grocery-track/shared.

const FILL_IN = "The lines are shown as the recipe wrote them: tap each one to fill it in.";

/** Why the lines of an import were not read for the person, in words for them. */
export const READING_SKIPPED_MESSAGES: Record<ReadingSkippedReason, string> = {
  not_configured: `Automatic reading of ingredient lines is not set up on this server. ${FILL_IN}`,
  unverified: `Confirm your email address to have ingredient lines read for you. ${FILL_IN}`,
  daily_limit: `You have used today's automatic imports. ${FILL_IN} Automatic reading is back tomorrow.`,
  monthly_budget: `Automatic reading is paused until next month. ${FILL_IN}`,
  failed: `The lines could not be read automatically this time. ${FILL_IN}`,
};

/** A recipe line being edited. `key` is stable while the list is reordered or trimmed. */
export interface EditorLine extends RecipeLine {
  key: string;
}

let nextKey = 0;
export const withKey = (line: RecipeLine): EditorLine => ({ ...line, key: `line-${nextKey++}` });

/** Whether an amount in this unit can be compared with the pantry for this ingredient. */
export function canCompare(ingredient: Ingredient, unit: Unit): boolean {
  return usableUnits(ingredient).includes(unit);
}

/**
 * Units to offer for a recipe line. A recipe says what it says, so every unit is
 * offered, but the ones the app can compare for this ingredient come first.
 */
export function lineUnitChoices(ingredient: Ingredient | null, current: Unit | null): Unit[] {
  const first = ingredient ? unitChoices(ingredient, current ?? undefined) : [];
  const head = current && !first.includes(current) ? [current, ...first] : first;
  return [...head, ...UNIT_ORDER.filter((unit) => !head.includes(unit))];
}

/** The words on a unit button: "cloves" for garlic's count, "count" when there is no word. */
export function lineUnitLabel(unit: Unit, ingredient: Ingredient | null): string {
  if (unit === "each") return unitText(unit, 2, ingredient?.countLabel) || "count";
  return unitText(unit, 2);
}

/**
 * An amount as put in the box for editing: exactly what is stored, not the
 * rounded form shown on a tag. Otherwise opening a line and pressing Done would
 * quietly turn 0.125 into 0.13.
 */
export function amountForEditing(amount: number): string {
  return String(roundAmount(amount));
}

export type LineAmount =
  /** `quantity` null: the box was left empty, meaning "no stated amount". */
  { ok: true; quantity: Quantity | null } | { ok: false; message: string };

/** Reads the amount box of a recipe line. Empty is allowed: "salt, to taste". */
export function readLineAmount(
  text: string,
  selected: Unit,
  countLabel: string | null,
): LineAmount {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: true, quantity: null };

  const bareNumber = !/[A-Za-z#]/.test(trimmed);
  const parsed = bareNumber
    ? { amount: parseAmount(trimmed), unit: selected }
    : (() => {
        const result = parseQuantity(trimmed, countLabel);
        return result.ok
          ? result.quantity
          : { amount: null, unit: selected, unknownUnit: result.reason === "unknown_unit" };
      })();

  if (parsed.amount === null) {
    return {
      ok: false,
      message:
        "unknownUnit" in parsed && parsed.unknownUnit
          ? "That unit is not one the app knows. Type just the number and choose one of the units shown."
          : "Enter a number, like 2, 1.5 or 1 1/2, or leave it empty for no stated amount.",
    };
  }
  if (parsed.amount <= 0) return { ok: false, message: "An amount must be more than zero." };
  return { ok: true, quantity: { amount: parsed.amount, unit: parsed.unit } };
}

/**
 * A starting point for filling in a line nothing has read yet: the amount at its
 * start, if it is a plain one, and the words most likely to be the ingredient.
 * Shown in the form for the person to confirm or change; nothing is saved from it
 * unseen.
 */
export function suggestFromRawText(rawText: string): { quantity: Quantity | null; search: string } {
  const { quantity, rest } = splitLeadingQuantity(rawText);
  const search = rest
    .replace(/\([^)]*\)/g, " ")
    .replace(/[,;:].*$/, "")
    .replace(/^of\s+/i, "")
    .replace(/[^\p{L}\p{N}\s'&%-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .slice(0, 80);
  return { quantity, search };
}

/** The text kept for a line typed in by hand, which has no recipe wording of its own. */
export function composeRawText(
  quantity: Quantity | null,
  name: string,
  countLabel: string | null,
): string {
  if (!quantity) return name;
  // "2 cloves garlic", but "3 eggs" and "2 yellow onions": when the counting word
  // is the ingredient itself (or there is none), the name is what gets counted.
  if (quantity.unit === "each" && (!countLabel || name.endsWith(countLabel))) {
    return formatQuantity(quantity, name);
  }
  return `${formatQuantity(quantity, countLabel)} ${name}`;
}

/**
 * The wording a line keeps after it is edited. A recipe's own wording is never
 * changed. A line typed in by hand has only the wording the app composed for it,
 * so that is composed again: otherwise "2 onions" would sit under an amount of 3.
 */
export function rawTextAfterEdit(
  before: RecipeLine | null,
  quantity: Quantity | null,
  ingredient: Ingredient | null,
): string {
  const composed = (line: {
    amount: number | null;
    unit: Unit | null;
    ingredient: Ingredient | null;
  }) =>
    line.ingredient
      ? composeRawText(
          line.amount !== null && line.unit !== null
            ? { amount: line.amount, unit: line.unit }
            : null,
          line.ingredient.name,
          line.ingredient.countLabel,
        )
      : null;
  const after = composed({
    amount: quantity?.amount ?? null,
    unit: quantity?.unit ?? null,
    ingredient,
  });
  if (!before) return after ?? "";
  return after !== null && before.rawText === composed(before) ? after : before.rawText;
}

/** "12 ingredients", "1 ingredient", "No ingredients yet". */
export function ingredientCountText(count: number): string {
  if (count === 0) return "No ingredients yet";
  return count === 1 ? "1 ingredient" : `${count} ingredients`;
}

/** A stored address, only if it is safe to use as a link. */
export function webLink(address: string | null): string | null {
  return address !== null && /^https?:\/\//i.test(address) ? address : null;
}

/** The site a recipe came from, for the link to its method. */
export function sourceHost(sourceUrl: string): string {
  try {
    return new URL(sourceUrl).hostname.replace(/^www\./, "");
  } catch {
    return "the original page";
  }
}

export interface RecipeForm {
  title: string;
  servings: string;
  notes: string;
  sourceUrl: string | null;
  imageUrl: string | null;
  lines: EditorLine[];
}

export type FormResult =
  { ok: true; body: RecipeSaveRequest } | { ok: false; fields: Record<string, string> };

/** Checks the editor's form and builds the body to save. */
export function toSaveRequest(form: RecipeForm): FormResult {
  const fields: Record<string, string> = {};
  const title = form.title.trim();
  if (title === "") fields.title = "Give the recipe a name.";

  let servings: number | null = null;
  if (form.servings.trim() !== "") {
    servings = parseAmount(form.servings);
    if (servings === null || servings <= 0) {
      fields.servings = "Enter how many it serves as a number, or leave it empty.";
    }
  }
  if (Object.keys(fields).length > 0) return { ok: false, fields };

  return {
    ok: true,
    body: {
      title,
      sourceUrl: form.sourceUrl,
      imageUrl: form.imageUrl,
      servings,
      notes: form.notes.trim() === "" ? null : form.notes.trim(),
      ingredients: form.lines.map((line) => ({
        rawText: line.rawText,
        ingredientId: line.ingredient?.id ?? null,
        amount: line.amount,
        unit: line.unit,
        preparation: line.preparation,
        optional: line.optional,
      })),
    },
  };
}
