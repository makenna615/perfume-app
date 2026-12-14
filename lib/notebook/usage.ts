// What a batch takes from the cabinet. Pure and shared: the "Log a batch" preview and the
// server use this same function, so what you're shown is exactly what gets subtracted.

import type { CabinetMaterial, FormulaIngredient } from "@/types";
import { analyzeFormula, dilutionLabel, roundUp } from "@/lib/cabinet/match";

export interface UsageLine {
  /** The formula's name for the material. */
  ingredientName: string;
  /** The cabinet bottle it comes from, or undefined when you don't own it. */
  material?: CabinetMaterial;
  /** How much of that bottle the batch uses (its unit), rounded up to 0.01. */
  uses?: number;
  /** How much will be left, or undefined when the amount on hand isn't recorded. */
  left?: number;
  /** True when there isn't enough: everything left is used. */
  short: boolean;
}

/** One line per formula material, in formula order. */
export function batchUsage(
  ingredients: FormulaIngredient[],
  cabinet: CabinetMaterial[],
  sizeMl: number,
  concentrationPercent: number
): UsageLine[] {
  const concentrate = (sizeMl * concentrationPercent) / 100;
  const taken = new Map<string, number>();
  return analyzeFormula(ingredients, cabinet, concentrate).rows.map((row) => {
    const stock = row.stock;
    if (!stock) return { ingredientName: row.ingredient.ingredientName, short: false };
    const uses = roundUp(stock.needed);
    const { material } = stock;
    if (material.amount === undefined) return { ingredientName: row.ingredient.ingredientName, material, uses, short: false };
    // Two formula names can map to the same bottle: count what earlier lines already took.
    const before = material.amount - (taken.get(material.id) ?? 0);
    const used = Math.min(uses, Math.max(0, before));
    taken.set(material.id, (taken.get(material.id) ?? 0) + used);
    return {
      ingredientName: row.ingredient.ingredientName,
      material,
      uses,
      left: Math.round((before - used) * 100) / 100,
      short: uses > before + 1e-9,
    };
  });
}

/** Per cabinet material, the total to subtract (only materials with a recorded amount). */
export function deductions(lines: UsageLine[]): Array<{ materialId: string; amount: number }> {
  const totals = new Map<string, number>();
  for (const line of lines) {
    if (!line.material || line.uses === undefined || line.material.amount === undefined) continue;
    totals.set(line.material.id, (totals.get(line.material.id) ?? 0) + line.uses);
  }
  return [...totals].map(([materialId, amount]) => ({ materialId, amount: Math.round(amount * 100) / 100 })).filter((d) => d.amount > 0);
}

/** "Ambroxan (10% in DPG)" or "Hedione". */
export function bottleLabel(material: CabinetMaterial): string {
  return material.dilutionPercent >= 100 ? material.name : `${material.name} (${dilutionLabel(material)})`;
}
