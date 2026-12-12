import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import {
  MAX_UPLOAD_BYTES,
  PhotoError,
  assertPublicHttpsUrl,
  isPrivateAddress,
  safeFetch,
  storePhotoFromUrl,
  storeUploadedPhoto,
} from "@/lib/shelf/photos";
import { blobStore } from "../../support/fake-blob";

const dns = vi.hoisted(() => ({ table: new Map<string, string[]>() }));
vi.mock("node:dns/promises", () => ({
  lookup: async (host: string) => (dns.table.get(host) ?? ["93.184.216.34"]).map((address) => ({ address, family: address.includes(":") ? 6 : 4 })),
}));
vi.mock("@vercel/blob", async () => (await import("../../support/fake-blob")).blobModule);

beforeEach(() => {
  dns.table.clear();
  blobStore.reset();
});

describe("isPrivateAddress", () => {
  it.each([
    "0.0.0.0", "10.0.0.1", "10.255.255.255", "127.0.0.1", "127.8.8.8",
    "100.64.0.1", "100.127.255.255", // carrier-grade NAT
    "169.254.169.254", // cloud metadata service
    "172.16.0.1", "172.31.255.255", "192.168.0.10",
    "192.0.0.8", "192.0.2.1", "198.18.0.1", "198.19.255.255", "198.51.100.7", "203.0.113.5",
    "224.0.0.1", "255.255.255.255",
    "::", "::1", "fc00::1", "fd12:3456::1", "fe80::1", "febf::1", "ff02::1",
    // IPv4 hidden inside IPv6 — each of these reaches 127.0.0.1 / the metadata service.
    "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "::ffff:c0a8:0001",
    "64:ff9b::7f00:1", "2002:7f00:1::1", "::127.0.0.1", "::ffff:zz:zz",
  ])("blocks %s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each([
    "8.8.8.8", "1.1.1.1", "93.184.216.34",
    "100.63.255.255", "100.128.0.1", "172.15.255.255", "172.32.0.1",
    "192.0.78.9", // WordPress.com hosting — must not be over-blocked
    "192.169.0.1", "198.20.0.1", "203.0.114.1",
    "2606:4700:4700::1111", "::ffff:8.8.8.8", "::ffff:808:808",
  ])("allows public %s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe("assertPublicHttpsUrl", () => {
  it("accepts a public https address", async () => {
    await expect(assertPublicHttpsUrl("https://brand.example/bottle.jpg")).resolves.toBeInstanceOf(URL);
    await expect(assertPublicHttpsUrl("https://brand.example:443/x")).resolves.toBeInstanceOf(URL);
  });

  it.each([
    ["not a url", "Invalid address."],
    ["http://brand.example/x", "Only https addresses are allowed."],
    ["ftp://brand.example/x", "Only https addresses are allowed."],
    ["https://user:pass@brand.example/x", "Addresses with credentials are not allowed."],
    ["https://brand.example:8443/x", "Non-standard ports are not allowed."],
    ["https://127.0.0.1/x", "That address points to a private network."],
    ["https://[::1]/x", "That address points to a private network."],
    ["https://[::ffff:127.0.0.1]/x", "That address points to a private network."],
    ["https://169.254.169.254/latest/meta-data", "That address points to a private network."],
  ])("rejects %s", async (url, message) => {
    await expect(assertPublicHttpsUrl(url)).rejects.toThrow(new PhotoError(message));
  });

  it("rejects a hostname that resolves to a private address", async () => {
    dns.table.set("internal.example", ["10.0.0.5"]);
    await expect(assertPublicHttpsUrl("https://internal.example/")).rejects.toThrow("private network");
  });

  it("rejects a hostname where any of its addresses is private (DNS rebinding)", async () => {
    dns.table.set("sneaky.example", ["93.184.216.34", "127.0.0.1"]);
    await expect(assertPublicHttpsUrl("https://sneaky.example/")).rejects.toThrow("private network");
  });

  it("rejects a hostname with no addresses", async () => {
    dns.table.set("void.example", []);
    await expect(assertPublicHttpsUrl("https://void.example/")).rejects.toThrow("private network");
  });
});

type Route = (init: RequestInit) => Response | Promise<Response>;
function stubFetch(routes: Record<string, Route>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  vi.stubGlobal("fetch", async (input: URL | string, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const route = routes[url];
    if (!route) throw new Error(`unexpected fetch ${url}`);
    return route(init);
  });
  return calls;
}
const redirect = (to: string, status = 302) => () => new Response(null, { status, headers: { location: to } });

describe("safeFetch", () => {
  const opts = { maxBytes: 1000, accept: "image/*" };

  it("downloads with an honest user agent and never lets fetch follow redirects itself", async () => {
    const calls = stubFetch({ "https://a.example/x": () => new Response("ok", { headers: { "content-type": "text/plain" } }) });

    const result = await safeFetch("https://a.example/x", opts);

    expect(result.body.toString()).toBe("ok");
    expect(result.contentType).toBe("text/plain");
    expect(calls[0].init.redirect).toBe("manual");
    expect(new Headers(calls[0].init.headers).get("user-agent")).toMatch(/^PerfumeApp\/1\.0/);
  });

  it("re-checks every redirect hop and refuses one that points inside the network", async () => {
    const calls = stubFetch({ "https://a.example/x": redirect("https://127.0.0.1/admin") });

    await expect(safeFetch("https://a.example/x", opts)).rejects.toThrow("private network");
    expect(calls).toHaveLength(1); // the internal address was never requested
  });

  it("refuses a redirect to a hostname that resolves privately, or to plain http", async () => {
    dns.table.set("intranet.example", ["192.168.1.1"]);
    stubFetch({ "https://a.example/1": redirect("https://intranet.example/"), "https://a.example/2": redirect("http://b.example/") });

    await expect(safeFetch("https://a.example/1", opts)).rejects.toThrow("private network");
    await expect(safeFetch("https://a.example/2", opts)).rejects.toThrow("Only https");
  });

  it("follows up to three safe redirects, resolving relative locations", async () => {
    stubFetch({
      "https://a.example/1": redirect("/2", 301),
      "https://a.example/2": redirect("https://b.example/3", 307),
      "https://b.example/3": redirect("https://b.example/4", 308),
      "https://b.example/4": () => new Response("done"),
    });

    expect((await safeFetch("https://a.example/1", opts)).body.toString()).toBe("done");
  });

  it("gives up after too many redirects", async () => {
    stubFetch({
      "https://a.example/1": redirect("https://a.example/2"),
      "https://a.example/2": redirect("https://a.example/3"),
      "https://a.example/3": redirect("https://a.example/4"),
      "https://a.example/4": redirect("https://a.example/5"),
    });

    await expect(safeFetch("https://a.example/1", opts)).rejects.toThrow("Too many redirects.");
  });

  it("rejects a redirect with no location", async () => {
    stubFetch({ "https://a.example/x": () => new Response(null, { status: 302 }) });
    await expect(safeFetch("https://a.example/x", opts)).rejects.toThrow("Bad redirect.");
  });

  it("rejects files that declare themselves too large without reading them", async () => {
    stubFetch({ "https://a.example/x": () => new Response("x", { headers: { "content-length": "5000" } }) });
    await expect(safeFetch("https://a.example/x", opts)).rejects.toThrow("File is too large.");
  });

  it("stops reading when the body is larger than declared (lying content-length)", async () => {
    stubFetch({ "https://a.example/x": () => new Response("y".repeat(5000), { headers: { "content-length": "10" } }) });
    await expect(safeFetch("https://a.example/x", opts)).rejects.toThrow("File is too large.");
  });

  it("reports the site's error status", async () => {
    stubFetch({ "https://a.example/x": () => new Response("no", { status: 404 }) });
    await expect(safeFetch("https://a.example/x", opts)).rejects.toThrow("The site responded with 404.");
  });

  it("waits and retries once when the site rate-limits", async () => {
    let attempts = 0;
    stubFetch({
      "https://a.example/x": () =>
        ++attempts === 1 ? new Response("slow down", { status: 429, headers: { "retry-after": "0.01" } }) : new Response("ok"),
    });

    expect((await safeFetch("https://a.example/x", opts)).body.toString()).toBe("ok");
    expect(attempts).toBe(2);
  });
});

async function jpegWithMetadata(width = 400, height = 800) {
  return sharp({ create: { width, height, channels: 3, background: "#7a4b2f" } })
    .jpeg()
    .withExif({ IFD0: { Artist: "Jane Doe", Copyright: "GPS 40.7128 N 74.0060 W" } })
    .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></x:xmpmeta>')
    .toBuffer();
}

describe("storeUploadedPhoto", () => {
  it("re-encodes uploads to WebP and strips all metadata (EXIF / GPS / XMP)", async () => {
    const input = await jpegWithMetadata(1600, 2400);
    expect((await sharp(input).metadata()).exif).toBeDefined(); // the fixture really has metadata

    const stored = await storeUploadedPhoto("item-1", input);

    const file = blobStore.files.get(stored.pathname)!;
    const meta = await sharp(file.data).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(file.data.includes(Buffer.from("Jane Doe"))).toBe(false);
    expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(720);
    expect(file.access).toBe("private");
    expect(stored).toMatchObject({ origin: "upload", display: "photo", width: meta.width, height: meta.height });
    expect(stored.pathname).toMatch(/^shelf\/item-1-photo-r\d+\.webp$/);
  });

  it("rejects files that aren't images", async () => {
    await expect(storeUploadedPhoto("item-1", Buffer.from("<script>alert(1)</script>"))).rejects.toThrow(
      new PhotoError("That file isn't a supported image.")
    );
    expect(blobStore.files.size).toBe(0);
  });

  it("rejects files over 5 MB", async () => {
    await expect(storeUploadedPhoto("item-1", Buffer.alloc(MAX_UPLOAD_BYTES + 1))).rejects.toThrow("5 MB");
  });
});

describe("storePhotoFromUrl", () => {
  it("stores a downloaded product photo and records where it came from", async () => {
    const image = await jpegWithMetadata();
    stubFetch({ "https://brand.example/b.jpg": () => new Response(new Uint8Array(image), { headers: { "content-type": "image/jpeg" } }) });

    const stored = await storePhotoFromUrl("item-2", "https://brand.example/b.jpg", "https://brand.example/products/b");

    expect(stored).toMatchObject({ origin: "brand", sourceUrl: "https://brand.example/products/b", display: "photo" });
    expect((await sharp(blobStore.files.get(stored.pathname)!.data).metadata()).exif).toBeUndefined();
  });

  it("refuses responses that aren't images", async () => {
    stubFetch({ "https://brand.example/page": () => new Response("<html>", { headers: { "content-type": "text/html" } }) });
    await expect(storePhotoFromUrl("item-2", "https://brand.example/page")).rejects.toThrow("isn't an image");
  });

  it("refuses internal addresses before downloading anything", async () => {
    const calls = stubFetch({});
    await expect(storePhotoFromUrl("item-2", "https://169.254.169.254/latest/meta-data")).rejects.toThrow("private network");
    expect(calls).toHaveLength(0);
  });
});
