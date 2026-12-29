import { healthResponseSchema } from "@grocery-track/shared";
import { describe, expect, it } from "vitest";
import { buildApp } from "./app";

describe("GET /api/health", () => {
  it("returns 200 and ok when the database answers", async () => {
    const app = buildApp({ checkDb: async () => true });
    const res = await app.inject({ method: "GET", url: "/api/health" });

    expect(res.statusCode).toBe(200);
    expect(healthResponseSchema.parse(res.json())).toEqual({ status: "ok", db: true });
  });

  it("returns 503 and degraded when the database check rejects", async () => {
    const app = buildApp({
      checkDb: async () => {
        throw new Error("connection refused");
      },
    });
    const res = await app.inject({ method: "GET", url: "/api/health" });

    expect(res.statusCode).toBe(503);
    expect(healthResponseSchema.parse(res.json())).toEqual({ status: "degraded", db: false });
  });

  it("returns 404 for unknown routes", async () => {
    const app = buildApp({ checkDb: async () => true });
    const res = await app.inject({ method: "GET", url: "/api/nope" });

    expect(res.statusCode).toBe(404);
  });
});
