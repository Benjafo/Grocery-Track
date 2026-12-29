import {
  BASE_UNIT,
  baseUnitsPer,
  dimensionOf,
  type ConversionFacts,
  type Dimension,
  type Quantity,
  type Unit,
} from "./definitions";

/** Why a conversion could not be done. The caller shows "check manually", never a guess. */
export type ConversionFailure =
  /** The amount is negative, or not a finite number. */
  | "invalid_amount"
  /** Crossing mass and volume, and the ingredient has no density. */
  | "missing_density"
  /** Crossing count and mass, and the ingredient has no unit weight. */
  | "missing_unit_weight";

export type ConversionResult =
  { ok: true; amount: number; unit: Unit } | { ok: false; reason: ConversionFailure };

const fail = (reason: ConversionFailure): ConversionResult => ({ ok: false, reason });

/** A usable fact is a positive, finite number. Zero, negative or absent means "not known". */
function known(fact: number | null | undefined): fact is number {
  return typeof fact === "number" && Number.isFinite(fact) && fact > 0;
}

/**
 * Converts an amount already in a dimension's base unit (g, ml, each) to another
 * dimension's base unit. Returns the amount, or the fact that was missing.
 */
function crossDimension(
  amount: number,
  from: Dimension,
  to: Dimension,
  facts: ConversionFacts,
): number | ConversionFailure {
  if (from === to) return amount;
  const density = facts.densityGPerMl;
  const unitWeight = facts.unitWeightG;

  switch (`${from}>${to}` as const) {
    case "mass>volume":
      return known(density) ? amount / density : "missing_density";
    case "volume>mass":
      return known(density) ? amount * density : "missing_density";
    case "count>mass":
      return known(unitWeight) ? amount * unitWeight : "missing_unit_weight";
    case "mass>count":
      return known(unitWeight) ? amount / unitWeight : "missing_unit_weight";
    // Count and volume are linked only through mass, so both facts are needed.
    case "count>volume":
      if (!known(unitWeight)) return "missing_unit_weight";
      return known(density) ? (amount * unitWeight) / density : "missing_density";
    case "volume>count":
      if (!known(density)) return "missing_density";
      return known(unitWeight) ? (amount * density) / unitWeight : "missing_unit_weight";
    default:
      // Unreachable: every pair of different dimensions is handled above.
      throw new Error(`No conversion defined from ${from} to ${to}`);
  }
}

/**
 * Converts a quantity to `target`, crossing dimensions with the ingredient's facts
 * when needed. Fails, rather than guessing, when a needed fact is missing.
 */
export function convertToUnit(
  quantity: Quantity,
  target: Unit,
  facts: ConversionFacts = {},
): ConversionResult {
  if (!Number.isFinite(quantity.amount) || quantity.amount < 0) return fail("invalid_amount");

  const inBase = quantity.amount * baseUnitsPer(quantity.unit);
  const crossed = crossDimension(inBase, dimensionOf(quantity.unit), dimensionOf(target), facts);
  if (typeof crossed !== "number") return fail(crossed);

  return { ok: true, amount: crossed / baseUnitsPer(target), unit: target };
}

/**
 * Converts a quantity to the base unit of `dimension` (g, ml or each). This is how
 * an amount is normalised to an ingredient's default dimension before it is stored
 * or compared with another amount.
 */
export function convertToDimension(
  quantity: Quantity,
  dimension: Dimension,
  facts: ConversionFacts = {},
): ConversionResult {
  return convertToUnit(quantity, BASE_UNIT[dimension], facts);
}

/** Normalises a quantity to the base unit of its own dimension: 2 lb becomes 907.18474 g. */
export function toBaseUnit(quantity: Quantity): ConversionResult {
  return convertToDimension(quantity, dimensionOf(quantity.unit));
}
