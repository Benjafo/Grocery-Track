// Barcode -> product details, from the outside product databases: Open Food Facts
// first, then (when a key is configured) USDA FoodData Central. Nothing is cached
// here; `createProductService` keeps what is found in the `products` table.
//
// These are the only outbound requests the product code makes. Their addresses are
// fixed and only a validated product number is put into them, so they do not go
// through the guarded fetcher, which exists for addresses a user supplies (rule 6).
import { isStoreInternalCode, normalizeGtin, type ProductSource } from "@grocery-track/shared";
import { z } from "zod";

/** A product as one of the databases describes it. */
export interface SourceProduct {
  name: string | null;
  brand: string | null;
  /** Package size as printed, e.g. "38 oz". Free text. */
  quantity: string | null;
  source: ProductSource;
  /** The fields kept from the source's answer, for the `products.raw` column. */
  raw: Record<string, unknown>;
}

/** A data source could not be reached or answered with an error. Not a "not found". */
export class ProductLookupError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ProductLookupError";
  }
}

/** Looks a 14-digit product number up. Null: no source knows it. Throws ProductLookupError. */
export type ProductSources = (gtin14: string) => Promise<SourceProduct | null>;

export interface ProductSourcesOptions {
  /** Sent to Open Food Facts, which asks clients to identify themselves. */
  userAgent: string;
  /** Key for USDA FoodData Central. Without it that source is not asked. */
  usdaApiKey?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const OFF_FIELDS = "code,product_name,product_name_en,generic_name,brands,quantity";

const offResponseSchema = z.object({
  status: z.union([z.number(), z.string()]).optional(),
  product: z
    .object({
      product_name: z.string().nullish(),
      product_name_en: z.string().nullish(),
      generic_name: z.string().nullish(),
      brands: z.string().nullish(),
      quantity: z.string().nullish(),
    })
    .optional(),
});

const usdaResponseSchema = z.object({
  foods: z
    .array(
      z.object({
        fdcId: z.number().nullish(),
        gtinUpc: z.string().nullish(),
        description: z.string().nullish(),
        brandName: z.string().nullish(),
        brandOwner: z.string().nullish(),
        packageWeight: z.string().nullish(),
      }),
    )
    .default([]),
});

function firstNonBlank(...values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

/** Open Food Facts indexes retail products by their 13-digit (or 8-digit) code. */
function offCode(gtin14: string): string {
  if (gtin14.startsWith("000000")) return gtin14.slice(6);
  return gtin14.startsWith("0") ? gtin14.slice(1) : gtin14;
}

/** The USDA data holds some product numbers in 14 digits and some in 12 or 13. */
function usdaCodes(gtin14: string): string[] {
  const short = gtin14.startsWith("00") ? gtin14.slice(2) : offCode(gtin14);
  return [...new Set([gtin14, short])];
}

export function createProductSources(options: ProductSourcesOptions): ProductSources {
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;

  async function getJson(source: string, url: string, headers: Record<string, string>) {
    let response: Response;
    try {
      response = await doFetch(url, {
        headers: { Accept: "application/json", ...headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (cause) {
      throw new ProductLookupError(`${source} could not be reached.`, { cause });
    }
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new ProductLookupError(`${source} answered with HTTP ${response.status}.`);
    }
    return (await response.json().catch(() => undefined)) as unknown;
  }

  async function fromOpenFoodFacts(gtin14: string): Promise<SourceProduct | null> {
    const body = await getJson(
      "Open Food Facts",
      `https://world.openfoodfacts.org/api/v2/product/${offCode(gtin14)}.json?fields=${OFF_FIELDS}`,
      { "User-Agent": options.userAgent },
    );
    if (body === null) return null;
    const parsed = offResponseSchema.safeParse(body);
    if (!parsed.success) {
      throw new ProductLookupError("Open Food Facts sent a response in an unexpected format.");
    }
    const { status, product } = parsed.data;
    if (Number(status) !== 1 || !product) return null;

    const name = firstNonBlank(product.product_name, product.product_name_en, product.generic_name);
    // `brands` is a comma-separated list; the first entry is the main brand.
    const brand = firstNonBlank(product.brands?.split(",")[0]);
    if (name === null && brand === null) return null;
    return {
      name,
      brand,
      quantity: firstNonBlank(product.quantity),
      source: "open_food_facts",
      raw: { ...product },
    };
  }

  async function fromUsda(gtin14: string, apiKey: string): Promise<SourceProduct | null> {
    for (const code of usdaCodes(gtin14)) {
      const body = await getJson(
        "USDA FoodData Central",
        `https://api.nal.usda.gov/fdc/v1/foods/search?query=${code}&dataType=Branded&pageSize=5`,
        // In a header, not the address, so the key stays out of any log of URLs.
        { "X-Api-Key": apiKey },
      );
      if (body === null) continue;
      const parsed = usdaResponseSchema.safeParse(body);
      if (!parsed.success) {
        throw new ProductLookupError("USDA FoodData Central sent an unexpected response.");
      }
      // The search matches text too: only a food whose own number is this one counts.
      const food = parsed.data.foods.find(
        (candidate) => candidate.gtinUpc && normalizeGtin(candidate.gtinUpc) === gtin14,
      );
      if (!food) continue;
      const name = firstNonBlank(food.description);
      const brand = firstNonBlank(food.brandName, food.brandOwner);
      if (name === null && brand === null) continue;
      return {
        name,
        brand,
        quantity: firstNonBlank(food.packageWeight),
        source: "usda",
        raw: { ...food },
      };
    }
    return null;
  }

  return async function lookup(gtin14: string): Promise<SourceProduct | null> {
    // Store-printed codes (variable weight, in-store coupons) mean nothing outside that store.
    if (isStoreInternalCode(gtin14)) return null;

    let offFailure: unknown = null;
    try {
      const product = await fromOpenFoodFacts(gtin14);
      if (product) return product;
    } catch (error) {
      offFailure = error;
    }

    if (options.usdaApiKey) {
      try {
        const product = await fromUsda(gtin14, options.usdaApiKey);
        if (product) return product;
      } catch (error) {
        // The second source failing does not undo a clear "not found" from the first.
        if (!offFailure) return null;
        throw error;
      }
    }

    // "Not found" is only true if the main source was actually asked.
    if (offFailure) throw offFailure;
    return null;
  };
}
