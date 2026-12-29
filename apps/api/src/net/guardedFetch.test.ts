import { Readable } from "node:stream";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  createGuardedFetch,
  GuardedFetchError,
  isPublicAddress,
  type FetchFailure,
  type ResolvedAddress,
  type Transport,
  type TransportResponse,
} from "./guardedFetch";

const PUBLIC: ResolvedAddress = { address: "93.184.216.34", family: 4 };

function page(
  body: string | Buffer = "<html>ok</html>",
  headers: Record<string, string> = {},
  status = 200,
): TransportResponse {
  return {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
    body: Readable.from([Buffer.isBuffer(body) ? body : Buffer.from(body)]),
  };
}

const redirect = (location: string, status = 302): TransportResponse => ({
  status,
  headers: { location },
  body: Readable.from([]),
});

/** A fetcher over fake DNS and a fake network, recording every connection made. */
function setup(
  dns: Record<string, string[]>,
  respond: (url: URL, hop: number) => TransportResponse | Promise<TransportResponse>,
  options: { timeoutMs?: number; maxBytes?: number } = {},
) {
  const connections: { url: string; address: string }[] = [];
  const transport: Transport = async (url, address, _headers, signal) => {
    connections.push({ url: url.href, address: address.address });
    signal.throwIfAborted();
    return respond(url, connections.length - 1);
  };
  const fetchPage = createGuardedFetch({
    transport,
    resolve: async (hostname) => {
      const found = dns[hostname];
      if (!found) throw new Error("ENOTFOUND");
      return found.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
    },
    ...options,
  });
  return { fetchPage, connections };
}

async function failure(promise: Promise<unknown>): Promise<FetchFailure | "resolved"> {
  try {
    await promise;
    return "resolved";
  } catch (error) {
    if (error instanceof GuardedFetchError) return error.reason;
    throw error;
  }
}

describe("isPublicAddress", () => {
  it.each([
    "93.184.216.34",
    "8.8.8.8",
    "172.15.255.255",
    "172.32.0.1",
    "100.63.255.255",
    "2606:4700:4700::1111",
    "2a00:1450:4001:81b::200e",
  ])("allows %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    ["127.0.0.1", "loopback"],
    ["127.255.255.254", "loopback"],
    ["10.0.0.5", "private"],
    ["172.16.0.1", "private"],
    ["172.31.255.255", "private"],
    ["192.168.1.1", "private"],
    ["169.254.169.254", "cloud metadata service"],
    ["100.64.0.1", "carrier-grade NAT"],
    ["0.0.0.0", "unspecified"],
    ["224.0.0.1", "multicast"],
    ["255.255.255.255", "broadcast"],
    ["192.0.2.1", "documentation"],
    ["::1", "IPv6 loopback"],
    ["::", "IPv6 unspecified"],
    ["fe80::1", "IPv6 link-local"],
    ["fc00::1", "IPv6 unique local"],
    ["fd12:3456:789a::1", "IPv6 unique local"],
    ["ff02::1", "IPv6 multicast"],
    ["::ffff:127.0.0.1", "IPv4 loopback written as IPv6"],
    ["::ffff:10.0.0.1", "private IPv4 written as IPv6"],
    ["64:ff9b::7f00:1", "NAT64 of loopback"],
    ["2002:7f00:1::", "6to4 of loopback"],
    ["2001:db8::1", "IPv6 documentation"],
    ["2001::1", "Teredo"],
    ["not-an-address", "not an address"],
    ["", "empty"],
  ])("blocks %s (%s)", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe("guarded fetch: what it will connect to", () => {
  it("fetches a public https page, connecting to the address it checked", async () => {
    const { fetchPage, connections } = setup({ "recipes.example": [PUBLIC.address] }, () =>
      page("<html>soup</html>"),
    );

    await expect(fetchPage("https://recipes.example/soup#method")).resolves.toEqual({
      url: "https://recipes.example/soup",
      html: "<html>soup</html>",
    });
    expect(connections).toEqual([
      { url: "https://recipes.example/soup#method", address: PUBLIC.address },
    ]);
  });

  it.each([
    ["http://recipes.example/soup", "plain http"],
    ["ftp://recipes.example/soup", "another scheme"],
    ["file:///etc/passwd", "a local file"],
    ["https://recipes.example:8443/soup", "a port"],
    ["https://recipes.example:22/", "a port"],
    ["https://user:secret@recipes.example/", "credentials"],
    ["recipes.example/soup", "no scheme"],
    ["", "nothing"],
  ])("refuses %s (%s) without touching the network", async (address) => {
    const { fetchPage, connections } = setup({ "recipes.example": [PUBLIC.address] }, () => page());

    expect(await failure(fetchPage(address))).toBe("bad_address");
    expect(connections).toEqual([]);
  });

  it.each([
    "https://127.0.0.1/",
    "https://localhost/",
    "https://10.0.0.5/admin",
    "https://192.168.1.1/",
    "https://169.254.169.254/latest/meta-data/",
    "https://[::1]/",
    "https://[fd00::1]/",
    "https://[::ffff:127.0.0.1]/",
    // Other spellings of 127.0.0.1 that the URL parser normalises.
    "https://2130706433/",
    "https://0x7f.0.0.1/",
    "https://127.1/",
    "https://0177.0.0.1/",
    "https://0/",
  ])("refuses %s without connecting", async (address) => {
    const { fetchPage, connections } = setup({ localhost: ["127.0.0.1"] }, () => page());

    expect(await failure(fetchPage(address))).toBe("blocked_address");
    expect(connections).toEqual([]);
  });

  it("refuses a public-looking name that resolves to a private address", async () => {
    const { fetchPage, connections } = setup(
      { "db.internal.example": ["10.0.0.7"], db: ["172.19.0.2"] },
      () => page(),
    );

    expect(await failure(fetchPage("https://db.internal.example/"))).toBe("blocked_address");
    expect(await failure(fetchPage("https://db/"))).toBe("blocked_address");
    expect(connections).toEqual([]);
  });

  it("refuses a name with any private address among several", async () => {
    const { fetchPage, connections } = setup(
      { "mixed.example": [PUBLIC.address, "127.0.0.1"], "mixed6.example": [PUBLIC.address, "::1"] },
      () => page(),
    );

    expect(await failure(fetchPage("https://mixed.example/"))).toBe("blocked_address");
    expect(await failure(fetchPage("https://mixed6.example/"))).toBe("blocked_address");
    expect(connections).toEqual([]);
  });

  it("reports a name that does not resolve", async () => {
    const { fetchPage } = setup({}, () => page());
    expect(await failure(fetchPage("https://nowhere.example/"))).toBe("dns");
  });
});

describe("guarded fetch: redirects", () => {
  it("follows a redirect, checking the new host", async () => {
    const { fetchPage, connections } = setup(
      { "short.example": ["93.184.216.34"], "recipes.example": ["93.184.216.35"] },
      (url) =>
        url.hostname === "short.example" ? redirect("https://recipes.example/soup") : page("soup"),
    );

    await expect(fetchPage("https://short.example/x")).resolves.toEqual({
      url: "https://recipes.example/soup",
      html: "soup",
    });
    expect(connections.map((connection) => connection.address)).toEqual([
      "93.184.216.34",
      "93.184.216.35",
    ]);
  });

  it("follows a relative redirect on the same host", async () => {
    const { fetchPage } = setup({ "recipes.example": [PUBLIC.address] }, (url) =>
      url.pathname === "/old" ? redirect("/new?x=1", 301) : page("new page"),
    );

    await expect(fetchPage("https://recipes.example/old")).resolves.toMatchObject({
      url: "https://recipes.example/new?x=1",
    });
  });

  it.each([
    ["https://127.0.0.1/", "blocked_address"],
    ["https://169.254.169.254/latest/meta-data/", "blocked_address"],
    ["https://internal.example/", "blocked_address"],
    ["http://recipes.example/soup", "bad_address"],
    ["https://recipes.example:8080/", "bad_address"],
    ["file:///etc/passwd", "bad_address"],
  ])("refuses a redirect to %s", async (location, reason) => {
    const { fetchPage, connections } = setup(
      { "recipes.example": [PUBLIC.address], "internal.example": ["192.168.0.10"] },
      (_url, hop) => (hop === 0 ? redirect(location) : page("should never be fetched")),
    );

    expect(await failure(fetchPage("https://recipes.example/start"))).toBe(reason);
    expect(connections).toHaveLength(1);
  });

  it("gives up after five redirects", async () => {
    const { fetchPage, connections } = setup({ "recipes.example": [PUBLIC.address] }, (_url, hop) =>
      redirect(`/hop-${hop + 1}`),
    );

    expect(await failure(fetchPage("https://recipes.example/hop-0"))).toBe("too_many_redirects");
    expect(connections).toHaveLength(6);
  });
});

describe("guarded fetch: limits on the response", () => {
  it("stops reading at the size limit", async () => {
    const { fetchPage } = setup(
      { "recipes.example": [PUBLIC.address] },
      () => page("x".repeat(5000)),
      { maxBytes: 1000 },
    );
    expect(await failure(fetchPage("https://recipes.example/"))).toBe("too_large");
  });

  it("counts the size after decompression, so a small download cannot expand past it", async () => {
    const bomb = gzipSync(Buffer.alloc(200_000, "a"));
    expect(bomb.length).toBeLessThan(1000);
    const { fetchPage } = setup(
      { "recipes.example": [PUBLIC.address] },
      () => page(bomb, { "content-encoding": "gzip" }),
      { maxBytes: 10_000 },
    );
    expect(await failure(fetchPage("https://recipes.example/"))).toBe("too_large");
  });

  it("reads gzip and brotli responses", async () => {
    const { fetchPage } = setup({ "recipes.example": [PUBLIC.address] }, (url) =>
      url.pathname === "/gzip"
        ? page(gzipSync("<p>gzip</p>"), { "content-encoding": "gzip" })
        : page(brotliCompressSync("<p>brotli</p>"), { "content-encoding": "br" }),
    );

    expect((await fetchPage("https://recipes.example/gzip")).html).toBe("<p>gzip</p>");
    expect((await fetchPage("https://recipes.example/br")).html).toBe("<p>brotli</p>");
  });

  it("decodes the character set the page declares", async () => {
    const { fetchPage } = setup({ "recipes.example": [PUBLIC.address] }, () =>
      page(Buffer.from([0x63, 0x72, 0xe8, 0x6d, 0x65]), {
        "content-type": "text/html; charset=iso-8859-1",
      }),
    );
    expect((await fetchPage("https://recipes.example/")).html).toBe("crème");
  });

  it("gives up when the site takes too long", async () => {
    const { fetchPage } = setup(
      { "recipes.example": [PUBLIC.address] },
      () => new Promise((resolve) => setTimeout(() => resolve(page()), 500)),
      { timeoutMs: 40 },
    );
    expect(await failure(fetchPage("https://recipes.example/"))).toBe("timeout");
  });

  it("gives up when the body stalls part-way", async () => {
    const { fetchPage } = setup(
      { "recipes.example": [PUBLIC.address] },
      () => ({
        status: 200,
        headers: { "content-type": "text/html" },
        body: Readable.from(
          (async function* () {
            yield Buffer.from("<html>");
            await new Promise((resolve) => setTimeout(resolve, 500));
            yield Buffer.from("</html>");
          })(),
        ),
      }),
      { timeoutMs: 40 },
    );
    expect(await failure(fetchPage("https://recipes.example/"))).toBe("timeout");
  });

  it.each([404, 403, 500, 204])("reports a %i answer", async (status) => {
    const { fetchPage } = setup({ "recipes.example": [PUBLIC.address] }, () =>
      page("no", {}, status),
    );
    expect(await failure(fetchPage("https://recipes.example/"))).toBe("http_status");
  });

  it("refuses anything that is not a web page", async () => {
    const { fetchPage } = setup({ "recipes.example": [PUBLIC.address] }, () =>
      page("%PDF-1.7", { "content-type": "application/pdf" }),
    );
    expect(await failure(fetchPage("https://recipes.example/menu.pdf"))).toBe("not_html");
  });
});
