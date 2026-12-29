import { eq, inArray, like } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "../../test/harness";
import { ingredientAliases, ingredients } from "../db/schema";
import { SEED_INGREDIENTS, type SeedIngredient } from "./seedIngredients";
import { syncCatalogue } from "./syncCatalogue";

// The test setup has already loaded the seed. Rows these tests add are named
// "zz-test ..." and removed afterwards, so the shared catalogue stays as seeded.

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.db.delete(ingredients).where(like(ingredients.name, "zz-test%"));
  await syncCatalogue(h.db);
});
afterAll(async () => {
  await h.close();
});

async function ingredientNamed(name: string) {
  const [row] = await h.db.select().from(ingredients).where(eq(ingredients.name, name));
  return row;
}

async function ownerOfAlias(alias: string): Promise<string | undefined> {
  const [row] = await h.db
    .select({ name: ingredients.name })
    .from(ingredientAliases)
    .innerJoin(ingredients, eq(ingredients.id, ingredientAliases.ingredientId))
    .where(eq(ingredientAliases.alias, alias));
  return row?.name;
}

describe("syncCatalogue", () => {
  it("has loaded every seed ingredient and alias", async () => {
    const seedNames = SEED_INGREDIENTS.map((item) => item.name);
    const rows = await h.db
      .select({ name: ingredients.name })
      .from(ingredients)
      .where(inArray(ingredients.name, seedNames));
    expect(rows).toHaveLength(seedNames.length);

    const seedAliases = SEED_INGREDIENTS.flatMap((item) => item.aliases ?? []);
    const aliasRows = await h.db
      .select({ alias: ingredientAliases.alias })
      .from(ingredientAliases)
      .where(inArray(ingredientAliases.alias, seedAliases));
    expect(aliasRows).toHaveLength(seedAliases.length);
  });

  it("stores the seed's facts and marks seed rows reviewed", async () => {
    expect(await ingredientNamed("butter")).toMatchObject({
      category: "dairy",
      defaultDimension: "mass",
      countLabel: "stick",
      densityGPerMl: 0.96,
      unitWeightG: 113,
      assumeOnHand: false,
      reviewed: true,
    });
    expect(await ingredientNamed("salt")).toMatchObject({
      densityGPerMl: null,
      unitWeightG: null,
      assumeOnHand: true,
    });
  });

  it("changes nothing when run again", async () => {
    const before = await h.db.select().from(ingredients).orderBy(ingredients.name);
    const result = await syncCatalogue(h.db);
    const after = await h.db.select().from(ingredients).orderBy(ingredients.name);

    expect(result.ingredients).toBe(SEED_INGREDIENTS.length);
    // Same ids, same facts, and updated_at not bumped.
    expect(after).toEqual(before);
  });

  it("puts a seed ingredient's facts back if the database copy was changed", async () => {
    await h.db
      .update(ingredients)
      .set({ densityGPerMl: 9, countLabel: "brick", assumeOnHand: true, reviewed: false })
      .where(eq(ingredients.name, "butter"));
    const idBefore = (await ingredientNamed("butter"))?.id;

    await syncCatalogue(h.db);

    expect(await ingredientNamed("butter")).toMatchObject({
      id: idBefore, // the row is updated in place, so references to it survive
      densityGPerMl: 0.96,
      countLabel: "stick",
      assumeOnHand: false,
      reviewed: true,
    });
  });

  it("clears a fact that the seed no longer has", async () => {
    const seed: SeedIngredient[] = [
      {
        name: "zz-test spread",
        category: "pantry",
        dimension: "mass",
        density: 1.1,
        each: 30,
        label: "jar",
      },
    ];
    await syncCatalogue(h.db, seed);
    await syncCatalogue(h.db, [{ name: "zz-test spread", category: "pantry", dimension: "mass" }]);

    expect(await ingredientNamed("zz-test spread")).toMatchObject({
      densityGPerMl: null,
      unitWeightG: null,
      countLabel: null,
    });
  });

  it("points a seed alias back at its seed ingredient", async () => {
    const [stray] = await h.db
      .insert(ingredients)
      .values({ name: "zz-test stray", category: "other", defaultDimension: "count" })
      .returning({ id: ingredients.id });
    await h.db
      .update(ingredientAliases)
      .set({ ingredientId: stray!.id })
      .where(eq(ingredientAliases.alias, "green onion"));
    expect(await ownerOfAlias("green onion")).toBe("zz-test stray");

    await syncCatalogue(h.db);

    expect(await ownerOfAlias("green onion")).toBe("scallion");
  });

  it("leaves alone ingredients and aliases that are not in the seed", async () => {
    const [added] = await h.db
      .insert(ingredients)
      .values({
        name: "zz-test dragon fruit",
        category: "produce",
        defaultDimension: "count",
        reviewed: false,
      })
      .returning({ id: ingredients.id });
    await h.db
      .insert(ingredientAliases)
      .values({ alias: "zz-test pitaya", ingredientId: added!.id });

    await syncCatalogue(h.db);

    expect(await ingredientNamed("zz-test dragon fruit")).toMatchObject({ reviewed: false });
    expect(await ownerOfAlias("zz-test pitaya")).toBe("zz-test dragon fruit");
  });

  it("does nothing with an empty seed", async () => {
    expect(await syncCatalogue(h.db, [])).toEqual({ ingredients: 0, aliases: 0 });
  });
});

describe("catalogue table constraints", () => {
  it("refuses a name or alias that is not lower-case", async () => {
    await expect(
      h.db
        .insert(ingredients)
        .values({ name: "ZZ-Test Shouty", category: "other", defaultDimension: "count" }),
    ).rejects.toThrow();

    const scallion = await ingredientNamed("scallion");
    await expect(
      h.db.insert(ingredientAliases).values({ alias: "ZZ-Test Alias", ingredientId: scallion!.id }),
    ).rejects.toThrow();
  });

  it("refuses a zero or negative density or unit weight", async () => {
    const base = { category: "other", defaultDimension: "mass" } as const;
    await expect(
      h.db.insert(ingredients).values({ ...base, name: "zz-test zero", densityGPerMl: 0 }),
    ).rejects.toThrow();
    await expect(
      h.db.insert(ingredients).values({ ...base, name: "zz-test negative", unitWeightG: -5 }),
    ).rejects.toThrow();
  });

  it("removes an ingredient's aliases with it", async () => {
    await syncCatalogue(h.db, [
      { name: "zz-test thing", category: "other", dimension: "count", aliases: ["zz-test alias"] },
    ]);
    await h.db.delete(ingredients).where(eq(ingredients.name, "zz-test thing"));

    expect(await ownerOfAlias("zz-test alias")).toBeUndefined();
  });
});
