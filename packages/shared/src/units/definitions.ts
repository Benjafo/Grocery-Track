import { z } from "zod";

// The three dimensions an amount can be measured in, and the units the app accepts.
// See "Units and quantities" in docs/DATA_MODEL.md. Volume units are US measures.

export const DIMENSIONS = ["mass", "volume", "count"] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export const MASS_UNITS = ["g", "kg", "oz", "lb"] as const;
export const VOLUME_UNITS = [
  "ml",
  "l",
  "tsp",
  "tbsp",
  "fl oz",
  "cup",
  "pint",
  "quart",
  "gallon",
] as const;
/**
 * The one unit of the count dimension. What is being counted ("clove", "egg",
 * "can") is the ingredient's count label, which is display text, not a unit.
 */
export const COUNT_UNIT = "each";

export const UNITS = [...MASS_UNITS, ...VOLUME_UNITS, COUNT_UNIT] as const;
export type Unit = (typeof UNITS)[number];

/** Stored amounts are normalised to these. */
export const BASE_UNIT = { mass: "g", volume: "ml", count: "each" } as const satisfies Record<
  Dimension,
  Unit
>;

/** How many base units (g, ml or each) one of each unit is. Exact by definition. */
const UNIT_TABLE: Record<Unit, { dimension: Dimension; inBase: number }> = {
  g: { dimension: "mass", inBase: 1 },
  kg: { dimension: "mass", inBase: 1000 },
  oz: { dimension: "mass", inBase: 28.349523125 },
  lb: { dimension: "mass", inBase: 453.59237 },
  ml: { dimension: "volume", inBase: 1 },
  l: { dimension: "volume", inBase: 1000 },
  tsp: { dimension: "volume", inBase: 4.92892159375 },
  tbsp: { dimension: "volume", inBase: 14.78676478125 },
  "fl oz": { dimension: "volume", inBase: 29.5735295625 },
  cup: { dimension: "volume", inBase: 236.5882365 },
  pint: { dimension: "volume", inBase: 473.176473 },
  quart: { dimension: "volume", inBase: 946.352946 },
  gallon: { dimension: "volume", inBase: 3785.411784 },
  each: { dimension: "count", inBase: 1 },
};

export function dimensionOf(unit: Unit): Dimension {
  return UNIT_TABLE[unit].dimension;
}

/** How many of its dimension's base unit one `unit` is: 1 lb is 453.59237 g. */
export function baseUnitsPer(unit: Unit): number {
  return UNIT_TABLE[unit].inBase;
}

export interface Quantity {
  amount: number;
  unit: Unit;
}

/**
 * The per-ingredient facts needed to cross dimensions. A missing fact is not
 * guessed: the conversion that needs it fails.
 */
export interface ConversionFacts {
  /** Grams per millilitre: links mass and volume. Flour is about 0.53, water 1.0. */
  densityGPerMl?: number | null;
  /** Grams per one counted item: links count and mass. A medium onion is about 150. */
  unitWeightG?: number | null;
}

export const dimensionSchema = z.enum(DIMENSIONS);
export const unitSchema = z.enum(UNITS);
export const quantitySchema = z.object({
  amount: z.number().nonnegative().finite(),
  unit: unitSchema,
});

/** Amounts are stored as numeric(12,3); round to that before saving or comparing. */
export function roundAmount(amount: number): number {
  return Math.round(amount * 1000) / 1000;
}
