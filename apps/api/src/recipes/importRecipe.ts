import { createHash } from "node:crypto";
import {
  DIMENSIONS,
  INGREDIENT_CATEGORIES,
  RECIPE_LINE_MAX_CHARS,
  RECIPE_MAX_INGREDIENTS,
  RECIPE_MAX_LINES_READ,
  splitIngredientText,
  UNITS,
  type ReadingSkippedReason,
  type RecipeDraft,
  type RecipeLine,
} from "@grocery-track/shared";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { AuthContext } from "../auth/context";
import type { Db } from "../db/client";
import { ingredients, recipeSources } from "../db/schema";
import { READER_VERSION, type LineReader, type ReadEntry } from "../llm/lineReader";
import { recipeReadAllowance, recordUsage, type LlmLimits } from "../llm/usage";
import { GuardedFetchError, type GuardedFetch } from "../net/guardedFetch";
import { extractRecipe } from "./extract";
import { resolveEntries } from "./resolve";

// The recipe import pipeline (docs/ARCHITECTURE.md): cache check, guarded fetch,
// JSON-LD extraction, line reading, ingredient matching. It produces a draft for
// the review screen; nothing household-owned is written here.

export interface ImportDeps {
  db: Db;
  fetchPage: GuardedFetch;
  /** Null when no API key is configured: lines are then never read automatically. */
  lineReader: LineReader | null;
  limits: LlmLimits;
  now: () => Date;
  log: { warn(details: object, message: string): void };
}

/** Why an address could not be imported. The route turns each into a message. */
export type ImportFailure =
  /** Not an address this app will open. */
  | "bad_address"
  /** The site refused, or could not be reached. */
  | "site_refused"
  | "unreachable"
  /** It answered, but not with a page holding a recipe's ingredient list. */
  | "no_recipe"
  | "no_lines";

export class ImportError extends Error {
  constructor(readonly reason: ImportFailure) {
    super(reason);
    this.name = "ImportError";
  }
}

const TRACKING_PARAMETER = /^(utm_\w+|fbclid|gclid|msclkid|mc_cid|mc_eid|igshid|ref|ref_src)$/i;

/** One spelling per page, so the same recipe shared two ways is one cache entry. */
export function normaliseRecipeUrl(address: string): string {
  const url = new URL(address);
  url.hash = "";
  url.username = "";
  url.password = "";
  url.hostname = url.hostname.toLowerCase();
  for (const name of [...url.searchParams.keys()]) {
    if (TRACKING_PARAMETER.test(name)) url.searchParams.delete(name);
  }
  return url.href;
}

function sourceKey(normalisedUrl: string): string {
  return createHash("sha256").update(`reader-${READER_VERSION}\n${normalisedUrl}`).digest("hex");
}

// What recipe_sources.parsed holds. Checked on the way out as well as in: a row
// written by an older build must not be trusted to have today's shape.
const readEntrySchema: z.ZodType<ReadEntry> = z.object({
  amount: z.number().positive().nullable(),
  unit: z.enum(UNITS).nullable(),
  name: z.string().nullable(),
  preparation: z.string().nullable(),
  optional: z.boolean(),
  category: z.enum(INGREDIENT_CATEGORIES),
  dimension: z.enum(DIMENSIONS),
  countLabel: z.string().nullable(),
});
const storedReadingSchema = z.array(z.array(readEntrySchema).nullable());
type Reading = (ReadEntry[] | null)[];

function storedReading(value: unknown, lineCount: number): Reading | null {
  const parsed = storedReadingSchema.safeParse(value);
  if (!parsed.success || parsed.data.length !== lineCount) return null;
  return parsed.data;
}

/**
 * Reads the lines with the LLM if this person may and the app can afford it.
 * Returns the reading, or the reason there is none. Lines beyond the reader's
 * limits are left unread (null) rather than sent.
 */
async function readLines(
  deps: ImportDeps,
  auth: AuthContext,
  lines: string[],
): Promise<{ reading: Reading | null; skipped: ReadingSkippedReason | null }> {
  const reader = deps.lineReader;
  if (!reader) return { reading: null, skipped: "not_configured" };
  if (!auth.emailVerified) return { reading: null, skipped: "unverified" };

  const now = deps.now();
  const allowance = await recipeReadAllowance(deps.db, auth.userId, deps.limits, now);
  if (allowance !== "ok") return { reading: null, skipped: allowance };

  // Bound what one import can cost: only so many lines, and none of absurd length.
  const sendable = lines
    .map((text, index) => ({ text, index }))
    .filter(({ text }) => text.length <= RECIPE_LINE_MAX_CHARS)
    .slice(0, RECIPE_MAX_LINES_READ);
  // Nothing fit the limits: every line is left for the person, with no call made.
  if (sendable.length === 0) return { reading: lines.map(() => null), skipped: null };

  const known = await deps.db
    .select({ name: ingredients.name })
    .from(ingredients)
    .where(eq(ingredients.reviewed, true))
    .orderBy(asc(ingredients.name));

  const result = await reader.read(
    sendable.map(({ text }) => text),
    known.map(({ name }) => name),
  );
  await recordUsage(deps.db, {
    userId: auth.userId,
    householdId: auth.householdId,
    kind: "recipe_parse",
    model: reader.model,
    usage: result.usage,
    at: now,
  });

  if (!result.lines) {
    deps.log.warn({ failure: result.failure }, "recipe line reading failed");
    return { reading: null, skipped: "failed" };
  }
  const reading: Reading = lines.map(() => null);
  sendable.forEach(({ index }, position) => {
    reading[index] = result.lines?.[position] ?? null;
  });
  return { reading, skipped: null };
}

const unreadLine = (rawText: string): RecipeLine => ({
  rawText,
  ingredient: null,
  amount: null,
  unit: null,
  preparation: null,
  optional: false,
});

async function draftLines(
  db: Db,
  lines: string[],
  reading: Reading | null,
): Promise<{ lines: RecipeLine[]; notRead: number }> {
  const entries = (reading ?? []).flatMap((line) => line ?? []);
  const resolved = await resolveEntries(db, entries);

  const out: RecipeLine[] = [];
  let notRead = 0;
  lines.forEach((rawText, index) => {
    const read = reading?.[index];
    if (!read || read.length === 0) {
      if (reading) notRead++;
      out.push(unreadLine(rawText));
      return;
    }
    for (const entry of read) {
      out.push({
        rawText,
        ingredient: resolved.get(entry) ?? null,
        amount: entry.amount,
        unit: entry.unit,
        preparation: entry.preparation,
        optional: entry.optional,
      });
    }
  });
  return { lines: out.slice(0, RECIPE_MAX_INGREDIENTS), notRead };
}

function failureOf(error: GuardedFetchError): ImportFailure {
  switch (error.reason) {
    case "bad_address":
      return "bad_address";
    case "http_status":
      return "site_refused";
    case "not_html":
    case "too_large":
      return "no_recipe";
    default:
      // A blocked (private) address is reported exactly like an unreachable one,
      // so the import cannot be used to map what is on the server's network.
      return "unreachable";
  }
}

/** Imports the recipe at a web address. Throws `ImportError` when there is nothing to review. */
export async function importFromUrl(
  deps: ImportDeps,
  auth: AuthContext,
  address: string,
): Promise<RecipeDraft> {
  let normalised: string;
  try {
    normalised = normaliseRecipeUrl(address);
  } catch {
    throw new ImportError("bad_address");
  }
  const urlHash = sourceKey(normalised);

  let [source] = await deps.db
    .select()
    .from(recipeSources)
    .where(eq(recipeSources.urlHash, urlHash));

  if (!source) {
    let page;
    try {
      page = await deps.fetchPage(normalised);
    } catch (error) {
      if (error instanceof GuardedFetchError) {
        deps.log.warn({ reason: error.reason }, "recipe page fetch failed");
        throw new ImportError(failureOf(error));
      }
      throw error;
    }
    const recipe = extractRecipe(page.html, page.url);
    if (!recipe) throw new ImportError("no_recipe");

    // Kept under the address that was asked for; the page's own address (after
    // redirects) is what the recipe links back to.
    [source] = await deps.db
      .insert(recipeSources)
      .values({
        urlHash,
        url: page.url,
        title: recipe.title,
        imageUrl: recipe.imageUrl,
        servings: recipe.servings,
        lines: recipe.lines,
        fetchedAt: deps.now(),
      })
      .onConflictDoUpdate({ target: recipeSources.urlHash, set: { url: page.url } })
      .returning();
    if (!source) throw new ImportError("unreachable");
  }

  const lines = source.lines;
  let reading = storedReading(source.parsed, lines.length);
  let skipped: ReadingSkippedReason | null = null;
  if (!reading) {
    ({ reading, skipped } = await readLines(deps, auth, lines));
    if (reading) {
      // Every later import of this page, by anyone, reuses this reading.
      await deps.db
        .update(recipeSources)
        .set({ parsed: reading })
        .where(eq(recipeSources.urlHash, urlHash));
    }
  }

  const draft = await draftLines(deps.db, lines, reading);
  return {
    title: source.title,
    sourceUrl: source.url,
    imageUrl: source.imageUrl,
    servings: source.servings,
    lines: draft.lines,
    readingSkipped: skipped,
    linesNotRead: draft.notRead,
  };
}

/** Imports a pasted ingredient list. */
export async function importFromText(
  deps: ImportDeps,
  auth: AuthContext,
  text: string,
): Promise<RecipeDraft> {
  const lines = splitIngredientText(text).slice(0, RECIPE_MAX_INGREDIENTS);
  if (lines.length === 0) throw new ImportError("no_lines");

  const { reading, skipped } = await readLines(deps, auth, lines);
  const draft = await draftLines(deps.db, lines, reading);
  return {
    title: "",
    sourceUrl: null,
    imageUrl: null,
    servings: null,
    lines: draft.lines,
    readingSkipped: skipped,
    linesNotRead: draft.notRead,
  };
}
