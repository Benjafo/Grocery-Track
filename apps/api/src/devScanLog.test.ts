import { describe, expect, it } from "vitest";
import { buildApp } from "./app";

const report = {
  session: "abc123",
  engine: "wasm",
  userAgent: "test",
  accepted: [{ gtin: "00013000004664", scans: 2 }],
  reads: [
    { value: "01346604", format: "upc_e", gtin: "00013000004664", reads: 40, confirmed: true },
    { value: "01346611", format: "upc_e", gtin: null, reads: 1, confirmed: false },
  ],
};

describe("dev scan log", () => {
  it("is not registered unless devRoutes is on", async () => {
    const app = buildApp({ checkDb: async () => true });
    const res = await app.inject({ method: "POST", url: "/api/dev/scan-log", payload: report });
    expect(res.statusCode).toBe(404);
  });

  it("stores the latest report per session and returns it", async () => {
    const app = buildApp({ checkDb: async () => true, devRoutes: true });

    const first = await app.inject({ method: "POST", url: "/api/dev/scan-log", payload: report });
    expect(first.statusCode).toBe(204);
    await app.inject({
      method: "POST",
      url: "/api/dev/scan-log",
      payload: { ...report, accepted: [{ gtin: "00013000004664", scans: 3 }] },
    });

    const res = await app.inject({ method: "GET", url: "/api/dev/scan-log" });
    const body = res.json() as { sessions: Array<typeof report & { receivedAt: string }> };
    expect(body.sessions).toHaveLength(1);
    expect(body.sessions[0]?.accepted).toEqual([{ gtin: "00013000004664", scans: 3 }]);
    expect(body.sessions[0]?.reads).toHaveLength(2);
  });

  it("rejects a malformed report", async () => {
    const app = buildApp({ checkDb: async () => true, devRoutes: true });
    const res = await app.inject({
      method: "POST",
      url: "/api/dev/scan-log",
      payload: { session: "x" },
    });
    expect(res.statusCode).toBe(400);
  });
});
