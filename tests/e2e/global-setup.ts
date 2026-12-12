import { existsSync, readFileSync } from "node:fs";
import { E2E_DATABASE_URL, E2E_ENV } from "./env";

/**
 * Safety net: refuse to run if the end-to-end environment could reach a real database.
 * Every query must go to the loopback test endpoint, and the URL must not be the one in .env.local.
 */
export default function globalSetup() {
  const endpoint = new URL(E2E_ENV.NEON_LOCAL_FETCH_ENDPOINT);
  if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1") {
    throw new Error("E2E database endpoint must be the local test server.");
  }
  if (E2E_ENV.DATABASE_URL !== E2E_DATABASE_URL || !E2E_DATABASE_URL.includes(".invalid/")) {
    throw new Error("E2E DATABASE_URL must be the dummy test URL.");
  }
  if (existsSync(".env.local")) {
    const real = readFileSync(".env.local", "utf8").match(/^DATABASE_URL=(.*)$/m)?.[1]?.trim().replace(/^["']|["']$/g, "");
    if (real && real === E2E_ENV.DATABASE_URL) throw new Error("E2E DATABASE_URL matches .env.local — refusing to run.");
  }
}
