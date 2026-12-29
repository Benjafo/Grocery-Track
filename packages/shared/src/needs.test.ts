import { describe, expect, it } from "vitest";
import type { Ingredient } from "./ingredient";
import {
  needs,
  needsReportSchema,
  servingsScale,
  type NeedRow,
  type NeedsExtra,
  type NeedsInput,
  type NeedsLine,
  type NeedsPantryItem,
  type NeedsRecipe,
} from "./needs";
import type { Unit } from "./units";

// ---- A small catalogue. The facts are the seed catalogue's, copied here so these
// tests do not move when the seed is corrected. ----

function ingredient(
  name: string,
  defaultDimension: Ingredient["defaultDimension"],
  extra: Partial<Ingredient> = {},
): Ingredient {
  return {
    id: name,
    name,
    category: "pantry",
    defaultDimension,
    countLabel: null,
    densityGPerMl: null,
    unitWeightG: null,
    assumeOnHand: false,
    ...extra,
  };
}

const CATALOGUE = [
  ingredient("all-purpose flour", "mass", { densityGPerMl: 0.53 }),
  ingredient("butter", "mass", { countLabel: "stick", densityGPerMl: 0.96, unitWeightG: 113 }),
  ingredient("egg", "count", { countLabel: "egg", unitWeightG: 50 }),
  ingredient("milk", "volume", { densityGPerMl: 1.03 }),
  ingredient("yellow onion", "count", { countLabel: "onion", unitWeightG: 150 }),
  ingredient("garlic", "count", { countLabel: "clove", unitWeightG: 5 }),
  // Weighed, with no density: cups of spinach cannot be compared.
  ingredient("spinach", "mass"),
  // Counted, with no unit weight: a weight of basil cannot be compared.
  ingredient("basil", "count", { countLabel: "bunch" }),
  ingredient("olive oil", "volume", { densityGPerMl: 0.91 }),
  ingredient("white rice", "mass", { densityGPerMl: 0.78 }),
  ingredient("chicken breast", "mass", { countLabel: "breast", unitWeightG: 225 }),
  ingredient("parmesan cheese", "mass", { densityGPerMl: 0.42 }),
  ingredient("salt", "mass", { assumeOnHand: true }),
  ingredient("water", "volume", { assumeOnHand: true, densityGPerMl: 1 }),
];

// ---- Short ways to write the inputs ----

/** A recipe line: `line("all-purpose flour", 2, "cup")`, or `line("salt")` for "to taste". */
function line(
  ingredientId: string | null,
  amount: number | null = null,
  unit: Unit | null = null,
  extra: Partial<NeedsLine> = {},
): NeedsLine {
  return {
    rawText: [amount, unit, ingredientId].filter((part) => part !== null).join(" "),
    ingredientId,
    amount,
    unit,
    optional: false,
    ...extra,
  };
}

function recipe(title: string, lines: NeedsLine[], extra: Partial<NeedsRecipe> = {}): NeedsRecipe {
  return {
    recipeId: title,
    title,
    recipeServings: 4,
    targetServings: null,
    cooked: false,
    lines,
    ...extra,
  };
}

const has = (ingredientId: string, amount: number, unit: Unit): NeedsPantryItem => ({
  ingredientId,
  amount,
  unit,
});

function extra(
  ingredientId: string | null,
  amount: number | null = null,
  unit: Unit | null = null,
  label: string | null = null,
): NeedsExtra {
  return { extraId: `extra:${ingredientId ?? label}`, ingredientId, label, amount, unit };
}

function report(input: Partial<NeedsInput>, options?: Parameters<typeof needs>[1]) {
  const result = needs(
    { recipes: [], extras: [], pantry: [], ingredients: CATALOGUE, ...input },
    options,
  );
  // Whatever comes out must be something the API can send and the web app accept.
  expect(needsReportSchema.safeParse(result).success).toBe(true);
  return result;
}

/** The one row for an ingredient. */
function rowFor(input: Partial<NeedsInput>, name: string): NeedRow {
  const rows = report(input).rows.filter((row) => row.ingredient.name === name);
  expect(rows).toHaveLength(1);
  return rows[0]!;
}

/** A row's figures, compactly: [status, required, on hand, to buy]. */
function figures(row: NeedRow) {
  const text = (quantity: NeedRow["required"]) =>
    quantity === null ? null : `${quantity.amount} ${quantity.unit}`;
  return [row.status, text(row.required), text(row.onHand), text(row.toBuy)];
}

describe("servingsScale", () => {
  it("is target servings over the servings the recipe makes", () => {
    expect(servingsScale(6, 4)).toBe(1.5);
    expect(servingsScale(2, 4)).toBe(0.5);
    expect(servingsScale(4, 4)).toBe(1);
  });

  it("is 1, as written, when the period sets no target", () => {
    expect(servingsScale(null, 4)).toBe(1);
    expect(servingsScale(null, null)).toBe(1);
  });

  it("is unknown when a target is set but the recipe does not say how many it makes", () => {
    expect(servingsScale(6, null)).toBeNull();
    expect(servingsScale(6, 0)).toBeNull();
    expect(servingsScale(0, 4)).toBeNull();
    expect(servingsScale(-2, 4)).toBeNull();
    expect(servingsScale(Number.NaN, 4)).toBeNull();
  });
});

describe("M5 acceptance: three recipes against a known pantry, worked by hand", () => {
  // The same example is in docs/ROADMAP.md (M5) with the arithmetic written out.
  const input: Partial<NeedsInput> = {
    recipes: [
      // Serves 4, planned for 6: every amount × 1.5.
      recipe(
        "Pancakes",
        [
          line("all-purpose flour", 2, "cup"),
          line("egg", 2, "each"),
          line("milk", 1.5, "cup"),
          line("butter", 2, "tbsp"),
          line("salt"),
        ],
        { recipeServings: 4, targetServings: 6 },
      ),
      // Serves 2, planned for 2: as written.
      recipe(
        "Spinach rice",
        [
          line("white rice", 1, "cup"),
          line("spinach", 2, "cup"),
          line("yellow onion", 1, "each"),
          line("garlic", 2, "each"),
          line("olive oil", 1, "tbsp"),
          line("salt"),
          line("parmesan cheese", 2, "tbsp", { optional: true }),
        ],
        { recipeServings: 2, targetServings: 2 },
      ),
      // Serves 4, planned for 2: every amount × 0.5.
      recipe(
        "Tomato chicken",
        [
          line("chicken breast", 1, "lb"),
          line("yellow onion", 1, "each"),
          line("garlic", 4, "each"),
          line("spinach", 200, "g"),
          line("olive oil", 2, "tbsp"),
          line("all-purpose flour", 100, "g"),
          line(null, null, null, { rawText: "1 (28 oz) can crushed tomatoes" }),
        ],
        { recipeServings: 4, targetServings: 2 },
      ),
    ],
    extras: [extra("egg", 6, "each"), extra(null, null, null, "paper towels")],
    pantry: [
      has("all-purpose flour", 0.5, "lb"),
      has("egg", 4, "each"),
      has("milk", 1, "gallon"),
      has("butter", 1, "each"),
      has("yellow onion", 1, "each"),
      has("spinach", 150, "g"),
      has("olive oil", 1, "cup"),
    ],
  };

  it("matches the hand calculation exactly, row by row", () => {
    const result = report(input);
    expect(
      Object.fromEntries(result.rows.map((row) => [row.ingredient.name, figures(row)])),
    ).toEqual({
      // 3 cups × 236.5882365 ml × 0.53 g/ml = 376.175 g, plus 50 g = 426.175 g
      // = 0.940 lb. The pantry has 0.5 lb.
      "all-purpose flour": ["partly_covered", "0.94 lb", "0.5 lb", "0.44 lb"],
      // 3 tbsp × 14.78676 ml × 0.96 g/ml = 42.586 g ÷ 113 g = 0.377 sticks.
      butter: ["covered", "0.377 each", "1 each", "0 each"],
      // 1 lb × 0.5, and none in the pantry.
      "chicken breast": ["missing", "0.5 lb", "0 lb", "0.5 lb"],
      // 2 × 1.5 = 3 for pancakes, plus the 6 extra; 4 on hand.
      egg: ["partly_covered", "9 each", "4 each", "5 each"],
      // 2 cloves, plus 4 × 0.5.
      garlic: ["missing", "4 each", "0 each", "4 each"],
      // 2.25 cups would read as 0.14 gallons, so the row is in cups: 1 gallon is 16.
      milk: ["covered", "2.25 cup", "16 cup", "0 cup"],
      // 1 tbsp plus 2 × 0.5 tbsp; a cup is 16 tbsp.
      "olive oil": ["covered", "2 tbsp", "16 tbsp", "0 tbsp"],
      // Never bought every week, and the pantry does not track it.
      salt: ["assumed_on_hand", null, null, null],
      // 2 cups cannot be compared with 150 g: only the 100 g could be counted.
      spinach: ["check_manually", "100 g", "150 g", null],
      "white rice": ["missing", "1 cup", "0 cup", "1 cup"],
      // 1 onion, plus 1 × 0.5; 1 on hand.
      "yellow onion": ["partly_covered", "1.5 each", "1 each", "0.5 each"],
    });
  });

  it("lands spinach in check manually, with both amounts as the recipes stated them", () => {
    const spinach = rowFor(input, "spinach");
    expect(spinach.status).toBe("check_manually");
    expect(spinach.parts.map((part) => [part.quantity, part.problem])).toEqual([
      [{ amount: 2, unit: "cup" }, "missing_density"],
      [{ amount: 100, unit: "g" }, null],
    ]);
    expect(spinach.pantry).toEqual({ amount: 150, unit: "g" });
    expect(spinach.toBuy).toBeNull();
  });

  it("lists apart what it could not count, and drops nothing", () => {
    const result = report(input);
    expect(result.unmatched).toEqual([
      {
        recipeId: "Tomato chicken",
        title: "Tomato chicken",
        rawText: "1 (28 oz) can crushed tomatoes",
        scale: 0.5,
      },
    ]);
    expect(result.optionalSkipped).toEqual([
      { recipeId: "Spinach rice", title: "Spinach rice", rawText: "2 tbsp parmesan cheese" },
    ]);
    expect(result.otherItems).toEqual([
      { extraId: "extra:paper towels", label: "paper towels", inCart: false },
    ]);
    // 19 lines and 2 extras went in: 18 parts, 1 unmatched, 1 optional, 1 other.
    expect(result.rows.flatMap((row) => row.parts)).toHaveLength(18);
  });
});

describe("required amounts", () => {
  it("adds amounts in different units of the same dimension", () => {
    const row = rowFor(
      {
        recipes: [
          recipe("A", [line("white rice", 500, "g")]),
          recipe("B", [line("white rice", 1, "lb")]),
        ],
      },
      "white rice",
    );
    // 500 g + 453.592 g.
    expect(figures(row)).toEqual(["missing", "953.592 g", "0 g", "953.592 g"]);
  });

  it("adds a volume to a weight when the ingredient has a density", () => {
    const row = rowFor(
      {
        recipes: [
          recipe("A", [line("all-purpose flour", 250, "g"), line("all-purpose flour", 1, "cup")]),
        ],
      },
      "all-purpose flour",
    );
    // 1 cup of flour is 236.5882365 × 0.53 = 125.392 g.
    expect(figures(row)).toEqual(["missing", "375.392 g", "0 g", "375.392 g"]);
  });

  it("adds a count to a weight when the ingredient has a unit weight", () => {
    const row = rowFor(
      {
        recipes: [recipe("A", [line("yellow onion", 2, "each"), line("yellow onion", 300, "g")])],
      },
      "yellow onion",
    );
    expect(figures(row)).toEqual(["missing", "4 each", "0 each", "4 each"]);
  });

  it("scales by target servings over recipe servings", () => {
    const flour = (targetServings: number | null) =>
      rowFor(
        {
          recipes: [
            recipe("A", [line("all-purpose flour", 300, "g")], {
              recipeServings: 4,
              targetServings,
            }),
          ],
        },
        "all-purpose flour",
      ).required;

    expect(flour(null)).toEqual({ amount: 300, unit: "g" });
    expect(flour(4)).toEqual({ amount: 300, unit: "g" });
    expect(flour(8)).toEqual({ amount: 600, unit: "g" });
    expect(flour(1)).toEqual({ amount: 75, unit: "g" });
    expect(flour(3)).toEqual({ amount: 225, unit: "g" });
  });

  it("gives each part its own scaled amount, in the unit the recipe used", () => {
    const row = rowFor(
      {
        recipes: [
          recipe("Doubled", [line("milk", 1.5, "cup")], { recipeServings: 2, targetServings: 4 }),
          recipe("As written", [line("milk", 100, "ml")]),
        ],
      },
      "milk",
    );
    expect(row.parts).toEqual([
      {
        source: { kind: "recipe", recipeId: "Doubled", title: "Doubled", rawText: "1.5 cup milk" },
        quantity: { amount: 3, unit: "cup" },
        problem: null,
      },
      {
        source: {
          kind: "recipe",
          recipeId: "As written",
          title: "As written",
          rawText: "100 ml milk",
        },
        quantity: { amount: 100, unit: "ml" },
        problem: null,
      },
    ]);
  });

  it("does not let floating point turn an exact match into a shortfall", () => {
    // 0.1 + 0.2 is not 0.3 in binary; three 0.1 kg lines must still equal 300 g.
    const row = rowFor(
      {
        recipes: [
          recipe("A", [
            line("white rice", 0.1, "kg"),
            line("white rice", 0.1, "kg"),
            line("white rice", 0.1, "kg"),
          ]),
        ],
        pantry: [has("white rice", 300, "g")],
      },
      "white rice",
    );
    expect(figures(row)).toEqual(["covered", "300 g", "300 g", "0 g"]);
  });

  it("makes one row per ingredient, ordered by name", () => {
    const result = report({
      recipes: [
        recipe("A", [line("milk", 1, "cup"), line("egg", 1, "each")]),
        recipe("B", [line("egg", 2, "each"), line("butter", 1, "tbsp")]),
      ],
      extras: [extra("egg", 1, "each")],
    });
    expect(result.rows.map((row) => row.ingredient.name)).toEqual(["butter", "egg", "milk"]);
    expect(result.rows[1]?.required).toEqual({ amount: 4, unit: "each" });
  });

  it("leaves out what is in the pantry but not needed", () => {
    const result = report({
      recipes: [recipe("A", [line("egg", 1, "each")])],
      pantry: [has("milk", 1, "gallon"), has("egg", 12, "each")],
    });
    expect(result.rows.map((row) => row.ingredient.name)).toEqual(["egg"]);
  });

  it("leaves out a recipe that has been cooked", () => {
    const result = report({
      recipes: [
        recipe("Cooked", [line("egg", 6, "each"), line(null)], { cooked: true }),
        recipe("Still to cook", [line("egg", 2, "each")]),
      ],
    });
    expect(result.rows.map((row) => row.required)).toEqual([{ amount: 2, unit: "each" }]);
    expect(result.unmatched).toEqual([]);
  });

  it("is empty for an empty period", () => {
    expect(report({ pantry: [has("egg", 12, "each")] })).toEqual({
      rows: [],
      unmatched: [],
      otherItems: [],
      optionalSkipped: [],
    });
  });
});

describe("status: covered, partly covered, missing", () => {
  const eggs = (onHand: number | null) =>
    figures(
      rowFor(
        {
          recipes: [recipe("A", [line("egg", 6, "each")])],
          pantry: onHand === null ? [] : [has("egg", onHand, "each")],
        },
        "egg",
      ),
    );

  it("is missing when the pantry has no row, or a row at zero", () => {
    expect(eggs(null)).toEqual(["missing", "6 each", "0 each", "6 each"]);
    expect(eggs(0)).toEqual(["missing", "6 each", "0 each", "6 each"]);
  });

  it("is partly covered when the pantry has some but not enough", () => {
    expect(eggs(1)).toEqual(["partly_covered", "6 each", "1 each", "5 each"]);
    expect(eggs(5.5)).toEqual(["partly_covered", "6 each", "5.5 each", "0.5 each"]);
  });

  it("is covered when the pantry has exactly enough, or more", () => {
    expect(eggs(6)).toEqual(["covered", "6 each", "6 each", "0 each"]);
    expect(eggs(12)).toEqual(["covered", "6 each", "12 each", "0 each"]);
  });

  it("compares across dimensions: sticks of butter against tablespoons", () => {
    const butter = (tbsp: number) =>
      figures(
        rowFor(
          {
            recipes: [recipe("A", [line("butter", tbsp, "tbsp")])],
            pantry: [has("butter", 1, "each")],
          },
          "butter",
        ),
      );
    // A stick is 113 g; a tablespoon of butter is 14.78676 ml × 0.96 = 14.195 g.
    expect(butter(4)).toEqual(["covered", "0.502 each", "1 each", "0 each"]);
    expect(butter(8)).toEqual(["partly_covered", "1.005 each", "1 each", "0.005 each"]);
    expect(butter(12)).toEqual(["partly_covered", "1.507 each", "1 each", "0.507 each"]);
  });

  it("to buy is never below zero", () => {
    const row = rowFor(
      { recipes: [recipe("A", [line("milk", 1, "cup")])], pantry: [has("milk", 1, "quart")] },
      "milk",
    );
    expect(row.toBuy).toEqual({ amount: 0, unit: "quart" });
  });
});

describe("amounts with no stated quantity (rule 5 of the data model)", () => {
  const oil = (pantry: NeedsPantryItem[]) =>
    rowFor({ recipes: [recipe("A", [line("olive oil")])], pantry }, "olive oil");

  it("is needed when the pantry has none, with no number to buy", () => {
    const row = oil([]);
    expect(figures(row)).toEqual(["missing", null, "0 ml", null]);
    expect(row.unquantified).toBe(true);
    expect(row.parts[0]).toMatchObject({ quantity: null, problem: null });
  });

  it("is needed when the pantry row is at zero", () => {
    expect(oil([has("olive oil", 0, "cup")]).status).toBe("missing");
  });

  it("is covered by any amount in the pantry", () => {
    expect(figures(oil([has("olive oil", 2, "tbsp")]))).toEqual(["covered", null, "2 tbsp", null]);
  });

  it("is compared by its stated amounts when other lines give one", () => {
    const row = rowFor(
      {
        recipes: [recipe("A", [line("olive oil"), line("olive oil", 2, "tbsp")])],
        pantry: [has("olive oil", 1, "tbsp")],
      },
      "olive oil",
    );
    expect(figures(row)).toEqual(["partly_covered", "2 tbsp", "1 tbsp", "1 tbsp"]);
    expect(row.unquantified).toBe(true);
  });

  it("applies to an extra with no amount", () => {
    const row = rowFor({ extras: [extra("milk")] }, "milk");
    expect(row.status).toBe("missing");
    expect(row.parts).toEqual([
      { source: { kind: "extra", extraId: "extra:milk" }, quantity: null, problem: null },
    ]);
  });
});

describe("check manually: an amount that cannot be compared is never guessed or dropped", () => {
  it("a volume of something weighed with no density", () => {
    const row = rowFor(
      { recipes: [recipe("A", [line("spinach", 2, "cup")])], pantry: [has("spinach", 500, "g")] },
      "spinach",
    );
    expect(figures(row)).toEqual(["check_manually", null, "500 g", null]);
    expect(row.parts[0]).toMatchObject({
      quantity: { amount: 2, unit: "cup" },
      problem: "missing_density",
    });
  });

  it("a weight of something counted with no unit weight", () => {
    const row = rowFor({ recipes: [recipe("A", [line("basil", 30, "g")])] }, "basil");
    expect(row.status).toBe("check_manually");
    expect(row.parts[0]?.problem).toBe("missing_unit_weight");
    expect(row.required).toBeNull();
    expect(row.toBuy).toBeNull();
  });

  it("stays check manually however much the pantry has", () => {
    const row = rowFor(
      { recipes: [recipe("A", [line("spinach", 1, "cup")])], pantry: [has("spinach", 50, "kg")] },
      "spinach",
    );
    expect(row.status).toBe("check_manually");
  });

  it("keeps the total of the parts that could be counted, and scales the one that could not", () => {
    const row = rowFor(
      {
        recipes: [
          recipe("A", [line("spinach", 1, "cup"), line("spinach", 100, "g")], {
            recipeServings: 2,
            targetServings: 6,
          }),
          recipe("B", [line("spinach", 0.5, "lb")]),
        ],
      },
      "spinach",
    );
    expect(row.status).toBe("check_manually");
    // 100 g × 3, plus half a pound (226.796 g).
    expect(row.required).toEqual({ amount: 526.796, unit: "g" });
    expect(row.parts.map((part) => part.quantity)).toEqual([
      { amount: 3, unit: "cup" },
      { amount: 300, unit: "g" },
      { amount: 0.5, unit: "lb" },
    ]);
  });

  it("a pantry amount that can no longer be converted", () => {
    // The pantry refuses such a unit on entry; this is a fact corrected afterwards.
    const row = rowFor(
      { recipes: [recipe("A", [line("spinach", 200, "g")])], pantry: [has("spinach", 4, "cup")] },
      "spinach",
    );
    expect(figures(row)).toEqual(["check_manually", "200 g", null, null]);
    expect(row.pantry).toEqual({ amount: 4, unit: "cup" });
  });

  it("servings set for a recipe that does not say how many it makes", () => {
    const result = report({
      recipes: [
        recipe("A", [line("egg", 2, "each"), line("salt"), line(null, 1, "cup")], {
          recipeServings: null,
          targetServings: 6,
        }),
      ],
    });
    const egg = result.rows.find((row) => row.ingredient.name === "egg")!;
    expect(egg.status).toBe("check_manually");
    // The amount as written: there is nothing to scale it by.
    expect(egg.parts[0]).toMatchObject({
      quantity: { amount: 2, unit: "each" },
      problem: "unknown_servings",
    });
    expect(egg.required).toBeNull();
    expect(result.unmatched[0]?.scale).toBeNull();
    // "To taste" needs no scaling.
    expect(result.rows.find((row) => row.ingredient.name === "salt")?.status).toBe(
      "assumed_on_hand",
    );
  });

  it("an amount that is not a usable number", () => {
    for (const amount of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const row = rowFor({ recipes: [recipe("A", [line("egg", amount, "each")])] }, "egg");
      expect(row.status).toBe("check_manually");
      expect(row.parts[0]).toEqual({
        source: expect.objectContaining({ kind: "recipe" }),
        quantity: null,
        problem: "invalid_amount",
      });
    }
  });
});

describe("assumed on hand", () => {
  it("is a staple the pantry does not track, whatever amount is asked for", () => {
    const result = report({
      recipes: [recipe("A", [line("salt", 1, "tsp"), line("water", 2, "cup"), line("salt")])],
    });
    expect(result.rows.map((row) => [row.ingredient.name, ...figures(row)])).toEqual([
      // A teaspoon of salt cannot be weighed (no density), so there is no total.
      ["salt", "assumed_on_hand", null, null, null],
      ["water", "assumed_on_hand", "2 cup", null, null],
    ]);
    expect(result.rows[0]?.parts.map((part) => part.problem)).toEqual(["missing_density", null]);
  });

  it("is compared like anything else once the pantry tracks it", () => {
    const water = (pantry: NeedsPantryItem[]) =>
      figures(rowFor({ recipes: [recipe("A", [line("water", 2, "cup")])], pantry }, "water"));

    expect(water([has("water", 1, "cup")])).toEqual(["partly_covered", "2 cup", "1 cup", "1 cup"]);
    expect(water([has("water", 1, "gallon")])).toEqual(["covered", "2 cup", "16 cup", "0 cup"]);
    // "Out" in the pantry is the household saying it has none.
    expect(water([has("water", 0, "cup")])).toEqual(["missing", "2 cup", "0 cup", "2 cup"]);
  });

  it("a tracked staple whose amount cannot be compared is check manually", () => {
    const row = rowFor(
      { recipes: [recipe("A", [line("salt", 1, "tsp")])], pantry: [has("salt", 500, "g")] },
      "salt",
    );
    expect(row.status).toBe("check_manually");
  });
});

describe("optional lines", () => {
  const input: Partial<NeedsInput> = {
    recipes: [
      recipe("A", [
        line("egg", 2, "each"),
        line("egg", 1, "each", { optional: true, rawText: "1 egg, for glazing (optional)" }),
        line("basil", 1, "each", { optional: true }),
        line(null, null, null, { optional: true, rawText: "sprinkles, if you like" }),
      ]),
    ],
  };

  it("are left out of the totals by default, and listed", () => {
    const result = report(input);
    expect(result.rows.map((row) => [row.ingredient.name, row.required?.amount])).toEqual([
      ["egg", 2],
    ]);
    expect(result.optionalSkipped.map((skipped) => skipped.rawText)).toEqual([
      "1 egg, for glazing (optional)",
      "1 each basil",
      "sprinkles, if you like",
    ]);
    expect(result.unmatched).toEqual([]);
  });

  it("are counted when asked for", () => {
    const result = report(input, { includeOptional: true });
    expect(result.rows.map((row) => [row.ingredient.name, row.required?.amount])).toEqual([
      ["basil", 1],
      ["egg", 3],
    ]);
    expect(result.optionalSkipped).toEqual([]);
    expect(result.unmatched.map((unmatched) => unmatched.rawText)).toEqual([
      "sprinkles, if you like",
    ]);
  });
});

describe("lines and extras that are not a catalogue ingredient", () => {
  it("lists a line with no ingredient, with what its amount is multiplied by", () => {
    const result = report({
      recipes: [
        recipe("A", [line(null, null, null, { rawText: "2 large shallots" })], {
          recipeServings: 2,
          targetServings: 5,
        }),
        recipe("B", [line(null, 3, "cup", { rawText: "3 cups mystery broth" })]),
      ],
    });
    expect(result.rows).toEqual([]);
    expect(result.unmatched).toEqual([
      { recipeId: "A", title: "A", rawText: "2 large shallots", scale: 2.5 },
      { recipeId: "B", title: "B", rawText: "3 cups mystery broth", scale: 1 },
    ]);
  });

  it("treats a line whose ingredient is not in the catalogue given as unmatched", () => {
    const result = report({ recipes: [recipe("A", [line("no such ingredient", 1, "each")])] });
    expect(result.rows).toEqual([]);
    expect(result.unmatched).toHaveLength(1);
  });

  it("lists a free-text extra as an item to buy", () => {
    const result = report({
      extras: [extra(null, null, null, "paper towels"), extra("milk", 1, "gallon")],
    });
    expect(result.otherItems).toEqual([
      { extraId: "extra:paper towels", label: "paper towels", inCart: false },
    ]);
    expect(result.rows.map((row) => [row.ingredient.name, ...figures(row)])).toEqual([
      ["milk", "missing", "1 gallon", "0 gallon", "1 gallon"],
    ]);
    expect(result.rows[0]?.parts[0]?.source).toEqual({ kind: "extra", extraId: "extra:milk" });
  });

  it("adds an extra to what the recipes need", () => {
    const row = rowFor(
      {
        recipes: [recipe("A", [line("milk", 2, "cup")])],
        extras: [extra("milk", 1, "quart")],
        pantry: [has("milk", 1, "pint")],
      },
      "milk",
    );
    // 2 cups + 4 cups = 3 pints; 1 pint on hand.
    expect(figures(row)).toEqual(["partly_covered", "3 pint", "1 pint", "2 pint"]);
  });
});

describe("the unit a row is shown in", () => {
  it("is the unit the household keeps the ingredient in", () => {
    const row = rowFor(
      {
        recipes: [recipe("A", [line("all-purpose flour", 2, "cup")])],
        pantry: [has("all-purpose flour", 2, "kg")],
      },
      "all-purpose flour",
    );
    // 2 cups × 236.5882365 × 0.53 = 250.784 g.
    expect(figures(row)).toEqual(["covered", "0.251 kg", "2 kg", "0 kg"]);
  });

  it("shows the pantry amount unchanged when the row is in the pantry's unit", () => {
    const row = rowFor(
      {
        recipes: [recipe("A", [line("all-purpose flour", 1000, "g")])],
        pantry: [has("all-purpose flour", 1.375, "lb")],
      },
      "all-purpose flour",
    );
    expect(row.onHand).toEqual({ amount: 1.375, unit: "lb" });
    expect(row.pantry).toEqual({ amount: 1.375, unit: "lb" });
  });

  it("is the recipes' unit when the need would be a sliver of the pantry's", () => {
    const row = rowFor(
      { recipes: [recipe("A", [line("milk", 3, "tbsp")])], pantry: [has("milk", 1, "gallon")] },
      "milk",
    );
    expect(figures(row)).toEqual(["covered", "3 tbsp", "256 tbsp", "0 tbsp"]);
  });

  it("is the unit most of the recipes use when the pantry has none", () => {
    const row = rowFor(
      {
        recipes: [
          recipe("A", [line("milk", 250, "ml")]),
          recipe("B", [line("milk", 1, "cup"), line("milk", 0.5, "cup")]),
        ],
      },
      "milk",
    );
    expect(row.required).toEqual({ amount: 2.557, unit: "cup" });
  });

  it("is the smallest unit on offer when the need is a sliver of all of them", () => {
    const row = rowFor(
      { recipes: [recipe("A", [line("white rice", 0.0001, "kg")])] },
      "white rice",
    );
    expect(row.required).toEqual({ amount: 0.1, unit: "g" });
  });

  it("is the pantry's unit when nothing states an amount", () => {
    const row = rowFor(
      { recipes: [recipe("A", [line("butter")])], pantry: [has("butter", 2, "each")] },
      "butter",
    );
    expect(row.onHand).toEqual({ amount: 2, unit: "each" });
  });

  it("gives required, on hand and to buy in one unit, so the row adds up", () => {
    const result = report({
      recipes: [
        recipe("A", [
          line("all-purpose flour", 3, "cup"),
          line("butter", 10, "tbsp"),
          line("milk", 700, "ml"),
          line("yellow onion", 1, "lb"),
        ]),
      ],
      pantry: [
        has("all-purpose flour", 100, "g"),
        has("butter", 1, "each"),
        has("milk", 1, "cup"),
        has("yellow onion", 2, "each"),
      ],
    });
    for (const row of result.rows) {
      expect(row.status, row.ingredient.name).toBe("partly_covered");
      expect(new Set([row.required!.unit, row.onHand!.unit, row.toBuy!.unit]).size).toBe(1);
      expect(row.toBuy!.amount).toBeCloseTo(row.required!.amount - row.onHand!.amount, 10);
    }
  });
});

describe("the cart", () => {
  const inCart = (ingredientId: string, amount: number, unit: Unit) => ({
    ingredientId,
    amount,
    unit,
  });
  /** [in cart, remaining, outstanding], compactly. */
  const trip = (row: NeedRow) => {
    const text = (quantity: NeedRow["inCart"]) =>
      quantity === null ? null : `${quantity.amount} ${quantity.unit}`;
    return [text(row.inCart), text(row.remaining), row.outstanding];
  };
  const pancakes = recipe("Pancakes", [
    line("all-purpose flour", 2, "cup"),
    line("egg", 6, "each"),
    line("milk", 3, "cup"),
  ]);

  it("is empty unless given: everything to buy is still outstanding", () => {
    const row = rowFor({ recipes: [pancakes], pantry: [has("egg", 2, "each")] }, "egg");
    expect(figures(row)).toEqual(["partly_covered", "6 each", "2 each", "4 each"]);
    expect(trip(row)).toEqual(["0 each", "4 each", true]);
  });

  it("takes what is in the cart off what is left to buy, without changing to buy", () => {
    const input = {
      recipes: [pancakes],
      pantry: [has("egg", 2, "each")],
      cart: [inCart("egg", 3, "each")],
    };
    const row = rowFor(input, "egg");
    expect(figures(row)).toEqual(["partly_covered", "6 each", "2 each", "4 each"]);
    expect(trip(row)).toEqual(["3 each", "1 each", true]);
  });

  it("adds up several cart rows for one ingredient", () => {
    const row = rowFor(
      { recipes: [pancakes], cart: [inCart("egg", 2, "each"), inCart("egg", 4, "each")] },
      "egg",
    );
    expect(trip(row)).toEqual(["6 each", "0 each", false]);
  });

  it("stops at nothing left when the cart holds more than is needed", () => {
    const row = rowFor({ recipes: [pancakes], cart: [inCart("egg", 12, "each")] }, "egg");
    expect(trip(row)).toEqual(["12 each", "0 each", false]);
    expect(row.status).toBe("missing");
  });

  it("converts a cart amount to the row's unit", () => {
    // 3 cups of milk needed; a quart is 4 cups.
    const milk = rowFor({ recipes: [pancakes], cart: [inCart("milk", 1, "quart")] }, "milk");
    expect(trip(milk)).toEqual(["4 cup", "0 cup", false]);
    // 2 cups of flour is 250.78 g; a 200 g bag leaves 50.78 g, shown in cups.
    const flour = rowFor(
      { recipes: [pancakes], cart: [inCart("all-purpose flour", 200, "g")] },
      "all-purpose flour",
    );
    expect(trip(flour)).toEqual(["1.595 cup", "0.405 cup", true]);
  });

  it("leaves a covered row alone, and shows what was bought anyway", () => {
    const row = rowFor(
      {
        recipes: [pancakes],
        pantry: [has("egg", 12, "each")],
        cart: [inCart("egg", 6, "each")],
      },
      "egg",
    );
    expect(row.status).toBe("covered");
    expect(trip(row)).toEqual(["6 each", "0 each", false]);
  });

  it("counts any amount in the cart as enough when no amount was stated", () => {
    const toTaste = recipe("Soup", [line("olive oil")]);
    const before = rowFor({ recipes: [toTaste] }, "olive oil");
    expect([before.status, before.toBuy, before.remaining, before.outstanding]).toEqual([
      "missing",
      null,
      null,
      true,
    ]);
    const after = rowFor(
      { recipes: [toTaste], cart: [inCart("olive oil", 500, "ml")] },
      "olive oil",
    );
    expect(after.status).toBe("missing");
    expect(after.outstanding).toBe(false);
    // With no recipe or pantry unit to go by, it is shown as it was bought.
    expect(after.inCart).toEqual({ amount: 500, unit: "ml" });
  });

  it("keeps a check manually row outstanding, whatever is in the cart", () => {
    const row = rowFor(
      {
        recipes: [recipe("Salad", [line("spinach", 2, "cup")])],
        cart: [inCart("spinach", 300, "g")],
      },
      "spinach",
    );
    expect(row.status).toBe("check_manually");
    expect(row.inCart).toEqual({ amount: 300, unit: "g" });
    expect([row.remaining, row.outstanding]).toEqual([null, true]);
  });

  it("makes the row check manually when a cart amount cannot be converted", () => {
    // Nothing accepts such an amount today; a corrected catalogue fact could leave one.
    const row = rowFor(
      {
        recipes: [recipe("Salad", [line("spinach", 200, "g")])],
        cart: [inCart("spinach", 2, "cup")],
      },
      "spinach",
    );
    expect(row.status).toBe("check_manually");
    expect([row.inCart, row.toBuy, row.remaining, row.outstanding]).toEqual([
      null,
      null,
      null,
      true,
    ]);
  });

  it("never counts an assumed staple as outstanding", () => {
    const row = rowFor({ recipes: [recipe("Soup", [line("salt", 1, "tsp")])] }, "salt");
    expect([row.status, row.outstanding]).toEqual(["assumed_on_hand", false]);
  });

  it("ignores something in the cart that nothing planned asks for", () => {
    const result = report({ recipes: [pancakes], cart: [inCart("basil", 1, "each")] });
    expect(result.rows.map((row) => row.ingredient.name)).toEqual([
      "all-purpose flour",
      "egg",
      "milk",
    ]);
  });

  it("marks the free-text extras that have been ticked off", () => {
    const result = report({
      extras: [extra(null, null, null, "paper towels"), extra(null, null, null, "foil")],
      cartExtraIds: ["extra:foil"],
    });
    expect(result.otherItems.map((item) => [item.label, item.inCart])).toEqual([
      ["paper towels", false],
      ["foil", true],
    ]);
  });
});
