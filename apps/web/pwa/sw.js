// The service worker: keeps the app itself (the page, its scripts, styles, fonts
// and the barcode reader) on the phone, so the app opens with no connection.
//
// It keeps nothing else. A request to /api is never answered from here and never
// stored: what a household has is fetched fresh, or comes from what the page
// itself has kept (see src/offline). So nothing private is ever in this cache,
// and signing out has nothing here to clear.
//
// A new version is fetched in the background and takes over only once every
// window of the old one is closed, so the app never changes under someone in the
// middle of a shop.
//
// The two values below are filled in by the build (pwa/plugin.ts): the files
// that make up the app, and a name that changes whenever any of them does.

const VERSION = "__VERSION__";
const FILES = ["__FILES__"];

const PREFIX = "grocery-track-shell-";
const CACHE = PREFIX + VERSION;
const SHELL = "/index.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // "reload": from the server, not from whatever the browser happens to hold.
      .then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: "reload" })))),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith(PREFIX) && name !== CACHE)
            .map((name) => caches.delete(name)),
        ),
      )
      // The first time, start serving the page that registered this worker.
      .then(() => self.clients.claim()),
  );
});

const kept = (path) => caches.open(CACHE).then((cache) => cache.match(path));

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // The API is the server's business, always.
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return;

  // Every screen is the one page; which screen is worked out in the page.
  const path = request.mode === "navigate" ? SHELL : url.pathname;
  if (!FILES.includes(path)) return;
  event.respondWith(kept(path).then((response) => response ?? fetch(request)));
});
