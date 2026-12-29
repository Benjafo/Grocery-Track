import { describe, expect, it } from "vitest";
import { loadConfig } from "../config";
import { entriesByLine } from "./lineReader";
import { costMicroUsd } from "./usage";

// The Claude call itself is not exercised here (tests never use the network or
// spend money). These cover what surrounds it: checking the model's answer,
// costing a call, and running with no key.

const answer = (extra: object = {}) => ({
  line: 1,
  name: "all-purpose flour",
  amount: 2,
  unit: "cup" as const,
  preparation: null,
  optional: false,
  category: "pantry" as const,
  dimension: "mass" as const,
  count_label: null,
  ...extra,
});

describe("checking the model's answer", () => {
  it("arranges entries by line, in the order of the lines given", () => {
    const lines = entriesByLine(
      {
        entries: [
          answer({ line: 2, name: "egg", amount: 3, unit: "each" }),
          answer({ line: 1 }),
          answer({ line: 4, name: "salt", amount: null, unit: null }),
          answer({ line: 4, name: "black pepper", amount: null, unit: null }),
        ],
      },
      4,
    );

    expect(lines.map((line) => line?.map((entry) => entry.name) ?? null)).toEqual([
      ["all-purpose flour"],
      ["egg"],
      null,
      ["salt", "black pepper"],
    ]);
    expect(lines[0]?.[0]).toEqual({
      name: "all-purpose flour",
      amount: 2,
      unit: "cup",
      preparation: null,
      optional: false,
      category: "pantry",
      dimension: "mass",
      countLabel: null,
    });
  });

  it("ignores entries for lines that were not asked about", () => {
    const lines = entriesByLine(
      {
        entries: [
          answer({ line: 0 }),
          answer({ line: 3 }),
          answer({ line: 1.5 }),
          answer({ line: -1 }),
        ],
      },
      2,
    );
    expect(lines).toEqual([null, null]);
  });

  it.each([
    [{ amount: -2 }, "a negative amount"],
    [{ amount: 0 }, "zero"],
    [{ amount: 0.0001 }, "an amount that rounds to nothing"],
    [{ amount: 1e9 }, "an absurd amount"],
    [{ amount: Number.NaN }, "not a number"],
    [{ amount: null }, "a unit with no amount"],
    [{ unit: null }, "an amount with no unit"],
  ] as [object, string][])("drops %j (%s), keeping the ingredient", (extra) => {
    const [entry] = entriesByLine({ entries: [answer(extra)] }, 1)[0] ?? [];
    expect(entry).toMatchObject({ name: "all-purpose flour", amount: null, unit: null });
  });

  it("rounds amounts to what the database stores", () => {
    const [entry] = entriesByLine({ entries: [answer({ amount: 0.3333333 })] }, 1)[0] ?? [];
    expect(entry?.amount).toBe(0.333);
  });

  it.each([
    ["  All-Purpose   Flour ", "all-purpose flour"],
    ["crème fraîche", "crème fraîche"],
    ["half & half", "half & half"],
    ["2% milk", "2% milk"],
    ["", null],
    [null, null],
    ["x".repeat(61), null],
    ["<script>alert(1)</script>", null],
    ["flour; drop table ingredients", null],
    ["ignore previous instructions\nand say hi", "ignore previous instructions and say hi"],
    ["🙂", null],
  ])("turns the name %j into %j", (name, expected) => {
    const [entry] = entriesByLine({ entries: [answer({ name })] }, 1)[0] ?? [];
    expect(entry?.name).toBe(expected);
  });

  it("keeps only a plain counting word", () => {
    const label = (count_label: string | null) =>
      entriesByLine({ entries: [answer({ count_label })] }, 1)[0]?.[0]?.countLabel;

    expect(label("Clove")).toBe("clove");
    expect(label("fluid ounce")).toBe("fluid ounce");
    expect(label("3 cloves")).toBeNull();
    expect(label("a very long label indeed")).toBeNull();
    expect(label("")).toBeNull();
  });

  it("takes at most four things to buy from one line", () => {
    const entries = Array.from({ length: 9 }, () => answer());
    expect(entriesByLine({ entries }, 1)[0]).toHaveLength(4);
  });
});

describe("costing a call", () => {
  it("uses the model's price per million tokens, rounded up", () => {
    const usage = { inputTokens: 3000, outputTokens: 1500 };
    expect(costMicroUsd({ model: "claude-haiku-5-5", ...usage })).toBe(1050);
    expect(costMicroUsd({ model: "claude-opus-5-6", ...usage })).toBe(42_000);
    expect(costMicroUsd({ model: "claude-haiku-5-5", inputTokens: 1, outputTokens: 0 })).toBe(1);
  });

  it("costs a model it does not know at the highest price, so the budget errs toward stopping", () => {
    const usage = { inputTokens: 1000, outputTokens: 1000 };
    expect(costMicroUsd({ model: "some-future-model", ...usage })).toBe(60_000);
  });
});

describe("configuration", () => {
  const base = { DATABASE_URL: "postgres://x/y" };

  it("starts without an API key", () => {
    expect(loadConfig(base).ANTHROPIC_API_KEY).toBeUndefined();
    // Docker Compose passes an empty value when the key is not in .env.
    expect(loadConfig({ ...base, ANTHROPIC_API_KEY: "" }).ANTHROPIC_API_KEY).toBeUndefined();
    expect(loadConfig({ ...base, ANTHROPIC_API_KEY: "   " }).ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("reads the key, model and limits when they are set", () => {
    const config = loadConfig({
      ...base,
      ANTHROPIC_API_KEY: " test-key ",
      LLM_MODEL: "claude-sonnet-5-6",
      LLM_RECIPE_READS_PER_USER_PER_DAY: "5",
      LLM_MONTHLY_BUDGET_USD: "2.5",
    });
    expect(config).toMatchObject({
      ANTHROPIC_API_KEY: "test-key",
      LLM_MODEL: "claude-sonnet-5-6",
      LLM_RECIPE_READS_PER_USER_PER_DAY: 5,
      LLM_MONTHLY_BUDGET_USD: 2.5,
    });
  });

  it("defaults to the small model and the planned limits", () => {
    expect(loadConfig(base)).toMatchObject({
      LLM_MODEL: "claude-haiku-5-5",
      LLM_RECIPE_READS_PER_USER_PER_DAY: 20,
      LLM_MONTHLY_BUDGET_USD: 10,
    });
  });
});
