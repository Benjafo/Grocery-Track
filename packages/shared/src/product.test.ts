import { describe, expect, it } from "vitest";
import { productLabel } from "./product";

describe("productLabel", () => {
  it("joins name and package size", () => {
    expect(productLabel({ name: "Heinz tomato ketchup", brand: "Heinz", quantity: "38 oz" })).toBe(
      "Heinz tomato ketchup · 38 oz",
    );
  });

  it("adds the brand when the name does not already contain it", () => {
    expect(productLabel({ name: "Spaghetti No. 5", brand: "Barilla", quantity: "16 oz" })).toBe(
      "Barilla Spaghetti No. 5 · 16 oz",
    );
  });

  it("does not repeat the brand when only letter case differs", () => {
    expect(productLabel({ name: "HEINZ Ketchup", brand: "Heinz", quantity: null })).toBe(
      "HEINZ Ketchup",
    );
  });

  it("falls back to the brand when there is no name", () => {
    expect(productLabel({ name: null, brand: "Heinz", quantity: null })).toBe("Heinz");
  });

  it("treats blank strings as missing", () => {
    expect(productLabel({ name: "  ", brand: "", quantity: " " })).toBeNull();
  });
});
