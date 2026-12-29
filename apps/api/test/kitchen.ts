// Short ways for a test to set a household up: recipes, a pantry, a period with
// a plan. Everything goes through the API, as a person's requests would.
import {
  ingredientSearchResponseSchema,
  pantryResponseSchema,
  periodNeedsResponseSchema,
  periodSchema,
  recipeSchema,
  type Ingredient,
  type NeedRow,
  type NeedsReport,
  type Period,
  type Recipe,
} from "@grocery-track/shared";
import { expect } from "vitest";
import type { Harness, TestUser } from "./harness";

/** A recipe line: ["all-purpose flour", 2, "cup"], ["salt"] for "to taste". */
export type Line = [name: string | null, amount?: number, unit?: string, extra?: object];

export const WEEK = { name: "Week of 4 Jan", startsOn: "2027-01-04", endsOn: "2027-01-10" };

export function kitchen(h: Harness) {
  function send(user: TestUser, method: "PUT" | "DELETE", url: string, payload?: object) {
    return h.app.inject({ method, url, payload, cookies: user.cookies });
  }

  /** Looks an ingredient up in the seed catalogue by its exact name. */
  async function ingredient(user: TestUser, name: string): Promise<Ingredient> {
    const res = await h.get(`/api/ingredients?q=${encodeURIComponent(name)}`, user.cookies);
    const found = ingredientSearchResponseSchema
      .parse(res.json())
      .ingredients.find((item) => item.name === name);
    if (!found) throw new Error(`no seed ingredient named ${name}`);
    return found;
  }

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
          ingredientId: name === null ? null : (await ingredient(user, name)).id,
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

  /** Sets what the pantry holds of an ingredient. */
  async function stock(user: TestUser, name: string, amount: number, unit: string) {
    const { id } = await ingredient(user, name);
    const res = await send(user, "PUT", `/api/pantry/${id}`, { amount, unit });
    expect(res.statusCode, res.body).toBe(200);
  }

  /** The pantry as `{ "egg": "12 each" }`. */
  async function pantryOf(user: TestUser): Promise<Record<string, string>> {
    const res = await h.get("/api/pantry", user.cookies);
    expect(res.statusCode, res.body).toBe(200);
    return Object.fromEntries(
      pantryResponseSchema
        .parse(res.json())
        .items.map((item) => [item.ingredient.name, `${item.amount} ${item.unit}`]),
    );
  }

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

  const plan = (user: TestUser, periodId: string, recipeId: string, servings?: number | null) =>
    send(
      user,
      "PUT",
      `/api/periods/${periodId}/recipes/${recipeId}`,
      servings === undefined ? {} : { servings },
    );

  /** Adds an extra and returns its id. */
  async function addExtra(
    user: TestUser,
    periodId: string,
    body: { ingredientId?: string; label?: string; amount?: number; unit?: string },
  ): Promise<string> {
    const before = new Set((await periodOf(user, periodId)).extras.map((extra) => extra.id));
    const res = await h.post(
      `/api/periods/${periodId}/extras`,
      { ingredientId: null, label: null, amount: null, unit: null, ...body },
      user.cookies,
    );
    expect(res.statusCode, res.body).toBe(201);
    const added = periodSchema.parse(res.json()).extras.find((extra) => !before.has(extra.id));
    return added!.id;
  }

  async function needsOf(user: TestUser, periodId: string): Promise<NeedsReport> {
    const res = await h.get(`/api/periods/${periodId}/needs`, user.cookies);
    expect(res.statusCode, res.body).toBe(200);
    return periodNeedsResponseSchema.parse(res.json()).report;
  }

  /** Brings `guest` into `host`'s household, by invitation. */
  async function join(host: TestUser, guest: TestUser) {
    const invite = await h.post("/api/household/invites", undefined, host.cookies);
    const code = invite.json().url.split("/invite/")[1];
    const res = await h.post(`/api/invites/${code}/accept`, undefined, guest.cookies);
    expect(res.statusCode, res.body).toBeLessThan(300);
  }

  return {
    send,
    join,
    ingredient,
    saveRecipe,
    stock,
    pantryOf,
    createPeriod,
    periodOf,
    plan,
    addExtra,
    needsOf,
  };
}

const text = (quantity: NeedRow["required"]) =>
  quantity === null ? null : `${quantity.amount} ${quantity.unit}`;

/** A report's rows as `{ egg: [to buy, in cart, remaining, outstanding] }`. */
export function tripByName(report: NeedsReport) {
  return Object.fromEntries(
    report.rows.map((row) => [
      row.ingredient.name,
      [text(row.toBuy), text(row.inCart), text(row.remaining), row.outstanding],
    ]),
  );
}
