import "server-only";
import { neon, neonConfig, type NeonQueryFunction } from "@neondatabase/serverless";

let sql: NeonQueryFunction<false, false> | null = null;

export class DatabaseNotConfiguredError extends Error {
  constructor() {
    super("The shelf database is not configured.");
    this.name = "DatabaseNotConfiguredError";
  }
}

/**
 * Local development and end-to-end tests only: send queries to a Neon-compatible HTTP
 * endpoint on this machine (see tests/support/neon-server.ts) instead of Neon's servers.
 * Ignored on Vercel, so a stray variable can never redirect production queries.
 */
function localEndpoint(): string | undefined {
  const endpoint = process.env.NEON_LOCAL_FETCH_ENDPOINT;
  if (!endpoint || process.env.VERCEL) return undefined;
  const { protocol, hostname } = new URL(endpoint);
  if (protocol !== "http:" || !["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname)) {
    throw new Error("NEON_LOCAL_FETCH_ENDPOINT must be an http://localhost address.");
  }
  return endpoint;
}

/** Lazily-created SQL tag. Queries written as sql`...${value}` are always parameterized. */
export function getSql(): NeonQueryFunction<false, false> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new DatabaseNotConfiguredError();
  if (!sql) {
    const endpoint = localEndpoint();
    if (endpoint) neonConfig.fetchEndpoint = endpoint;
    sql = neon(url);
  }
  return sql;
}
