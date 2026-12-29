import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

// The one place the server fetches an address a user typed (rule 6 in CLAUDE.md).
//
// A public app that fetches user-supplied URLs can be pointed at its own network:
// the database, the cloud provider's metadata service, an admin panel on the
// host. So this fetcher only ever connects to public internet addresses:
//
// - https only, default port only, no user:password@ in the address;
// - the host name is resolved here, EVERY address it resolves to must be public,
//   and the connection is then made to exactly the address that was checked (so a
//   DNS answer cannot change between the check and the connection);
// - redirects are followed by hand, each hop checked the same way;
// - one deadline covers the whole exchange, and the body is cut off at a size
//   limit counted after decompression.

export type FetchFailure =
  /** Not a usable address: unparseable, not https, a port, or credentials. */
  | "bad_address"
  /** The host is, or resolves to, a private, loopback or otherwise non-public address. */
  | "blocked_address"
  /** The host name did not resolve. */
  | "dns"
  | "too_many_redirects"
  | "timeout"
  | "too_large"
  /** The site answered with something other than 200. */
  | "http_status"
  | "not_html"
  | "network";

export class GuardedFetchError extends Error {
  constructor(
    readonly reason: FetchFailure,
    detail: string,
  ) {
    super(`${reason}: ${detail}`);
    this.name = "GuardedFetchError";
  }
}

export interface FetchedPage {
  /** The address the content finally came from, after redirects. */
  url: string;
  html: string;
}

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

/** Resolves a host name to every address it has. Rejects if it has none. */
export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

export interface TransportResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Readable;
}

/**
 * Makes one GET request to `url`, connecting to `address` and nowhere else.
 * Must not follow redirects.
 */
export type Transport = (
  url: URL,
  address: ResolvedAddress,
  headers: Record<string, string>,
  signal: AbortSignal,
) => Promise<TransportResponse>;

export interface GuardedFetchOptions {
  resolve?: Resolver;
  transport?: Transport;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  userAgent?: string;
}

export type GuardedFetch = (url: string) => Promise<FetchedPage>;

// Everything that is not the public internet. IPv4 ranges are listed; for IPv6
// only global unicast (2000::/3) is allowed at all, minus the special ranges in it.
const blockedV4 = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, including cloud metadata services
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relay
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, and broadcast
] as const) {
  blockedV4.addSubnet(network, prefix, "ipv4");
}

const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const blockedV6 = new BlockList();
for (const [network, prefix] of [
  ["2001::", 23], // protocol assignments, including Teredo tunnels
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4: wraps an IPv4 address, possibly a private one
  ["3fff::", 20], // documentation
] as const) {
  blockedV6.addSubnet(network, prefix, "ipv6");
}

/** True only for an address on the public internet. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blockedV4.check(address, "ipv4");
  if (family === 6) return globalV6.check(address, "ipv6") && !blockedV6.check(address, "ipv6");
  return false;
}

const systemResolver: Resolver = async (hostname) => {
  const found = await dnsLookup(hostname, { all: true, verbatim: true });
  return found.map(({ address, family }) => ({ address, family: family === 6 ? 6 : 4 }));
};

const httpsTransport: Transport = (url, address, headers, signal) =>
  new Promise((resolve, reject) => {
    const request = httpsRequest(
      url,
      {
        method: "GET",
        headers,
        signal,
        // No connection reuse: each request gets the address checked for it.
        agent: false,
        // Connect to the address that was checked, whatever DNS says by now. The
        // host name is still used for the TLS certificate and the Host header.
        lookup: (_hostname, options, callback) => {
          if (typeof options === "object" && options.all) {
            callback(null, [{ address: address.address, family: address.family }]);
          } else {
            callback(null, address.address, address.family);
          }
        },
      },
      (response) => {
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body: response });
      },
    );
    request.on("error", reject);
    request.end();
  });

function headerValue(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** Checks the address itself, before any network use. */
function checkedUrl(text: string): URL {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new GuardedFetchError("bad_address", "not a URL");
  }
  if (url.protocol !== "https:") throw new GuardedFetchError("bad_address", "not https");
  if (url.port !== "") throw new GuardedFetchError("bad_address", "explicit port");
  if (url.username !== "" || url.password !== "") {
    throw new GuardedFetchError("bad_address", "credentials in address");
  }
  return url;
}

async function publicAddressOf(url: URL, resolve: Resolver): Promise<ResolvedAddress> {
  // An IPv6 literal is bracketed in a URL. The URL parser has already turned
  // forms such as 2130706433 or 0x7f.1 into dotted IPv4.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const literal = isIP(host);
  let addresses: ResolvedAddress[];
  if (literal !== 0) {
    addresses = [{ address: host, family: literal === 6 ? 6 : 4 }];
  } else {
    try {
      addresses = await resolve(host);
    } catch {
      throw new GuardedFetchError("dns", "host name did not resolve");
    }
  }
  const first = addresses[0];
  if (!first) throw new GuardedFetchError("dns", "host name has no address");
  // All of them, not just the one used: a name that answers with one public and
  // one private address is not a site to trust.
  if (!addresses.every(({ address }) => isPublicAddress(address))) {
    throw new GuardedFetchError("blocked_address", "not a public internet address");
  }
  return first;
}

function decompressed(response: TransportResponse): Readable {
  const encoding = headerValue(response.headers["content-encoding"]).trim().toLowerCase();
  if (encoding === "" || encoding === "identity") return response.body;
  const decoder =
    encoding === "gzip" || encoding === "x-gzip"
      ? createGunzip()
      : encoding === "br"
        ? createBrotliDecompress()
        : encoding === "deflate"
          ? createInflate()
          : null;
  if (!decoder) throw new GuardedFetchError("network", "unsupported content encoding");
  response.body.on("error", (error) => decoder.destroy(error));
  return response.body.pipe(decoder);
}

/** Rejects when the deadline passes, even if the transport never notices it. */
function beforeDeadline<T>(work: Promise<T>, deadline: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error("deadline passed"));
    if (deadline.aborted) return onAbort();
    deadline.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => deadline.removeEventListener("abort", onAbort));
  });
}

async function readText(
  response: TransportResponse,
  maxBytes: number,
  deadline: AbortSignal,
): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  const stream = decompressed(response);
  // A site that sends a few bytes and then stalls must not hold the request open.
  const onAbort = () => stream.destroy(new Error("deadline passed"));
  deadline.addEventListener("abort", onAbort, { once: true });
  try {
    deadline.throwIfAborted();
    for await (const chunk of stream) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      size += buffer.length;
      if (size > maxBytes) throw new GuardedFetchError("too_large", `more than ${maxBytes} bytes`);
      chunks.push(buffer);
    }
  } finally {
    deadline.removeEventListener("abort", onAbort);
    stream.destroy();
    response.body.destroy();
  }

  const charset = /charset\s*=\s*"?([\w-]+)/i.exec(headerValue(response.headers["content-type"]));
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset?.[1] ?? "utf-8");
  } catch {
    decoder = new TextDecoder("utf-8");
  }
  return decoder.decode(Buffer.concat(chunks));
}

/**
 * Builds the fetcher. The defaults are the production behaviour; tests pass a
 * fake resolver and transport.
 */
export function createGuardedFetch(options: GuardedFetchOptions = {}): GuardedFetch {
  const resolve = options.resolve ?? systemResolver;
  const transport = options.transport ?? httpsTransport;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
  const maxRedirects = options.maxRedirects ?? 5;
  const headers = {
    "User-Agent": options.userAgent ?? "GroceryTrack/0.1 (recipe import)",
    Accept: "text/html,application/xhtml+xml",
    "Accept-Language": "en",
    "Accept-Encoding": "gzip, br",
  };

  return async function guardedFetch(address) {
    const deadline = AbortSignal.timeout(timeoutMs);
    let url = checkedUrl(address);

    try {
      for (let hop = 0; ; hop++) {
        const target = await publicAddressOf(url, resolve);
        deadline.throwIfAborted();
        const response = await beforeDeadline(transport(url, target, headers, deadline), deadline);

        if (response.status >= 300 && response.status < 400) {
          response.body.destroy();
          if (hop >= maxRedirects) {
            throw new GuardedFetchError("too_many_redirects", `more than ${maxRedirects}`);
          }
          const location = headerValue(response.headers.location);
          if (location === "") throw new GuardedFetchError("network", "redirect with no location");
          let next: string;
          try {
            next = new URL(location, url).href;
          } catch {
            throw new GuardedFetchError("network", "redirect to an unreadable address");
          }
          // The next hop is checked exactly like the first: https, port, address.
          url = checkedUrl(next);
          continue;
        }

        if (response.status !== 200) {
          response.body.destroy();
          throw new GuardedFetchError("http_status", `status ${response.status}`);
        }
        const type = headerValue(response.headers["content-type"]).toLowerCase();
        if (!type.includes("html")) {
          response.body.destroy();
          throw new GuardedFetchError("not_html", `content type ${type || "missing"}`);
        }
        url.hash = "";
        return { url: url.href, html: await readText(response, maxBytes, deadline) };
      }
    } catch (error) {
      if (error instanceof GuardedFetchError) throw error;
      if (deadline.aborted) throw new GuardedFetchError("timeout", `no answer in ${timeoutMs} ms`);
      throw new GuardedFetchError("network", error instanceof Error ? error.message : "failed");
    }
  };
}
