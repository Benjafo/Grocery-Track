import { useEffect, useRef, useState } from "react";
import {
  createScanFilter,
  createScanner,
  prepareScanner,
  ScannerError,
  type Scanner,
} from "../scanner";

interface ScanViewProps {
  /** Called once per barcode held up to the camera, with its 14-digit product number. */
  onScan: (gtin: string) => void;
  /** While true (a panel is open), barcodes in view are noticed but not reported. */
  paused: boolean;
}

/**
 * The camera on the shopping screen. It opens only when asked, since a phone asks
 * permission and the camera uses battery, and closes when the screen is left.
 * Decoding goes through the Scanner interface, and nothing is reported until the
 * scan filter has seen the same number several times.
 */
export function ScanView({ onScan, paused }: ScanViewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const scannerRef = useRef<Scanner | null>(null);
  // The camera callback outlives a render, so it reads these through refs.
  const onScanRef = useRef(onScan);
  const pausedRef = useRef(paused);
  useEffect(() => {
    onScanRef.current = onScan;
    pausedRef.current = paused;
  }, [onScan, paused]);

  const [status, setStatus] = useState<"idle" | "starting" | "running">("idle");
  const [error, setError] = useState<string | null>(null);

  function stop() {
    scannerRef.current?.stop();
    scannerRef.current = null;
    setStatus("idle");
  }

  // Release the camera when the screen is left mid-scan.
  useEffect(() => () => scannerRef.current?.stop(), []);

  // The decoder is fetched as the screen opens, not when the camera does: a
  // shop is where the signal goes, and scanning must not depend on it.
  useEffect(() => void prepareScanner(), []);

  async function start() {
    const video = videoRef.current;
    if (!video) return;
    setError(null);
    setStatus("starting");
    const filter = createScanFilter();
    try {
      const scanner = await createScanner();
      scannerRef.current = scanner;
      await scanner.start(
        video,
        (result) => {
          // Fed to the filter even while paused, so a barcode still in view when
          // a panel closes counts as the one already handled, not a new scan.
          const outcome = filter(result, performance.now());
          if (outcome.kind !== "accepted" || pausedRef.current) return;
          navigator.vibrate?.(40);
          onScanRef.current(outcome.gtin);
        },
        (scanError) => {
          setError(scanError.message);
          stop();
        },
      );
      setStatus("running");
    } catch (startError) {
      setError(
        startError instanceof ScannerError
          ? startError.message
          : "Something went wrong starting the camera.",
      );
      stop();
    }
  }

  return (
    <div className="scan">
      <div className="viewfinder" hidden={status === "idle"}>
        <video ref={videoRef} playsInline muted aria-label="Camera preview" />
        {status === "running" && <div className="viewfinder-guide" aria-hidden="true" />}
        {status === "starting" && <div className="viewfinder-idle">Opening the camera…</div>}
      </div>
      {error && (
        <p className="status status-unreachable" role="alert">
          {error} You can still add things without scanning.
        </p>
      )}
      {status === "idle" ? (
        <button type="button" className="button button-wide" onClick={() => void start()}>
          Scan a barcode
        </button>
      ) : (
        <button
          type="button"
          className="button button-secondary button-wide"
          onClick={stop}
          disabled={status === "starting"}
        >
          Close the camera
        </button>
      )}
    </div>
  );
}
