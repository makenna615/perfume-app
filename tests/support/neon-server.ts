/**
 * A local, Neon-compatible HTTP database for end-to-end tests: an in-memory PGlite Postgres
 * behind the same HTTP protocol Neon's servers speak (see neon-pglite.ts). The app connects
 * to it by setting NEON_LOCAL_FETCH_ENDPOINT, so the production build runs unmodified.
 *
 * Run directly:  node tests/support/neon-server.ts   (PORT, default 4444)
 * Starts EMPTY — the app's real migration runner (scripts/migrate.mjs) creates the schema.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";
import { createDatabase, handleNeonRequest } from "./neon-pglite.ts";

/** `isReady` lets a launcher keep /health at 503 until it has finished setting the database up. */
export async function startNeonServer(port = 0, { isReady = () => true }: { isReady?: () => boolean } = {}) {
  const db = await createDatabase({ migrate: false });
  const server = http.createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.method === "GET" && req.url === "/health") return isReady() ? send(200, { ok: true }) : send(503, { ok: false });
    if (req.method !== "POST") return send(405, { message: "POST only" });

    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    let body: unknown;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return send(400, { message: "Invalid JSON." });
    }
    // Test-only helper: empty the shelf and cabinet between end-to-end tests.
    if (req.url === "/__reset") {
      await db.exec("TRUNCATE shelf_perfumes, notebook_formulas, notebook_versions, notebook_batches, notebook_batch_usage, notebook_smell_notes, cabinet_links, cabinet_materials");
      return send(200, { ok: true });
    }
    const result = await handleNeonRequest(db, body);
    send(result.status, result.body);
  });

  // Bind to loopback only: this database has no authentication.
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const { port: actual } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${actual}/sql`,
    port: actual,
    db,
    close: async () => {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
      await db.close();
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const server = await startNeonServer(Number(process.env.PORT ?? 4444));
  console.log(`Neon-compatible test database listening on ${server.url}`);
  const stop = () => server.close().finally(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
