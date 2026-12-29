import { describe, expect, it } from "vitest";
import { UNITS, type Unit } from "./definitions";
import { parseAmount, parseQuantity, parseUnit, splitLeadingQuantity } from "./parse";

describe("parseAmount", () => {
  it.each<[string, number]>([
    ["2", 2],
    ["0", 0],
    ["1.5", 1.5],
    [".5", 0.5],
    ["2.", 2],
    ["1,000", 1000],
    ["1,250.5", 1250.5],
    ["3/4", 0.75],
    ["1 1/2", 1.5],
    ["1-1/2", 1.5],
    ["½", 0.5],
    ["1½", 1.5],
    ["1 ½", 1.5],
    ["⅓", 1 / 3],
    ["2¾", 2.75],
    ["  2  ", 2],
    ["1   1/2", 1.5],
  ])("reads %j as %d", (text, expected) => {
    expect(parseAmount(text)).toBeCloseTo(expected, 9);
  });

  it.each([
    "",
    "  ",
    "abc",
    "two",
    "-2",
    "2-3", // a range, not an amount
    "2 to 3",
    "1,5", // decimal comma or a typo: ambiguous
    "1,00",
    "1/0",
    "0/0",
    "1/2/3",
    "1 2",
    "1.2.3",
    "½½",
    "1e3",
    "2x",
  ])("refuses %j", (text) => {
    expect(parseAmount(text)).toBeNull();
  });
});

describe("parseUnit", () => {
  it.each<[string, Unit]>([
    ["g", "g"],
    ["grams", "g"],
    ["Gram", "g"],
    ["kg", "kg"],
    ["kilograms", "kg"],
    ["oz", "oz"],
    ["oz.", "oz"],
    ["ounces", "oz"],
    ["lb", "lb"],
    ["lbs", "lb"],
    ["lbs.", "lb"],
    ["pound", "lb"],
    ["#", "lb"],
    ["ml", "ml"],
    ["mL", "ml"],
    ["millilitres", "ml"],
    ["milliliter", "ml"],
    ["l", "l"],
    ["L", "l"],
    ["liters", "l"],
    ["litre", "l"],
    ["tsp", "tsp"],
    ["tsp.", "tsp"],
    ["Teaspoons", "tsp"],
    ["t", "tsp"],
    ["tbsp", "tbsp"],
    ["Tbsp.", "tbsp"],
    ["tablespoon", "tbsp"],
    ["tbs", "tbsp"],
    ["T", "tbsp"],
    ["fl oz", "fl oz"],
    ["fl. oz.", "fl oz"],
    ["fl  oz", "fl oz"],
    ["floz", "fl oz"],
    ["fluid ounces", "fl oz"],
    ["cup", "cup"],
    ["Cups", "cup"],
    ["c", "cup"],
    ["C", "cup"],
    ["pint", "pint"],
    ["pt", "pint"],
    ["quarts", "quart"],
    ["qt.", "quart"],
    ["gallon", "gallon"],
    ["gal", "gallon"],
    ["", "each"],
    ["each", "each"],
    ["ea", "each"],
    ["pieces", "each"],
    ["whole", "each"],
    ["ct", "each"],
    ["  cup  ", "cup"],
  ])("reads %j as %s", (text, expected) => {
    expect(parseUnit(text)).toBe(expected);
  });

  it("accepts every canonical unit name", () => {
    for (const unit of UNITS) expect(parseUnit(unit)).toBe(unit);
  });

  it.each(["pinch", "dash", "handful", "stick", "clove", "can", "stone", "cupz", "g/ml"])(
    "refuses %j without a matching count label",
    (text) => {
      expect(parseUnit(text)).toBeNull();
    },
  );

  it("understands the ingredient's own counting word, singular and plural", () => {
    expect(parseUnit("clove", "clove")).toBe("each");
    expect(parseUnit("cloves", "clove")).toBe("each");
    expect(parseUnit("Cloves", "Clove")).toBe("each");
    expect(parseUnit("bunches", "bunch")).toBe("each");
    expect(parseUnit("berries", "berry")).toBe("each");
    expect(parseUnit("loaves", "loaf")).toBe("each");
    expect(parseUnit("cans", "can")).toBe("each");
  });

  it("does not accept another ingredient's counting word", () => {
    expect(parseUnit("head", "clove")).toBeNull();
    expect(parseUnit("cloves", null)).toBeNull();
    expect(parseUnit("cloves", "")).toBeNull();
  });

  it("prefers a real unit over a count label spelled the same", () => {
    expect(parseUnit("cup", "cup")).toBe("cup");
  });
});

describe("parseQuantity", () => {
  it.each<[string, number, Unit]>([
    ["2 cups", 2, "cup"],
    ["1 1/2 lb", 1.5, "lb"],
    ["1-1/2 cups", 1.5, "cup"],
    ["500g", 500, "g"],
    ["500 g", 500, "g"],
    ["2.5kg", 2.5, "kg"],
    ["½ tsp", 0.5, "tsp"],
    ["1½ tbsp", 1.5, "tbsp"],
    ["3", 3, "each"],
    ["3 each", 3, "each"],
    ["8 fl oz", 8, "fl oz"],
    ["8 fl. oz.", 8, "fl oz"],
    ["2 T", 2, "tbsp"],
    ["2 t", 2, "tsp"],
    ["5 #", 5, "lb"],
    ["1,000 ml", 1000, "ml"],
    ["  1 cup  ", 1, "cup"],
    ["0 g", 0, "g"],
  ])("reads %j", (text, amount, unit) => {
    const result = parseQuantity(text);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.quantity.amount).toBeCloseTo(amount, 9);
      expect(result.quantity.unit).toBe(unit);
    }
  });

  it("uses the ingredient's counting word", () => {
    expect(parseQuantity("2 cloves", "clove")).toEqual({
      ok: true,
      quantity: { amount: 2, unit: "each" },
    });
  });

  it("reports nothing typed", () => {
    expect(parseQuantity("")).toEqual({ ok: false, reason: "empty" });
    expect(parseQuantity("   ")).toEqual({ ok: false, reason: "empty" });
  });

  it.each(["cups", "a cup", "-2 cups", "2-3 cups", "1,5 kg", "1/0 cup", "two cups"])(
    "reports an unreadable number in %j",
    (text) => {
      expect(parseQuantity(text)).toEqual({ ok: false, reason: "invalid_amount" });
    },
  );

  it.each(["2 pinches", "1 handful", "2 cloves", "3 sticks", "1 cup flour", "2 cups of"])(
    "reports an unknown unit in %j",
    (text) => {
      expect(parseQuantity(text)).toEqual({ ok: false, reason: "unknown_unit" });
    },
  );
});

describe("splitLeadingQuantity", () => {
  it.each([
    ["2 cups flour", 2, "cup", "flour"],
    ["1 1/2 cups all-purpose flour, sifted", 1.5, "cup", "all-purpose flour, sifted"],
    ["500g ground beef", 500, "g", "ground beef"],
    ["½ tsp salt", 0.5, "tsp", "salt"],
    ["2 T butter", 2, "tbsp", "butter"],
    ["3 large eggs", 3, "each", "large eggs"],
    ["1 lb", 1, "lb", ""],
  ] as const)("reads %j", (text, amount, unit, rest) => {
    expect(splitLeadingQuantity(text)).toEqual({ quantity: { amount, unit }, rest });
  });

  it.each([
    "salt to taste",
    "2-3 cloves garlic",
    "a pinch of salt",
    "juice of 1 lemon",
    "",
    "0 eggs",
  ])("leaves %j whole, with no quantity", (text) => {
    expect(splitLeadingQuantity(text)).toEqual({ quantity: null, rest: text });
  });

  it("does not take the start of the ingredient name for a unit", () => {
    // "c" alone is a cup; "carrots" is not.
    expect(splitLeadingQuantity("2 carrots")).toEqual({
      quantity: { amount: 2, unit: "each" },
      rest: "carrots",
    });
  });
});
