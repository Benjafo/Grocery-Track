import { describe, expect, it, vi } from "vitest";
import { createProductSources, ProductLookupError } from "./sources";

const KETCHUP = "00013000004664";
const CHEERIOS = "00016000275287";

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

// Reduced from a real answer of the USDA search endpoint (2026-12-29).
const cheeriosBody = {
  totalHits: 1,
  foods: [
    {
      fdcId: 2517161,
      description: "Cheerios Cereal",
      dataType: "Branded",
      gtinUpc: "00016000275287",
      brandOwner: "General Mills",
      brandName: "Cheerios",
      packageWeight: "18 ONZ",
      servingSize: 20,
    },
  ],
};

/** A fetch that answers by host: Open Food Facts one way, the USDA another. */
function fetchBy(answers: { off: () => Response; usda?: () => Response }) {
  return vi.fn(async (url: string | URL | Request) =>
    String(url).includes("openfoodfacts") ? answers.off() : answers.usda!(),
  );
}

describe("Open Food Facts", () => {
  it("maps a hit to product details", async () => {
    const lookup = createProductSources({
      userAgent: "test-agent",
      fetch: vi.fn(async () => jsonResponse(ketchupBody)),
    });
    expect(await lookup(KETCHUP)).toEqual({
      name: "Heinz tomato ketchup",
      brand: "Heinz",
      quantity: "38 oz",
      source: "open_food_facts",
      raw: ketchupBody.product,
    });
  });

  it("asks for the 13-digit code and identifies itself", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(ketchupBody));
    await createProductSources({ userAgent: "test-agent", fetch: fetchMock })(KETCHUP);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/api/v2/product/0013000004664.json");
    expect(new Headers(init.headers).get("User-Agent")).toBe("test-agent");
  });

  it("asks for the 8-digit code when the product number is an EAN-8", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ status: 0 }));
    await createProductSources({ userAgent: "test-agent", fetch: fetchMock })("00000096385074");

    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toContain("/product/96385074.json");
  });

  it("falls back to the English name, then the generic name", async () => {
    const lookup = createProductSources({
      userAgent: "test-agent",
      fetch: vi.fn(async () =>
        jsonResponse({ status: 1, product: { product_name: " ", product_name_en: "Oat milk" } }),
      ),
    });
    expect((await lookup(KETCHUP))?.name).toBe("Oat milk");
  });

  it("gives null for an unknown barcode, HTTP 404, and an entry with no name or brand", async () => {
    for (const answer of [
      jsonResponse({ status: 0, status_verbose: "not found" }),
      jsonResponse({}, 404),
      jsonResponse({ status: 1, product: { product_name: "" } }),
    ]) {
      const lookup = createProductSources({ userAgent: "t", fetch: vi.fn(async () => answer) });
      expect(await lookup(KETCHUP)).toBeNull();
    }
  });

  it("throws on a server error, a network failure and an answer it cannot read", async () => {
    const failures = [
      async () => jsonResponse({}, 503),
      async () => {
        throw new TypeError("fetch failed");
      },
      async () => jsonResponse({ status: 1, product: "ketchup" }),
    ];
    for (const fetchMock of failures) {
      const lookup = createProductSources({ userAgent: "t", fetch: vi.fn(fetchMock) });
      await expect(lookup(KETCHUP)).rejects.toBeInstanceOf(ProductLookupError);
    }
  });

  it("never looks up store-internal codes", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(ketchupBody));
    const lookup = createProductSources({ userAgent: "t", usdaApiKey: "k", fetch: fetchMock });

    expect(await lookup("00212345678992")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("USDA FoodData Central", () => {
  it("is not asked when no key is configured", async () => {
    const fetchMock = fetchBy({ off: () => jsonResponse({ status: 0 }) });
    expect(await createProductSources({ userAgent: "t", fetch: fetchMock })(CHEERIOS)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("is not asked when Open Food Facts knows the product", async () => {
    const fetchMock = fetchBy({ off: () => jsonResponse(ketchupBody) });
    const lookup = createProductSources({ userAgent: "t", usdaApiKey: "k", fetch: fetchMock });
    expect((await lookup(KETCHUP))?.source).toBe("open_food_facts");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("fills in when Open Food Facts does not know the product", async () => {
    const fetchMock = fetchBy({
      off: () => jsonResponse({ status: 0 }),
      usda: () => jsonResponse(cheeriosBody),
    });
    const lookup = createProductSources({ userAgent: "t", usdaApiKey: "secret", fetch: fetchMock });

    expect(await lookup(CHEERIOS)).toEqual({
      name: "Cheerios Cereal",
      brand: "Cheerios",
      quantity: "18 ONZ",
      source: "usda",
      // Only the fields the app reads are kept.
      raw: {
        fdcId: 2517161,
        description: "Cheerios Cereal",
        gtinUpc: "00016000275287",
        brandOwner: "General Mills",
        brandName: "Cheerios",
        packageWeight: "18 ONZ",
      },
    });
    const [url, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toContain("query=00016000275287");
    // The key travels in a header, never in the address.
    expect(url).not.toContain("secret");
    expect(new Headers(init.headers).get("X-Api-Key")).toBe("secret");
  });

  it("tries the shorter form of the number, which some entries are filed under", async () => {
    const filedShort = { foods: [{ ...cheeriosBody.foods[0], gtinUpc: "016000275287" }] };
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const address = String(url);
      if (address.includes("openfoodfacts")) return jsonResponse({ status: 0 });
      return jsonResponse(address.includes("query=016000275287") ? filedShort : { foods: [] });
    });
    const lookup = createProductSources({ userAgent: "t", usdaApiKey: "k", fetch: fetchMock });

    expect((await lookup(CHEERIOS))?.name).toBe("Cheerios Cereal");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("ignores a search hit that is some other product", async () => {
    const other = { foods: [{ ...cheeriosBody.foods[0], gtinUpc: "00016000275270" }] };
    const fetchMock = fetchBy({
      off: () => jsonResponse({ status: 0 }),
      usda: () => jsonResponse(other),
    });
    const lookup = createProductSources({ userAgent: "t", usdaApiKey: "k", fetch: fetchMock });
    expect(await lookup(CHEERIOS)).toBeNull();
  });

  it("can answer when Open Food Facts is down", async () => {
    const fetchMock = fetchBy({
      off: () => jsonResponse({}, 503),
      usda: () => jsonResponse(cheeriosBody),
    });
    const lookup = createProductSources({ userAgent: "t", usdaApiKey: "k", fetch: fetchMock });
    expect((await lookup(CHEERIOS))?.source).toBe("usda");
  });

  it("does not turn a failure into not found", async () => {
    // Open Food Facts down and the USDA without it: nobody has said it does not exist.
    const offDown = fetchBy({
      off: () => jsonResponse({}, 503),
      usda: () => jsonResponse({ foods: [] }),
    });
    await expect(
      createProductSources({ userAgent: "t", usdaApiKey: "k", fetch: offDown })(CHEERIOS),
    ).rejects.toBeInstanceOf(ProductLookupError);

    // Open Food Facts says no and only the optional second source fails: not found.
    const usdaDown = fetchBy({
      off: () => jsonResponse({ status: 0 }),
      usda: () => jsonResponse({}, 500),
    });
    expect(
      await createProductSources({ userAgent: "t", usdaApiKey: "k", fetch: usdaDown })(CHEERIOS),
    ).toBeNull();
  });
});
