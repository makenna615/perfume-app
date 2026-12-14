import "server-only";
import type {
  CabinetUnit,
  Formula,
  NotebookBatch,
  NotebookBatchSummary,
  NotebookFormula,
  NotebookSummary,
  NotebookVersion,
  SmellCheckpoint,
  SmellNote,
  VersionSource,
} from "@/types";
import { getSql } from "@/lib/db/client";
import type { NewBatchInput, NewFormulaInput, NewVersionInput, SmellNoteInput } from "@/lib/notebook/model";

type Row = Record<string, unknown>;

/** Two saves raced for the same version number; the caller can simply try again. */
export class VersionConflictError extends Error {
  constructor() {
    super("Another version was saved at the same time. Please try again.");
    this.name = "VersionConflictError";
  }
}

const code = (error: unknown) => (error && typeof error === "object" ? (error as { code?: string }).code : undefined);
const iso = (value: unknown) => new Date(String(value)).toISOString();
/** A date column as YYYY-MM-DD, whether the driver returns a string or a Date. */
const day = (value: unknown) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10));
const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : typeof value === "string" ? (JSON.parse(value) as T[]) : []);

export async function listNotebook(): Promise<NotebookSummary[]> {
  const rows = await getSql()`
    SELECT f.id, f.name, f.updated_at,
      latest.formula->>'olfactiveFamily' AS family,
      latest.version_number AS latest_version,
      (SELECT count(*) FROM notebook_versions v WHERE v.formula_id = f.id) AS version_count,
      COALESCE((
        SELECT json_agg(json_build_object(
          'mixedOn', b.mixed_on,
          'macerationDays', b.maceration_days,
          'checkpoints', COALESCE((SELECT json_agg(DISTINCT n.checkpoint) FROM notebook_smell_notes n
                                   WHERE n.batch_id = b.id AND n.checkpoint <> 'extra'), '[]'::json),
          'bestRating', (SELECT max(n.rating) FROM notebook_smell_notes n WHERE n.batch_id = b.id)
        ) ORDER BY b.mixed_on DESC, b.created_at DESC)
        FROM notebook_batches b JOIN notebook_versions v ON v.id = b.version_id
        WHERE v.formula_id = f.id
      ), '[]'::json) AS batches
    FROM notebook_formulas f
    JOIN LATERAL (
      SELECT formula, version_number FROM notebook_versions v
      WHERE v.formula_id = f.id ORDER BY version_number DESC LIMIT 1
    ) latest ON true
    ORDER BY f.updated_at DESC`;
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    family: row.family ? String(row.family) : undefined,
    latestVersion: Number(row.latest_version),
    versionCount: Number(row.version_count),
    batches: list<Row>(row.batches).map(
      (b): NotebookBatchSummary => ({
        mixedOn: day(b.mixedOn),
        macerationDays: Number(b.macerationDays),
        checkpoints: list<SmellCheckpoint>(b.checkpoints),
        bestRating: b.bestRating === null || b.bestRating === undefined ? undefined : Number(b.bestRating),
      })
    ),
    updatedAt: iso(row.updated_at),
  }));
}

export async function getNotebookFormula(id: string): Promise<NotebookFormula | null> {
  const sql = getSql();
  const [formulas, versions, batches] = await Promise.all([
    sql`SELECT id, name, created_at, updated_at FROM notebook_formulas WHERE id = ${id}`,
    sql`SELECT id, version_number, source, change_note, formula, created_at FROM notebook_versions
        WHERE formula_id = ${id} ORDER BY version_number DESC`,
    sql`
      SELECT b.*,
        COALESCE((SELECT json_agg(json_build_object(
            'id', n.id, 'checkpoint', n.checkpoint, 'rating', n.rating, 'notes', n.notes, 'notedOn', n.noted_on
          ) ORDER BY n.noted_on, n.created_at)
          FROM notebook_smell_notes n WHERE n.batch_id = b.id), '[]'::json) AS smell_notes,
        COALESCE((SELECT json_agg(json_build_object(
            'materialId', u.material_id, 'name', m.name, 'amount', u.amount, 'unit', m.unit
          ) ORDER BY m.name)
          FROM notebook_batch_usage u JOIN cabinet_materials m ON m.id = u.material_id
          WHERE u.batch_id = b.id), '[]'::json) AS usage
      FROM notebook_batches b JOIN notebook_versions v ON v.id = b.version_id
      WHERE v.formula_id = ${id}
      ORDER BY b.mixed_on DESC, b.created_at DESC`,
  ]);
  const formula = formulas[0];
  if (!formula) return null;

  const byVersion = new Map<string, NotebookBatch[]>();
  for (const b of batches) {
    const batch: NotebookBatch = {
      id: String(b.id),
      versionId: String(b.version_id),
      mixedOn: day(b.mixed_on),
      sizeMl: Number(b.size_ml),
      concentrationPercent: Number(b.concentration_percent),
      macerationDays: Number(b.maceration_days),
      usage: list<Row>(b.usage).map((u) => ({
        materialId: String(u.materialId),
        name: String(u.name),
        amount: Number(u.amount),
        unit: (u.unit === "ml" ? "ml" : "g") as CabinetUnit,
      })),
      smellNotes: list<Row>(b.smell_notes).map(
        (n): SmellNote => ({
          id: String(n.id),
          checkpoint: n.checkpoint as SmellCheckpoint,
          rating: n.rating === null || n.rating === undefined ? undefined : Number(n.rating),
          notes: String(n.notes ?? ""),
          notedOn: day(n.notedOn),
        })
      ),
      createdAt: iso(b.created_at),
    };
    byVersion.set(batch.versionId, [...(byVersion.get(batch.versionId) ?? []), batch]);
  }

  return {
    id: String(formula.id),
    name: String(formula.name),
    createdAt: iso(formula.created_at),
    updatedAt: iso(formula.updated_at),
    versions: versions.map(
      (v): NotebookVersion => ({
        id: String(v.id),
        versionNumber: Number(v.version_number),
        source: v.source as VersionSource,
        changeNote: String(v.change_note ?? ""),
        formula: (typeof v.formula === "string" ? JSON.parse(v.formula) : v.formula) as Formula,
        createdAt: iso(v.created_at),
        batches: byVersion.get(String(v.id)) ?? [],
      })
    ),
  };
}

/** Saves a formula as a new notebook entry, as version 1. Returns its id. */
export async function createNotebookFormula({ formula, source }: NewFormulaInput): Promise<string> {
  const rows = await getSql()`
    WITH f AS (INSERT INTO notebook_formulas (name) VALUES (${formula.name}) RETURNING id)
    INSERT INTO notebook_versions (formula_id, version_number, source, formula)
    SELECT id, 1, ${source}::text, ${JSON.stringify(formula)}::jsonb FROM f
    RETURNING formula_id`;
  return String(rows[0].formula_id);
}

/** Adds the next version. Returns false when the formula doesn't exist. */
export async function addVersion(formulaId: string, { formula, source, changeNote }: NewVersionInput): Promise<boolean> {
  try {
    const rows = await getSql()`
      WITH v AS (
        INSERT INTO notebook_versions (formula_id, version_number, source, change_note, formula)
        SELECT f.id,
               COALESCE((SELECT max(version_number) FROM notebook_versions WHERE formula_id = f.id), 0) + 1,
               ${source}::text, ${changeNote}::text, ${JSON.stringify(formula)}::jsonb
        FROM notebook_formulas f WHERE f.id = ${formulaId}
        RETURNING formula_id
      )
      UPDATE notebook_formulas SET updated_at = now() WHERE id IN (SELECT formula_id FROM v) RETURNING id`;
    return rows.length > 0;
  } catch (error) {
    if (code(error) === "23505") throw new VersionConflictError();
    throw error;
  }
}

export async function renameNotebookFormula(id: string, name: string): Promise<boolean> {
  const rows = await getSql()`UPDATE notebook_formulas SET name = ${name}, updated_at = now() WHERE id = ${id} RETURNING id`;
  return rows.length > 0;
}

export async function deleteNotebookFormula(id: string): Promise<boolean> {
  const rows = await getSql()`DELETE FROM notebook_formulas WHERE id = ${id} RETURNING id`;
  return rows.length > 0;
}

export interface StoredVersion {
  id: string;
  formulaId: string;
  versionNumber: number;
  formula: Formula;
}

export async function getVersion(id: string): Promise<StoredVersion | null> {
  const rows = await getSql()`SELECT id, formula_id, version_number, formula FROM notebook_versions WHERE id = ${id}`;
  const row = rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    formulaId: String(row.formula_id),
    versionNumber: Number(row.version_number),
    formula: (typeof row.formula === "string" ? JSON.parse(row.formula) : row.formula) as Formula,
  };
}

/** The newest 30 smell notes of a version's batches, oldest first, for the AI revision prompt. */
export async function versionSmellNotes(versionId: string): Promise<Array<{ checkpoint: SmellCheckpoint; rating?: number; notes: string }>> {
  const rows = await getSql()`
    SELECT checkpoint, rating, notes FROM (
      SELECT n.checkpoint, n.rating, n.notes, n.noted_on, n.created_at FROM notebook_smell_notes n
      JOIN notebook_batches b ON b.id = n.batch_id
      WHERE b.version_id = ${versionId}
      ORDER BY n.noted_on DESC, n.created_at DESC
      LIMIT 30
    ) newest
    ORDER BY noted_on, created_at`;
  return rows.map((r) => ({
    checkpoint: r.checkpoint as SmellCheckpoint,
    rating: r.rating === null || r.rating === undefined ? undefined : Number(r.rating),
    notes: String(r.notes ?? ""),
  }));
}

/**
 * Logs a batch and, in the same statement, subtracts `deduct` from the cabinet and records it,
 * so the batch and the stock change can't half-happen. Never takes more than is on hand.
 * Returns false when the version doesn't exist.
 */
export async function createBatch(
  versionId: string,
  batch: NewBatchInput,
  deduct: Array<{ materialId: string; amount: number }>
): Promise<boolean> {
  const usage = JSON.stringify(deduct.map((d) => ({ material_id: d.materialId, amount: d.amount })));
  const rows = await getSql()`
    WITH v AS (SELECT id, formula_id FROM notebook_versions WHERE id = ${versionId}),
    b AS (
      INSERT INTO notebook_batches (version_id, mixed_on, size_ml, concentration_percent, maceration_days)
      SELECT id, ${batch.mixedOn}::date, ${batch.sizeMl}::numeric, ${batch.concentrationPercent}::numeric, ${batch.macerationDays}::integer FROM v
      RETURNING id
    ),
    wanted AS (
      SELECT x.material_id, x.amount FROM json_to_recordset(${usage}::json) AS x(material_id uuid, amount numeric)
    ),
    taken AS (
      SELECT m.id, LEAST(ROUND(w.amount, 2), m.amount) AS amount
      FROM wanted w JOIN cabinet_materials m ON m.id = w.material_id
      WHERE m.amount IS NOT NULL AND EXISTS (SELECT 1 FROM b)
    ),
    subtracted AS (
      UPDATE cabinet_materials m SET amount = m.amount - t.amount, updated_at = now()
      FROM taken t WHERE m.id = t.id AND t.amount > 0
      RETURNING m.id
    ),
    recorded AS (
      INSERT INTO notebook_batch_usage (batch_id, material_id, amount)
      SELECT b.id, t.id, t.amount FROM b, taken t WHERE t.amount > 0
      RETURNING material_id
    ),
    touched AS (
      UPDATE notebook_formulas SET updated_at = now()
      WHERE id IN (SELECT formula_id FROM v) AND EXISTS (SELECT 1 FROM b)
      RETURNING id
    )
    SELECT id FROM b`;
  return rows.length > 0;
}

/** Deletes a batch; with `restoreStock`, puts the cabinet stock it used back. Returns its formula id. */
export async function deleteBatch(id: string, restoreStock: boolean): Promise<string | null> {
  const rows = await getSql()`
    WITH del AS (DELETE FROM notebook_batches WHERE id = ${id} RETURNING id, version_id),
    used AS (
      SELECT material_id, amount FROM notebook_batch_usage
      WHERE batch_id = ${id} AND ${restoreStock}::boolean AND EXISTS (SELECT 1 FROM del)
    ),
    restored AS (
      UPDATE cabinet_materials m SET amount = LEAST(m.amount + u.amount, 100000), updated_at = now()
      FROM used u WHERE m.id = u.material_id AND m.amount IS NOT NULL
      RETURNING m.id
    ),
    touched AS (
      UPDATE notebook_formulas f SET updated_at = now()
      FROM notebook_versions v, del WHERE v.id = del.version_id AND f.id = v.formula_id
      RETURNING f.id
    )
    SELECT id FROM touched`;
  return rows[0] ? String(rows[0].id) : null;
}

/**
 * Saves a smell note. A fixed checkpoint (fresh, 1 week, 4 weeks) has one note per batch, so
 * saving it again replaces it; extra notes are always added. Returns the formula id.
 */
export async function saveSmellNote(batchId: string, note: SmellNoteInput): Promise<string | null> {
  const rows = await getSql()`
    WITH b AS (
      SELECT b.id, v.formula_id FROM notebook_batches b JOIN notebook_versions v ON v.id = b.version_id
      WHERE b.id = ${batchId}
    ),
    saved AS (
      INSERT INTO notebook_smell_notes (batch_id, checkpoint, rating, notes, noted_on)
      SELECT id, ${note.checkpoint}::text, ${note.rating}::smallint, ${note.notes}::text, ${note.notedOn}::date FROM b
      ON CONFLICT (batch_id, checkpoint) WHERE checkpoint <> 'extra'
      DO UPDATE SET rating = EXCLUDED.rating, notes = EXCLUDED.notes, noted_on = EXCLUDED.noted_on
      RETURNING id
    )
    UPDATE notebook_formulas SET updated_at = now()
    WHERE id IN (SELECT formula_id FROM b) AND EXISTS (SELECT 1 FROM saved)
    RETURNING id`;
  return rows[0] ? String(rows[0].id) : null;
}

/** The result must keep a rating or some words (enforced by the database too). */
export class EmptySmellNoteError extends Error {
  constructor() {
    super("Add a rating or a few words.");
    this.name = "EmptySmellNoteError";
  }
}

export async function updateSmellNote(
  id: string,
  patch: Partial<Omit<SmellNoteInput, "checkpoint">>
): Promise<string | null> {
  const has = (key: keyof typeof patch) => patch[key] !== undefined;
  try {
    const rows = await getSql()`
      WITH n AS (
        UPDATE notebook_smell_notes SET
          rating   = CASE WHEN ${has("rating")}  THEN ${patch.rating ?? null}::smallint ELSE rating END,
          notes    = CASE WHEN ${has("notes")}   THEN ${patch.notes ?? ""}            ELSE notes END,
          noted_on = CASE WHEN ${has("notedOn")} THEN ${patch.notedOn ?? null}::date  ELSE noted_on END
        WHERE id = ${id}
        RETURNING batch_id
      )
      UPDATE notebook_formulas f SET updated_at = now()
      FROM notebook_batches b, notebook_versions v, n
      WHERE b.id = n.batch_id AND v.id = b.version_id AND f.id = v.formula_id
      RETURNING f.id`;
    return rows[0] ? String(rows[0].id) : null;
  } catch (error) {
    if (code(error) === "23514") throw new EmptySmellNoteError();
    throw error;
  }
}

export async function deleteSmellNote(id: string): Promise<string | null> {
  const rows = await getSql()`
    WITH n AS (DELETE FROM notebook_smell_notes WHERE id = ${id} RETURNING batch_id)
    UPDATE notebook_formulas f SET updated_at = now()
    FROM notebook_batches b, notebook_versions v, n
    WHERE b.id = n.batch_id AND v.id = b.version_id AND f.id = v.formula_id
    RETURNING f.id`;
  return rows[0] ? String(rows[0].id) : null;
}
