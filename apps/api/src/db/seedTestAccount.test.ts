import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "../../test/harness";
import { households, users } from "./schema";
import { seedTestAccount, TEST_ACCOUNT } from "./seedTestAccount";

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

describe("seedTestAccount", () => {
  it("creates a verified account that can sign in, in its own household", async () => {
    expect(await seedTestAccount(h.db)).toBe("created");

    const user = await h.logIn(TEST_ACCOUNT.email, TEST_ACCOUNT.password);
    expect(user?.me.user).toMatchObject({ displayName: "Test User", emailVerified: true });
    expect(user?.me.household.name).toBe("Test household");
    expect(user?.me.household.members).toHaveLength(1);
  });

  it("does not store the password itself", async () => {
    await seedTestAccount(h.db);
    const [row] = await h.db.select().from(users).where(eq(users.email, TEST_ACCOUNT.email));
    expect(row?.passwordHash).toMatch(/^\$argon2id\$/);
  });

  it("run again, restores the password and ends sessions without adding a second account", async () => {
    await seedTestAccount(h.db);
    const before = await h.logIn(TEST_ACCOUNT.email, TEST_ACCOUNT.password);

    // Someone changes the password through the normal reset flow.
    await h.post("/api/auth/forgot-password", { email: TEST_ACCOUNT.email });
    await h.post("/api/auth/reset-password", {
      token: h.latestToken(TEST_ACCOUNT.email),
      password: "something else entirely",
    });

    expect(await seedTestAccount(h.db)).toBe("reset");

    expect(await h.db.select().from(users)).toHaveLength(1);
    expect(await h.db.select().from(households)).toHaveLength(1);
    expect((await h.get("/api/me", before!.cookies)).statusCode).toBe(401);
    const after = await h.logIn(TEST_ACCOUNT.email, TEST_ACCOUNT.password);
    expect(after?.me.household.id).toBe(before!.me.household.id);
  });
});
