import { z } from "zod";

/** Response body of `GET /api/products/:gtin`. */
export const productInfoSchema = z.object({
  /** 14-digit product number. */
  gtin: z.string().length(14),
  /** False when no data source knows this barcode. The other fields are then null. */
  found: z.boolean(),
  name: z.string().nullable(),
  brand: z.string().nullable(),
  /** Package size as printed on the pack, e.g. "38 oz". Free text, not yet parsed. */
  quantity: z.string().nullable(),
  source: z.enum(["open_food_facts"]).nullable(),
});

export type ProductInfo = z.infer<typeof productInfoSchema>;

/**
 * One-line description for lists: brand (unless the name already contains it),
 * name and package size. Returns null when there is nothing to show.
 */
export function productLabel(
  info: Pick<ProductInfo, "name" | "brand" | "quantity">,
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
