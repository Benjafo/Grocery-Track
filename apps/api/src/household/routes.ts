import type { InviteCreated, InvitePreview, InviteSummary } from "@grocery-track/shared";
import { and, count, desc, eq, gt, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { loadMe } from "../accounts/queries";
import {
  authOf,
  DEFAULT_AUTH_LIMITS,
  INVITE_TTL_MS,
  linkOrigin,
  requireSession,
  type AccountsOptions,
} from "../auth/context";
import { createAttemptLimiter } from "../auth/limiter";
import { generateToken, hashToken } from "../auth/tokens";
import { householdInvites, households, users } from "../db/schema";
import { parseOrReply, tooManyRequests } from "../http/validate";
import { ownedBy } from "./scope";

const INVALID_INVITE = "This invitation is invalid or has expired.";
const inviteIdParams = z.object({ id: z.uuid() });

export function registerHouseholdRoutes(app: FastifyInstance, options: AccountsOptions): void {
  const { db } = options;
  const now = options.now ?? (() => new Date());
  const limits = { ...DEFAULT_AUTH_LIMITS, ...options.limits };
  const inviteLimiter = createAttemptLimiter(...limits.invitesPerUser);

  app.get("/api/household", { preHandler: requireSession }, async (request, reply) => {
    const me = await loadMe(db, authOf(request).userId);
    if (!me) return reply.code(401).send({ error: "Sign in to continue." });
    return me.household;
  });

  app.post("/api/household/invites", { preHandler: requireSession }, async (request, reply) => {
    const auth = authOf(request);
    if (!inviteLimiter.allow(auth.userId)) return tooManyRequests(reply);

    const token = generateToken();
    const expiresAt = new Date(now().getTime() + INVITE_TTL_MS);
    const [invite] = await db
      .insert(householdInvites)
      .values({
        tokenHash: hashToken(token),
        householdId: auth.householdId,
        createdBy: auth.userId,
        expiresAt,
      })
      .returning({ id: householdInvites.id });
    const [creator] = await db
      .select({ displayName: users.displayName })
      .from(users)
      .where(eq(users.id, auth.userId))
      .limit(1);

    const body: InviteCreated = {
      id: invite!.id,
      createdByName: creator?.displayName ?? "",
      expiresAt: expiresAt.toISOString(),
      url: `${linkOrigin(options, request)}/invite/${token}`,
    };
    return reply.code(201).send(body);
  });

  /** Invitations for the caller's household that can still be used. */
  app.get("/api/household/invites", { preHandler: requireSession }, async (request) => {
    const auth = authOf(request);
    const rows = await db
      .select({
        id: householdInvites.id,
        createdByName: users.displayName,
        expiresAt: householdInvites.expiresAt,
      })
      .from(householdInvites)
      .innerJoin(users, eq(users.id, householdInvites.createdBy))
      .where(
        and(
          ownedBy(householdInvites, auth.householdId),
          isNull(householdInvites.usedAt),
          gt(householdInvites.expiresAt, now()),
        ),
      )
      .orderBy(desc(householdInvites.createdAt));

    const invites: InviteSummary[] = rows.map((row) => ({
      ...row,
      expiresAt: row.expiresAt.toISOString(),
    }));
    return { invites };
  });

  /** Revokes an invitation. Answers 404 for an invitation of another household. */
  app.delete(
    "/api/household/invites/:id",
    { preHandler: requireSession },
    async (request, reply) => {
      const auth = authOf(request);
      const params = parseOrReply(inviteIdParams, request.params, reply);
      if (!params) return reply;

      const deleted = await db
        .delete(householdInvites)
        .where(and(ownedBy(householdInvites, auth.householdId), eq(householdInvites.id, params.id)))
        .returning({ id: householdInvites.id });
      if (deleted.length === 0) return reply.code(404).send({ error: "Invitation not found." });
      return reply.code(204).send();
    },
  );

  /** What the invited person sees before accepting. Knowing the secret link is the access check. */
  app.get<{ Params: { token: string } }>("/api/invites/:token", async (request, reply) => {
    const [row] = await db
      .select({
        householdId: households.id,
        householdName: households.name,
        invitedByName: users.displayName,
      })
      .from(householdInvites)
      .innerJoin(households, eq(households.id, householdInvites.householdId))
      .innerJoin(users, eq(users.id, householdInvites.createdBy))
      .where(
        and(
          eq(householdInvites.tokenHash, hashToken(request.params.token)),
          isNull(householdInvites.usedAt),
          gt(householdInvites.expiresAt, now()),
        ),
      )
      .limit(1);
    if (!row) return reply.code(404).send({ error: INVALID_INVITE });
    const body: InvitePreview = row;
    return body;
  });

  /**
   * Moves the signed-in user into the inviting household. A household left with no
   * members is deleted along with everything it owns.
   */
  app.post<{ Params: { token: string } }>(
    "/api/invites/:token/accept",
    { preHandler: requireSession },
    async (request, reply) => {
      const auth = authOf(request);
      const tokenHash = hashToken(request.params.token);

      const joined = await db.transaction(async (tx) => {
        const [invite] = await tx
          .select({ id: householdInvites.id, householdId: householdInvites.householdId })
          .from(householdInvites)
          .where(
            and(
              eq(householdInvites.tokenHash, tokenHash),
              isNull(householdInvites.usedAt),
              gt(householdInvites.expiresAt, now()),
            ),
          )
          .limit(1)
          .for("update");
        if (!invite) return false;
        // Already a member: nothing to do, and the invitation stays usable.
        if (invite.householdId === auth.householdId) return true;

        await tx
          .update(users)
          .set({ householdId: invite.householdId, updatedAt: now() })
          .where(eq(users.id, auth.userId));
        await tx
          .update(householdInvites)
          .set({ usedAt: now() })
          .where(eq(householdInvites.id, invite.id));

        const [remaining] = await tx
          .select({ members: count() })
          .from(users)
          .where(eq(users.householdId, auth.householdId));
        if ((remaining?.members ?? 0) === 0) {
          await tx.delete(households).where(eq(households.id, auth.householdId));
        }
        return true;
      });

      if (!joined) return reply.code(400).send({ error: INVALID_INVITE });
      return loadMe(db, auth.userId);
    },
  );
}
