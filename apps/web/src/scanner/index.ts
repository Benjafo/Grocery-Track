import { DetectorScanner } from "./detectorScanner";
import {
  createNativeDetector,
  createWasmDetector,
  loadWasmDecoder,
  nativeSupported,
} from "./detectors";
import { pickEngine } from "./engines";
import { ScannerError, type EnginePreference, type Scanner } from "./types";

export { nativeSupported } from "./detectors";
export { createDeduper } from "./engines";
export { createScanFilter, type ScanOutcome } from "./filter";
export * from "./types";

/**
 * Gets the decoder ready before the camera is asked for, so that scanning still
 * works if the connection has gone by then. It downloads only what
 * `createScanner` would (nothing, where the browser has its own detector), and
 * a failure here is left for `createScanner` to report when the camera opens.
 */
export async function prepareScanner(preference: EnginePreference = "auto"): Promise<void> {
  try {
    if (pickEngine(preference, await nativeSupported()) === "wasm") await loadWasmDecoder();
  } catch {
    // Reported, if it still fails, when the camera is opened.
  }
}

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
