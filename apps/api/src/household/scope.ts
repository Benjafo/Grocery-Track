import { eq, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

/**
 * The household filter for a household-owned table. Every query on such a table
 * must include it, with the id taken from `request.auth`, never from the client:
 *
 *   db.select().from(pantryItems).where(and(ownedBy(pantryItems, auth.householdId), ...))
 *
 * Searching the code for queries on a household table that lack `ownedBy(` is how
 * isolation gets reviewed, so do not write the `eq` by hand.
 */
export function ownedBy(table: { householdId: PgColumn }, householdId: string): SQL {
  return eq(table.householdId, householdId);
}
