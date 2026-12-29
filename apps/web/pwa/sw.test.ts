import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { serviceWorkerSource } from "./plugin";

// The worker is run here as the browser would run it, against stand-ins for the
// browser's cache and network. What matters most is what it must never do:
// answer for, or keep, anything from the API.

const template = readFileSync(fileURLToPath(new URL("./sw.js", import.meta.url)), "utf8");
const ORIGIN = "https://shop.example";
const FILES = ["/assets/app-abc.js", "/assets/reader-def.wasm", "/index.html"];

type Handler = (event: {
  request?: FakeRequest;
  waitUntil: (work: Promise<unknown>) => void;
  respondWith: (response: Promise<unknown>) => void;
}) => void;

class FakeRequest {
  method: string;
  mode: string;
  cache?: string;
  constructor(
    public url: string,
    init: { method?: string; mode?: string; cache?: string } = {},
  ) {
    this.url = url.startsWith("/") ? ORIGIN + url : url;
    this.method = init.method ?? "GET";
    this.mode = init.mode ?? "cors";
    this.cache = init.cache;
  }
}

function worker(version: string, stored: Record<string, Map<string, string>> = {}) {
  const handlers: Record<string, Handler> = {};
  const fetched: string[] = [];
  let claimed = false;
  const path = (key: string | FakeRequest) =>
    new URL(typeof key === "string" ? key : key.url, ORIGIN).pathname;
  const caches = {
    open: async (name: string) => {
      const cache = (stored[name] ??= new Map());
      return {
        addAll: async (requests: FakeRequest[]) => {
          for (const request of requests) {
            expect(request.cache).toBe("reload");
            cache.set(path(request), `${version}:${path(request)}`);
          }
        },
        match: async (key: string | FakeRequest) => cache.get(path(key)),
      };
    },
    keys: async () => Object.keys(stored),
    delete: async (name: string) => delete stored[name],
  };
  const self = {
    location: { origin: ORIGIN },
    clients: { claim: async () => void (claimed = true) },
    addEventListener: (type: string, handler: Handler) => void (handlers[type] = handler),
  };
  const fetch = async (request: FakeRequest) => {
    fetched.push(path(request));
    return `network:${path(request)}`;
  };
  new Function(
    "self",
    "caches",
    "fetch",
    "Request",
    "URL",
    serviceWorkerSource(template, FILES, version),
  )(self, caches, fetch, FakeRequest, URL);

  /** Runs a lifecycle event to its end. */
  async function run(type: "install" | "activate") {
    const work: Promise<unknown>[] = [];
    handlers[type]!({ waitUntil: (job) => void work.push(job), respondWith: () => undefined });
    await Promise.all(work);
  }
  /** What the worker answers for a request: its response, or "untouched". */
  async function answer(url: string, init?: { method?: string; mode?: string }) {
    let response: Promise<unknown> | undefined;
    handlers.fetch!({
      request: new FakeRequest(url, init),
      waitUntil: () => undefined,
      respondWith: (given) => void (response = given),
    });
    return response === undefined ? "untouched" : await response;
  }
  return { run, answer, stored, fetched, claimed: () => claimed };
}

describe("the service worker", () => {
  it("keeps every file of the app when it is installed, under its own version", async () => {
    const sw = worker("v1");
    await sw.run("install");
    expect(Object.keys(sw.stored)).toEqual(["grocery-track-shell-v1"]);
    expect([...sw.stored["grocery-track-shell-v1"]!.keys()]).toEqual(FILES);
  });

  it("answers for the app's files from what it kept, with no request made", async () => {
    const sw = worker("v1");
    await sw.run("install");
    expect(await sw.answer("/assets/app-abc.js")).toBe("v1:/assets/app-abc.js");
    expect(await sw.answer("/assets/reader-def.wasm")).toBe("v1:/assets/reader-def.wasm");
    expect(sw.fetched).toEqual([]);
  });

  it("answers every screen's address with the one page", async () => {
    const sw = worker("v1");
    await sw.run("install");
    for (const screen of ["/", "/pantry", "/periods/abc/shop", "/periods/abc/shop?x=1"]) {
      expect(await sw.answer(screen, { mode: "navigate" })).toBe("v1:/index.html");
    }
    expect(sw.fetched).toEqual([]);
  });

  it("never answers for the API, and never keeps anything from it", async () => {
    const sw = worker("v1");
    await sw.run("install");
    for (const url of [
      "/api/me",
      "/api/periods/abc/trip",
      "/api",
      "/api/products/00012345678905",
    ]) {
      expect(await sw.answer(url)).toBe("untouched");
      // Not even when the address bar is pointed at it.
      expect(await sw.answer(url, { mode: "navigate" })).toBe("untouched");
    }
    expect(await sw.answer("/api/periods/abc/cart", { method: "POST" })).toBe("untouched");
    expect([...sw.stored["grocery-track-shell-v1"]!.keys()]).toEqual(FILES);
  });

  it("leaves alone what is not part of the app: other sites, other files, anything but GET", async () => {
    const sw = worker("v1");
    await sw.run("install");
    expect(await sw.answer("https://world.openfoodfacts.org/x.jpg")).toBe("untouched");
    expect(await sw.answer("/src/main.tsx")).toBe("untouched");
    expect(await sw.answer("/sw.js")).toBe("untouched");
    expect(await sw.answer("/assets/app-abc.js", { method: "POST" })).toBe("untouched");
    expect([...sw.stored["grocery-track-shell-v1"]!.keys()]).toEqual(FILES);
  });

  it("asks the server when a file it should have is missing from what it kept", async () => {
    const sw = worker("v1");
    expect(await sw.answer("/assets/app-abc.js")).toBe("network:/assets/app-abc.js");
  });

  it("clears older versions of itself when it takes over, and nothing else", async () => {
    const stored = {
      "grocery-track-shell-v1": new Map([["/index.html", "old"]]),
      "someone-elses-cache": new Map([["/x", "theirs"]]),
    };
    const sw = worker("v2", stored);
    await sw.run("install");
    // Installed beside the old one: the old app is still being served.
    expect(Object.keys(stored).sort()).toEqual([
      "grocery-track-shell-v1",
      "grocery-track-shell-v2",
      "someone-elses-cache",
    ]);
    await sw.run("activate");
    expect(Object.keys(stored).sort()).toEqual(["grocery-track-shell-v2", "someone-elses-cache"]);
    expect(sw.claimed()).toBe(true);
  });

  it("does not push itself in front of a running app", () => {
    // A new version waits until the old app is closed (no skipWaiting), so the
    // code never changes under someone in the middle of a shop.
    expect(template).not.toMatch(/skipWaiting\s*\(/);
  });
});

describe("filling in the worker", () => {
  it("writes the version and the files into the template", () => {
    const source = serviceWorkerSource(template, FILES, "v9");
    expect(source).toContain('const VERSION = "v9";');
    expect(source).toContain(`const FILES = ${JSON.stringify(FILES)};`);
  });

  it("refuses a template whose placeholders have gone", () => {
    expect(() => serviceWorkerSource("const VERSION = 1;", FILES, "v9")).toThrow();
    expect(() => serviceWorkerSource('const V = "__VERSION__";', FILES, "v9")).toThrow();
  });
});
