import {
  confirmedProductsResponseSchema,
  productLookupSchema,
  type ProductLookup,
  type Quantity,
} from "@grocery-track/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHarness, DAY, MINUTE, type Harness, type TestUser } from "../../test/harness";
import { kitchen } from "../../test/kitchen";
import { llmUsage, productOverrides, products } from "../db/schema";
import { MAPPER_VERSION, type ProductMapper, type ProductMatch } from "../llm/productMapper";
import type { ProductOptions } from "./routes";
import { ProductLookupError, type SourceProduct } from "./sources";

// Real check digits throughout: the route refuses anything else.
const KETCHUP = "00013000004664";
const CHEERIOS = "00016000275287";
const PASTA = "08076800195057";
// A label a store printed for something weighed at the counter.
const STORE_LABEL = "00212345678992";

const ketchup: SourceProduct = {
  name: "Heinz tomato ketchup",
  brand: "Heinz",
  quantity: "38 oz",
  source: "open_food_facts",
  raw: { product_name: "Heinz tomato ketchup" },
};

// A product whose name is nothing like any ingredient's.
const mystery: SourceProduct = { ...ketchup, name: "Zesty crunch mix", brand: "Acme" };

let h: Harness;
let ana: TestUser;
afterEach(async () => {
  await h.close();
});

/** Stand-ins for the outside world: a product database and a mapper that say what they are told. */
function standIns(known: Record<string, SourceProduct> = { [KETCHUP]: ketchup }) {
  const sources = vi.fn(async (gtin: string) => known[gtin] ?? null);
  const answers: Record<string, ProductMatch | null> = {};
  const mapper = {
    model: "claude-haiku-5-5",
    map: vi.fn<ProductMapper["map"]>(async (product) => {
      const match = answers[product.name ?? ""];
      return match === undefined || match === null
        ? { match: null, usage: null, failure: "no stand-in answer" }
        : { match, usage: { model: "claude-haiku-5-5", inputTokens: 2000, outputTokens: 30 } };
    }),
  };
  return { sources, mapper, answers };
}

async function start(options: Partial<ProductOptions> = {}, verified = true) {
  h = await createHarness({ products: options });
  ana = await h.createUser("ana@example.com", "Ana");
  if (verified) await h.verify(ana);
}

async function lookup(user: TestUser, code: string): Promise<ProductLookup> {
  const res = await h.get(`/api/products/${code}`, user.cookies);
  expect(res.statusCode, res.body).toBe(200);
  return productLookupSchema.parse(res.json());
}

function confirm(user: TestUser, code: string, body: object) {
  return h.app.inject({
    method: "PUT",
    url: `/api/products/${code}/override`,
    payload: body,
    cookies: user.cookies,
  });
}

const usageRows = () => h.db.select().from(llmUsage);
const size = (amount: number, unit: Quantity["unit"]): Quantity => ({ amount, unit });

describe("looking a barcode up", () => {
  it("answers from the product database, accepting any valid form of the number", async () => {
    const { sources } = standIns();
    await start({ sources });

    for (const code of ["00013000004664", "0013000004664", "013000004664"]) {
      expect(await lookup(ana, code)).toMatchObject({
        gtin: KETCHUP,
        outcome: "found",
        product: { name: "Heinz tomato ketchup", brand: "Heinz", quantity: "38 oz" },
        confirmed: false,
      });
    }
    // Kept in the products table after the first: the source is asked once.
    expect(sources).toHaveBeenCalledTimes(1);
    expect(sources).toHaveBeenCalledWith(KETCHUP);
    const [row] = await h.db.select().from(products).where(eq(products.gtin, KETCHUP));
    expect(row).toMatchObject({ name: "Heinz tomato ketchup", source: "open_food_facts" });
  });

  it("rejects a number with a wrong check digit without looking it up", async () => {
    const { sources } = standIns();
    await start({ sources });
    const res = await h.get("/api/products/013000004665", ana.cookies);
    expect(res.statusCode).toBe(400);
    expect(sources).not.toHaveBeenCalled();
  });

  it("says not found, and does not ask again for ten minutes", async () => {
    const { sources } = standIns({});
    await start({ sources });

    expect(await lookup(ana, KETCHUP)).toEqual({
      gtin: KETCHUP,
      outcome: "not_found",
      product: null,
      ingredient: null,
      package: null,
      confirmed: false,
    });
    h.advance(9 * MINUTE);
    await lookup(ana, KETCHUP);
    expect(sources).toHaveBeenCalledTimes(1);

    h.advance(2 * MINUTE);
    await lookup(ana, KETCHUP);
    expect(sources).toHaveBeenCalledTimes(2);
  });

  it("says unavailable when the databases cannot be reached, and asks again next time", async () => {
    const sources = vi
      .fn<(gtin: string) => Promise<SourceProduct | null>>()
      .mockRejectedValueOnce(new ProductLookupError("down"))
      .mockResolvedValueOnce(ketchup);
    await start({ sources });

    expect((await lookup(ana, KETCHUP)).outcome).toBe("unavailable");
    expect((await lookup(ana, KETCHUP)).outcome).toBe("found");
  });

  it("never looks up a label a store printed itself", async () => {
    const { sources } = standIns();
    await start({ sources });
    expect(await lookup(ana, STORE_LABEL)).toMatchObject({ outcome: "store_code", product: null });
    expect(sources).not.toHaveBeenCalled();
  });

  it("knows only stored barcodes when no product database is configured", async () => {
    await start();
    expect((await lookup(ana, KETCHUP)).outcome).toBe("not_found");
  });

  it("allows only so many lookups per person", async () => {
    const { sources } = standIns();
    await start({ sources, lookupsPerUser: [2, MINUTE] });
    await lookup(ana, KETCHUP);
    await lookup(ana, KETCHUP);
    expect((await h.get(`/api/products/${KETCHUP}`, ana.cookies)).statusCode).toBe(429);

    const ben = await h.createUser("ben@example.com", "Ben");
    expect((await h.get(`/api/products/${KETCHUP}`, ben.cookies)).statusCode).toBe(200);
  });
});

describe("suggesting the ingredient", () => {
  it("asks the mapper once per product, for everyone, and meters the call", async () => {
    const { sources, mapper, answers } = standIns();
    answers["Heinz tomato ketchup"] = { ingredientName: "ketchup", package: null };
    await start({ sources, mapper });

    const found = await lookup(ana, KETCHUP);
    expect(found.ingredient?.name).toBe("ketchup");
    // The printed size, read by rule: ketchup is kept by weight, and ounces are a weight.
    expect(found.package).toEqual(size(38, "oz"));
    expect(found.confirmed).toBe(false);

    const [product, names] = mapper.map.mock.calls[0]!;
    expect(product).toEqual({ name: "Heinz tomato ketchup", brand: "Heinz", quantity: "38 oz" });
    expect(names).toContain("ketchup");
    expect(names).toContain("all-purpose flour");

    const usage = await usageRows();
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({
      userId: ana.me.user.id,
      kind: "product_map",
      model: "claude-haiku-5-5",
      inputTokens: 2000,
      outputTokens: 30,
      // 2000 × $0.10 + 30 × $0.50 per million tokens.
      costMicroUsd: 215,
    });

    // Another household scanning the same product: the stored answer, no call.
    const ben = await h.createUser("ben@example.com", "Ben");
    await h.verify(ben);
    expect((await lookup(ben, KETCHUP)).ingredient?.name).toBe("ketchup");
    expect(mapper.map).toHaveBeenCalledTimes(1);
    expect(await usageRows()).toHaveLength(1);
  });

  it("makes one call when two people scan the same new product at once", async () => {
    const { sources, mapper, answers } = standIns();
    answers["Heinz tomato ketchup"] = { ingredientName: "ketchup", package: null };
    await start({ sources, mapper });
    await lookup(ana, CHEERIOS);

    const both = await Promise.all([lookup(ana, KETCHUP), lookup(ana, KETCHUP)]);
    expect(both.map((found) => found.ingredient?.name)).toEqual(["ketchup", "ketchup"]);
    expect(mapper.map).toHaveBeenCalledTimes(1);
  });

  it("suggests nothing when the mapper names something not in the catalogue", async () => {
    const { sources, mapper, answers } = standIns();
    answers["Heinz tomato ketchup"] = { ingredientName: "unobtainium", package: null };
    await start({ sources, mapper });

    expect((await lookup(ana, KETCHUP)).ingredient).toBeNull();
    // Still an answer: it is kept, and the mapper is not asked again.
    await lookup(ana, KETCHUP);
    expect(mapper.map).toHaveBeenCalledTimes(1);
    const [row] = await h.db.select().from(products).where(eq(products.gtin, KETCHUP));
    expect(row).toMatchObject({ ingredientId: null, mapperVersion: MAPPER_VERSION });
  });

  it("uses the mapper's package size only when the printed one cannot be read", async () => {
    const { sources, mapper, answers } = standIns({
      [KETCHUP]: { ...ketchup, quantity: "family size, about 2 lb" },
      [CHEERIOS]: { ...ketchup, name: "Ketchup twin pack", quantity: "38 oz" },
    });
    answers["Heinz tomato ketchup"] = { ingredientName: "ketchup", package: size(2, "lb") };
    answers["Ketchup twin pack"] = { ingredientName: "ketchup", package: size(76, "oz") };
    await start({ sources, mapper });

    expect((await lookup(ana, KETCHUP)).package).toEqual(size(2, "lb"));
    expect((await lookup(ana, CHEERIOS)).package).toEqual(size(38, "oz"));
  });

  it("gives no package size in a unit that cannot be compared for the ingredient", async () => {
    // Spinach is kept by weight and has no density: cups of it mean nothing here.
    const { sources, mapper, answers } = standIns({
      [KETCHUP]: { ...ketchup, name: "Baby spinach", brand: null, quantity: "5 cups" },
    });
    answers["Baby spinach"] = { ingredientName: "spinach", package: size(5, "cup") };
    await start({ sources, mapper });

    const found = await lookup(ana, KETCHUP);
    expect(found.ingredient?.name).toBe("spinach");
    expect(found.package).toBeNull();
  });

  it("does not call the mapper for someone whose email is unconfirmed", async () => {
    const { sources, mapper, answers } = standIns({ [KETCHUP]: mystery });
    answers["Zesty crunch mix"] = { ingredientName: "ketchup", package: null };
    await start({ sources, mapper }, false);

    const found = await lookup(ana, KETCHUP);
    expect(found).toMatchObject({ outcome: "found", ingredient: null, package: size(38, "oz") });
    expect(mapper.map).not.toHaveBeenCalled();
    expect(await usageRows()).toHaveLength(0);

    // Once confirmed, the product is mapped on the next scan.
    await h.verify(ana);
    expect((await lookup(ana, KETCHUP)).ingredient?.name).toBe("ketchup");
  });

  it("stops at the daily limit per person, and starts again a day later", async () => {
    const known = {
      [KETCHUP]: { ...ketchup, name: "A" },
      [CHEERIOS]: { ...ketchup, name: "B" },
      [PASTA]: { ...ketchup, name: "C" },
    };
    const { sources, mapper, answers } = standIns(known);
    for (const name of ["A", "B", "C"])
      answers[name] = { ingredientName: "ketchup", package: null };
    await start({ sources, mapper, llmLimits: { productMapsPerUserPerDay: 2 } });

    expect((await lookup(ana, KETCHUP)).ingredient?.name).toBe("ketchup");
    expect((await lookup(ana, CHEERIOS)).ingredient?.name).toBe("ketchup");
    // Over the limit: the product is still found, just with no suggestion.
    expect(await lookup(ana, PASTA)).toMatchObject({ outcome: "found", ingredient: null });
    expect(mapper.map).toHaveBeenCalledTimes(2);

    h.advance(DAY + MINUTE);
    expect((await lookup(ana, PASTA)).ingredient?.name).toBe("ketchup");
  });

  it("stops when the month's budget is spent", async () => {
    const { sources, mapper, answers } = standIns({ [KETCHUP]: mystery });
    answers["Zesty crunch mix"] = { ingredientName: "ketchup", package: null };
    await start({ sources, mapper, llmLimits: { monthlyBudgetMicroUsd: 0 } });

    expect((await lookup(ana, KETCHUP)).ingredient).toBeNull();
    expect(mapper.map).not.toHaveBeenCalled();
  });

  it("counts a failed call against the limit, and tries again on the next scan", async () => {
    const { sources, mapper, answers } = standIns({ [KETCHUP]: mystery });
    await start({ sources, mapper });

    expect(await lookup(ana, KETCHUP)).toMatchObject({ outcome: "found", ingredient: null });
    const usage = await usageRows();
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ kind: "product_map", costMicroUsd: 0 });

    answers["Zesty crunch mix"] = { ingredientName: "ketchup", package: null };
    expect((await lookup(ana, KETCHUP)).ingredient?.name).toBe("ketchup");
    expect(mapper.map).toHaveBeenCalledTimes(2);
  });

  it("with no mapper, still suggests a product whose name is an ingredient's", async () => {
    const { sources } = standIns({
      [PASTA]: { ...ketchup, name: "Spaghetti", brand: "Barilla", quantity: "16 oz" },
      // "tomato ketchup" is another name for ketchup in the catalogue.
      [KETCHUP]: ketchup,
      [CHEERIOS]: mystery,
    });
    await start({ sources });

    expect(await lookup(ana, PASTA)).toMatchObject({
      ingredient: { name: "spaghetti" },
      package: size(16, "oz"),
      confirmed: false,
    });
    expect((await lookup(ana, KETCHUP)).ingredient?.name).toBe("ketchup");
    // Nothing close enough: no suggestion, rather than a loose one.
    expect((await lookup(ana, CHEERIOS)).ingredient).toBeNull();
    expect(await usageRows()).toHaveLength(0);
  });
});

describe("a household's own answer", () => {
  it("is final for that household, and stops anything outside being asked", async () => {
    const { sources, mapper, answers } = standIns();
    answers["Heinz tomato ketchup"] = { ingredientName: "ketchup", package: null };
    await start({ sources, mapper });
    const k = kitchen(h);
    const tomato = await k.ingredient(ana, "tomato paste");

    // Ana's household uses this bottle as something else, and says it holds 1 kg.
    const res = await confirm(ana, KETCHUP, { ingredientId: tomato.id, amount: 1, unit: "kg" });
    expect(res.statusCode, res.body).toBe(200);
    expect(productLookupSchema.parse(res.json())).toMatchObject({
      gtin: KETCHUP,
      ingredient: { name: "tomato paste" },
      package: size(1, "kg"),
      confirmed: true,
    });
    expect(sources).not.toHaveBeenCalled();

    expect(await lookup(ana, KETCHUP)).toMatchObject({
      outcome: "not_found",
      ingredient: { name: "tomato paste" },
      package: size(1, "kg"),
      confirmed: true,
    });
    expect(sources).not.toHaveBeenCalled();
    expect(mapper.map).not.toHaveBeenCalled();
  });

  it("can be changed, and is kept as one row", async () => {
    await start();
    const k = kitchen(h);
    const egg = await k.ingredient(ana, "egg");
    await confirm(ana, CHEERIOS, { ingredientId: egg.id, amount: 12, unit: "each" });
    await confirm(ana, CHEERIOS, { ingredientId: egg.id, amount: 18, unit: "each" });

    expect((await lookup(ana, CHEERIOS)).package).toEqual(size(18, "each"));
    expect(await h.db.select().from(productOverrides)).toHaveLength(1);
  });

  it("shows the product's details alongside when a database knows it", async () => {
    const { sources } = standIns();
    await start({ sources });
    const k = kitchen(h);
    await lookup(ana, KETCHUP);
    const ketchupIngredient = await k.ingredient(ana, "ketchup");
    const res = await confirm(ana, KETCHUP, {
      ingredientId: ketchupIngredient.id,
      amount: 38,
      unit: "oz",
    });
    expect(productLookupSchema.parse(res.json())).toMatchObject({
      outcome: "found",
      product: { name: "Heinz tomato ketchup" },
      confirmed: true,
    });
  });

  it("must be in a unit that can be compared for the ingredient (rule 3)", async () => {
    await start();
    const k = kitchen(h);
    const spinach = await k.ingredient(ana, "spinach");
    const res = await confirm(ana, KETCHUP, { ingredientId: spinach.id, amount: 5, unit: "cup" });
    expect(res.statusCode).toBe(400);
    expect(res.json().fields.unit).toContain("g, kg, oz, lb");
    expect(await h.db.select().from(productOverrides)).toHaveLength(0);
  });

  it("validates what is saved", async () => {
    await start();
    const k = kitchen(h);
    const egg = await k.ingredient(ana, "egg");
    const good = { ingredientId: egg.id, amount: 12, unit: "each" };

    const bad: [string, object][] = [
      [KETCHUP, { ...good, amount: 0 }],
      [KETCHUP, { ...good, amount: -1 }],
      [KETCHUP, { ...good, amount: 1e9 }],
      [KETCHUP, { ...good, unit: "handful" }],
      [KETCHUP, { ...good, ingredientId: "not-a-uuid" }],
      [KETCHUP, { ...good, ingredientId: "00000000-0000-4000-8000-000000000000" }],
      [KETCHUP, {}],
      ["013000004665", good],
      // A store's own label is different every time: nothing to remember.
      [STORE_LABEL, good],
    ];
    for (const [code, body] of bad) {
      expect((await confirm(ana, code, body)).statusCode, JSON.stringify([code, body])).toBe(400);
    }
    expect(await h.db.select().from(productOverrides)).toHaveLength(0);
  });

  it("never writes to the shared products table", async () => {
    const { sources } = standIns();
    await start({ sources });
    const k = kitchen(h);
    await lookup(ana, KETCHUP);
    const before = await h.db.select().from(products);
    const egg = await k.ingredient(ana, "egg");
    await confirm(ana, KETCHUP, { ingredientId: egg.id, amount: 12, unit: "each" });
    await confirm(ana, CHEERIOS, { ingredientId: egg.id, amount: 12, unit: "each" });
    expect(await h.db.select().from(products)).toEqual(before);
  });
});

describe("the barcodes a household has confirmed", () => {
  async function confirmedOf(user: TestUser): Promise<ProductLookup[]> {
    const res = await h.get("/api/products/confirmed", user.cookies);
    expect(res.statusCode, res.body).toBe(200);
    return confirmedProductsResponseSchema.parse(res.json()).products;
  }

  it("starts empty", async () => {
    await start();
    expect(await confirmedOf(ana)).toEqual([]);
  });

  it("lists each one as a lookup of it would answer, the latest first", async () => {
    const { sources } = standIns();
    await start({ sources });
    const k = kitchen(h);
    const ketchupId = (await k.ingredient(ana, "ketchup")).id;
    const pastaId = (await k.ingredient(ana, "spaghetti")).id;
    // The ketchup is looked up first, so a product database has named it.
    await lookup(ana, KETCHUP);
    await confirm(ana, KETCHUP, { ingredientId: ketchupId, amount: 38, unit: "oz" });
    h.advance(MINUTE);
    await confirm(ana, PASTA, { ingredientId: pastaId, amount: 500, unit: "g" });

    const list = await confirmedOf(ana);
    expect(list.map((product) => product.gtin)).toEqual([PASTA, KETCHUP]);
    expect(list).toEqual([await lookup(ana, PASTA), await lookup(ana, KETCHUP)]);
    expect(list[1]).toMatchObject({
      outcome: "found",
      product: { name: "Heinz tomato ketchup" },
      ingredient: { name: "ketchup" },
      package: size(38, "oz"),
      confirmed: true,
    });
    // Reading the list asks nothing outside.
    expect(sources).toHaveBeenCalledTimes(1);
  });

  it("is each household's own", async () => {
    await start();
    const k = kitchen(h);
    const egg = await k.ingredient(ana, "egg");
    await confirm(ana, KETCHUP, { ingredientId: egg.id, amount: 12, unit: "each" });

    const ben = await h.createUser("ben@example.com", "Ben");
    expect(await confirmedOf(ben)).toEqual([]);
    const cy = await h.createUser("cy@example.com", "Cy");
    await k.join(ana, cy);
    expect((await confirmedOf(cy)).map((product) => product.gtin)).toEqual([KETCHUP]);
  });
});

describe("household isolation", () => {
  it("requires a session", async () => {
    await start();
    expect((await h.get(`/api/products/${KETCHUP}`)).statusCode).toBe(401);
    expect((await h.get("/api/products/confirmed")).statusCode).toBe(401);
    const anonymous = { ...ana, cookies: {} };
    const res = await confirm(anonymous, KETCHUP, { ingredientId: "x", amount: 1, unit: "g" });
    expect(res.statusCode).toBe(401);
  });

  it("keeps one household's answer from another", async () => {
    const { sources } = standIns();
    await start({ sources });
    const k = kitchen(h);
    const ben = await h.createUser("ben@example.com", "Ben");
    const egg = await k.ingredient(ana, "egg");
    await confirm(ana, KETCHUP, { ingredientId: egg.id, amount: 12, unit: "each" });

    // Ben sees what the database says, unconfirmed, and nothing of Ana's answer.
    const bens = await lookup(ben, KETCHUP);
    expect(bens).toMatchObject({ outcome: "found", confirmed: false });
    expect(bens.ingredient?.name).not.toBe("egg");
    expect(bens.package).toEqual(size(38, "oz"));

    // And his own answer leaves hers alone.
    const flour = await k.ingredient(ben, "all-purpose flour");
    await confirm(ben, KETCHUP, { ingredientId: flour.id, amount: 5, unit: "lb" });
    expect((await lookup(ana, KETCHUP)).ingredient?.name).toBe("egg");
    expect((await lookup(ben, KETCHUP)).ingredient?.name).toBe("all-purpose flour");
  });

  it("shares an answer between members of a household", async () => {
    await start();
    const k = kitchen(h);
    const egg = await k.ingredient(ana, "egg");
    await confirm(ana, KETCHUP, { ingredientId: egg.id, amount: 12, unit: "each" });

    const cy = await h.createUser("cy@example.com", "Cy");
    await k.join(ana, cy);
    expect(await lookup(cy, KETCHUP)).toMatchObject({ confirmed: true, package: size(12, "each") });
  });
});
