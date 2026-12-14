import type { CabinetMaterial, FormulaIngredient } from "@/types";

/**
 * Matching formula materials to the ingredient cabinet, plus the stock maths. Pure functions,
 * shared by the browser (badges, shopping list), the server (Compose rules) and, next, the lab
 * notebook (batches use the same matches and amounts).
 */

// Words that don't change which material is meant ("Bergamot oil FCF" = "Bergamot FCF").
const FILLER = new Set(["oil", "oils", "essential", "eo", "pure", "the", "of", "and"]);
// Common abbreviations, so "Labdanum abs." = "Labdanum absolute".
const ABBREVIATIONS: Record<string, string> = { abs: "absolute", absolu: "absolute", absolue: "absolute", ext: "extract" };
// "in DPG", "in perfumer's alcohol"… describe a dilution, not the material.
const SOLVENT_PHRASE =
  /\b(?:in|with)\s+(?:dpg|ipm|tec|ethanol|(?:perfumer'?s\s+)?alcohol|dipropylene\s+glycol|isopropyl\s+myristate|triethyl\s+citrate)\b/g;
const PERCENT = /(\d+(?:[.,]\d+)?)\s*%/;

/**
 * A normalised key for a material name: case, accents, punctuation, word order, dilution
 * mentions and filler words are ignored. Returns "" when nothing identifying is left.
 */
export function materialKey(name: string): string {
  const text = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // strip accents
    .toLowerCase()
    .replace(SOLVENT_PHRASE, " ")
    .replace(new RegExp(PERCENT.source, "g"), " ");
  const tokens = text
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((token) => ABBREVIATIONS[token] ?? token)
    .filter((token) => !FILLER.has(token));
  return [...new Set(tokens)].sort().join(" ");
}

/** "Neat", or "10% in DPG". */
export function dilutionLabel(material: Pick<CabinetMaterial, "dilutionPercent" | "solvent">): string {
  if (material.dilutionPercent >= 100) return "Neat";
  return `${Number(material.dilutionPercent.toFixed(2))}%${material.solvent ? ` in ${material.solvent}` : ""}`;
}

/**
 * Composing from the cabinet: the most materials you don't own a formula may add. Formulas use
 * 6–12 materials, so more than this would no longer be a formula from your cabinet.
 */
export const MAX_PURCHASES = 5;

/** A whole number from 0 to MAX_PURCHASES; anything else means none (only what you own). */
export function parseAllowPurchases(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_PURCHASES ? value : 0;
}

/** "Only what I own", "Up to 1 to buy", "Up to 3 to buy". */
export function purchaseLabel(allowPurchases: number): string {
  return allowPurchases > 0 ? `Up to ${allowPurchases} to buy` : "Only what I own";
}

/** "10%" → 10. Anything missing or out of range means neat (100). */
export function parseDilution(value?: string | null): number {
  const match = value ? PERCENT.exec(value) : null;
  const n = match ? Number(match[1].replace(",", ".")) : NaN;
  return n > 0 && n <= 100 ? n : 100;
}

export interface PastedMaterial {
  name: string;
  dilutionPercent: number;
  solvent: string;
}

const SOLVENT_NAMES: Record<string, string> = {
  dpg: "DPG",
  ipm: "IPM",
  tec: "TEC",
  ethanol: "Perfumer's alcohol",
  alcohol: "Perfumer's alcohol",
};

/**
 * Parses a pasted list: one material per line (or comma-separated), with an optional dilution
 * and solvent, e.g. "Ambroxan 10% in DPG". Duplicates (same material and dilution) are dropped.
 */
export function parsePastedMaterials(text: string, max = 100): PastedMaterial[] {
  const out: PastedMaterial[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n|[,;]/)) {
    const solventMatch = /\b(?:in|with)\s+(dpg|ipm|tec|ethanol|(?:perfumer'?s\s+)?alcohol)\b/i.exec(line);
    const solventWord = solventMatch?.[1].toLowerCase().split(/\s+/).pop() ?? "";
    const dilutionPercent = parseDilution(line);
    const name = line
      .replace(solventMatch?.[0] ?? "", " ")
      .replace(new RegExp(PERCENT.source, "g"), " ")
      .replace(/(?:^|\s)(?:@|at|dil\.?|diluted)(?=\s|$)/gi, " ")
      .replace(/[()[\]]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 100);
    const key = materialKey(name);
    if (!key || seen.has(`${key}|${dilutionPercent}`)) continue;
    seen.add(`${key}|${dilutionPercent}`);
    out.push({ name, dilutionPercent, solvent: dilutionPercent < 100 ? (SOLVENT_NAMES[solventWord] ?? "") : "" });
    if (out.length >= max) break;
  }
  return out;
}

/** Every cabinet material, findable by its own name and by any name linked to it. */
export function indexCabinet(materials: CabinetMaterial[]): Map<string, CabinetMaterial[]> {
  const index = new Map<string, CabinetMaterial[]>();
  const add = (name: string, material: CabinetMaterial) => {
    const key = materialKey(name);
    if (!key) return;
    const list = index.get(key) ?? [];
    if (!list.includes(material)) list.push(material);
    index.set(key, list);
  };
  for (const material of materials) {
    add(material.name, material);
    for (const link of material.links) add(link, material);
  }
  return index;
}

export interface StockCheck {
  /** The stock bottle to use. */
  material: CabinetMaterial;
  /** How much of that bottle the batch needs, in its unit (1 ml ≈ 1 g). */
  needed: number;
  status: "enough" | "short" | "unknown";
}

/**
 * Which of the owned bottles to use for `amount` (ml, at `dilution`%), and whether there's
 * enough. A bottle at a different strength is converted: 1 ml at 10% = 0.1 ml neat = 10 ml at 1%.
 * Prefers a bottle with enough, then one at the formula's strength, then the most material on hand.
 */
export function checkStock(owned: CabinetMaterial[], amount: number, dilution: number): StockCheck | undefined {
  if (owned.length === 0) return undefined;
  const pure = (amount * dilution) / 100;
  const rank = { enough: 0, unknown: 1, short: 2 } as const;
  return owned
    .map((material): StockCheck => {
      const needed = pure / (material.dilutionPercent / 100);
      const status = material.amount === undefined ? "unknown" : material.amount + 1e-9 >= needed ? "enough" : "short";
      return { material, needed, status };
    })
    .sort(
      (a, b) =>
        rank[a.status] - rank[b.status] ||
        Number(b.material.dilutionPercent === dilution) - Number(a.material.dilutionPercent === dilution) ||
        ((b.material.amount ?? 0) * b.material.dilutionPercent - (a.material.amount ?? 0) * a.material.dilutionPercent)
    )[0];
}

export interface IngredientAnalysis {
  ingredient: FormulaIngredient;
  /** ml of the material, at the formula's dilution, for this batch. */
  amount: number;
  /** The formula's dilution for this material (100 = neat). */
  dilution: number;
  /** Matching cabinet materials (any dilution); empty when you'd need to buy it. */
  owned: CabinetMaterial[];
  stock?: StockCheck;
}

export interface FormulaAnalysis {
  rows: IngredientAnalysis[];
  ownedCount: number;
  missing: IngredientAnalysis[];
  short: IngredientAnalysis[];
}

/** Which formula materials you own, which to buy, and whether you have enough for the batch. */
export function analyzeFormula(
  ingredients: FormulaIngredient[],
  materials: CabinetMaterial[],
  concentrateMl: number
): FormulaAnalysis {
  const index = indexCabinet(materials);
  const rows = ingredients.map((ingredient): IngredientAnalysis => {
    const amount = (concentrateMl * ingredient.percentage) / 100;
    const dilution = parseDilution(ingredient.dilution);
    const owned = index.get(materialKey(ingredient.ingredientName)) ?? [];
    return { ingredient, amount, dilution, owned, stock: checkStock(owned, amount, dilution) };
  });
  return {
    rows,
    ownedCount: rows.filter((row) => row.owned.length > 0).length,
    missing: rows.filter((row) => row.owned.length === 0),
    short: rows.filter((row) => row.stock?.status === "short"),
  };
}

/** Rounds up to 2 decimals, so a shopping amount is never below what the batch needs. */
export function roundUp(value: number): number {
  return Math.ceil(value * 100 - 1e-9) / 100 || 0; // "|| 0" turns -0 into 0
}

/** Plain-text shopping list, e.g. for pasting into a supplier's order form. */
export function shoppingListText(formulaName: string, batch: string, missing: IngredientAnalysis[]): string {
  return [
    `Shopping list: ${formulaName} (${batch})`,
    ...missing.map(({ ingredient, amount, dilution }) =>
      dilution < 100
        ? `- ${ingredient.ingredientName}: at least ${roundUp((amount * dilution) / 100)} g neat (${roundUp(amount)} ml at ${dilution}%)`
        : `- ${ingredient.ingredientName}: at least ${roundUp(amount)} g`
    ),
  ].join("\n");
}

/** How a cabinet material is described to the AI, e.g. "Ambroxan (at 10% in DPG)". */
export function describeForPrompt(material: CabinetMaterial): string {
  if (material.dilutionPercent >= 100) return material.name;
  return `${material.name} (at ${material.dilutionPercent}%${material.solvent ? ` in ${material.solvent}` : ""})`;
}

/** Names in a formula that aren't any of the given cabinet materials (by name or link). */
export function unownedNames(ingredients: FormulaIngredient[], materials: CabinetMaterial[]): string[] {
  const index = indexCabinet(materials);
  return ingredients.map((i) => i.ingredientName).filter((name) => !index.has(materialKey(name)));
}
