import { ingredientSchema, type Ingredient } from "@grocery-track/shared";
import { eq } from "drizzle-orm";
import { toIngredient } from "../catalogue/ingredient";
import { findIngredients } from "../catalogue/search";
import type { Db } from "../db/client";
import { ingredients } from "../db/schema";
import type { ReadEntry } from "../llm/lineReader";

/**
 * How alike a read name and a catalogue name must be to count as the same
 * ingredient without being identical. Far stricter than search-as-you-type
 * (0.3): here nobody is choosing from a list, so a loose match would quietly
 * put the wrong ingredient on a recipe. At 0.7, "baking soda" does not match
 * "baking powder" (0.37) and "sweet potato" does not match "potato" (0.54).
 */
export const RESOLVE_MIN_SIMILARITY = 0.7;

/**
 * The catalogue ingredient for a name the line reader produced, creating one if
 * the catalogue has nothing like it.
 *
 * A created ingredient is marked unreviewed and gets no density and no unit
 * weight, whatever the model might have offered: recipe text comes from anyone,
 * the catalogue is shared by everyone, and a made-up conversion fact would give
 * every household silently wrong quantities. Without the facts the app says
 * "check manually" for that ingredient until someone reviews it (decisions 7,
 * 8 and 19).
 */
export async function resolveEntry(db: Db, entry: ReadEntry): Promise<Ingredient | null> {
  if (entry.name === null) return null;

  const [best] = await findIngredients(db, entry.name, 1);
  if (best && (best.exact || (best.reviewed && best.similarity >= RESOLVE_MIN_SIMILARITY))) {
    return ingredientSchema.parse(best.ingredient);
  }

  try {
    await db
      .insert(ingredients)
      .values({
        name: entry.name,
        category: entry.category,
        defaultDimension: entry.dimension,
        countLabel: entry.countLabel,
        reviewed: false,
      })
      // Two imports can meet the same new ingredient at once; one row is enough.
      .onConflictDoNothing();
    const [row] = await db.select().from(ingredients).where(eq(ingredients.name, entry.name));
    return row ? toIngredient(row) : null;
  } catch {
    // A name the database will not take (its own lower-casing disagrees with
    // ours, say). The line simply stays unmatched for the person to fill in.
    return null;
  }
}

/** Resolves many entries, looking each distinct name up once. */
export async function resolveEntries(
  db: Db,
  entries: ReadEntry[],
): Promise<Map<ReadEntry, Ingredient | null>> {
  const byName = new Map<string, Ingredient | null>();
  const resolved = new Map<ReadEntry, Ingredient | null>();
  for (const entry of entries) {
    if (entry.name === null) {
      resolved.set(entry, null);
      continue;
    }
    if (!byName.has(entry.name)) byName.set(entry.name, await resolveEntry(db, entry));
    resolved.set(entry, byName.get(entry.name) ?? null);
  }
  return resolved;
}
