import { describe, expect, it, vi } from "vitest";
import { createProductLookup, ProductLookupError } from "./lookup";

const KETCHUP = "00013000004664";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const ketchupBody = {
  code: "0013000004664",
  status: 1,
  product: {
    brands: "Heinz, Kraft Heinz",
    generic_name: "",
    product_name: "Heinz tomato ketchup",
    quantity: "38 oz",
  },
};

describe("createProductLookup", () => {
  it("maps an Open Food Facts hit to product info", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(ketchupBody));
    const lookup = createProductLookup({ userAgent: "test-agent", fetch: fetchMock });

    expect(await lookup(KETCHUP)).toEqual({
      gtin: KETCHUP,
      found: true,
      name: "Heinz tomato ketchup",
      brand: "Heinz",
      quantity: "38 oz",
      source: "open_food_facts",
    });
  });

  it("asks for the 13-digit code and identifies itself", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(ketchupBody));
    const lookup = createProductLookup({ userAgent: "test-agent", fetch: fetchMock });
    await lookup(KETCHUP);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/api/v2/product/0013000004664.json");
    expect(new Headers(init.headers).get("User-Agent")).toBe("test-agent");
  });

  it("asks for the 8-digit code when the product number is an EAN-8", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ status: 0 }));
    const lookup = createProductLookup({ userAgent: "test-agent", fetch: fetchMock });
    await lookup("00000096385074");

    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toContain("/product/96385074.json");
  });

  it("falls back to the English name, then the generic name", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ status: 1, product: { product_name: " ", product_name_en: "Oat milk" } }),
    );
    const lookup = createProductLookup({ userAgent: "test-agent", fetch: fetchMock });

    expect((await lookup(KETCHUP)).name).toBe("Oat milk");
  });

  it("reports an unknown barcode as not found", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ status: 0, status_verbose: "not found" }));
    const lookup = createProductLookup({ userAgent: "test-agent", fetch: fetchMock });

    expect(await lookup(KETCHUP)).toEqual({
      gtin: KETCHUP,
      found: false,
      name: null,
      brand: null,
      quantity: null,
      source: null,
    });
  });

  it("treats HTTP 404 and an entry with no name or brand as not found", async () => {
    const notFound = createProductLookup({
      userAgent: "test-agent",
      fetch: vi.fn(async () => jsonResponse({}, 404)),
    });
    expect((await notFound(KETCHUP)).found).toBe(false);

    const empty = createProductLookup({
      userAgent: "test-agent",
      fetch: vi.fn(async () => jsonResponse({ status: 1, product: { product_name: "" } })),
    });
    expect((await empty(KETCHUP)).found).toBe(false);
  });

  it("caches results so a repeat scan makes no second request", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(ketchupBody));
    const lookup = createProductLookup({ userAgent: "test-agent", fetch: fetchMock });
    await lookup(KETCHUP);
    await lookup(KETCHUP);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a not-found result after its shorter cache time", async () => {
    let time = 0;
    const fetchMock = vi.fn(async () => jsonResponse({ status: 0 }));
    const lookup = createProductLookup({
      userAgent: "test-agent",
      fetch: fetchMock,
      now: () => time,
    });
    await lookup(KETCHUP);
    time = 9 * 60 * 1000;
    await lookup(KETCHUP);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    time = 11 * 60 * 1000;
    await lookup(KETCHUP);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("throws on a server error and does not cache the failure", async () => {
    const fetchMock = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse(ketchupBody));
    const lookup = createProductLookup({ userAgent: "test-agent", fetch: fetchMock });

    await expect(lookup(KETCHUP)).rejects.toBeInstanceOf(ProductLookupError);
    expect((await lookup(KETCHUP)).found).toBe(true);
  });

  it("throws when the network request fails", async () => {
    const lookup = createProductLookup({
      userAgent: "test-agent",
      fetch: vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    });

    await expect(lookup(KETCHUP)).rejects.toBeInstanceOf(ProductLookupError);
  });

  it("never looks up store-internal codes", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(ketchupBody));
    const lookup = createProductLookup({ userAgent: "test-agent", fetch: fetchMock });

    expect((await lookup("00212345678992")).found).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
