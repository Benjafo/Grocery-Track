import {
  BASE_UNIT,
  CART_MAX_ROWS,
  CART_UNCONFIRMED,
  cartAddRequestSchema,
  normalizeGtin,
  productLabel,
  recipeUse,
  roundAmount,
  totalsByIngredient,
  unitSchema,
  type CartItem,
  type CartResponse,
  type CookedResponse,
  type FinishTripResponse,
  type Ingredient,
  type LineNotUsed,
  type TripResponse,
  type Unit,
} from "@grocery-track/shared";
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authOf, requireSession } from "../auth/context";
import { toBaseOrReply } from "../catalogue/comparable";
import { toIngredient } from "../catalogue/ingredient";
import type { Db } from "../db/client";
import {
  cartItems,
  ingredients,
  periodExtras,
  periodRecipes,
  periods,
  products,
  recipeIngredients,
  recipes,
  users,
} from "../db/schema";
import { ownedBy } from "../household/scope";
import { parseOrReply } from "../http/validate";
import { changePantry } from "../pantry/change";
import { gatherPlan, periodSummaries } from "../periods/gather";
import type { ProductService } from "../products/service";

export interface ShoppingOptions {
  /** Answers which ingredient a confirmed barcode is. */
  products: ProductService;
  now?: () => Date;
}

const periodParams = z.object({ id: z.uuid() });
const cartItemParams = z.object({ id: z.uuid(), itemId: z.uuid() });
const periodRecipeParams = z.object({ id: z.uuid(), recipeId: z.uuid() });

// The same answer whether a period does not exist or belongs to another household.
const NO_PERIOD = { error: "That shopping period does not exist." };

type CartRow = typeof cartItems.$inferSelect;

export function registerShoppingRoutes(
  app: FastifyInstance,
  db: Db,
  options: ShoppingOptions,
): void {
  const now = options.now ?? (() => new Date());

  async function periodExists(householdId: string, id: string): Promise<boolean> {
    const [row] = await db
      .select({ id: periods.id })
      .from(periods)
      .where(and(ownedBy(periods, householdId), eq(periods.id, id)));
    return row !== undefined;
  }

  /** In the cart now: not taken back out, and not yet moved to the pantry. */
  const inCartNow = (householdId: string, periodId: string) =>
    and(
      ownedBy(cartItems, householdId),
      eq(cartItems.periodId, periodId),
      isNull(cartItems.removedAt),
      isNull(cartItems.stockedAt),
    );

  /** Cart rows in the shape the API returns, newest first. */
  async function cartOf(householdId: string, periodId: string, ids?: string[]) {
    if (ids?.length === 0) return [];
    const rows = await db
      .select({
        item: cartItems,
        ingredient: ingredients,
        label: periodExtras.label,
        productName: products.name,
        productBrand: products.brand,
        productQuantity: products.quantityText,
        addedBy: users.displayName,
      })
      .from(cartItems)
      .leftJoin(ingredients, eq(ingredients.id, cartItems.ingredientId))
      .leftJoin(
        periodExtras,
        and(eq(periodExtras.id, cartItems.extraId), ownedBy(periodExtras, householdId)),
      )
      .leftJoin(products, eq(products.gtin, cartItems.gtin))
      // A name is shown only while that person is still in this household.
      .leftJoin(users, and(eq(users.id, cartItems.addedBy), eq(users.householdId, householdId)))
      .where(and(inCartNow(householdId, periodId), ids ? inArray(cartItems.id, ids) : undefined))
      .orderBy(desc(cartItems.createdAt), desc(cartItems.id));

    return rows.map((row): CartItem => {
      // Only units that passed unitSchema are written. A row that somehow holds
      // anything else is shown with no amount, and finishing the trip leaves it
      // in the cart instead of guessing.
      const unit = unitSchema.nullable().catch(null).parse(row.item.unit);
      return {
        id: row.item.id,
        ingredient: row.ingredient ? toIngredient(row.ingredient) : null,
        extraId: row.item.extraId,
        label: row.label,
        product: productLabel({
          name: row.productName,
          brand: row.productBrand,
          quantity: row.productQuantity,
        }),
        gtin: row.item.gtin,
        packages: row.item.packages,
        amount: unit === null ? null : row.item.amount,
        unit,
        addedBy: row.addedBy,
        addedAt: row.item.createdAt.toISOString(),
      };
    });
  }

  /**
   * The whole trip in one answer: the plan, the pantry rows it is set against,
   * and the cart. The shopping screen polls this and works the list out itself
   * with `tripReport`, the same function as the needs report, so it can keep the
   * list right from what it holds while the phone has no connection.
   */
  app.get("/api/periods/:id/trip", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const params = parseOrReply(periodParams, request.params, reply);
    if (!params) return reply;
    const [period] = await periodSummaries(db, auth.householdId, params.id);
    if (!period) return reply.code(404).send(NO_PERIOD);

    const [plan, cart, stocked] = await Promise.all([
      gatherPlan(db, auth.householdId, params.id),
      cartOf(auth.householdId, params.id),
      // Extras ticked on a trip since finished: out of the cart, and still ticked.
      db
        .select({ extraId: cartItems.extraId })
        .from(cartItems)
        .where(
          and(
            ownedBy(cartItems, auth.householdId),
            eq(cartItems.periodId, params.id),
            isNull(cartItems.removedAt),
            isNotNull(cartItems.stockedAt),
            isNotNull(cartItems.extraId),
          ),
        ),
    ]);
    const body: TripResponse = {
      period,
      plan,
      cart,
      stockedExtraIds: [...new Set(stocked.flatMap((row) => (row.extraId ? [row.extraId] : [])))],
    };
    return body;
  });

  /** What is in the cart on this trip. */
  app.get("/api/periods/:id/cart", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const params = parseOrReply(periodParams, request.params, reply);
    if (!params) return reply;
    if (!(await periodExists(auth.householdId, params.id))) return reply.code(404).send(NO_PERIOD);
    const body: CartResponse = { items: await cartOf(auth.householdId, params.id) };
    return body;
  });

  /**
   * Puts something in the cart: a scanned product the household has confirmed, an
   * ingredient with a typed amount, or a tick against a free-text extra. The row's
   * id comes from the client, so sending the same request twice adds one row.
   */
  app.post("/api/periods/:id/cart", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const params = parseOrReply(periodParams, request.params, reply);
    if (!params) return reply;
    const body = parseOrReply(cartAddRequestSchema, request.body, reply);
    if (!body) return reply;
    if (!(await periodExists(auth.householdId, params.id))) return reply.code(404).send(NO_PERIOD);

    const badGtin = () => reply.code(400).send({ error: "Not a valid product number." });
    let values: Pick<CartRow, "ingredientId" | "extraId" | "gtin" | "packages" | "amount" | "unit">;

    if (body.kind === "scan") {
      if (normalizeGtin(body.gtin) !== body.gtin) return badGtin();
      const own = await options.products.override(auth.householdId, body.gtin);
      if (!own) {
        // Never guessed: what a barcode is must be confirmed by this household once.
        return reply.code(409).send({
          error: "Say what this product is before adding it.",
          code: CART_UNCONFIRMED,
        });
      }
      values = {
        ingredientId: own.ingredient.id,
        extraId: null,
        gtin: body.gtin,
        packages: body.packages,
        amount: roundAmount(own.package.amount * body.packages),
        unit: own.package.unit,
      };
    } else if (body.kind === "ingredient") {
      if (body.gtin !== null && normalizeGtin(body.gtin) !== body.gtin) return badGtin();
      const [row] = await db
        .select()
        .from(ingredients)
        .where(eq(ingredients.id, body.ingredientId));
      if (!row) {
        const message = "That ingredient does not exist.";
        return reply.code(400).send({ error: message, fields: { ingredientId: message } });
      }
      // The household's own statement, so it must be comparable (decision 21).
      if (toBaseOrReply(toIngredient(row), body, reply) === null) return reply;
      values = {
        ingredientId: row.id,
        extraId: null,
        gtin: body.gtin,
        packages: 1,
        amount: roundAmount(body.amount),
        unit: body.unit,
      };
    } else {
      const [extra] = await db
        .select({ id: periodExtras.id, ingredientId: periodExtras.ingredientId })
        .from(periodExtras)
        .where(
          and(
            ownedBy(periodExtras, auth.householdId),
            eq(periodExtras.periodId, params.id),
            eq(periodExtras.id, body.extraId),
          ),
        );
      if (!extra) return reply.code(404).send({ error: "That item is not on the list." });
      if (extra.ingredientId !== null) {
        // An ingredient on the list is bought like any other, with an amount.
        return reply.code(400).send({ error: "Add this item with the amount you bought." });
      }
      values = {
        ingredientId: null,
        extraId: extra.id,
        gtin: null,
        packages: 1,
        amount: null,
        unit: null,
      };
    }

    const outcome = await db.transaction(async (tx) => {
      // Locking the period keeps the row limit and the one-tick-per-extra rule
      // true when two people add at the same moment.
      await tx
        .select({ id: periods.id })
        .from(periods)
        .where(and(ownedBy(periods, auth.householdId), eq(periods.id, params.id)))
        .for("update");

      const [same] = await tx
        .select({ householdId: cartItems.householdId, periodId: cartItems.periodId })
        .from(cartItems)
        .where(eq(cartItems.id, body.id));
      if (same) {
        // The same request again; or an id that is somehow already in use.
        const ours = same.householdId === auth.householdId && same.periodId === params.id;
        return ours ? "repeat" : "id_taken";
      }

      if (values.extraId !== null) {
        const [ticked] = await tx
          .select({ id: cartItems.id })
          .from(cartItems)
          .where(
            and(
              ownedBy(cartItems, auth.householdId),
              eq(cartItems.extraId, values.extraId),
              isNull(cartItems.removedAt),
            ),
          );
        if (ticked) return "repeat";
      }

      const [{ rows } = { rows: 0 }] = await tx
        .select({ rows: sql<number>`count(*)::int` })
        .from(cartItems)
        .where(and(ownedBy(cartItems, auth.householdId), eq(cartItems.periodId, params.id)));
      if (rows >= CART_MAX_ROWS) return "full";

      await tx.insert(cartItems).values({
        id: body.id,
        periodId: params.id,
        householdId: auth.householdId,
        addedBy: auth.userId,
        createdAt: now(),
        ...values,
      });
      // Putting something in the cart is what starts a trip, or a second one.
      await tx
        .update(periods)
        .set({ status: "shopping", updatedAt: now() })
        .where(and(ownedBy(periods, auth.householdId), eq(periods.id, params.id)));
      return "added";
    });

    if (outcome === "id_taken") {
      return reply.code(400).send({ error: "Each cart row needs its own id." });
    }
    if (outcome === "full") {
      return reply.code(400).send({ error: "This cart is full. Finish the trip to empty it." });
    }
    const cart: CartResponse = { items: await cartOf(auth.householdId, params.id) };
    return reply.code(outcome === "added" ? 201 : 200).send(cart);
  });

  /**
   * Takes a row back out of the cart. The row is kept, marked removed. Removing
   * one that is not there (or was already moved to the pantry) is not an error.
   */
  app.delete(
    "/api/periods/:id/cart/:itemId",
    { preHandler: requireSession },
    async (request, reply) => {
      const auth = authOf(request);
      const params = parseOrReply(cartItemParams, request.params, reply);
      if (!params) return reply;
      await db
        .update(cartItems)
        .set({ removedAt: now() })
        .where(and(inCartNow(auth.householdId, params.id), eq(cartItems.id, params.itemId)));
      return reply.code(204).send();
    },
  );

  /**
   * Finishes the trip: everything in the cart is added to the pantry and the
   * period is done. A row whose amount cannot be converted for the pantry stays in
   * the cart and is reported, never guessed at (rule 3). Finishing twice adds
   * nothing the second time.
   */
  app.post("/api/periods/:id/finish", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    const params = parseOrReply(periodParams, request.params, reply);
    if (!params) return reply;

    const result = await db.transaction(async (tx) => {
      // Locked, so two people finishing at once stock the pantry once.
      const [period] = await tx
        .select({ id: periods.id })
        .from(periods)
        .where(and(ownedBy(periods, auth.householdId), eq(periods.id, params.id)))
        .for("update");
      if (!period) return null;

      const rows = await tx
        .select()
        .from(cartItems)
        .where(inCartNow(auth.householdId, params.id))
        .orderBy(asc(cartItems.createdAt), asc(cartItems.id));

      const bought = rows.flatMap((row) => {
        if (row.ingredientId === null) return [];
        const unit = unitSchema.safeParse(row.unit);
        // An unreadable unit means the amount means nothing: not a number, so it
        // is handed back as not counted.
        return [
          {
            id: row.id,
            ingredientId: row.ingredientId,
            amount: unit.success && row.amount !== null ? row.amount : Number.NaN,
            unit: unit.success ? unit.data : ("each" satisfies Unit),
          },
        ];
      });
      const ingredientIds = [...new Set(bought.map((item) => item.ingredientId))];
      const catalogue =
        ingredientIds.length === 0
          ? []
          : (await tx.select().from(ingredients).where(inArray(ingredients.id, ingredientIds))).map(
              toIngredient,
            );
      const byId = new Map(catalogue.map((ingredient) => [ingredient.id, ingredient]));

      const { totals, notCounted } = totalsByIngredient(bought, catalogue);
      const notStocked = new Set(notCounted.map(({ item }) => item.id));

      const stocked: FinishTripResponse["stocked"] = [];
      // In id order: see `changePantry` on deadlocks.
      for (const total of totals.sort((a, b) => a.ingredientId.localeCompare(b.ingredientId))) {
        const ingredient = byId.get(total.ingredientId)!;
        const changed = await changePantry(tx, auth.householdId, ingredient, total.baseAmount, {
          newUnit: total.unit,
          create: true,
          now: now(),
        });
        const unit = unitSchema
          .catch(BASE_UNIT[ingredient.defaultDimension])
          .parse(changed!.row.unit);
        stocked.push({ ingredient, pantry: { amount: changed!.row.amount, unit } });
      }

      const done = rows.filter((row) => !notStocked.has(row.id)).map((row) => row.id);
      if (done.length > 0) {
        await tx
          .update(cartItems)
          .set({ stockedAt: now() })
          .where(and(ownedBy(cartItems, auth.householdId), inArray(cartItems.id, done)));
      }
      await tx
        .update(periods)
        .set({ status: "done", updatedAt: now() })
        .where(and(ownedBy(periods, auth.householdId), eq(periods.id, params.id)));

      return {
        stocked,
        notStockedIds: [...notStocked],
        tickedOff: rows.filter((row) => row.extraId !== null).length,
      };
    });
    if (!result) return reply.code(404).send(NO_PERIOD);

    const body: FinishTripResponse = {
      stocked: result.stocked.sort((a, b) => a.ingredient.name.localeCompare(b.ingredient.name)),
      notStocked: await cartOf(auth.householdId, params.id, result.notStockedIds),
      tickedOff: result.tickedOff,
    };
    return body;
  });

  /**
   * Marks a planned recipe as cooked and takes what it used out of the pantry:
   * each line's amount, scaled to the servings planned. The pantry never goes
   * below zero. Lines that take nothing out are listed with the reason. Marking
   * the same recipe again changes nothing.
   */
  app.post(
    "/api/periods/:id/recipes/:recipeId/cooked",
    { preHandler: requireSession },
    async (request, reply) => {
      const auth = authOf(request);
      const params = parseOrReply(periodRecipeParams, request.params, reply);
      if (!params) return reply;

      const thisRow = and(
        ownedBy(periodRecipes, auth.householdId),
        eq(periodRecipes.periodId, params.id),
        eq(periodRecipes.recipeId, params.recipeId),
      );

      const result = await db.transaction(async (tx): Promise<CookedResponse | null> => {
        // Locked, so a double tap takes the ingredients out once.
        const [planned] = await tx.select().from(periodRecipes).where(thisRow).for("update");
        if (!planned) return null;
        if (planned.cookedAt !== null) return { alreadyCooked: true, used: [], notUsed: [] };

        const [recipe] = await tx
          .select({ servings: recipes.servings })
          .from(recipes)
          .where(and(ownedBy(recipes, auth.householdId), eq(recipes.id, params.recipeId)));
        if (!recipe) return null;
        const lineRows = await tx
          .select()
          .from(recipeIngredients)
          .where(
            and(
              ownedBy(recipeIngredients, auth.householdId),
              eq(recipeIngredients.recipeId, params.recipeId),
            ),
          )
          .orderBy(asc(recipeIngredients.position));

        const use = recipeUse({
          recipeServings: recipe.servings,
          targetServings: planned.servings,
          lines: lineRows.map((row) => {
            const unit = unitSchema.safeParse(row.unit);
            const readable = row.amount !== null && unit.success;
            return {
              rawText: row.rawText,
              ingredientId: row.ingredientId,
              optional: row.optional,
              // A unit that cannot be read is no amount at all.
              amount: readable ? row.amount : null,
              unit: readable ? unit.data : null,
            };
          }),
        });

        const ingredientIds = [...new Set(use.used.map((line) => line.ingredientId))];
        const catalogue =
          ingredientIds.length === 0
            ? []
            : (
                await tx.select().from(ingredients).where(inArray(ingredients.id, ingredientIds))
              ).map(toIngredient);
        const byId = new Map<string, Ingredient>(catalogue.map((item) => [item.id, item]));

        const { totals, notCounted } = totalsByIngredient(use.used, catalogue);
        const notUsed: LineNotUsed[] = [
          ...use.notUsed,
          ...notCounted.map(({ item }) => ({
            rawText: item.rawText,
            reason: "cannot_convert" as const,
          })),
        ];
        const uncounted = new Set(notCounted.map(({ item }) => item));

        const used: CookedResponse["used"] = [];
        // In id order: see `changePantry` on deadlocks.
        for (const total of totals.sort((a, b) => a.ingredientId.localeCompare(b.ingredientId))) {
          const ingredient = byId.get(total.ingredientId)!;
          const changed = await changePantry(tx, auth.householdId, ingredient, -total.baseAmount, {
            newUnit: total.unit,
            create: false,
            now: now(),
          });
          if (!changed) {
            // Nothing recorded to take from; a zero row is not invented.
            for (const line of use.used) {
              if (line.ingredientId === ingredient.id && !uncounted.has(line)) {
                notUsed.push({ rawText: line.rawText, reason: "not_in_pantry" });
              }
            }
            continue;
          }
          const unit = unitSchema
            .catch(BASE_UNIT[ingredient.defaultDimension])
            .parse(changed.row.unit);
          used.push({
            ingredient,
            pantry: { amount: changed.row.amount, unit },
            ranOut: changed.shortBy > 0,
          });
        }

        await tx.update(periodRecipes).set({ cookedAt: now() }).where(thisRow);

        // Lines back in the order the recipe lists them.
        const order = new Map(lineRows.map((row, index) => [row.rawText, index]));
        return {
          alreadyCooked: false,
          used: used.sort((a, b) => a.ingredient.name.localeCompare(b.ingredient.name)),
          notUsed: notUsed.sort(
            (a, b) => (order.get(a.rawText) ?? 0) - (order.get(b.rawText) ?? 0),
          ),
        };
      });

      if (!result) {
        return reply.code(404).send({ error: "That recipe is not planned for this period." });
      }
      return result;
    },
  );
}
