import {
  needs,
  type Ingredient,
  type NeedRow,
  type NeedsInput,
  type NeedsReport,
} from "@grocery-track/shared";
import { describe, expect, it } from "vitest";
import {
  layoutReport,
  otherItemsToBuy,
  partText,
  planText,
  reportIsEmpty,
  reportSummary,
  rowDetail,
  scaleText,
  sourcesText,
} from "./reportView";

// The rows these tests word and lay out are made by the real calculation, so the
// screen's text is checked against what `needs` actually returns.

function ingredient(
  name: string,
  category: Ingredient["category"],
  defaultDimension: Ingredient["defaultDimension"],
  extra: Partial<Ingredient> = {},
): Ingredient {
  return {
    id: name,
    name,
    category,
    defaultDimension,
    countLabel: null,
    densityGPerMl: null,
    unitWeightG: null,
    assumeOnHand: false,
    ...extra,
  };
}

const CATALOGUE = [
  ingredient("yellow onion", "produce", "count", { countLabel: "onion", unitWeightG: 150 }),
  ingredient("garlic", "produce", "count", { countLabel: "clove", unitWeightG: 5 }),
  ingredient("spinach", "produce", "mass"),
  ingredient("milk", "dairy", "volume", { densityGPerMl: 1.03 }),
  ingredient("egg", "dairy", "count", { countLabel: "egg" }),
  ingredient("chicken breast", "meat", "mass"),
  ingredient("all-purpose flour", "pantry", "mass", { densityGPerMl: 0.53 }),
  ingredient("olive oil", "pantry", "volume"),
  ingredient("peas", "frozen", "mass"),
  ingredient("salt", "pantry", "mass", { assumeOnHand: true }),
];

type Line = NeedsInput["recipes"][number]["lines"][number];
const line = (
  ingredientId: string | null,
  amount: number | null = null,
  unit: Line["unit"] = null,
  extra: Partial<Line> = {},
): Line => ({
  rawText: `${amount ?? ""} ${unit ?? ""} ${ingredientId ?? ""}`.trim(),
  ingredientId,
  amount,
  unit,
  optional: false,
  ...extra,
});

const EXAMPLE: NeedsInput = {
  ingredients: CATALOGUE,
  recipes: [
    {
      recipeId: "soup",
      title: "Soup",
      recipeServings: 4,
      targetServings: 6,
      cooked: false,
      lines: [
        line("yellow onion", 2, "each"),
        line("garlic", 2, "each"),
        line("spinach", 2, "cup"),
        line("milk", 1, "cup"),
        line("peas", 200, "g"),
        line("olive oil"),
        line("salt"),
        line(null, null, null, { rawText: "2 large shallots" }),
        line("egg", 1, "each", { optional: true }),
      ],
    },
    {
      recipeId: "roast",
      title: "Roast",
      recipeServings: null,
      targetServings: null,
      cooked: false,
      lines: [
        line("chicken breast", 1, "lb"),
        line("yellow onion", 1, "each"),
        line("spinach", 100, "g"),
        line("all-purpose flour", 2, "tbsp"),
        line("olive oil", 1, "tbsp"),
      ],
    },
  ],
  extras: [
    { extraId: "e1", ingredientId: "milk", label: null, amount: 1, unit: "quart" },
    { extraId: "e2", ingredientId: null, label: "paper towels", amount: null, unit: null },
  ],
  pantry: [
    { ingredientId: "yellow onion", amount: 1, unit: "each" },
    { ingredientId: "milk", amount: 1, unit: "gallon" },
    { ingredientId: "all-purpose flour", amount: 5, unit: "lb" },
    { ingredientId: "spinach", amount: 150, unit: "g" },
  ],
};

const report = needs(EXAMPLE);
const row = (name: string, from: NeedsReport = report): NeedRow =>
  from.rows.find((candidate) => candidate.ingredient.name === name)!;

/** A report for one recipe line against one pantry amount, for wording a single row. */
function single(recipeLine: Line, pantry: NeedsInput["pantry"] = []): NeedRow {
  return needs({
    ingredients: CATALOGUE,
    recipes: [
      {
        recipeId: "r",
        title: "Soup",
        recipeServings: 4,
        targetServings: null,
        cooked: false,
        lines: [recipeLine],
      },
    ],
    extras: [],
    pantry,
  }).rows[0]!;
}

describe("laying out the report", () => {
  const layout = layoutReport(report);

  it("puts what is to buy under store sections, in the order a shop is walked", () => {
    expect(
      layout.toBuy.map((aisle) => [aisle.name, aisle.rows.map((r) => r.ingredient.name)]),
    ).toEqual([
      ["Produce", ["garlic", "yellow onion"]],
      ["Meat and seafood", ["chicken breast"]],
      ["Dry goods and cans", ["olive oil"]],
      ["Frozen", ["peas"]],
    ]);
  });

  it("keeps check manually, covered and assumed rows apart", () => {
    expect(layout.check.map((r) => r.ingredient.name)).toEqual(["spinach"]);
    expect(layout.covered.map((r) => r.ingredient.name)).toEqual(["all-purpose flour", "milk"]);
    expect(layout.assumed.map((r) => r.ingredient.name)).toEqual(["salt"]);
  });

  it("places every row exactly once", () => {
    const placed = [
      ...layout.toBuy.flatMap((aisle) => aisle.rows),
      ...layout.check,
      ...layout.covered,
      ...layout.assumed,
    ];
    expect(placed).toHaveLength(report.rows.length);
    expect(new Set(placed).size).toBe(report.rows.length);
  });

  it("sums the report up, counting free-text extras as things to buy", () => {
    // Five ingredients and the paper towels; spinach and the unmatched shallots.
    expect(reportSummary(report)).toBe("6 to buy, 2 to check, 2 covered");
    expect(
      reportSummary(needs({ ...EXAMPLE, recipes: [], extras: EXAMPLE.extras.slice(0, 1) })),
    ).toBe("0 to buy, 1 covered");
  });

  it("stops counting a free-text extra once it is ticked off in the shop", () => {
    const ticked = needs({
      ...EXAMPLE,
      cartExtraIds: EXAMPLE.extras
        .filter((extra) => extra.ingredientId === null)
        .map((e) => e.extraId),
    });
    expect(reportSummary(ticked)).toBe("5 to buy, 2 to check, 2 covered");
    expect(otherItemsToBuy(ticked)).toBe(0);
    expect(otherItemsToBuy(report)).toBe(1);
  });

  it("knows an empty report", () => {
    expect(reportIsEmpty(report)).toBe(false);
    expect(reportIsEmpty(needs({ ...EXAMPLE, recipes: [], extras: [] }))).toBe(true);
    // A period with only a free-text extra has something to show.
    expect(reportIsEmpty(needs({ ...EXAMPLE, recipes: [], extras: EXAMPLE.extras.slice(1) }))).toBe(
      false,
    );
  });
});

describe("wording a row", () => {
  it("gives the status, then required against on hand in one unit", () => {
    // 2 × 1.5 for the soup, plus 1 for the roast.
    expect(rowDetail(row("yellow onion"))).toBe("Partly covered: need 4 onions, have 1 onion.");
    expect(rowDetail(row("garlic"))).toBe("Missing: need 3 cloves, have none.");
    // 1.5 cups and a quart, in the gallons the pantry keeps milk in.
    expect(rowDetail(row("milk"))).toBe("Covered: need 0.344 gallons, have 1 gallon.");
  });

  it("says when an ingredient is needed in no stated amount", () => {
    expect(rowDetail(single(line("olive oil")))).toBe(
      "Missing: need some, in no stated amount, have none.",
    );
    expect(
      rowDetail(single(line("olive oil"), [{ ingredientId: "olive oil", amount: 1, unit: "cup" }])),
    ).toBe("Covered: need some, in no stated amount, have 1 cup.");
    // A stated amount and "to taste" together.
    expect(rowDetail(row("olive oil"))).toBe(
      "Missing: need 1 tbsp, plus some to taste, have none.",
    );
  });

  it("gives the pantry as the household keeps it on a check manually row", () => {
    expect(rowDetail(row("spinach"))).toBe("In your pantry: 150 g.");
    expect(rowDetail(single(line("spinach", 1, "cup")))).toBe("Not in your pantry.");
    expect(
      rowDetail(
        single(line("spinach", 1, "cup"), [{ ingredientId: "spinach", amount: 0, unit: "lb" }]),
      ),
    ).toBe("In your pantry: none (marked out).");
  });

  it("says an assumed staple is not compared", () => {
    expect(rowDetail(row("salt"))).toBe("Not compared: need some, in no stated amount.");
  });

  it("names where a need comes from, each source once", () => {
    expect(sourcesText(row("garlic"))).toBe("For Soup");
    expect(sourcesText(row("yellow onion"))).toBe("For Soup and Roast");
    expect(sourcesText(row("milk"))).toBe("For Soup and extras");
    const three = needs({
      ...EXAMPLE,
      extras: [
        { extraId: "e", ingredientId: "yellow onion", label: null, amount: 1, unit: "each" },
      ],
    });
    expect(sourcesText(row("yellow onion", three))).toBe("For Soup, Roast and extras");
  });
});

describe("wording the parts of a check manually row", () => {
  it("states each amount as its recipe did, and why one could not be counted", () => {
    const spinach = row("spinach");
    expect(spinach.parts.map((part) => partText(part, spinach))).toEqual([
      "3 cups for Soup: the app cannot compare cups of spinach with the rest",
      "100 g for Roast",
    ]);
  });

  it("explains an amount that could not be scaled", () => {
    const unscaled = needs({
      ...EXAMPLE,
      recipes: [{ ...EXAMPLE.recipes[1]!, targetServings: 6 }],
      extras: [],
    });
    const chicken = row("chicken breast", unscaled);
    expect(partText(chicken.parts[0]!, chicken)).toBe(
      "1 lb for Roast, as written: the recipe does not say how many it serves, so this is not scaled",
    );
  });

  it("words a count, and an amount that could not be read", () => {
    const eggs = single(line("egg", 200, "g"));
    expect(partText(eggs.parts[0]!, eggs)).toBe(
      "200 g for Soup: the app cannot compare g of egg with the rest",
    );
    const bad = single(line("egg", Number.NaN, "each"));
    expect(partText(bad.parts[0]!, bad)).toBe("An amount for Soup that could not be read");
  });
});

describe("small pieces of text", () => {
  it("says how an unmatched line is scaled", () => {
    expect(report.unmatched.map(scaleText)).toEqual(["× 1.5"]);
    expect(scaleText({ recipeId: "r", title: "R", rawText: "x", scale: 1 })).toBe("");
    expect(scaleText({ recipeId: "r", title: "R", rawText: "x", scale: null })).toBe(
      "servings not known, so not scaled",
    );
  });

  it("says what the report is for", () => {
    expect(planText(3, 2)).toBe("For 3 recipes and 2 extras");
    expect(planText(1, 0)).toBe("For 1 recipe");
    expect(planText(0, 1)).toBe("For 1 extra");
  });
});
