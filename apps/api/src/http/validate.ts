import type { ApiErrorBody } from "@grocery-track/shared";
import type { FastifyReply } from "fastify";
import type { z } from "zod";

/**
 * Validates `value`. On failure sends a 400 that names each bad field and returns
 * null; the handler should then `return reply`.
 */
export function parseOrReply<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
  reply: FastifyReply,
): z.infer<Schema> | null {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;

  const fields: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path.join(".");
    if (key && !(key in fields)) fields[key] = issue.message;
  }
  const body: ApiErrorBody = { error: "Check the highlighted fields.", fields };
  void reply.code(400).send(body);
  return null;
}

export function tooManyRequests(reply: FastifyReply): FastifyReply {
  return reply.code(429).send({ error: "Too many attempts. Wait a few minutes and try again." });
}
