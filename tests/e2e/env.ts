/**
 * The complete environment for the end-to-end app server. Every variable the app reads is set
 * explicitly, because `next build`/`next start` also load .env.local — and values set here take
 * precedence, so real secrets and the production database are never used.
 */
export const E2E_PORTS = { app: 3200, db: 4444 } as const;

export const E2E_PASSWORD = "e2e-test-password";

/** Looks like a Neon URL, but every query goes to the local endpoint below (enforced in lib/db/client.ts). */
export const E2E_DATABASE_URL = "postgresql://e2e:e2e-password@e2e-db.invalid/perfumes";

export const E2E_ENV: Record<string, string> = {
  NODE_ENV: "production",
  NEXT_DIST_DIR: ".next-e2e",
  NEXT_TELEMETRY_DISABLED: "1",
  DATABASE_URL: E2E_DATABASE_URL,
  NEON_LOCAL_FETCH_ENDPOINT: `http://127.0.0.1:${E2E_PORTS.db}/sql`,
  APP_PASSWORD: E2E_PASSWORD,
  SESSION_SECRET: "e2e-session-secret-0123456789abcdef",
  AI_PROVIDER: "mock",
  OPENAI_API_KEY: "",
  BLOB_READ_WRITE_TOKEN: "",
  VERCEL: "",
};
