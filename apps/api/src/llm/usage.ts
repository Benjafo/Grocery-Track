import { and, eq, gte, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { llmUsage } from "../db/schema";
import type { ReaderUsage } from "./lineReader";

// Metering for every LLM call, and the two limits that keep the bill bounded:
// a number of calls per person per day, and a total spend per calendar month
// across everyone. Both are read from `llm_usage` before each call.

export type LlmKind = "recipe_parse" | "product_map";

export interface LlmLimits {
  /** Recipe readings one person may trigger in any 24 hours. */
  recipeReadsPerUserPerDay: number;
  /** Barcodes one person may have matched to an ingredient in any 24 hours. */
  productMapsPerUserPerDay: number;
  /** Total spend allowed per calendar month (UTC), in millionths of a US dollar. */
  monthlyBudgetMicroUsd: number;
}

export const DEFAULT_LLM_LIMITS: LlmLimits = {
  recipeReadsPerUserPerDay: 20,
  productMapsPerUserPerDay: 100,
  monthlyBudgetMicroUsd: 10_000_000,
};

// US dollars per million tokens [input, output], which is also millionths of a
// dollar per token. From the published price list as of 2026-12-10; Haiku 5.5 at
// its rate for prompts of up to 100,000 tokens (ours are a few thousand).
const PRICES: Record<string, readonly [input: number, output: number]> = {
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-haiku-4-5": [1, 5],
  "claude-sonnet-5-6": [2, 10],
  "claude-sonnet-5-5": [2, 10],
  "claude-sonnet-5": [2, 10],
  "claude-sonnet-4-6": [3, 15],
  "claude-opus-5-6": [4, 20],
  "claude-opus-5-5": [4, 20],
  "claude-opus-5": [5, 25],
  "claude-opus-4-8": [5, 25],
  "claude-fable-5-2": [8, 40],
  "claude-fable-5-1": [10, 50],
};
// A model this table does not know is costed at the highest price in it, so the
// monthly budget stops early rather than late.
const UNKNOWN_MODEL_PRICE = [10, 50] as const;

/** What a call cost, in millionths of a US dollar, rounded up. */
export function costMicroUsd(usage: ReaderUsage): number {
  const [input, output] = PRICES[usage.model] ?? UNKNOWN_MODEL_PRICE;
  return Math.ceil(usage.inputTokens * input + usage.outputTokens * output);
}

const DAY_MS = 24 * 60 * 60 * 1000;

export type Allowance = "ok" | "daily_limit" | "monthly_budget";

/** Whether this person may trigger another recipe reading now, and if not, why. */
export function recipeReadAllowance(
  db: Db,
  userId: string,
  limits: LlmLimits,
  now: Date,
): Promise<Allowance> {
  return allowance(db, userId, "recipe_parse", limits.recipeReadsPerUserPerDay, limits, now);
}

/** Whether this person may have another barcode matched to an ingredient now. */
export function productMapAllowance(
  db: Db,
  userId: string,
  limits: LlmLimits,
  now: Date,
): Promise<Allowance> {
  return allowance(db, userId, "product_map", limits.productMapsPerUserPerDay, limits, now);
}

async function allowance(
  db: Db,
  userId: string,
  kind: LlmKind,
  perDay: number,
  limits: LlmLimits,
  now: Date,
): Promise<Allowance> {
  const [day] = await db
    .select({ calls: sql<number>`count(*)::int` })
    .from(llmUsage)
    .where(
      and(
        eq(llmUsage.userId, userId),
        eq(llmUsage.kind, kind),
        gte(llmUsage.createdAt, new Date(now.getTime() - DAY_MS)),
      ),
    );
  if ((day?.calls ?? 0) >= perDay) return "daily_limit";

  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [month] = await db
    .select({ spent: sql<number>`coalesce(sum(${llmUsage.costMicroUsd}), 0)::float8` })
    .from(llmUsage)
    .where(gte(llmUsage.createdAt, monthStart));
  if ((month?.spent ?? 0) >= limits.monthlyBudgetMicroUsd) return "monthly_budget";

  return "ok";
}

/**
 * Records one call. Every attempt is recorded, including one that failed before
 * the API reported its usage (`usage` null): that row costs nothing but still
 * counts toward the person's daily limit, so failures cannot be retried forever.
 */
export async function recordUsage(
  db: Db,
  call: {
    userId: string;
    householdId: string;
    kind: LlmKind;
    model: string;
    usage: ReaderUsage | null;
    at: Date;
  },
): Promise<void> {
  await db.insert(llmUsage).values({
    userId: call.userId,
    householdId: call.householdId,
    kind: call.kind,
    model: call.model,
    inputTokens: call.usage?.inputTokens ?? 0,
    outputTokens: call.usage?.outputTokens ?? 0,
    costMicroUsd: call.usage ? costMicroUsd(call.usage) : 0,
    createdAt: call.at,
  });
}
