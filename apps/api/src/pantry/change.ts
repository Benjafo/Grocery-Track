import { pantryAfterChange, unitSchema, type Ingredient, type Unit } from "@grocery-track/shared";
import { and, eq } from "drizzle-orm";
import type { Tx } from "../db/client";
import { pantryItems } from "../db/schema";
import { ownedBy } from "../household/scope";

export interface PantryChange {
  row: typeof pantryItems.$inferSelect;
  /** How much of an amount to take away was not there to take, in the base unit. */
  shortBy: number;
}

/**
 * Adds `deltaBase` (in the ingredient's base unit; negative to take away) to a
 * household's pantry row, inside a transaction. The one place a pantry amount is
 * changed relative to what it was: the pantry screen's adjust, finishing a
 * shopping trip and marking a recipe cooked all come through here. The arithmetic
 * itself is `pantryAfterChange` in packages/shared (rule 2).
 *
 * The row is locked first, so two changes at once both count. With `create`, a
 * missing row is started in `newUnit`; without it a missing row gives null.
 *
 * A caller changing several ingredients in one transaction must take them in a
 * fixed order (by ingredient id), or two such transactions can deadlock.
 */
export async function changePantry(
  tx: Tx,
  householdId: string,
  ingredient: Ingredient,
  deltaBase: number,
  options: { newUnit: Unit; create: boolean; now?: Date },
): Promise<PantryChange | null> {
  const thisRow = and(
    ownedBy(pantryItems, householdId),
    eq(pantryItems.ingredientId, ingredient.id),
  );
  if (options.create) {
    // Make sure there is a row to lock, without disturbing one that exists.
    await tx
      .insert(pantryItems)
      .values({
        householdId,
        ingredientId: ingredient.id,
        amount: 0,
        unit: options.newUnit,
        baseAmount: 0,
      })
      .onConflictDoNothing();
  }
  const [current] = await tx.select().from(pantryItems).where(thisRow).for("update");
  if (!current) return null;

  const unit = unitSchema.safeParse(current.unit);
  const { shortBy, ...after } = pantryAfterChange(
    ingredient,
    {
      amount: current.amount,
      unit: unit.success ? unit.data : null,
      baseAmount: current.baseAmount,
    },
    deltaBase,
    options.newUnit,
  );
  const [row] = await tx
    .update(pantryItems)
    .set({ ...after, updatedAt: options.now ?? new Date() })
    .where(thisRow)
    .returning();
  return { row: row!, shortBy };
}
