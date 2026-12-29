import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractRecipe } from "./extract";

// The fixtures are reduced copies of real recipe pages: each site's JSON-LD kept
// in the shape that site publishes it (top-level object, array, "@graph", typed
// arrays, image objects), with the method and all prose removed. See the comment
// at the top of each file.
function fixture(site: string): string {
  return readFileSync(fileURLToPath(new URL(`./fixtures/${site}.html`, import.meta.url)), "utf8");
}

describe("recipe pages from real sites", () => {
  it.each([
    ["allrecipes.com", "Best Chocolate Chip Cookies", 48, 11, "1 cup butter, softened"],
    ["bonappetit.com", "BA’s Best Chocolate Chip Cookies", 16, 10, null],
    [
      "budgetbytes.com",
      "Creamy Tomato and Spinach Pasta",
      4,
      15,
      "½ lb penne pasta (uncooked, $0.49*)",
    ],
    ["cooking.nytimes.com", "Best Chocolate Chip Cookies", 18, 11, null],
    ["delish.com", "Creamy Tuscan Chicken", 4, 12, "1 tbsp. extra-virgin olive oil"],
    ["foodnetwork.com", "The Chewy", 24, 11, "8 ounces unsalted butter"],
    ["gimmesomeoven.com", "Baked Chicken Breasts", 4, 6, null],
    ["justonecookbook.com", "Chicken Teriyaki", 2, 8, "¾–1 lb boneless, skinless chicken thighs"],
    [
      "kingarthurbaking.com",
      "Classic Chocolate Chip Cookies",
      36,
      12,
      "2/3 cup (142g) light brown sugar, packed",
    ],
    ["loveandlemons.com", "Banana Bread", 8, 11, "2 cups mashed very ripe banana (about 4 large)"],
    ["natashaskitchen.com", "Moist Banana Bread Recipe", 10, 10, null],
    ["onceuponachef.com", "Perfect Basmati Rice", 4, 4, null],
    [
      "pinchofyum.com",
      "The Best Soft Chocolate Chip Cookies",
      12,
      9,
      "8 tablespoons of salted butter",
    ],
    [
      "recipetineats.com",
      "Chop Suey - Chicken Stir Fry",
      2,
      16,
      "180g (6oz ) chicken breast (, thinly sliced)",
    ],
    ["sallysbakingaddiction.com", "Chewy Chocolate Chip Cookies", 16, 10, null],
    ["skinnytaste.com", "Chicken Enchilada Recipe", 8, 23, "2 garlic cloves (minced)"],
    ["tasteofhome.com", "Homemade Bread Recipe", 2, 6, "1 package (1/4 ounce) active dry yeast"],
    [
      "thepioneerwoman.com",
      "Restaurant-Style Salsa",
      12,
      11,
      "1 (28-oz.) can whole tomatoes with juice",
    ],
  ] as const)("%s", (site, title, servings, lineCount, firstLine) => {
    const recipe = extractRecipe(fixture(site), `https://www.${site}/recipe`);

    expect(recipe).not.toBeNull();
    expect(recipe?.title).toBe(title);
    expect(recipe?.servings).toBe(servings);
    expect(recipe?.lines).toHaveLength(lineCount);
    if (firstLine !== null) expect(recipe?.lines[0]).toBe(firstLine);
    expect(recipe?.imageUrl).toMatch(/^https:\/\//);
    for (const line of recipe?.lines ?? []) {
      expect(line).not.toMatch(/[<>]|&[a-z]+;|\s{2}/);
      expect(line).toBe(line.trim());
    }
  });
});

const ld = (json: unknown | string, attributes = 'type="application/ld+json"') =>
  `<html><head><title>Page title | Site</title><script ${attributes}>${
    typeof json === "string" ? json : JSON.stringify(json)
  }</script></head><body></body></html>`;

const recipe = (extra: Record<string, unknown> = {}) => ({
  "@context": "https://schema.org",
  "@type": "Recipe",
  name: "Soup",
  recipeIngredient: ["1 onion", "2 cups stock"],
  ...extra,
});

const PAGE = "https://site.example/recipes/soup";

describe("where the recipe sits in the page's data", () => {
  it("reads a recipe at the top level", () => {
    expect(extractRecipe(ld(recipe()), PAGE)).toEqual({
      title: "Soup",
      imageUrl: null,
      servings: null,
      lines: ["1 onion", "2 cups stock"],
    });
  });

  it("finds it in an array, in @graph, and inside another node", () => {
    const others = [{ "@type": "WebSite", name: "Site" }, { "@type": "BreadcrumbList" }];
    for (const data of [
      [...others, recipe()],
      { "@context": "https://schema.org", "@graph": [...others, recipe()] },
      [{ "@graph": [{ "@type": "WebPage", name: "Page", mainEntity: recipe() }] }],
    ]) {
      expect(extractRecipe(ld(data), PAGE)?.lines).toEqual(["1 onion", "2 cups stock"]);
    }
  });

  it("accepts a type given as a list or as a full address", () => {
    expect(extractRecipe(ld(recipe({ "@type": ["Recipe", "NewsArticle"] })), PAGE)).not.toBeNull();
    expect(
      extractRecipe(ld(recipe({ "@type": "https://schema.org/Recipe" })), PAGE),
    ).not.toBeNull();
  });

  it("looks through every data block on the page", () => {
    const html =
      ld({ "@type": "Organization", name: "Site" }) +
      ld("{ this block is broken") +
      ld(recipe(), "data-rh='true' type='application/ld+json' id=\"recipe\"");
    expect(extractRecipe(html, PAGE)?.title).toBe("Soup");
  });

  it("returns null when there is no recipe, or one with no ingredients", () => {
    expect(
      extractRecipe("<html><body><h1>Soup</h1><li>1 onion</li></body></html>", PAGE),
    ).toBeNull();
    expect(extractRecipe(ld({ "@type": "Article", name: "About soup" }), PAGE)).toBeNull();
    expect(extractRecipe(ld(recipe({ recipeIngredient: [] })), PAGE)).toBeNull();
    expect(extractRecipe(ld(recipe({ "@type": "RecipeCollection" })), PAGE)).toBeNull();
    expect(extractRecipe("", PAGE)).toBeNull();
  });

  it("skips a recipe node with no ingredients in favour of one that has them", () => {
    const data = [{ "@type": "Recipe", name: "Related: bread" }, recipe({ name: "The real one" })];
    expect(extractRecipe(ld(data), PAGE)?.title).toBe("The real one");
  });
});

describe("untidy data", () => {
  it("survives a raw line break inside a string", () => {
    const broken =
      '{"@type":"Recipe","name":"Soup","recipeIngredient":["1 onion,\nchopped","salt"]}';
    expect(() => JSON.parse(broken)).toThrow();
    expect(extractRecipe(ld(broken), PAGE)?.lines).toEqual(["1 onion, chopped", "salt"]);
  });

  it("survives comment and CDATA wrappers around the data", () => {
    const json = JSON.stringify(recipe());
    expect(extractRecipe(ld(`<!--\n${json}\n-->`), PAGE)?.title).toBe("Soup");
    expect(extractRecipe(ld(`//<![CDATA[\n${json}\n//]]>`), PAGE)?.title).toBe("Soup");
  });

  it("cleans markup and character codes out of ingredient lines", () => {
    const lines = extractRecipe(
      ld(
        recipe({
          recipeIngredient: [
            "1&frac12; cups flour",
            "2 tbsp butter &amp; oil",
            "<a href='/x'>3 eggs</a>,  beaten",
            "1 cup&nbsp;milk",
            "&#189; tsp salt",
            "caf&#xe9; au lait",
            "1 lime &amp;amp; 1 lemon",
            "   ",
            42,
          ],
        }),
      ),
      PAGE,
    )?.lines;

    expect(lines).toEqual([
      "1½ cups flour",
      "2 tbsp butter & oil",
      "3 eggs , beaten",
      "1 cup milk",
      "½ tsp salt",
      "café au lait",
      "1 lime & 1 lemon",
    ]);
  });

  it("accepts the old property name, and one string instead of a list", () => {
    const old = { "@type": "Recipe", name: "Soup", ingredients: ["1 onion"] };
    expect(extractRecipe(ld(old), PAGE)?.lines).toEqual(["1 onion"]);
    expect(extractRecipe(ld(recipe({ recipeIngredient: "1 onion" })), PAGE)?.lines).toEqual([
      "1 onion",
    ]);
  });

  it("falls back to the headline, then the page title, for a name", () => {
    expect(extractRecipe(ld(recipe({ name: undefined, headline: "Best soup" })), PAGE)?.title).toBe(
      "Best soup",
    );
    expect(extractRecipe(ld(recipe({ name: "" })), PAGE)?.title).toBe("Page title | Site");
  });
});

describe("yield and picture", () => {
  it.each([
    [4, 4],
    ["4", 4],
    ["4 servings", 4],
    ["Makes 12 cookies", 12],
    [["6", "6 servings"], 6],
    ["6-8", 6],
    ["2 1/2 dozen cookies", 30],
    ["2 dozen", 24],
    ["1.5 quarts", 1.5],
    ["a loaf", null],
    [0, null],
    [undefined, null],
  ])("reads a yield of %j as %j", (recipeYield, servings) => {
    expect(extractRecipe(ld(recipe({ recipeYield })), PAGE)?.servings).toBe(servings);
  });

  it.each([
    ["https://cdn.example/soup.jpg", "https://cdn.example/soup.jpg"],
    [["https://cdn.example/a.jpg", "https://cdn.example/b.jpg"], "https://cdn.example/a.jpg"],
    [
      { "@type": "ImageObject", url: "https://cdn.example/soup.jpg" },
      "https://cdn.example/soup.jpg",
    ],
    [[{ url: "/images/soup.jpg" }], "https://site.example/images/soup.jpg"],
    ["http://cdn.example/soup.jpg", null],
    ["javascript:alert(1)", null],
    ["data:image/png;base64,AAAA", null],
    [{ "@type": "ImageObject" }, null],
  ])("reads a picture of %j as %j", (image, imageUrl) => {
    expect(extractRecipe(ld(recipe({ image })), PAGE)?.imageUrl).toBe(imageUrl);
  });
});

describe("what is never taken", () => {
  it("does not return the method or any other prose", () => {
    const result = extractRecipe(
      ld(
        recipe({
          description: "My grandmother's secret soup.",
          recipeInstructions: [{ "@type": "HowToStep", text: "Chop the onion finely." }],
          review: [{ reviewBody: "Lovely." }],
        }),
      ),
      PAGE,
    );
    expect(Object.keys(result ?? {}).sort()).toEqual(["imageUrl", "lines", "servings", "title"]);
    expect(JSON.stringify(result)).not.toMatch(/Chop|grandmother|Lovely/);
  });
});
