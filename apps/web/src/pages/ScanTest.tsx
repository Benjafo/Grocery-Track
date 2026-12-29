import { productLabel, productLookupSchema } from "@grocery-track/shared";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import {
  createScanFilter,
  createScanner,
  nativeSupported,
  ScannerError,
  type EngineId,
  type EnginePreference,
  type ScanResult,
  type Scanner,
} from "../scanner";

/** Everything the decoder has reported for one raw value, whether trusted or not. */
interface ReadRow {
  value: string;
  format: string;
  /** The 14-digit product number, or null if the value is not a valid one. */
  gtin: string | null;
  /** Number of camera frames in which this exact value was decoded. */
  reads: number;
  /** True once this value was part of a confirmed scan. */
  confirmed: boolean;
}

interface Tally {
  reads: Record<string, ReadRow>;
  /** Confirmed scans per product number. */
  accepted: Record<string, number>;
}

type Status = "idle" | "starting" | "running";

/** Where the name lookup for one product stands. */
type ProductName =
  | { state: "loading" }
  | { state: "found"; label: string }
  | { state: "unknown" }
  | { state: "error" };

const NAME_PLACEHOLDER: Record<Exclude<ProductName["state"], "found">, string> = {
  loading: "Looking up product…",
  unknown: "Not in the product database",
  error: "Could not look the product up (sign in first)",
};

const EMPTY_TALLY: Tally = { reads: {}, accepted: {} };
const REPORT_INTERVAL_MS = 2000;

const ENGINE_LABEL: Record<EngineId, string> = {
  native: "Built-in (browser)",
  wasm: "Bundled (ZXing WebAssembly)",
};

function describeError(error: unknown): string {
  if (error instanceof ScannerError) return error.message;
  return "Something went wrong starting the scanner.";
}

/**
 * Throwaway page for milestone M0: proves that the camera opens and that retail
 * barcodes decode on a real phone, with either engine. It also posts a summary of
 * what it read to the dev API so the results can be inspected from the computer.
 */
export function ScanTest() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const scannerRef = useRef<Scanner | null>(null);
  const filterRef = useRef(createScanFilter());
  const tallyRef = useRef<Tally>(EMPTY_TALLY);
  const sessionRef = useRef({ id: "", engine: null as EngineId | null });
  const reportTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAtRef = useRef(0);

  const [nativeOk, setNativeOk] = useState<boolean | null>(null);
  const [preference, setPreference] = useState<EnginePreference>("auto");
  const [status, setStatus] = useState<Status>("idle");
  const [engine, setEngine] = useState<EngineId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tally, setTally] = useState<Tally>(EMPTY_TALLY);
  const [firstScanMs, setFirstScanMs] = useState<number | null>(null);
  const [names, setNames] = useState<Record<string, ProductName>>({});
  const nameRequestedRef = useRef(new Set<string>());

  /** Fetches the product name once per product number. A failed lookup may be retried. */
  function lookUpName(gtin: string) {
    if (nameRequestedRef.current.has(gtin)) return;
    nameRequestedRef.current.add(gtin);
    setNames((previous) => ({ ...previous, [gtin]: { state: "loading" } }));

    fetch(`/api/products/${gtin}`)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then((body) => {
        const info = productLookupSchema.parse(body);
        const label = info.product ? productLabel(info.product) : null;
        setNames((previous) => ({
          ...previous,
          [gtin]: label === null ? { state: "unknown" } : { state: "found", label },
        }));
      })
      .catch(() => {
        nameRequestedRef.current.delete(gtin);
        setNames((previous) => ({ ...previous, [gtin]: { state: "error" } }));
      });
  }

  useEffect(() => {
    let alive = true;
    nativeSupported().then((ok) => {
      if (alive) setNativeOk(ok);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Release the camera and stop reporting if the user navigates away mid-scan.
  useEffect(
    () => () => {
      scannerRef.current?.stop();
      if (reportTimerRef.current !== null) clearInterval(reportTimerRef.current);
    },
    [],
  );

  function sendReport() {
    const current = tallyRef.current;
    if (!sessionRef.current.id) return;
    void fetch("/api/dev/scan-log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session: sessionRef.current.id,
        engine: sessionRef.current.engine,
        userAgent: navigator.userAgent.slice(0, 400),
        accepted: Object.entries(current.accepted).map(([gtin, scans]) => ({ gtin, scans })),
        reads: Object.values(current.reads).slice(0, 200),
      }),
    }).catch(() => {
      // Reporting is a convenience for debugging; scanning carries on without it.
    });
  }

  function handleResult(result: ScanResult) {
    const now = performance.now();
    const outcome = filterRef.current(result, now);
    const gtin = outcome.kind === "invalid" ? null : outcome.gtin;
    const trusted = outcome.kind === "accepted" || outcome.kind === "repeat";

    const previous = tallyRef.current;
    const key = `${result.format}:${result.value}`;
    const row = previous.reads[key];
    const next: Tally = {
      reads: {
        ...previous.reads,
        [key]: {
          value: result.value,
          format: result.format,
          gtin,
          reads: (row?.reads ?? 0) + 1,
          confirmed: (row?.confirmed ?? false) || trusted,
        },
      },
      accepted: previous.accepted,
    };

    if (outcome.kind === "accepted") {
      next.accepted = {
        ...previous.accepted,
        [outcome.gtin]: (previous.accepted[outcome.gtin] ?? 0) + 1,
      };
      navigator.vibrate?.(40);
      lookUpName(outcome.gtin);
      setFirstScanMs((earlier) => earlier ?? Math.round(now - startedAtRef.current));
    }

    tallyRef.current = next;
    setTally(next);
  }

  function stop() {
    scannerRef.current?.stop();
    scannerRef.current = null;
    if (reportTimerRef.current !== null) {
      clearInterval(reportTimerRef.current);
      reportTimerRef.current = null;
    }
    sendReport();
    setStatus("idle");
  }

  function clear() {
    tallyRef.current = EMPTY_TALLY;
    setTally(EMPTY_TALLY);
    setFirstScanMs(null);
  }

  async function start() {
    const video = videoRef.current;
    if (!video) return;

    setError(null);
    setStatus("starting");
    clear();
    filterRef.current = createScanFilter();

    try {
      const scanner = await createScanner(preference);
      scannerRef.current = scanner;
      sessionRef.current = { id: crypto.randomUUID().slice(0, 8), engine: scanner.engine };
      startedAtRef.current = performance.now();
      await scanner.start(video, handleResult, (scanError) => {
        setError(describeError(scanError));
        stop();
      });
      reportTimerRef.current = setInterval(sendReport, REPORT_INTERVAL_MS);
      setEngine(scanner.engine);
      setStatus("running");
    } catch (startError) {
      setError(describeError(startError));
      stop();
    }
  }

  const secure = window.isSecureContext;
  const rows = Object.values(tally.reads);
  const products = Object.entries(tally.accepted).map(([gtin, scans]) => ({
    gtin,
    scans,
    forms: rows.filter((row) => row.gtin === gtin),
  }));
  const ignored = rows.filter((row) => !row.confirmed).sort((a, b) => b.reads - a.reads);

  return (
    <main className="page">
      <p>
        <Link to="/">Back to the app</Link>
      </p>
      <h1>Scanner test</h1>
      <p className="muted">
        Point the rear camera at a product barcode and hold it steady. A product is listed once the
        camera has read the same number three times in a row.
      </p>

      <div className="viewfinder">
        <video ref={videoRef} playsInline muted aria-label="Camera preview" />
        {status === "running" && <div className="viewfinder-guide" aria-hidden="true" />}
        {status !== "running" && (
          <div className="viewfinder-idle">
            {status === "starting" ? "Starting camera…" : "Camera is off"}
          </div>
        )}
      </div>

      {error && (
        <p className="status status-unreachable" role="alert">
          {error}
        </p>
      )}

      <div className="controls">
        <label>
          Decoder
          <select
            value={preference}
            disabled={status !== "idle"}
            onChange={(event) => setPreference(event.target.value as EnginePreference)}
          >
            <option value="auto">Automatic</option>
            <option value="native" disabled={nativeOk === false}>
              {ENGINE_LABEL.native}
              {nativeOk === false ? " (not available here)" : ""}
            </option>
            <option value="wasm">{ENGINE_LABEL.wasm}</option>
          </select>
        </label>

        {status === "idle" ? (
          <button className="button" onClick={start}>
            Start scanning
          </button>
        ) : (
          <button className="button button-secondary" onClick={stop}>
            Stop
          </button>
        )}
      </div>

      <dl className="facts">
        <div>
          <dt>Secure connection (needed for camera)</dt>
          <dd>{secure ? "Yes" : "No"}</dd>
        </div>
        <div>
          <dt>Built-in detector</dt>
          <dd>{nativeOk === null ? "Checking…" : nativeOk ? "Available" : "Not available"}</dd>
        </div>
        <div>
          <dt>Decoder in use</dt>
          <dd>{engine ? ENGINE_LABEL[engine] : "—"}</dd>
        </div>
        <div>
          <dt>Time to first product</dt>
          <dd>{firstScanMs === null ? "—" : `${(firstScanMs / 1000).toFixed(1)} s`}</dd>
        </div>
      </dl>

      <h2>Products scanned</h2>
      {products.length === 0 ? (
        <p className="muted">Nothing scanned yet.</p>
      ) : (
        <ul className="scans">
          {products.map((product) => {
            const name = names[product.gtin] ?? { state: "loading" };
            return (
              <li key={product.gtin}>
                {name.state === "found" ? (
                  <span className="scan-name">{name.label}</span>
                ) : (
                  <span className="scan-name scan-name-missing">
                    {NAME_PLACEHOLDER[name.state]}
                  </span>
                )}
                <span className="scan-value">{product.gtin}</span>
                <span className="scan-meta">scanned ×{product.scans}</span>
                <span className="scan-meta scan-forms">
                  read as{" "}
                  {product.forms
                    .map((form) => `${form.value} (${form.format}, ${form.reads} frames)`)
                    .join(", ")}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <h2>Ignored reads</h2>
      {ignored.length === 0 ? (
        <p className="muted">None. Every read so far belonged to a confirmed product.</p>
      ) : (
        <ul className="scans ignored">
          {ignored.map((row) => (
            <li key={`${row.format}:${row.value}`}>
              <span className="scan-value">{row.value}</span>
              <span className="scan-meta">
                {row.format} · {row.reads} {row.reads === 1 ? "frame" : "frames"} ·{" "}
                {row.gtin === null ? "not a valid product number" : "never three in a row"}
              </span>
            </li>
          ))}
        </ul>
      )}

      {rows.length > 0 && (
        <button className="button button-secondary" onClick={clear}>
          Clear lists
        </button>
      )}

      <p className="muted small">
        Product numbers are shown in their full 14-digit form, so a short UPC-E, a 12-digit UPC-A
        and a 13-digit EAN-13 of the same product appear as one entry. Ignored reads are camera
        misreads; the app discards them.
      </p>
    </main>
  );
}
