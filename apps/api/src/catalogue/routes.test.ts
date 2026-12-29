import { ingredientSearchResponseSchema, type IngredientSearchResult } from "@grocery-track/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHarness, type Harness, type TestUser } from "../../test/harness";

// These run against the real seed catalogue, loaded into the test database by the
// test setup. One signed-in user is enough: the catalogue is the same for everyone.

let h: Harness;
let user: TestUser;
beforeAll(async () => {
  h = await createHarness();
  user = await h.createUser("cook@example.com");
});
afterAll(async () => {
  await h.close();
});

async function search(q: string, limit?: number): Promise<IngredientSearchResult[]> {
  const params = new URLSearchParams({ q });
  if (limit !== undefined) params.set("limit", String(limit));
  const res = await h.get(`/api/ingredients?${params}`, user.cookies);
  expect(res.statusCode, res.body).toBe(200);
  return ingredientSearchResponseSchema.parse(res.json()).ingredients;
}

const names = (results: IngredientSearchResult[]) => results.map((item) => item.name);

describe("GET /api/ingredients", () => {
  it("M2 acceptance: scallion, green onions and a misspelt spring onion find the same ingredient", async () => {
    const [byName] = await search("scallion");
    const [byPluralAlias] = await search("green onions");
    const [byTypo] = await search("sping onion");

    expect(byName?.name).toBe("scallion");
    expect(byPluralAlias?.id).toBe(byName?.id);
    expect(byTypo?.id).toBe(byName?.id);
  });

  it("says which other name matched", async () => {
    expect((await search("scallion"))[0]?.matchedAlias).toBeNull();
    expect((await search("green onion"))[0]).toMatchObject({
      name: "scallion",
      matchedAlias: "green onion",
    });
    expect((await search("sping onion"))[0]?.matchedAlias).toBe("spring onion");
  });

  it("does not report an alias when the ingredient's own name matches just as well", async () => {
    // "chicken broth" and its alias "chicken stock" both start with the query.
    const broth = (await search("chicken", 25)).find((item) => item.name === "chicken broth");
    expect(broth?.matchedAlias).toBeNull();
  });

  it("returns the facts unit conversion needs", async () => {
    const [flour] = await search("all-purpose flour");
    expect(flour).toMatchObject({
      name: "all-purpose flour",
      category: "pantry",
      defaultDimension: "mass",
      countLabel: null,
      densityGPerMl: 0.53,
      unitWeightG: null,
      assumeOnHand: false,
    });

    const [garlic] = await search("garlic");
    expect(garlic).toMatchObject({
      name: "garlic",
      defaultDimension: "count",
      countLabel: "clove",
      unitWeightG: 5,
    });

    expect((await search("salt"))[0]).toMatchObject({ name: "salt", assumeOnHand: true });
  });

  it("puts an exact alias match first: plain 'onion', 'flour', 'sugar' and 'butter'", async () => {
    expect((await search("onion"))[0]?.name).toBe("yellow onion");
    expect((await search("flour"))[0]?.name).toBe("all-purpose flour");
    expect((await search("sugar"))[0]?.name).toBe("granulated sugar");
    expect((await search("butter"))[0]?.name).toBe("butter");
  });

  it("finds ingredients as the user types", async () => {
    expect(names(await search("zuc"))).toContain("zucchini");
    expect(names(await search("chick"))).toEqual(
      expect.arrayContaining(["chicken breast", "chicken thigh", "canned chickpea"]),
    );
    // A later word starting with the query also counts.
    expect(names(await search("onio", 25))).toEqual(
      expect.arrayContaining(["yellow onion", "red onion", "white onion", "onion powder"]),
    );
  });

  it("lists an ingredient once even when several of its names match", async () => {
    const results = names(await search("bell pepper", 25));
    expect(results.filter((name) => name === "bell pepper")).toHaveLength(1);
    expect(new Set(results).size).toBe(results.length);
  });

  it("tolerates plurals, typos, capitals and stray spaces", async () => {
    expect((await search("tomatoes"))[0]?.name).toBe("tomato");
    expect((await search("brocolli"))[0]?.name).toBe("broccoli");
    expect((await search("zuchini"))[0]?.name).toBe("zucchini");
    expect((await search("  Olive   OIL "))[0]?.name).toBe("olive oil");
    expect((await search("CILANTRO"))[0]?.name).toBe("cilantro");
  });

  it("maps regional names to the catalogue's name", async () => {
    expect((await search("courgette"))[0]?.name).toBe("zucchini");
    expect((await search("aubergine"))[0]?.name).toBe("eggplant");
    expect((await search("garbanzo bean"))[0]?.name).toBe("canned chickpea");
    expect((await search("icing sugar"))[0]?.name).toBe("powdered sugar");
    expect((await search("jalapeño"))[0]?.name).toBe("jalapeno");
  });

  it("returns an empty list, not an error, when nothing is close", async () => {
    expect(await search("xqzvwk")).toEqual([]);
  });

  it("respects the limit, with a default of 10", async () => {
    expect(await search("c", 3)).toHaveLength(3);
    expect(await search("c")).toHaveLength(10);
    expect((await search("c", 25)).length).toBeGreaterThan(10);
  });

  it("treats % and _ in the query as ordinary characters", async () => {
    // As wildcards these would match everything.
    expect(await search("%")).toEqual([]);
    expect(await search("_")).toEqual([]);
    expect(await search("%%%")).toEqual([]);
    expect((await search("2% milk"))[0]?.name).toBe("milk");
  });

  it("is not open to SQL injection through the query", async () => {
    expect(await search("'; drop table ingredients; --")).toEqual([]);
    expect((await search("salt")).length).toBeGreaterThan(0);
  });

  it("requires a session", async () => {
    const res = await h.get("/api/ingredients?q=onion");
    expect(res.statusCode).toBe(401);
  });

  it("rejects a missing, empty or over-long query and a bad limit", async () => {
    const status = async (query: string) =>
      (await h.get(`/api/ingredients${query}`, user.cookies)).statusCode;

    expect(await status("")).toBe(400);
    expect(await status("?q=")).toBe(400);
    expect(await status("?q=%20%20")).toBe(400);
    expect(await status(`?q=${"a".repeat(81)}`)).toBe(400);
    expect(await status("?q=onion&limit=0")).toBe(400);
    expect(await status("?q=onion&limit=26")).toBe(400);
    expect(await status("?q=onion&limit=abc")).toBe(400);
  });

  it("gives every signed-in user the same catalogue", async () => {
    const someoneElse = await h.createUser("other@example.com");
    const res = await h.get("/api/ingredients?q=scallion", someoneElse.cookies);
    expect(res.json().ingredients[0].id).toBe((await search("scallion"))[0]?.id);
  });
});
