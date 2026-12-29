import {
  ingredientSearchResponseSchema,
  pantryItemSchema,
  pantryResponseSchema,
  type Ingredient,
  type PantryItem,
} from "@grocery-track/shared";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness, type TestUser } from "../../test/harness";
import { pantryItems } from "../db/schema";

let h: Harness;
let ana: TestUser;
beforeEach(async () => {
  h = await createHarness();
  ana = await h.createUser("ana@example.com", "Ana");
});
afterEach(async () => {
  await h.close();
});

/** Looks an ingredient up in the seed catalogue by its exact name. */
async function ingredient(name: string): Promise<Ingredient> {
  const res = await h.get(`/api/ingredients?q=${encodeURIComponent(name)}`, ana.cookies);
  const found = ingredientSearchResponseSchema
    .parse(res.json())
    .ingredients.find((item) => item.name === name);
  if (!found) throw new Error(`no seed ingredient named ${name}`);
  return found;
}

function set(user: TestUser, ingredientId: string, amount: number, unit: string) {
  return h.app.inject({
    method: "PUT",
    url: `/api/pantry/${ingredientId}`,
    payload: { amount, unit },
    cookies: user.cookies,
  });
}

function adjust(user: TestUser, ingredientId: string, amount: number, unit: string) {
  return h.post(`/api/pantry/${ingredientId}/adjust`, { amount, unit }, user.cookies);
}

function remove(user: TestUser, ingredientId: string) {
  return h.app.inject({
    method: "DELETE",
    url: `/api/pantry/${ingredientId}`,
    cookies: user.cookies,
  });
}

async function pantryOf(user: TestUser): Promise<PantryItem[]> {
  const res = await h.get("/api/pantry", user.cookies);
  expect(res.statusCode).toBe(200);
  return pantryResponseSchema.parse(res.json()).items;
}

const CUP_ML = 236.5882365;
const LB_G = 453.59237;

describe("setting an amount", () => {
  it("starts empty", async () => {
    expect(await pantryOf(ana)).toEqual([]);
  });

  it("stores what was entered and the same amount in the base unit", async () => {
    const flour = await ingredient("all-purpose flour");
    const res = await set(ana, flour.id, 5, "lb");

    expect(res.statusCode).toBe(200);
    const item = pantryItemSchema.parse(res.json());
    expect(item).toMatchObject({ amount: 5, unit: "lb" });
    expect(item.baseAmount).toBeCloseTo(5 * LB_G, 2);
    expect(item.ingredient).toMatchObject({ name: "all-purpose flour", densityGPerMl: 0.53 });

    expect(await pantryOf(ana)).toHaveLength(1);
  });

  it("normalises an amount in another dimension: 2 cups of flour is stored as grams", async () => {
    const flour = await ingredient("all-purpose flour");
    const item = pantryItemSchema.parse((await set(ana, flour.id, 2, "cup")).json());

    expect(item).toMatchObject({ amount: 2, unit: "cup" });
    expect(item.baseAmount).toBeCloseTo(2 * CUP_ML * 0.53, 2);
  });

  it("replaces the earlier amount and unit", async () => {
    const milk = await ingredient("milk");
    await set(ana, milk.id, 1, "gallon");
    await set(ana, milk.id, 1, "quart");

    const [item] = await pantryOf(ana);
    expect(item).toMatchObject({ amount: 1, unit: "quart" });
    expect(item?.baseAmount).toBeCloseTo(946.353, 2);
  });

  it("accepts zero, for something that has run out but stays on the list", async () => {
    const eggs = await ingredient("egg");
    expect((await set(ana, eggs.id, 0, "each")).statusCode).toBe(200);
    expect((await pantryOf(ana))[0]).toMatchObject({ amount: 0, baseAmount: 0 });
  });

  it("lists items by ingredient name", async () => {
    for (const name of ["milk", "egg", "butter"]) {
      const item = await ingredient(name);
      await set(ana, item.id, 1, item.defaultDimension === "volume" ? "cup" : "each");
    }
    expect((await pantryOf(ana)).map((item) => item.ingredient.name)).toEqual([
      "butter",
      "egg",
      "milk",
    ]);
  });
});

describe("M3 acceptance: amounts in different units combine correctly", () => {
  it("weight added to volume: 2 cups of flour plus 1 lb", async () => {
    const flour = await ingredient("all-purpose flour");
    await set(ana, flour.id, 2, "cup");
    const item = pantryItemSchema.parse((await adjust(ana, flour.id, 1, "lb")).json());

    const grams = 2 * CUP_ML * 0.53 + LB_G; // about 704 g
    expect(item.baseAmount).toBeCloseTo(grams, 1);
    // The row stays in cups, the unit it was kept in.
    expect(item.unit).toBe("cup");
    expect(item.amount).toBeCloseTo(grams / (CUP_ML * 0.53), 2); // about 5.62 cups
  });

  it("volume added to weight: 1 lb of butter plus 4 tbsp", async () => {
    const butter = await ingredient("butter");
    await set(ana, butter.id, 1, "lb");
    const item = pantryItemSchema.parse((await adjust(ana, butter.id, 4, "tbsp")).json());

    const grams = LB_G + 4 * 14.78676478125 * 0.96;
    expect(item.baseAmount).toBeCloseTo(grams, 1);
    expect(item).toMatchObject({ unit: "lb" });
    expect(item.amount).toBeCloseTo(grams / LB_G, 2);
  });

  it("weight added to a count: 3 onions plus 1 lb is about 6 onions", async () => {
    const onion = await ingredient("yellow onion");
    await set(ana, onion.id, 3, "each");
    const item = pantryItemSchema.parse((await adjust(ana, onion.id, 1, "lb")).json());

    expect(item.unit).toBe("each");
    expect(item.amount).toBeCloseTo(3 + LB_G / 150, 2);
    expect(item.baseAmount).toBeCloseTo(3 + LB_G / 150, 2);
  });

  it("a count added to weight: 1 lb of butter plus 2 sticks", async () => {
    const butter = await ingredient("butter");
    await set(ana, butter.id, 1, "lb");
    const item = pantryItemSchema.parse((await adjust(ana, butter.id, 2, "each")).json());

    expect(item.baseAmount).toBeCloseTo(LB_G + 226, 1);
  });

  it("the same dimension in different units: 500 g of rice plus 2 lb", async () => {
    const rice = await ingredient("white rice");
    await set(ana, rice.id, 500, "g");
    const item = pantryItemSchema.parse((await adjust(ana, rice.id, 2, "lb")).json());

    expect(item).toMatchObject({ unit: "g" });
    expect(item.amount).toBeCloseTo(500 + 2 * LB_G, 1);
  });

  it("several additions in a row keep adding up", async () => {
    const sugar = await ingredient("granulated sugar");
    await adjust(ana, sugar.id, 1, "lb");
    await adjust(ana, sugar.id, 1, "cup");
    await adjust(ana, sugar.id, 100, "g");
    const [item] = await pantryOf(ana);

    expect(item?.baseAmount).toBeCloseTo(LB_G + CUP_ML * 0.85 + 100, 1);
    expect(item?.unit).toBe("lb"); // the unit of the first entry
  });
});

describe("adjusting", () => {
  it("creates the row when adding something that was not in the pantry", async () => {
    const eggs = await ingredient("egg");
    const res = await adjust(ana, eggs.id, 12, "each");

    expect(res.statusCode).toBe(200);
    expect(pantryItemSchema.parse(res.json())).toMatchObject({ amount: 12, unit: "each" });
  });

  it("takes away with a negative amount", async () => {
    const eggs = await ingredient("egg");
    await set(ana, eggs.id, 12, "each");
    const item = pantryItemSchema.parse((await adjust(ana, eggs.id, -1, "each")).json());

    expect(item).toMatchObject({ amount: 11, baseAmount: 11 });
  });

  it("never goes below zero", async () => {
    const eggs = await ingredient("egg");
    await set(ana, eggs.id, 2, "each");
    const item = pantryItemSchema.parse((await adjust(ana, eggs.id, -5, "each")).json());

    expect(item).toMatchObject({ amount: 0, baseAmount: 0 });
  });

  it("stays exact through repeated quarter-pound steps", async () => {
    const beef = await ingredient("ground beef");
    await set(ana, beef.id, 1, "lb");
    for (let i = 0; i < 8; i++) await adjust(ana, beef.id, 0.25, "lb");
    for (let i = 0; i < 4; i++) await adjust(ana, beef.id, -0.25, "lb");

    expect((await pantryOf(ana))[0]?.amount).toBeCloseTo(2, 2);
  });

  it("answers 404 when taking from something that is not in the pantry", async () => {
    const eggs = await ingredient("egg");
    const res = await adjust(ana, eggs.id, -1, "each");

    expect(res.statusCode).toBe(404);
    expect(await pantryOf(ana)).toEqual([]);
  });

  it("counts both changes when two arrive at once", async () => {
    const eggs = await ingredient("egg");
    await set(ana, eggs.id, 10, "each");
    await Promise.all([
      adjust(ana, eggs.id, 1, "each"),
      adjust(ana, eggs.id, 1, "each"),
      adjust(ana, eggs.id, 1, "each"),
      adjust(ana, eggs.id, -1, "each"),
    ]);

    expect((await pantryOf(ana))[0]?.amount).toBe(12);
  });

  it("makes one row when the same new ingredient is added twice at once", async () => {
    const eggs = await ingredient("egg");
    const results = await Promise.all([
      adjust(ana, eggs.id, 6, "each"),
      adjust(ana, eggs.id, 6, "each"),
    ]);

    expect(results.map((res) => res.statusCode)).toEqual([200, 200]);
    const items = await pantryOf(ana);
    expect(items).toHaveLength(1);
    expect(items[0]?.amount).toBe(12);
  });
});

describe("units that cannot be compared are refused, not guessed (rule 3)", () => {
  it("refuses a volume for an ingredient with no density, and says what to use", async () => {
    const spinach = await ingredient("spinach");
    const res = await set(ana, spinach.id, 2, "cup");

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain("spinach is kept by weight");
    expect(res.json().error).toContain("g, kg, oz, lb");
    expect(res.json().fields.unit).toBeDefined();
    expect(await pantryOf(ana)).toEqual([]);
  });

  it("refuses a count for an ingredient with no unit weight", async () => {
    const flour = await ingredient("all-purpose flour");
    expect((await set(ana, flour.id, 2, "each")).statusCode).toBe(400);
  });

  it("refuses a weight for a counted ingredient with no unit weight", async () => {
    const cilantro = await ingredient("cilantro");
    expect((await set(ana, cilantro.id, 100, "g")).statusCode).toBe(400);
    expect((await set(ana, cilantro.id, 1, "each")).statusCode).toBe(200);
  });

  it("refuses to add an incomparable amount to an existing row, leaving it unchanged", async () => {
    const spinach = await ingredient("spinach");
    await set(ana, spinach.id, 10, "oz");
    const res = await adjust(ana, spinach.id, 2, "cup");

    expect(res.statusCode).toBe(400);
    expect((await pantryOf(ana))[0]).toMatchObject({ amount: 10, unit: "oz" });
  });
});

describe("validation", () => {
  it("rejects bad amounts and units", async () => {
    const eggs = await ingredient("egg");
    expect((await set(ana, eggs.id, -1, "each")).statusCode).toBe(400);
    expect((await set(ana, eggs.id, 1_000_000, "each")).statusCode).toBe(400);
    expect((await set(ana, eggs.id, 1, "dozen")).statusCode).toBe(400);
    expect((await adjust(ana, eggs.id, 0, "each")).statusCode).toBe(400);

    const asText = await h.app.inject({
      method: "PUT",
      url: `/api/pantry/${eggs.id}`,
      payload: { amount: "12", unit: "each" },
      cookies: ana.cookies,
    });
    expect(asText.statusCode).toBe(400);
    expect(asText.json().fields.amount).toBeDefined();
  });

  it("answers 404 for an ingredient that does not exist and 400 for a malformed id", async () => {
    const missing = "00000000-0000-4000-8000-000000000000";
    expect((await set(ana, missing, 1, "each")).statusCode).toBe(404);
    expect((await adjust(ana, missing, 1, "each")).statusCode).toBe(404);
    expect((await set(ana, "not-a-uuid", 1, "each")).statusCode).toBe(400);
    expect((await adjust(ana, "not-a-uuid", 1, "each")).statusCode).toBe(400);
    expect((await remove(ana, "not-a-uuid")).statusCode).toBe(400);
  });
});

describe("removing", () => {
  it("takes the ingredient out of the pantry", async () => {
    const eggs = await ingredient("egg");
    await set(ana, eggs.id, 12, "each");

    expect((await remove(ana, eggs.id)).statusCode).toBe(204);
    expect(await pantryOf(ana)).toEqual([]);
  });

  it("is not an error when the ingredient was not there", async () => {
    const eggs = await ingredient("egg");
    expect((await remove(ana, eggs.id)).statusCode).toBe(204);
  });
});

describe("household isolation", () => {
  it("requires a session for every pantry route", async () => {
    const eggs = await ingredient("egg");
    const anonymous = { email: "", cookies: {}, me: ana.me };

    expect((await h.get("/api/pantry")).statusCode).toBe(401);
    expect((await set(anonymous, eggs.id, 1, "each")).statusCode).toBe(401);
    expect((await adjust(anonymous, eggs.id, 1, "each")).statusCode).toBe(401);
    expect((await remove(anonymous, eggs.id)).statusCode).toBe(401);
  });

  it("keeps each household's pantry separate, even for the same ingredient", async () => {
    const ben = await h.createUser("ben@example.com", "Ben");
    const eggs = await ingredient("egg");
    const milk = await ingredient("milk");
    await set(ana, eggs.id, 12, "each");
    await set(ana, milk.id, 1, "gallon");
    await set(ben, eggs.id, 3, "each");

    expect((await pantryOf(ana)).map((item) => [item.ingredient.name, item.amount])).toEqual([
      ["egg", 12],
      ["milk", 1],
    ]);
    expect((await pantryOf(ben)).map((item) => [item.ingredient.name, item.amount])).toEqual([
      ["egg", 3],
    ]);
  });

  it("does not let another household change or remove an item", async () => {
    const ben = await h.createUser("ben@example.com", "Ben");
    const eggs = await ingredient("egg");
    await set(ana, eggs.id, 12, "each");

    // Ben's requests act on Ben's own pantry, where there are no eggs.
    expect((await adjust(ben, eggs.id, -12, "each")).statusCode).toBe(404);
    expect((await remove(ben, eggs.id)).statusCode).toBe(204);
    await set(ben, eggs.id, 0, "each");

    expect((await pantryOf(ana))[0]).toMatchObject({ amount: 12 });
  });

  it("shares one pantry between members of a household", async () => {
    const ben = await h.createUser("ben@example.com", "Ben");
    const eggs = await ingredient("egg");
    await set(ana, eggs.id, 12, "each");

    const invite = await h.post("/api/household/invites", undefined, ana.cookies);
    const token = invite.json().url.split("/invite/")[1];
    await h.post(`/api/invites/${token}/accept`, undefined, ben.cookies);

    expect((await pantryOf(ben))[0]).toMatchObject({ amount: 12 });
    await adjust(ben, eggs.id, -2, "each");
    expect((await pantryOf(ana))[0]).toMatchObject({ amount: 10 });
  });

  it("deletes a household's pantry with the household", async () => {
    const ben = await h.createUser("ben@example.com", "Ben");
    const eggs = await ingredient("egg");
    await set(ben, eggs.id, 3, "each");
    const benHousehold = ben.me.household.id;

    // Ben, the only member, leaves for Ana's household; his old one is deleted.
    const invite = await h.post("/api/household/invites", undefined, ana.cookies);
    const token = invite.json().url.split("/invite/")[1];
    await h.post(`/api/invites/${token}/accept`, undefined, ben.cookies);

    const left = await h.db
      .select()
      .from(pantryItems)
      .where(eq(pantryItems.householdId, benHousehold));
    expect(left).toEqual([]);
  });
});
