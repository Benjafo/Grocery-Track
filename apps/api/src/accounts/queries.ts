import type { MeResponse } from "@grocery-track/shared";
import { and, asc, eq, isNull } from "drizzle-orm";
import { generateToken, hashToken } from "../auth/tokens";
import type { Db } from "../db/client";
import { emailTokens, households, users } from "../db/schema";

/** A database handle or an open transaction. */
export type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

/** The signed-in user and their household with its members. Null if the user is gone. */
export async function loadMe(db: DbOrTx, userId: string): Promise<MeResponse | null> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return null;

  const [household] = await db
    .select()
    .from(households)
    .where(eq(households.id, user.householdId))
    .limit(1);
  if (!household) return null;

  const members = await db
    .select({ id: users.id, displayName: users.displayName, email: users.email })
    .from(users)
    .where(eq(users.householdId, household.id))
    .orderBy(asc(users.createdAt));

  return {
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      emailVerified: user.emailVerifiedAt !== null,
    },
    household: { id: household.id, name: household.name, members },
  };
}

/**
 * Creates a single-use emailed-link token and returns the secret to put in the link.
 * Any earlier unused token of the same kind for this user stops working.
 */
export async function issueEmailToken(
  db: DbOrTx,
  userId: string,
  kind: "verify_email" | "reset_password",
  expiresAt: Date,
): Promise<string> {
  await db
    .delete(emailTokens)
    .where(
      and(eq(emailTokens.userId, userId), eq(emailTokens.kind, kind), isNull(emailTokens.usedAt)),
    );
  const token = generateToken();
  await db.insert(emailTokens).values({ tokenHash: hashToken(token), userId, kind, expiresAt });
  return token;
}

/** True for a Postgres unique-constraint violation, however the driver wrapped it. */
export function isUniqueViolation(error: unknown): boolean {
  const code = (value: unknown) =>
    typeof value === "object" && value !== null && "code" in value ? value.code : undefined;
  return code(error) === "23505" || code((error as { cause?: unknown })?.cause) === "23505";
}
