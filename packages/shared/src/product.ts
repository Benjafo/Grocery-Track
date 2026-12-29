import { z } from "zod";
import { ingredientSchema } from "./ingredient";
import { quantitySchema, unitSchema } from "./units";

// Products: what a scanned barcode is. A product number says nothing by itself;
// the app has to learn which ingredient it is and how much is in the package.

export const PRODUCT_SOURCES = ["open_food_facts", "usda"] as const;
export type ProductSource = (typeof PRODUCT_SOURCES)[number];

/** A product as a product database describes it. */
export const productDetailsSchema = z.object({
  name: z.string().nullable(),
  brand: z.string().nullable(),
  /** Package size as printed on the pack, e.g. "38 oz". Free text. */
  quantity: z.string().nullable(),
  source: z.enum(PRODUCT_SOURCES),
});
export type ProductDetails = z.infer<typeof productDetailsSchema>;

export const PRODUCT_LOOKUP_OUTCOMES = [
  /** A product database knows this barcode. */
  "found",
  /** None does. The household says what it is. */
  "not_found",
  /** The databases could not be asked just now. The household can still say what it is. */
  "unavailable",
  /** A label a store printed itself (variable weight): it means nothing outside that store. */
  "store_code",
] as const;
export type ProductLookupOutcome = (typeof PRODUCT_LOOKUP_OUTCOMES)[number];

/**
 * Response body of `GET /api/products/:gtin`: everything known about a barcode,
 * for the household asking.
 */
export const productLookupSchema = z.object({
  /** 14-digit product number. */
  gtin: z.string().length(14),
  outcome: z.enum(PRODUCT_LOOKUP_OUTCOMES),
  product: productDetailsSchema.nullable(),
  /**
   * Which ingredient this is. The household's own answer when `confirmed`;
   * otherwise the app's suggestion, which may be wrong, or null when it has none.
   */
  ingredient: ingredientSchema.nullable(),
  /**
   * How much one package holds, always in a unit that can be compared for
   * `ingredient`. Null when not known.
   */
  package: quantitySchema.nullable(),
  /** The household has confirmed this barcode, so a scan goes straight to the cart. */
  confirmed: z.boolean(),
});
export type ProductLookup = z.infer<typeof productLookupSchema>;

/** How many confirmed barcodes a phone is sent to keep for scanning with no connection. */
export const CONFIRMED_PRODUCTS_MAX = 2000;

/**
 * Response body of `GET /api/products/confirmed`: the barcodes this household
 * has confirmed, most recently confirmed first. Each is what a lookup of it
 * would answer.
 */
export const confirmedProductsResponseSchema = z.object({
  products: z.array(productLookupSchema),
});
export type ConfirmedProductsResponse = z.infer<typeof confirmedProductsResponseSchema>;

export const PRODUCT_MAX_PACKAGE_AMOUNT = 100_000;

/**
 * Body of `PUT /api/products/:gtin/override`: this household's answer for a
 * barcode. It applies to this household only.
 */
export const productOverrideRequestSchema = z.object({
  ingredientId: z.uuid("Choose an ingredient from the list."),
  amount: z
    .number("Enter the package size as a number.")
    .finite("Enter the package size as a number.")
    .min(0.001, "The package size must be more than zero.")
    .max(PRODUCT_MAX_PACKAGE_AMOUNT, "That package size is too large."),
  unit: unitSchema,
});
export type ProductOverrideRequest = z.infer<typeof productOverrideRequestSchema>;

/**
 * One-line description for lists: brand (unless the name already contains it),
 * name and package size. Returns null when there is nothing to show.
 */
export function productLabel(
  info: Pick<ProductDetails, "name" | "brand" | "quantity">,
): string | null {
  const name = info.name?.trim() || null;
  const brand = info.brand?.trim() || null;
  const quantity = info.quantity?.trim() || null;

  let title = name ?? brand;
  if (title === null) return null;
  if (name !== null && brand !== null && !name.toLowerCase().includes(brand.toLowerCase())) {
    title = `${brand} ${name}`;
  }
  return quantity === null ? title : `${title} · ${quantity}`;
}
