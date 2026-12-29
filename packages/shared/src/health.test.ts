import { describe, expect, it } from "vitest";
import { healthResponseSchema } from "./health";

describe("healthResponseSchema", () => {
  it("accepts a healthy response", () => {
    expect(healthResponseSchema.parse({ status: "ok", db: true })).toEqual({
      status: "ok",
      db: true,
    });
  });

  it("rejects an unknown status", () => {
    expect(healthResponseSchema.safeParse({ status: "fine", db: true }).success).toBe(false);
  });

  it("rejects a missing db flag", () => {
    expect(healthResponseSchema.safeParse({ status: "ok" }).success).toBe(false);
  });
});
