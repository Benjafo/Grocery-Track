import {
  cartAddRequestSchema,
  cartItemSchema,
  needs,
  type CartItem,
  type Ingredient,
  type NeedsInput,
  type ProductLookup,
} from "@grocery-track/shared";
import { describe, expect, it } from "vitest";
import {
  addedText,
  amountStart,
  cartItemDetail,
  connectionText,
  cookedText,
  cookAskText,
  extraChange,
  finishBlocker,
  finishButtonText,
  finishText,
  layoutTrip,
  leftToGet,
  lookupNote,
  lookupTitle,
  ingredientChange,
  notUsedText,
  scanChange,
  severalShoppers,
  tripRowDetail,
  tripSummary,
  unresolvedTitle,
} from "./shoppingView";

// The rows these tests lay out and word are made by the real calculation, so the
// screen is checked against what `needs` actually returns.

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

const EGG = ingredient("egg", "dairy", "count", { countLabel: "egg" });
const MILK = ingredient("milk", "dairy", "volume", { densityGPerMl: 1.03 });
const SPINACH = ingredient("spinach", "produce", "mass");
const FLOUR = ingredient("all-purpose flour", "pantry", "mass", { densityGPerMl: 0.53 });
const OIL = ingredient("olive oil", "pantry", "volume");
const CATALOGUE = [EGG, MILK, SPINACH, FLOUR, OIL];

type Line = NeedsInput["recipes"][number]["lines"][number];
const line = (ingredientId: string, amount: number | null = null, unit: Line["unit"] = null) => ({
  rawText: `${amount ?? ""} ${unit ?? ""} ${ingredientId}`.trim(),
  ingredientId,
  amount,
  unit,
  optional: false,
});

function report(cart: NeedsInput["cart"] = [], cartExtraIds: string[] = []) {
  return needs({
    recipes: [
      {
        recipeId: "pancakes",
        title: "Pancakes",
        recipeServings: 4,
        targetServings: null,
        cooked: false,
        lines: [
          line("all-purpose flour", 2, "cup"),
          line("egg", 4, "each"),
          line("milk", 1.5, "cup"),
          line("spinach", 2, "cup"),
          line("olive oil"),
        ],
      },
    ],
    extras: [
      { extraId: "towels", ingredientId: null, label: "paper towels", amount: null, unit: null },
      { extraId: "foil", ingredientId: null, label: "foil", amount: null, unit: null },
    ],
    pantry: [{ ingredientId: "egg", amount: 1, unit: "each" }],
    cart,
    cartExtraIds,
    ingredients: CATALOGUE,
  });
}

const rowFor = (name: string, cart?: NeedsInput["cart"]) =>
  report(cart).rows.find((row) => row.ingredient.name === name)!;

const names = (trip: ReturnType<typeof layoutTrip>) =>
  trip.left.map((aisle) => [aisle.name, aisle.rows.map((row) => row.ingredient.name)]);

describe("layoutTrip", () => {
  it("lists what is still to get by store section, in shop order", () => {
    const trip = layoutTrip(report());
    expect(names(trip)).toEqual([
      ["Dairy and eggs", ["egg", "milk"]],
      ["Dry goods and cans", ["all-purpose flour", "olive oil"]],
    ]);
    expect(trip.check.map((row) => row.ingredient.name)).toEqual(["spinach"]);
    expect(trip.other.map((item) => [item.label, item.inCart])).toEqual([
      ["paper towels", false],
      ["foil", false],
    ]);
    // Four rows and two extras.
    expect(trip.leftCount).toBe(6);
  });

  it("drops a row once the cart covers it, and keeps one that is only partly got", () => {
    const trip = layoutTrip(
      report(
        [
          { ingredientId: "egg", amount: 2, unit: "each" },
          { ingredientId: "milk", amount: 1, unit: "quart" },
          { ingredientId: "olive oil", amount: 500, unit: "ml" },
        ],
        ["foil"],
      ),
    );
    expect(names(trip)).toEqual([
      ["Dairy and eggs", ["egg"]],
      ["Dry goods and cans", ["all-purpose flour"]],
    ]);
    // A ticked extra stays listed, ticked.
    expect(trip.other.map((item) => [item.label, item.inCart])).toEqual([
      ["paper towels", false],
      ["foil", true],
    ]);
    expect(trip.leftCount).toBe(3);
  });

  it("keeps a check manually row whatever is in the cart", () => {
    const trip = layoutTrip(report([{ ingredientId: "spinach", amount: 300, unit: "g" }]));
    expect(trip.check.map((row) => row.ingredient.name)).toEqual(["spinach"]);
  });
});

describe("tripSummary", () => {
  it("counts what is left, what to check and what is in the cart", () => {
    expect(tripSummary(report(), 0)).toBe("6 left to get, 1 to check, 0 in the cart");
    expect(tripSummary(report([{ ingredientId: "egg", amount: 12, unit: "each" }]), 1)).toBe(
      "5 left to get, 1 to check, 1 in the cart",
    );
  });

  it("says so when everything is in the cart, and when nothing is planned", () => {
    const all = report(
      [
        { ingredientId: "egg", amount: 12, unit: "each" },
        { ingredientId: "milk", amount: 1, unit: "gallon" },
        { ingredientId: "all-purpose flour", amount: 5, unit: "lb" },
        { ingredientId: "olive oil", amount: 1, unit: "l" },
      ],
      ["towels", "foil"],
    );
    expect(tripSummary(all, 6)).toBe("Nothing left to get, 1 to check, 6 in the cart");
    // The same words hold once the trip is finished and the cart is empty.
    expect(tripSummary(all, 0)).toBe("Nothing left to get, 1 to check, 0 in the cart");
    const empty = needs({ recipes: [], extras: [], pantry: [], ingredients: [] });
    expect(tripSummary(empty, 2)).toBe("Nothing is planned for this period, 2 in the cart");
  });
});

describe("a row on the shopping list", () => {
  it("shows what is still to get, not the whole amount to buy", () => {
    expect(leftToGet(rowFor("egg"))).toEqual({ amount: 3, unit: "each" });
    expect(leftToGet(rowFor("egg", [{ ingredientId: "egg", amount: 2, unit: "each" }]))).toEqual({
      amount: 1,
      unit: "each",
    });
    // Needed in no stated amount: there is no number, and the screen says "Some".
    expect(leftToGet(rowFor("olive oil"))).toBeNull();
  });

  it("says where it is needed until some is in the cart, then how far along it is", () => {
    expect(tripRowDetail(rowFor("egg"))).toBe("For Pancakes");
    expect(tripRowDetail(rowFor("egg", [{ ingredientId: "egg", amount: 2, unit: "each" }]))).toBe(
      "2 eggs in the cart, of 3 eggs to buy",
    );
  });

  it("never gives a number for a check manually row", () => {
    expect(tripRowDetail(rowFor("spinach"))).toBe(
      "The app cannot work out how much to buy. See what to buy for the amounts.",
    );
    expect(
      tripRowDetail(rowFor("spinach", [{ ingredientId: "spinach", amount: 300, unit: "g" }])),
    ).toBe("300 g in the cart. The app cannot say whether that is enough.");
    expect(
      tripRowDetail(rowFor("milk", [{ ingredientId: "milk", amount: Number.NaN, unit: "each" }])),
    ).toBe("Something in the cart for this could not be read. Check it by hand.");
  });
});

describe("amountStart", () => {
  it("starts from a suggestion in a unit the ingredient can be measured in", () => {
    expect(amountStart(FLOUR, { amount: 5, unit: "lb" })).toEqual({ text: "5", unit: "lb" });
    expect(amountStart(FLOUR, { amount: 0.405, unit: "cup" })).toEqual({
      text: "0.405",
      unit: "cup",
    });
  });

  it("starts empty, in the likely unit, when there is none or it cannot be used", () => {
    expect(amountStart(EGG, null)).toEqual({ text: "", unit: "each" });
    // Spinach has no density: cups mean nothing for it.
    expect(amountStart(SPINACH, { amount: 5, unit: "cup" })).toEqual({ text: "", unit: "lb" });
    expect(amountStart(EGG, { amount: 0, unit: "each" })).toEqual({ text: "", unit: "each" });
  });
});

describe("a barcode the household has not confirmed", () => {
  const lookup = (extra: Partial<ProductLookup>): ProductLookup => ({
    gtin: "00013000004664",
    outcome: "found",
    product: {
      name: "Tomato ketchup",
      brand: "Heinz",
      quantity: "38 oz",
      source: "open_food_facts",
    },
    ingredient: null,
    package: null,
    confirmed: false,
    ...extra,
  });

  it("is titled with the product when one is known", () => {
    expect(lookupTitle(lookup({}))).toBe("Heinz Tomato ketchup · 38 oz");
    expect(lookupTitle(lookup({ outcome: "not_found", product: null }))).toBe("New barcode");
    expect(lookupTitle(lookup({ outcome: "store_code", product: null }))).toBe(
      "Weighed in the store",
    );
  });

  it("says what is being asked, and why, for each outcome", () => {
    expect(lookupNote(lookup({ ingredient: EGG }))).toMatch(
      /^Check the ingredient and the package/,
    );
    expect(lookupNote(lookup({}))).toMatch(/^Choose which ingredient this is/);
    expect(lookupNote(lookup({ outcome: "not_found", product: null }))).toMatch(
      /^No product database knows this barcode/,
    );
    expect(lookupNote(lookup({ outcome: "unavailable", product: null }))).toMatch(
      /could not be reached just now/,
    );
    expect(lookupNote(lookup({ outcome: "store_code", product: null }))).toMatch(
      /different every time/,
    );
  });
});

describe("a cart row", () => {
  const item = (extra: Partial<CartItem> = {}): CartItem => ({
    id: "1",
    ingredient: EGG,
    extraId: null,
    label: null,
    product: null,
    gtin: null,
    packages: 1,
    amount: 12,
    unit: "each",
    addedBy: "Ana",
    addedAt: "2027-01-04T10:00:00.000Z",
    ...extra,
  });
  const towels = item({
    ingredient: null,
    extraId: "x",
    label: "paper towels",
    amount: null,
    unit: null,
  });

  it("confirms an add in a sentence", () => {
    expect(addedText(item())).toBe("In the cart: egg, 12 eggs.");
    expect(addedText(item({ ingredient: FLOUR, amount: 10, unit: "lb" }))).toBe(
      "In the cart: all-purpose flour, 10 lb.",
    );
    expect(addedText(towels)).toBe("Ticked off: paper towels.");
  });

  it("says which product, how many packages, and who, when that helps", () => {
    expect(cartItemDetail(item(), false)).toBe("");
    expect(cartItemDetail(item(), true)).toBe("added by Ana");
    expect(cartItemDetail(item({ product: "Gold Medal Flour · 5 lb", packages: 2 }), true)).toBe(
      "Gold Medal Flour · 5 lb · 2 packages · added by Ana",
    );
    expect(cartItemDetail(item({ addedBy: null }), true)).toBe("");
  });

  it("names who added what only when more than one person has", () => {
    expect(severalShoppers([item(), item()])).toBe(false);
    expect(severalShoppers([item(), item({ addedBy: "Cy" })])).toBe(true);
    expect(severalShoppers([])).toBe(false);
  });
});

describe("finishing and cooking", () => {
  const stocked = (count: number) =>
    Array.from({ length: count }, () => ({
      ingredient: EGG,
      pantry: { amount: 1, unit: "each" as const },
    }));

  it("says what went into the pantry, and what could not", () => {
    expect(finishText({ stocked: stocked(3), notStocked: [], tickedOff: 0 })).toBe(
      "Added 3 ingredients to your pantry.",
    );
    expect(finishText({ stocked: stocked(1), notStocked: [], tickedOff: 2 })).toBe(
      "Added 1 ingredient to your pantry.",
    );
    expect(finishText({ stocked: [], notStocked: [], tickedOff: 0 })).toBe(
      "Nothing was added to your pantry.",
    );
    const stray = { id: "1" } as CartItem;
    expect(finishText({ stocked: stocked(2), notStocked: [stray], tickedOff: 0 })).toBe(
      "Added 2 ingredients to your pantry. 1 item could not be converted and is still in " +
        "the cart: add it to your pantry by hand.",
    );
    expect(finishText({ stocked: [], notStocked: [stray, stray], tickedOff: 0 })).toBe(
      "Nothing was added to your pantry. 2 items could not be converted and are still in " +
        "the cart: add them to your pantry by hand.",
    );
  });

  it("counts only ingredients on the button that finishes a trip", () => {
    const egg = { ingredient: EGG } as CartItem;
    const towels = { ingredient: null, extraId: "x" } as CartItem;
    expect(finishButtonText([egg, egg, towels])).toBe("Add 2 items to the pantry");
    expect(finishButtonText([egg])).toBe("Add 1 item to the pantry");
    expect(finishButtonText([towels])).toBe("Finish the trip");
  });

  it("says how much a recipe will take before it is marked cooked", () => {
    expect(cookAskText(6)).toBe(
      "This takes what the recipe uses, for 6, out of your pantry. It cannot be undone here.",
    );
    expect(cookAskText(null)).toBe(
      "This takes what the recipe uses, as written, out of your pantry. It cannot be undone here.",
    );
  });

  it("says what cooking took out, and what ran out", () => {
    const used = (ingredient: Ingredient, ranOut = false) => ({
      ingredient,
      pantry: { amount: 0, unit: "each" as const },
      ranOut,
    });
    expect(cookedText({ alreadyCooked: false, used: [used(EGG), used(MILK)], notUsed: [] })).toBe(
      "Took 2 ingredients out of your pantry.",
    );
    expect(
      cookedText({
        alreadyCooked: false,
        used: [used(EGG, true), used(MILK, true), used(FLOUR)],
        notUsed: [],
      }),
    ).toBe(
      "Took 3 ingredients out of your pantry. Your pantry had less than the recipe uses of " +
        "egg and milk, now at zero.",
    );
    expect(cookedText({ alreadyCooked: false, used: [], notUsed: [] })).toBe(
      "Nothing was taken out of your pantry.",
    );
    expect(cookedText({ alreadyCooked: true, used: [], notUsed: [] })).toBe(
      "This recipe was already marked as cooked.",
    );
  });

  it("gives the reason for every line that took nothing out", () => {
    const reasons = [
      "unmatched",
      "no_amount",
      "optional",
      "unknown_servings",
      "cannot_convert",
      "not_in_pantry",
    ] as const;
    const said = reasons.map((reason) => notUsedText({ rawText: "2 tbsp butter", reason }));
    expect(said[5]).toBe("2 tbsp butter: it is not in your pantry");
    expect(new Set(said).size).toBe(reasons.length);
  });
});

describe("a cart row shown before the server has it", () => {
  const ROW = "0b0e7a52-6d3c-4d0a-9d55-0c3f1f6f2a11";
  const by = { id: ROW, who: "Ana", at: "2027-01-04T10:00:00.000Z" };
  const KETCHUP = ingredient("ketchup", "pantry", "volume");
  const confirmed: ProductLookup = {
    gtin: "00013000004664",
    outcome: "found",
    product: {
      name: "Tomato ketchup",
      brand: "Heinz",
      quantity: "38 oz",
      source: "open_food_facts",
    },
    ingredient: { ...KETCHUP, id: "7b7a3a0e-5d0c-4b53-8a51-3b5d0a4f9c21" },
    package: { amount: 38, unit: "oz" },
    confirmed: true,
  };

  it("is one package of a confirmed barcode, at the size the household confirmed", () => {
    const change = scanChange(confirmed, by);
    expect(change?.body).toEqual({ kind: "scan", id: ROW, gtin: "00013000004664", packages: 1 });
    expect(change?.item).toMatchObject({
      id: ROW,
      ingredient: confirmed.ingredient,
      product: "Heinz Tomato ketchup · 38 oz",
      gtin: "00013000004664",
      packages: 1,
      amount: 38,
      unit: "oz",
      addedBy: "Ana",
    });
    // What is queued is exactly what the server and the screen expect.
    expect(cartAddRequestSchema.safeParse(change?.body).success).toBe(true);
    expect(cartItemSchema.safeParse(change?.item).success).toBe(true);
  });

  it("is not made for a barcode nobody in the household has confirmed", () => {
    // A product database's word, or the model's, never puts anything in the cart.
    expect(scanChange({ ...confirmed, confirmed: false }, by)).toBeNull();
    expect(scanChange({ ...confirmed, package: null }, by)).toBeNull();
    expect(scanChange({ ...confirmed, ingredient: null }, by)).toBeNull();
  });

  it("is an ingredient with the amount typed, under a store label when there is one", () => {
    const eggs = { ...EGG, id: "3f0d0e6e-6a3e-4c2b-9c6e-2a1d5b7e8f90" };
    const loose = ingredientChange(eggs, { amount: 6, unit: "each" }, null, by);
    expect(loose.body).toEqual({
      kind: "ingredient",
      id: ROW,
      ingredientId: eggs.id,
      amount: 6,
      unit: "each",
      gtin: null,
    });
    expect(loose.item).toMatchObject({ id: ROW, ingredient: eggs, amount: 6, unit: "each" });
    expect(cartAddRequestSchema.safeParse(loose.body).success).toBe(true);
    expect(cartItemSchema.safeParse(loose.item).success).toBe(true);

    const labelled = ingredientChange(eggs, { amount: 6, unit: "each" }, "02012345000004", by);
    expect(labelled.body).toMatchObject({ gtin: "02012345000004" });
    expect(labelled.item.gtin).toBe("02012345000004");
  });

  it("is a tick against a free-text extra, with no amount", () => {
    const extraId = "5c1f2e3d-4b5a-4c6d-8e7f-9a0b1c2d3e4f";
    const change = extraChange({ extraId, label: "paper towels", inCart: false }, by);
    expect(change.body).toEqual({ kind: "extra", id: ROW, extraId });
    expect(change.item).toMatchObject({ extraId, label: "paper towels", amount: null, unit: null });
    expect(cartAddRequestSchema.safeParse(change.body).success).toBe(true);
    expect(cartItemSchema.safeParse(change.item).success).toBe(true);
  });
});

describe("the connection, in words", () => {
  it("says nothing while the server can be reached", () => {
    expect(connectionText(true, 0)).toBeNull();
    expect(connectionText(true, 3)).toBeNull();
  });

  it("says what is waiting, and that it is safe, when it cannot", () => {
    expect(connectionText(false, 0)).toBe("No connection. What you see may be out of date.");
    expect(connectionText(false, 1)).toBe(
      "No connection. 1 change is saved on this phone and will be sent when it is back.",
    );
    expect(connectionText(false, 3)).toBe(
      "No connection. 3 changes are saved on this phone and will be sent when it is back.",
    );
  });

  it("holds back finishing until everything has reached the server", () => {
    expect(finishBlocker(true, 0)).toBeNull();
    expect(finishBlocker(false, 0)).toBe("Finishing the trip needs a connection.");
    expect(finishBlocker(false, 2)).toBe("Finishing the trip needs a connection.");
    expect(finishBlocker(true, 2)).toBe("Sending 2 changes first…");
  });

  it("names a barcode kept for later as well as it can", () => {
    expect(unresolvedTitle("00013000004664", null)).toBe("Barcode ending 4664");
    expect(
      unresolvedTitle("00013000004664", {
        gtin: "00013000004664",
        outcome: "not_found",
        product: null,
        ingredient: null,
        package: null,
        confirmed: false,
      }),
    ).toBe("New barcode");
  });
});
