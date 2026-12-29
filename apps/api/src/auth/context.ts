import { and, eq, gt } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Db } from "../db/client";
import { sessions, users } from "../db/schema";
import type { EmailSender } from "../email/sender";
import { generateToken, hashToken } from "./tokens";

/** Who is making the request. Set from the session cookie, never from the request body. */
export interface AuthContext {
  sessionId: string;
  userId: string;
  /** The household whose data this request may read and write. */
  householdId: string;
  emailVerified: boolean;
}

declare module "fastify" {
  interface FastifyRequest {
    /** Null when the request carries no valid session. */
    auth: AuthContext | null;
  }
}

/** [maximum attempts, window in milliseconds] */
export type Limit = readonly [max: number, windowMs: number];

export interface AuthLimits {
  signupPerIp: Limit;
  loginPerIp: Limit;
  loginPerEmail: Limit;
  forgotPerIp: Limit;
  forgotPerEmail: Limit;
  resendPerUser: Limit;
  invitesPerUser: Limit;
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

export const DEFAULT_AUTH_LIMITS: AuthLimits = {
  signupPerIp: [10, HOUR],
  loginPerIp: [30, 15 * MINUTE],
  loginPerEmail: [10, 15 * MINUTE],
  forgotPerIp: [10, HOUR],
  forgotPerEmail: [3, HOUR],
  resendPerUser: [3, HOUR],
  invitesPerUser: [20, HOUR],
};

export interface AccountsOptions {
  db: Db;
  sendEmail: EmailSender;
  /**
   * Public address of the web app, used to build links in emails, e.g.
   * "https://grocerytrack.example". Required in production. When null (local
   * development) links use the address the request came from.
   */
  appOrigin: string | null;
  /** Mark the session cookie HTTPS-only. Only turn off for plain-HTTP local use. */
  cookieSecure: boolean;
  now?: () => Date;
  limits?: Partial<AuthLimits>;
}

export const SESSION_COOKIE = "gt_session";
export const SESSION_TTL_MS = 30 * 24 * HOUR;
export const VERIFY_EMAIL_TTL_MS = 24 * HOUR;
export const RESET_PASSWORD_TTL_MS = HOUR;
export const INVITE_TTL_MS = 7 * 24 * HOUR;

/** Creates a session row and sets the cookie on the reply. */
export async function startSession(
  options: AccountsOptions,
  reply: FastifyReply,
  userId: string,
  now: Date,
): Promise<void> {
  const token = generateToken();
  await options.db.insert(sessions).values({
    id: hashToken(token),
    userId,
    expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
  });
  reply.setCookie(SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: options.cookieSecure,
    maxAge: SESSION_TTL_MS / 1000,
  });
}

export function clearSessionCookie(options: AccountsOptions, reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: options.cookieSecure,
  });
}

/**
 * Fills `request.auth` on every request that carries a valid session cookie.
 * Runs as a preHandler so the cookie plugin's own hook has already parsed cookies.
 */
export function registerSessionResolver(app: FastifyInstance, options: AccountsOptions): void {
  const now = options.now ?? (() => new Date());
  app.decorateRequest("auth", null);

  app.addHook("preHandler", async (request) => {
    const token = request.cookies[SESSION_COOKIE];
    if (!token) return;

    const sessionId = hashToken(token);
    const [row] = await options.db
      .select({
        userId: users.id,
        householdId: users.householdId,
        emailVerifiedAt: users.emailVerifiedAt,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.id, sessionId), gt(sessions.expiresAt, now())))
      .limit(1);
    if (!row) return;

    request.auth = {
      sessionId,
      userId: row.userId,
      householdId: row.householdId,
      emailVerified: row.emailVerifiedAt !== null,
    };
  });
}

/** Route preHandler: answers 401 unless the request has a valid session. */
export async function requireSession(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply | void> {
  // Returning the reply tells Fastify the request is finished, so the handler never runs.
  if (!request.auth) return reply.code(401).send({ error: "Sign in to continue." });
}

/** For handlers behind `requireSession`, where `request.auth` is known to be set. */
export function authOf(request: FastifyRequest): AuthContext {
  if (!request.auth) throw new Error("authOf() used on a route without requireSession");
  return request.auth;
}

/** The web app address to use in emailed links for this request. */
export function linkOrigin(options: AccountsOptions, request: FastifyRequest): string {
  if (options.appOrigin) return options.appOrigin.replace(/\/+$/, "");
  // Local development only: follow whichever address the browser used (localhost or LAN IP).
  const origin = request.headers.origin;
  if (typeof origin === "string" && /^https?:\/\//.test(origin)) return origin;
  return `https://${request.headers.host ?? "localhost"}`;
}
