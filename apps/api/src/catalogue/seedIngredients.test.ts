import {
  DIMENSIONS,
  INGREDIENT_CATEGORIES,
  convertToDimension,
  parseUnit,
} from "@grocery-track/shared";
import { describe, expect, it } from "vitest";
import { SEED_INGREDIENTS } from "./seedIngredients";

// Checks on the seed file itself. No database needed.

const byName = new Map(SEED_INGREDIENTS.map((item) => [item.name, item]));
const tidy = (text: string) => text === text.trim().toLowerCase().replace(/\s+/g, " ");

describe("seed ingredient catalogue", () => {
  it("has at least the 300 ingredients the roadmap asks for", () => {
    expect(SEED_INGREDIENTS.length).toBeGreaterThanOrEqual(300);
  });

  it("uses each name and alias once across the whole catalogue", () => {
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const item of SEED_INGREDIENTS) {
      for (const term of [item.name, ...(item.aliases ?? [])]) {
        const owner = seen.get(term);
        if (owner) clashes.push(`"${term}" is used by both "${owner}" and "${item.name}"`);
        seen.set(term, item.name);
      }
    }
    expect(clashes).toEqual([]);
  });

  it("stores every name and alias trimmed, lower-case and single-spaced", () => {
    const untidy = SEED_INGREDIENTS.flatMap((item) => [item.name, ...(item.aliases ?? [])]).filter(
      (term) => !tidy(term) || term === "",
    );
    expect(untidy).toEqual([]);
  });

  it("uses only known categories and dimensions", () => {
    for (const item of SEED_INGREDIENTS) {
      expect(INGREDIENT_CATEGORIES, item.name).toContain(item.category);
      expect(DIMENSIONS, item.name).toContain(item.dimension);
    }
  });

  it("has only positive, plausible facts", () => {
    for (const item of SEED_INGREDIENTS) {
      if (item.density !== undefined) {
        // Dried herbs are near 0.1 g/ml; honey and molasses are the densest at about 1.4.
        expect(item.density, `${item.name} density`).toBeGreaterThanOrEqual(0.05);
        expect(item.density, `${item.name} density`).toBeLessThanOrEqual(1.5);
      }
      if (item.each !== undefined) {
        expect(item.each, `${item.name} unit weight`).toBeGreaterThan(0);
        expect(item.each, `${item.name} unit weight`).toBeLessThanOrEqual(1000);
      }
    }
  });

  it("gives every unit weight a count label, so there is a word for what is counted", () => {
    const unlabelled = SEED_INGREDIENTS.filter((item) => item.each !== undefined && !item.label);
    expect(unlabelled.map((item) => item.name)).toEqual([]);
  });

  it("uses count labels that are tidy and are not themselves measuring units", () => {
    for (const item of SEED_INGREDIENTS) {
      if (item.label === undefined) continue;
      expect(tidy(item.label), `${item.name} label`).toBe(true);
      // A label such as "cup" or "oz" would be read as that unit, never as a count.
      expect(parseUnit(item.label), `${item.name} label "${item.label}"`).toBeNull();
      expect(parseUnit(item.label, item.label)).toBe("each");
    }
  });

  it("marks only the true staples as assumed on hand", () => {
    const staples = SEED_INGREDIENTS.filter((item) => item.staple).map((item) => item.name);
    expect(staples.sort()).toEqual(["black pepper", "ice", "salt", "water"]);
  });

  it("matches the examples in the data model", () => {
    expect(byName.get("all-purpose flour")).toMatchObject({ dimension: "mass", density: 0.53 });
    expect(byName.get("yellow onion")).toMatchObject({ dimension: "count", each: 150 });
    expect(byName.get("water")).toMatchObject({ density: 1.0, staple: true });
    expect(byName.get("scallion")?.aliases).toEqual(
      expect.arrayContaining(["green onion", "spring onion"]),
    );
  });

  it("leaves out facts that are not dependable, so conversion fails instead of guessing", () => {
    // Kosher and table salt differ by a factor of two.
    expect(byName.get("salt")?.density).toBeUndefined();
    // 14.5 oz and 28 oz cans are both common.
    expect(byName.get("canned diced tomato")?.each).toBeUndefined();

    const salt = byName.get("salt")!;
    expect(
      convertToDimension({ amount: 1, unit: "tsp" }, salt.dimension, {
        densityGPerMl: salt.density,
        unitWeightG: salt.each,
      }),
    ).toEqual({ ok: false, reason: "missing_density" });
  });

  it("converts everyday amounts sensibly with the seeded facts", () => {
    const grams = (name: string, amount: number, unit: "cup" | "tbsp" | "each") => {
      const item = byName.get(name)!;
      const result = convertToDimension({ amount, unit }, "mass", {
        densityGPerMl: item.density,
        unitWeightG: item.each,
      });
      if (!result.ok) throw new Error(`${name}: ${result.reason}`);
      return result.amount;
    };
    expect(grams("all-purpose flour", 1, "cup")).toBeCloseTo(125, -1); // within 5 g
    expect(grams("granulated sugar", 1, "cup")).toBeCloseTo(200, -1);
    expect(grams("butter", 1, "each")).toBe(113); // one stick
    expect(grams("butter", 8, "tbsp")).toBeCloseTo(113, -1); // a stick is 8 tbsp
    expect(grams("egg", 2, "each")).toBe(100);
    expect(grams("canned black bean", 1, "each")).toBe(425);
    expect(grams("milk", 1, "cup")).toBeCloseTo(244, -1);
  });
});
