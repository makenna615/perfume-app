import { beforeEach, describe, expect, it, vi } from "vitest";
import { authCookieName, verifySessionToken } from "@/lib/auth/session";
import { json, request } from "../support/requests";

const PASSWORD = "correct horse battery staple"; // set in tests/support/setup-node.ts
type LoginRoute = typeof import("@/app/api/auth/login/route");
let login: LoginRoute["POST"];

// The rate limiter lives in module state: load a fresh copy per test so attempts don't leak between tests.
beforeEach(async () => {
  vi.resetModules();
  ({ POST: login } = await import("@/app/api/auth/login/route"));
});

const attempt = async (password: unknown, ip = "203.0.113.10") =>
  login(await request("/api/auth/login", { method: "POST", auth: false, body: { password }, headers: { "x-forwarded-for": ip } }));

const sessionCookie = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith(`${authCookieName}=`));

describe("POST /api/auth/login", () => {
  it("issues a signed 12-hour session cookie that is httpOnly and sameSite=lax", async () => {
    const res = await attempt(PASSWORD);

    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ success: true });
    const cookie = sessionCookie(res)!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/Max-Age=43200/);
    expect(cookie).not.toMatch(/Secure/i); // only over https in production
    const token = decodeURIComponent(cookie.split(";")[0].split("=").slice(1).join("="));
    expect(await verifySessionToken(token)).toBe(true);
  });

  it("marks the cookie Secure in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(sessionCookie(await attempt(PASSWORD))).toMatch(/; Secure/i);
  });

  it.each([
    ["a wrong password", "Tr0ub4dor&3"],
    ["the right password with different case", PASSWORD.toUpperCase()],
    ["a prefix of the password", PASSWORD.slice(0, -1)],
    ["the password plus extra characters", `${PASSWORD} `],
    ["an empty password", ""],
    ["no password", undefined],
  ])("rejects %s with 401 and sets no cookie", async (_label, password) => {
    const res = await attempt(password);

    expect(res.status).toBe(401);
    expect(await json(res)).toEqual({ success: false, error: "Invalid password" });
    expect(sessionCookie(res)).toBeUndefined();
  });

  it.each([
    ["a non-JSON body", "password=hunter2"],
    ["a numeric password", JSON.stringify({ password: 12345 })],
  ])("answers 400 for %s", async (_label, body) => {
    const res = await login(await request("/api/auth/login", { method: "POST", auth: false, body }));
    expect(res.status).toBe(400);
    expect(sessionCookie(res)).toBeUndefined();
  });

  it("fails closed with 500 when APP_PASSWORD isn't configured", async () => {
    vi.stubEnv("APP_PASSWORD", "");

    for (const password of ["", "anything"]) {
      const res = await attempt(password);
      expect(res.status).toBe(500);
      expect(sessionCookie(res)).toBeUndefined();
    }
  });

  describe("rate limiting", () => {
    const failEightTimes = async (ip: string) => {
      for (let i = 0; i < 8; i += 1) expect((await attempt("wrong", ip)).status).toBe(401);
    };

    it("blocks an IP after 8 failures, even when it then sends the right password", async () => {
      await failEightTimes("198.51.100.1");

      const res = await attempt(PASSWORD, "198.51.100.1");

      expect(res.status).toBe(429);
      expect(await json(res)).toEqual({ success: false, error: "Too many attempts. Please wait and try again." });
      expect(sessionCookie(res)).toBeUndefined();
    });

    it("counts per IP, using the first address in x-forwarded-for", async () => {
      for (let i = 0; i < 8; i += 1) await attempt("wrong", "198.51.100.2, 10.0.0.1");

      expect((await attempt(PASSWORD, "198.51.100.2")).status).toBe(429);
      expect((await attempt(PASSWORD, "198.51.100.3")).status).toBe(200);
    });

    it("lets the IP try again once the 15-minute window has passed", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      await failEightTimes("198.51.100.4");
      expect((await attempt(PASSWORD, "198.51.100.4")).status).toBe(429);

      vi.advanceTimersByTime(15 * 60 * 1000 + 1);

      expect((await attempt(PASSWORD, "198.51.100.4")).status).toBe(200);
    });

    it("clears the failure count after a successful login", async () => {
      for (let i = 0; i < 7; i += 1) await attempt("wrong", "198.51.100.5");
      expect((await attempt(PASSWORD, "198.51.100.5")).status).toBe(200);

      for (let i = 0; i < 7; i += 1) expect((await attempt("wrong", "198.51.100.5")).status).toBe(401);
      expect((await attempt(PASSWORD, "198.51.100.5")).status).toBe(200);
    });
  });
});

describe("POST /api/auth/logout", () => {
  it("expires the session cookie with the same flags it was set with", async () => {
    const { POST: logout } = await import("@/app/api/auth/logout/route");

    const res = await logout();

    expect(res.status).toBe(200);
    const cookie = sessionCookie(res)!;
    expect(cookie).toMatch(new RegExp(`^${authCookieName}=;`));
    expect(cookie).toMatch(/Max-Age=0/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\//);
  });
});
