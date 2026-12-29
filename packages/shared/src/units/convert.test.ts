import { describe, expect, it } from "vitest";
import { convertToDimension, convertToUnit, toBaseUnit, type ConversionResult } from "./convert";
import {
  BASE_UNIT,
  baseUnitsPer,
  dimensionOf,
  DIMENSIONS,
  MASS_UNITS,
  quantitySchema,
  roundAmount,
  UNITS,
  VOLUME_UNITS,
  type Dimension,
  type Unit,
} from "./definitions";

/** Unwraps a successful result; fails the test with the reason otherwise. */
function amountOf(result: ConversionResult): number {
  if (!result.ok) throw new Error(`conversion failed: ${result.reason}`);
  return result.amount;
}

const FLOUR = { densityGPerMl: 0.53 };
const ONION = { unitWeightG: 150 };
const BUTTER = { densityGPerMl: 0.96, unitWeightG: 113 }; // counted in sticks

describe("unit definitions", () => {
  it("puts every unit in exactly one dimension, each with a base unit worth 1", () => {
    for (const unit of UNITS) expect(DIMENSIONS).toContain(dimensionOf(unit));
    for (const dimension of DIMENSIONS) {
      expect(dimensionOf(BASE_UNIT[dimension])).toBe(dimension);
      expect(baseUnitsPer(BASE_UNIT[dimension])).toBe(1);
    }
    expect(MASS_UNITS.every((unit) => dimensionOf(unit) === "mass")).toBe(true);
    expect(VOLUME_UNITS.every((unit) => dimensionOf(unit) === "volume")).toBe(true);
    expect(dimensionOf("each")).toBe("count");
  });

  it("rounds to the three decimals the database stores", () => {
    expect(roundAmount(907.18474)).toBe(907.185);
    expect(roundAmount(0.0004)).toBe(0);
    expect(roundAmount(2)).toBe(2);
  });

  it("validates quantities", () => {
    expect(quantitySchema.safeParse({ amount: 1.5, unit: "cup" }).success).toBe(true);
    expect(quantitySchema.safeParse({ amount: 0, unit: "g" }).success).toBe(true);
    expect(quantitySchema.safeParse({ amount: -1, unit: "g" }).success).toBe(false);
    expect(quantitySchema.safeParse({ amount: 1, unit: "stone" }).success).toBe(false);
    expect(quantitySchema.safeParse({ amount: Infinity, unit: "g" }).success).toBe(false);
  });
});

describe("within one dimension", () => {
  it.each<[number, Unit, number]>([
    [1, "g", 1],
    [1, "kg", 1000],
    [1, "oz", 28.349523125],
    [1, "lb", 453.59237],
    [16, "oz", 453.59237], // 16 oz to the pound
  ])("%d %s is %d g", (amount, unit, grams) => {
    expect(amountOf(toBaseUnit({ amount, unit }))).toBeCloseTo(grams, 6);
  });

  it.each<[number, Unit, number]>([
    [1, "ml", 1],
    [1, "l", 1000],
    [1, "tsp", 4.92892159375],
    [1, "tbsp", 14.78676478125],
    [1, "fl oz", 29.5735295625],
    [1, "cup", 236.5882365],
    [1, "pint", 473.176473],
    [1, "quart", 946.352946],
    [1, "gallon", 3785.411784],
  ])("%d %s is %d ml", (amount, unit, millilitres) => {
    expect(amountOf(toBaseUnit({ amount, unit }))).toBeCloseTo(millilitres, 6);
  });

  it("keeps the US kitchen ladder consistent", () => {
    const to = (amount: number, from: Unit, target: Unit) =>
      amountOf(convertToUnit({ amount, unit: from }, target));
    expect(to(1, "tbsp", "tsp")).toBeCloseTo(3, 9);
    expect(to(1, "fl oz", "tbsp")).toBeCloseTo(2, 9);
    expect(to(1, "cup", "fl oz")).toBeCloseTo(8, 9);
    expect(to(1, "cup", "tbsp")).toBeCloseTo(16, 9);
    expect(to(1, "pint", "cup")).toBeCloseTo(2, 9);
    expect(to(1, "quart", "pint")).toBeCloseTo(2, 9);
    expect(to(1, "gallon", "quart")).toBeCloseTo(4, 9);
  });

  it("converts between non-base units", () => {
    expect(amountOf(convertToUnit({ amount: 2, unit: "lb" }, "kg"))).toBeCloseTo(0.90718474, 9);
    expect(amountOf(convertToUnit({ amount: 500, unit: "ml" }, "cup"))).toBeCloseTo(2.11338, 4);
    expect(amountOf(convertToUnit({ amount: 250, unit: "g" }, "oz"))).toBeCloseTo(8.8185, 4);
  });

  it("leaves a count as it is", () => {
    expect(toBaseUnit({ amount: 3, unit: "each" })).toEqual({ ok: true, amount: 3, unit: "each" });
  });

  it("names the unit of the result", () => {
    expect(toBaseUnit({ amount: 1, unit: "lb" })).toMatchObject({ ok: true, unit: "g" });
    expect(toBaseUnit({ amount: 1, unit: "cup" })).toMatchObject({ ok: true, unit: "ml" });
    expect(convertToUnit({ amount: 1, unit: "kg" }, "lb")).toMatchObject({ ok: true, unit: "lb" });
  });

  it("needs no ingredient facts", () => {
    expect(convertToUnit({ amount: 1, unit: "kg" }, "lb").ok).toBe(true);
    expect(convertToUnit({ amount: 1, unit: "kg" }, "lb", {}).ok).toBe(true);
  });

  it("converts zero to zero", () => {
    expect(amountOf(convertToUnit({ amount: 0, unit: "cup" }, "g", FLOUR))).toBe(0);
  });
});

describe("between mass and volume, using density", () => {
  it("volume to mass: 1 cup of flour is about 125 g", () => {
    const result = convertToDimension({ amount: 1, unit: "cup" }, "mass", FLOUR);
    expect(amountOf(result)).toBeCloseTo(236.5882365 * 0.53, 6);
    expect(result).toMatchObject({ unit: "g" });
  });

  it("mass to volume: 250 g of flour is about 472 ml", () => {
    const result = convertToDimension({ amount: 250, unit: "g" }, "volume", FLOUR);
    expect(amountOf(result)).toBeCloseTo(250 / 0.53, 6);
    expect(result).toMatchObject({ unit: "ml" });
  });

  it("works between non-base units: 1 lb of flour in cups", () => {
    const cups = amountOf(convertToUnit({ amount: 1, unit: "lb" }, "cup", FLOUR));
    expect(cups).toBeCloseTo(453.59237 / 0.53 / 236.5882365, 6);
  });

  it("a round trip returns the starting amount", () => {
    const grams = amountOf(convertToUnit({ amount: 3, unit: "tbsp" }, "g", FLOUR));
    expect(amountOf(convertToUnit({ amount: grams, unit: "g" }, "tbsp", FLOUR))).toBeCloseTo(3, 9);
  });

  it("fails without a density, in both directions", () => {
    expect(convertToDimension({ amount: 1, unit: "cup" }, "mass", {})).toEqual({
      ok: false,
      reason: "missing_density",
    });
    expect(convertToDimension({ amount: 100, unit: "g" }, "volume", ONION)).toEqual({
      ok: false,
      reason: "missing_density",
    });
    expect(convertToDimension({ amount: 100, unit: "g" }, "volume")).toEqual({
      ok: false,
      reason: "missing_density",
    });
  });
});

describe("between count and mass, using unit weight", () => {
  it("count to mass: 2 onions are 300 g", () => {
    expect(convertToDimension({ amount: 2, unit: "each" }, "mass", ONION)).toEqual({
      ok: true,
      amount: 300,
      unit: "g",
    });
  });

  it("mass to count: 1 lb of onions is about 3", () => {
    const result = convertToDimension({ amount: 1, unit: "lb" }, "count", ONION);
    expect(amountOf(result)).toBeCloseTo(453.59237 / 150, 9);
    expect(result).toMatchObject({ unit: "each" });
  });

  it("works to a non-base unit: 4 sticks of butter are about 1 lb", () => {
    expect(amountOf(convertToUnit({ amount: 4, unit: "each" }, "lb", BUTTER))).toBeCloseTo(
      452 / 453.59237,
      9,
    );
  });

  it("fails without a unit weight, in both directions", () => {
    expect(convertToDimension({ amount: 2, unit: "each" }, "mass", {})).toEqual({
      ok: false,
      reason: "missing_unit_weight",
    });
    expect(convertToDimension({ amount: 300, unit: "g" }, "count", FLOUR)).toEqual({
      ok: false,
      reason: "missing_unit_weight",
    });
  });
});

describe("between count and volume, which needs both facts", () => {
  it("count to volume: 1 stick of butter is about 8 tbsp", () => {
    const tbsp = amountOf(convertToUnit({ amount: 1, unit: "each" }, "tbsp", BUTTER));
    expect(tbsp).toBeCloseTo(113 / 0.96 / 14.78676478125, 9);
    expect(tbsp).toBeGreaterThan(7.9);
    expect(tbsp).toBeLessThan(8.1);
  });

  it("volume to count: 1 cup of butter is about 2 sticks", () => {
    const sticks = amountOf(convertToDimension({ amount: 1, unit: "cup" }, "count", BUTTER));
    expect(sticks).toBeCloseTo((236.5882365 * 0.96) / 113, 9);
  });

  it("count to volume fails if either fact is missing, naming the missing one", () => {
    const one = { amount: 1, unit: "each" } as const;
    expect(convertToDimension(one, "volume", {})).toEqual({
      ok: false,
      reason: "missing_unit_weight",
    });
    expect(convertToDimension(one, "volume", FLOUR)).toEqual({
      ok: false,
      reason: "missing_unit_weight",
    });
    expect(convertToDimension(one, "volume", ONION)).toEqual({
      ok: false,
      reason: "missing_density",
    });
  });

  it("volume to count fails if either fact is missing, naming the missing one", () => {
    const cup = { amount: 1, unit: "cup" } as const;
    expect(convertToDimension(cup, "count", {})).toEqual({ ok: false, reason: "missing_density" });
    expect(convertToDimension(cup, "count", ONION)).toEqual({
      ok: false,
      reason: "missing_density",
    });
    expect(convertToDimension(cup, "count", FLOUR)).toEqual({
      ok: false,
      reason: "missing_unit_weight",
    });
  });
});

describe("every pair of dimensions", () => {
  const sample: Record<Dimension, Unit> = { mass: "oz", volume: "cup", count: "each" };

  it("converts with both facts and round-trips", () => {
    for (const from of DIMENSIONS) {
      for (const to of DIMENSIONS) {
        const there = convertToUnit({ amount: 2, unit: sample[from] }, sample[to], BUTTER);
        const back = convertToUnit(
          { amount: amountOf(there), unit: sample[to] },
          sample[from],
          BUTTER,
        );
        expect(amountOf(back), `${from} to ${to} and back`).toBeCloseTo(2, 9);
      }
    }
  });

  it("fails across dimensions with no facts and succeeds within one", () => {
    for (const from of DIMENSIONS) {
      for (const to of DIMENSIONS) {
        const result = convertToUnit({ amount: 2, unit: sample[from] }, sample[to], {});
        expect(result.ok, `${from} to ${to}`).toBe(from === to);
      }
    }
  });
});

describe("facts that are not usable count as missing", () => {
  it.each([0, -1, Number.NaN, Infinity, null, undefined])("density %s", (densityGPerMl) => {
    expect(convertToDimension({ amount: 1, unit: "cup" }, "mass", { densityGPerMl })).toEqual({
      ok: false,
      reason: "missing_density",
    });
  });

  it.each([0, -150, Number.NaN, Infinity, null, undefined])("unit weight %s", (unitWeightG) => {
    expect(convertToDimension({ amount: 1, unit: "each" }, "mass", { unitWeightG })).toEqual({
      ok: false,
      reason: "missing_unit_weight",
    });
  });
});

describe("amounts that are not usable", () => {
  it.each([-1, Number.NaN, Infinity, -Infinity])("rejects %s", (amount) => {
    const failure = { ok: false, reason: "invalid_amount" };
    expect(toBaseUnit({ amount, unit: "g" })).toEqual(failure);
    expect(convertToUnit({ amount, unit: "cup" }, "g", FLOUR)).toEqual(failure);
    expect(convertToDimension({ amount, unit: "each" }, "mass", ONION)).toEqual(failure);
  });

  it("reports the bad amount before any missing fact", () => {
    expect(convertToDimension({ amount: -1, unit: "cup" }, "mass", {})).toEqual({
      ok: false,
      reason: "invalid_amount",
    });
  });
});
