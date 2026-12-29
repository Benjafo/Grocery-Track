import { normalizeGtin } from "@grocery-track/shared";
import { createDeduper } from "./engines";
import type { ScanResult } from "./types";

export type ScanOutcome =
  /** Not a valid product number (wrong length or check digit). Ignored. */
  | { kind: "invalid" }
  /** Valid, but not yet seen often enough to trust. Ignored for now. */
  | { kind: "unconfirmed"; gtin: string }
  /** A confirmed product that is still in view from an earlier scan. Ignored. */
  | { kind: "repeat"; gtin: string }
  /** A new, confirmed scan. This is the only outcome the app should act on. */
  | { kind: "accepted"; gtin: string };

export interface ScanFilterOptions {
  /** How many agreeing reads are needed before a code is trusted. */
  requiredReads?: number;
  /** The agreeing reads must all fall within this many milliseconds. */
  windowMs?: number;
  /** A confirmed code must be out of view this long before it counts as a new scan. */
  quietMs?: number;
}

/**
 * Turns the raw stream of per-frame reads into trustworthy scan events.
 *
 * A camera decoder occasionally misreads a frame, especially short UPC-E and EAN-8
 * codes on curved or glossy packaging, and a misread can still have a valid check
 * digit. A real barcode is read the same way frame after frame, while misreads are
 * scattered, so a code is accepted only after `requiredReads` identical results in
 * a short window. Reads are compared as 14-digit GTINs, so the same product reported
 * as UPC-E, UPC-A or EAN-13 counts as agreement.
 */
export function createScanFilter(options: ScanFilterOptions = {}) {
  const { requiredReads = 3, windowMs = 1500, quietMs = 1500 } = options;
  const recentReads = new Map<string, number[]>();
  const isNewScan = createDeduper(quietMs);

  return (result: Pick<ScanResult, "value" | "format">, now: number): ScanOutcome => {
    const gtin = normalizeGtin(result.value, result.format);
    if (gtin === null) return { kind: "invalid" };

    const times = (recentReads.get(gtin) ?? []).filter((time) => now - time <= windowMs);
    times.push(now);
    recentReads.set(gtin, times);
    if (times.length < requiredReads) return { kind: "unconfirmed", gtin };

    return { kind: isNewScan(gtin, now) ? "accepted" : "repeat", gtin };
  };
}
