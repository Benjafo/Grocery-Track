import { productInfoSchema, type ProductInfo } from "@grocery-track/shared";
import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../app";
import { ProductLookupError } from "./lookup";

const ketchup: ProductInfo = {
  gtin: "00013000004664",
  found: true,
  name: "Heinz tomato ketchup",
  brand: "Heinz",
  quantity: "38 oz",
  source: "open_food_facts",
};

describe("GET /api/products/:gtin", () => {
  it("returns product info, accepting any valid form of the number", async () => {
    const lookupProduct = vi.fn(async () => ketchup);
    const app = buildApp({ checkDb: async () => true, lookupProduct });

    for (const code of ["00013000004664", "0013000004664", "013000004664"]) {
      const res = await app.inject({ method: "GET", url: `/api/products/${code}` });
      expect(res.statusCode).toBe(200);
      expect(productInfoSchema.parse(res.json())).toEqual(ketchup);
    }
    expect(lookupProduct).toHaveBeenCalledWith("00013000004664");
  });

  it("rejects a number with a wrong check digit without looking it up", async () => {
    const lookupProduct = vi.fn(async () => ketchup);
    const app = buildApp({ checkDb: async () => true, lookupProduct });
    const res = await app.inject({ method: "GET", url: "/api/products/013000004665" });

    expect(res.statusCode).toBe(400);
    expect(lookupProduct).not.toHaveBeenCalled();
  });

  it("answers 502 when the product database cannot be reached", async () => {
    const app = buildApp({
      checkDb: async () => true,
      lookupProduct: async () => {
        throw new ProductLookupError("down");
      },
    });
    const res = await app.inject({ method: "GET", url: "/api/products/013000004664" });

    expect(res.statusCode).toBe(502);
  });

  it("is not registered when no lookup is configured", async () => {
    const app = buildApp({ checkDb: async () => true });
    const res = await app.inject({ method: "GET", url: "/api/products/013000004664" });

    expect(res.statusCode).toBe(404);
  });
});
