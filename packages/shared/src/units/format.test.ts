import { describe, expect, it } from "vitest";
import { UNITS } from "./definitions";
import {
  adjustStep,
  formatAmount,
  formatQuantity,
  pluralise,
  unitText,
  usableUnits,
} from "./format";

const MASS = ["g", "kg", "oz", "lb"];
const VOLUME = ["ml", "l", "tsp", "tbsp", "fl oz", "cup", "pint", "quart", "gallon"];

describe("usableUnits", () => {
  it("offers only the default dimension when there are no facts", () => {
    expect(usableUnits({ defaultDimension: "mass" })).toEqual(MASS);
    expect(usableUnits({ defaultDimension: "volume" })).toEqual(VOLUME);
    expect(usableUnits({ defaultDimension: "count" })).toEqual(["each"]);
  });

  it("adds volume to a weighed ingredient that has a density (flour)", () => {
    expect(usableUnits({ defaultDimension: "mass", densityGPerMl: 0.53 })).toEqual([
      ...MASS,
      ...VOLUME,
    ]);
  });

  it("adds weight to a counted ingredient that has a unit weight (onion)", () => {
    expect(usableUnits({ defaultDimension: "count", unitWeightG: 150 })).toEqual([...MASS, "each"]);
  });

  it("adds a count to a weighed ingredient that has a unit weight (potato)", () => {
    expect(usableUnits({ defaultDimension: "mass", unitWeightG: 210 })).toEqual([...MASS, "each"]);
  });

  it("offers everything when both facts are known (butter)", () => {
    expect(
      usableUnits({ defaultDimension: "mass", densityGPerMl: 0.96, unitWeightG: 113 }),
    ).toEqual([...UNITS]);
  });

  it("needs both facts to offer a count for a liquid", () => {
    expect(usableUnits({ defaultDimension: "volume", densityGPerMl: 1 })).toEqual([
      ...MASS,
      ...VOLUME,
    ]);
    expect(usableUnits({ defaultDimension: "volume", unitWeightG: 400 })).toEqual(VOLUME);
  });

  it("ignores facts that are not usable", () => {
    expect(usableUnits({ defaultDimension: "mass", densityGPerMl: 0, unitWeightG: null })).toEqual(
      MASS,
    );
  });
});

describe("pluralise", () => {
  it.each([
    ["clove", "cloves"],
    ["egg", "eggs"],
    ["bunch", "bunches"],
    ["radish", "radishes"],
    ["berry", "berries"],
    ["potato", "potatoes"],
    ["sweet potato", "sweet potatoes"],
    ["tomato", "tomatoes"],
    ["avocado", "avocados"],
    ["leaf", "leaves"],
    ["loaf", "loaves"],
    ["zucchini", "zucchini"],
    ["squash", "squash"],
    ["hot dog", "hot dogs"],
  ])("%s becomes %s", (word, plural) => {
    expect(pluralise(word)).toBe(plural);
  });
});

describe("unitText", () => {
  it("leaves abbreviations alone", () => {
    expect(unitText("g", 1)).toBe("g");
    expect(unitText("lb", 2)).toBe("lb");
    expect(unitText("fl oz", 8)).toBe("fl oz");
    expect(unitText("tbsp", 3)).toBe("tbsp");
  });

  it("pluralises unit words unless the amount is exactly 1", () => {
    expect(unitText("cup", 1)).toBe("cup");
    expect(unitText("cup", 2)).toBe("cups");
    expect(unitText("cup", 0)).toBe("cups");
    expect(unitText("gallon", 1.5)).toBe("gallons");
  });

  it("is singular after a fraction of one, as it is read aloud", () => {
    expect(unitText("cup", 0.5)).toBe("cup");
    expect(unitText("quart", 0.75)).toBe("quart");
    expect(unitText("each", 0.333, "stick")).toBe("stick");
    // "0.4 cups": a decimal is read as a plural.
    expect(unitText("cup", 0.4)).toBe("cups");
    expect(unitText("each", 0.377, "stick")).toBe("sticks");
  });

  it("uses the ingredient's counting word for a count", () => {
    expect(unitText("each", 1, "clove")).toBe("clove");
    expect(unitText("each", 3, "clove")).toBe("cloves");
    expect(unitText("each", 2, "bunch")).toBe("bunches");
  });

  it("has no word for a count without a label", () => {
    expect(unitText("each", 3)).toBe("");
    expect(unitText("each", 3, null)).toBe("");
  });
});

describe("formatAmount", () => {
  it.each([
    [0, "0"],
    [1, "1"],
    [1.24, "1.24"],
    [5.6170001, "5.62"],
    [12.345, "12.3"],
    [99.96, "100"],
    [453.59237, "454"],
    [1000, "1000"],
    [0.377, "0.377"],
    [0.9996, "1"],
    [0.004, "0.004"],
    [0.0004, "0"],
  ])("shows %d as %s", (amount, text) => {
    expect(formatAmount(amount)).toBe(text);
  });
});

describe("formatAmount with a common fraction", () => {
  it.each([
    [0.5, "½"],
    [0.25, "¼"],
    [0.75, "¾"],
    [0.125, "⅛"],
    [0.375, "⅜"],
    [0.625, "⅝"],
    [0.875, "⅞"],
    [1.5, "1½"],
    [3.25, "3¼"],
    [12.75, "12¾"],
    [-0.5, "-½"],
  ])("shows %d as %s", (amount, text) => {
    expect(formatAmount(amount)).toBe(text);
  });

  it("knows a third as it is stored, to three decimals", () => {
    expect(formatAmount(0.333)).toBe("⅓");
    expect(formatAmount(0.3333333)).toBe("⅓");
    expect(formatAmount(0.667)).toBe("⅔");
    expect(formatAmount(2.333333)).toBe("2⅓");
  });

  it("never passes a near miss off as a fraction", () => {
    // Each is within a hundredth of a fraction, and is not that fraction.
    expect(formatAmount(0.13)).toBe("0.13");
    expect(formatAmount(0.33)).toBe("0.33");
    expect(formatAmount(0.334)).toBe("0.334");
    expect(formatAmount(0.377)).toBe("0.377");
    expect(formatAmount(1.24)).toBe("1.24");
    expect(formatAmount(0.499)).toBe("0.499");
  });

  it("keeps to whole numbers from 100 up, as before", () => {
    expect(formatAmount(100.5)).toBe("101");
    expect(formatAmount(250.25)).toBe("250");
  });
});

describe("formatQuantity", () => {
  it("joins the amount and its word", () => {
    expect(formatQuantity({ amount: 2, unit: "each" }, "clove")).toBe("2 cloves");
    expect(formatQuantity({ amount: 1, unit: "each" }, "egg")).toBe("1 egg");
    expect(formatQuantity({ amount: 1.5, unit: "lb" })).toBe("1½ lb");
    expect(formatQuantity({ amount: 0.5, unit: "gallon" })).toBe("½ gallon");
    expect(formatQuantity({ amount: 1.5, unit: "gallon" })).toBe("1½ gallons");
    expect(formatQuantity({ amount: 0.5, unit: "each" }, "onion")).toBe("½ onion");
    expect(formatQuantity({ amount: 1.24, unit: "lb" })).toBe("1.24 lb");
  });

  it("shows a bare number for an unlabelled count", () => {
    expect(formatQuantity({ amount: 3, unit: "each" })).toBe("3");
  });
});

describe("adjustStep", () => {
  it("has a positive step for every unit", () => {
    for (const unit of UNITS) expect(adjustStep(unit)).toBeGreaterThan(0);
  });

  it("steps counts by one and pounds by a quarter", () => {
    expect(adjustStep("each")).toBe(1);
    expect(adjustStep("lb")).toBe(0.25);
    expect(adjustStep("g")).toBe(50);
  });
});
