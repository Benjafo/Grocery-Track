// Barcode -> product details, from Open Food Facts, with a small in-memory cache.
// Milestone M6 replaces the cache with the `products` table and adds the household
// override and USDA steps described in docs/ARCHITECTURE.md.
import { isStoreInternalCode, type ProductInfo } from "@grocery-track/shared";
import { z } from "zod";

const OFF_FIELDS = "code,product_name,product_name_en,generic_name,brands,quantity";
const FOUND_TTL_MS = 24 * 60 * 60 * 1000;
const NOT_FOUND_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 1000;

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

/** The data source could not be reached or answered with an error. Not a "not found". */
export class ProductLookupError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ProductLookupError";
  }
}

export type ProductLookup = (gtin14: string) => Promise<ProductInfo>;

export interface ProductLookupOptions {
  /** Sent to Open Food Facts, which asks clients to identify themselves. */
  userAgent: string;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

function firstNonBlank(...values: Array<string | null | undefined>): string | null {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

function notFound(gtin: string): ProductInfo {
  return { gtin, found: false, name: null, brand: null, quantity: null, source: null };
}

/** Open Food Facts indexes retail products by their 13-digit (or 8-digit) code. */
function offCode(gtin14: string): string {
  if (gtin14.startsWith("000000")) return gtin14.slice(6);
  return gtin14.startsWith("0") ? gtin14.slice(1) : gtin14;
}

export function createProductLookup(options: ProductLookupOptions): ProductLookup {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? 8000;
  const cache = new Map<string, { info: ProductInfo; expires: number }>();

  async function fromOpenFoodFacts(gtin14: string): Promise<ProductInfo> {
    const url = `https://world.openfoodfacts.org/api/v2/product/${offCode(gtin14)}.json?fields=${OFF_FIELDS}`;
    let response: Response;
    try {
      response = await doFetch(url, {
        headers: { "User-Agent": options.userAgent, Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (cause) {
      throw new ProductLookupError("Open Food Facts could not be reached.", { cause });
    }
    if (response.status === 404) return notFound(gtin14);
    if (!response.ok) {
      throw new ProductLookupError(`Open Food Facts answered with HTTP ${response.status}.`);
    }

    const parsed = offResponseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) {
      throw new ProductLookupError("Open Food Facts sent a response in an unexpected format.");
    }
    const { status, product } = parsed.data;
    if (Number(status) !== 1 || !product) return notFound(gtin14);

    const name = firstNonBlank(product.product_name, product.product_name_en, product.generic_name);
    // `brands` is a comma-separated list; the first entry is the main brand.
    const brand = firstNonBlank(product.brands?.split(",")[0]);
    if (name === null && brand === null) return notFound(gtin14);

    return {
      gtin: gtin14,
      found: true,
      name,
      brand,
      quantity: firstNonBlank(product.quantity),
      source: "open_food_facts",
    };
  }

  return async function lookup(gtin14: string): Promise<ProductInfo> {
    // Store-printed codes (variable weight, in-store coupons) mean nothing outside that store.
    if (isStoreInternalCode(gtin14)) return notFound(gtin14);

    const cached = cache.get(gtin14);
    if (cached && cached.expires > now()) return cached.info;

    const info = await fromOpenFoodFacts(gtin14);
    cache.delete(gtin14);
    cache.set(gtin14, { info, expires: now() + (info.found ? FOUND_TTL_MS : NOT_FOUND_TTL_MS) });
    while (cache.size > MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    return info;
  };
}
