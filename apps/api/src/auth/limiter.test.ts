import { describe, expect, it } from "vitest";
import { createAttemptLimiter } from "./limiter";

describe("createAttemptLimiter", () => {
  it("allows up to the maximum, then refuses", () => {
    const limiter = createAttemptLimiter(3, 1000, () => 0);
    expect(limiter.allow("a")).toBe(true);
    expect(limiter.allow("a")).toBe(true);
    expect(limiter.allow("a")).toBe(true);
    expect(limiter.allow("a")).toBe(false);
  });

  it("counts each key separately", () => {
    const limiter = createAttemptLimiter(1, 1000, () => 0);
    expect(limiter.allow("a")).toBe(true);
    expect(limiter.allow("b")).toBe(true);
    expect(limiter.allow("a")).toBe(false);
  });

  it("allows again once old attempts leave the window", () => {
    let time = 0;
    const limiter = createAttemptLimiter(2, 1000, () => time);
    limiter.allow("a");
    time = 500;
    limiter.allow("a");
    expect(limiter.allow("a")).toBe(false);

    time = 1000; // the attempt at 0 is now exactly one window old
    expect(limiter.allow("a")).toBe(true);
    expect(limiter.allow("a")).toBe(false);
  });

  it("does not let refused attempts extend the lockout", () => {
    let time = 0;
    const limiter = createAttemptLimiter(1, 1000, () => time);
    limiter.allow("a");
    time = 900;
    expect(limiter.allow("a")).toBe(false);
    time = 1000;
    expect(limiter.allow("a")).toBe(true);
  });

  it("forgets a key on reset", () => {
    const limiter = createAttemptLimiter(1, 1000, () => 0);
    limiter.allow("a");
    limiter.reset("a");
    expect(limiter.allow("a")).toBe(true);
  });
});
