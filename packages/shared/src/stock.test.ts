import { describe, expect, it } from "vitest";
import type { Ingredient } from "./ingredient";
import { pantryAfterChange, recipeUse, totalsByIngredient } from "./stock";

function ingredient(
  name: string,
  defaultDimension: Ingredient["defaultDimension"],
  extra: Partial<Ingredient> = {},
): Ingredient {
  return {
    id: name,
    name,
    category: "pantry",
    defaultDimension,
    countLabel: null,
    densityGPerMl: null,
    unitWeightG: null,
    assumeOnHand: false,
    ...extra,
  };
}

const FLOUR = ingredient("all-purpose flour", "mass", { densityGPerMl: 0.53 });
const MILK = ingredient("milk", "volume", { densityGPerMl: 1.03 });
const EGG = ingredient("egg", "count", { countLabel: "egg", unitWeightG: 50 });
const SPINACH = ingredient("spinach", "mass");
const CATALOGUE = [FLOUR, MILK, EGG, SPINACH];

describe("totalsByIngredient", () => {
  it("adds amounts in different units, in the ingredient's base unit", () => {
    const { totals, notCounted } = totalsByIngredient(
      [
        { ingredientId: "all-purpose flour", amount: 5, unit: "lb" },
        { ingredientId: "milk", amount: 1, unit: "gallon" },
        { ingredientId: "all-purpose flour", amount: 500, unit: "g" },
        { ingredientId: "egg", amount: 12, unit: "each" },
        { ingredientId: "milk", amount: 1, unit: "quart" },
      ],
      CATALOGUE,
    );
    expect(notCounted).toEqual([]);
    expect(totals.map((total) => [total.ingredientId, total.unit])).toEqual([
      ["all-purpose flour", "lb"],
      ["milk", "gallon"],
      ["egg", "each"],
    ]);
    // 5 lb is 2267.96 g; a gallon and a quart are 4731.76 ml.
    expect(totals[0]!.baseAmount).toBeCloseTo(2767.96185, 4);
    expect(totals[1]!.baseAmount).toBeCloseTo(4731.76473, 4);
    expect(totals[2]!.baseAmount).toBe(12);
  });

  it("crosses dimensions with the ingredient's facts", () => {
    const { totals } = totalsByIngredient(
      [
        { ingredientId: "all-purpose flour", amount: 2, unit: "cup" },
        { ingredientId: "egg", amount: 100, unit: "g" },
      ],
      CATALOGUE,
    );
    // 2 cups × 236.588 ml × 0.53 g/ml.
    expect(totals[0]!.baseAmount).toBeCloseTo(250.7835, 3);
    expect(totals[1]!.baseAmount).toBe(2);
  });

  it("hands back what it cannot count instead of guessing", () => {
    const cups = { ingredientId: "spinach", amount: 2, unit: "cup" as const, id: "a" };
    const grams = { ingredientId: "spinach", amount: 200, unit: "g" as const, id: "b" };
    const stray = { ingredientId: "saffron", amount: 1, unit: "g" as const, id: "c" };
    const { totals, notCounted } = totalsByIngredient([cups, grams, stray], CATALOGUE);
    expect(totals).toEqual([{ ingredientId: "spinach", baseAmount: 200, unit: "g" }]);
    expect(notCounted).toEqual([
      { item: cups, reason: "missing_density" },
      { item: stray, reason: "unknown_ingredient" },
    ]);
  });

  it("is empty for nothing", () => {
    expect(totalsByIngredient([], CATALOGUE)).toEqual({ totals: [], notCounted: [] });
  });
});

describe("recipeUse", () => {
  const lines = [
    {
      rawText: "2 cups flour",
      ingredientId: "all-purpose flour",
      amount: 2,
      unit: "cup",
      optional: false,
    },
    { rawText: "3 eggs", ingredientId: "egg", amount: 3, unit: "each", optional: false },
    { rawText: "salt, to taste", ingredientId: "salt", amount: null, unit: null, optional: false },
    { rawText: "1 can tomatoes", ingredientId: null, amount: null, unit: null, optional: false },
    {
      rawText: "1 cup milk (optional)",
      ingredientId: "milk",
      amount: 1,
      unit: "cup",
      optional: true,
    },
  ] as const;

  it("uses each line's amount as written when no servings are set", () => {
    const use = recipeUse({ recipeServings: 4, targetServings: null, lines: [...lines] });
    expect(use.used).toEqual([
      { ingredientId: "all-purpose flour", amount: 2, unit: "cup", rawText: "2 cups flour" },
      { ingredientId: "egg", amount: 3, unit: "each", rawText: "3 eggs" },
    ]);
  });

  it("scales by the servings planned, as the needs report does", () => {
    const use = recipeUse({ recipeServings: 4, targetServings: 6, lines: [...lines] });
    expect(use.used.map((line) => [line.ingredientId, line.amount])).toEqual([
      ["all-purpose flour", 3],
      ["egg", 4.5],
    ]);
  });

  it("lists the lines that take nothing away, with the reason", () => {
    const use = recipeUse({ recipeServings: 4, targetServings: null, lines: [...lines] });
    expect(use.notUsed).toEqual([
      { rawText: "salt, to taste", reason: "no_amount" },
      { rawText: "1 can tomatoes", reason: "unmatched" },
      { rawText: "1 cup milk (optional)", reason: "optional" },
    ]);
  });

  it("uses nothing when the scale is not known", () => {
    const use = recipeUse({ recipeServings: null, targetServings: 6, lines: [...lines] });
    expect(use.used).toEqual([]);
    expect(use.notUsed.map((line) => line.reason)).toEqual([
      "unknown_servings",
      "unknown_servings",
      "no_amount",
      "unmatched",
      "optional",
    ]);
  });
});

describe("pantryAfterChange", () => {
  it("starts a row in the unit given", () => {
    expect(pantryAfterChange(MILK, null, 3785.411784, "gallon")).toEqual({
      amount: 1,
      unit: "gallon",
      baseAmount: 3785.412,
      shortBy: 0,
    });
  });

  it("adds to a row and keeps the unit it had", () => {
    // 2 cups of flour is 250.78 g; a pound more is 704.38 g, or 5.62 cups.
    const current = { amount: 2, unit: "cup" as const, baseAmount: 250.784 };
    expect(pantryAfterChange(FLOUR, current, 453.59237, "lb")).toEqual({
      amount: 5.617,
      unit: "cup",
      baseAmount: 704.376,
      shortBy: 0,
    });
  });

  it("takes away, stops at zero, and says how much was not there to take", () => {
    const eggs = { amount: 4, unit: "each" as const, baseAmount: 4 };
    const after = (current: typeof eggs | null, delta: number) => {
      const { amount, shortBy } = pantryAfterChange(EGG, current, delta, "each");
      return [amount, shortBy];
    };
    expect(after(eggs, -3)).toEqual([1, 0]);
    expect(after(eggs, -4)).toEqual([0, 0]);
    expect(after(eggs, -9)).toEqual([0, 5]);
    expect(after(null, -2)).toEqual([0, 2]);
  });

  it("works from the amount and unit when the stored base amount has gone stale", () => {
    // Saved when flour was wrongly given a density of 0.6: 2 cups stored as 283.906 g.
    const stale = { amount: 2, unit: "cup" as const, baseAmount: 283.906 };
    expect(pantryAfterChange(FLOUR, stale, 0, "cup")).toMatchObject({
      amount: 2,
      unit: "cup",
      baseAmount: 250.784,
    });
  });

  it("keeps the precision of the stored base amount while it agrees with the amount", () => {
    // A gallon of milk, added to a teaspoon at a time: 100 tsp is 492.89 ml.
    let row = { amount: 1, unit: "gallon" as const, baseAmount: 3785.412 };
    for (let i = 0; i < 100; i++) {
      const next = pantryAfterChange(MILK, row, 4.92892159375, "tsp");
      row = { amount: next.amount, unit: "gallon", baseAmount: next.baseAmount };
    }
    expect(row.baseAmount).toBeCloseTo(3785.412 + 492.892, 1);
    expect(row.amount).toBe(1.13);
  });

  it("falls back to the base unit when the unit of the row can no longer be converted", () => {
    // Cups of spinach saved while spinach had a density, which was then removed.
    const cups = { amount: 4, unit: "cup" as const, baseAmount: 120 };
    expect(pantryAfterChange(SPINACH, cups, 100, "g")).toMatchObject({
      amount: 220,
      unit: "g",
      baseAmount: 220,
    });
    const unreadable = { amount: 4, unit: null, baseAmount: 120 };
    expect(pantryAfterChange(SPINACH, unreadable, -20, "g")).toMatchObject({
      amount: 100,
      unit: "g",
      baseAmount: 100,
    });
  });
});
