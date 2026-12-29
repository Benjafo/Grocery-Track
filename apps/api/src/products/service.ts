import {
  CONFIRMED_PRODUCTS_MAX,
  conversionFactsOf,
  convertToDimension,
  isStoreInternalCode,
  parsePackageSize,
  unitSchema,
  type Ingredient,
  type ProductDetails,
  type ProductLookup,
  type Quantity,
} from "@grocery-track/shared";
import { and, asc, desc, eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { AuthContext } from "../auth/context";
import { toIngredient } from "../catalogue/ingredient";
import { findIngredients } from "../catalogue/search";
import type { Db } from "../db/client";
import { ingredients, productOverrides, products } from "../db/schema";
import { ownedBy } from "../household/scope";
import { MAPPER_VERSION, type ProductMapper } from "../llm/productMapper";
import { productMapAllowance, recordUsage, type LlmLimits } from "../llm/usage";
import { RESOLVE_MIN_SIMILARITY } from "../recipes/resolve";
import { ProductLookupError, type ProductSources } from "./sources";

// What a barcode is, for the household asking. The chain, in order:
//   1. the household's own answer (`product_overrides`), which is final;
//   2. the shared `products` table;
//   3. the outside product databases, whose answer is kept in `products`;
//   4. the product mapper, which suggests an ingredient, kept in `products` too.
// Everything after step 1 is a suggestion the household confirms on first scan.

export interface ProductServiceOptions {
  /** The outside product databases. Null: only barcodes already known can be found. */
  sources: ProductSources | null;
  /** Matches a product to an ingredient with an LLM. Null: no API key. */
  mapper: ProductMapper | null;
  limits: LlmLimits;
  now: () => Date;
}

type ProductRow = typeof products.$inferSelect;

/** How long a "no database knows this barcode" answer is remembered, in this process. */
const NOT_FOUND_TTL_MS = 10 * 60 * 1000;
const NOT_FOUND_MAX_ENTRIES = 5000;

const detailsOf = (row: ProductRow): ProductDetails => ({
  name: row.name,
  brand: row.brand,
  quantity: row.quantityText,
  source: row.source,
});

/** The size, if it is in a unit that can be compared for this ingredient. */
function comparableFor(ingredient: Ingredient, size: Quantity | null): Quantity | null {
  if (!size) return null;
  const converted = convertToDimension(
    size,
    ingredient.defaultDimension,
    conversionFactsOf(ingredient),
  );
  return converted.ok ? size : null;
}

function storedSize(row: ProductRow): Quantity | null {
  const unit = unitSchema.safeParse(row.packageUnit);
  return row.packageAmount !== null && unit.success
    ? { amount: row.packageAmount, unit: unit.data }
    : null;
}

export function createProductService(db: Db, options: ProductServiceOptions) {
  const notFound = new Map<string, number>();
  // One mapping at a time per barcode: two people scanning the same new product
  // together cause one LLM call, not two.
  const mapping = new Map<string, Promise<ProductRow>>();

  async function ingredientById(id: string | null): Promise<Ingredient | null> {
    if (id === null) return null;
    const [row] = await db.select().from(ingredients).where(eq(ingredients.id, id));
    return row ? toIngredient(row) : null;
  }

  async function productRow(gtin: string): Promise<ProductRow | null> {
    const [row] = await db.select().from(products).where(eq(products.gtin, gtin));
    return row ?? null;
  }

  /** Step 3. Null: no source knows it. Throws ProductLookupError when none could be asked. */
  async function fetchAndStore(gtin: string): Promise<ProductRow | null> {
    if (!options.sources) return null;
    const nowMs = options.now().getTime();
    const missedAt = notFound.get(gtin);
    if (missedAt !== undefined && nowMs - missedAt < NOT_FOUND_TTL_MS) return null;

    const found = await options.sources(gtin);
    if (!found) {
      if (notFound.size >= NOT_FOUND_MAX_ENTRIES) notFound.clear();
      notFound.set(gtin, nowMs);
      return null;
    }
    notFound.delete(gtin);
    await db
      .insert(products)
      .values({
        gtin,
        name: found.name,
        brand: found.brand,
        quantityText: found.quantity,
        source: found.source,
        raw: found.raw,
        fetchedAt: options.now(),
      })
      // Someone else scanned the same new product at the same moment.
      .onConflictDoNothing();
    return productRow(gtin);
  }

  /**
   * Step 4. Asks the mapper, within the limits, and keeps a successful answer.
   * Returns the row as it now stands; unchanged when no mapping could be made.
   */
  async function mapOnce(row: ProductRow, auth: AuthContext, log: FastifyBaseLogger) {
    const mapper = options.mapper;
    // No key; or an account whose email is unconfirmed, which may not spend on the LLM.
    if (!mapper || !auth.emailVerified) return row;
    const now = options.now();
    if ((await productMapAllowance(db, auth.userId, options.limits, now)) !== "ok") return row;

    const known = await db
      .select({ id: ingredients.id, name: ingredients.name })
      .from(ingredients)
      .where(eq(ingredients.reviewed, true))
      .orderBy(asc(ingredients.name));

    const result = await mapper.map(
      { name: row.name, brand: row.brand, quantity: row.quantityText },
      known.map(({ name }) => name),
    );
    await recordUsage(db, {
      userId: auth.userId,
      householdId: auth.householdId,
      kind: "product_map",
      model: mapper.model,
      usage: result.usage,
      at: now,
    });
    if (!result.match) {
      log.warn({ failure: result.failure, gtin: row.gtin }, "product mapping failed");
      return row;
    }

    const { ingredientName, package: size } = result.match;
    const ingredientId = known.find(({ name }) => name === ingredientName)?.id ?? null;
    await db
      .update(products)
      .set({
        ingredientId,
        packageAmount: size?.amount ?? null,
        packageUnit: size?.unit ?? null,
        mapperVersion: MAPPER_VERSION,
      })
      .where(eq(products.gtin, row.gtin));
    return (await productRow(row.gtin)) ?? row;
  }

  function mapped(row: ProductRow, auth: AuthContext, log: FastifyBaseLogger) {
    if (row.mapperVersion === MAPPER_VERSION) return Promise.resolve(row);
    const running = mapping.get(row.gtin);
    if (running) return running;
    const started = mapOnce(row, auth, log).finally(() => mapping.delete(row.gtin));
    mapping.set(row.gtin, started);
    return started;
  }

  /**
   * With no mapping (no key, a limit reached, a failed call), a product whose
   * name is itself an ingredient's name or alias ("Spaghetti") can still be
   * suggested. As strict as matching a recipe line, and only checked ingredients.
   */
  async function ingredientByName(row: ProductRow): Promise<Ingredient | null> {
    if (!row.name) return null;
    const [best] = await findIngredients(db, row.name, 1);
    if (!best?.reviewed) return null;
    return best.exact || best.similarity >= RESOLVE_MIN_SIMILARITY
      ? ingredientById(best.ingredient.id)
      : null;
  }

  /** The household's own answer for a barcode, if it has given one. */
  async function override(householdId: string, gtin: string) {
    const [row] = await db
      .select({ override: productOverrides, ingredient: ingredients })
      .from(productOverrides)
      .innerJoin(ingredients, eq(ingredients.id, productOverrides.ingredientId))
      .where(and(ownedBy(productOverrides, householdId), eq(productOverrides.gtin, gtin)));
    if (!row) return null;
    const unit = unitSchema.safeParse(row.override.packageUnit);
    if (!unit.success) return null;
    return {
      ingredient: toIngredient(row.ingredient),
      package: { amount: row.override.packageAmount, unit: unit.data },
    };
  }

  /**
   * Every barcode the household has confirmed, most recently confirmed first:
   * what a phone keeps so that a known product still scans with no connection.
   * Each entry is what `lookup` would answer for it.
   */
  async function confirmed(householdId: string): Promise<ProductLookup[]> {
    const rows = await db
      .select({ override: productOverrides, ingredient: ingredients, product: products })
      .from(productOverrides)
      .innerJoin(ingredients, eq(ingredients.id, productOverrides.ingredientId))
      .leftJoin(products, eq(products.gtin, productOverrides.gtin))
      .where(ownedBy(productOverrides, householdId))
      .orderBy(desc(productOverrides.confirmedAt), asc(productOverrides.gtin))
      .limit(CONFIRMED_PRODUCTS_MAX);
    return rows.flatMap((row) => {
      const unit = unitSchema.safeParse(row.override.packageUnit);
      // The same rule as `override`: an answer with an unreadable unit is no answer.
      if (!unit.success) return [];
      return [
        {
          gtin: row.override.gtin,
          outcome: row.product ? ("found" as const) : ("not_found" as const),
          product: row.product ? detailsOf(row.product) : null,
          ingredient: toIngredient(row.ingredient),
          package: { amount: row.override.packageAmount, unit: unit.data },
          confirmed: true,
        },
      ];
    });
  }

  /** Everything known about a 14-digit product number, for this household. */
  async function lookup(
    auth: AuthContext,
    gtin: string,
    log: FastifyBaseLogger,
  ): Promise<ProductLookup> {
    const nothing = { gtin, product: null, ingredient: null, package: null, confirmed: false };
    // A store's own label: a different number every time the item is weighed.
    if (isStoreInternalCode(gtin)) return { ...nothing, outcome: "store_code" };

    const own = await override(auth.householdId, gtin);
    if (own) {
      // Confirmed: nothing outside is asked, and nothing is suggested.
      const row = await productRow(gtin);
      return {
        gtin,
        outcome: row ? "found" : "not_found",
        product: row ? detailsOf(row) : null,
        ingredient: own.ingredient,
        package: own.package,
        confirmed: true,
      };
    }

    let row = await productRow(gtin);
    if (!row) {
      try {
        row = await fetchAndStore(gtin);
      } catch (error) {
        if (!(error instanceof ProductLookupError)) throw error;
        log.warn({ err: error, gtin }, "product lookup failed");
        return { ...nothing, outcome: "unavailable" };
      }
    }
    if (!row) return { ...nothing, outcome: "not_found" };

    row = await mapped(row, auth, log);
    // The mapper's answer, when it has given one, stands, even when it is "none".
    const ingredient =
      row.mapperVersion === MAPPER_VERSION
        ? await ingredientById(row.ingredientId)
        : await ingredientByName(row);
    // The printed size, read by rule, is preferred to the mapper's reading of it.
    const size =
      (row.quantityText ? parsePackageSize(row.quantityText, ingredient?.countLabel) : null) ??
      storedSize(row);
    return {
      gtin,
      outcome: "found",
      product: detailsOf(row),
      ingredient,
      package: ingredient ? comparableFor(ingredient, size) : size,
      confirmed: false,
    };
  }

  return { lookup, override, confirmed, productRow };
}

export type ProductService = ReturnType<typeof createProductService>;
