import type { Ingredient, PeriodRecipe } from "@grocery-track/shared";
import { describe, expect, it } from "vitest";
import {
  addDays,
  dayRangeText,
  defaultPeriodName,
  localDay,
  newPeriodForm,
  plannedText,
  readIngredientExtra,
  readServings,
  readTextExtra,
  servingsText,
  steppedServings,
  toPeriodRequest,
  withStartsOn,
} from "./periodView";

const planned = (recipeServings: number | null, servings: number | null): PeriodRecipe => ({
  recipeId: "r",
  title: "Soup",
  recipeServings,
  servings,
  cookedAt: null,
  lineCount: 3,
  unmatchedCount: 0,
});

const SPINACH: Ingredient = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "spinach",
  category: "produce",
  defaultDimension: "mass",
  countLabel: null,
  densityGPerMl: null,
  unitWeightG: null,
  assumeOnHand: false,
};
const MILK: Ingredient = {
  ...SPINACH,
  id: "00000000-0000-4000-8000-000000000002",
  name: "milk",
  category: "dairy",
  defaultDimension: "volume",
  densityGPerMl: 1.03,
};

describe("days", () => {
  it("reads today from the person's own clock, not UTC", () => {
    expect(localDay(new Date(2027, 0, 4, 23, 30))).toBe("2027-01-04");
    expect(localDay(new Date(2026, 11, 9, 0, 5))).toBe("2026-12-09");
  });

  it("adds days across months, years and leap days", () => {
    expect(addDays("2027-01-04", 6)).toBe("2027-01-10");
    expect(addDays("2026-12-29", 6)).toBe("2027-01-04");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(addDays("soon", 3)).toBe("soon");
  });

  it("names a new period after its first day", () => {
    expect(defaultPeriodName("2027-01-04")).toBe("Week of 4 Jan");
    expect(defaultPeriodName("2026-12-29")).toBe("Week of 29 Dec");
  });

  it("says a range of days briefly", () => {
    expect(dayRangeText("2027-01-04", "2027-01-10")).toBe("4–10 Jan 2027");
    expect(dayRangeText("2026-12-29", "2027-01-04")).toBe("29 Dec – 4 Jan 2027");
    expect(dayRangeText("2027-01-28", "2027-02-03")).toBe("28 Jan – 3 Feb 2027");
    expect(dayRangeText("2027-01-04", "2027-01-04")).toBe("4 Jan 2027");
  });
});

describe("the period form", () => {
  it("starts as a week from today, named for it", () => {
    expect(newPeriodForm("2026-12-29")).toEqual({
      name: "Week of 29 Dec",
      startsOn: "2026-12-29",
      endsOn: "2027-01-04",
    });
  });

  it("moves the last day and the suggested name with the first day", () => {
    expect(withStartsOn(newPeriodForm("2026-12-29"), "2027-01-02")).toEqual({
      name: "Week of 2 Jan",
      startsOn: "2027-01-02",
      endsOn: "2027-01-08",
    });
  });

  it("keeps a name the person typed, and the length they chose", () => {
    const form = { name: "Ski trip", startsOn: "2027-02-01", endsOn: "2027-02-03" };
    expect(withStartsOn(form, "2027-02-10")).toEqual({
      name: "Ski trip",
      startsOn: "2027-02-10",
      endsOn: "2027-02-12",
    });
  });

  it("builds the request, trimming the name", () => {
    expect(
      toPeriodRequest({ name: "  Ski trip ", startsOn: "2027-02-01", endsOn: "2027-02-03" }),
    ).toEqual({
      ok: true,
      body: { name: "Ski trip", startsOn: "2027-02-01", endsOn: "2027-02-03" },
    });
  });

  it("names each field that is wrong", () => {
    expect(toPeriodRequest({ name: " ", startsOn: "", endsOn: "2027-02-03" })).toEqual({
      ok: false,
      fields: { name: "Give the period a name.", startsOn: "Choose the first day." },
    });
    expect(toPeriodRequest({ name: "Trip", startsOn: "2027-02-03", endsOn: "2027-02-01" })).toEqual(
      { ok: false, fields: { endsOn: "The last day cannot be before the first." } },
    );
  });
});

describe("what is planned", () => {
  it("counts recipes and extras in words", () => {
    expect(plannedText(0, 0)).toBe("Nothing planned yet");
    expect(plannedText(1, 0)).toBe("1 recipe");
    expect(plannedText(3, 1)).toBe("3 recipes, 1 extra");
    expect(plannedText(0, 2)).toBe("2 extras");
  });

  it("says how many a recipe is planned for", () => {
    expect(servingsText(planned(4, 4))).toBe("For 4, as written");
    expect(servingsText(planned(4, null))).toBe("For 4, as written");
    expect(servingsText(planned(4, 6))).toBe("For 6 (the recipe serves 4)");
    expect(servingsText(planned(4, 2.5))).toBe("For 2.5 (the recipe serves 4)");
    expect(servingsText(planned(null, null))).toBe("As written");
  });

  it("steps servings to the next whole number either way", () => {
    expect(steppedServings(planned(4, 4), 1)).toBe(5);
    expect(steppedServings(planned(4, 4), -1)).toBe(3);
    expect(steppedServings(planned(4, 2.5), 1)).toBe(3);
    expect(steppedServings(planned(4, 2.5), -1)).toBe(2);
    expect(steppedServings(planned(4, null), 1)).toBe(5);
  });

  it("does not step below one serving, past the limit, or a recipe that cannot be scaled", () => {
    expect(steppedServings(planned(4, 1), -1)).toBeNull();
    expect(steppedServings(planned(4, 0.5), -1)).toBeNull();
    expect(steppedServings(planned(4, 0.5), 1)).toBe(1);
    expect(steppedServings(planned(4, 1000), 1)).toBeNull();
    expect(steppedServings(planned(null, null), 1)).toBeNull();
  });

  it("reads the servings box", () => {
    expect(readServings(" 6 ")).toEqual({ ok: true, servings: 6 });
    expect(readServings("2.5")).toEqual({ ok: true, servings: 2.5 });
    expect(readServings("1 1/2")).toEqual({ ok: true, servings: 1.5 });
    expect(readServings("1/3")).toEqual({ ok: true, servings: 0.33 });
    for (const bad of ["", "0", "-2", "six", "1001"]) {
      expect(readServings(bad).ok, bad).toBe(false);
    }
  });
});

describe("reading an extra", () => {
  it("takes an ingredient with no amount: any amount will do", () => {
    expect(readIngredientExtra(MILK, "  ", "fl oz")).toEqual({
      ok: true,
      body: { ingredientId: MILK.id, label: null, amount: null, unit: null },
    });
  });

  it("takes a bare number in the selected unit, or a typed unit of its own", () => {
    expect(readIngredientExtra(MILK, "2", "quart")).toMatchObject({
      body: { amount: 2, unit: "quart" },
    });
    expect(readIngredientExtra(MILK, "1 gallon", "quart")).toMatchObject({
      body: { amount: 1, unit: "gallon" },
    });
    expect(readIngredientExtra(MILK, "1 1/2", "cup")).toMatchObject({
      body: { amount: 1.5, unit: "cup" },
    });
  });

  it("refuses a unit that cannot be compared for the ingredient, zero, and nonsense", () => {
    const cups = readIngredientExtra(SPINACH, "2 cups", "lb");
    expect(cups).toMatchObject({ ok: false });
    expect(!cups.ok && cups.message).toMatch(/Spinach cannot be measured in cups/);
    expect(readIngredientExtra(MILK, "0", "cup")).toEqual({
      ok: false,
      message: "Enter an amount above zero.",
    });
    expect(readIngredientExtra(MILK, "lots", "cup").ok).toBe(false);
  });

  it("takes free text as written, tidied", () => {
    expect(readTextExtra("  2 rolls  of paper towels ")).toEqual({
      ok: true,
      body: { ingredientId: null, label: "2 rolls of paper towels", amount: null, unit: null },
    });
    expect(readTextExtra("   ")).toEqual({ ok: false, message: "Say what the item is." });
  });
});
