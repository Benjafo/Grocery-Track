import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, DAY, HOUR, PASSWORD, type Harness } from "../../test/harness";
import { households, sessions, users } from "../db/schema";
import { SESSION_COOKIE } from "./context";

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

const ANA = "ana@example.com";

describe("sign-up", () => {
  it("creates the user and a household, stores an argon2id hash, and emails a verification link", async () => {
    const res = await h.signUp(ANA, "Ana");

    expect(res.statusCode).toBe(202);
    expect(res.cookies).toEqual([]); // sign-up does not sign in

    const [user] = await h.db.select().from(users).where(eq(users.email, ANA));
    expect(user?.displayName).toBe("Ana");
    expect(user?.emailVerifiedAt).toBeNull();
    expect(user?.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user?.passwordHash).not.toContain(PASSWORD);

    const [household] = await h.db
      .select()
      .from(households)
      .where(eq(households.id, user!.householdId));
    expect(household?.name).toBe("Ana's household");

    const [email] = h.emailsTo(ANA);
    expect(email?.subject).toMatch(/confirm your email/i);
    expect(email?.text).toContain("https://app.test/verify-email?token=");
  });

  it("answers identically for an email that is already registered, without creating a second account", async () => {
    await h.signUp(ANA, "Ana");
    const again = await h.signUp(ANA, "Impostor", "a different password");

    expect(again.statusCode).toBe(202);
    expect(again.json()).toEqual({ ok: true });
    expect(await h.db.select().from(users)).toHaveLength(1);
    expect(h.emailsTo(ANA)[0]?.subject).toMatch(/already have/i);
    // The original password still works; the second attempt changed nothing.
    expect(await h.logIn(ANA)).not.toBeNull();
    expect(await h.logIn(ANA, "a different password")).toBeNull();
  });

  it("normalises the email address", async () => {
    await h.signUp("  Ana@Example.COM ", "Ana");

    expect(await h.logIn("ana@example.com")).not.toBeNull();
    expect(await h.logIn("ANA@EXAMPLE.COM")).not.toBeNull();
  });

  it("rejects a short password, a bad email and a missing name, naming each field", async () => {
    const res = await h.post("/api/auth/signup", {
      email: "not-an-email",
      password: "short",
      displayName: " ",
    });

    expect(res.statusCode).toBe(400);
    expect(Object.keys(res.json().fields).sort()).toEqual(["displayName", "email", "password"]);
    expect(await h.db.select().from(users)).toHaveLength(0);
  });
});

describe("sign-in and sessions", () => {
  it("sets an HttpOnly, Secure, SameSite=Lax cookie and returns the user and household", async () => {
    await h.signUp(ANA, "Ana");
    const res = await h.post("/api/auth/login", { email: ANA, password: PASSWORD });

    expect(res.statusCode).toBe(200);
    const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE);
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
    expect(res.json().user).toMatchObject({ email: ANA, displayName: "Ana", emailVerified: false });
    expect(res.json().household.members).toHaveLength(1);
  });

  it("stores only a hash of the session token", async () => {
    const ana = await h.createUser(ANA);
    const [session] = await h.db.select().from(sessions);

    expect(session?.id).not.toBe(ana.cookies[SESSION_COOKIE]);
    expect(session?.id).toMatch(/^[0-9a-f]{64}$/);
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    await h.signUp(ANA);
    const wrongPassword = await h.post("/api/auth/login", {
      email: ANA,
      password: "wrong password",
    });
    const unknownEmail = await h.post("/api/auth/login", {
      email: "nobody@example.com",
      password: PASSWORD,
    });

    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownEmail.statusCode).toBe(401);
    expect(unknownEmail.json()).toEqual(wrongPassword.json());
    expect(wrongPassword.cookies).toEqual([]);
  });

  it("refuses /api/me without a session or with a made-up cookie", async () => {
    expect((await h.get("/api/me")).statusCode).toBe(401);
    expect((await h.get("/api/me", { [SESSION_COOKIE]: "made-up" })).statusCode).toBe(401);
  });

  it("returns the signed-in user from /api/me", async () => {
    const ana = await h.createUser(ANA, "Ana");
    const res = await h.get("/api/me", ana.cookies);

    expect(res.statusCode).toBe(200);
    expect(res.json().user.email).toBe(ANA);
  });

  it("expires a session after 30 days", async () => {
    const ana = await h.createUser(ANA);
    h.advance(29 * DAY);
    expect((await h.get("/api/me", ana.cookies)).statusCode).toBe(200);

    h.advance(2 * DAY);
    expect((await h.get("/api/me", ana.cookies)).statusCode).toBe(401);
  });

  it("ends the session on sign-out", async () => {
    const ana = await h.createUser(ANA);
    const res = await h.post("/api/auth/logout", undefined, ana.cookies);

    expect(res.statusCode).toBe(204);
    expect((await h.get("/api/me", ana.cookies)).statusCode).toBe(401);
    expect(await h.db.select().from(sessions)).toHaveLength(0);
  });
});

describe("email verification", () => {
  it("verifies with the emailed link and tolerates opening it twice", async () => {
    const ana = await h.createUser(ANA);
    const token = h.latestToken(ANA);

    expect((await h.post("/api/auth/verify-email", { token })).statusCode).toBe(200);
    expect((await h.get("/api/me", ana.cookies)).json().user.emailVerified).toBe(true);
    expect((await h.post("/api/auth/verify-email", { token })).statusCode).toBe(200);
  });

  it("rejects an unknown token", async () => {
    const res = await h.post("/api/auth/verify-email", { token: "x".repeat(43) });
    expect(res.statusCode).toBe(400);
  });

  it("rejects a link older than 24 hours", async () => {
    const ana = await h.createUser(ANA);
    const token = h.latestToken(ANA);
    h.advance(25 * HOUR);

    expect((await h.post("/api/auth/verify-email", { token })).statusCode).toBe(400);
    expect((await h.get("/api/me", ana.cookies)).json().user.emailVerified).toBe(false);
  });

  it("resends on request, and the earlier link stops working", async () => {
    const ana = await h.createUser(ANA);
    const first = h.latestToken(ANA);

    const resend = await h.post("/api/auth/resend-verification", undefined, ana.cookies);
    expect(resend.statusCode).toBe(204);
    const second = h.latestToken(ANA);
    expect(second).not.toBe(first);

    expect((await h.post("/api/auth/verify-email", { token: first })).statusCode).toBe(400);
    expect((await h.post("/api/auth/verify-email", { token: second })).statusCode).toBe(200);
  });

  it("does not let a password-reset token verify an email", async () => {
    await h.createUser(ANA);
    await h.post("/api/auth/forgot-password", { email: ANA });
    const resetToken = h.latestToken(ANA);

    expect((await h.post("/api/auth/verify-email", { token: resetToken })).statusCode).toBe(400);
  });
});

describe("password reset", () => {
  it("answers 202 and sends nothing for an unknown email", async () => {
    const res = await h.post("/api/auth/forgot-password", { email: "nobody@example.com" });

    expect(res.statusCode).toBe(202);
    expect(h.outbox.list()).toHaveLength(0);
  });

  it("changes the password, signs out every session, and marks the email verified", async () => {
    const phone = await h.createUser(ANA);
    const laptop = await h.logIn(ANA);

    expect((await h.post("/api/auth/forgot-password", { email: ANA })).statusCode).toBe(202);
    expect(h.emailsTo(ANA)[0]?.text).toContain("https://app.test/reset-password?token=");
    const token = h.latestToken(ANA);

    const reset = await h.post("/api/auth/reset-password", {
      token,
      password: "a brand new password",
    });
    expect(reset.statusCode).toBe(200);

    expect((await h.get("/api/me", phone.cookies)).statusCode).toBe(401);
    expect((await h.get("/api/me", laptop!.cookies)).statusCode).toBe(401);
    expect(await h.logIn(ANA, PASSWORD)).toBeNull();
    const back = await h.logIn(ANA, "a brand new password");
    expect(back?.me.user.emailVerified).toBe(true);
  });

  it("accepts a reset link only once", async () => {
    await h.createUser(ANA);
    await h.post("/api/auth/forgot-password", { email: ANA });
    const token = h.latestToken(ANA);

    await h.post("/api/auth/reset-password", { token, password: "a brand new password" });
    const again = await h.post("/api/auth/reset-password", {
      token,
      password: "yet another password",
    });

    expect(again.statusCode).toBe(400);
    expect(await h.logIn(ANA, "yet another password")).toBeNull();
  });

  it("rejects a reset link older than one hour", async () => {
    await h.createUser(ANA);
    await h.post("/api/auth/forgot-password", { email: ANA });
    const token = h.latestToken(ANA);
    h.advance(61 * 60 * 1000);

    const res = await h.post("/api/auth/reset-password", {
      token,
      password: "a brand new password",
    });
    expect(res.statusCode).toBe(400);
    expect(await h.logIn(ANA, PASSWORD)).not.toBeNull();
  });

  it("rejects a new password that is too short and leaves the link usable", async () => {
    await h.createUser(ANA);
    await h.post("/api/auth/forgot-password", { email: ANA });
    const token = h.latestToken(ANA);

    expect(
      (await h.post("/api/auth/reset-password", { token, password: "short" })).statusCode,
    ).toBe(400);
    expect(
      (await h.post("/api/auth/reset-password", { token, password: "a brand new password" }))
        .statusCode,
    ).toBe(200);
  });
});

describe("the whole M1 journey", () => {
  it("sign up, verify, sign out, reset password, sign back in", async () => {
    expect((await h.signUp(ANA, "Ana")).statusCode).toBe(202);
    expect((await h.post("/api/auth/verify-email", { token: h.latestToken(ANA) })).statusCode).toBe(
      200,
    );

    const first = await h.logIn(ANA);
    expect(first?.me.user.emailVerified).toBe(true);
    expect((await h.post("/api/auth/logout", undefined, first!.cookies)).statusCode).toBe(204);

    await h.post("/api/auth/forgot-password", { email: ANA });
    await h.post("/api/auth/reset-password", {
      token: h.latestToken(ANA),
      password: "my second password",
    });

    const second = await h.logIn(ANA, "my second password");
    expect(second?.me.user.displayName).toBe("Ana");
    expect((await h.get("/api/me", second!.cookies)).statusCode).toBe(200);
  });
});
