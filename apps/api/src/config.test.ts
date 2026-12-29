import { describe, expect, it } from "vitest";
import { loadConfig } from "./config";

describe("loadConfig", () => {
  it("reads values and applies defaults", () => {
    const config = loadConfig({ DATABASE_URL: "postgres://u:p@localhost:5432/db" });

    expect(config.DATABASE_URL).toBe("postgres://u:p@localhost:5432/db");
    expect(config.PORT).toBe(3000);
    expect(config.HOST).toBe("0.0.0.0");
  });

  it("converts PORT to a number", () => {
    expect(loadConfig({ DATABASE_URL: "x", PORT: "8080" }).PORT).toBe(8080);
  });

  it("names the missing variable and says how to fix it", () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL: is not set.*copy \.env\.example to \.env/);
  });
});
