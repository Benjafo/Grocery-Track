// Finds the recipe on a fetched web page. Recipe sites describe their recipes to
// search engines in a schema.org/Recipe block of JSON-LD; this reads that block
// and nothing else. Only the title, picture, yield and ingredient lines are
// taken. The method is never read or kept (rule 7 in CLAUDE.md).

export interface ExtractedRecipe {
  title: string;
  imageUrl: string | null;
  servings: number | null;
  /** Ingredient lines, cleaned of markup, in page order. */
  lines: string[];
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  frac12: "½",
  frac14: "¼",
  frac34: "¾",
  deg: "°",
  ndash: "–",
  mdash: "—",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  hellip: "…",
  times: "×",
  eacute: "é",
  egrave: "è",
  ntilde: "ñ",
  ccedil: "ç",
  uuml: "ü",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, body: string) => {
    if (body.startsWith("#")) {
      const code =
        body[1]?.toLowerCase() === "x"
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** Plain text from a JSON-LD string value: entities decoded (twice-encoded ones too), tags removed. */
function clean(value: unknown): string {
  if (typeof value !== "string") return "";
  return decodeEntities(decodeEntities(value))
    .replace(/<[^>]*>/g, " ")
    .replace(/[\s\u00a0]+/g, " ")
    .trim();
}

/** Every JSON-LD block on the page that can be parsed, in page order. */
function jsonLdBlocks(html: string): unknown[] {
  const blocks: unknown[] = [];
  const pattern =
    /<script\b[^>]*\btype\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script\s*>/gi;
  for (const match of html.matchAll(pattern)) {
    const text = (match[1] ?? "")
      .replace(/^\s*(?:<!--|\/\/\s*<!\[CDATA\[|<!\[CDATA\[)/, "")
      .replace(/(?:-->|\/\/\s*\]\]>|\]\]>)\s*$/, "")
      .trim();
    if (text === "") continue;
    try {
      blocks.push(JSON.parse(text));
    } catch {
      // The commonest fault in the wild: a raw line break or tab inside a string.
      try {
        // eslint-disable-next-line no-control-regex -- control characters are the point
        blocks.push(JSON.parse(text.replace(/[\u0000-\u001f]+/g, " ")));
      } catch {
        // Not JSON even so: skip this block; another may hold the recipe.
      }
    }
  }
  return blocks;
}

type Node = Record<string, unknown>;

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function isRecipe(node: Node): boolean {
  const type = node["@type"];
  const types = Array.isArray(type) ? type : [type];
  return types.some((entry) => typeof entry === "string" && /(^|[/#:])Recipe$/i.test(entry.trim()));
}

/**
 * The first Recipe node with ingredients, wherever it sits: at the top, in an
 * array, in "@graph", or inside another node (a WebPage's mainEntity).
 */
function findRecipe(value: unknown, depth = 0): Node | null {
  if (depth > 8) return null;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findRecipe(entry, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (!isNode(value)) return null;
  if (isRecipe(value) && ingredientLines(value).length > 0) return value;
  for (const child of Object.values(value)) {
    if (typeof child === "object" && child !== null) {
      const found = findRecipe(child, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function ingredientLines(recipe: Node): string[] {
  // "ingredients" is the property's old name; some sites still use it.
  const value = recipe.recipeIngredient ?? recipe.ingredients;
  const entries = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  return entries.map(clean).filter((line) => line !== "");
}

function firstImage(value: unknown, pageUrl: string): string | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  const address = isNode(candidate) ? candidate.url : candidate;
  if (typeof address !== "string" || address.trim() === "") return null;
  try {
    const url = new URL(address.trim(), pageUrl);
    return url.protocol === "https:" && url.href.length <= 2000 ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * The yield as a number: "4", 4, "4 servings", "Makes 12 cookies", ["6", "6 servings"],
 * "2 1/2 dozen cookies" (30). The first number found is used, so "6-8" is 6. The
 * person can correct it on the review screen; it only scales the recipe.
 */
function servingsOf(value: unknown): number | null {
  for (const entry of Array.isArray(value) ? value : [value]) {
    let number = NaN;
    if (typeof entry === "number") {
      number = entry;
    } else {
      const match = /(\d+(?:\.\d+)?)(?:\s+(\d+)\s*\/\s*(\d+))?(\s*dozen)?/i.exec(clean(entry));
      if (match) {
        number = Number(match[1]);
        if (match[2] && Number(match[3]) > 0) number += Number(match[2]) / Number(match[3]);
        if (match[4]) number *= 12;
      }
    }
    if (Number.isFinite(number) && number > 0 && number <= 1000) return number;
  }
  return null;
}

function pageTitle(html: string): string {
  return clean(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html)?.[1] ?? "");
}

/**
 * The recipe a page describes, or null when the page has no schema.org Recipe
 * with ingredients (the caller then asks for the ingredient list to be pasted).
 */
export function extractRecipe(html: string, pageUrl: string): ExtractedRecipe | null {
  for (const block of jsonLdBlocks(html)) {
    const recipe = findRecipe(block);
    if (!recipe) continue;
    const title = clean(recipe.name) || clean(recipe.headline) || pageTitle(html) || "Recipe";
    return {
      title: title.slice(0, 200),
      imageUrl: firstImage(recipe.image, pageUrl),
      servings: servingsOf(recipe.recipeYield ?? recipe.yield),
      lines: ingredientLines(recipe),
    };
  }
  return null;
}
