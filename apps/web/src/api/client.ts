import { apiErrorSchema } from "@grocery-track/shared";
import type { z } from "zod";
import { connection } from "./connection";

/** A failed API call. `status` is 0 when the server could not be reached at all. */
export class ApiError extends Error {
  readonly status: number;
  /** Per-field problems from a 400 response, keyed by form field name. */
  readonly fields: Record<string, string>;

  constructor(status: number, message: string, fields: Record<string, string> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fields = fields;
  }
}

/** True when the request never got an answer from this app's server. */
export function isUnreachable(error: unknown): boolean {
  return error instanceof ApiError && error.status === 0;
}

export interface RequestOptions {
  /**
   * Give up after this long and treat the server as out of reach. For requests
   * made while shopping, where a weak signal leaves a request hanging rather
   * than failing. Left out, the browser's own limit applies.
   */
  timeoutMs?: number;
}

/**
 * Answers from something in front of the server (a proxy, a load balancer) when
 * the server itself did not answer. They mean the same as no answer.
 */
const NO_SERVER_BEHIND = new Set([502, 503, 504]);

/**
 * This app's server answers in JSON, or with nothing at all (204). A success or
 * a server error in any other form was written by something in between, so it
 * says nothing about what the server did with the request.
 */
function fromElsewhere(response: Response): boolean {
  if (NO_SERVER_BEHIND.has(response.status)) return true;
  if (response.status === 204 || (response.status >= 400 && response.status < 500)) return false;
  return !(response.headers.get("content-type") ?? "").includes("application/json");
}

async function request(
  method: string,
  path: string,
  body?: unknown,
  options: RequestOptions = {},
): Promise<unknown> {
  const unreachable = () => {
    connection.report(false);
    return new ApiError(0, "Could not reach the server. Check your connection and try again.");
  };

  const controller = options.timeoutMs === undefined ? null : new AbortController();
  const timer = controller ? setTimeout(() => controller.abort(), options.timeoutMs) : undefined;
  let response: Response;
  let payload: unknown;
  try {
    response = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller?.signal,
    });
    if (fromElsewhere(response)) throw unreachable();
    // Read inside the time limit too: a connection can die half-way through a
    // body, and that is no answer. A body that arrived whole but is not JSON is
    // an answer with nothing in it.
    payload =
      response.status === 204
        ? null
        : await response.json().catch((error: unknown) => {
            if (error instanceof SyntaxError) return null;
            throw error;
          });
  } catch (error) {
    throw error instanceof ApiError ? error : unreachable();
  } finally {
    clearTimeout(timer);
  }
  connection.report(true);

  if (!response.ok) {
    const parsed = apiErrorSchema.safeParse(payload);
    throw new ApiError(
      response.status,
      parsed.success ? parsed.data.error : "Something went wrong. Please try again.",
      parsed.success ? parsed.data.fields : undefined,
    );
  }
  return payload;
}

/** Typed calls to this app's own API. Responses are checked against the shared schemas. */
export const api = {
  async get<Schema extends z.ZodType>(
    path: string,
    schema: Schema,
    options?: RequestOptions,
  ): Promise<z.infer<Schema>> {
    return schema.parse(await request("GET", path, undefined, options));
  },
  async post<Schema extends z.ZodType>(
    path: string,
    body: unknown,
    schema: Schema,
    options?: RequestOptions,
  ): Promise<z.infer<Schema>> {
    return schema.parse(await request("POST", path, body, options));
  },
  async put<Schema extends z.ZodType>(
    path: string,
    body: unknown,
    schema: Schema,
    options?: RequestOptions,
  ): Promise<z.infer<Schema>> {
    return schema.parse(await request("PUT", path, body, options));
  },
  /** A POST whose response body is not needed. */
  async send(path: string, body?: unknown): Promise<void> {
    await request("POST", path, body);
  },
  async delete(path: string, options?: RequestOptions): Promise<void> {
    await request("DELETE", path, undefined, options);
  },
  /** Asks the server nothing in particular, to learn whether it can be reached. */
  async probe(): Promise<void> {
    await request("GET", "/api/health", undefined, { timeoutMs: 4000 });
  },
};

/** A readable message for any thrown value. */
export function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : "Something went wrong. Please try again.";
}
