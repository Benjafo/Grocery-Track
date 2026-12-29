import {
  READING_SKIPPED_REASONS,
  recipeSaveRequestSchema,
  type Ingredient,
  type RecipeLine,
} from "@grocery-track/shared";
import { describe, expect, it } from "vitest";
import {
  amountForEditing,
  canCompare,
  composeRawText,
  ingredientCountText,
  lineUnitChoices,
  lineUnitLabel,
  rawTextAfterEdit,
  READING_SKIPPED_MESSAGES,
  readLineAmount,
  sourceHost,
  suggestFromRawText,
  toSaveRequest,
  webLink,
  withKey,
  type RecipeForm,
} from "./recipeView";

function ingredient(overrides: Partial<Ingredient> & Pick<Ingredient, "name">): Ingredient {
  return {
    id: "00000000-0000-4000-8000-000000000001",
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
const garlic = ingredient({ name: "garlic", defaultDimension: "count", countLabel: "clove" });
const egg = ingredient({ name: "egg", defaultDimension: "count", countLabel: "egg" });
const onion = ingredient({ name: "yellow onion", defaultDimension: "count", countLabel: "onion" });
const lemon = ingredient({ name: "lemon", defaultDimension: "count" });

const line = (overrides: Partial<RecipeLine> = {}): RecipeLine => ({
  rawText: "2 cups all-purpose flour",
  ingredient: flour,
  amount: 2,
  unit: "cup",
  preparation: null,
  optional: false,
  ...overrides,
});

describe("messages for an import whose lines were not read", () => {
  it("has one for every reason, each saying what to do next", () => {
    for (const reason of READING_SKIPPED_REASONS) {
      expect(READING_SKIPPED_MESSAGES[reason]).toContain("tap each one to fill it in");
    }
  });
});

describe("units offered for a recipe line", () => {
  it("offers every unit, the comparable ones first", () => {
    const choices = lineUnitChoices(spinach, null);
    expect(choices).toHaveLength(14);
    expect(new Set(choices).size).toBe(14);
    // Spinach has no density: weights can be compared, cups cannot.
    expect(choices.indexOf("oz")).toBeLessThan(choices.indexOf("cup"));
    expect(canCompare(spinach, "oz")).toBe(true);
    expect(canCompare(spinach, "cup")).toBe(false);
    expect(canCompare(flour, "cup")).toBe(true);
  });

  it("puts the unit the line already uses first, even one that cannot be compared", () => {
    expect(lineUnitChoices(spinach, "cup")[0]).toBe("cup");
    expect(lineUnitChoices(flour, "tbsp")[0]).toBe("tbsp");
    expect(lineUnitChoices(null, "tsp")[0]).toBe("tsp");
  });

  it("offers every unit before an ingredient is chosen", () => {
    expect(lineUnitChoices(null, null)).toHaveLength(14);
  });

  it("labels the count with the ingredient's own word", () => {
    expect(lineUnitLabel("each", garlic)).toBe("cloves");
    expect(lineUnitLabel("each", lemon)).toBe("count");
    expect(lineUnitLabel("each", null)).toBe("count");
    expect(lineUnitLabel("cup", flour)).toBe("cups");
    expect(lineUnitLabel("tbsp", null)).toBe("tbsp");
  });
});

describe("the amount put in the box for editing", () => {
  it("is exactly what is stored, never the rounded form on the tag", () => {
    expect(amountForEditing(0.125)).toBe("0.125");
    expect(amountForEditing(5.617)).toBe("5.617");
    expect(amountForEditing(2)).toBe("2");
    expect(amountForEditing(0.1 + 0.2)).toBe("0.3");
    expect(readLineAmount(amountForEditing(0.125), "tsp", null)).toEqual({
      ok: true,
      quantity: { amount: 0.125, unit: "tsp" },
    });
  });
});

describe("reading the amount box of a line", () => {
  it("allows no amount at all", () => {
    expect(readLineAmount("", "cup", null)).toEqual({ ok: true, quantity: null });
    expect(readLineAmount("   ", "cup", null)).toEqual({ ok: true, quantity: null });
  });

  it("gives a bare number the selected unit", () => {
    expect(readLineAmount("2", "cup", null)).toEqual({
      ok: true,
      quantity: { amount: 2, unit: "cup" },
    });
    expect(readLineAmount("1 1/2", "tsp", null)).toEqual({
      ok: true,
      quantity: { amount: 1.5, unit: "tsp" },
    });
  });

  it("lets a typed unit win, including the ingredient's counting word", () => {
    expect(readLineAmount("8 oz", "cup", null)).toEqual({
      ok: true,
      quantity: { amount: 8, unit: "oz" },
    });
    expect(readLineAmount("3 cloves", "oz", "clove")).toEqual({
      ok: true,
      quantity: { amount: 3, unit: "each" },
    });
    // A recipe may use a unit the app cannot compare for the ingredient.
    expect(readLineAmount("4 cups", "oz", null)).toMatchObject({ ok: true });
  });

  it("refuses nonsense, zero and unknown units with a way forward", () => {
    expect(readLineAmount("lots", "cup", null)).toMatchObject({ ok: false });
    expect(readLineAmount("0", "cup", null)).toEqual({
      ok: false,
      message: "An amount must be more than zero.",
    });
    const unknown = readLineAmount("2 handfuls", "cup", null);
    expect(unknown.ok).toBe(false);
    expect(!unknown.ok && unknown.message).toContain("choose one of the units shown");
  });
});

describe("a starting point for a line nothing has read", () => {
  it.each([
    ["2 cups all-purpose flour", { amount: 2, unit: "cup" }, "all-purpose flour"],
    ["1 1/2 tsp kosher salt, plus more to taste", { amount: 1.5, unit: "tsp" }, "kosher salt"],
    ["8 oz. cream cheese (softened)", { amount: 8, unit: "oz" }, "cream cheese"],
    ["1 tablespoon of olive oil", { amount: 1, unit: "tbsp" }, "olive oil"],
    ["Salt and pepper", null, "salt and pepper"],
    ["For the sauce:", null, "for the sauce"],
  ])("%s", (rawText, quantity, search) => {
    expect(suggestFromRawText(rawText)).toEqual({ quantity, search });
  });

  it("offers a leading number as a count, and never works out a package size", () => {
    // Two cans: the person sees "2" with the recipe's wording above it and can
    // change it. The app does not turn this into 30 oz on its own.
    expect(suggestFromRawText("2 (15 oz) cans black beans, drained")).toEqual({
      quantity: { amount: 2, unit: "each" },
      search: "cans black beans",
    });
  });

  it("offers no amount when the line does not start with one", () => {
    expect(suggestFromRawText("a pinch of saffron").quantity).toBeNull();
    expect(suggestFromRawText("juice of 2 lemons").quantity).toBeNull();
  });
});

describe("the wording of a line typed by hand", () => {
  it("reads the way a recipe would write it", () => {
    expect(composeRawText({ amount: 2, unit: "cup" }, "all-purpose flour", null)).toBe(
      "2 cups all-purpose flour",
    );
    expect(composeRawText({ amount: 3, unit: "each" }, "garlic", "clove")).toBe("3 cloves garlic");
    expect(composeRawText({ amount: 3, unit: "each" }, "egg", "egg")).toBe("3 eggs");
    expect(composeRawText({ amount: 2, unit: "each" }, "yellow onion", "onion")).toBe(
      "2 yellow onions",
    );
    expect(composeRawText({ amount: 1, unit: "each" }, "lemon", null)).toBe("1 lemon");
    expect(composeRawText(null, "salt", null)).toBe("salt");
  });

  it("is composed for a new line", () => {
    expect(rawTextAfterEdit(null, { amount: 2, unit: "each" }, onion)).toBe("2 yellow onions");
    expect(rawTextAfterEdit(null, null, egg)).toBe("egg");
  });

  it("follows later edits, so the wording never disagrees with the amount", () => {
    const typed = line({ rawText: "2 yellow onions", ingredient: onion, amount: 2, unit: "each" });
    expect(rawTextAfterEdit(typed, { amount: 3, unit: "each" }, onion)).toBe("3 yellow onions");
    expect(rawTextAfterEdit(typed, { amount: 3, unit: "each" }, garlic)).toBe("3 cloves garlic");
  });

  it("never rewrites the recipe's own wording", () => {
    const imported = line({ rawText: "2 c. flour, sifted" });
    expect(rawTextAfterEdit(imported, { amount: 3, unit: "cup" }, flour)).toBe(
      "2 c. flour, sifted",
    );
    const unmatched = line({
      rawText: "For the sauce:",
      ingredient: null,
      amount: null,
      unit: null,
    });
    expect(rawTextAfterEdit(unmatched, { amount: 1, unit: "cup" }, flour)).toBe("For the sauce:");
    expect(rawTextAfterEdit(unmatched, null, null)).toBe("For the sauce:");
  });
});

describe("small pieces of text", () => {
  it("counts ingredients", () => {
    expect(ingredientCountText(0)).toBe("No ingredients yet");
    expect(ingredientCountText(1)).toBe("1 ingredient");
    expect(ingredientCountText(12)).toBe("12 ingredients");
  });

  it("names the site a recipe came from", () => {
    expect(sourceHost("https://www.budgetbytes.com/black-bean-soup/")).toBe("budgetbytes.com");
    expect(sourceHost("https://cooking.nytimes.com/recipes/1")).toBe("cooking.nytimes.com");
    expect(sourceHost("not an address")).toBe("the original page");
  });

  it("links only to web addresses", () => {
    expect(webLink("https://example.com/soup")).toBe("https://example.com/soup");
    expect(webLink("javascript:alert(1)")).toBeNull();
    expect(webLink("data:text/html,hi")).toBeNull();
    expect(webLink(null)).toBeNull();
  });
});

describe("building what is saved", () => {
  const form = (overrides: Partial<RecipeForm> = {}): RecipeForm => ({
    title: "  Bean stew ",
    servings: "4",
    notes: "  ",
    sourceUrl: "https://recipes.example/bean-stew",
    imageUrl: null,
    lines: [
      withKey(line()),
      withKey(line({ rawText: "For the sauce:", ingredient: null, amount: null, unit: null })),
    ],
    ...overrides,
  });

  it("makes a body the API accepts", () => {
    const result = toSaveRequest(form());
    expect(result).toEqual({
      ok: true,
      body: {
        title: "Bean stew",
        sourceUrl: "https://recipes.example/bean-stew",
        imageUrl: null,
        servings: 4,
        notes: null,
        ingredients: [
          {
            rawText: "2 cups all-purpose flour",
            ingredientId: flour.id,
            amount: 2,
            unit: "cup",
            preparation: null,
            optional: false,
          },
          {
            rawText: "For the sauce:",
            ingredientId: null,
            amount: null,
            unit: null,
            preparation: null,
            optional: false,
          },
        ],
      },
    });
    expect(result.ok && recipeSaveRequestSchema.safeParse(result.body).success).toBe(true);
  });

  it("allows no servings and reads a fraction", () => {
    expect(toSaveRequest(form({ servings: " " }))).toMatchObject({ body: { servings: null } });
    expect(toSaveRequest(form({ servings: "2 1/2" }))).toMatchObject({ body: { servings: 2.5 } });
  });

  it("asks for a name, and for servings to be a number", () => {
    expect(toSaveRequest(form({ title: " " }))).toEqual({
      ok: false,
      fields: { title: "Give the recipe a name." },
    });
    expect(toSaveRequest(form({ servings: "a few" }))).toMatchObject({
      ok: false,
      fields: { servings: expect.stringContaining("number") },
    });
    expect(toSaveRequest(form({ servings: "0" }))).toMatchObject({ ok: false });
  });

  it("gives each line its own key", () => {
    const keys = [withKey(line()), withKey(line())].map((entry) => entry.key);
    expect(new Set(keys).size).toBe(2);
  });
});
