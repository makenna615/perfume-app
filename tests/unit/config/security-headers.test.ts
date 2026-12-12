import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config";

describe("next.config security headers", () => {
  it("applies the security headers to every path and hides the framework banner", async () => {
    const rules = await nextConfig.headers!();
    const all = rules.find((r) => r.source === "/:path*");
    const headers = Object.fromEntries(all!.headers.map((h) => [h.key, h.value]));

    expect(nextConfig.poweredByHeader).toBe(false);
    expect(headers).toEqual({
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    });
  });
});
