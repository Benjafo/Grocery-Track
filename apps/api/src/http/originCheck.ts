import type { FastifyInstance } from "fastify";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Cross-site request forgery defence, alongside SameSite=Lax cookies. Browsers send
 * an Origin header on every state-changing request; if it names a different site
 * than the one this request was addressed to, refuse it. Requests with no Origin
 * header (command-line tools, tests) are not browser cross-site requests and pass.
 *
 * This compares against the Host header, so any proxy in front of the API (the Vite
 * dev server, the production reverse proxy) must pass Host through unchanged.
 */
export function registerOriginCheck(app: FastifyInstance): void {
  app.addHook("onRequest", async (request, reply) => {
    if (SAFE_METHODS.has(request.method)) return;
    const origin = request.headers.origin;
    if (origin === undefined) return;

    let originHost: string | null = null;
    try {
      originHost = new URL(origin).host;
    } catch {
      // "null" or malformed: treated as a mismatch below.
    }
    if (originHost === null || originHost !== request.headers.host) {
      // Returning the reply tells Fastify the request is finished.
      return reply.code(403).send({ error: "This request came from another site." });
    }
  });
}
