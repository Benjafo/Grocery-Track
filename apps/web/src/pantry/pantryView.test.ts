import type { Ingredient, PantryItem } from "@grocery-track/shared";
import { describe, expect, it } from "vitest";
import {
  defaultUnit,
  groupBySection,
  readAmountEntry,
  unitChoiceLabel,
  unitChoices,
} from "./pantryView";

function ingredient(overrides: Partial<Ingredient> & Pick<Ingredient, "name">): Ingredient {
  return {
    id: overrides.name,
    category: "pantry",
    defaultDimension: "mass",
    countLabel: null,
    densityGPerMl: null,
    unitWeightG: null,
    assumeOnHand: false,
    ...overrides,
  };
}

const flour = ingredient({ name: "all-purpose flour", densityGPerMl: 0.53 });
const spinach = ingredient({ name: "spinach", category: "produce" });
const garlic = ingredient({
  name: "garlic",
  category: "produce",
  defaultDimension: "count",
  countLabel: "clove",
  unitWeightG: 5,
});
const milk = ingredient({
  name: "milk",
  category: "dairy",
  defaultDimension: "volume",
  densityGPerMl: 1.03,
});
const sponge = ingredient({ name: "sponge", category: "household", defaultDimension: "count" });
const chicken = ingredient({ name: "chicken breast", category: "meat" });

const item = (of: Ingredient): PantryItem => ({
  ingredient: of,
  amount: 1,
  unit: "each",
  baseAmount: 1,
  updatedAt: "2026-12-28T00:00:00.000Z",
});

describe("groupBySection", () => {
  it("orders sections as a shop is walked and items by name, leaving out empty sections", () => {
    const sections = groupBySection([
      item(sponge),
      item(milk),
      item(spinach),
      item(flour),
      item(garlic),
    ]);

    expect(sections.map((section) => section.name)).toEqual([
      "Produce",
      "Dairy and eggs",
      "Cupboard",
      "Household",
    ]);
    expect(sections[0]?.items.map((entry) => entry.ingredient.name)).toEqual(["garlic", "spinach"]);
  });

  it("returns nothing for an empty pantry", () => {
    expect(groupBySection([])).toEqual([]);
  });
});

describe("defaultUnit", () => {
  it("picks the unit things are usually bought in", () => {
    expect(defaultUnit(garlic)).toBe("each");
    expect(defaultUnit(milk)).toBe("fl oz");
    expect(defaultUnit(chicken)).toBe("lb");
    expect(defaultUnit(spinach)).toBe("lb");
    expect(defaultUnit(flour)).toBe("oz");
  });

  it("counts packages when the ingredient is sold in one of a known size", () => {
    const beans = ingredient({ name: "canned black bean", countLabel: "can", unitWeightG: 425 });
    const tomatoes = ingredient({ name: "canned diced tomato", countLabel: "can" });
    const bacon = ingredient({
      name: "bacon",
      category: "meat",
      countLabel: "slice",
      unitWeightG: 28,
    });

    expect(defaultUnit(beans)).toBe("each");
    expect(unitChoices(beans)).toEqual(["each", "lb", "oz", "g", "kg"]);
    // No dependable can size, so a count could not be compared with a recipe's weight.
    expect(defaultUnit(tomatoes)).toBe("oz");
    // Bacon has a counting word, but it is bought by weight.
    expect(defaultUnit(bacon)).toBe("lb");
  });
});

describe("unitChoices", () => {
  it("offers only comparable units, the likely one first", () => {
    expect(unitChoices(spinach)).toEqual(["lb", "oz", "g", "kg"]);
    expect(unitChoices(sponge)).toEqual(["each"]);
  });

  it("puts the ingredient's own dimension before the others", () => {
    expect(unitChoices(flour).slice(0, 5)).toEqual(["oz", "lb", "g", "kg", "cup"]);
    expect(unitChoices(garlic)).toEqual(["each", "lb", "oz", "g", "kg"]);
  });

  it("starts with the unit already in use when there is one", () => {
    expect(unitChoices(flour, "cup")[0]).toBe("cup");
    expect(unitChoices(flour, "cup")).toHaveLength(unitChoices(flour).length);
  });
});

describe("unitChoiceLabel", () => {
  it("names a count by the ingredient's counting word", () => {
    expect(unitChoiceLabel("each", garlic)).toBe("cloves");
    expect(unitChoiceLabel("each", sponge)).toBe("count");
    expect(unitChoiceLabel("cup", flour)).toBe("cups");
    expect(unitChoiceLabel("lb", flour)).toBe("lb");
  });
});

describe("readAmountEntry", () => {
  it("gives a bare number the selected unit", () => {
    expect(readAmountEntry("2", "lb", flour)).toEqual({
      ok: true,
      quantity: { amount: 2, unit: "lb" },
    });
    expect(readAmountEntry(" 1 1/2 ", "cup", flour)).toEqual({
      ok: true,
      quantity: { amount: 1.5, unit: "cup" },
    });
    expect(readAmountEntry("½", "cup", flour)).toEqual({
      ok: true,
      quantity: { amount: 0.5, unit: "cup" },
    });
  });

  it("lets a typed unit override the selected one", () => {
    expect(readAmountEntry("2 lb", "oz", flour)).toEqual({
      ok: true,
      quantity: { amount: 2, unit: "lb" },
    });
    expect(readAmountEntry("8 cloves", "lb", garlic)).toEqual({
      ok: true,
      quantity: { amount: 8, unit: "each" },
    });
  });

  it("refuses a typed unit this ingredient cannot be measured in", () => {
    const result = readAmountEntry("2 cups", "lb", spinach);
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.message).toContain("Spinach cannot be measured in cups");
  });

  it("explains an empty box, an unreadable number and an unknown unit", () => {
    expect(readAmountEntry("  ", "lb", flour)).toEqual({ ok: false, message: "Enter an amount." });
    expect(readAmountEntry("2-3", "lb", flour)).toMatchObject({ ok: false });
    expect(readAmountEntry("-2", "lb", flour)).toMatchObject({ ok: false });
    const unknown = readAmountEntry("2 handfuls", "lb", flour);
    if (!unknown.ok) expect(unknown.message).toContain("not one the app knows");
    expect(unknown.ok).toBe(false);
  });
});
