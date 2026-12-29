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
    expect(unitText("cup", 0.5)).toBe("cups");
    expect(unitText("cup", 0)).toBe("cups");
    expect(unitText("gallon", 1.5)).toBe("gallons");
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
    [1.5, "1.5"],
    [0.25, "0.25"],
    [2.333333, "2.33"],
    [5.6170001, "5.62"],
    [12.345, "12.3"],
    [99.96, "100"],
    [453.59237, "454"],
    [1000, "1000"],
    [0.125, "0.125"],
    [0.3333333, "0.333"],
    [0.9996, "1"],
    [0.004, "0.004"],
    [0.0004, "0"],
  ])("shows %d as %s", (amount, text) => {
    expect(formatAmount(amount)).toBe(text);
  });
});

describe("formatQuantity", () => {
  it("joins the amount and its word", () => {
    expect(formatQuantity({ amount: 2, unit: "each" }, "clove")).toBe("2 cloves");
    expect(formatQuantity({ amount: 1, unit: "each" }, "egg")).toBe("1 egg");
    expect(formatQuantity({ amount: 1.5, unit: "lb" })).toBe("1.5 lb");
    expect(formatQuantity({ amount: 0.5, unit: "gallon" })).toBe("0.5 gallons");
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
