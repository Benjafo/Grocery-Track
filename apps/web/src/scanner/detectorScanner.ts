import type { Detector } from "./detectors";
import { ScannerError, type EngineId, type ScanResult, type Scanner } from "./types";

/** Consecutive failed frames tolerated before the scanner reports that the engine is broken. */
const MAX_CONSECUTIVE_FAILURES = 20;

function cameraError(cause: unknown): ScannerError {
  const name = cause instanceof DOMException ? cause.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return new ScannerError("permission-denied", "Camera permission was denied.", { cause });
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return new ScannerError("no-camera", "No camera was found on this device.", { cause });
  }
  return new ScannerError("no-camera", "The camera could not be opened.", { cause });
}

/**
 * A Scanner that owns the camera stream and polls a Detector with video frames.
 * Both engines use this class; they differ only in the Detector they pass in.
 */
export class DetectorScanner implements Scanner {
  readonly engine: EngineId;
  private readonly detector: Detector;
  private readonly intervalMs: number;
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;

  constructor(engine: EngineId, detector: Detector, intervalMs = 80) {
    this.engine = engine;
    this.detector = detector;
    this.intervalMs = intervalMs;
  }

  async start(
    video: HTMLVideoElement,
    onResult: (result: ScanResult) => void,
    onError?: (error: ScannerError) => void,
  ): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new ScannerError(
        "insecure-context",
        "The camera is only available over HTTPS. Open this page with https://.",
      );
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        // The rear camera, at a resolution high enough to resolve narrow barcode bars.
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
    } catch (cause) {
      throw cameraError(cause);
    }

    this.stream = stream;
    this.video = video;
    video.srcObject = stream;
    try {
      await video.play();
    } catch (cause) {
      this.stop();
      throw cameraError(cause);
    }

    this.running = true;
    let failures = 0;

    const tick = async () => {
      if (!this.running) return;
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        try {
          const found = await this.detector.detect(video);
          if (!this.running) return;
          failures = 0;
          for (const barcode of found) {
            onResult({ value: barcode.rawValue, format: barcode.format, engine: this.engine });
          }
        } catch (cause) {
          // One bad frame is normal while the camera warms up. A long run of them is not.
          failures += 1;
          if (failures >= MAX_CONSECUTIVE_FAILURES) {
            this.stop();
            onError?.(
              new ScannerError("engine-failed", "The barcode decoder stopped working.", { cause }),
            );
            return;
          }
        }
      }
      this.timer = setTimeout(tick, this.intervalMs);
    };
    void tick();
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    if (this.video) {
      this.video.srcObject = null;
      this.video = null;
    }
  }
}
