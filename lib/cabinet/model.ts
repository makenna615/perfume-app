import type { CabinetUnit, NoteRole } from "@/types";
import { NOTE_ROLES, num, obj, oneOf, str } from "@/lib/ai/sanitize";
import { materialKey } from "@/lib/cabinet/match";

/** Field limits (the database enforces the same ones). */
export const CABINET_LIMITS = {
  name: 100,
  solvent: 40,
  family: 60,
  safetyNote: 300,
  supplier: 80,
  notes: 2000,
  quantity: 100_000,
  bulk: 100,
  linkName: 100,
} as const;

export const CABINET_UNITS: readonly CabinetUnit[] = ["g", "ml"];

/** Everything about a material the owner can set. */
export interface CabinetMaterialInput {
  name: string;
  dilutionPercent: number;
  solvent: string;
  amount: number | null;
  unit: CabinetUnit;
  role: NoteRole | null;
  family: string;
  safetyNote: string;
  supplier: string;
  pricePaid: number | null;
  priceQuantity: number | null;
  notes: string;
}

/** `undefined` = leave unchanged. */
export type CabinetMaterialPatch = Partial<CabinetMaterialInput>;

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A number in range (rounded to 0.01), null to clear, or `false` when invalid. */
function quantity(value: unknown, min: number, inclusiveMin = true): number | null | false {
  if (value === null || value === "") return null;
  const n = num(value, min, CABINET_LIMITS.quantity);
  if (n === undefined || (!inclusiveMin && n <= min)) return false;
  return round2(n);
}

function text(value: unknown, max: number): string | false {
  if (value === null) return "";
  if (typeof value !== "string") return false;
  return value.trim().slice(0, max);
}

function name(value: unknown): Parsed<string> {
  const n = str(value, CABINET_LIMITS.name);
  if (!n) return { ok: false, error: "A material name is required." };
  if (!materialKey(n)) return { ok: false, error: "That name doesn't identify a material." };
  return { ok: true, value: n };
}

function dilution(value: unknown): number | false {
  const n = num(value, 0, 100);
  return n === undefined || n <= 0 ? false : round2(n);
}

const MESSAGES = {
  dilutionPercent: "Dilution must be more than 0% and at most 100%.",
  amount: "Amount must be between 0 and 100000.",
  unit: "Unit must be g or ml.",
  role: "Role must be top, middle or base.",
  pricePaid: "Price must be between 0 and 100000.",
  priceQuantity: "The amount the price was for must be more than 0.",
  text: "Invalid text field.",
};

/** Validates one field of a material. Returns false when invalid. */
function field<K extends keyof CabinetMaterialInput>(key: K, value: unknown): CabinetMaterialInput[K] | false {
  switch (key) {
    case "dilutionPercent":
      return dilution(value) as CabinetMaterialInput[K] | false;
    case "amount":
      return quantity(value, 0) as CabinetMaterialInput[K] | false;
    case "pricePaid":
      return quantity(value, 0) as CabinetMaterialInput[K] | false;
    case "priceQuantity":
      return quantity(value, 0, false) as CabinetMaterialInput[K] | false;
    case "unit":
      return (oneOf(value, CABINET_UNITS) ?? false) as CabinetMaterialInput[K] | false;
    case "role":
      return (value === null || value === "" ? null : (oneOf(value, NOTE_ROLES) ?? false)) as CabinetMaterialInput[K] | false;
    case "solvent":
      return text(value, CABINET_LIMITS.solvent) as CabinetMaterialInput[K] | false;
    case "family":
      return text(value, CABINET_LIMITS.family) as CabinetMaterialInput[K] | false;
    case "safetyNote":
      return text(value, CABINET_LIMITS.safetyNote) as CabinetMaterialInput[K] | false;
    case "supplier":
      return text(value, CABINET_LIMITS.supplier) as CabinetMaterialInput[K] | false;
    case "notes":
      return text(value, CABINET_LIMITS.notes) as CabinetMaterialInput[K] | false;
    default:
      return false;
  }
}

const EDITABLE = [
  "dilutionPercent",
  "solvent",
  "amount",
  "unit",
  "role",
  "family",
  "safetyNote",
  "supplier",
  "pricePaid",
  "priceQuantity",
  "notes",
] as const satisfies readonly (keyof CabinetMaterialInput)[];

function errorFor(key: (typeof EDITABLE)[number]): string {
  return key in MESSAGES ? MESSAGES[key as keyof typeof MESSAGES] : MESSAGES.text;
}

/** A neat material has no solvent. */
function withSolventRule<T extends { dilutionPercent?: number; solvent?: string }>(value: T): T {
  return value.dilutionPercent === 100 ? { ...value, solvent: "" } : value;
}

/** Validates the body of POST /api/cabinet. Unknown fields are ignored. */
export function parseNewMaterial(body: unknown): Parsed<CabinetMaterialInput> {
  const b = obj(body);
  if (!b) return { ok: false, error: "Invalid request body." };
  const n = name(b.name);
  if (!n.ok) return n;

  const value: CabinetMaterialInput = {
    name: n.value,
    dilutionPercent: 100,
    solvent: "",
    amount: null,
    unit: "g",
    role: null,
    family: "",
    safetyNote: "",
    supplier: "",
    pricePaid: null,
    priceQuantity: null,
    notes: "",
  };
  for (const key of EDITABLE) {
    if (b[key] === undefined) continue;
    const parsed = field(key, b[key]);
    if (parsed === false) return { ok: false, error: errorFor(key) };
    (value as unknown as Record<string, unknown>)[key] = parsed;
  }
  return { ok: true, value: withSolventRule(value) };
}

/** Validates the body of PATCH /api/cabinet/[id]. Only listed fields can change. */
export function parseMaterialPatch(body: unknown): Parsed<CabinetMaterialPatch> {
  const b = obj(body);
  if (!b) return { ok: false, error: "Invalid request body." };
  const patch: CabinetMaterialPatch = {};
  if (b.name !== undefined) {
    const n = name(b.name);
    if (!n.ok) return n;
    patch.name = n.value;
  }
  for (const key of EDITABLE) {
    if (b[key] === undefined) continue;
    const parsed = field(key, b[key]);
    if (parsed === false) return { ok: false, error: errorFor(key) };
    (patch as Record<string, unknown>)[key] = parsed;
  }
  if (Object.keys(patch).length === 0) return { ok: false, error: "Nothing to update." };
  return { ok: true, value: withSolventRule(patch) };
}

export interface BulkMaterial {
  name: string;
  dilutionPercent: number;
  solvent: string;
}

/** Validates the body of POST /api/cabinet/bulk: { materials: [{ name, dilutionPercent?, solvent? }] }. */
export function parseBulk(body: unknown): Parsed<BulkMaterial[]> {
  const list = obj(body)?.materials;
  if (!Array.isArray(list) || list.length === 0) return { ok: false, error: "Add at least one material." };
  if (list.length > CABINET_LIMITS.bulk) {
    return { ok: false, error: `Add at most ${CABINET_LIMITS.bulk} materials at a time.` };
  }
  const out: BulkMaterial[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const parsed = parseNewMaterial({
      name: obj(item)?.name,
      dilutionPercent: obj(item)?.dilutionPercent,
      solvent: obj(item)?.solvent,
    });
    if (!parsed.ok) return { ok: false, error: `${parsed.error} (${String(obj(item)?.name ?? "").slice(0, 40) || "empty line"})` };
    const { name: n, dilutionPercent, solvent } = parsed.value;
    const key = `${n.toLowerCase()}|${dilutionPercent}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name: n, dilutionPercent, solvent });
  }
  return { ok: true, value: out };
}

/** Validates the body of POST/DELETE /api/cabinet/[id]/links: { name }. */
export function parseLinkName(body: unknown): Parsed<{ name: string; key: string }> {
  const n = str(obj(body)?.name, CABINET_LIMITS.linkName);
  const key = n ? materialKey(n) : "";
  if (!n || !key) return { ok: false, error: "A material name is required." };
  return { ok: true, value: { name: n, key } };
}
