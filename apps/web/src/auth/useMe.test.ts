import { describe, expect, it } from "vitest";
import { safeNextPath } from "./useMe";

describe("safeNextPath", () => {
  it("keeps a same-site path, including its query string", () => {
    expect(safeNextPath("/invite/abc")).toBe("/invite/abc");
    expect(safeNextPath("/scan-test?x=1")).toBe("/scan-test?x=1");
  });

  it("falls back to the home page when nothing is given", () => {
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath("")).toBe("/");
  });

  it("refuses anything that could leave the site", () => {
    expect(safeNextPath("https://evil.example")).toBe("/");
    expect(safeNextPath("//evil.example")).toBe("/");
    expect(safeNextPath("/\\evil.example")).toBe("/");
    expect(safeNextPath("javascript:alert(1)")).toBe("/");
  });
});
