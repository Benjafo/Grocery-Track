import { describe, expect, it } from "vitest";
import { parsePackageSize } from "./packageSize";

describe("parsePackageSize", () => {
  it("reads one measure, however it is spelled", () => {
    expect(parsePackageSize("38 oz")).toEqual({ amount: 38, unit: "oz" });
    expect(parsePackageSize("500g")).toEqual({ amount: 500, unit: "g" });
    expect(parsePackageSize("1.5 L")).toEqual({ amount: 1.5, unit: "l" });
    expect(parsePackageSize("1 Gallon")).toEqual({ amount: 1, unit: "gallon" });
    expect(parsePackageSize("16 FL OZ")).toEqual({ amount: 16, unit: "fl oz" });
    expect(parsePackageSize("16 fl. oz.")).toEqual({ amount: 16, unit: "fl oz" });
    expect(parsePackageSize("2 lbs")).toEqual({ amount: 2, unit: "lb" });
    expect(parsePackageSize(" 750  ml ")).toEqual({ amount: 750, unit: "ml" });
  });

  it("reads metric units a person would not type, and the codes the USDA uses", () => {
    expect(parsePackageSize("33 cl")).toEqual({ amount: 330, unit: "ml" });
    expect(parsePackageSize("5 dl")).toEqual({ amount: 500, unit: "ml" });
    expect(parsePackageSize("18 ONZ")).toEqual({ amount: 18, unit: "oz" });
    expect(parsePackageSize("510 GRM")).toEqual({ amount: 510, unit: "g" });
    expect(parsePackageSize("2 LBR")).toEqual({ amount: 2, unit: "lb" });
    expect(parsePackageSize("946 MLT")).toEqual({ amount: 946, unit: "ml" });
  });

  it("uses the first size when it is given twice", () => {
    expect(parsePackageSize("12 oz (340 g)")).toEqual({ amount: 12, unit: "oz" });
    expect(parsePackageSize("18 oz/510 g")).toEqual({ amount: 18, unit: "oz" });
    expect(parsePackageSize("16 fl oz (1 pt) 473 ml")).toEqual({ amount: 16, unit: "fl oz" });
    expect(parsePackageSize("400 g - drained 240 g")).toEqual({ amount: 400, unit: "g" });
  });

  it("multiplies out a multipack", () => {
    expect(parsePackageSize("6 x 330 ml")).toEqual({ amount: 1980, unit: "ml" });
    expect(parsePackageSize("6×33 cl")).toEqual({ amount: 1980, unit: "ml" });
    expect(parsePackageSize("330 ml x 6")).toEqual({ amount: 1980, unit: "ml" });
    expect(parsePackageSize("4 pack of 5.3 oz")).toEqual({ amount: 21.2, unit: "oz" });
    expect(parsePackageSize("2 x 6 ct")).toEqual({ amount: 12, unit: "each" });
  });

  it("adds pounds and ounces", () => {
    expect(parsePackageSize("1 lb 4 oz")).toEqual({ amount: 20, unit: "oz" });
    expect(parsePackageSize("2 lbs. 8 oz.")).toEqual({ amount: 40, unit: "oz" });
  });

  it("reads a decimal comma, and a comma between thousands", () => {
    expect(parsePackageSize("1,5 l")).toEqual({ amount: 1.5, unit: "l" });
    expect(parsePackageSize("0,75 L")).toEqual({ amount: 0.75, unit: "l" });
    expect(parsePackageSize("1,000 g")).toEqual({ amount: 1000, unit: "g" });
  });

  it("reads a count, with the ingredient's own counting word", () => {
    expect(parsePackageSize("12 ct")).toEqual({ amount: 12, unit: "each" });
    expect(parsePackageSize("6 pack")).toEqual({ amount: 6, unit: "each" });
    expect(parsePackageSize("12 eggs", "egg")).toEqual({ amount: 12, unit: "each" });
    expect(parsePackageSize("12 eggs")).toBeNull();
  });

  it("gives nothing rather than guess", () => {
    for (const text of [
      "",
      "   ",
      "12",
      "large",
      "family size",
      "0 g",
      "2-3 lb",
      "about 500 g",
      "500 grammes net",
      "6 cans",
      "1 lb 500 g",
      "999999 g",
      "1/2 gallon",
    ]) {
      expect(parsePackageSize(text), text).toBeNull();
    }
  });
});
