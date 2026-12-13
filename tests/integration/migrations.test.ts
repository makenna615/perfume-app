import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startNeonServer } from "../support/neon-server";

const run = promisify(execFile);
const ROOT = path.resolve(import.meta.dirname, "..", "..");

let server: Awaited<ReturnType<typeof startNeonServer>>;
beforeAll(async () => {
  server = await startNeonServer();
});
afterAll(async () => {
  await server?.close();
});

/** Runs the real `npm run db:migrate` script as a separate process against the test database. */
function migrate(env: Record<string, string | undefined> = {}) {
  return run(process.execPath, ["scripts/migrate.mjs"], {
    cwd: ROOT,
    env: {
      NODE_ENV: "test",
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      DATABASE_URL: "postgresql://tester:pw@db.test.local/perfumes",
      NEON_LOCAL_FETCH_ENDPOINT: server.url,
      ...env,
    },
  });
}

describe("scripts/migrate.mjs", () => {
  it("applies every migration once, then skips them on the next run", async () => {
    const first = await migrate();
    expect(first.stdout).toMatch(/apply\s+001_shelf_perfumes\.sql/);
    expect(first.stdout).toMatch(/apply\s+002_shelf_photos\.sql/);
    expect(first.stdout).toMatch(/apply\s+003_cabinet\.sql/);

    const second = await migrate();
    expect(second.stdout).toMatch(/skip\s+001_shelf_perfumes\.sql/);
    expect(second.stdout).toMatch(/skip\s+002_shelf_photos\.sql/);
    expect(second.stdout).toMatch(/skip\s+003_cabinet\.sql/);
    expect(second.stdout).not.toMatch(/apply/);

    const { rows } = await server.db.query<{ name: string }>("SELECT name FROM schema_migrations ORDER BY name");
    expect(rows.map((r) => r.name)).toEqual(["001_shelf_perfumes.sql", "002_shelf_photos.sql", "003_cabinet.sql"]);
  });

  it("creates the shelf table with its safety constraints", async () => {
    const { rows } = await server.db.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'shelf_perfumes' ORDER BY column_name"
    );
    expect(rows.map((r) => r.column_name)).toEqual([
      "bottle", "brand", "concentration", "created_at", "details", "favorite", "id",
      "name", "photo", "private_notes", "rating", "size_ml", "status", "updated_at",
    ]);

    const insert = (sql: string) => server.db.query(`INSERT INTO shelf_perfumes ${sql}`);
    await expect(insert("(name, rating) VALUES ('x', 6)")).rejects.toThrow(/check constraint/);
    await expect(insert("(name, status) VALUES ('x', 'stolen')")).rejects.toThrow(/check constraint/);
    await expect(insert("(name, size_ml) VALUES ('x', 0)")).rejects.toThrow(/check constraint/);
    await expect(insert("(name) VALUES ('')")).rejects.toThrow(/check constraint/);
  });

  it("creates the cabinet tables with their safety constraints", async () => {
    const insert = (sql: string) => server.db.query(`INSERT INTO cabinet_materials ${sql}`);
    await expect(insert("(name) VALUES ('')")).rejects.toThrow(/check constraint/);
    await expect(insert("(name, dilution_percent) VALUES ('x', 0)")).rejects.toThrow(/check constraint/);
    await expect(insert("(name, dilution_percent) VALUES ('x', 100.5)")).rejects.toThrow(/check constraint/);
    await expect(insert("(name, amount) VALUES ('x', -1)")).rejects.toThrow(/check constraint/);
    await expect(insert("(name, unit) VALUES ('x', 'drops')")).rejects.toThrow(/check constraint/);
    await expect(insert("(name, role) VALUES ('x', 'heart')")).rejects.toThrow(/check constraint/);
    await expect(insert("(name, price_quantity) VALUES ('x', 0)")).rejects.toThrow(/check constraint/);

    // One row per material and dilution, ignoring case.
    const { rows } = await server.db.query<{ id: string }>("INSERT INTO cabinet_materials (name) VALUES ('Hedione') RETURNING id");
    await expect(insert("(name) VALUES ('HEDIONE')")).rejects.toThrow(/duplicate key/);
    await insert("(name, dilution_percent) VALUES ('Hedione', 10)");

    // Links go when their material is deleted.
    await server.db.query("INSERT INTO cabinet_links (name_key, name, material_id) VALUES ('hedione', 'Hedione', $1)", [rows[0].id]);
    await server.db.query("DELETE FROM cabinet_materials WHERE id = $1", [rows[0].id]);
    const links = await server.db.query("SELECT * FROM cabinet_links");
    expect(links.rows).toEqual([]);
  });

  it("refuses to run without DATABASE_URL", async () => {
    await expect(migrate({ DATABASE_URL: "" })).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining("DATABASE_URL is not set") });
  });

  it("refuses a local endpoint that isn't on this machine", async () => {
    await expect(migrate({ NEON_LOCAL_FETCH_ENDPOINT: "http://evil.example/sql" })).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("must be an http://localhost address"),
    });
  });
});
