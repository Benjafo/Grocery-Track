import { DetectorScanner } from "./detectorScanner";
import { createNativeDetector, createWasmDetector, nativeSupported } from "./detectors";
import { pickEngine } from "./engines";
import { ScannerError, type EnginePreference, type Scanner } from "./types";

export { nativeSupported } from "./detectors";
export { createDeduper } from "./engines";
export { createScanFilter, type ScanOutcome } from "./filter";
export * from "./types";

/**
 * Creates a scanner. `auto` uses the browser's built-in detector where it exists
 * and the bundled WebAssembly decoder everywhere else.
 */
export async function createScanner(preference: EnginePreference = "auto"): Promise<Scanner> {
  const engine = pickEngine(preference, await nativeSupported());
  if (engine === null) {
    throw new ScannerError("engine-unavailable", "This browser has no built-in barcode detector.");
  }
  const detector = engine === "native" ? await createNativeDetector() : await createWasmDetector();
  return new DetectorScanner(engine, detector);
}
