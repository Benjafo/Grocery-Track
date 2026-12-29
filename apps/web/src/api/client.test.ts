import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { api, ApiError, isUnreachable } from "./client";
import { connection } from "./connection";

// The client decides one thing the rest of the offline work leans on: whether a
// failed request means "the server said no" or "the server was never reached".
// The first is final; the second is tried again.

const answer = z.object({ ok: z.boolean() });
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

/** Makes the next request get this, and returns what the client made of it. */
async function outcome(respond: (init: RequestInit) => Promise<Response>, timeoutMs?: number) {
  vi.stubGlobal("fetch", (_path: string, init: RequestInit) => respond(init));
  try {
    return await api.get("/api/anything", answer, { timeoutMs });
  } catch (error) {
    return error;
  }
}

beforeEach(() => connection.report(true));
afterEach(() => vi.unstubAllGlobals());

describe("an answer from the server", () => {
  it("is returned, and shows the server can be reached", async () => {
    connection.report(false);
    expect(await outcome(async () => json(200, { ok: true }))).toEqual({ ok: true });
    expect(connection.reachable).toBe(true);
  });

  it("is an error with the server's own words when it says no", async () => {
    connection.report(false);
    const error = await outcome(async () => json(409, { error: "Not confirmed yet." }));
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, message: "Not confirmed yet." });
    expect(isUnreachable(error)).toBe(false);
    // It answered, so it can be reached.
    expect(connection.reachable).toBe(true);
  });

  it("is an error of the server's when the server itself fails", async () => {
    const error = await outcome(async () => json(500, { error: "Something broke." }));
    expect(error).toMatchObject({ status: 500 });
    expect(isUnreachable(error)).toBe(false);
    expect(connection.reachable).toBe(true);
  });

  it("may be empty", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 204 }));
    await expect(api.delete("/api/anything")).resolves.toBeUndefined();
    expect(connection.reachable).toBe(true);
  });
});

describe("no answer from the server", () => {
  it("is what a failed request means", async () => {
    const error = await outcome(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(isUnreachable(error)).toBe(true);
    expect(connection.reachable).toBe(false);
  });

  it("is what a request that hangs past its limit means", async () => {
    const error = await outcome(
      (init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError")));
        }),
      20,
    );
    expect(isUnreachable(error)).toBe(true);
    expect(connection.reachable).toBe(false);
  });

  it("is what a connection that dies half-way through the answer means", async () => {
    const broken = json(200, { ok: true });
    vi.spyOn(broken, "json").mockRejectedValue(new TypeError("network error"));
    expect(isUnreachable(await outcome(async () => broken))).toBe(true);
    expect(connection.reachable).toBe(false);
  });

  it("is not what a whole answer that makes no sense means", async () => {
    const garbled = new Response("{oops", {
      status: 400,
      headers: { "content-type": "application/json" },
    });
    const error = await outcome(async () => garbled);
    expect(error).toMatchObject({
      status: 400,
      message: "Something went wrong. Please try again.",
    });
    expect(connection.reachable).toBe(true);
  });

  it("is what a gateway's answer means: the server behind it did not speak", async () => {
    for (const status of [502, 503, 504]) {
      connection.report(true);
      const error = await outcome(async () => json(status, { error: "Bad gateway" }));
      expect(isUnreachable(error)).toBe(true);
      expect(connection.reachable).toBe(false);
    }
  });

  it("is what a page from something in between means, whatever its status", async () => {
    const page = (status: number) =>
      new Response("<html>Sign in to shop wifi</html>", {
        status,
        headers: { "content-type": "text/html" },
      });
    for (const status of [200, 500]) {
      connection.report(true);
      expect(isUnreachable(await outcome(async () => page(status)))).toBe(true);
      expect(connection.reachable).toBe(false);
    }
  });
});
