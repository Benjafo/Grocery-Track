import { randomUUID } from "node:crypto";
import {
  CART_MAX_ROWS,
  cartConflictSchema,
  cartResponseSchema,
  cookedResponseSchema,
  finishTripResponseSchema,
  tripReport,
  tripResponseSchema,
  type CartItem,
  type CookedResponse,
  type FinishTripResponse,
  type Period,
  type TripResponse,
} from "@grocery-track/shared";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness, type TestUser } from "../../test/harness";
import { kitchen, tripByName } from "../../test/kitchen";
import { cartItems, pantryItems, products } from "../db/schema";

// Real check digits: the routes refuse anything else.
const FLOUR_BAG = "00016000106109";
const KETCHUP = "00013000004664";

let h: Harness;
let k: ReturnType<typeof kitchen>;
let ana: TestUser;
let period: Period;
beforeEach(async () => {
  h = await createHarness();
  k = kitchen(h);
  ana = await h.createUser("ana@example.com", "Ana");
  period = await k.createPeriod(ana);
});
afterEach(async () => {
  await h.close();
});

// ---- Requests ----

function add(user: TestUser, periodId: string, body: object) {
  // The test clock stands still; a second passes between one item and the next,
  // so "newest first" means something.
  h.advance(1000);
  return h.post(`/api/periods/${periodId}/cart`, { id: randomUUID(), ...body }, user.cookies);
}

/** Adds an ingredient by name and amount, as the manual-add panel does. */
async function addIngredient(user: TestUser, name: string, amount: number, unit: string) {
  const { id: ingredientId } = await k.ingredient(user, name);
  const res = await add(user, period.id, { kind: "ingredient", ingredientId, amount, unit });
  expect(res.statusCode, res.body).toBe(201);
}

async function cartOf(user: TestUser, periodId = period.id): Promise<CartItem[]> {
  const res = await h.get(`/api/periods/${periodId}/cart`, user.cookies);
  expect(res.statusCode, res.body).toBe(200);
  return cartResponseSchema.parse(res.json()).items;
}

/** The cart as ["egg 12 each", "paper towels"], newest first. */
async function cartLines(user: TestUser, periodId = period.id) {
  return (await cartOf(user, periodId)).map((item) =>
    item.ingredient ? `${item.ingredient.name} ${item.amount} ${item.unit}` : item.label,
  );
}

const remove = (user: TestUser, periodId: string, itemId: string) =>
  k.send(user, "DELETE", `/api/periods/${periodId}/cart/${itemId}`);

async function finish(user: TestUser, periodId = period.id): Promise<FinishTripResponse> {
  const res = await h.post(`/api/periods/${periodId}/finish`, undefined, user.cookies);
  expect(res.statusCode, res.body).toBe(200);
  return finishTripResponseSchema.parse(res.json());
}

const cook = (user: TestUser, periodId: string, recipeId: string) =>
  h.post(`/api/periods/${periodId}/recipes/${recipeId}/cooked`, undefined, user.cookies);

async function cooked(user: TestUser, recipeId: string): Promise<CookedResponse> {
  const res = await cook(user, period.id, recipeId);
  expect(res.statusCode, res.body).toBe(200);
  return cookedResponseSchema.parse(res.json());
}

/** Records the household's answer for a barcode, as the confirm panel does. */
async function confirm(user: TestUser, code: string, name: string, amount: number, unit: string) {
  const { id: ingredientId } = await k.ingredient(user, name);
  const res = await k.send(user, "PUT", `/api/products/${code}/override`, {
    ingredientId,
    amount,
    unit,
  });
  expect(res.statusCode, res.body).toBe(200);
}

const statusOf = async (user: TestUser) => (await k.periodOf(user, period.id)).status;

/** Pancakes for four: 2 cups flour, 2 eggs, 1.5 cups milk. Planned as written. */
async function planPancakes() {
  const pancakes = await k.saveRecipe(ana, "Pancakes", 4, [
    ["all-purpose flour", 2, "cup"],
    ["egg", 2, "each"],
    ["milk", 1.5, "cup"],
    ["salt"],
  ]);
  await k.plan(ana, period.id, pancakes.id);
  return pancakes;
}

describe("the cart", () => {
  it("starts empty, and the period is still being planned", async () => {
    expect(await cartOf(ana)).toEqual([]);
    expect(await statusOf(ana)).toBe("planning");
  });

  it("takes an ingredient with a typed amount, and the trip has started", async () => {
    await planPancakes();
    await addIngredient(ana, "egg", 12, "each");

    const [item] = await cartOf(ana);
    expect(item).toMatchObject({
      ingredient: { name: "egg" },
      amount: 12,
      unit: "each",
      packages: 1,
      gtin: null,
      product: null,
      extraId: null,
      addedBy: "Ana",
    });
    expect(await statusOf(ana)).toBe("shopping");
  });

  it("counts against what is left to buy, in the report's unit", async () => {
    await planPancakes();
    await k.stock(ana, "egg", 1, "each");
    const before = tripByName(await k.needsOf(ana, period.id));
    expect(before.egg).toEqual(["1 each", "0 each", "1 each", true]);
    expect(before.milk).toEqual(["1.5 cup", "0 cup", "1.5 cup", true]);

    await addIngredient(ana, "egg", 6, "each");
    await addIngredient(ana, "milk", 1, "pint");
    const after = tripByName(await k.needsOf(ana, period.id));
    expect(after.egg).toEqual(["1 each", "6 each", "0 each", false]);
    // A pint is 2 cups.
    expect(after.milk).toEqual(["1.5 cup", "2 cup", "0 cup", false]);
    expect(after["all-purpose flour"]).toEqual(["2 cup", "0 cup", "2 cup", true]);
  });

  it("takes a scan of a barcode the household has confirmed: packages times the size", async () => {
    await confirm(ana, FLOUR_BAG, "all-purpose flour", 5, "lb");
    await h.db.insert(products).values({
      gtin: FLOUR_BAG,
      name: "All Purpose Flour",
      brand: "Gold Medal",
      quantityText: "5 lb",
      source: "open_food_facts",
    });

    const res = await add(ana, period.id, { kind: "scan", gtin: FLOUR_BAG, packages: 2 });
    expect(res.statusCode, res.body).toBe(201);
    expect(cartResponseSchema.parse(res.json()).items).toMatchObject([
      {
        ingredient: { name: "all-purpose flour" },
        amount: 10,
        unit: "lb",
        packages: 2,
        gtin: FLOUR_BAG,
        product: "Gold Medal All Purpose Flour · 5 lb",
      },
    ]);

    // One package unless told otherwise.
    await add(ana, period.id, { kind: "scan", gtin: FLOUR_BAG });
    expect(await cartLines(ana)).toEqual(["all-purpose flour 5 lb", "all-purpose flour 10 lb"]);
  });

  it("refuses a scan of a barcode the household has not confirmed, and guesses nothing", async () => {
    // Known to the product table, even mapped to an ingredient: still not confirmed.
    const flour = await k.ingredient(ana, "all-purpose flour");
    await h.db.insert(products).values({
      gtin: FLOUR_BAG,
      name: "All Purpose Flour",
      quantityText: "5 lb",
      ingredientId: flour.id,
      source: "open_food_facts",
    });

    const res = await add(ana, period.id, { kind: "scan", gtin: FLOUR_BAG });
    expect(res.statusCode).toBe(409);
    expect(cartConflictSchema.parse(res.json()).code).toBe("unconfirmed");
    expect(await cartOf(ana)).toEqual([]);
    expect(await statusOf(ana)).toBe("planning");
  });

  it("ticks a free-text extra off, once", async () => {
    const towels = await k.addExtra(ana, period.id, { label: "paper towels" });
    await k.addExtra(ana, period.id, { label: "foil" });

    expect((await add(ana, period.id, { kind: "extra", extraId: towels })).statusCode).toBe(201);
    expect((await add(ana, period.id, { kind: "extra", extraId: towels })).statusCode).toBe(200);
    expect(await cartOf(ana)).toMatchObject([
      { ingredient: null, extraId: towels, label: "paper towels", amount: null, unit: null },
    ]);
    const report = await k.needsOf(ana, period.id);
    expect(report.otherItems.map((item) => [item.label, item.inCart])).toEqual([
      ["paper towels", true],
      ["foil", false],
    ]);
  });

  it("does not tick an extra that is an ingredient: that is bought with an amount", async () => {
    const egg = await k.ingredient(ana, "egg");
    const extraId = await k.addExtra(ana, period.id, {
      ingredientId: egg.id,
      amount: 6,
      unit: "each",
    });
    expect((await add(ana, period.id, { kind: "extra", extraId })).statusCode).toBe(400);
    expect(await cartOf(ana)).toEqual([]);
  });

  it("adds one row when the same request arrives twice", async () => {
    const egg = await k.ingredient(ana, "egg");
    const body = {
      id: randomUUID(),
      kind: "ingredient",
      ingredientId: egg.id,
      amount: 12,
      unit: "each",
    };
    const first = await h.post(`/api/periods/${period.id}/cart`, body, ana.cookies);
    const second = await h.post(`/api/periods/${period.id}/cart`, body, ana.cookies);

    expect([first.statusCode, second.statusCode]).toEqual([201, 200]);
    expect(await cartLines(ana)).toEqual(["egg 12 each"]);
    expect(cartResponseSchema.parse(second.json()).items).toHaveLength(1);
  });

  it("keeps both rows when two people add at the same moment", async () => {
    const egg = await k.ingredient(ana, "egg");
    const body = { kind: "ingredient", ingredientId: egg.id, amount: 6, unit: "each" };
    const results = await Promise.all([1, 2, 3, 4].map(() => add(ana, period.id, body)));

    expect(results.map((res) => res.statusCode)).toEqual([201, 201, 201, 201]);
    expect(await cartOf(ana)).toHaveLength(4);
  });

  it("takes a row back out, keeping it on record", async () => {
    await planPancakes();
    await addIngredient(ana, "egg", 12, "each");
    await addIngredient(ana, "milk", 1, "gallon");
    const eggs = (await cartOf(ana)).find((item) => item.ingredient?.name === "egg")!;

    expect((await remove(ana, period.id, eggs.id)).statusCode).toBe(204);
    expect(await cartLines(ana)).toEqual(["milk 1 gallon"]);
    expect(tripByName(await k.needsOf(ana, period.id)).egg).toEqual([
      "2 each",
      "0 each",
      "2 each",
      true,
    ]);
    // Again, or for a row that never was: not an error.
    expect((await remove(ana, period.id, eggs.id)).statusCode).toBe(204);
    expect((await remove(ana, period.id, randomUUID())).statusCode).toBe(204);

    const [row] = await h.db.select().from(cartItems).where(eq(cartItems.id, eggs.id));
    expect(row?.removedAt).toBeInstanceOf(Date);
  });

  it("lets a ticked extra be unticked and ticked again", async () => {
    const towels = await k.addExtra(ana, period.id, { label: "paper towels" });
    await add(ana, period.id, { kind: "extra", extraId: towels });
    const [tick] = await cartOf(ana);
    await remove(ana, period.id, tick!.id);
    expect((await k.needsOf(ana, period.id)).otherItems[0]?.inCart).toBe(false);

    expect((await add(ana, period.id, { kind: "extra", extraId: towels })).statusCode).toBe(201);
    expect((await k.needsOf(ana, period.id)).otherItems[0]?.inCart).toBe(true);
  });

  it("refuses an amount that cannot be compared, and says what to use (rule 3)", async () => {
    const spinach = await k.ingredient(ana, "spinach");
    const res = await add(ana, period.id, {
      kind: "ingredient",
      ingredientId: spinach.id,
      amount: 2,
      unit: "cup",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().fields.unit).toContain("g, kg, oz, lb");
    expect(await cartOf(ana)).toEqual([]);
  });

  it("validates what is added", async () => {
    const egg = await k.ingredient(ana, "egg");
    const good = { kind: "ingredient", ingredientId: egg.id, amount: 12, unit: "each" };
    await confirm(ana, KETCHUP, "ketchup", 38, "oz");

    const bad: object[] = [
      {},
      { kind: "basket" },
      { ...good, id: "not-a-uuid" },
      { ...good, amount: 0 },
      { ...good, amount: -2 },
      { ...good, amount: 1e9 },
      { ...good, unit: "handful" },
      { ...good, ingredientId: "00000000-0000-4000-8000-000000000000" },
      { ...good, gtin: "013000004664" },
      { ...good, gtin: "00013000004665" },
      { kind: "scan", gtin: "00013000004665" },
      { kind: "scan", gtin: "013000004664" },
      { kind: "scan", gtin: KETCHUP, packages: 0 },
      { kind: "scan", gtin: KETCHUP, packages: 1.5 },
      { kind: "scan", gtin: KETCHUP, packages: 100 },
      { kind: "extra", extraId: "not-a-uuid" },
    ];
    for (const body of bad) {
      expect((await add(ana, period.id, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await add(ana, period.id, { kind: "extra", extraId: randomUUID() })).statusCode).toBe(
      404,
    );
    expect(await cartOf(ana)).toEqual([]);
  });

  it("answers 404 for a period that does not exist and 400 for a malformed id", async () => {
    const egg = await k.ingredient(ana, "egg");
    const body = { kind: "ingredient", ingredientId: egg.id, amount: 12, unit: "each" };
    const missing = randomUUID();
    expect((await h.get(`/api/periods/${missing}/cart`, ana.cookies)).statusCode).toBe(404);
    expect((await add(ana, missing, body)).statusCode).toBe(404);
    expect(
      (await h.post(`/api/periods/${missing}/finish`, undefined, ana.cookies)).statusCode,
    ).toBe(404);
    expect((await h.get("/api/periods/nope/cart", ana.cookies)).statusCode).toBe(400);
    expect((await add(ana, "nope", body)).statusCode).toBe(400);
  });

  it(`holds at most ${CART_MAX_ROWS} rows`, async () => {
    const egg = await k.ingredient(ana, "egg");
    await h.db.insert(cartItems).values(
      Array.from({ length: CART_MAX_ROWS }, () => ({
        id: randomUUID(),
        periodId: period.id,
        householdId: ana.me.household.id,
        ingredientId: egg.id,
        amount: 1,
        unit: "each",
      })),
    );
    const res = await add(ana, period.id, {
      kind: "ingredient",
      ingredientId: egg.id,
      amount: 1,
      unit: "each",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain("full");
  });
});

describe("the trip in one answer", () => {
  async function tripOf(user: TestUser, periodId = period.id): Promise<TripResponse> {
    const res = await h.get(`/api/periods/${periodId}/trip`, user.cookies);
    expect(res.statusCode, res.body).toBe(200);
    return tripResponseSchema.parse(res.json());
  }
  /** The list as a phone works it out from the trip, with the shared calculation. */
  const worked = (trip: TripResponse) => tripReport(trip.plan, trip.cart, trip.stockedExtraIds);

  /** Pancakes, a recipe with a line that cannot be compared, two extras, a pantry. */
  async function planWeek() {
    await planPancakes();
    const greens = await k.saveRecipe(ana, "Greens", 2, [
      ["spinach", 2, "cup"],
      ["spinach", 100, "g"],
    ]);
    await k.plan(ana, period.id, greens.id);
    const { id: eggId } = await k.ingredient(ana, "egg");
    await k.addExtra(ana, period.id, { ingredientId: eggId, amount: 6, unit: "each" });
    const towels = await k.addExtra(ana, period.id, { label: "paper towels" });
    await k.stock(ana, "egg", 4, "each");
    await k.stock(ana, "milk", 1, "gallon");
    return { towels };
  }

  it("holds the period, the plan and an empty cart before anything is added", async () => {
    await planWeek();
    const trip = await tripOf(ana);
    expect(trip.period).toMatchObject({ id: period.id, status: "planning", recipeCount: 2 });
    expect(trip.cart).toEqual([]);
    expect(trip.stockedExtraIds).toEqual([]);
    expect(trip.plan.recipes.map((recipe) => recipe.title)).toEqual(["Pancakes", "Greens"]);
    expect(trip.plan.pantry).toHaveLength(2);
    expect(worked(trip)).toEqual(await k.needsOf(ana, period.id));
  });

  it("lets a phone work out the same list as the server, with things in the cart", async () => {
    const { towels } = await planWeek();
    await addIngredient(ana, "egg", 3, "each");
    await addIngredient(ana, "all-purpose flour", 5, "lb");
    await addIngredient(ana, "spinach", 0.5, "lb");
    // Something nobody planned for is in the cart all the same.
    await addIngredient(ana, "banana", 6, "each");
    await add(ana, period.id, { kind: "extra", extraId: towels });

    const trip = await tripOf(ana);
    expect(trip.cart).toEqual(await cartOf(ana));
    const report = worked(trip);
    expect(report).toEqual(await k.needsOf(ana, period.id));
    // 2 + 6 needed, 4 on hand, 4 to buy, 3 in the cart.
    expect(tripByName(report).egg).toEqual(["4 each", "3 each", "1 each", true]);
    expect(report.rows.find((row) => row.ingredient.name === "spinach")?.status).toBe(
      "check_manually",
    );
    expect(report.otherItems).toEqual([{ extraId: towels, label: "paper towels", inCart: true }]);
  });

  it("still agrees once the trip is finished: the extra stays ticked, the cart is empty", async () => {
    const { towels } = await planWeek();
    await addIngredient(ana, "egg", 3, "each");
    await add(ana, period.id, { kind: "extra", extraId: towels });
    await finish(ana);

    const trip = await tripOf(ana);
    expect(trip.period.status).toBe("done");
    expect(trip.cart).toEqual([]);
    expect(trip.stockedExtraIds).toEqual([towels]);
    const report = worked(trip);
    expect(report).toEqual(await k.needsOf(ana, period.id));
    expect(report.otherItems[0]?.inCart).toBe(true);
    // The eggs bought are in the pantry now: 7 on hand of 8 needed.
    expect(tripByName(report).egg).toEqual(["1 each", "0 each", "1 each", true]);
  });

  it("leaves out what was taken back out, including an unticked extra", async () => {
    const { towels } = await planWeek();
    await addIngredient(ana, "egg", 3, "each");
    await add(ana, period.id, { kind: "extra", extraId: towels });
    for (const item of await cartOf(ana)) await remove(ana, period.id, item.id);

    const trip = await tripOf(ana);
    expect(trip.cart).toEqual([]);
    expect(trip.stockedExtraIds).toEqual([]);
    expect(worked(trip)).toEqual(await k.needsOf(ana, period.id));
  });

  it("answers 404 for a period that does not exist and 400 for a malformed id", async () => {
    expect((await h.get(`/api/periods/${randomUUID()}/trip`, ana.cookies)).statusCode).toBe(404);
    expect((await h.get("/api/periods/not-an-id/trip", ana.cookies)).statusCode).toBe(400);
  });

  it("is not shown to another household", async () => {
    await planWeek();
    await addIngredient(ana, "egg", 3, "each");
    const ben = await h.createUser("ben@example.com", "Ben");
    const res = await h.get(`/api/periods/${period.id}/trip`, ben.cookies);
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain("Pancakes");
    expect(res.body).not.toContain("egg");
  });
});

describe("a request sent again after the connection came back", () => {
  it("adds nothing when the row is already in the cart, and answers with the cart", async () => {
    const egg = await k.ingredient(ana, "egg");
    const body = {
      id: randomUUID(),
      kind: "ingredient",
      ingredientId: egg.id,
      amount: 12,
      unit: "each",
    };
    const first = await h.post(`/api/periods/${period.id}/cart`, body, ana.cookies);
    const again = await h.post(`/api/periods/${period.id}/cart`, body, ana.cookies);
    expect([first.statusCode, again.statusCode]).toEqual([201, 200]);
    expect(cartResponseSchema.parse(again.json()).items).toHaveLength(1);
    expect(await cartLines(ana)).toEqual(["egg 12 each"]);
  });

  it("does not put a row back that was taken out in between", async () => {
    const egg = await k.ingredient(ana, "egg");
    const body = {
      id: randomUUID(),
      kind: "ingredient",
      ingredientId: egg.id,
      amount: 12,
      unit: "each",
    };
    await h.post(`/api/periods/${period.id}/cart`, body, ana.cookies);
    await remove(ana, period.id, body.id);
    const again = await h.post(`/api/periods/${period.id}/cart`, body, ana.cookies);
    expect(again.statusCode).toBe(200);
    expect(await cartLines(ana)).toEqual([]);
  });

  it("does not stock a row twice when it is sent again after the trip was finished", async () => {
    const egg = await k.ingredient(ana, "egg");
    const body = {
      id: randomUUID(),
      kind: "ingredient",
      ingredientId: egg.id,
      amount: 12,
      unit: "each",
    };
    await h.post(`/api/periods/${period.id}/cart`, body, ana.cookies);
    await finish(ana);
    const again = await h.post(`/api/periods/${period.id}/cart`, body, ana.cookies);
    expect(again.statusCode).toBe(200);
    expect(await cartLines(ana)).toEqual([]);
    await finish(ana);
    expect(await k.pantryOf(ana)).toEqual({ egg: "12 each" });
  });

  it("takes a removal a second time without complaint", async () => {
    await addIngredient(ana, "egg", 12, "each");
    const [item] = await cartOf(ana);
    expect((await remove(ana, period.id, item!.id)).statusCode).toBe(204);
    expect((await remove(ana, period.id, item!.id)).statusCode).toBe(204);
    expect(await cartLines(ana)).toEqual([]);
  });
});

describe("finishing the trip", () => {
  it("moves the cart into the pantry, in the pantry's own units, and the period is done", async () => {
    await planPancakes();
    await k.stock(ana, "all-purpose flour", 0.5, "lb");
    await k.stock(ana, "egg", 1, "each");
    await confirm(ana, FLOUR_BAG, "all-purpose flour", 2, "kg");

    await add(ana, period.id, { kind: "scan", gtin: FLOUR_BAG });
    await addIngredient(ana, "egg", 6, "each");
    await addIngredient(ana, "egg", 6, "each");
    await addIngredient(ana, "milk", 1, "gallon");

    const result = await finish(ana);
    // 0.5 lb and 2 kg: 226.796 g + 2000 g = 2226.796 g, which is 4.909 lb.
    expect(result.stocked.map((item) => [item.ingredient.name, item.pantry])).toEqual([
      ["all-purpose flour", { amount: 4.909, unit: "lb" }],
      ["egg", { amount: 13, unit: "each" }],
      // No row before: started in the unit it was bought in.
      ["milk", { amount: 1, unit: "gallon" }],
    ]);
    expect(result.notStocked).toEqual([]);

    expect(await k.pantryOf(ana)).toEqual({
      "all-purpose flour": "4.909 lb",
      egg: "13 each",
      milk: "1 gallon",
    });
    expect(await cartOf(ana)).toEqual([]);
    expect(await statusOf(ana)).toBe("done");

    // The report now reads from the pantry: everything covered, nothing in the cart.
    const report = await k.needsOf(ana, period.id);
    expect(report.rows.map((row) => [row.ingredient.name, row.status, row.outstanding])).toEqual([
      ["all-purpose flour", "covered", false],
      ["egg", "covered", false],
      ["milk", "covered", false],
      ["salt", "assumed_on_hand", false],
    ]);
  });

  it("adds nothing the second time", async () => {
    await addIngredient(ana, "egg", 12, "each");
    await finish(ana);
    const again = await finish(ana);

    expect(again).toEqual({ stocked: [], notStocked: [], tickedOff: 0 });
    expect(await k.pantryOf(ana)).toEqual({ egg: "12 each" });
  });

  it("stocks the pantry once when two people finish at the same moment", async () => {
    await addIngredient(ana, "egg", 12, "each");
    await Promise.all([finish(ana), finish(ana), finish(ana)]);
    expect(await k.pantryOf(ana)).toEqual({ egg: "12 each" });
  });

  it("leaves out what was taken back out of the cart", async () => {
    await addIngredient(ana, "egg", 12, "each");
    await addIngredient(ana, "milk", 1, "gallon");
    const milk = (await cartOf(ana)).find((item) => item.ingredient?.name === "milk")!;
    await remove(ana, period.id, milk.id);

    await finish(ana);
    expect(await k.pantryOf(ana)).toEqual({ egg: "12 each" });
  });

  it("allows a second trip: only what was added since goes in", async () => {
    await addIngredient(ana, "egg", 12, "each");
    await finish(ana);

    await addIngredient(ana, "egg", 6, "each");
    expect(await statusOf(ana)).toBe("shopping");
    expect(await cartLines(ana)).toEqual(["egg 6 each"]);
    await finish(ana);
    expect(await k.pantryOf(ana)).toEqual({ egg: "18 each" });
    expect(await statusOf(ana)).toBe("done");
  });

  it("finishes an empty cart: the period is simply done", async () => {
    expect(await finish(ana)).toEqual({ stocked: [], notStocked: [], tickedOff: 0 });
    expect(await statusOf(ana)).toBe("done");
  });

  it("counts ticked extras, which stay ticked on the report", async () => {
    const towels = await k.addExtra(ana, period.id, { label: "paper towels" });
    await add(ana, period.id, { kind: "extra", extraId: towels });

    expect((await finish(ana)).tickedOff).toBe(1);
    expect(await cartOf(ana)).toEqual([]);
    expect(await k.pantryOf(ana)).toEqual({});
    expect((await k.needsOf(ana, period.id)).otherItems).toMatchObject([
      { label: "paper towels", inCart: true },
    ]);
  });

  it("leaves a row it cannot convert in the cart, and says so (rule 3)", async () => {
    // The API refuses such a row; one can be left behind when a catalogue fact
    // is withdrawn. Cups of spinach, with no density to convert them.
    const spinach = await k.ingredient(ana, "spinach");
    const strayId = randomUUID();
    await h.db.insert(cartItems).values({
      id: strayId,
      periodId: period.id,
      householdId: ana.me.household.id,
      ingredientId: spinach.id,
      amount: 2,
      unit: "cup",
    });
    await addIngredient(ana, "spinach", 200, "g");
    await addIngredient(ana, "egg", 12, "each");
    // The report already says so before the trip is finished.
    await k.plan(ana, period.id, (await k.saveRecipe(ana, "Salad", 2, [["spinach", 100, "g"]])).id);
    expect(tripByName(await k.needsOf(ana, period.id)).spinach).toEqual([null, null, null, true]);

    const result = await finish(ana);
    expect(result.stocked.map((item) => item.ingredient.name)).toEqual(["egg", "spinach"]);
    expect(result.notStocked).toMatchObject([
      { id: strayId, ingredient: { name: "spinach" }, amount: 2, unit: "cup" },
    ]);
    expect(await k.pantryOf(ana)).toEqual({ egg: "12 each", spinach: "200 g" });
    // Still there to be dealt with by hand.
    expect(await cartLines(ana)).toEqual(["spinach 2 cup"]);
  });
});

describe("marking a recipe as cooked", () => {
  it("takes what the recipe used out of the pantry", async () => {
    const pancakes = await planPancakes();
    await k.stock(ana, "all-purpose flour", 5.5, "lb");
    await k.stock(ana, "egg", 13, "each");
    await k.stock(ana, "milk", 1, "gallon");

    const result = await cooked(ana, pancakes.id);
    expect(result.alreadyCooked).toBe(false);
    // Flour: 5.5 lb is 2494.758 g, less 2 cups (250.784 g) is 2243.974 g, 4.947 lb.
    // Milk: a gallon is 16 cups, less 1.5 is 14.5 cups, 0.906 gallons.
    expect(result.used.map((item) => [item.ingredient.name, item.pantry, item.ranOut])).toEqual([
      ["all-purpose flour", { amount: 4.947, unit: "lb" }, false],
      ["egg", { amount: 11, unit: "each" }, false],
      ["milk", { amount: 0.906, unit: "gallon" }, false],
    ]);
    // Salt, to taste, has no amount to take away. It is listed, not dropped.
    expect(result.notUsed).toEqual([{ rawText: "salt", reason: "no_amount" }]);

    expect(await k.pantryOf(ana)).toEqual({
      "all-purpose flour": "4.947 lb",
      egg: "11 each",
      milk: "0.906 gallon",
    });
    const planned = (await k.periodOf(ana, period.id)).recipes[0];
    expect(planned?.cookedAt).not.toBeNull();
    // A cooked recipe no longer asks for anything.
    expect((await k.needsOf(ana, period.id)).rows).toEqual([]);
  });

  it("scales by the servings it was planned for", async () => {
    const pancakes = await planPancakes();
    await k.plan(ana, period.id, pancakes.id, 6);
    await k.stock(ana, "egg", 12, "each");

    await cooked(ana, pancakes.id);
    // 2 eggs for four is 3 for six.
    expect((await k.pantryOf(ana)).egg).toBe("9 each");
  });

  it("stops at zero, and says the pantry ran out", async () => {
    const pancakes = await planPancakes();
    await k.stock(ana, "egg", 1, "each");
    await k.stock(ana, "milk", 1.5, "cup");

    const result = await cooked(ana, pancakes.id);
    expect(
      result.used.map((item) => [item.ingredient.name, item.pantry.amount, item.ranOut]),
    ).toEqual([
      ["egg", 0, true],
      // Exactly enough is not running out.
      ["milk", 0, false],
    ]);
    expect(await k.pantryOf(ana)).toEqual({ egg: "0 each", milk: "0 cup" });
  });

  it("lists every line that took nothing out, with the reason", async () => {
    const recipe = await k.saveRecipe(ana, "Everything", 2, [
      ["egg", 2, "each"],
      ["butter", 2, "tbsp"],
      ["salt"],
      [null, undefined, undefined, { rawText: "1 can crushed tomatoes" }],
      ["milk", 1, "cup", { optional: true }],
      ["spinach", 2, "cup"],
      ["spinach", 100, "g"],
    ]);
    await k.plan(ana, period.id, recipe.id);
    await k.stock(ana, "egg", 6, "each");
    await k.stock(ana, "milk", 1, "gallon");
    await k.stock(ana, "spinach", 300, "g");

    const result = await cooked(ana, recipe.id);
    expect(result.used.map((item) => [item.ingredient.name, item.pantry.amount])).toEqual([
      ["egg", 4],
      // Only the 100 g line could be counted.
      ["spinach", 200],
    ]);
    expect(result.notUsed).toEqual([
      // No pantry row for butter: nothing to take from, and none is invented.
      { rawText: "2 tbsp butter", reason: "not_in_pantry" },
      { rawText: "salt", reason: "no_amount" },
      { rawText: "1 can crushed tomatoes", reason: "unmatched" },
      { rawText: "1 cup milk", reason: "optional" },
      { rawText: "2 cup spinach", reason: "cannot_convert" },
    ]);
    expect(await k.pantryOf(ana)).toEqual({ egg: "4 each", milk: "1 gallon", spinach: "200 g" });
  });

  it("takes nothing out when the scale is not known", async () => {
    const pancakes = await planPancakes();
    await k.plan(ana, period.id, pancakes.id, 6);
    await k.stock(ana, "egg", 12, "each");
    // The recipe loses its servings after being planned for six.
    await k.send(ana, "PUT", `/api/recipes/${pancakes.id}`, {
      title: "Pancakes",
      sourceUrl: null,
      imageUrl: null,
      servings: null,
      notes: null,
      ingredients: pancakes.lines.map((line) => ({
        rawText: line.rawText,
        ingredientId: line.ingredient?.id ?? null,
        amount: line.amount,
        unit: line.unit,
        preparation: null,
        optional: false,
      })),
    });

    const result = await cooked(ana, pancakes.id);
    expect(result.used).toEqual([]);
    expect(result.notUsed.map((line) => line.reason)).toEqual([
      "unknown_servings",
      "unknown_servings",
      "unknown_servings",
      "no_amount",
    ]);
    expect((await k.pantryOf(ana)).egg).toBe("12 each");
  });

  it("changes nothing the second time", async () => {
    const pancakes = await planPancakes();
    await k.stock(ana, "egg", 12, "each");
    await cooked(ana, pancakes.id);

    expect(await cooked(ana, pancakes.id)).toEqual({ alreadyCooked: true, used: [], notUsed: [] });
    expect((await k.pantryOf(ana)).egg).toBe("10 each");
  });

  it("takes the ingredients out once when the button is tapped twice at the same moment", async () => {
    const pancakes = await planPancakes();
    await k.stock(ana, "egg", 12, "each");
    const results = await Promise.all([cooked(ana, pancakes.id), cooked(ana, pancakes.id)]);

    expect(results.map((result) => result.alreadyCooked).sort()).toEqual([false, true]);
    expect((await k.pantryOf(ana)).egg).toBe("10 each");
  });

  it("answers 404 for a recipe that is not planned for the period", async () => {
    const pancakes = await planPancakes();
    const other = await k.createPeriod(ana, {
      name: "Next week",
      startsOn: "2027-01-11",
      endsOn: "2027-01-17",
    });
    expect((await cook(ana, other.id, pancakes.id)).statusCode).toBe(404);
    expect((await cook(ana, period.id, randomUUID())).statusCode).toBe(404);
    expect((await cook(ana, "nope", pancakes.id)).statusCode).toBe(400);
  });
});

describe("household isolation", () => {
  it("requires a session for every shopping route", async () => {
    const anonymous = { ...ana, cookies: {} };
    const recipeId = randomUUID();
    const responses = await Promise.all([
      h.get(`/api/periods/${period.id}/trip`),
      h.get(`/api/periods/${period.id}/cart`),
      add(anonymous, period.id, { kind: "extra", extraId: randomUUID() }),
      remove(anonymous, period.id, randomUUID()),
      h.post(`/api/periods/${period.id}/finish`),
      cook(anonymous, period.id, recipeId),
    ]);
    expect(responses.map((res) => res.statusCode)).toEqual([401, 401, 401, 401, 401, 401]);
  });

  it("does not let another household read, add to, empty or finish a cart", async () => {
    const pancakes = await planPancakes();
    await k.stock(ana, "egg", 4, "each");
    await addIngredient(ana, "egg", 12, "each");
    const [item] = await cartOf(ana);
    const ben = await h.createUser("ben@example.com", "Ben");
    const egg = await k.ingredient(ben, "egg");

    expect((await h.get(`/api/periods/${period.id}/cart`, ben.cookies)).statusCode).toBe(404);
    const added = await add(ben, period.id, {
      kind: "ingredient",
      ingredientId: egg.id,
      amount: 99,
      unit: "each",
    });
    expect(added.statusCode).toBe(404);
    expect((await remove(ben, period.id, item!.id)).statusCode).toBe(204);
    expect(
      (await h.post(`/api/periods/${period.id}/finish`, undefined, ben.cookies)).statusCode,
    ).toBe(404);
    expect((await cook(ben, period.id, pancakes.id)).statusCode).toBe(404);

    // Nothing of Ana's moved.
    expect(await cartLines(ana)).toEqual(["egg 12 each"]);
    expect(await k.pantryOf(ana)).toEqual({ egg: "4 each" });
    expect(await statusOf(ana)).toBe("shopping");
    expect((await k.periodOf(ana, period.id)).recipes[0]?.cookedAt).toBeNull();
    expect(await h.db.select().from(pantryItems)).toHaveLength(1);
  });

  it("does not let a row id from one household be reused or removed by another", async () => {
    const egg = await k.ingredient(ana, "egg");
    const body = {
      id: randomUUID(),
      kind: "ingredient",
      ingredientId: egg.id,
      amount: 12,
      unit: "each",
    };
    await h.post(`/api/periods/${period.id}/cart`, body, ana.cookies);

    const ben = await h.createUser("ben@example.com", "Ben");
    const bens = await k.createPeriod(ben);
    const res = await h.post(`/api/periods/${bens.id}/cart`, body, ben.cookies);
    expect(res.statusCode).toBe(400);
    expect(await cartOf(ben, bens.id)).toEqual([]);
    // Nor by naming Ana's row under his own period.
    await remove(ben, bens.id, body.id);
    expect(await cartLines(ana)).toEqual(["egg 12 each"]);
  });

  it("goes by the household's own answer for a barcode, never another's", async () => {
    const ben = await h.createUser("ben@example.com", "Ben");
    const bens = await k.createPeriod(ben);
    await confirm(ana, FLOUR_BAG, "all-purpose flour", 5, "lb");

    // Ana has confirmed it; Ben has not.
    expect((await add(ben, bens.id, { kind: "scan", gtin: FLOUR_BAG })).statusCode).toBe(409);
    await confirm(ben, FLOUR_BAG, "bread flour", 2, "kg");
    await add(ben, bens.id, { kind: "scan", gtin: FLOUR_BAG });
    await add(ana, period.id, { kind: "scan", gtin: FLOUR_BAG });

    expect(await cartLines(ben, bens.id)).toEqual(["bread flour 2 kg"]);
    expect(await cartLines(ana)).toEqual(["all-purpose flour 5 lb"]);
  });

  it("does not let an extra from another household's period be ticked", async () => {
    const towels = await k.addExtra(ana, period.id, { label: "paper towels" });
    const ben = await h.createUser("ben@example.com", "Ben");
    const bens = await k.createPeriod(ben);

    expect((await add(ben, bens.id, { kind: "extra", extraId: towels })).statusCode).toBe(404);
    expect((await k.needsOf(ana, period.id)).otherItems[0]?.inCart).toBe(false);
  });

  it("shares one cart between members of a household, and says who added what", async () => {
    await planPancakes();
    const cy = await h.createUser("cy@example.com", "Cy");
    await k.join(ana, cy);

    await addIngredient(ana, "egg", 12, "each");
    await addIngredient(cy, "milk", 1, "gallon");

    const seenByAna = await cartOf(ana);
    expect(seenByAna.map((item) => [item.ingredient?.name, item.addedBy])).toEqual([
      ["milk", "Cy"],
      ["egg", "Ana"],
    ]);
    expect(await cartOf(cy)).toEqual(seenByAna);
    // Either can take the other's row out, and either can finish.
    await remove(cy, period.id, seenByAna[1]!.id);
    await finish(cy);
    expect(await k.pantryOf(ana)).toEqual({ milk: "1 gallon" });
  });
});
