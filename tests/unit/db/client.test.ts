import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { neonConfig } from "@neondatabase/serverless";

// neonConfig is global to the driver package (not reloaded by vi.resetModules), so restore it.
const NEON_DEFAULT_ENDPOINT = neonConfig.fetchEndpoint;
afterEach(() => {
  neonConfig.fetchEndpoint = NEON_DEFAULT_ENDPOINT;
});

// Fresh module for every test, since getSql() caches its connection.
async function load() {
  vi.resetModules();
  return import("@/lib/db/client");
}

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "postgresql://u:p@ep-test.neon.tech/db");
});

describe("getSql", () => {
  it("throws a clear error when the database isn't configured", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const { getSql, DatabaseNotConfiguredError } = await load();

    expect(() => getSql()).toThrow(DatabaseNotConfiguredError);
  });

  it("creates one connection and reuses it", async () => {
    const { getSql } = await load();
    expect(getSql()).toBe(getSql());
  });

  it("talks to Neon by default", async () => {
    const { getSql } = await load();
    getSql();
    expect(neonConfig.fetchEndpoint).toBe(NEON_DEFAULT_ENDPOINT);
  });

  it("uses a local endpoint for development and tests when asked", async () => {
    vi.stubEnv("NEON_LOCAL_FETCH_ENDPOINT", "http://127.0.0.1:4444/sql");
    const { getSql } = await load();
    getSql();
    expect(neonConfig.fetchEndpoint).toBe("http://127.0.0.1:4444/sql");
  });

  it("ignores the local endpoint on Vercel, so production can never be redirected", async () => {
    vi.stubEnv("NEON_LOCAL_FETCH_ENDPOINT", "http://127.0.0.1:4444/sql");
    vi.stubEnv("VERCEL", "1");
    const { getSql } = await load();
    getSql();
    expect(neonConfig.fetchEndpoint).toBe(NEON_DEFAULT_ENDPOINT);
  });

  it.each(["http://evil.example/sql", "https://localhost/sql", "http://10.0.0.1/sql"])(
    "refuses a 'local' endpoint that isn't plain http on this machine: %s",
    async (endpoint) => {
      vi.stubEnv("NEON_LOCAL_FETCH_ENDPOINT", endpoint);
      const { getSql } = await load();
      expect(() => getSql()).toThrow(/must be an http:\/\/localhost address/);
    }
  );
});
