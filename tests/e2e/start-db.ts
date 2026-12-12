/**
 * Starts the end-to-end database: the local Neon-compatible server, migrated by the app's own
 * migration script (scripts/migrate.mjs), exactly as production is. /health turns 200 only
 * once migrations have finished, so Playwright starts testing against the real schema.
 *
 * Run by playwright.config.ts:  node tests/e2e/start-db.ts
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { startNeonServer } from "../support/neon-server.ts";
import { E2E_DATABASE_URL, E2E_PORTS } from "./env.ts";

let ready = false;
const server = await startNeonServer(E2E_PORTS.db, { isReady: () => ready });

// Must be asynchronous: this process also serves the queries the migration script sends.
try {
  const { stdout } = await promisify(execFile)(process.execPath, ["scripts/migrate.mjs"], {
    env: { NODE_ENV: "production", PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DATABASE_URL: E2E_DATABASE_URL, NEON_LOCAL_FETCH_ENDPOINT: server.url },
  });
  process.stdout.write(stdout);
} catch (error) {
  process.stderr.write(String((error as { stderr?: string }).stderr ?? error));
  await server.close();
  process.exit(1);
}

ready = true;
console.log(`E2E database ready on ${server.url}`);

const stop = () => server.close().finally(() => process.exit(0));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
