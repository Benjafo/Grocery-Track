import { afterEach, describe, expect, it } from "vitest";
import { createHarness, HOUR, MINUTE, PASSWORD, type Harness } from "../../test/harness";

let h: Harness;
afterEach(async () => {
  await h.close();
});

const ANA = "ana@example.com";

describe("rate limits", () => {
  it("locks sign-in for an email after too many attempts, even with the right password", async () => {
    h = await createHarness({ limits: { loginPerEmail: [3, 15 * MINUTE] } });
    await h.signUp(ANA);
    for (let i = 0; i < 3; i++) {
      expect((await h.post("/api/auth/login", { email: ANA, password: "wrong" })).statusCode).toBe(
        401,
      );
    }

    const locked = await h.post("/api/auth/login", { email: ANA, password: PASSWORD });
    expect(locked.statusCode).toBe(429);
    // Other accounts are unaffected.
    await h.signUp("ben@example.com");
    expect(await h.logIn("ben@example.com")).not.toBeNull();
  });

  it("clears the count for an email after a successful sign-in", async () => {
    h = await createHarness({ limits: { loginPerEmail: [3, 15 * MINUTE] } });
    await h.signUp(ANA);
    await h.post("/api/auth/login", { email: ANA, password: "wrong" });
    await h.post("/api/auth/login", { email: ANA, password: "wrong" });
    expect(await h.logIn(ANA)).not.toBeNull();

    await h.post("/api/auth/login", { email: ANA, password: "wrong" });
    await h.post("/api/auth/login", { email: ANA, password: "wrong" });
    expect(await h.logIn(ANA)).not.toBeNull();
  });

  it("limits sign-ups from one address", async () => {
    h = await createHarness({ limits: { signupPerIp: [2, HOUR] } });
    expect((await h.signUp("a@example.com")).statusCode).toBe(202);
    expect((await h.signUp("b@example.com")).statusCode).toBe(202);
    expect((await h.signUp("c@example.com")).statusCode).toBe(429);
  });

  it("stops sending reset emails to one address after the limit, without changing the answer", async () => {
    h = await createHarness({ limits: { forgotPerEmail: [2, HOUR] } });
    await h.signUp(ANA);
    const before = h.emailsTo(ANA).length;

    for (let i = 0; i < 4; i++) {
      expect((await h.post("/api/auth/forgot-password", { email: ANA })).statusCode).toBe(202);
    }
    expect(h.emailsTo(ANA).length - before).toBe(2);
  });

  it("limits verification resends per user", async () => {
    h = await createHarness({ limits: { resendPerUser: [1, HOUR] } });
    const ana = await h.createUser(ANA);

    expect((await h.post("/api/auth/resend-verification", undefined, ana.cookies)).statusCode).toBe(
      204,
    );
    expect((await h.post("/api/auth/resend-verification", undefined, ana.cookies)).statusCode).toBe(
      429,
    );
  });
});

describe("cross-site request check", () => {
  it("refuses a state-changing request whose Origin is another site", async () => {
    h = await createHarness();
    const ana = await h.createUser(ANA);

    const res = await h.app.inject({
      method: "POST",
      url: "/api/auth/logout",
      cookies: ana.cookies,
      headers: { origin: "https://evil.example", host: "app.test" },
    });

    expect(res.statusCode).toBe(403);
    expect((await h.get("/api/me", ana.cookies)).statusCode).toBe(200); // still signed in
  });

  it("allows a request whose Origin matches the host it was sent to", async () => {
    h = await createHarness();
    const ana = await h.createUser(ANA);

    const res = await h.app.inject({
      method: "POST",
      url: "/api/auth/logout",
      cookies: ana.cookies,
      headers: { origin: "https://app.test", host: "app.test" },
    });

    expect(res.statusCode).toBe(204);
  });

  it("refuses an opaque Origin", async () => {
    h = await createHarness();
    const res = await h.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: ANA, password: PASSWORD },
      headers: { origin: "null", host: "app.test" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("does not apply to GET requests", async () => {
    h = await createHarness();
    const res = await h.app.inject({
      method: "GET",
      url: "/api/health",
      headers: { origin: "https://evil.example", host: "app.test" },
    });
    expect(res.statusCode).toBe(200);
  });
});

describe("development outbox", () => {
  it("lists emails at /api/dev/emails", async () => {
    h = await createHarness();
    await h.signUp(ANA);

    const emails = (await h.get("/api/dev/emails")).json().emails;
    expect(emails).toHaveLength(1);
    expect(emails[0].to).toBe(ANA);
  });
});
