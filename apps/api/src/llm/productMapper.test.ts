import { describe, expect, it } from "vitest";
import { loadConfig } from "../config";
import { checkMatch } from "./productMapper";

// The Claude call itself is not exercised here (tests never use the network or
// spend money). These cover what surrounds it: checking the model's answer.

const NAMES = ["all-purpose flour", "egg", "ketchup", "milk"];
const answer = (extra: object = {}) => ({
  ingredient: "ketchup",
  package_amount: 38,
  package_unit: "oz" as const,
  ...extra,
});

describe("checking the model's answer", () => {
  it("accepts a name from the list, however it is spaced or cased", () => {
    expect(checkMatch(answer(), NAMES)).toEqual({
      ingredientName: "ketchup",
      package: { amount: 38, unit: "oz" },
    });
    expect(checkMatch(answer({ ingredient: "  All-Purpose   Flour " }), NAMES).ingredientName).toBe(
      "all-purpose flour",
    );
  });

  it("takes no ingredient that is not on the list", () => {
    for (const ingredient of [null, "", "catsup", "ketchup; drop table", "ketchu", "eggs"]) {
      expect(checkMatch(answer({ ingredient }), NAMES).ingredientName, String(ingredient)).toBe(
        null,
      );
    }
  });

  it("keeps the size when there is no ingredient, and the ingredient when there is no size", () => {
    expect(checkMatch(answer({ ingredient: null }), NAMES)).toEqual({
      ingredientName: null,
      package: { amount: 38, unit: "oz" },
    });
    expect(checkMatch(answer({ package_amount: null, package_unit: null }), NAMES)).toEqual({
      ingredientName: "ketchup",
      package: null,
    });
  });

  it("drops a size that is not a plausible amount", () => {
    const sizes = [
      { package_amount: 0 },
      { package_amount: -5 },
      { package_amount: 0.0001 },
      { package_amount: 1e9 },
      { package_amount: Number.NaN },
      { package_amount: Number.POSITIVE_INFINITY },
      { package_amount: 38, package_unit: null },
      { package_amount: null, package_unit: "oz" },
    ];
    for (const size of sizes) {
      expect(checkMatch(answer(size), NAMES).package, JSON.stringify(size)).toBeNull();
    }
  });

  it("rounds a size to what the app stores", () => {
    expect(checkMatch(answer({ package_amount: 1.23456 }), NAMES).package).toEqual({
      amount: 1.235,
      unit: "oz",
    });
  });
});

describe("configuration", () => {
  const base = { DATABASE_URL: "postgres://localhost/x" };

  it("needs neither key, and treats an empty one as unset", () => {
    const config = loadConfig({ ...base, ANTHROPIC_API_KEY: " ", USDA_API_KEY: "" });
    expect(config.ANTHROPIC_API_KEY).toBeUndefined();
    expect(config.USDA_API_KEY).toBeUndefined();
    expect(config.LLM_PRODUCT_MAPS_PER_USER_PER_DAY).toBe(100);
  });

  it("reads the product limit and the USDA key", () => {
    const config = loadConfig({
      ...base,
      USDA_API_KEY: "abc",
      LLM_PRODUCT_MAPS_PER_USER_PER_DAY: "5",
    });
    expect(config.USDA_API_KEY).toBe("abc");
    expect(config.LLM_PRODUCT_MAPS_PER_USER_PER_DAY).toBe(5);
  });
});
