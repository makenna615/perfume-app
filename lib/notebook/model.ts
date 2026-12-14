// Validation for the lab notebook API. Pure: shared by the routes and the browser.

import type { BuilderMode, Confidence, CostTier, Formula, FormulaIngredient, OptimizationMode, SmellCheckpoint, VersionSource } from "@/types";
import { CONFIDENCE, COST_TIERS, noteRole, obj, oneOf, slug, str, strArr } from "@/lib/ai/sanitize";
import { DILUTIONS, MAX_INGREDIENTS } from "@/lib/ai/formula";
import { parseAllowPurchases } from "@/lib/cabinet/match";
import { isDate } from "@/lib/notebook/schedule";

export const NOTEBOOK_LIMITS = {
  name: 80,
  ingredientName: 120,
  changeNote: 300,
  smellNotes: 2000,
  revisionRequest: 500,
  batchSizeMl: 5000,
  macerationDays: 365,
} as const;

/** Percentages of a saved version must add up to 100 within this much (rounding). */
export const TOTAL_TOLERANCE = 0.05;

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** A real date in a sensible range (the database can't store every date JavaScript accepts). */
const isNotebookDate = (value: unknown): value is string => isDate(value) && value >= "2000-01-01" && value <= "2100-12-31";

const MODES: readonly BuilderMode[] = ["vibe", "ingredients", "inspired"];
const OPTIMIZATIONS: readonly OptimizationMode[] = ["balanced", "longevity", "projection"];

/** Sum of a formula's percentages, rounded to hide floating-point noise. */
export function formulaTotal(ingredients: Pick<FormulaIngredient, "percentage">[]): number {
  return round(ingredients.reduce((sum, i) => sum + (isNumber(i.percentage) ? i.percentage : 0), 0), 2);
}

function ingredients(value: unknown): Parsed<FormulaIngredient[]> {
  if (!Array.isArray(value) || value.length === 0) return fail("Add at least one material.");
  if (value.length > MAX_INGREDIENTS) return fail(`A formula can have at most ${MAX_INGREDIENTS} materials.`);
  const seen = new Set<string>();
  const out: FormulaIngredient[] = [];
  for (const raw of value) {
    const item = obj(raw);
    const name = str(item?.ingredientName, NOTEBOOK_LIMITS.ingredientName);
    if (!item || !name) return fail("Every material needs a name.");
    const id = slug(name);
    if (!id) return fail(`“${name}” isn't a usable material name.`);
    if (seen.has(id)) return fail(`${name} is listed twice. List each material once.`);
    seen.add(id);
    // Checked after rounding, so a trace amount can't be stored as 0%.
    const percentage = isNumber(item.percentage) ? round(item.percentage, 2) : 0;
    if (percentage <= 0 || percentage > 100) {
      return fail(`${name} needs a percentage above 0 and at most 100.`);
    }
    out.push({
      ingredientId: id,
      ingredientName: name,
      percentage,
      role: noteRole(item.role),
      dilution: oneOf(item.dilution, DILUTIONS) ?? "100%",
      reason: str(item.reason, 300),
      substitutes: strArr(item.substitutes, 3),
      costTier: oneOf(item.costTier, COST_TIERS) as CostTier | undefined,
      safetyNote: str(item.safetyNote, 300),
    });
  }
  const total = formulaTotal(out);
  if (Math.abs(total - 100) > TOTAL_TOLERANCE) return fail(`Percentages must add up to 100% (they add up to ${total}%).`);
  return { ok: true, value: out };
}

/**
 * A formula as the browser sends it (from Compose, an edit, or an AI proposal). Only known
 * fields are kept, every text is capped, and the percentages must add up to 100%.
 */
export function parseFormula(value: unknown): Parsed<Formula> {
  const raw = obj(value);
  if (!raw) return fail("A formula is required.");
  const name = str(raw.name, NOTEBOOK_LIMITS.name);
  if (!name) return fail("The formula needs a name.");
  const parsed = ingredients(raw.ingredients);
  if (!parsed.ok) return parsed;

  const timeline = obj(raw.timeline);
  const concentration = obj(raw.recommendedConcentration);
  const percent = concentration && isNumber(concentration.percent) && concentration.percent >= 1 && concentration.percent <= 40 ? concentration.percent : undefined;
  const reference = obj(raw.reference);
  const refNotes = obj(reference?.notes);

  return {
    ok: true,
    value: {
      name,
      mode: oneOf(raw.mode, MODES),
      input: str(raw.input, 400),
      concept: str(raw.concept, 400),
      olfactiveFamily: str(raw.olfactiveFamily, 60),
      description: str(raw.description, 600),
      inspiration: str(raw.inspiration, 400),
      optimizationMode: oneOf(raw.optimizationMode, OPTIMIZATIONS),
      ingredients: parsed.value,
      timeline: timeline
        ? { opening: str(timeline.opening, 300), heart: str(timeline.heart, 300), drydown: str(timeline.drydown, 300) }
        : undefined,
      recommendedConcentration: percent
        ? { type: str(concentration!.type, 40) ?? "Eau de Parfum", percent, why: str(concentration!.why, 300) }
        : undefined,
      maceration: str(raw.maceration, 400),
      tips: strArr(raw.tips, 5, 300),
      warnings: strArr(raw.warnings, 6, 300),
      suggestedAdditions: (Array.isArray(raw.suggestedAdditions) ? raw.suggestedAdditions : [])
        .map(obj)
        .filter((item): item is Record<string, unknown> => Boolean(item && str(item.name)))
        .slice(0, 3)
        .map((item) => ({ name: str(item.name, 100)!, role: noteRole(item.role), why: str(item.why, 300) })),
      reference:
        reference && str(reference.name)
          ? {
              name: str(reference.name, 120)!,
              brand: str(reference.brand, 120),
              notes: { top: strArr(refNotes?.top, 8), middle: strArr(refNotes?.middle, 8), base: strArr(refNotes?.base, 8) },
              confidence: oneOf(reference.confidence, CONFIDENCE) as Confidence | undefined,
            }
          : undefined,
      keyDifferences: strArr(raw.keyDifferences, 4, 300),
    },
  };
}

function changeNote(value: unknown): Parsed<string> {
  if (value === undefined || value === null) return { ok: true, value: "" };
  if (typeof value !== "string") return fail("Invalid note.");
  return { ok: true, value: value.trim().slice(0, NOTEBOOK_LIMITS.changeNote) };
}

export interface NewFormulaInput {
  formula: Formula;
  source: Extract<VersionSource, "compose" | "import">;
}

/** POST /api/notebook: { formula, source?: "compose" | "import" } */
export function parseNewFormula(body: unknown): Parsed<NewFormulaInput> {
  const b = obj(body);
  if (!b) return fail("A formula is required.");
  const formula = parseFormula(b.formula);
  if (!formula.ok) return formula;
  const source = b.source === undefined ? "compose" : oneOf(b.source, ["compose", "import"] as const);
  if (!source) return fail("Invalid source.");
  return { ok: true, value: { formula: formula.value, source } };
}

export interface NewVersionInput {
  formula: Formula;
  source: Extract<VersionSource, "compose" | "manual" | "ai">;
  changeNote: string;
}

/** POST /api/notebook/[id]/versions: { formula, source, changeNote? } */
export function parseNewVersion(body: unknown): Parsed<NewVersionInput> {
  const b = obj(body);
  if (!b) return fail("A formula is required.");
  const source = oneOf(b.source, ["compose", "manual", "ai"] as const);
  if (!source) return fail("Invalid source.");
  const formula = parseFormula(b.formula);
  if (!formula.ok) return formula;
  const note = changeNote(b.changeNote);
  if (!note.ok) return note;
  return { ok: true, value: { formula: formula.value, source, changeNote: note.value } };
}

/** PATCH /api/notebook/[id]: { name } */
export function parseRename(body: unknown): Parsed<{ name: string }> {
  const name = str(obj(body)?.name, NOTEBOOK_LIMITS.name);
  return name ? { ok: true, value: { name } } : fail("The formula needs a name.");
}

export interface NewBatchInput {
  mixedOn: string;
  sizeMl: number;
  concentrationPercent: number;
  macerationDays: number;
  /** Subtract the materials used from the cabinet. */
  deduct: boolean;
}

/** POST /api/notebook/versions/[id]/batches */
export function parseNewBatch(body: unknown): Parsed<NewBatchInput> {
  const b = obj(body);
  if (!b) return fail("Batch details are required.");
  if (!isNotebookDate(b.mixedOn)) return fail("Enter the date you mixed it.");
  // Checked after rounding to what the database stores, so 0.004 is refused rather than saved as 0.
  const sizeMl = isNumber(b.sizeMl) ? round(b.sizeMl, 2) : 0;
  const concentrationPercent = isNumber(b.concentrationPercent) ? round(b.concentrationPercent, 2) : 0;
  if (sizeMl <= 0 || sizeMl > NOTEBOOK_LIMITS.batchSizeMl) {
    return fail(`Size must be more than 0 and at most ${NOTEBOOK_LIMITS.batchSizeMl} ml.`);
  }
  if (concentrationPercent <= 0 || concentrationPercent > 100) {
    return fail("Strength must be more than 0% and at most 100%.");
  }
  if (!Number.isInteger(b.macerationDays) || (b.macerationDays as number) < 0 || (b.macerationDays as number) > NOTEBOOK_LIMITS.macerationDays) {
    return fail(`Maceration must be a whole number of days from 0 to ${NOTEBOOK_LIMITS.macerationDays}.`);
  }
  if (b.deduct !== undefined && typeof b.deduct !== "boolean") return fail("Invalid choice for the cabinet.");
  return {
    ok: true,
    value: {
      mixedOn: b.mixedOn,
      sizeMl,
      concentrationPercent,
      macerationDays: b.macerationDays as number,
      deduct: b.deduct === true,
    },
  };
}

export interface SmellNoteInput {
  checkpoint: SmellCheckpoint;
  rating: number | null;
  notes: string;
  notedOn: string;
}

function rating(value: unknown): Parsed<number | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 5
    ? { ok: true, value: value as number }
    : fail("Rating must be from 1 to 5.");
}

function noteText(value: unknown): Parsed<string> {
  if (value === undefined || value === null) return { ok: true, value: "" };
  if (typeof value !== "string") return fail("Invalid notes.");
  return { ok: true, value: value.trim().slice(0, NOTEBOOK_LIMITS.smellNotes) };
}

/** POST /api/notebook/batches/[id]/notes: { checkpoint, rating?, notes?, notedOn } */
export function parseSmellNote(body: unknown): Parsed<SmellNoteInput> {
  const b = obj(body);
  if (!b) return fail("A note is required.");
  const checkpoint = oneOf(b.checkpoint, ["fresh", "week1", "week4", "extra"] as const);
  if (!checkpoint) return fail("Invalid checkpoint.");
  const r = rating(b.rating);
  if (!r.ok) return r;
  const notes = noteText(b.notes);
  if (!notes.ok) return notes;
  if (r.value === null && !notes.value) return fail("Add a rating or a few words.");
  if (!isNotebookDate(b.notedOn)) return fail("Enter the date you smelled it.");
  return { ok: true, value: { checkpoint, rating: r.value, notes: notes.value, notedOn: b.notedOn } };
}

/** PATCH /api/notebook/notes/[id]: { rating?, notes?, notedOn? } — the result must keep a rating or words. */
export function parseSmellNotePatch(body: unknown): Parsed<Partial<Omit<SmellNoteInput, "checkpoint">>> {
  const b = obj(body);
  if (!b) return fail("Nothing to update.");
  const out: Partial<Omit<SmellNoteInput, "checkpoint">> = {};
  if ("rating" in b) {
    const r = rating(b.rating);
    if (!r.ok) return r;
    out.rating = r.value;
  }
  if ("notes" in b) {
    const n = noteText(b.notes);
    if (!n.ok) return n;
    out.notes = n.value;
  }
  if ("notedOn" in b) {
    if (!isNotebookDate(b.notedOn)) return fail("Enter the date you smelled it.");
    out.notedOn = b.notedOn;
  }
  if (Object.keys(out).length === 0) return fail("Nothing to update.");
  return { ok: true, value: out };
}

export interface RevisionInput {
  request: string;
  useNotes: boolean;
  /** Compose only from the cabinet (plus up to `allowPurchases` to buy). */
  cabinetOnly: boolean;
  allowPurchases: number;
}

/** POST /api/notebook/versions/[id]/revise: { request, useNotes?, cabinetOnly?, allowPurchases? } */
export function parseRevision(body: unknown): Parsed<RevisionInput> {
  const b = obj(body);
  const request = str(b?.request, NOTEBOOK_LIMITS.revisionRequest);
  if (!b || !request) return fail("Describe what should change.");
  if (b.useNotes !== undefined && typeof b.useNotes !== "boolean") return fail("Invalid choice for smell notes.");
  if (b.cabinetOnly !== undefined && typeof b.cabinetOnly !== "boolean") return fail("Invalid choice for the cabinet.");
  return {
    ok: true,
    value: {
      request,
      useNotes: b.useNotes !== false,
      cabinetOnly: b.cabinetOnly === true,
      allowPurchases: parseAllowPurchases(b.allowPurchases),
    },
  };
}

/** DELETE /api/notebook/batches/[id]: { restoreStock?: boolean } (body optional) */
export function parseDeleteBatch(body: unknown): Parsed<{ restoreStock: boolean }> {
  const b = obj(body);
  if (b?.restoreStock !== undefined && typeof b.restoreStock !== "boolean") return fail("Invalid choice for the cabinet.");
  return { ok: true, value: { restoreStock: b?.restoreStock === true } };
}
