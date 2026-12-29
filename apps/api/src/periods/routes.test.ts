import {
  ingredientSearchResponseSchema,
  PERIOD_MAX_EXTRAS,
  PERIOD_MAX_RECIPES,
  periodListResponseSchema,
  periodNeedsResponseSchema,
  periodSchema,
  recipeSchema,
  type Ingredient,
  type NeedRow,
  type NeedsReport,
  type Period,
  type Recipe,
} from "@grocery-track/shared";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness, type TestUser } from "../../test/harness";
import { ingredients, periodExtras, periodRecipes, periods, recipes } from "../db/schema";

let h: Harness;
let ana: TestUser;
beforeEach(async () => {
  h = await createHarness();
  ana = await h.createUser("ana@example.com", "Ana");
});
afterEach(async () => {
  await h.close();
});

// ---- Requests ----

function send(user: TestUser, method: "PUT" | "DELETE", url: string, payload?: object) {
  return h.app.inject({ method, url, payload, cookies: user.cookies });
}

const WEEK = { name: "Week of 4 Jan", startsOn: "2027-01-04", endsOn: "2027-01-10" };

async function createPeriod(user: TestUser, body: object = WEEK): Promise<Period> {
  const res = await h.post("/api/periods", body, user.cookies);
  expect(res.statusCode, res.body).toBe(201);
  return periodSchema.parse(res.json());
}

async function periodOf(user: TestUser, id: string): Promise<Period> {
  const res = await h.get(`/api/periods/${id}`, user.cookies);
  expect(res.statusCode, res.body).toBe(200);
  return periodSchema.parse(res.json());
}

async function listOf(user: TestUser) {
  const res = await h.get("/api/periods", user.cookies);
  expect(res.statusCode).toBe(200);
  return periodListResponseSchema.parse(res.json()).periods;
}

const plan = (user: TestUser, periodId: string, recipeId: string, servings?: number | null) =>
  send(
    user,
    "PUT",
    `/api/periods/${periodId}/recipes/${recipeId}`,
    servings === undefined ? {} : { servings },
  );

const unplan = (user: TestUser, periodId: string, recipeId: string) =>
  send(user, "DELETE", `/api/periods/${periodId}/recipes/${recipeId}`);

interface ExtraBody {
  ingredientId?: string | null;
  label?: string | null;
  amount?: number | null;
  unit?: string | null;
}
const extraBody = (body: ExtraBody) => ({
  ingredientId: null,
  label: null,
  amount: null,
  unit: null,
  ...body,
});

const addExtra = (user: TestUser, periodId: string, body: ExtraBody) =>
  h.post(`/api/periods/${periodId}/extras`, extraBody(body), user.cookies);

async function needsOf(user: TestUser, periodId: string): Promise<NeedsReport> {
  const res = await h.get(`/api/periods/${periodId}/needs`, user.cookies);
  expect(res.statusCode, res.body).toBe(200);
  return periodNeedsResponseSchema.parse(res.json()).report;
}

// ---- The seed catalogue, recipes and pantry ----

/** Looks an ingredient up in the seed catalogue by its exact name. */
async function ingredient(name: string): Promise<Ingredient> {
  const res = await h.get(`/api/ingredients?q=${encodeURIComponent(name)}`, ana.cookies);
  const found = ingredientSearchResponseSchema
    .parse(res.json())
    .ingredients.find((item) => item.name === name);
  if (!found) throw new Error(`no seed ingredient named ${name}`);
  return found;
}

/** A recipe line: ["all-purpose flour", 2, "cup"], ["salt"] for "to taste". */
type Line = [name: string | null, amount?: number, unit?: string, extra?: object];

async function saveRecipe(
  user: TestUser,
  title: string,
  servings: number | null,
  lines: Line[],
): Promise<Recipe> {
  const body = {
    title,
    sourceUrl: null,
    imageUrl: null,
    servings,
    notes: null,
    ingredients: await Promise.all(
      lines.map(async ([name, amount, unit, extra]) => ({
        rawText:
          [amount, unit, name].filter((part) => part != null).join(" ") || "a line not matched",
        ingredientId: name === null ? null : (await ingredient(name)).id,
        amount: amount ?? null,
        unit: unit ?? null,
        preparation: null,
        optional: false,
        ...extra,
      })),
    ),
  };
  const res = await h.post("/api/recipes", body, user.cookies);
  expect(res.statusCode, res.body).toBe(201);
  return recipeSchema.parse(res.json());
}

async function stock(user: TestUser, name: string, amount: number, unit: string) {
  const res = await send(user, "PUT", `/api/pantry/${(await ingredient(name)).id}`, {
    amount,
    unit,
  });
  expect(res.statusCode, res.body).toBe(200);
}

/** A row's figures, compactly: [status, required, on hand, to buy]. */
function figures(row: NeedRow) {
  const text = (quantity: NeedRow["required"]) =>
    quantity === null ? null : `${quantity.amount} ${quantity.unit}`;
  return [row.status, text(row.required), text(row.onHand), text(row.toBuy)];
}

const byName = (report: NeedsReport) =>
  Object.fromEntries(report.rows.map((row) => [row.ingredient.name, figures(row)]));

describe("periods", () => {
  it("starts with none", async () => {
    expect(await listOf(ana)).toEqual([]);
  });

  it("creates a period in planning, with nothing planned", async () => {
    const period = await createPeriod(ana);
    expect(period).toEqual({
      id: period.id,
      ...WEEK,
      status: "planning",
      recipes: [],
      extras: [],
    });
    expect(await periodOf(ana, period.id)).toEqual(period);
  });

  it("lists periods latest first, with how much is planned", async () => {
    const first = await createPeriod(ana);
    await createPeriod(ana, { name: "Christmas", startsOn: "2026-12-21", endsOn: "2026-12-27" });
    await createPeriod(ana, { name: "Next", startsOn: "2027-01-11", endsOn: "2027-01-11" });
    const soup = await saveRecipe(ana, "Soup", 4, [["egg", 2, "each"]]);
    await plan(ana, first.id, soup.id);
    await addExtra(ana, first.id, { label: "paper towels" });
    await addExtra(ana, first.id, { label: "dish soap" });

    expect(
      (await listOf(ana)).map((period) => [period.name, period.recipeCount, period.extraCount]),
    ).toEqual([
      ["Next", 0, 0],
      ["Week of 4 Jan", 1, 2],
      ["Christmas", 0, 0],
    ]);
  });

  it("changes a period's name and days", async () => {
    const period = await createPeriod(ana);
    const res = await send(ana, "PUT", `/api/periods/${period.id}`, {
      name: "  Ski trip ",
      startsOn: "2027-02-01",
      endsOn: "2027-02-05",
    });
    expect(res.statusCode).toBe(200);
    expect(periodSchema.parse(res.json())).toMatchObject({
      name: "Ski trip",
      startsOn: "2027-02-01",
      endsOn: "2027-02-05",
      status: "planning",
    });
  });

  it("does not let the status be set by hand", async () => {
    const period = await createPeriod(ana, { ...WEEK, status: "done" });
    expect(period.status).toBe("planning");
    await send(ana, "PUT", `/api/periods/${period.id}`, { ...WEEK, status: "done" });
    expect((await periodOf(ana, period.id)).status).toBe("planning");
  });

  it("deletes a period with its plan, and leaves the recipes alone", async () => {
    const period = await createPeriod(ana);
    const soup = await saveRecipe(ana, "Soup", 4, []);
    await plan(ana, period.id, soup.id);
    await addExtra(ana, period.id, { label: "paper towels" });

    expect((await send(ana, "DELETE", `/api/periods/${period.id}`)).statusCode).toBe(204);
    expect((await h.get(`/api/periods/${period.id}`, ana.cookies)).statusCode).toBe(404);
    expect(await h.db.select().from(periodRecipes)).toEqual([]);
    expect(await h.db.select().from(periodExtras)).toEqual([]);
    expect(await h.db.select().from(recipes)).toHaveLength(1);
    // Deleting it again is not an error.
    expect((await send(ana, "DELETE", `/api/periods/${period.id}`)).statusCode).toBe(204);
  });

  it("validates what is saved", async () => {
    const cases: [object, string][] = [
      [{ ...WEEK, name: "  " }, "name"],
      [{ ...WEEK, name: "x".repeat(81) }, "name"],
      [{ ...WEEK, startsOn: "4 Jan" }, "startsOn"],
      [{ ...WEEK, endsOn: "2027-02-30" }, "endsOn"],
      [{ ...WEEK, endsOn: "2027-01-03" }, "endsOn"],
      [{ name: "No days" }, "startsOn"],
    ];
    for (const [body, field] of cases) {
      const res = await h.post("/api/periods", body, ana.cookies);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().fields, JSON.stringify(body)).toHaveProperty(field);
    }
    expect(await listOf(ana)).toEqual([]);
  });

  it("answers 404 for a period that does not exist and 400 for a malformed id", async () => {
    const missing = "00000000-0000-4000-8000-000000000000";
    expect((await h.get(`/api/periods/${missing}`, ana.cookies)).statusCode).toBe(404);
    expect((await h.get(`/api/periods/${missing}/needs`, ana.cookies)).statusCode).toBe(404);
    expect((await send(ana, "PUT", `/api/periods/${missing}`, WEEK)).statusCode).toBe(404);
    expect((await h.get("/api/periods/not-an-id", ana.cookies)).statusCode).toBe(400);
    expect((await h.get("/api/periods/not-an-id/needs", ana.cookies)).statusCode).toBe(400);
  });
});

describe("planning recipes", () => {
  it("plans a recipe for the servings it is written for, unless told otherwise", async () => {
    const period = await createPeriod(ana);
    const soup = await saveRecipe(ana, "Soup", 4, [["egg", 2, "each"], [null]]);
    const stew = await saveRecipe(ana, "Stew", 6, []);

    await plan(ana, period.id, soup.id);
    const res = await plan(ana, period.id, stew.id, 3);
    expect(res.statusCode).toBe(200);
    expect(periodSchema.parse(res.json()).recipes).toEqual([
      {
        recipeId: soup.id,
        title: "Soup",
        recipeServings: 4,
        servings: 4,
        cookedAt: null,
        lineCount: 2,
        unmatchedCount: 1,
      },
      {
        recipeId: stew.id,
        title: "Stew",
        recipeServings: 6,
        servings: 3,
        cookedAt: null,
        lineCount: 0,
        unmatchedCount: 0,
      },
    ]);
  });

  it("changes the servings of a recipe already planned, keeping one row", async () => {
    const period = await createPeriod(ana);
    const soup = await saveRecipe(ana, "Soup", 4, []);
    await plan(ana, period.id, soup.id);
    await plan(ana, period.id, soup.id, 10);
    await plan(ana, period.id, soup.id, 2.5);

    expect((await periodOf(ana, period.id)).recipes.map((recipe) => recipe.servings)).toEqual([
      2.5,
    ]);
    // Planned again with no servings: back to the recipe as written.
    await plan(ana, period.id, soup.id, null);
    expect((await periodOf(ana, period.id)).recipes[0]?.servings).toBe(4);
  });

  it("plans a recipe with no stated servings as written, and refuses to scale it", async () => {
    const period = await createPeriod(ana);
    const pickle = await saveRecipe(ana, "Pickle", null, [["egg", 2, "each"]]);

    expect((await plan(ana, period.id, pickle.id)).statusCode).toBe(200);
    expect((await periodOf(ana, period.id)).recipes[0]).toMatchObject({
      recipeServings: null,
      servings: null,
    });

    const res = await plan(ana, period.id, pickle.id, 6);
    expect(res.statusCode).toBe(400);
    expect(res.json().fields.servings).toMatch(/does not say how many it serves/);
    expect((await periodOf(ana, period.id)).recipes[0]?.servings).toBeNull();
  });

  it("takes a recipe out of the period", async () => {
    const period = await createPeriod(ana);
    const soup = await saveRecipe(ana, "Soup", 4, []);
    await plan(ana, period.id, soup.id);

    expect((await unplan(ana, period.id, soup.id)).statusCode).toBe(204);
    expect((await periodOf(ana, period.id)).recipes).toEqual([]);
    expect((await unplan(ana, period.id, soup.id)).statusCode).toBe(204);
    expect((await h.get(`/api/recipes/${soup.id}`, ana.cookies)).statusCode).toBe(200);
  });

  it("drops a recipe from its periods when the recipe is deleted", async () => {
    const period = await createPeriod(ana);
    const soup = await saveRecipe(ana, "Soup", 4, [["egg", 2, "each"]]);
    await plan(ana, period.id, soup.id);
    await send(ana, "DELETE", `/api/recipes/${soup.id}`);

    expect((await periodOf(ana, period.id)).recipes).toEqual([]);
    expect((await needsOf(ana, period.id)).rows).toEqual([]);
  });

  it("validates servings, and answers 404 for a recipe or period that does not exist", async () => {
    const period = await createPeriod(ana);
    const soup = await saveRecipe(ana, "Soup", 4, []);
    const missing = "00000000-0000-4000-8000-000000000000";

    for (const servings of [0, -2, 1001, "four"]) {
      const res = await send(ana, "PUT", `/api/periods/${period.id}/recipes/${soup.id}`, {
        servings,
      });
      expect(res.statusCode, String(servings)).toBe(400);
      expect(res.json().fields).toHaveProperty("servings");
    }
    expect((await plan(ana, period.id, missing)).statusCode).toBe(404);
    expect((await plan(ana, missing, soup.id)).statusCode).toBe(404);
    expect((await plan(ana, period.id, "not-an-id")).statusCode).toBe(400);
    expect((await periodOf(ana, period.id)).recipes).toEqual([]);
  });

  it(`allows at most ${PERIOD_MAX_RECIPES} recipes in a period`, async () => {
    const period = await createPeriod(ana);
    const householdId = ana.me.household.id;
    const made = await h.db
      .insert(recipes)
      .values(
        Array.from({ length: PERIOD_MAX_RECIPES }, (_, index) => ({
          householdId,
          title: `Recipe ${index}`,
        })),
      )
      .returning({ id: recipes.id });
    await h.db
      .insert(periodRecipes)
      .values(made.map((recipe) => ({ periodId: period.id, recipeId: recipe.id, householdId })));
    const oneMore = await saveRecipe(ana, "One more", 4, []);

    const res = await plan(ana, period.id, oneMore.id);
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/at most 50 recipes/);
    // One already planned can still be changed.
    expect((await plan(ana, period.id, made[0]!.id)).statusCode).toBe(200);
  });
});

describe("extras", () => {
  it("adds an ingredient with an amount, one with none, and a line of free text", async () => {
    const period = await createPeriod(ana);
    const milk = await ingredient("milk");
    const coffee = await ingredient("coffee");

    await addExtra(ana, period.id, { ingredientId: milk.id, amount: 1, unit: "gallon" });
    await addExtra(ana, period.id, { ingredientId: coffee.id });
    const res = await addExtra(ana, period.id, { label: "  paper towels " });
    expect(res.statusCode).toBe(201);

    expect(
      periodSchema
        .parse(res.json())
        .extras.map((extra) => [
          extra.ingredient?.name ?? null,
          extra.label,
          extra.amount,
          extra.unit,
        ]),
    ).toEqual([
      ["milk", null, 1, "gallon"],
      ["coffee", null, null, null],
      [null, "paper towels", null, null],
    ]);
  });

  it("accepts an amount in any unit that can be compared: flour by the cup", async () => {
    const period = await createPeriod(ana);
    const flour = await ingredient("all-purpose flour");
    const res = await addExtra(ana, period.id, { ingredientId: flour.id, amount: 5, unit: "cup" });
    expect(res.statusCode).toBe(201);
  });

  it("refuses an amount that cannot be compared, and says what to use (rule 3)", async () => {
    const period = await createPeriod(ana);
    const spinach = await ingredient("spinach");
    const res = await addExtra(ana, period.id, {
      ingredientId: spinach.id,
      amount: 2,
      unit: "cup",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().fields.unit).toBe("Use one of: g, kg, oz, lb.");
    expect((await periodOf(ana, period.id)).extras).toEqual([]);
  });

  it("changes an extra", async () => {
    const period = await createPeriod(ana);
    const milk = await ingredient("milk");
    const added = periodSchema.parse(
      (await addExtra(ana, period.id, { ingredientId: milk.id, amount: 1, unit: "gallon" })).json(),
    );
    const id = added.extras[0]!.id;

    const res = await send(
      ana,
      "PUT",
      `/api/periods/${period.id}/extras/${id}`,
      extraBody({ ingredientId: milk.id, amount: 2, unit: "quart" }),
    );
    expect(res.statusCode).toBe(200);
    expect(periodSchema.parse(res.json()).extras).toMatchObject([{ id, amount: 2, unit: "quart" }]);

    // An incomparable unit is refused on a change too, leaving the extra as it was.
    const bad = await send(
      ana,
      "PUT",
      `/api/periods/${period.id}/extras/${id}`,
      extraBody({ ingredientId: milk.id, amount: 2, unit: "each" }),
    );
    expect(bad.statusCode).toBe(400);
    expect((await periodOf(ana, period.id)).extras).toMatchObject([{ amount: 2, unit: "quart" }]);
  });

  it("removes an extra", async () => {
    const period = await createPeriod(ana);
    const added = periodSchema.parse(
      (await addExtra(ana, period.id, { label: "paper towels" })).json(),
    );
    const url = `/api/periods/${period.id}/extras/${added.extras[0]!.id}`;

    expect((await send(ana, "DELETE", url)).statusCode).toBe(204);
    expect((await periodOf(ana, period.id)).extras).toEqual([]);
    expect((await send(ana, "DELETE", url)).statusCode).toBe(204);
    expect((await send(ana, "PUT", url, extraBody({ label: "foil" }))).statusCode).toBe(404);
  });

  it("validates what is saved", async () => {
    const period = await createPeriod(ana);
    const milk = await ingredient("milk");
    const cases: [ExtraBody, string][] = [
      // Neither an ingredient nor text, and both at once.
      [{}, "label"],
      [{ ingredientId: milk.id, label: "milk" }, "label"],
      [{ label: "   " }, "label"],
      [{ label: "x".repeat(81) }, "label"],
      // Free text carries its amount in the text.
      [{ label: "paper towels", amount: 2, unit: "each" }, "amount"],
      [{ ingredientId: milk.id, amount: 2 }, "unit"],
      [{ ingredientId: milk.id, unit: "cup" }, "unit"],
      [{ ingredientId: milk.id, amount: 0, unit: "cup" }, "amount"],
      [{ ingredientId: milk.id, amount: 2, unit: "glug" }, "unit"],
      [{ ingredientId: "milk" }, "ingredientId"],
    ];
    for (const [body, field] of cases) {
      const res = await addExtra(ana, period.id, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().fields, JSON.stringify(body)).toHaveProperty(field);
    }

    const noSuch = await addExtra(ana, period.id, {
      ingredientId: "00000000-0000-4000-8000-000000000000",
    });
    expect(noSuch.statusCode).toBe(400);
    expect((await periodOf(ana, period.id)).extras).toEqual([]);
  });

  it(`allows at most ${PERIOD_MAX_EXTRAS} extras in a period`, async () => {
    const period = await createPeriod(ana);
    await h.db.insert(periodExtras).values(
      Array.from({ length: PERIOD_MAX_EXTRAS }, (_, index) => ({
        periodId: period.id,
        householdId: ana.me.household.id,
        label: `item ${index}`,
      })),
    );
    const res = await addExtra(ana, period.id, { label: "one more" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/at most 100 extras/);
  });
});

describe("M5 acceptance: the needs report matches a hand calculation", () => {
  // Three recipes against a known pantry, with the real seed catalogue. The
  // arithmetic is written out in docs/ROADMAP.md (M5) and beside the same example
  // in packages/shared/src/needs.test.ts.
  async function threeRecipes() {
    const period = await createPeriod(ana);

    const pancakes = await saveRecipe(ana, "Pancakes", 4, [
      ["all-purpose flour", 2, "cup"],
      ["egg", 2, "each"],
      ["milk", 1.5, "cup"],
      ["butter", 2, "tbsp"],
      ["salt"],
    ]);
    const spinachRice = await saveRecipe(ana, "Spinach rice", 2, [
      ["white rice", 1, "cup"],
      ["spinach", 2, "cup"],
      ["yellow onion", 1, "each"],
      ["garlic", 2, "each"],
      ["olive oil", 1, "tbsp"],
      ["salt"],
      ["parmesan cheese", 2, "tbsp", { optional: true }],
    ]);
    const tomatoChicken = await saveRecipe(ana, "Tomato chicken", 4, [
      ["chicken breast", 1, "lb"],
      ["yellow onion", 1, "each"],
      ["garlic", 4, "each"],
      ["spinach", 200, "g"],
      ["olive oil", 2, "tbsp"],
      ["all-purpose flour", 100, "g"],
      [null, undefined, undefined, { rawText: "1 (28 oz) can crushed tomatoes" }],
    ]);
    await plan(ana, period.id, pancakes.id, 6);
    await plan(ana, period.id, spinachRice.id);
    await plan(ana, period.id, tomatoChicken.id, 2);

    await addExtra(ana, period.id, {
      ingredientId: (await ingredient("egg")).id,
      amount: 6,
      unit: "each",
    });
    await addExtra(ana, period.id, { label: "paper towels" });

    await stock(ana, "all-purpose flour", 0.5, "lb");
    await stock(ana, "egg", 4, "each");
    await stock(ana, "milk", 1, "gallon");
    await stock(ana, "butter", 1, "each");
    await stock(ana, "yellow onion", 1, "each");
    await stock(ana, "spinach", 150, "g");
    await stock(ana, "olive oil", 1, "cup");
    // In the pantry but in no recipe: it must not appear.
    await stock(ana, "carrot", 5, "each");

    return { period, pancakes, spinachRice, tomatoChicken };
  }

  it("row by row, exactly", async () => {
    const { period } = await threeRecipes();
    const report = await needsOf(ana, period.id);

    expect(byName(report)).toEqual({
      // 3 cups × 236.5882365 ml × 0.53 g/ml = 376.175 g, plus 100 g × 0.5 = 426.175 g
      // = 0.940 lb, against 0.5 lb.
      "all-purpose flour": ["partly_covered", "0.94 lb", "0.5 lb", "0.44 lb"],
      // 3 tbsp × 14.78676 ml × 0.96 g/ml = 42.586 g; a stick is 113 g.
      butter: ["covered", "0.377 each", "1 each", "0 each"],
      "chicken breast": ["missing", "0.5 lb", "0 lb", "0.5 lb"],
      // 2 × 1.5 for the pancakes, plus 6 extra.
      egg: ["partly_covered", "9 each", "4 each", "5 each"],
      garlic: ["missing", "4 each", "0 each", "4 each"],
      milk: ["covered", "2.25 cup", "16 cup", "0 cup"],
      "olive oil": ["covered", "2 tbsp", "16 tbsp", "0 tbsp"],
      salt: ["assumed_on_hand", null, null, null],
      spinach: ["check_manually", "100 g", "150 g", null],
      "white rice": ["missing", "1 cup", "0 cup", "1 cup"],
      "yellow onion": ["partly_covered", "1.5 each", "1 each", "0.5 each"],
    });
  });

  it("with one row that correctly lands in check manually", async () => {
    const { period } = await threeRecipes();
    const spinach = (await needsOf(ana, period.id)).rows.find(
      (row) => row.ingredient.name === "spinach",
    )!;

    expect(spinach.status).toBe("check_manually");
    // Both amounts, each in the unit its recipe used.
    expect(
      spinach.parts.map((part) => [
        part.source.kind === "recipe" ? part.source.title : "extra",
        part.quantity,
        part.problem,
      ]),
    ).toEqual([
      ["Spinach rice", { amount: 2, unit: "cup" }, "missing_density"],
      ["Tomato chicken", { amount: 100, unit: "g" }, null],
    ]);
    expect(spinach.pantry).toEqual({ amount: 150, unit: "g" });
    expect(spinach.toBuy).toBeNull();
  });

  it("listing apart what it could not count", async () => {
    const { period, tomatoChicken, spinachRice } = await threeRecipes();
    const report = await needsOf(ana, period.id);

    expect(report.unmatched).toEqual([
      {
        recipeId: tomatoChicken.id,
        title: "Tomato chicken",
        rawText: "1 (28 oz) can crushed tomatoes",
        scale: 0.5,
      },
    ]);
    expect(report.optionalSkipped).toEqual([
      { recipeId: spinachRice.id, title: "Spinach rice", rawText: "2 tbsp parmesan cheese" },
    ]);
    expect(report.otherItems.map((item) => item.label)).toEqual(["paper towels"]);
  });

  it("and follows the pantry, the servings and the recipes as they change", async () => {
    const { period, pancakes, tomatoChicken } = await threeRecipes();
    const egg = async () => byName(await needsOf(ana, period.id)).egg;
    expect(await egg()).toEqual(["partly_covered", "9 each", "4 each", "5 each"]);

    // A dozen eggs bought: 4 + 12 on hand.
    await h.post(
      `/api/pantry/${(await ingredient("egg")).id}/adjust`,
      { amount: 12, unit: "each" },
      ana.cookies,
    );
    expect(await egg()).toEqual(["covered", "9 each", "16 each", "0 each"]);

    // Pancakes for 12 instead of 6: 2 × 3, plus the 6 extra.
    await plan(ana, period.id, pancakes.id, 12);
    expect(await egg()).toEqual(["covered", "12 each", "16 each", "0 each"]);

    // Pancakes dropped: only the extra half dozen is needed.
    await unplan(ana, period.id, pancakes.id);
    expect(await egg()).toEqual(["covered", "6 each", "16 each", "0 each"]);

    // The unmatched line filled in on the recipe: it is counted from then on.
    const saved = await send(ana, "PUT", `/api/recipes/${tomatoChicken.id}`, {
      title: "Tomato chicken",
      sourceUrl: null,
      imageUrl: null,
      servings: 4,
      notes: null,
      ingredients: [
        {
          rawText: "1 (28 oz) can crushed tomatoes",
          ingredientId: (await ingredient("canned diced tomato")).id,
          amount: 28,
          unit: "oz",
          preparation: null,
          optional: false,
        },
      ],
    });
    expect(saved.statusCode).toBe(200);
    const after = await needsOf(ana, period.id);
    expect(after.unmatched).toEqual([]);
    expect(byName(after)["canned diced tomato"]).toEqual(["missing", "14 oz", "0 oz", "14 oz"]);
  });
});

describe("the needs report", () => {
  it("is empty for a period with nothing planned", async () => {
    const period = await createPeriod(ana);
    const res = await h.get(`/api/periods/${period.id}/needs`, ana.cookies);
    expect(periodNeedsResponseSchema.parse(res.json())).toEqual({
      period: { id: period.id, ...WEEK, status: "planning", recipeCount: 0, extraCount: 0 },
      report: { rows: [], unmatched: [], otherItems: [], optionalSkipped: [] },
    });
  });

  it("counts a recipe with no stated servings as written", async () => {
    const period = await createPeriod(ana);
    const pickle = await saveRecipe(ana, "Pickle", null, [["egg", 3, "each"]]);
    await plan(ana, period.id, pickle.id);
    expect(byName(await needsOf(ana, period.id))).toEqual({
      egg: ["missing", "3 each", "0 each", "3 each"],
    });
  });

  it("says check manually when a planned recipe loses its servings", async () => {
    const period = await createPeriod(ana);
    const soup = await saveRecipe(ana, "Soup", 4, [["egg", 2, "each"]]);
    await plan(ana, period.id, soup.id, 8);
    await send(ana, "PUT", `/api/recipes/${soup.id}`, {
      title: "Soup",
      sourceUrl: null,
      imageUrl: null,
      servings: null,
      notes: null,
      ingredients: [
        {
          rawText: "2 eggs",
          ingredientId: (await ingredient("egg")).id,
          amount: 2,
          unit: "each",
          preparation: null,
          optional: false,
        },
      ],
    });

    const [egg] = (await needsOf(ana, period.id)).rows;
    expect(egg?.status).toBe("check_manually");
    expect(egg?.parts[0]).toMatchObject({
      quantity: { amount: 2, unit: "each" },
      problem: "unknown_servings",
    });
  });

  it("leaves out a recipe that has been cooked", async () => {
    const period = await createPeriod(ana);
    const soup = await saveRecipe(ana, "Soup", 4, [["egg", 2, "each"]]);
    await plan(ana, period.id, soup.id);
    // Set directly here; the cooked route has its own tests in shopping/routes.test.ts.
    await h.db
      .update(periodRecipes)
      .set({ cookedAt: new Date() })
      .where(eq(periodRecipes.recipeId, soup.id));

    expect((await needsOf(ana, period.id)).rows).toEqual([]);
    expect((await periodOf(ana, period.id)).recipes[0]?.cookedAt).not.toBeNull();
  });

  it("converts the pantry with the catalogue's facts as they are now, not as they were", async () => {
    // A weighed ingredient whose density is corrected after the pantry row is saved.
    const [row] = await h.db
      .insert(ingredients)
      .values({
        name: "zz-test syrup",
        category: "pantry",
        defaultDimension: "mass",
        densityGPerMl: 0.5,
      })
      .returning();
    const period = await createPeriod(ana);
    const sauce = await saveRecipe(ana, "Sauce", null, []);
    await h.db.insert(periodRecipes).values({
      periodId: period.id,
      recipeId: sauce.id,
      householdId: ana.me.household.id,
    });
    await h.post(
      `/api/periods/${period.id}/extras`,
      extraBody({ ingredientId: row!.id, amount: 400, unit: "g" }),
      ana.cookies,
    );
    // 2 cups at 0.5 g/ml is stored as 236.588 g: not enough.
    await send(ana, "PUT", `/api/pantry/${row!.id}`, { amount: 2, unit: "cup" });
    expect(byName(await needsOf(ana, period.id))["zz-test syrup"]).toEqual([
      "partly_covered",
      "3.381 cup",
      "2 cup",
      "1.381 cup",
    ]);

    // Corrected to 1 g/ml: the same 2 cups weigh 473.176 g, which is enough.
    await h.db.update(ingredients).set({ densityGPerMl: 1 }).where(eq(ingredients.id, row!.id));
    expect(byName(await needsOf(ana, period.id))["zz-test syrup"]).toEqual([
      "covered",
      "1.691 cup",
      "2 cup",
      "0 cup",
    ]);
  });
});

describe("household isolation", () => {
  it("requires a session for every period route", async () => {
    const id = "00000000-0000-4000-8000-000000000000";
    for (const [method, url, payload] of [
      ["GET", "/api/periods", undefined],
      ["POST", "/api/periods", WEEK],
      ["GET", `/api/periods/${id}`, undefined],
      ["PUT", `/api/periods/${id}`, WEEK],
      ["DELETE", `/api/periods/${id}`, undefined],
      ["PUT", `/api/periods/${id}/recipes/${id}`, {}],
      ["DELETE", `/api/periods/${id}/recipes/${id}`, undefined],
      ["POST", `/api/periods/${id}/extras`, extraBody({ label: "foil" })],
      ["PUT", `/api/periods/${id}/extras/${id}`, extraBody({ label: "foil" })],
      ["DELETE", `/api/periods/${id}/extras/${id}`, undefined],
      ["GET", `/api/periods/${id}/needs`, undefined],
    ] as const) {
      const res = await h.app.inject({ method, url, payload });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it("does not let another household read, change or delete a period", async () => {
    const ben = await h.createUser("ben@example.com", "Ben");
    const period = await createPeriod(ana);
    const soup = await saveRecipe(ana, "Soup", 4, [["egg", 2, "each"]]);
    await plan(ana, period.id, soup.id);
    const extraId = periodSchema.parse(
      (await addExtra(ana, period.id, { label: "paper towels" })).json(),
    ).extras[0]!.id;
    const url = `/api/periods/${period.id}`;

    expect(await listOf(ben)).toEqual([]);
    expect((await h.get(url, ben.cookies)).statusCode).toBe(404);
    expect((await h.get(`${url}/needs`, ben.cookies)).statusCode).toBe(404);
    expect((await send(ben, "PUT", url, { ...WEEK, name: "Stolen" })).statusCode).toBe(404);
    expect((await addExtra(ben, period.id, { label: "graffiti" })).statusCode).toBe(404);
    expect(
      (await send(ben, "PUT", `${url}/extras/${extraId}`, extraBody({ label: "graffiti" })))
        .statusCode,
    ).toBe(404);
    // Deletes act on Ben's own household, where none of this exists.
    expect((await send(ben, "DELETE", `${url}/extras/${extraId}`)).statusCode).toBe(204);
    expect((await unplan(ben, period.id, soup.id)).statusCode).toBe(204);
    expect((await send(ben, "DELETE", url)).statusCode).toBe(204);

    expect(await periodOf(ana, period.id)).toMatchObject({
      name: "Week of 4 Jan",
      recipes: [{ title: "Soup" }],
      extras: [{ label: "paper towels" }],
    });
  });

  it("does not let a recipe cross households in either direction", async () => {
    const ben = await h.createUser("ben@example.com", "Ben");
    const anasPeriod = await createPeriod(ana);
    const anasSoup = await saveRecipe(ana, "Soup", 4, [["egg", 2, "each"]]);
    const bensPeriod = await createPeriod(ben);
    const bensStew = await saveRecipe(ben, "Stew", 4, [["milk", 1, "cup"]]);

    // Ben's recipe into Ana's period, as Ben and as Ana; Ana's recipe into Ben's.
    expect((await plan(ben, anasPeriod.id, bensStew.id)).statusCode).toBe(404);
    expect((await plan(ana, anasPeriod.id, bensStew.id)).statusCode).toBe(404);
    expect((await plan(ben, bensPeriod.id, anasSoup.id)).statusCode).toBe(404);

    expect(await h.db.select().from(periodRecipes)).toEqual([]);
    expect((await needsOf(ana, anasPeriod.id)).rows).toEqual([]);
    expect((await needsOf(ben, bensPeriod.id)).rows).toEqual([]);
  });

  it("works a report out from the household's own pantry only", async () => {
    const ben = await h.createUser("ben@example.com", "Ben");
    const period = await createPeriod(ana);
    const soup = await saveRecipe(ana, "Soup", 4, [["egg", 2, "each"]]);
    await plan(ana, period.id, soup.id);
    await stock(ben, "egg", 12, "each");

    expect(byName(await needsOf(ana, period.id))).toEqual({
      egg: ["missing", "2 each", "0 each", "2 each"],
    });
  });

  it("shares periods between members of a household", async () => {
    const ben = await h.createUser("ben@example.com", "Ben");
    const period = await createPeriod(ana);
    const invite = await h.post("/api/household/invites", undefined, ana.cookies);
    await h.post(
      `/api/invites/${invite.json().url.split("/invite/")[1]}/accept`,
      undefined,
      ben.cookies,
    );

    expect((await listOf(ben)).map((item) => item.name)).toEqual(["Week of 4 Jan"]);
    expect((await addExtra(ben, period.id, { label: "foil" })).statusCode).toBe(201);
    expect((await periodOf(ana, period.id)).extras).toMatchObject([{ label: "foil" }]);
  });

  it("deletes a household's periods with the household", async () => {
    const ben = await h.createUser("ben@example.com", "Ben");
    const period = await createPeriod(ben);
    const stew = await saveRecipe(ben, "Stew", 4, []);
    await plan(ben, period.id, stew.id);
    await addExtra(ben, period.id, { label: "foil" });

    // Ben, the only member, leaves for Ana's household; his old one is deleted.
    const invite = await h.post("/api/household/invites", undefined, ana.cookies);
    await h.post(
      `/api/invites/${invite.json().url.split("/invite/")[1]}/accept`,
      undefined,
      ben.cookies,
    );

    expect(await h.db.select().from(periods)).toEqual([]);
    expect(await h.db.select().from(periodRecipes)).toEqual([]);
    expect(await h.db.select().from(periodExtras)).toEqual([]);
  });
});
