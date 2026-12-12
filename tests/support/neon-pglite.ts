/**
 * A real Postgres (PGlite, Postgres compiled to WebAssembly) that answers the Neon serverless
 * driver's HTTP protocol. The app's own database code — the Neon driver, its parameter
 * serialisation and result parsing, our SQL and our migrations — runs unchanged against it.
 *
 * Protocol (what @neondatabase/serverless sends and expects):
 *   POST { query, params } or { queries: [{ query, params }, ...] }   (a batch is one transaction)
 *   200  { fields: [{ name, dataTypeID }], rows: [[text | null, ...]] }  or { results: [...] }
 *   400  { message, code, detail, constraint, ... }                    (a Postgres error)
 * Values are returned as Postgres text, exactly like Neon's "raw text output" mode, so the
 * driver's own type parsers do the decoding.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite, types } from "@electric-sql/pglite";

type Queryable = Pick<PGlite, "query">;
interface NeonQuery {
  query: string;
  params?: unknown[];
}

const MIGRATIONS_DIR = path.join(import.meta.dirname, "..", "..", "db", "migrations");

// Return every column as the raw text Postgres produced.
const RAW_TEXT = Object.fromEntries(
  (Object.values(types) as unknown[])
    .filter((oid): oid is number => typeof oid === "number")
    .map((oid) => [oid, (value: string) => value])
);

const ERROR_FIELDS = [
  "severity", "code", "detail", "hint", "position", "internalPosition", "internalQuery",
  "where", "schema", "table", "column", "dataType", "constraint", "file", "line", "routine",
] as const;

/** A fresh, empty in-memory database. Pass `migrate: false` to test the migration runner itself. */
export async function createDatabase({ migrate = true } = {}): Promise<PGlite> {
  const db = new PGlite();
  if (migrate) await applyMigrations(db);
  return db;
}

/** Applies db/migrations/*.sql in order — the same files production runs. */
export async function applyMigrations(db: PGlite): Promise<void> {
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    await db.exec(await readFile(path.join(MIGRATIONS_DIR, file), "utf8"));
  }
}

async function run(db: Queryable, { query, params = [] }: NeonQuery) {
  const result = await db.query(query, params, { rowMode: "array", parsers: RAW_TEXT });
  return {
    fields: result.fields.map((f) => ({ name: f.name, dataTypeID: f.dataTypeID })),
    rows: result.rows,
    rowCount: result.affectedRows ?? result.rows.length,
  };
}

function isNeonQuery(value: unknown): value is NeonQuery {
  return Boolean(value && typeof value === "object" && typeof (value as NeonQuery).query === "string");
}

/** Handles one Neon HTTP request body. Never throws: database errors become a 400 like Neon's. */
export async function handleNeonRequest(db: PGlite, body: unknown): Promise<{ status: number; body: unknown }> {
  try {
    const batch = (body as { queries?: unknown })?.queries;
    if (Array.isArray(batch)) {
      if (!batch.every(isNeonQuery)) return { status: 400, body: { message: "Invalid batch." } };
      const results = await db.transaction(async (tx) => {
        const out = [];
        for (const q of batch) out.push(await run(tx, q));
        return out;
      });
      return { status: 200, body: { results } };
    }
    if (!isNeonQuery(body)) return { status: 400, body: { message: "Invalid query." } };
    return { status: 200, body: await run(db, body) };
  } catch (error) {
    const e = error as Record<string, unknown>;
    const fields = Object.fromEntries(ERROR_FIELDS.filter((k) => e?.[k] !== undefined).map((k) => [k, e[k]]));
    return { status: 400, body: { message: error instanceof Error ? error.message : String(error), ...fields } };
  }
}

/** A `fetch` the Neon driver can use (neonConfig.fetchFunction) to talk to this database in-process. */
export function neonFetch(db: PGlite): typeof fetch {
  return (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const { status, body } = await handleNeonRequest(db, JSON.parse(String(init?.body ?? "null")));
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}
