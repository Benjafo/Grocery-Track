import {
  formatAmount,
  formatQuantity,
  unitText,
  type IngredientCategory,
  type NeedPart,
  type NeedRow,
  type NeedsReport,
  type NeedStatus,
  type UnmatchedLine,
} from "@grocery-track/shared";
import { SECTIONS } from "../pantry/pantryView";

// How the needs report is laid out and worded. The figures come from `needs` in
// @grocery-track/shared, already worked out; nothing here adds, subtracts or
// converts an amount.

export const STATUS_WORDS: Record<NeedStatus, string> = {
  missing: "Missing",
  partly_covered: "Partly covered",
  covered: "Covered",
  check_manually: "Check manually",
  assumed_on_hand: "Assumed on hand",
};

// On the pantry screen these two are named for where things are kept at home; on a
// shopping list they are named for where they are found in the shop.
const SHOP_NAMES: Partial<Record<IngredientCategory, string>> = {
  pantry: "Dry goods and cans",
  frozen: "Frozen",
};

export interface ReportAisle {
  id: IngredientCategory;
  name: string;
  rows: NeedRow[];
}

export interface ReportLayout {
  /** Missing and partly covered rows, by store section in the order a shop is walked. */
  toBuy: ReportAisle[];
  check: NeedRow[];
  covered: NeedRow[];
  assumed: NeedRow[];
}

/** Sorts the report's rows into the sections of the screen. Every row lands in exactly one. */
export function layoutReport(report: NeedsReport): ReportLayout {
  const withStatus = (...statuses: NeedStatus[]) =>
    report.rows.filter((row) => statuses.includes(row.status));
  const buying = withStatus("missing", "partly_covered");

  return {
    toBuy: SECTIONS.map((section) => ({
      id: section.id,
      name: SHOP_NAMES[section.id] ?? section.name,
      rows: buying.filter((row) => row.ingredient.category === section.id),
    })).filter((aisle) => aisle.rows.length > 0),
    check: withStatus("check_manually"),
    covered: withStatus("covered"),
    assumed: withStatus("assumed_on_hand"),
  };
}

/** Free-text extras not yet ticked off on a shopping trip. */
export function otherItemsToBuy(report: NeedsReport): number {
  return report.otherItems.filter((item) => !item.inCart).length;
}

/**
 * "6 to buy, 2 to check, 4 covered". Free-text extras are things to buy too,
 * until they are ticked off in the shop.
 */
export function reportSummary(report: NeedsReport): string {
  const layout = layoutReport(report);
  const buying =
    layout.toBuy.reduce((total, aisle) => total + aisle.rows.length, 0) + otherItemsToBuy(report);
  const checking = layout.check.length + report.unmatched.length;
  return [
    `${buying} to buy`,
    checking > 0 ? `${checking} to check` : null,
    `${layout.covered.length} covered`,
  ]
    .filter((part) => part !== null)
    .join(", ");
}

/** Whether the report has anything at all to show. */
export function reportIsEmpty(report: NeedsReport): boolean {
  return (
    report.rows.length === 0 &&
    report.unmatched.length === 0 &&
    report.otherItems.length === 0 &&
    report.optionalSkipped.length === 0
  );
}

const TO_TASTE = "some, in no stated amount";

/**
 * The line under an ingredient's name: its status, then required against on hand
 * in one unit. "Partly covered: need 1.5 onions, have 1 onion."
 */
export function rowDetail(row: NeedRow): string {
  const label = row.ingredient.countLabel;
  const say = (quantity: NonNullable<NeedRow["required"]>) => formatQuantity(quantity, label);
  const need = row.required
    ? `need ${say(row.required)}${row.unquantified ? ", plus some to taste" : ""}`
    : `need ${TO_TASTE}`;

  switch (row.status) {
    case "missing":
      return `Missing: ${need}, have none.`;
    case "partly_covered":
      return `Partly covered: ${need}, have ${row.onHand ? say(row.onHand) : "some"}.`;
    case "covered":
      return `Covered: ${need}, have ${row.onHand ? say(row.onHand) : "some"}.`;
    case "assumed_on_hand":
      return `Not compared: ${need}.`;
    case "check_manually":
      return row.pantry
        ? `In your pantry: ${row.pantry.amount === 0 ? "none (marked out)" : say(row.pantry)}.`
        : "Not in your pantry.";
  }
}

/** Where a part comes from: a recipe's title, or "extras". */
function sourceName(part: NeedPart): string {
  return part.source.kind === "recipe" ? part.source.title : "extras";
}

/** "For Pancakes, Tomato chicken and extras": each source once, in the order planned. */
export function sourcesText(row: NeedRow): string {
  const names = [...new Set(row.parts.map(sourceName))];
  const list =
    names.length <= 1
      ? (names[0] ?? "")
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `For ${list}`;
}

/**
 * One part of a "check manually" row, as stated: "2 cups for Spinach rice", with
 * why it could not be counted when it could not.
 */
export function partText(part: NeedPart, row: NeedRow): string {
  const { name, countLabel } = row.ingredient;
  const amount = part.quantity ? formatQuantity(part.quantity, countLabel) : "Some";
  const stated = `${amount} for ${sourceName(part)}`;

  switch (part.problem) {
    case null:
      return stated;
    case "missing_density":
    case "missing_unit_weight": {
      const unit = part.quantity
        ? unitText(part.quantity.unit, 2, countLabel) || "a count"
        : "that";
      return `${stated}: the app cannot compare ${unit} of ${name} with the rest`;
    }
    case "unknown_servings":
      return `${stated}, as written: the recipe does not say how many it serves, so this is not scaled`;
    case "invalid_amount":
      return `An amount for ${sourceName(part)} that could not be read`;
  }
}

/** "× 1.5" when a recipe is scaled, "" when it is as written. */
export function scaleText(line: UnmatchedLine): string {
  if (line.scale === null) return "servings not known, so not scaled";
  return line.scale === 1 ? "" : `× ${formatAmount(line.scale)}`;
}

/** "For 3 recipes and 2 extras", "For 1 recipe". */
export function planText(recipeCount: number, extraCount: number): string {
  const said = [
    recipeCount > 0 ? `${recipeCount} ${recipeCount === 1 ? "recipe" : "recipes"}` : null,
    extraCount > 0 ? `${extraCount} ${extraCount === 1 ? "extra" : "extras"}` : null,
  ].filter((part) => part !== null);
  return `For ${said.join(" and ")}`;
}
