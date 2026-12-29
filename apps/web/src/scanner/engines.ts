import type { EngineId, EnginePreference } from "./types";

/**
 * Decides which engine to use. Returns null when the user asked for the native
 * engine on a browser that does not have it.
 */
export function pickEngine(
  preference: EnginePreference,
  nativeAvailable: boolean,
): EngineId | null {
  if (preference === "wasm") return "wasm";
  if (preference === "native") return nativeAvailable ? "native" : null;
  return nativeAvailable ? "native" : "wasm";
}

/**
 * A camera sees the same barcode in many consecutive frames. The returned function
 * answers "is this a new scan?": true the first time a value is seen, and again only
 * after the value has been out of view for longer than `quietMs`.
 */
export function createDeduper(quietMs = 1500) {
  const lastSeen = new Map<string, number>();
  return (value: string, now: number): boolean => {
    const previous = lastSeen.get(value);
    lastSeen.set(value, now);
    return previous === undefined || now - previous > quietMs;
  };
}
