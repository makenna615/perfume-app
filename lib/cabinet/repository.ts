import "server-only";
import type { CabinetMaterial, CabinetUnit, NoteRole } from "@/types";
import { getSql } from "@/lib/db/client";
import type { BulkMaterial, CabinetMaterialInput, CabinetMaterialPatch } from "@/lib/cabinet/model";

type Row = Record<string, unknown>;

const optionalNumber = (value: unknown) => (value === null || value === undefined ? undefined : Number(value));

function toMaterial(row: Row): CabinetMaterial {
  const links = Array.isArray(row.links) ? row.links.filter((l): l is string => typeof l === "string") : [];
  return {
    id: String(row.id),
    name: String(row.name),
    dilutionPercent: Number(row.dilution_percent),
    solvent: String(row.solvent ?? ""),
    amount: optionalNumber(row.amount),
    unit: (row.unit === "ml" ? "ml" : "g") as CabinetUnit,
    role: (row.role ?? undefined) as NoteRole | undefined,
    family: String(row.family ?? ""),
    safetyNote: String(row.safety_note ?? ""),
    supplier: String(row.supplier ?? ""),
    pricePaid: optionalNumber(row.price_paid),
    priceQuantity: optionalNumber(row.price_quantity),
    notes: String(row.notes ?? ""),
    links,
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

export class DuplicateCabinetMaterialError extends Error {
  constructor() {
    super("That material is already in your cabinet at this dilution.");
    this.name = "DuplicateCabinetMaterialError";
  }
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: string }).code === "23505");
}

export async function listCabinet(): Promise<CabinetMaterial[]> {
  const rows = await getSql()`
    SELECT m.*,
      COALESCE((SELECT json_agg(l.name ORDER BY l.created_at, l.name) FROM cabinet_links l WHERE l.material_id = m.id), '[]'::json) AS links
    FROM cabinet_materials m
    ORDER BY lower(m.name), m.dilution_percent DESC`;
  return rows.map(toMaterial);
}

export async function getCabinetMaterial(id: string): Promise<CabinetMaterial | null> {
  const rows = await getSql()`
    SELECT m.*,
      COALESCE((SELECT json_agg(l.name ORDER BY l.created_at, l.name) FROM cabinet_links l WHERE l.material_id = m.id), '[]'::json) AS links
    FROM cabinet_materials m
    WHERE m.id = ${id}`;
  return rows[0] ? toMaterial(rows[0]) : null;
}

/** The given materials (unknown ids are ignored), for composing from the cabinet. */
export async function getCabinetMaterials(ids: string[]): Promise<CabinetMaterial[]> {
  if (ids.length === 0) return [];
  const rows = await getSql()`
    SELECT m.*,
      COALESCE((SELECT json_agg(l.name ORDER BY l.created_at, l.name) FROM cabinet_links l WHERE l.material_id = m.id), '[]'::json) AS links
    FROM cabinet_materials m
    WHERE m.id = ANY(${ids}::uuid[])
    ORDER BY lower(m.name), m.dilution_percent DESC`;
  return rows.map(toMaterial);
}

export async function createCabinetMaterial(input: CabinetMaterialInput): Promise<CabinetMaterial> {
  try {
    const rows = await getSql()`
      INSERT INTO cabinet_materials
        (name, dilution_percent, solvent, amount, unit, role, family, safety_note, supplier, price_paid, price_quantity, notes)
      VALUES
        (${input.name}, ${input.dilutionPercent}, ${input.solvent}, ${input.amount}, ${input.unit}, ${input.role},
         ${input.family}, ${input.safetyNote}, ${input.supplier}, ${input.pricePaid}, ${input.priceQuantity}, ${input.notes})
      RETURNING *, '[]'::json AS links`;
    return toMaterial(rows[0]);
  } catch (error) {
    if (isUniqueViolation(error)) throw new DuplicateCabinetMaterialError();
    throw error;
  }
}

/** Adds many names at once in one statement. Ones already in the cabinet are skipped. */
export async function createCabinetMaterials(items: BulkMaterial[]): Promise<{ created: CabinetMaterial[]; skipped: string[] }> {
  const payload = JSON.stringify(items.map((i) => ({ name: i.name, dilution_percent: i.dilutionPercent, solvent: i.solvent })));
  const rows = await getSql()`
    INSERT INTO cabinet_materials (name, dilution_percent, solvent)
    SELECT x.name, x.dilution_percent, x.solvent
    FROM json_to_recordset(${payload}::json) AS x(name text, dilution_percent numeric, solvent text)
    ON CONFLICT (lower(name), dilution_percent) DO NOTHING
    RETURNING *, '[]'::json AS links`;
  const created = rows.map(toMaterial);
  const createdKeys = new Set(created.map((m) => `${m.name.toLowerCase()}|${m.dilutionPercent}`));
  const skipped = items.filter((i) => !createdKeys.has(`${i.name.toLowerCase()}|${i.dilutionPercent}`)).map((i) => i.name);
  return { created, skipped };
}

export async function updateCabinetMaterial(id: string, patch: CabinetMaterialPatch): Promise<CabinetMaterial | null> {
  const has = (key: keyof CabinetMaterialPatch) => patch[key] !== undefined;
  try {
    const rows = await getSql()`
      UPDATE cabinet_materials SET
        name             = CASE WHEN ${has("name")}            THEN ${patch.name ?? ""}                     ELSE name END,
        dilution_percent = CASE WHEN ${has("dilutionPercent")} THEN ${patch.dilutionPercent ?? 100}::numeric ELSE dilution_percent END,
        -- A neat material has no solvent, whichever fields this edit sends.
        solvent          = CASE
                             WHEN (CASE WHEN ${has("dilutionPercent")} THEN ${patch.dilutionPercent ?? 100}::numeric ELSE dilution_percent END) >= 100 THEN ''
                             WHEN ${has("solvent")} THEN ${patch.solvent ?? ""}
                             ELSE solvent
                           END,
        amount           = CASE WHEN ${has("amount")}          THEN ${patch.amount ?? null}::numeric        ELSE amount END,
        unit             = CASE WHEN ${has("unit")}            THEN ${patch.unit ?? "g"}                    ELSE unit END,
        role             = CASE WHEN ${has("role")}            THEN ${patch.role ?? null}                   ELSE role END,
        family           = CASE WHEN ${has("family")}          THEN ${patch.family ?? ""}                   ELSE family END,
        safety_note      = CASE WHEN ${has("safetyNote")}      THEN ${patch.safetyNote ?? ""}               ELSE safety_note END,
        supplier         = CASE WHEN ${has("supplier")}        THEN ${patch.supplier ?? ""}                 ELSE supplier END,
        price_paid       = CASE WHEN ${has("pricePaid")}       THEN ${patch.pricePaid ?? null}::numeric     ELSE price_paid END,
        price_quantity   = CASE WHEN ${has("priceQuantity")}   THEN ${patch.priceQuantity ?? null}::numeric ELSE price_quantity END,
        notes            = CASE WHEN ${has("notes")}           THEN ${patch.notes ?? ""}                    ELSE notes END,
        updated_at       = now()
      WHERE id = ${id}
      RETURNING id`;
    return rows[0] ? getCabinetMaterial(id) : null;
  } catch (error) {
    if (isUniqueViolation(error)) throw new DuplicateCabinetMaterialError();
    throw error;
  }
}

export async function deleteCabinetMaterial(id: string): Promise<boolean> {
  const rows = await getSql()`DELETE FROM cabinet_materials WHERE id = ${id} RETURNING id`;
  return rows.length > 0;
}

/**
 * Links a formula's name for a material to a cabinet material ("I own this"). A name links to
 * one material: linking it again moves it. Returns the updated material, or null if it's gone.
 */
export async function linkName(materialId: string, name: string, key: string): Promise<CabinetMaterial | null> {
  const rows = await getSql()`
    INSERT INTO cabinet_links (name_key, name, material_id)
    SELECT ${key}, ${name}, id FROM cabinet_materials WHERE id = ${materialId}
    ON CONFLICT (name_key) DO UPDATE SET name = EXCLUDED.name, material_id = EXCLUDED.material_id, created_at = now()
    RETURNING material_id`;
  return rows[0] ? getCabinetMaterial(materialId) : null;
}

export async function unlinkName(materialId: string, key: string): Promise<CabinetMaterial | null> {
  await getSql()`DELETE FROM cabinet_links WHERE name_key = ${key} AND material_id = ${materialId}`;
  return getCabinetMaterial(materialId);
}
