import { afterAll, beforeAll, beforeEach, vi } from "vitest";
import type { StoredPhoto } from "@/lib/shelf/photos";
import { neonConfig } from "@neondatabase/serverless";
import type { PGlite } from "@electric-sql/pglite";
import { createDatabase, neonFetch } from "./neon-pglite";

/** Looks like a real connection string; the queries are answered by PGlite in-process. */
export const TEST_DATABASE_URL = "postgresql://tester:test-password@db.test.local/perfumes";

/**
 * Gives the test file a fresh, migrated Postgres. The app's real Neon driver is pointed at
 * it, and the table is emptied before every test so tests never depend on each other.
 */
export function setupTestDatabase() {
  const ref = {} as { db: PGlite };
  beforeAll(async () => {
    ref.db = await createDatabase();
    neonConfig.fetchFunction = neonFetch(ref.db);
  });
  beforeEach(async () => {
    vi.stubEnv("DATABASE_URL", TEST_DATABASE_URL);
    await ref.db.exec("TRUNCATE shelf_perfumes, notebook_formulas, notebook_versions, notebook_batches, notebook_batch_usage, notebook_smell_notes, cabinet_links, cabinet_materials");
  });
  afterAll(async () => {
    neonConfig.fetchFunction = undefined;
    await ref.db?.close();
  });
  return ref;
}

export interface SeedPerfume {
  name?: string;
  brand?: string;
  concentration?: string;
  status?: "full" | "decant" | "sample" | "wishlist" | "finished";
  sizeMl?: number | null;
  rating?: number | null;
  favorite?: boolean;
  privateNotes?: string;
  details?: Record<string, unknown>;
  bottle?: Record<string, unknown>;
  photo?: Record<string, unknown> | null;
}

/** Inserts a row with plain SQL (independent of the repository code under test). Returns its id. */
export async function seedPerfume(db: PGlite, p: SeedPerfume = {}): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO shelf_perfumes
       (name, brand, concentration, status, size_ml, rating, favorite, private_notes, details, bottle, photo)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11::jsonb)
     RETURNING id`,
    [
      p.name ?? "Test Perfume",
      p.brand ?? "Test House",
      p.concentration ?? "",
      p.status ?? "full",
      p.sizeMl ?? null,
      p.rating ?? null,
      p.favorite ?? false,
      p.privateNotes ?? "",
      JSON.stringify(p.details ?? {}),
      JSON.stringify(p.bottle ?? {}),
      p.photo === undefined || p.photo === null ? null : JSON.stringify(p.photo),
    ]
  );
  return rows[0].id;
}

export async function rowCount(db: PGlite): Promise<number> {
  const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM shelf_perfumes");
  return rows[0].n;
}

export async function getRow(db: PGlite, id: string) {
  const { rows } = await db.query<Record<string, unknown>>("SELECT * FROM shelf_perfumes WHERE id = $1", [id]);
  return rows[0] ?? null;
}

/** The raw photo record in the database (null when the perfume has none). */
export async function getPhoto(db: PGlite, id: string): Promise<StoredPhoto | null> {
  const { rows } = await db.query<{ photo: StoredPhoto | null }>("SELECT photo FROM shelf_perfumes WHERE id = $1", [id]);
  return rows[0]?.photo ?? null;
}

/** A stored photo record as the app writes it (optionally with an AI render). */
export function storedPhoto(id: string, { render = false, display = "photo" }: { render?: boolean; display?: string } = {}) {
  return {
    pathname: `shelf/${id}-photo.webp`,
    width: 400,
    height: 600,
    updatedAt: "2026-01-01T00:00:00.000Z",
    origin: "brand",
    sourceUrl: "https://brand.example/products/test",
    display,
    ...(render ? { render: { pathname: `shelf/${id}-render.webp`, width: 400, height: 600, updatedAt: "2026-01-02T00:00:00.000Z" } } : {}),
  };
}
