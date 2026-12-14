import { describe, expect, it } from "vitest";
import {
  formulaTotal,
  parseDeleteBatch,
  parseFormula,
  parseNewBatch,
  parseNewFormula,
  parseNewVersion,
  parseRename,
  parseRevision,
  parseSmellNote,
  parseSmellNotePatch,
} from "@/lib/notebook/model";

const ing = (ingredientName: string, percentage: number, extra: Record<string, unknown> = {}) => ({ ingredientName, percentage, ...extra });
const FORMULA = { name: "Lantern Rain", ingredients: [ing("Hedione", 60), ing("Iso E Super", 40)] };

describe("parseFormula", () => {
  it("keeps a valid formula, with ids made from the names", () => {
    const parsed = parseFormula({ ...FORMULA, olfactiveFamily: "Woody", maceration: "4 weeks", tips: ["Weigh it"], warnings: [] });
    expect(parsed).toEqual({
      ok: true,
      value: expect.objectContaining({
        name: "Lantern Rain",
        olfactiveFamily: "Woody",
        maceration: "4 weeks",
        tips: ["Weigh it"],
        ingredients: [
          expect.objectContaining({ ingredientId: "hedione", ingredientName: "Hedione", percentage: 60, dilution: "100%" }),
          expect.objectContaining({ ingredientId: "iso-e-super", ingredientName: "Iso E Super", percentage: 40 }),
        ],
      }),
    });
  });

  it("drops unknown fields, ids and dates sent by the browser", () => {
    const parsed = parseFormula({ ...FORMULA, id: "x", createdAt: "2020", secret: "<script>", __proto__: { polluted: true } });
    expect(parsed.ok && parsed.value).not.toHaveProperty("id");
    expect(parsed.ok && parsed.value).not.toHaveProperty("createdAt");
    expect(parsed.ok && parsed.value).not.toHaveProperty("secret");
  });

  it("caps text lengths", () => {
    const parsed = parseFormula({ ...FORMULA, name: "N".repeat(200), description: "d".repeat(5000), ingredients: [ing("M".repeat(300), 100, { reason: "r".repeat(900) })] });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.name).toHaveLength(80);
    expect(parsed.value.description).toHaveLength(600);
    expect(parsed.value.ingredients[0].ingredientName).toHaveLength(120);
    expect(parsed.value.ingredients[0].reason).toHaveLength(300);
  });

  it("accepts totals within rounding of 100%", () => {
    expect(parseFormula({ name: "x", ingredients: [ing("A", 33.33), ing("B", 33.33), ing("C", 33.33)] }).ok).toBe(true); // 99.99
    expect(parseFormula({ name: "x", ingredients: [ing("A", 50.03), ing("B", 50)] }).ok).toBe(true); // 100.03
  });

  it("only keeps known dilutions, layers and cost tiers", () => {
    const parsed = parseFormula({ name: "x", ingredients: [ing("A", 50, { dilution: "50%", role: "crown", costTier: "cheap" }), ing("B", 50, { role: "Heart" })] });
    expect(parsed.ok && parsed.value.ingredients[0]).toMatchObject({ dilution: "100%", role: undefined, costTier: undefined });
    expect(parsed.ok && parsed.value.ingredients[1].role).toBe("middle"); // the app calls the middle layer "Heart"
  });

  it.each([
    ["no formula", undefined, "A formula is required."],
    ["no name", { ingredients: FORMULA.ingredients }, "The formula needs a name."],
    ["a blank name", { ...FORMULA, name: "   " }, "The formula needs a name."],
    ["no materials", { name: "x", ingredients: [] }, "Add at least one material."],
    ["materials not a list", { name: "x", ingredients: "Hedione" }, "Add at least one material."],
    ["too many materials", { name: "x", ingredients: Array.from({ length: 31 }, (_, i) => ing(`M${i}`, 100 / 31)) }, "A formula can have at most 30 materials."],
    ["a material with no name", { name: "x", ingredients: [ing(" ", 100)] }, "Every material needs a name."],
    ["an unusable name", { name: "x", ingredients: [ing("!!!", 100)] }, "“!!!” isn't a usable material name."],
    ["the same material twice", { name: "x", ingredients: [ing("Hedione", 50), ing("hedione", 50)] }, "hedione is listed twice. List each material once."],
    ["a 0% material", { name: "x", ingredients: [ing("A", 0), ing("B", 100)] }, "A needs a percentage above 0 and at most 100."],
    ["a negative material", { name: "x", ingredients: [ing("A", -5), ing("B", 105)] }, "A needs a percentage above 0 and at most 100."],
    ["a percentage as text", { name: "x", ingredients: [ing("A", "100" as unknown as number)] }, "A needs a percentage above 0 and at most 100."],
    ["not adding up to 100", { name: "x", ingredients: [ing("A", 60), ing("B", 30)] }, "Percentages must add up to 100% (they add up to 90%)."],
    ["just over the rounding allowance", { name: "x", ingredients: [ing("A", 50.06), ing("B", 50)] }, "Percentages must add up to 100% (they add up to 100.06%)."],
  ])("rejects %s", (_label, value, error) => {
    expect(parseFormula(value)).toEqual({ ok: false, error });
  });
});

describe("formulaTotal", () => {
  it("hides floating-point noise and ignores non-numbers", () => {
    expect(formulaTotal([{ percentage: 0.1 }, { percentage: 0.2 }])).toBe(0.3);
    expect(formulaTotal([{ percentage: 50 }, { percentage: NaN }])).toBe(50);
  });
});

describe("parseNewFormula / parseNewVersion", () => {
  it("defaults a new formula's source to Compose", () => {
    expect(parseNewFormula({ formula: FORMULA })).toMatchObject({ ok: true, value: { source: "compose" } });
    expect(parseNewFormula({ formula: FORMULA, source: "import" })).toMatchObject({ ok: true, value: { source: "import" } });
    expect(parseNewFormula({ formula: FORMULA, source: "ai" })).toEqual({ ok: false, error: "Invalid source." });
  });

  it("needs a known source for a version and trims its change note", () => {
    expect(parseNewVersion({ formula: FORMULA, source: "manual", changeNote: `  ${"n".repeat(400)}  ` })).toMatchObject({
      ok: true,
      value: { source: "manual", changeNote: "n".repeat(300) },
    });
    expect(parseNewVersion({ formula: FORMULA })).toEqual({ ok: false, error: "Invalid source." });
    expect(parseNewVersion({ formula: FORMULA, source: "import" })).toEqual({ ok: false, error: "Invalid source." });
    expect(parseNewVersion({ formula: FORMULA, source: "ai", changeNote: 5 })).toEqual({ ok: false, error: "Invalid note." });
    expect(parseNewVersion(null)).toEqual({ ok: false, error: "A formula is required." });
  });
});

describe("parseRename", () => {
  it("needs a name, capped at 80 characters", () => {
    expect(parseRename({ name: " Rain " })).toEqual({ ok: true, value: { name: "Rain" } });
    expect(parseRename({ name: "x".repeat(100) })).toMatchObject({ ok: true, value: { name: "x".repeat(80) } });
    expect(parseRename({ name: "" })).toEqual({ ok: false, error: "The formula needs a name." });
    expect(parseRename("Rain")).toEqual({ ok: false, error: "The formula needs a name." });
  });
});

describe("parseNewBatch", () => {
  const BATCH = { mixedOn: "2026-12-13", sizeMl: 30, concentrationPercent: 18, macerationDays: 28 };

  it("reads a batch, not subtracting from the cabinet unless asked", () => {
    expect(parseNewBatch(BATCH)).toEqual({ ok: true, value: { ...BATCH, deduct: false } });
    expect(parseNewBatch({ ...BATCH, deduct: true, sizeMl: 12.345 })).toEqual({ ok: true, value: { ...BATCH, sizeMl: 12.35, deduct: true } });
    expect(parseNewBatch({ ...BATCH, macerationDays: 0 })).toMatchObject({ ok: true });
  });

  it.each([
    ["no body", null, "Batch details are required."],
    ["an impossible date", { ...BATCH, mixedOn: "2026-02-30" }, "Enter the date you mixed it."],
    ["a date far in the past", { ...BATCH, mixedOn: "1999-12-31" }, "Enter the date you mixed it."],
    ["no size", { ...BATCH, sizeMl: 0 }, "Size must be more than 0 and at most 5000 ml."],
    ["a huge size", { ...BATCH, sizeMl: 5001 }, "Size must be more than 0 and at most 5000 ml."],
    ["a size as text", { ...BATCH, sizeMl: "30" }, "Size must be more than 0 and at most 5000 ml."],
    ["no strength", { ...BATCH, concentrationPercent: 0 }, "Strength must be more than 0% and at most 100%."],
    ["over 100% strength", { ...BATCH, concentrationPercent: 101 }, "Strength must be more than 0% and at most 100%."],
    ["part days", { ...BATCH, macerationDays: 1.5 }, "Maceration must be a whole number of days from 0 to 365."],
    ["over a year", { ...BATCH, macerationDays: 366 }, "Maceration must be a whole number of days from 0 to 365."],
    ["a non-boolean deduct", { ...BATCH, deduct: "yes" }, "Invalid choice for the cabinet."],
  ])("rejects %s", (_label, body, error) => {
    expect(parseNewBatch(body)).toEqual({ ok: false, error });
  });
});

describe("parseSmellNote / parseSmellNotePatch", () => {
  it("needs a rating or some words", () => {
    expect(parseSmellNote({ checkpoint: "week1", rating: 4, notedOn: "2026-12-20" })).toEqual({
      ok: true,
      value: { checkpoint: "week1", rating: 4, notes: "", notedOn: "2026-12-20" },
    });
    expect(parseSmellNote({ checkpoint: "extra", notes: "  Softer  ", notedOn: "2026-12-20" })).toMatchObject({ ok: true, value: { rating: null, notes: "Softer" } });
    expect(parseSmellNote({ checkpoint: "fresh", notes: "   ", notedOn: "2026-12-20" })).toEqual({ ok: false, error: "Add a rating or a few words." });
  });

  it.each([
    [{ checkpoint: "week2", rating: 3, notedOn: "2026-12-20" }, "Invalid checkpoint."],
    [{ checkpoint: "fresh", rating: 6, notedOn: "2026-12-20" }, "Rating must be from 1 to 5."],
    [{ checkpoint: "fresh", rating: 0, notedOn: "2026-12-20" }, "Rating must be from 1 to 5."],
    [{ checkpoint: "fresh", rating: 3.5, notedOn: "2026-12-20" }, "Rating must be from 1 to 5."],
    [{ checkpoint: "fresh", rating: 3, notes: 5, notedOn: "2026-12-20" }, "Invalid notes."],
    [{ checkpoint: "fresh", rating: 3 }, "Enter the date you smelled it."],
  ])("rejects %j", (body, error) => {
    expect(parseSmellNote(body)).toEqual({ ok: false, error });
  });

  it("caps notes at 2000 characters", () => {
    expect(parseSmellNote({ checkpoint: "fresh", notes: "n".repeat(3000), notedOn: "2026-12-20" })).toMatchObject({ ok: true, value: { notes: "n".repeat(2000) } });
  });

  it("patches only the fields sent; null clears the rating", () => {
    expect(parseSmellNotePatch({ rating: null })).toEqual({ ok: true, value: { rating: null } });
    expect(parseSmellNotePatch({ notes: "x", notedOn: "2026-12-21" })).toEqual({ ok: true, value: { notes: "x", notedOn: "2026-12-21" } });
    expect(parseSmellNotePatch({})).toEqual({ ok: false, error: "Nothing to update." });
    expect(parseSmellNotePatch({ notedOn: "yesterday" })).toEqual({ ok: false, error: "Enter the date you smelled it." });
    expect(parseSmellNotePatch({ rating: 9 })).toEqual({ ok: false, error: "Rating must be from 1 to 5." });
  });
});

describe("parseRevision", () => {
  it("uses smell notes by default, and the cabinet only when asked", () => {
    expect(parseRevision({ request: " more woody " })).toEqual({ ok: true, value: { request: "more woody", useNotes: true, cabinetOnly: false, allowPurchases: 0 } });
    expect(parseRevision({ request: "x", useNotes: false, cabinetOnly: true, allowPurchases: 3 })).toMatchObject({ ok: true, value: { useNotes: false, cabinetOnly: true, allowPurchases: 3 } });
  });

  it("treats an out-of-range purchase allowance as none", () => {
    expect(parseRevision({ request: "x", cabinetOnly: true, allowPurchases: 9 })).toMatchObject({ ok: true, value: { allowPurchases: 0 } });
  });

  it.each([
    [{}, "Describe what should change."],
    [{ request: "   " }, "Describe what should change."],
    [{ request: "x", useNotes: "yes" }, "Invalid choice for smell notes."],
    [{ request: "x", cabinetOnly: 1 }, "Invalid choice for the cabinet."],
  ])("rejects %j", (body, error) => {
    expect(parseRevision(body)).toEqual({ ok: false, error });
  });

  it("caps the request at 500 characters", () => {
    expect(parseRevision({ request: "r".repeat(900) })).toMatchObject({ ok: true, value: { request: "r".repeat(500) } });
  });
});

describe("parseDeleteBatch", () => {
  it("keeps the stock subtracted unless asked to put it back", () => {
    expect(parseDeleteBatch(null)).toEqual({ ok: true, value: { restoreStock: false } });
    expect(parseDeleteBatch({ restoreStock: true })).toEqual({ ok: true, value: { restoreStock: true } });
    expect(parseDeleteBatch({ restoreStock: "true" })).toEqual({ ok: false, error: "Invalid choice for the cabinet." });
  });
});
