import { describe, expect, it } from "vitest";
import type { CabinetMaterial, FormulaIngredient } from "@/types";
import { batchUsage, bottleLabel, deductions } from "@/lib/notebook/usage";

function material(id: string, name: string, fields: Partial<CabinetMaterial> = {}): CabinetMaterial {
  return {
    id, name, dilutionPercent: 100, solvent: "", unit: "g", family: "", safetyNote: "", supplier: "", notes: "",
    links: [], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", ...fields,
  };
}
const ing = (ingredientName: string, percentage: number, dilution = "100%"): FormulaIngredient => ({
  ingredientId: ingredientName.toLowerCase(),
  ingredientName,
  percentage,
  dilution,
});

// 50 ml at 20% = 10 ml of concentrate.
const FORMULA = [ing("Hedione", 50), ing("Ambroxan", 10, "10%"), ing("Pink pepper CO2", 40)];

describe("batchUsage", () => {
  it("works out what each owned bottle gives, converting dilutions", () => {
    const cabinet = [material("h", "Hedione", { amount: 30 }), material("a", "Ambroxan", { amount: 2 })];
    const lines = batchUsage(FORMULA, cabinet, 50, 20);

    // Hedione: 5 ml neat. Ambroxan: 1 ml at 10% = 0.1 neat, taken from the neat bottle.
    expect(lines).toEqual([
      { ingredientName: "Hedione", material: cabinet[0], uses: 5, left: 25, short: false },
      { ingredientName: "Ambroxan", material: cabinet[1], uses: 0.1, left: 1.9, short: false },
      { ingredientName: "Pink pepper CO2", short: false },
    ]);
  });

  it("takes everything that's left when there isn't enough, and says so", () => {
    const cabinet = [material("h", "Hedione", { amount: 2 })];
    expect(batchUsage(FORMULA, cabinet, 50, 20)[0]).toMatchObject({ uses: 5, left: 0, short: true });
  });

  it("can't say what's left when the amount isn't recorded", () => {
    const cabinet = [material("h", "Hedione")];
    expect(batchUsage(FORMULA, cabinet, 50, 20)[0]).toEqual({ ingredientName: "Hedione", material: cabinet[0], uses: 5, short: false });
  });

  it("counts two formula names drawing on the same bottle", () => {
    const cabinet = [material("v", "Vetiver", { amount: 6, links: ["Vetiver Haiti"] })];
    const lines = batchUsage([ing("Vetiver", 40), ing("Vetiver Haiti", 60)], cabinet, 50, 20); // 4 + 6 ml
    expect(lines.map((l) => [l.uses, l.left, l.short])).toEqual([
      [4, 2, false],
      [6, 0, true],
    ]);
  });

  it("rounds up, so a batch is never short of what it needs", () => {
    const cabinet = [material("h", "Hedione", { amount: 10 })];
    expect(batchUsage([ing("Hedione", 100)], cabinet, 10, 10.003)[0].uses).toBe(1.01);
  });

  it("uses nothing for an empty batch", () => {
    const cabinet = [material("h", "Hedione", { amount: 10 })];
    expect(batchUsage(FORMULA, cabinet, 0, 20)[0]).toMatchObject({ uses: 0, left: 10 });
  });
});

describe("deductions", () => {
  it("totals per bottle, skipping unowned and unrecorded ones", () => {
    const cabinet = [
      material("v", "Vetiver", { amount: 100, links: ["Vetiver Haiti"] }),
      material("h", "Hedione"),
    ];
    const lines = batchUsage([ing("Vetiver", 30), ing("Vetiver Haiti", 20), ing("Hedione", 30), ing("Rose", 20)], cabinet, 50, 20);
    expect(deductions(lines)).toEqual([{ materialId: "v", amount: 5 }]);
  });

  it("leaves out bottles the batch doesn't use", () => {
    const lines = batchUsage([ing("Hedione", 100)], [material("h", "Hedione", { amount: 5 })], 0, 20);
    expect(deductions(lines)).toEqual([]);
  });
});

describe("bottleLabel", () => {
  it("names the dilution of a diluted bottle", () => {
    expect(bottleLabel(material("a", "Ambroxan", { dilutionPercent: 10, solvent: "DPG" }))).toBe("Ambroxan (10% in DPG)");
    expect(bottleLabel(material("h", "Hedione"))).toBe("Hedione");
  });
});
