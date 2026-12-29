/**
 * Registers the service worker that keeps the app itself on the phone (see
 * `pwa/sw.js`). Only in a built app: in development there is no worker, so a
 * change to the code is never hidden behind a stored copy. A browser also
 * refuses a worker from a site whose certificate it does not trust, which is
 * the development server on a phone; nothing depends on the worker being there.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Without it the app works as before; it just needs a connection to open.
    });
  });
}
