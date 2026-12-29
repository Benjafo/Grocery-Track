import { describe, expect, it } from "vitest";
import { createDeduper, pickEngine } from "./engines";

describe("pickEngine", () => {
  it("prefers native on auto when the browser has it", () => {
    expect(pickEngine("auto", true)).toBe("native");
  });

  it("falls back to wasm on auto when native is missing", () => {
    expect(pickEngine("auto", false)).toBe("wasm");
  });

  it("honours an explicit wasm choice even when native exists", () => {
    expect(pickEngine("wasm", true)).toBe("wasm");
  });

  it("returns null when native is requested but missing", () => {
    expect(pickEngine("native", false)).toBeNull();
  });
});

describe("createDeduper", () => {
  it("reports the first sighting of a value as new", () => {
    const isNew = createDeduper(1500);
    expect(isNew("012345678905", 0)).toBe(true);
  });

  it("suppresses a value that stays in view", () => {
    const isNew = createDeduper(1500);
    isNew("012345678905", 0);
    expect(isNew("012345678905", 100)).toBe(false);
    // Still in view: each sighting resets the quiet timer, so 1400 ms after the
    // previous frame is not a new scan even though 1500 ms have passed since the first.
    expect(isNew("012345678905", 1500)).toBe(false);
  });

  it("reports the same value again after it has been out of view", () => {
    const isNew = createDeduper(1500);
    isNew("012345678905", 0);
    expect(isNew("012345678905", 1501)).toBe(true);
  });

  it("tracks different values independently", () => {
    const isNew = createDeduper(1500);
    isNew("012345678905", 0);
    expect(isNew("4006381333931", 50)).toBe(true);
    expect(isNew("012345678905", 60)).toBe(false);
  });
});
