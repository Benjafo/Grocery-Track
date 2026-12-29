import {
  ingredientSearchResponseSchema,
  recipeDraftSchema,
  recipeListResponseSchema,
  recipeSchema,
  type RecipeDraft,
  type RecipeSaveRequest,
} from "@grocery-track/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { createHarness, DAY, type Harness, type TestUser } from "../../test/harness";
import { ingredients, llmUsage, recipeIngredients, recipes, recipeSources } from "../db/schema";
import type { LineReader, LineReading, ReadEntry } from "../llm/lineReader";
import { GuardedFetchError, type FetchFailure, type GuardedFetch } from "../net/guardedFetch";
import type { RecipeOptions } from "./routes";

let h: Harness;
afterEach(async () => {
  await h.close();
});

// ---- Stand-ins for the network and the LLM. Tests never use either. ----

const STEW_URL = "https://recipes.example/bean-stew";
const STEW_LINES = [
  "2 cups all-purpose flour",
  "1 large onion, diced",
  "2 (15 oz) cans black beans, drained",
  "salt and pepper, to taste",
  "For the sauce:",
  "1 tbsp zz-test gochujang paste (optional)",
];

function recipePage(lines: string[] = STEW_LINES): string {
  const data = {
    "@context": "https://schema.org",
    "@type": "Recipe",
    name: "Bean stew",
    recipeYield: "4 servings",
    image: "https://cdn.example/stew.jpg",
    recipeIngredient: lines,
    recipeInstructions: "The secret method, which must never be stored.",
  };
  return `<html><head><script type="application/ld+json">${JSON.stringify(data)}</script></head></html>`;
}

function fakeFetch(respond: (url: string) => string | FetchFailure = () => recipePage()) {
  const calls: string[] = [];
  const fetchPage: GuardedFetch = async (url) => {
    calls.push(url);
    const result = respond(url);
    if (!result.startsWith("<")) throw new GuardedFetchError(result as FetchFailure, "fake");
    return { url, html: result };
  };
  return { fetchPage, calls };
}

const entry = (name: string | null, extra: Partial<ReadEntry> = {}): ReadEntry => ({
  name,
  amount: null,
  unit: null,
  preparation: null,
  optional: false,
  category: "pantry",
  dimension: "mass",
  countLabel: null,
  ...extra,
});

/** What a competent reader would say about the lines these tests use. */
const SCRIPT: Record<string, ReadEntry[]> = {
  "2 cups all-purpose flour": [entry("all-purpose flour", { amount: 2, unit: "cup" })],
  "1 large onion, diced": [
    entry("yellow onion", { amount: 1, unit: "each", preparation: "diced", category: "produce" }),
  ],
  "2 (15 oz) cans black beans, drained": [
    entry("canned black bean", { amount: 30, unit: "oz", preparation: "drained" }),
  ],
  "salt and pepper, to taste": [entry("salt"), entry("black pepper")],
  "For the sauce:": [entry(null)],
  "1 tbsp zz-test gochujang paste (optional)": [
    entry("zz-test gochujang", { amount: 1, unit: "tbsp", optional: true, countLabel: "jar" }),
  ],
  "3 eggs": [entry("egg", { amount: 3, unit: "each", category: "dairy", dimension: "count" })],
};

function fakeReader(
  respond: (lines: string[]) => LineReading = (lines) => ({
    lines: lines.map((line) => SCRIPT[line] ?? null),
    usage: { model: "claude-haiku-5-5", inputTokens: 3000, outputTokens: 1500 },
  }),
) {
  const calls: { lines: string[]; known: string[] }[] = [];
  const reader: LineReader = {
    model: "claude-haiku-5-5",
    async read(lines, known) {
      calls.push({ lines, known });
      return respond(lines);
    },
  };
  return { reader, calls };
}

async function setup(recipeOptions: Partial<RecipeOptions> = {}) {
  h = await createHarness({ recipes: recipeOptions });
  const ana = await h.createUser("ana@example.com", "Ana");
  await h.verify(ana);
  return ana;
}

const importUrl = (user: TestUser, url = STEW_URL) =>
  h.post("/api/recipes/import", { kind: "url", url }, user.cookies);
const importText = (user: TestUser, text: string) =>
  h.post("/api/recipes/import", { kind: "text", text }, user.cookies);
const usageRows = () => h.db.select().from(llmUsage);

function summary(draft: RecipeDraft) {
  return draft.lines.map((line) => [
    line.ingredient?.name ?? null,
    line.amount,
    line.unit,
    line.preparation,
    line.optional,
  ]);
}

/** A draft turned into the body the save endpoints take, as the review screen does. */
function toSave(draft: RecipeDraft, title = draft.title || "Untitled"): RecipeSaveRequest {
  return {
    title,
    sourceUrl: draft.sourceUrl,
    imageUrl: draft.imageUrl,
    servings: draft.servings,
    notes: null,
    ingredients: draft.lines.map((line) => ({
      rawText: line.rawText,
      ingredientId: line.ingredient?.id ?? null,
      amount: line.amount,
      unit: line.unit,
      preparation: line.preparation,
      optional: line.optional,
    })),
  };
}

function save(user: TestUser, body: object, id?: string) {
  return h.app.inject({
    method: id ? "PUT" : "POST",
    url: id ? `/api/recipes/${id}` : "/api/recipes",
    payload: body,
    cookies: user.cookies,
  });
}

describe("importing a recipe from a web address", () => {
  it("fetches the page, reads the lines and matches them to the catalogue", async () => {
    const page = fakeFetch();
    const llm = fakeReader();
    const ana = await setup({ fetchPage: page.fetchPage, lineReader: llm.reader });

    const res = await importUrl(ana);
    expect(res.statusCode).toBe(200);
    const draft = recipeDraftSchema.parse(res.json());

    expect(draft).toMatchObject({
      title: "Bean stew",
      sourceUrl: STEW_URL,
      imageUrl: "https://cdn.example/stew.jpg",
      servings: 4,
      readingSkipped: null,
      linesNotRead: 0,
    });
    expect(summary(draft)).toEqual([
      ["all-purpose flour", 2, "cup", null, false],
      ["yellow onion", 1, "each", "diced", false],
      ["canned black bean", 30, "oz", "drained", false],
      // One line, two things to buy, neither with an amount.
      ["salt", null, null, null, false],
      ["black pepper", null, null, null, false],
      // A heading is kept, unmatched, for the person to remove.
      [null, null, null, null, false],
      ["zz-test gochujang", 1, "tbsp", null, true],
    ]);
    expect(draft.lines[3]?.rawText).toBe("salt and pepper, to taste");
    expect(draft.lines[4]?.rawText).toBe("salt and pepper, to taste");
    // Matched ingredients carry the catalogue's facts, for the review screen.
    expect(draft.lines[0]?.ingredient).toMatchObject({ densityGPerMl: 0.53 });

    // The reader was given the lines and the catalogue's names to choose from.
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0]?.lines).toEqual(STEW_LINES);
    expect(llm.calls[0]?.known).toEqual(expect.arrayContaining(["scallion", "all-purpose flour"]));
    expect(llm.calls[0]?.known).not.toContain("zz-test gochujang");
  });

  it("meters the call", async () => {
    const ana = await setup({ fetchPage: fakeFetch().fetchPage, lineReader: fakeReader().reader });
    await importUrl(ana);

    const rows = await usageRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: ana.me.user.id,
      householdId: ana.me.household.id,
      kind: "recipe_parse",
      model: "claude-haiku-5-5",
      inputTokens: 3000,
      outputTokens: 1500,
      // 3000 x $0.10 + 1500 x $0.50 per million tokens = $0.00105
      costMicroUsd: 1050,
    });
  });

  it("creates an unknown ingredient as unreviewed, with no conversion facts", async () => {
    const ana = await setup({ fetchPage: fakeFetch().fetchPage, lineReader: fakeReader().reader });
    await importUrl(ana);

    const [created] = await h.db
      .select()
      .from(ingredients)
      .where(eq(ingredients.name, "zz-test gochujang"));
    expect(created).toMatchObject({
      reviewed: false,
      category: "pantry",
      defaultDimension: "mass",
      countLabel: "jar",
      densityGPerMl: null,
      unitWeightG: null,
      assumeOnHand: false,
    });
  });

  it("saves nothing for the household, and never keeps the method", async () => {
    const ana = await setup({ fetchPage: fakeFetch().fetchPage, lineReader: fakeReader().reader });
    const res = await importUrl(ana);

    expect(await h.db.select().from(recipes)).toEqual([]);
    expect(res.body).not.toContain("secret method");
    const [source] = await h.db.select().from(recipeSources);
    expect(JSON.stringify(source)).not.toContain("secret method");
  });

  it("M4 acceptance: a second import of the same address makes no LLM call", async () => {
    const page = fakeFetch();
    const llm = fakeReader();
    const ana = await setup({ fetchPage: page.fetchPage, lineReader: llm.reader });
    const ben = await h.createUser("ben@example.com", "Ben");

    const first = recipeDraftSchema.parse((await importUrl(ana)).json());
    const again = recipeDraftSchema.parse((await importUrl(ana)).json());
    // Another household, not even verified, and the address shared with tracking added.
    const shared = recipeDraftSchema.parse(
      (await importUrl(ben, `${STEW_URL}?utm_source=newsletter&fbclid=abc#comments`)).json(),
    );

    expect(llm.calls).toHaveLength(1);
    expect(page.calls).toHaveLength(1);
    expect(await usageRows()).toHaveLength(1);
    expect(again).toEqual(first);
    expect(shared).toEqual(first);
    expect(shared.readingSkipped).toBeNull();
  });

  it("treats a different page as a different recipe", async () => {
    const page = fakeFetch();
    const llm = fakeReader();
    const ana = await setup({ fetchPage: page.fetchPage, lineReader: llm.reader });

    await importUrl(ana);
    await importUrl(ana, "https://recipes.example/bean-stew?page=2");
    expect(llm.calls).toHaveLength(2);
  });
});

describe("when the lines cannot be read automatically", () => {
  it("with no API key: the draft has the lines as written, and no call is made", async () => {
    const page = fakeFetch();
    const ana = await setup({ fetchPage: page.fetchPage, lineReader: null });

    const res = await importUrl(ana);
    expect(res.statusCode).toBe(200);
    const draft = recipeDraftSchema.parse(res.json());

    expect(draft).toMatchObject({
      title: "Bean stew",
      servings: 4,
      readingSkipped: "not_configured",
    });
    expect(draft.lines.map((line) => line.rawText)).toEqual(STEW_LINES);
    expect(draft.lines.every((line) => line.ingredient === null && line.amount === null)).toBe(
      true,
    );
    expect(await usageRows()).toEqual([]);
  });

  it("reads a page first imported without a key once a key is there, without fetching it again", async () => {
    const page = fakeFetch();
    const ana = await setup({ fetchPage: page.fetchPage, lineReader: null });
    await importUrl(ana);

    // The same cached page, on a server that now has a reader configured.
    const kept = await h.db.select().from(recipeSources);
    await h.close();
    const llm = fakeReader();
    h = await createHarness({ recipes: { fetchPage: page.fetchPage, lineReader: llm.reader } });
    await h.db.insert(recipeSources).values(kept);
    const cara = await h.createUser("cara@example.com", "Cara");
    await h.verify(cara);
    const draft = recipeDraftSchema.parse((await importUrl(cara)).json());

    expect(draft.readingSkipped).toBeNull();
    expect(draft.lines[0]?.ingredient?.name).toBe("all-purpose flour");
    expect(llm.calls).toHaveLength(1);
    expect(page.calls).toHaveLength(1);
  });

  it("for an unconfirmed email address", async () => {
    const llm = fakeReader();
    h = await createHarness({
      recipes: { fetchPage: fakeFetch().fetchPage, lineReader: llm.reader },
    });
    const unverified = await h.createUser("new@example.com");

    const draft = recipeDraftSchema.parse((await importUrl(unverified)).json());
    expect(draft.readingSkipped).toBe("unverified");
    expect(draft.lines).toHaveLength(STEW_LINES.length);
    expect(llm.calls).toEqual([]);
  });

  it("M4 acceptance: past the daily limit, import degrades to manual entry and says why", async () => {
    const llm = fakeReader();
    const ana = await setup({
      lineReader: llm.reader,
      llmLimits: { recipeReadsPerUserPerDay: 2 },
    });

    expect(
      recipeDraftSchema.parse((await importText(ana, "3 eggs")).json()).readingSkipped,
    ).toBeNull();
    expect(
      recipeDraftSchema.parse((await importText(ana, "3 eggs")).json()).readingSkipped,
    ).toBeNull();

    const third = await importText(ana, "3 eggs\n2 cups all-purpose flour");
    expect(third.statusCode).toBe(200);
    const draft = recipeDraftSchema.parse(third.json());
    expect(draft.readingSkipped).toBe("daily_limit");
    expect(draft.lines.map((line) => line.rawText)).toEqual(["3 eggs", "2 cups all-purpose flour"]);
    expect(draft.lines.every((line) => line.ingredient === null)).toBe(true);
    expect(llm.calls).toHaveLength(2);

    // Someone else is not affected, and the limit lifts a day later.
    const ben = await h.createUser("ben@example.com", "Ben");
    await h.verify(ben);
    expect(
      recipeDraftSchema.parse((await importText(ben, "3 eggs")).json()).readingSkipped,
    ).toBeNull();
    h.advance(DAY + 1000);
    expect(
      recipeDraftSchema.parse((await importText(ana, "3 eggs")).json()).readingSkipped,
    ).toBeNull();
  });

  it("past the monthly budget, for everyone, until the next month", async () => {
    const llm = fakeReader();
    // Each fake call costs 1050 millionths of a dollar.
    const ana = await setup({ lineReader: llm.reader, llmLimits: { monthlyBudgetMicroUsd: 2000 } });
    const ben = await h.createUser("ben@example.com", "Ben");
    await h.verify(ben);

    await importText(ana, "3 eggs");
    await importText(ana, "3 eggs");
    expect(recipeDraftSchema.parse((await importText(ana, "3 eggs")).json()).readingSkipped).toBe(
      "monthly_budget",
    );
    expect(recipeDraftSchema.parse((await importText(ben, "3 eggs")).json()).readingSkipped).toBe(
      "monthly_budget",
    );
    expect(llm.calls).toHaveLength(2);

    // Into the next calendar month. Sessions last 30 days, so Ben signs in again.
    h.advance(32 * DAY);
    const benLater = (await h.logIn("ben@example.com"))!;
    expect(
      recipeDraftSchema.parse((await importText(benLater, "3 eggs")).json()).readingSkipped,
    ).toBeNull();
  });

  it("when the reader fails: the import still succeeds, and the attempt is metered", async () => {
    let usage: LineReading["usage"] = {
      model: "claude-haiku-5-5",
      inputTokens: 3000,
      outputTokens: 0,
    };
    const llm = fakeReader(() => ({ lines: null, usage, failure: "stopped with refusal" }));
    const ana = await setup({ lineReader: llm.reader, llmLimits: { recipeReadsPerUserPerDay: 2 } });

    const first = recipeDraftSchema.parse((await importText(ana, "3 eggs")).json());
    expect(first.readingSkipped).toBe("failed");
    expect(first.lines).toEqual([
      {
        rawText: "3 eggs",
        ingredient: null,
        amount: null,
        unit: null,
        preparation: null,
        optional: false,
      },
    ]);

    // A failure with no usage reported costs nothing but still counts as an attempt.
    usage = null;
    await importText(ana, "3 eggs");
    expect((await usageRows()).map((row) => row.costMicroUsd).sort()).toEqual([0, 300]);
    expect(recipeDraftSchema.parse((await importText(ana, "3 eggs")).json()).readingSkipped).toBe(
      "daily_limit",
    );
  });

  it("does not cache a failed reading", async () => {
    let fail = true;
    const llm = fakeReader((lines) =>
      fail
        ? { lines: null, usage: null, failure: "overloaded" }
        : { lines: lines.map((line) => SCRIPT[line] ?? null), usage: null },
    );
    const page = fakeFetch();
    const ana = await setup({ fetchPage: page.fetchPage, lineReader: llm.reader });

    expect(recipeDraftSchema.parse((await importUrl(ana)).json()).readingSkipped).toBe("failed");
    fail = false;
    const retry = recipeDraftSchema.parse((await importUrl(ana)).json());
    expect(retry.readingSkipped).toBeNull();
    expect(retry.lines[0]?.ingredient?.name).toBe("all-purpose flour");
    expect(page.calls).toHaveLength(1);
  });

  it("sends at most 60 lines, and no line over 200 characters", async () => {
    const llm = fakeReader();
    const ana = await setup({ lineReader: llm.reader });
    const long = `1 cup ${"very ".repeat(60)}long ingredient`;
    const text = [long, ...Array.from({ length: 70 }, () => "3 eggs")].join("\n");

    const draft = recipeDraftSchema.parse((await importText(ana, text)).json());

    expect(llm.calls[0]?.lines).toHaveLength(60);
    expect(llm.calls[0]?.lines).not.toContain(long);
    expect(draft.lines).toHaveLength(71);
    expect(draft.linesNotRead).toBe(11);
    expect(draft.lines[0]).toMatchObject({ rawText: long, ingredient: null });
    expect(draft.lines[60]?.ingredient?.name).toBe("egg");
    expect(draft.lines[61]?.ingredient).toBeNull();
  });
});

describe("pages that cannot be imported", () => {
  it.each([
    ["bad_address", 400, "cannot open that address"],
    ["http_status", 422, "did not let the app read"],
    ["dns", 422, "could not open that page"],
    ["timeout", 422, "could not open that page"],
    ["too_large", 422, "could not find an ingredient list"],
    ["not_html", 422, "could not find an ingredient list"],
  ] as const)("a fetch that fails with %s answers %i", async (failure, status, message) => {
    const ana = await setup({ fetchPage: fakeFetch(() => failure).fetchPage });
    const res = await importUrl(ana);

    expect(res.statusCode).toBe(status);
    expect(res.json().error).toContain(message);
    expect(res.json().fields.url).toBeDefined();
  });

  it("answers the same for a private address as for an unreachable one", async () => {
    const blocked = await setup({ fetchPage: fakeFetch(() => "blocked_address").fetchPage });
    const blockedRes = await importUrl(blocked, "https://10.0.0.5/admin");
    await h.close();
    const unreachable = await setup({ fetchPage: fakeFetch(() => "network").fetchPage });
    const unreachableRes = await importUrl(unreachable);

    expect(blockedRes.statusCode).toBe(422);
    expect(blockedRes.json()).toEqual(unreachableRes.json());
  });

  it("asks for the ingredient list when the page has no recipe data", async () => {
    const llm = fakeReader();
    const ana = await setup({
      fetchPage: fakeFetch(() => "<html><body><h1>Soup</h1><p>Take an onion.</p></body></html>")
        .fetchPage,
      lineReader: llm.reader,
    });
    const res = await importUrl(ana);

    expect(res.statusCode).toBe(422);
    expect(res.json().error).toContain("Paste the ingredient list instead.");
    expect(llm.calls).toEqual([]);
    expect(await h.db.select().from(recipeSources)).toEqual([]);
  });

  it("rejects a body that is neither an address nor text", async () => {
    const ana = await setup();
    expect((await importUrl(ana, "ftp://recipes.example/x")).statusCode).toBe(400);
    expect((await importUrl(ana, "not an address")).statusCode).toBe(400);
    expect((await importText(ana, "   \n  ")).statusCode).toBe(400);
    expect((await h.post("/api/recipes/import", { kind: "file" }, ana.cookies)).statusCode).toBe(
      400,
    );
    expect((await importText(ana, "x".repeat(20_001))).statusCode).toBe(400);
  });

  it("limits how many imports one person can start", async () => {
    const ana = await setup({ importsPerUser: [2, 60_000] });
    expect((await importText(ana, "3 eggs")).statusCode).toBe(200);
    expect((await importText(ana, "3 eggs")).statusCode).toBe(200);
    expect((await importText(ana, "3 eggs")).statusCode).toBe(429);
  });
});

describe("importing pasted text", () => {
  it("splits lines, drops bullets and numbering, and reads them", async () => {
    const llm = fakeReader();
    const ana = await setup({ lineReader: llm.reader });

    const draft = recipeDraftSchema.parse(
      (
        await importText(
          ana,
          "Ingredients\n\n- 3 eggs\n• 2 cups all-purpose flour\n1. 1 large onion, diced\n",
        )
      ).json(),
    );

    expect(llm.calls[0]?.lines).toEqual([
      "Ingredients",
      "3 eggs",
      "2 cups all-purpose flour",
      "1 large onion, diced",
    ]);
    expect(draft).toMatchObject({
      title: "",
      sourceUrl: null,
      servings: null,
      readingSkipped: null,
    });
    expect(summary(draft)).toEqual([
      [null, null, null, null, false],
      ["egg", 3, "each", null, false],
      ["all-purpose flour", 2, "cup", null, false],
      ["yellow onion", 1, "each", "diced", false],
    ]);
    // Pasted text is not kept anywhere.
    expect(await h.db.select().from(recipeSources)).toEqual([]);
  });
});

describe("saved recipes", () => {
  async function savedStew(user: TestUser) {
    const draft = recipeDraftSchema.parse((await importUrl(user)).json());
    const res = await save(user, toSave(draft));
    expect(res.statusCode).toBe(201);
    return recipeSchema.parse(res.json());
  }
  const withStew = () =>
    setup({ fetchPage: fakeFetch().fetchPage, lineReader: fakeReader().reader });

  it("saves a reviewed draft and returns it", async () => {
    const ana = await withStew();
    const recipe = await savedStew(ana);

    expect(recipe).toMatchObject({
      title: "Bean stew",
      sourceUrl: STEW_URL,
      servings: 4,
      notes: null,
    });
    expect(recipe.lines).toHaveLength(7);
    expect(recipe.lines[0]).toMatchObject({
      rawText: "2 cups all-purpose flour",
      amount: 2,
      unit: "cup",
      ingredient: { name: "all-purpose flour" },
    });
    expect(recipe.lines[5]).toMatchObject({ rawText: "For the sauce:", ingredient: null });

    const fetched = await h.get(`/api/recipes/${recipe.id}`, ana.cookies);
    expect(recipeSchema.parse(fetched.json())).toEqual(recipe);
  });

  it("lists recipes by title with their line counts", async () => {
    const ana = await withStew();
    await savedStew(ana);
    await save(ana, {
      title: "apple pie",
      sourceUrl: null,
      imageUrl: null,
      servings: null,
      notes: null,
      ingredients: [],
    });

    const list = recipeListResponseSchema.parse((await h.get("/api/recipes", ana.cookies)).json());
    expect(
      list.recipes.map((recipe) => [recipe.title, recipe.lineCount, recipe.unmatchedCount]),
    ).toEqual([
      ["apple pie", 0, 0],
      ["Bean stew", 7, 1],
    ]);
  });

  it("saves a recipe typed in by hand, including a unit the ingredient cannot be compared in", async () => {
    const ana = await setup();
    const spinach = ingredientSearchResponseSchema
      .parse((await h.get("/api/ingredients?q=spinach", ana.cookies)).json())
      .ingredients.find((item) => item.name === "spinach")!;

    const res = await save(ana, {
      title: "  Wilted spinach  ",
      sourceUrl: null,
      imageUrl: null,
      servings: 2,
      notes: "Grandma's.",
      ingredients: [
        // Recipes say what they say; the needs report will flag this to check by hand.
        {
          rawText: "4 cups spinach",
          ingredientId: spinach.id,
          amount: 4,
          unit: "cup",
          preparation: null,
          optional: false,
        },
        {
          rawText: "a knob of something",
          ingredientId: null,
          amount: null,
          unit: null,
          preparation: "",
          optional: true,
        },
      ],
    });

    expect(res.statusCode).toBe(201);
    const recipe = recipeSchema.parse(res.json());
    expect(recipe).toMatchObject({ title: "Wilted spinach", servings: 2, notes: "Grandma's." });
    expect(recipe.lines[0]).toMatchObject({
      amount: 4,
      unit: "cup",
      ingredient: { name: "spinach" },
    });
    expect(recipe.lines[1]).toMatchObject({ ingredient: null, preparation: null, optional: true });
  });

  it("replaces a recipe's details and lines on edit", async () => {
    const ana = await withStew();
    const recipe = await savedStew(ana);
    const body = toSave({ ...recipe, readingSkipped: null, linesNotRead: 0 }, "Black bean stew");
    body.servings = 6;
    body.ingredients = body.ingredients.filter((line) => line.rawText !== "For the sauce:");
    body.ingredients[0] = { ...body.ingredients[0]!, amount: 3 };

    const res = await save(ana, body, recipe.id);
    expect(res.statusCode).toBe(200);
    const updated = recipeSchema.parse(res.json());

    expect(updated).toMatchObject({ id: recipe.id, title: "Black bean stew", servings: 6 });
    expect(updated.lines).toHaveLength(6);
    expect(updated.lines[0]?.amount).toBe(3);
    expect(await h.db.select().from(recipeIngredients)).toHaveLength(6);
  });

  it("deletes a recipe with its lines", async () => {
    const ana = await withStew();
    const recipe = await savedStew(ana);

    const res = await h.app.inject({
      method: "DELETE",
      url: `/api/recipes/${recipe.id}`,
      cookies: ana.cookies,
    });
    expect(res.statusCode).toBe(204);
    expect((await h.get(`/api/recipes/${recipe.id}`, ana.cookies)).statusCode).toBe(404);
    expect(await h.db.select().from(recipeIngredients)).toEqual([]);
  });

  it("validates what is saved", async () => {
    const ana = await setup();
    const base = { title: "Soup", sourceUrl: null, imageUrl: null, servings: null, notes: null };
    const line = {
      rawText: "1 onion",
      ingredientId: null,
      amount: null,
      unit: null,
      preparation: null,
      optional: false,
    };
    const missing = "00000000-0000-4000-8000-000000000000";

    const cases: [object, string][] = [
      [{ ...base, title: "  ", ingredients: [] }, "title"],
      [{ ...base, servings: 0, ingredients: [] }, "servings"],
      [{ ...base, sourceUrl: "javascript:alert(1)", ingredients: [] }, "sourceUrl"],
      [{ ...base, ingredients: [{ ...line, amount: 2 }] }, "ingredients.0.unit"],
      [{ ...base, ingredients: [{ ...line, unit: "cup" }] }, "ingredients.0.unit"],
      [{ ...base, ingredients: [{ ...line, amount: -1, unit: "cup" }] }, "ingredients.0.amount"],
      [{ ...base, ingredients: [{ ...line, amount: 1, unit: "handful" }] }, "ingredients.0.unit"],
      [{ ...base, ingredients: [{ ...line, rawText: "" }] }, "ingredients.0.rawText"],
      [{ ...base, ingredients: [{ ...line, ingredientId: "nope" }] }, "ingredients.0.ingredientId"],
      [{ ...base, ingredients: Array.from({ length: 101 }, () => line) }, "ingredients"],
    ];
    for (const [body, field] of cases) {
      const res = await save(ana, body);
      expect(res.statusCode, field).toBe(400);
      expect(res.json().fields[field], field).toBeDefined();
    }

    const unknown = await save(ana, { ...base, ingredients: [{ ...line, ingredientId: missing }] });
    expect(unknown.statusCode).toBe(400);
    expect(await h.db.select().from(recipes)).toEqual([]);
  });

  it("answers 404 for a recipe that does not exist and 400 for a malformed id", async () => {
    const ana = await setup();
    const missing = "00000000-0000-4000-8000-000000000000";
    const body = {
      title: "Soup",
      sourceUrl: null,
      imageUrl: null,
      servings: null,
      notes: null,
      ingredients: [],
    };

    expect((await h.get(`/api/recipes/${missing}`, ana.cookies)).statusCode).toBe(404);
    expect((await save(ana, body, missing)).statusCode).toBe(404);
    expect((await h.get("/api/recipes/not-a-uuid", ana.cookies)).statusCode).toBe(400);
  });
});

describe("household isolation", () => {
  const body = {
    title: "Soup",
    sourceUrl: null,
    imageUrl: null,
    servings: null,
    notes: null,
    ingredients: [],
  };

  it("requires a session for every recipe route", async () => {
    h = await createHarness();
    const id = "00000000-0000-4000-8000-000000000000";
    for (const [method, url, payload] of [
      ["GET", "/api/recipes", undefined],
      ["POST", "/api/recipes", body],
      ["POST", "/api/recipes/import", { kind: "text", text: "3 eggs" }],
      ["GET", `/api/recipes/${id}`, undefined],
      ["PUT", `/api/recipes/${id}`, body],
      ["DELETE", `/api/recipes/${id}`, undefined],
    ] as const) {
      const res = await h.app.inject({ method, url, payload });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it("does not let another household read, change or delete a recipe", async () => {
    const ana = await setup({ fetchPage: fakeFetch().fetchPage, lineReader: fakeReader().reader });
    const ben = await h.createUser("ben@example.com", "Ben");
    const draft = recipeDraftSchema.parse((await importUrl(ana)).json());
    const recipe = recipeSchema.parse((await save(ana, toSave(draft))).json());

    expect(
      recipeListResponseSchema.parse((await h.get("/api/recipes", ben.cookies)).json()).recipes,
    ).toEqual([]);
    expect((await h.get(`/api/recipes/${recipe.id}`, ben.cookies)).statusCode).toBe(404);
    expect((await save(ben, { ...body, title: "Stolen" }, recipe.id)).statusCode).toBe(404);
    const del = await h.app.inject({
      method: "DELETE",
      url: `/api/recipes/${recipe.id}`,
      cookies: ben.cookies,
    });
    expect(del.statusCode).toBe(204);

    const still = recipeSchema.parse(
      (await h.get(`/api/recipes/${recipe.id}`, ana.cookies)).json(),
    );
    expect(still.title).toBe("Bean stew");
    expect(still.lines).toHaveLength(7);
  });

  it("shares recipes between members of a household", async () => {
    const ana = await setup();
    const ben = await h.createUser("ben@example.com", "Ben");
    await save(ana, body);
    const invite = await h.post("/api/household/invites", undefined, ana.cookies);
    await h.post(
      `/api/invites/${invite.json().url.split("/invite/")[1]}/accept`,
      undefined,
      ben.cookies,
    );

    const list = recipeListResponseSchema.parse((await h.get("/api/recipes", ben.cookies)).json());
    expect(list.recipes.map((recipe) => recipe.title)).toEqual(["Soup"]);
  });

  it("hides an automatically created ingredient from households that have not used it", async () => {
    const ana = await setup({ fetchPage: fakeFetch().fetchPage, lineReader: fakeReader().reader });
    const ben = await h.createUser("ben@example.com", "Ben");
    const search = async (user: TestUser) =>
      ingredientSearchResponseSchema
        .parse((await h.get("/api/ingredients?q=zz-test%20gochujang", user.cookies)).json())
        .ingredients.map((item) => item.name)
        // The seed catalogue has its own, reviewed, "gochujang".
        .filter((name) => name.startsWith("zz-test"));

    const draft = recipeDraftSchema.parse((await importUrl(ana)).json());
    // Created, but in nobody's recipes yet.
    expect(await search(ana)).toEqual([]);

    await save(ana, toSave(draft));
    expect(await search(ana)).toEqual(["zz-test gochujang"]);
    expect(await search(ben)).toEqual([]);

    // Ben importing the same page is matched to the same row, not a duplicate.
    const bens = recipeDraftSchema.parse((await importUrl(ben)).json());
    expect(bens.lines[6]?.ingredient?.id).toBe(draft.lines[6]?.ingredient?.id);
    expect(
      await h.db.select().from(ingredients).where(eq(ingredients.name, "zz-test gochujang")),
    ).toHaveLength(1);
  });
});
