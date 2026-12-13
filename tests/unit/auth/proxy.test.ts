import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { config, proxy } from "@/proxy";
import { authCookieName, createSessionToken } from "@/lib/auth/session";

const UUID = "1f03c519-ae78-4c72-a907-438b60145f85";

async function visit(path: string, { session }: { session?: "valid" | "forged" } = {}) {
  const headers = new Headers();
  if (session === "valid") headers.set("cookie", `${authCookieName}=${await createSessionToken()}`);
  if (session === "forged") headers.set("cookie", `${authCookieName}=eyJleHAiOjk5OTk5OTk5OTl9.forged`);
  return proxy(new NextRequest(new URL(path, "https://app.test"), { headers }));
}

/** NextResponse.next() is signalled with this header; anything else is a block or redirect. */
const passedThrough = (res: Response) => res.headers.get("x-middleware-next") === "1";

describe("proxy (login gate)", () => {
  describe("public paths are reachable without a session", () => {
    it.each([
      "/login",
      "/collection",
      "/collection/opengraph-image",
      "/collection/opengraph-image?b1f2c3d4e5", // Next appends a cache-busting query
      `/collection/render/${UUID}`,
      `/collection/render/${UUID.toUpperCase()}`,
      "/api/auth/login",
      "/api/auth/logout",
      "/_next/static/chunks/main.js",
      "/favicon.ico",
      "/icon.svg",
      "/apple-icon.png",
    ])("%s", async (path) => {
      expect(passedThrough(await visit(path))).toBe(true);
    });
  });

  describe("everything else requires a session", () => {
    it.each([
      "/",
      "/shelf",
      "/discover",
      "/builder",
      "/ingredients",
      // Near-misses of public paths must not slip through.
      "/login/../shelf",
      "/loginx",
      "/collection/",
      "/collection/x",
      "/collection/opengraph-image/x",
      "/collection/opengraph-image.png",
      "/collection/opengraph-imagex",
      "/opengraph-image",
      "/collection/render",
      "/collection/render/not-a-uuid",
      `/collection/render/${UUID}/extra`,
      `/collection/render/${UUID}x`,
      "/favicon.ico.js",
      "/icon.svg/x",
      "/robots.txt",
      "/static.js",
    ])("redirects %s to the login page", async (path) => {
      const res = await visit(path);

      expect(passedThrough(res)).toBe(false);
      expect(res.status).toBe(307);
      expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
    });

    it.each([
      "/api/shelf",
      `/api/shelf/${UUID}`,
      `/api/shelf/${UUID}/photo`,
      "/api/perfumes/search",
      "/api/perfume-intelligence",
      "/api/builder/generate",
      "/api/ingredients/search",
      "/api/auth/loginx",
    ])("answers %s with 401 JSON (no redirect for APIs)", async (path) => {
      const res = await visit(path);

      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ success: false, error: "Unauthorized" });
    });
  });

  it("remembers where the visitor was going, including the query string", async () => {
    const res = await visit("/discover?q=rose%20oud");

    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/discover?q=rose%20oud");
  });

  it("lets a signed-in visitor through to private pages and APIs", async () => {
    expect(passedThrough(await visit("/shelf", { session: "valid" }))).toBe(true);
    expect(passedThrough(await visit("/api/shelf", { session: "valid" }))).toBe(true);
  });

  it("treats a forged or expired cookie like no cookie", async () => {
    expect((await visit("/api/shelf", { session: "forged" })).status).toBe(401);

    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") });
    const old = await createSessionToken();
    vi.setSystemTime(new Date("2026-01-02T00:00:00Z"));
    const res = await proxy(
      new NextRequest("https://app.test/api/shelf", { headers: { cookie: `${authCookieName}=${old}` } })
    );
    expect(res.status).toBe(401);
  });

  it("fails closed when the server has no password configured", async () => {
    vi.stubEnv("APP_PASSWORD", "");

    const page = await visit("/shelf", { session: "valid" });
    const api = await visit("/api/shelf", { session: "valid" });

    expect(new URL(page.headers.get("location")!).search).toBe("?error=config");
    expect(api.status).toBe(500);
  });

  it("runs on every route except Next's own static files", () => {
    const [matcher] = config.matcher;
    const re = new RegExp(`^${matcher}$`);

    expect(re.test("/shelf")).toBe(true);
    expect(re.test("/api/shelf")).toBe(true);
    expect(re.test("/_next/static/chunk.js")).toBe(false);
    expect(re.test("/_next/image")).toBe(false);
  });
});
