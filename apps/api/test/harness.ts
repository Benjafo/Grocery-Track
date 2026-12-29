// Shared setup for API tests that need accounts: a real app on the test database,
// a captured outbox instead of real email, and a clock the test can move.
import { meResponseSchema, type MeResponse } from "@grocery-track/shared";
import { buildApp } from "../src/app";
import { SESSION_COOKIE, type AuthLimits } from "../src/auth/context";
import { createDb } from "../src/db/client";
import { createDevOutbox } from "../src/email/sender";
import { GuardedFetchError } from "../src/net/guardedFetch";
import type { ProductOptions } from "../src/products/routes";
import type { RecipeOptions } from "../src/recipes/routes";
import { resetDb, testDatabaseUrl } from "./testDb";

export const PASSWORD = "correct horse battery";

/** Limits high enough that ordinary tests never hit them. */
const RELAXED_LIMITS: AuthLimits = {
  signupPerIp: [1000, 60_000],
  loginPerIp: [1000, 60_000],
  loginPerEmail: [1000, 60_000],
  forgotPerIp: [1000, 60_000],
  forgotPerEmail: [1000, 60_000],
  resendPerUser: [1000, 60_000],
  invitesPerUser: [1000, 60_000],
};

export interface TestUser {
  email: string;
  /** Cookies to pass to `app.inject` to act as this user. */
  cookies: Record<string, string>;
  me: MeResponse;
}

export async function createHarness(
  options: {
    limits?: Partial<AuthLimits>;
    /** Recipe import: a fake page fetcher and line reader. Tests never use the network. */
    recipes?: Partial<RecipeOptions>;
    /**
     * Barcode lookup: stand-ins for the product databases and the product mapper.
     * By default there is neither, so only barcodes a test has stored are known.
     */
    products?: Partial<ProductOptions>;
  } = {},
) {
  const { pool, db } = createDb(testDatabaseUrl());
  await resetDb(db);

  const outbox = createDevOutbox();
  const clock = { now: new Date() };
  const app = buildApp({
    checkDb: async () => true,
    devRoutes: true,
    devOutbox: outbox,
    accounts: {
      db,
      sendEmail: outbox.send,
      appOrigin: "https://app.test",
      cookieSecure: true,
      now: () => clock.now,
      limits: { ...RELAXED_LIMITS, ...options.limits },
    },
    recipes: {
      lineReader: null,
      fetchPage: async () => {
        throw new GuardedFetchError("network", "tests do not use the network");
      },
      importsPerUser: [1000, 60_000],
      ...options.recipes,
    },
    products: {
      sources: null,
      mapper: null,
      lookupsPerUser: [1000, 60_000],
      ...options.products,
    },
  });

  function post(url: string, payload?: object, cookies?: Record<string, string>) {
    return app.inject({ method: "POST", url, payload, cookies });
  }

  function get(url: string, cookies?: Record<string, string>) {
    return app.inject({ method: "GET", url, cookies });
  }

  function signUp(email: string, displayName = "Test User", password = PASSWORD) {
    return post("/api/auth/signup", { email, password, displayName });
  }

  /** Signs in and returns the session cookies, or null if sign-in was refused. */
  async function logIn(email: string, password = PASSWORD): Promise<TestUser | null> {
    const res = await post("/api/auth/login", { email, password });
    if (res.statusCode !== 200) return null;
    const session = res.cookies.find((cookie) => cookie.name === SESSION_COOKIE);
    if (!session) throw new Error("login succeeded but set no session cookie");
    return {
      email,
      cookies: { [SESSION_COOKIE]: session.value },
      me: meResponseSchema.parse(res.json()),
    };
  }

  /** Creates an account and signs in. The usual way to get a user for a test. */
  async function createUser(email: string, displayName = "Test User"): Promise<TestUser> {
    const signup = await signUp(email, displayName);
    if (signup.statusCode !== 202) throw new Error(`signup failed: ${signup.body}`);
    const user = await logIn(email);
    if (!user) throw new Error("login after signup failed");
    return user;
  }

  /** Confirms the user's email address with the link from their sign-up email. */
  async function verify(user: TestUser): Promise<void> {
    const res = await post("/api/auth/verify-email", { token: latestToken(user.email) });
    if (res.statusCode >= 300) throw new Error(`verification failed: ${res.body}`);
  }

  /** Emails sent to this address, most recent first. */
  function emailsTo(email: string) {
    return outbox.list().filter((message) => message.to === email);
  }

  /** The secret from the link in the most recent email to this address. */
  function latestToken(email: string): string {
    const text = emailsTo(email)[0]?.text ?? "";
    const match = /[?&]token=([\w-]+)/.exec(text);
    if (!match?.[1]) throw new Error(`no token link in the latest email to ${email}`);
    return match[1];
  }

  /** Moves the test clock forward. */
  function advance(ms: number) {
    clock.now = new Date(clock.now.getTime() + ms);
  }

  async function close() {
    await app.close();
    await pool.end();
  }

  return {
    app,
    db,
    outbox,
    post,
    get,
    signUp,
    logIn,
    createUser,
    verify,
    emailsTo,
    latestToken,
    advance,
    close,
  };
}

export type Harness = Awaited<ReturnType<typeof createHarness>>;

export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
