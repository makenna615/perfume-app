import { describe, expect, it } from "vitest";
import type { CabinetMaterial, FormulaIngredient } from "@/types";
import {
  MAX_PURCHASES,
  analyzeFormula,
  checkStock,
  dilutionLabel,
  indexCabinet,
  materialKey,
  parseAllowPurchases,
  parseDilution,
  parsePastedMaterials,
  purchaseLabel,
  roundUp,
  shoppingListText,
} from "@/lib/cabinet/match";

let nextId = 0;
function material(name: string, fields: Partial<CabinetMaterial> = {}): CabinetMaterial {
  return {
    id: `m${++nextId}`,
    name,
    dilutionPercent: 100,
    solvent: "",
    unit: "g",
    family: "",
    safetyNote: "",
    supplier: "",
    notes: "",
    links: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...fields,
  };
}

const ingredient = (ingredientName: string, percentage: number, dilution = "100%"): FormulaIngredient => ({
  ingredientId: ingredientName.toLowerCase(),
  ingredientName,
  percentage,
  dilution,
});

describe("materialKey", () => {
  it.each([
    ["Bergamot oil FCF", "Bergamot FCF"],
    ["bergamot FCF", "BERGAMOT  FCF"],
    ["Labdanum abs.", "Labdanum absolute"],
    ["Ylang-ylang essential oil", "ylang ylang"],
    ["Jasmin absolue", "Jasmin abs"],
    ["Rose de Mai absolute", "Rosé de Mai absolute"], // accents
    ["Ambroxan 10% in DPG", "Ambroxan"],
    ["Ambroxan @ 1,5 %", "Ambroxan"],
    ["Hedione®", "Hedione"],
    ["Oil of cedarwood, Virginia", "Cedarwood Virginia oil"], // word order
  ])("treats %j and %j as the same material", (a, b) => {
    expect(materialKey(a)).toBe(materialKey(b));
    expect(materialKey(a)).not.toBe("");
  });

  it.each([
    ["Bergamot oil", "Bergamot oil FCF"], // FCF is a different material
    ["Hedione", "Hedione HC"],
    ["Vanilla CO2", "Vanilla absolute"],
    ["Phenylethyl alcohol", "Phenylethyl acetate"],
    ["Iso E Super", "Iso E Super Plus"],
  ])("keeps %j and %j apart", (a, b) => {
    expect(materialKey(a)).not.toBe(materialKey(b));
  });

  it("keeps 'alcohol' when it's part of the material's name", () => {
    expect(materialKey("Phenylethyl alcohol")).toBe("alcohol phenylethyl");
  });

  it.each(["", "   ", "oil", "essential oil", "10%", "in DPG", "---"])("is empty for %j", (name) => {
    expect(materialKey(name)).toBe("");
  });
});

describe("parseDilution", () => {
  it.each([
    ["100%", 100],
    ["10%", 10],
    ["1%", 1],
    ["0.5 %", 0.5],
    ["at 2,5%", 2.5],
    [undefined, 100],
    [null, 100],
    ["", 100],
    ["neat", 100],
    ["0%", 100], // nonsense → neat
    ["150%", 100],
  ])("%j → %d", (value, expected) => {
    expect(parseDilution(value)).toBe(expected);
  });
});

describe("dilutionLabel", () => {
  it.each([
    [{ dilutionPercent: 100, solvent: "" }, "Neat"],
    [{ dilutionPercent: 100, solvent: "DPG" }, "Neat"],
    [{ dilutionPercent: 10, solvent: "DPG" }, "10% in DPG"],
    [{ dilutionPercent: 0.25, solvent: "" }, "0.25%"],
    [{ dilutionPercent: 33.333, solvent: "" }, "33.33%"],
  ])("%j → %j", (value, expected) => {
    expect(dilutionLabel(value)).toBe(expected);
  });
});

describe("parsePastedMaterials", () => {
  it("reads one material per line, with optional dilution and solvent", () => {
    const text = "Bergamot oil FCF\n  Hedione  \r\nAmbroxan 10% in DPG\nCashmeran @ 1%\nCoumarin 10% in ethanol\nVanillin (10% in IPM)\n\n";

    expect(parsePastedMaterials(text)).toEqual([
      { name: "Bergamot oil FCF", dilutionPercent: 100, solvent: "" },
      { name: "Hedione", dilutionPercent: 100, solvent: "" },
      { name: "Ambroxan", dilutionPercent: 10, solvent: "DPG" },
      { name: "Cashmeran", dilutionPercent: 1, solvent: "" },
      { name: "Coumarin", dilutionPercent: 10, solvent: "Perfumer's alcohol" },
      { name: "Vanillin", dilutionPercent: 10, solvent: "IPM" },
    ]);
  });

  it("also splits on commas and semicolons", () => {
    expect(parsePastedMaterials("Hedione, Iso E Super; Galaxolide").map((m) => m.name)).toEqual([
      "Hedione",
      "Iso E Super",
      "Galaxolide",
    ]);
  });

  it("drops duplicates (same material and dilution) and lines with no material", () => {
    const parsed = parsePastedMaterials("Hedione\nhedione\nHedione 10%\noil\n10%\n---");
    expect(parsed.map((m) => [m.name, m.dilutionPercent])).toEqual([
      ["Hedione", 100],
      ["Hedione", 10],
    ]);
  });

  it("ignores a solvent on a neat material", () => {
    expect(parsePastedMaterials("Hedione in DPG")).toEqual([{ name: "Hedione", dilutionPercent: 100, solvent: "" }]);
  });

  it("caps names at 100 characters and the list at the maximum", () => {
    expect(parsePastedMaterials("x".repeat(150))[0].name).toHaveLength(100);
    const many = Array.from({ length: 150 }, (_, i) => `Material ${i}`).join("\n");
    expect(parsePastedMaterials(many)).toHaveLength(100);
    expect(parsePastedMaterials(many, 5)).toHaveLength(5);
  });
});

describe("indexCabinet", () => {
  it("finds materials by their own name and by linked names", () => {
    const vetiver = material("Vetiver", { links: ["Vetiver oil (Haiti)"] });
    const index = indexCabinet([vetiver]);

    expect(index.get(materialKey("vetiver oil"))).toEqual([vetiver]);
    expect(index.get(materialKey("Vetiver oil (Haiti)"))).toEqual([vetiver]);
    expect(index.get(materialKey("Vetiver Java"))).toBeUndefined();
  });

  it("groups the same material at several dilutions, without listing one twice", () => {
    const neat = material("Ambroxan", { links: ["Ambrox"] });
    const tenth = material("Ambroxan", { dilutionPercent: 10, links: ["Ambroxan"] });

    expect(indexCabinet([neat, tenth]).get("ambroxan")).toEqual([neat, tenth]);
  });
});

describe("checkStock", () => {
  it("is undefined when you don't own it", () => {
    expect(checkStock([], 1, 100)).toBeUndefined();
  });

  it("compares like with like at the same dilution", () => {
    const m = material("Hedione", { amount: 5 });
    expect(checkStock([m], 5, 100)).toEqual({ material: m, needed: 5, status: "enough" });
    expect(checkStock([m], 5.01, 100)).toMatchObject({ status: "short" });
  });

  it("converts between dilutions (1 ml at 10% = 0.1 g neat = 10 g at 1%)", () => {
    const neat = material("Ambroxan", { amount: 50 });
    const onePercent = material("Ambroxan", { dilutionPercent: 1, amount: 50 });

    expect(checkStock([neat], 1, 10)!.needed).toBeCloseTo(0.1);
    expect(checkStock([onePercent], 1, 10)!.needed).toBeCloseTo(10);
  });

  it("is 'unknown' when the amount on hand isn't recorded", () => {
    expect(checkStock([material("Hedione")], 1, 100)).toMatchObject({ status: "unknown", needed: 1 });
  });

  it("prefers a bottle with enough, then the formula's strength, then the most material", () => {
    const short = material("Ambroxan", { dilutionPercent: 10, amount: 0.1 });
    const enough = material("Ambroxan", { dilutionPercent: 1, amount: 100 });
    expect(checkStock([short, enough], 1, 10)!.material).toBe(enough);

    const sameStrength = material("Ambroxan", { dilutionPercent: 10, amount: 5 });
    const otherStrength = material("Ambroxan", { amount: 5 });
    expect(checkStock([otherStrength, sameStrength], 1, 10)!.material).toBe(sameStrength);

    const unknown = material("Ambroxan", { dilutionPercent: 10 });
    expect(checkStock([short, unknown], 1, 10)!.material).toBe(unknown);

    const less = material("Ambroxan", { amount: 0.01 });
    const more = material("Ambroxan", { dilutionPercent: 50, amount: 0.05 });
    expect(checkStock([less, more], 1, 10)).toMatchObject({ material: more, status: "short" });
  });

  it("doesn't call a floating-point rounding error 'short'", () => {
    expect(checkStock([material("Hedione", { amount: 0.3 })], 0.1 + 0.2, 100)!.status).toBe("enough");
  });
});

describe("analyzeFormula", () => {
  const formula = [
    ingredient("Bergamot oil FCF", 20),
    ingredient("Pink pepper CO2", 5),
    ingredient("Ambroxan", 10, "10%"),
    ingredient("Vetiver oil (Haiti)", 15),
    ingredient("Hedione", 50),
  ];

  it("marks what you own, what to buy, and what's short for the batch", () => {
    const bergamot = material("Bergamot FCF", { amount: 100 });
    const ambroxan = material("Ambroxan", { dilutionPercent: 10, solvent: "DPG", amount: 0.5 });
    const vetiver = material("Vetiver", { links: ["Vetiver oil (Haiti)"] });
    const hedione = material("Hedione", { amount: 2 });

    const result = analyzeFormula(formula, [bergamot, ambroxan, vetiver, hedione], 9); // 50 ml at 18%

    expect(result.ownedCount).toBe(4);
    expect(result.missing.map((r) => r.ingredient.ingredientName)).toEqual(["Pink pepper CO2"]);
    expect(result.short.map((r) => r.ingredient.ingredientName)).toEqual(["Ambroxan", "Hedione"]);
    const [b, , a, v, h] = result.rows;
    expect(b).toMatchObject({ amount: 1.8, dilution: 100, owned: [bergamot], stock: { status: "enough" } });
    expect(a).toMatchObject({ dilution: 10, owned: [ambroxan], stock: { status: "short" } });
    expect(a.amount).toBeCloseTo(0.9);
    expect(v.stock).toMatchObject({ material: vetiver, status: "unknown" });
    expect(h.stock).toMatchObject({ needed: 4.5, status: "short" });
  });

  it("with an empty cabinet, everything is to buy", () => {
    const result = analyzeFormula(formula, [], 9);
    expect(result.ownedCount).toBe(0);
    expect(result.missing).toHaveLength(5);
    expect(result.short).toEqual([]);
  });
});

describe("roundUp", () => {
  it.each([
    [0.001, 0.01],
    [0.36, 0.36],
    [0.361, 0.37],
    [1.8, 1.8],
    [0.1 + 0.2, 0.3],
    [0, 0],
  ])("%d → %d", (value, expected) => {
    expect(roundUp(value)).toBe(expected);
  });
});

describe("shoppingListText", () => {
  it("lists each material with at least the amount the batch needs", () => {
    const { missing } = analyzeFormula([ingredient("Pink pepper CO2", 5), ingredient("Fir balsam absolute", 4, "10%")], [], 9);

    expect(shoppingListText("Lantern Rain", "50 ml at 18%", missing)).toBe(
      [
        "Shopping list: Lantern Rain (50 ml at 18%)",
        "- Pink pepper CO2: at least 0.45 g",
        "- Fir balsam absolute: at least 0.04 g neat (0.36 ml at 10%)",
      ].join("\n")
    );
  });
});

describe("parseAllowPurchases", () => {
  it.each([0, 1, 2, 3, 4, 5])("accepts %i", (n) => {
    expect(parseAllowPurchases(n)).toBe(n);
  });

  it.each([
    ["more than the maximum", 6],
    ["a negative number", -1],
    ["a fraction", 2.5],
    ["a numeric string", "3"],
    ["infinity", Infinity],
    ["NaN", NaN],
    ["null", null],
    ["missing", undefined],
  ])("treats %s as none", (_label, value) => {
    expect(parseAllowPurchases(value)).toBe(0);
  });

  it("allows at most five", () => {
    expect(MAX_PURCHASES).toBe(5);
  });
});

describe("purchaseLabel", () => {
  it.each([
    [0, "Only what I own"],
    [1, "Up to 1 to buy"],
    [5, "Up to 5 to buy"],
  ])("%i → %s", (n, label) => {
    expect(purchaseLabel(n)).toBe(label);
  });
});
