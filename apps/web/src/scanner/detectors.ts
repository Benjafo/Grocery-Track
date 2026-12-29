import { RETAIL_FORMATS, ScannerError } from "./types";

/** The part of the Barcode Detection API this app uses. Both engines provide it. */
export interface Detector {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string; format: string }>>;
}

interface NativeBarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
}

function nativeConstructor(): NativeBarcodeDetectorConstructor | undefined {
  return (globalThis as { BarcodeDetector?: NativeBarcodeDetectorConstructor }).BarcodeDetector;
}

/** Retail formats the browser's built-in detector can read. Empty when it has none. */
async function nativeRetailFormats(): Promise<string[]> {
  const Native = nativeConstructor();
  if (!Native) return [];
  try {
    const supported = await Native.getSupportedFormats();
    return RETAIL_FORMATS.filter((format) => supported.includes(format));
  } catch {
    return [];
  }
}

/**
 * True when the built-in detector can read the two formats that cover nearly all
 * grocery packaging. Some desktop browsers expose the class but support no formats.
 */
export async function nativeSupported(): Promise<boolean> {
  const formats = await nativeRetailFormats();
  return formats.includes("ean_13") && formats.includes("upc_a");
}

export async function createNativeDetector(): Promise<Detector> {
  const Native = nativeConstructor();
  const formats = await nativeRetailFormats();
  if (!Native || formats.length === 0) {
    throw new ScannerError("engine-unavailable", "This browser has no built-in barcode detector.");
  }
  return new Native({ formats });
}

let wasmDecoder: Promise<() => Detector> | null = null;

/**
 * Loads the ZXing WebAssembly build, once. Imported on demand so browsers that
 * use the native engine never download it. The .wasm file is served from this
 * app, not a CDN. Once loaded it stays loaded for the life of the page, so the
 * camera can be opened again with no connection; a failed load is forgotten, so
 * the next attempt starts afresh.
 */
export function loadWasmDecoder(): Promise<() => Detector> {
  wasmDecoder ??= (async () => {
    const [{ BarcodeDetector, prepareZXingModule }, { default: wasmUrl }] = await Promise.all([
      import("barcode-detector/ponyfill"),
      import("zxing-wasm/reader/zxing_reader.wasm?url"),
    ]);
    // fireImmediately loads the module now, so a failed download surfaces here
    // instead of as a silent failure on every camera frame.
    await prepareZXingModule({
      overrides: {
        locateFile: (path: string, prefix: string) =>
          path.endsWith(".wasm") ? wasmUrl : prefix + path,
      },
      fireImmediately: true,
    });
    return () => new BarcodeDetector({ formats: [...RETAIL_FORMATS] });
  })().catch((cause: unknown) => {
    wasmDecoder = null;
    throw cause;
  });
  return wasmDecoder;
}

export async function createWasmDetector(): Promise<Detector> {
  try {
    return (await loadWasmDecoder())();
  } catch (cause) {
    throw new ScannerError("engine-failed", "The barcode decoder could not be loaded.", { cause });
  }
}
