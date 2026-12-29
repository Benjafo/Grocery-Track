import { describe, expect, it } from "vitest";
import type { CartItem } from "./cart";
import type { Ingredient } from "./ingredient";
import { needs, needsPlanSchema, type NeedsPlan } from "./needs";
import { tripReport } from "./trip";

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

const EGG = ingredient("egg", "count", { countLabel: "egg", unitWeightG: 50 });
const FLOUR = ingredient("all-purpose flour", "mass", { densityGPerMl: 0.53 });
const SALT = ingredient("salt", "mass", { assumeOnHand: true });

const PLAN: NeedsPlan = {
  recipes: [
    {
      recipeId: "pancakes",
      title: "Pancakes",
      recipeServings: 4,
      targetServings: 6,
      cooked: false,
      lines: [
        {
          rawText: "2 cups flour",
          ingredientId: FLOUR.id,
          amount: 2,
          unit: "cup",
          optional: false,
        },
        { rawText: "2 eggs", ingredientId: EGG.id, amount: 2, unit: "each", optional: false },
        {
          rawText: "a pinch of salt",
          ingredientId: SALT.id,
          amount: null,
          unit: null,
          optional: false,
        },
        {
          rawText: "1 can tomatoes",
          ingredientId: null,
          amount: null,
          unit: null,
          optional: false,
        },
      ],
    },
  ],
  extras: [
    { extraId: "six-eggs", ingredientId: EGG.id, label: null, amount: 6, unit: "each" },
    { extraId: "towels", ingredientId: null, label: "paper towels", amount: null, unit: null },
    { extraId: "foil", ingredientId: null, label: "foil", amount: null, unit: null },
  ],
  pantry: [{ ingredientId: EGG.id, amount: 4, unit: "each" }],
  ingredients: [EGG, FLOUR, SALT],
};

/** What the API's answer looks like once it has been through JSON, then the schema. */
const overTheWire = (plan: NeedsPlan) => needsPlanSchema.parse(JSON.parse(JSON.stringify(plan)));

const inCart = (extra: Partial<CartItem>): CartItem => ({
  id: "row",
  ingredient: null,
  extraId: null,
  label: null,
  product: null,
  gtin: null,
  packages: 1,
  amount: null,
  unit: null,
  addedBy: null,
  addedAt: "2027-01-04T10:00:00.000Z",
  ...extra,
});

describe("a plan sent to the web app", () => {
  it("arrives exactly as it left", () => {
    expect(overTheWire(PLAN)).toEqual(PLAN);
  });

  it("keeps an amount the API could not read as not-a-number, not as no amount", () => {
    // JSON turns not-a-number into null. Read back as "no amount stated", the egg
    // row would be worked out from the rest and could say "covered" (rule 3).
    const unreadable: NeedsPlan = {
      ...PLAN,
      extras: [
        { extraId: "odd", ingredientId: EGG.id, label: null, amount: Number.NaN, unit: "each" },
      ],
    };
    const arrived = overTheWire(unreadable);
    expect(arrived.extras[0]?.amount).toBeNaN();
    expect(arrived).toEqual(unreadable);

    const eggRow = (plan: NeedsPlan) =>
      needs(plan).rows.find((row) => row.ingredient.id === EGG.id)?.status;
    expect(eggRow(arrived)).toBe("check_manually");
    expect(eggRow(arrived)).toBe(eggRow(unreadable));
  });

  it("gives the same report on the phone as on the server", () => {
    expect(needs(overTheWire(PLAN))).toEqual(needs(PLAN));
  });
});

describe("tripReport", () => {
  const eggs = (report: ReturnType<typeof tripReport>) =>
    report.rows.find((row) => row.ingredient.id === EGG.id);

  it("is the needs report with nothing in the cart", () => {
    expect(tripReport(PLAN, [])).toEqual(needs(PLAN));
  });

  it("counts cart rows against what is left to buy", () => {
    // 2 × 1.5 + 6 = 9 needed, 4 on hand, 5 to buy.
    const report = tripReport(PLAN, [
      inCart({ id: "a", ingredient: EGG, amount: 3, unit: "each" }),
      inCart({ id: "b", ingredient: EGG, amount: 1, unit: "each" }),
    ]);
    expect(eggs(report)?.toBuy).toEqual({ amount: 5, unit: "each" });
    expect(eggs(report)?.inCart).toEqual({ amount: 4, unit: "each" });
    expect(eggs(report)?.remaining).toEqual({ amount: 1, unit: "each" });
    expect(eggs(report)?.outstanding).toBe(true);
    expect(report).toEqual(
      needs({
        ...PLAN,
        cart: [
          { ingredientId: EGG.id, amount: 3, unit: "each" },
          { ingredientId: EGG.id, amount: 1, unit: "each" },
        ],
      }),
    );
  });

  it("ticks free-text extras that are in the cart, and those from a finished trip", () => {
    const report = tripReport(
      PLAN,
      [inCart({ extraId: "towels", label: "paper towels" })],
      ["foil"],
    );
    expect(report.otherItems.map((item) => [item.label, item.inCart])).toEqual([
      ["paper towels", true],
      ["foil", true],
    ]);
    expect(tripReport(PLAN, []).otherItems.every((item) => !item.inCart)).toBe(true);
  });

  it("makes the row check manually when a cart row's amount could not be read", () => {
    // The API sends such a row with no amount and no unit.
    const report = tripReport(PLAN, [inCart({ ingredient: EGG, amount: null, unit: null })]);
    expect(eggs(report)?.status).toBe("check_manually");
    expect(eggs(report)?.remaining).toBeNull();
  });
});
