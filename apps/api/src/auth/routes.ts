import {
  forgotPasswordRequestSchema,
  loginRequestSchema,
  resetPasswordRequestSchema,
  signupRequestSchema,
  verifyEmailRequestSchema,
} from "@grocery-track/shared";
import { and, eq, lte, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { isUniqueViolation, issueEmailToken, loadMe } from "../accounts/queries";
import { emailTokens, households, sessions, users } from "../db/schema";
import {
  alreadyRegisteredMessage,
  resetPasswordMessage,
  verifyEmailMessage,
} from "../email/templates";
import type { Email } from "../email/sender";
import { parseOrReply, tooManyRequests } from "../http/validate";
import {
  authOf,
  clearSessionCookie,
  DEFAULT_AUTH_LIMITS,
  linkOrigin,
  requireSession,
  RESET_PASSWORD_TTL_MS,
  startSession,
  VERIFY_EMAIL_TTL_MS,
  type AccountsOptions,
} from "./context";
import { createAttemptLimiter } from "./limiter";
import { hashPassword, verifyAgainstDecoy, verifyPassword } from "./passwords";
import { hashToken } from "./tokens";

const INVALID_LINK = "This link is invalid or has expired.";

export function registerAuthRoutes(app: FastifyInstance, options: AccountsOptions): void {
  const { db } = options;
  const now = options.now ?? (() => new Date());
  const limits = { ...DEFAULT_AUTH_LIMITS, ...options.limits };
  const limiter = {
    signupIp: createAttemptLimiter(...limits.signupPerIp),
    loginIp: createAttemptLimiter(...limits.loginPerIp),
    loginEmail: createAttemptLimiter(...limits.loginPerEmail),
    forgotIp: createAttemptLimiter(...limits.forgotPerIp),
    forgotEmail: createAttemptLimiter(...limits.forgotPerEmail),
    resendUser: createAttemptLimiter(...limits.resendPerUser),
  };

  /** A failed send must not change the response, or it would reveal which emails exist. */
  async function send(email: Email): Promise<void> {
    try {
      await options.sendEmail(email);
    } catch (error) {
      app.log.error({ err: error, subject: email.subject }, "sending email failed");
    }
  }

  // Sign-up never signs the user in and always answers the same way, so it cannot be
  // used to discover whether an email address already has an account.
  app.post("/api/auth/signup", async (request, reply) => {
    if (!limiter.signupIp.allow(request.ip)) return tooManyRequests(reply);
    const body = parseOrReply(signupRequestSchema, request.body, reply);
    if (!body) return reply;

    // Hash before looking the email up so both outcomes take the same time.
    const passwordHash = await hashPassword(body.password);
    const origin = linkOrigin(options, request);

    let createdUserId: string | null = null;
    try {
      createdUserId = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, body.email))
          .limit(1);
        if (existing) return null;

        const [household] = await tx
          .insert(households)
          .values({ name: `${body.displayName}'s household` })
          .returning({ id: households.id });
        const [user] = await tx
          .insert(users)
          .values({
            email: body.email,
            passwordHash,
            displayName: body.displayName,
            householdId: household!.id,
          })
          .returning({ id: users.id });
        return user!.id;
      });
    } catch (error) {
      // Two sign-ups for the same email raced; the other one won.
      if (!isUniqueViolation(error)) throw error;
    }

    if (createdUserId) {
      const expiresAt = new Date(now().getTime() + VERIFY_EMAIL_TTL_MS);
      const token = await issueEmailToken(db, createdUserId, "verify_email", expiresAt);
      await send(
        verifyEmailMessage(body.email, body.displayName, `${origin}/verify-email?token=${token}`),
      );
    } else {
      await send(
        alreadyRegisteredMessage(body.email, `${origin}/login`, `${origin}/forgot-password`),
      );
    }
    return reply.code(202).send({ ok: true });
  });

  app.post("/api/auth/login", async (request, reply) => {
    if (!limiter.loginIp.allow(request.ip)) return tooManyRequests(reply);
    const body = parseOrReply(loginRequestSchema, request.body, reply);
    if (!body) return reply;
    if (!limiter.loginEmail.allow(body.email)) return tooManyRequests(reply);

    const [user] = await db
      .select({ id: users.id, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.email, body.email))
      .limit(1);

    let valid = false;
    if (user) valid = await verifyPassword(user.passwordHash, body.password);
    else await verifyAgainstDecoy(body.password);

    if (!user || !valid) {
      return reply.code(401).send({ error: "Email or password is incorrect." });
    }

    limiter.loginEmail.reset(body.email);
    // Housekeeping: drop this user's expired sessions so the table does not grow forever.
    await db
      .delete(sessions)
      .where(and(eq(sessions.userId, user.id), lte(sessions.expiresAt, now())));
    await startSession(options, reply, user.id, now());
    return loadMe(db, user.id);
  });

  app.post("/api/auth/logout", async (request, reply) => {
    if (request.auth) await db.delete(sessions).where(eq(sessions.id, request.auth.sessionId));
    clearSessionCookie(options, reply);
    return reply.code(204).send();
  });

  app.get("/api/me", { preHandler: requireSession }, async (request, reply) => {
    const me = await loadMe(db, authOf(request).userId);
    if (!me) return reply.code(401).send({ error: "Sign in to continue." });
    return me;
  });

  app.post("/api/auth/verify-email", async (request, reply) => {
    const body = parseOrReply(verifyEmailRequestSchema, request.body, reply);
    if (!body) return reply;

    const tokenHash = hashToken(body.token);
    const [row] = await db
      .select({
        userId: emailTokens.userId,
        usedAt: emailTokens.usedAt,
        expiresAt: emailTokens.expiresAt,
        emailVerifiedAt: users.emailVerifiedAt,
      })
      .from(emailTokens)
      .innerJoin(users, eq(users.id, emailTokens.userId))
      .where(and(eq(emailTokens.tokenHash, tokenHash), eq(emailTokens.kind, "verify_email")))
      .limit(1);

    if (!row) return reply.code(400).send({ error: INVALID_LINK });
    // Opening an already-used link again (a double click, a reload) is not an error.
    if (row.usedAt) {
      return row.emailVerifiedAt ? { ok: true } : reply.code(400).send({ error: INVALID_LINK });
    }
    if (row.expiresAt <= now()) return reply.code(400).send({ error: INVALID_LINK });

    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ emailVerifiedAt: now(), updatedAt: now() })
        .where(eq(users.id, row.userId));
      await tx
        .update(emailTokens)
        .set({ usedAt: now() })
        .where(eq(emailTokens.tokenHash, tokenHash));
    });
    return { ok: true };
  });

  app.post(
    "/api/auth/resend-verification",
    { preHandler: requireSession },
    async (request, reply) => {
      const auth = authOf(request);
      if (auth.emailVerified) return reply.code(204).send();
      if (!limiter.resendUser.allow(auth.userId)) return tooManyRequests(reply);

      const [user] = await db
        .select({ email: users.email, displayName: users.displayName })
        .from(users)
        .where(eq(users.id, auth.userId))
        .limit(1);
      if (!user) return reply.code(401).send({ error: "Sign in to continue." });

      const expiresAt = new Date(now().getTime() + VERIFY_EMAIL_TTL_MS);
      const token = await issueEmailToken(db, auth.userId, "verify_email", expiresAt);
      const origin = linkOrigin(options, request);
      await send(
        verifyEmailMessage(user.email, user.displayName, `${origin}/verify-email?token=${token}`),
      );
      return reply.code(204).send();
    },
  );

  // Always answers 202, whether or not the email has an account.
  app.post("/api/auth/forgot-password", async (request, reply) => {
    if (!limiter.forgotIp.allow(request.ip)) return tooManyRequests(reply);
    const body = parseOrReply(forgotPasswordRequestSchema, request.body, reply);
    if (!body) return reply;

    // Over the per-email limit: answer as usual but send nothing, so one address
    // cannot be flooded with reset emails.
    if (limiter.forgotEmail.allow(body.email)) {
      const [user] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, body.email))
        .limit(1);
      if (user) {
        const expiresAt = new Date(now().getTime() + RESET_PASSWORD_TTL_MS);
        const token = await issueEmailToken(db, user.id, "reset_password", expiresAt);
        const origin = linkOrigin(options, request);
        await send(resetPasswordMessage(body.email, `${origin}/reset-password?token=${token}`));
      }
    }
    return reply.code(202).send({ ok: true });
  });

  app.post("/api/auth/reset-password", async (request, reply) => {
    const body = parseOrReply(resetPasswordRequestSchema, request.body, reply);
    if (!body) return reply;

    const tokenHash = hashToken(body.token);
    const [row] = await db
      .select({
        userId: emailTokens.userId,
        usedAt: emailTokens.usedAt,
        expiresAt: emailTokens.expiresAt,
      })
      .from(emailTokens)
      .where(and(eq(emailTokens.tokenHash, tokenHash), eq(emailTokens.kind, "reset_password")))
      .limit(1);
    if (!row || row.usedAt || row.expiresAt <= now()) {
      return reply.code(400).send({ error: INVALID_LINK });
    }

    const passwordHash = await hashPassword(body.password);
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          passwordHash,
          // Using the emailed link proves control of the inbox.
          emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, ${now()})`,
          updatedAt: now(),
        })
        .where(eq(users.id, row.userId));
      await tx
        .update(emailTokens)
        .set({ usedAt: now() })
        .where(eq(emailTokens.tokenHash, tokenHash));
      // Sign out everywhere: whoever knew the old password is locked out.
      await tx.delete(sessions).where(eq(sessions.userId, row.userId));
    });
    clearSessionCookie(options, reply);
    return { ok: true };
  });
}
