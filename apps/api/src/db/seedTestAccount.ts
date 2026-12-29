import { eq } from "drizzle-orm";
import { hashPassword } from "../auth/passwords";
import type { Db } from "./client";
import { households, sessions, users } from "./schema";

// A fixed sign-in for local development. The password is public (it is in this
// repository), so this account must never exist in a database the internet can reach.
export const TEST_ACCOUNT = {
  email: "test@example.com",
  password: "grocery-test-1234",
  displayName: "Test User",
  householdName: "Test household",
} as const;

/**
 * Creates the development test account, already email-verified, in its own household.
 * Safe to run again: an existing test account gets its password and verified state
 * put back and its sessions ended; its household and data are left alone.
 */
export async function seedTestAccount(
  db: Db,
  now: Date = new Date(),
): Promise<"created" | "reset"> {
  const passwordHash = await hashPassword(TEST_ACCOUNT.password);

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, TEST_ACCOUNT.email))
      .limit(1);

    if (existing) {
      await tx
        .update(users)
        .set({ passwordHash, emailVerifiedAt: now, updatedAt: now })
        .where(eq(users.id, existing.id));
      await tx.delete(sessions).where(eq(sessions.userId, existing.id));
      return "reset";
    }

    const [household] = await tx
      .insert(households)
      .values({ name: TEST_ACCOUNT.householdName })
      .returning({ id: households.id });
    await tx.insert(users).values({
      email: TEST_ACCOUNT.email,
      passwordHash,
      displayName: TEST_ACCOUNT.displayName,
      emailVerifiedAt: now,
      householdId: household!.id,
    });
    return "created";
  });
}
