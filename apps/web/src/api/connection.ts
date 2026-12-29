import { useSyncExternalStore } from "react";

// Whether the server can be reached, as far as this page knows. It is learned
// from the requests the app actually makes: `navigator.onLine` says only that the
// phone has some network, which is true of shop wifi that goes nowhere. Every
// request reports here, so the answer is as fresh as the last one.

// When the browser itself says there is no network, that much can be believed,
// so a page opened in airplane mode starts out knowing it.
let reachable = typeof navigator === "undefined" || navigator.onLine !== false;
const listeners = new Set<() => void>();

export const connection = {
  /** False once a request has failed to reach the server, until one gets through. */
  get reachable(): boolean {
    return reachable;
  },
  /** Called by the API client after every request. */
  report(next: boolean): void {
    if (next === reachable) return;
    reachable = next;
    for (const listener of [...listeners]) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** For components: re-renders when the connection is lost or comes back. */
export function useReachable(): boolean {
  return useSyncExternalStore(
    connection.subscribe,
    () => reachable,
    () => true,
  );
}

/** How often to ask again while the server cannot be reached. */
export const PROBE_MS = 5000;

/**
 * Keeps the answer fresh while nothing else is asking. When the phone says it
 * has lost its network the state changes at once; while the server is out of
 * reach it is asked again every few seconds, and as soon as the phone says the
 * network is back. `probe` is any cheap request through the API client, which
 * does the reporting. Returns a function that stops the watch.
 */
export function watchConnection(probe: () => Promise<unknown>): () => void {
  const ask = () => void probe().catch(() => undefined);
  const lost = () => connection.report(false);
  window.addEventListener("offline", lost);
  window.addEventListener("online", ask);

  let timer: number | undefined;
  const pace = () => {
    window.clearInterval(timer);
    timer = reachable ? undefined : window.setInterval(ask, PROBE_MS);
  };
  const unsubscribe = connection.subscribe(pace);
  pace();

  return () => {
    window.removeEventListener("offline", lost);
    window.removeEventListener("online", ask);
    window.clearInterval(timer);
    unsubscribe();
  };
}
