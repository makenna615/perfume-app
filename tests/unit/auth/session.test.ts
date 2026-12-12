import { describe, expect, it, vi } from "vitest";
import { authCookieName, createSessionToken, verifySessionToken } from "@/lib/auth/session";

const b64url = (s: string) => Buffer.from(s).toString("base64url");

describe("session tokens", () => {
  it("uses the auth_session cookie", () => {
    expect(authCookieName).toBe("auth_session");
  });

  it("accepts a token it issued", async () => {
    const token = await createSessionToken();

    expect(token).toMatch(/^[\w-]+\.[\w-]+$/);
    await expect(verifySessionToken(token)).resolves.toBe(true);
  });

  it("expires after 12 hours", async () => {
    vi.useFakeTimers({ now: new Date("2026-06-01T08:00:00Z") });
    const token = await createSessionToken();

    vi.setSystemTime(new Date("2026-06-01T19:59:00Z"));
    await expect(verifySessionToken(token)).resolves.toBe(true);

    vi.setSystemTime(new Date("2026-06-01T20:00:01Z"));
    await expect(verifySessionToken(token)).resolves.toBe(false);
  });

  it("rejects a token signed with a different secret", async () => {
    const token = await createSessionToken();

    vi.stubEnv("SESSION_SECRET", "a-different-secret");

    await expect(verifySessionToken(token)).resolves.toBe(false);
  });

  it("rejects a forged payload (e.g. a far-future expiry) that keeps the old signature", async () => {
    const [, signature] = (await createSessionToken()).split(".");
    const forged = `${b64url(JSON.stringify({ exp: 9_999_999_999 }))}.${signature}`;

    await expect(verifySessionToken(forged)).resolves.toBe(false);
  });

  it("rejects a tampered signature", async () => {
    const token = await createSessionToken();
    const last = token.at(-1) === "A" ? "B" : "A";

    await expect(verifySessionToken(token.slice(0, -1) + last)).resolves.toBe(false);
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["no signature", "abc"],
    ["empty parts", "."],
    ["garbage", "!!!.???"],
    ["not JSON", `${b64url("not json")}.sig`],
  ])("rejects a %s token", async (_label, token) => {
    await expect(verifySessionToken(token)).resolves.toBe(false);
  });

  it("rejects a correctly signed token with no expiry", async () => {
    // Sign a payload without `exp` using the same algorithm, to prove expiry is required.
    const { createHmac } = await import("node:crypto");
    const payload = b64url(JSON.stringify({ admin: true }));
    const sig = createHmac("sha256", process.env.SESSION_SECRET!).update(payload).digest("base64url");

    await expect(verifySessionToken(`${payload}.${sig}`)).resolves.toBe(false);
  });

  it("falls back to APP_PASSWORD as the signing secret when SESSION_SECRET is unset", async () => {
    vi.stubEnv("SESSION_SECRET", "");
    const token = await createSessionToken();

    await expect(verifySessionToken(token)).resolves.toBe(true);
    vi.stubEnv("APP_PASSWORD", "changed");
    await expect(verifySessionToken(token)).resolves.toBe(false);
  });

  it("refuses to issue tokens when no secret is configured", async () => {
    vi.stubEnv("SESSION_SECRET", "");
    vi.stubEnv("APP_PASSWORD", "");

    await expect(createSessionToken()).rejects.toThrow(/must be configured/);
    await expect(verifySessionToken("a.b")).resolves.toBe(false);
  });
});
