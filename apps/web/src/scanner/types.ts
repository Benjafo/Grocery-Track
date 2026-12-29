/** Barcode symbologies printed on retail packaging. */
export const RETAIL_FORMATS = ["upc_a", "upc_e", "ean_13", "ean_8"] as const;

/** `native` is the browser's built-in BarcodeDetector; `wasm` is the bundled ZXing build. */
export type EngineId = "native" | "wasm";
export type EnginePreference = "auto" | EngineId;

export interface ScanResult {
  /** The digits as decoded. Not yet normalised to a GTIN (that arrives in M2). */
  value: string;
  /** Symbology as reported by the engine, e.g. `ean_13`. */
  format: string;
  engine: EngineId;
}

export type ScannerErrorCode =
  "insecure-context" | "permission-denied" | "no-camera" | "engine-unavailable" | "engine-failed";

export class ScannerError extends Error {
  readonly code: ScannerErrorCode;

  constructor(code: ScannerErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ScannerError";
    this.code = code;
  }
}

/**
 * Reads barcodes from the device camera. The rest of the app depends only on this
 * interface, so the decoding engine can change without touching any screen.
 */
export interface Scanner {
  readonly engine: EngineId;
  /**
   * Opens the rear camera, shows it in `video`, and calls `onResult` for every barcode
   * decoded in every frame (callers de-duplicate). Rejects with a ScannerError if the
   * camera cannot be opened. `onError` reports a failure that happens after start.
   */
  start(
    video: HTMLVideoElement,
    onResult: (result: ScanResult) => void,
    onError?: (error: ScannerError) => void,
  ): Promise<void>;
  /** Stops decoding and releases the camera. Safe to call more than once. */
  stop(): void;
}
