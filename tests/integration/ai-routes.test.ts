import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as buildFormula } from "@/app/api/builder/generate/route";
import { POST as searchPerfumes } from "@/app/api/perfumes/search/route";
import { GET as searchMaterials } from "@/app/api/ingredients/search/route";
import { AIServiceError } from "@/lib/ai/types";
import type { Formula, MaterialSearchResult, SimilarSearchResult } from "@/types";
import { fakeAI } from "../support/fake-ai";
import { json, request } from "../support/requests";

vi.mock("@/lib/ai/factory", async () => {
  const { fakeAI } = await import("../support/fake-ai");
  return { getAIService: () => fakeAI };
});

type Body<T> = { success: boolean; data?: T; error?: string };
beforeEach(() => fakeAI.reset());

const build = async (body: unknown) => buildFormula(await request("/api/builder/generate", { method: "POST", body }));
const formulaOf = async (res: Response) => (await json<Body<Formula>>(res)).data!;
const tenths = (n: number) => Math.round(n * 10);

/** Small deterministic PRNG, so the property test below is reproducible. */
function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("POST /api/builder/generate", () => {
  it.each([
    { reason: "missing mode", body: { input: "rainy forest" } },
    { reason: "unknown mode", body: { mode: "remix", input: "rainy forest" } },
    { reason: "missing input", body: { mode: "vibe" } },
    { reason: "blank input", body: { mode: "vibe", input: "   " } },
    { reason: "non-string input", body: { mode: "vibe", input: 42 } },
  ])("answers 400 for $reason without calling the AI", async ({ body }) => {
    const res = await build(body);
    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({ success: false, error: "Mode and input are required" });
    expect(fakeAI.calls).toHaveLength(0);
  });

  it("needs at least two materials in ingredients mode", async () => {
    const res = await build({ mode: "ingredients", input: "bergamot, , " });
    expect(res.status).toBe(400);
    expect(fakeAI.calls).toHaveLength(0);
  });

  it("sends at most 400 characters of user input to the model", async () => {
    fakeAI.onJSON("formula", { ingredients: [{ name: "Iso E Super", percentage: 100 }] });

    const res = await build({ mode: "vibe", input: `  ${"a".repeat(399)}bc  ` });

    expect((await formulaOf(res)).input).toBe(`${"a".repeat(399)}b`);
    expect(fakeAI.calls[0].prompt).toContain(`${"a".repeat(399)}b`);
    expect(fakeAI.calls[0].prompt).not.toContain("bc");
  });

  it("splits ingredients mode on commas and new lines, max 20 materials", async () => {
    fakeAI.onJSON("formula", { ingredients: [{ name: "Hedione", percentage: 1 }] });
    const materials = Array.from({ length: 25 }, (_, i) => `material-${i}`);

    await build({ mode: "ingredients", input: materials.slice(0, 12).join(", ") + "\n" + materials.slice(12).join("\n") });

    expect(fakeAI.calls[0].prompt).toContain("material-19");
    expect(fakeAI.calls[0].prompt).not.toContain("material-20");
  });

  it("defaults the optimisation to balanced and rejects unknown values", async () => {
    fakeAI.onJSON("formula", { ingredients: [{ name: "Hedione", percentage: 1 }] });
    expect((await formulaOf(await build({ mode: "vibe", input: "x", optimizationMode: "maximum" }))).optimizationMode).toBe("balanced");
    expect((await formulaOf(await build({ mode: "vibe", input: "x", optimizationMode: "Longevity" }))).optimizationMode).toBe("longevity");
  });

  it("normalises the model's formula: exact 100.0 total, no duplicates or zero entries, top → heart → base", async () => {
    fakeAI.onJSON("formula", {
      formulaName: "Rain on Cedar",
      ingredients: [
        { name: "Cedarwood Atlas", percentage: 30, role: "base" },
        { name: "Bergamot", percentage: 10, role: "top" },
        { name: "bergamot", percentage: 50, role: "top" }, // duplicate (same material)
        { name: "Hedione", percentage: 25, role: "heart" },
        { name: "Calone", percentage: 0, role: "top" }, // zero → dropped
        { name: "Ambroxan", percentage: -5, role: "base" }, // invalid → dropped
        { name: "", percentage: 10 }, // nameless → dropped
        { name: "Iso E Super", percentage: "15", role: "middle-base" },
      ],
    });

    const formula = await formulaOf(await build({ mode: "vibe", input: "rain on cedar" }));

    expect(formula.ingredients.map((i) => [i.ingredientName, i.role, i.percentage])).toEqual([
      ["Bergamot", "top", 12.5],
      ["Hedione", "middle", 31.3],
      ["Iso E Super", "middle", 18.8],
      ["Cedarwood Atlas", "base", 37.4], // absorbs the rounding drift (largest share)
    ]);
    expect(tenths(formula.ingredients.reduce((s, i) => s + i.percentage, 0))).toBe(1000);
  });

  it("always totals exactly 100.0% with one decimal place, for any model output (200 random formulas)", async () => {
    const random = mulberry32(20261212);
    for (let run = 0; run < 200; run += 1) {
      const count = 1 + Math.floor(random() * 18);
      const ingredients = Array.from({ length: count }, (_, i) => ({
        name: `Material ${i}`,
        percentage: Math.round(random() * 400) / 10 + 0.1,
        role: ["top", "middle", "base"][Math.floor(random() * 3)],
      }));
      fakeAI.onJSON("formula", { ingredients });

      const formula = await formulaOf(await build({ mode: "vibe", input: `run ${run}` }));
      const percentages = formula.ingredients.map((i) => i.percentage);

      expect(formula.ingredients).toHaveLength(count);
      expect(tenths(percentages.reduce((a, b) => a + b, 0)), `run ${run}`).toBe(1000);
      for (const p of percentages) {
        expect(p).toBeGreaterThan(0);
        expect(tenths(p) / 10).toBe(p); // one decimal place
      }
      const roles = formula.ingredients.map((i) => ({ top: 0, middle: 1, base: 2 })[i.role ?? "middle"]);
      expect(roles).toEqual([...roles].sort((a, b) => a - b));
    }
  });

  it("keeps trace materials at 0.1% instead of rounding them to zero", async () => {
    fakeAI.onJSON("formula", {
      ingredients: [
        { name: "Iso E Super", percentage: 99.95, role: "base" },
        { name: "Ethyl Maltol", percentage: 0.01, role: "middle" }, // 0.01% of the total → rounds to 0.0
      ],
    });

    const formula = await formulaOf(await build({ mode: "vibe", input: "x" }));

    expect(formula.ingredients.map((i) => [i.ingredientName, i.percentage])).toEqual([
      ["Ethyl Maltol", 0.1],
      ["Iso E Super", 99.9],
    ]);
  });

  it("caps an absurdly long model formula at 30 materials, still totalling exactly 100%", async () => {
    fakeAI.onJSON("formula", {
      ingredients: [
        { name: "Iso E Super", percentage: 90, role: "base" },
        ...Array.from({ length: 499 }, (_, i) => ({ name: `Trace ${i}`, percentage: 0.01, role: "top" })),
      ],
    });

    const formula = await formulaOf(await build({ mode: "vibe", input: "x" }));

    expect(formula.ingredients).toHaveLength(30);
    expect(tenths(formula.ingredients.reduce((s, i) => s + i.percentage, 0))).toBe(1000);
    for (const i of formula.ingredients) expect(i.percentage).toBeGreaterThan(0);
  });

  it("caps and cleans the model's free text", async () => {
    fakeAI.onJSON("formula", {
      formulaName: "N".repeat(500),
      ingredients: [{ name: "Hedione", percentage: 5, dilution: "50%", costTier: "priceless", substitutes: ["a", "b", "c", "d"] }],
      tips: Array.from({ length: 9 }, (_, i) => `tip ${i}`),
      recommendedConcentration: { type: "EDP", percent: 95 }, // impossible → dropped
    });

    const formula = await formulaOf(await build({ mode: "vibe", input: "x" }));

    expect(formula.name).toHaveLength(80);
    expect(formula.ingredients[0]).toMatchObject({ dilution: "100%", substitutes: ["a", "b", "c"] });
    expect(formula.ingredients[0]).not.toHaveProperty("costTier");
    expect(formula.tips).toHaveLength(5);
    expect(formula.recommendedConcentration).toBeUndefined();
  });

  it.each([
    [{ ingredients: [] }],
    [{ ingredients: [{ name: "Hedione", percentage: 0 }] }],
    [{ ingredients: "Hedione 100%" }],
    [{}],
  ])("answers 502 when the model returns no usable formula: %j", async (raw) => {
    fakeAI.onJSON("formula", raw);
    const res = await build({ mode: "vibe", input: "x" });
    expect(res.status).toBe(502);
    expect(await json(res)).toEqual({ success: false, error: "The AI returned an empty formula. Please try again." });
  });

  it("passes on the AI service's status and message", async () => {
    fakeAI.onJSON("formula", () => {
      throw new AIServiceError("The AI is busy. Try again in a minute.", 429);
    });
    const res = await build({ mode: "vibe", input: "x" });
    expect(res.status).toBe(429);
    expect(await json(res)).toEqual({ success: false, error: "The AI is busy. Try again in a minute." });
  });

  it("hides unexpected internal errors", async () => {
    fakeAI.onJSON("formula", () => {
      throw new Error("OPENAI_API_KEY=sk-secret leaked in a stack trace");
    });
    const res = await build({ mode: "vibe", input: "x" });
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ success: false, error: "Failed to generate formula" });
    expect(text).not.toContain("sk-secret");
  });

  it("does not answer 200 to a body that isn't JSON", async () => {
    const res = await buildFormula(await request("/api/builder/generate", { method: "POST", body: "mode=vibe" }));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(fakeAI.calls).toHaveLength(0);
  });
});

describe("POST /api/perfumes/search", () => {
  const search = async (body: unknown) => searchPerfumes(await request("/api/perfumes/search", { method: "POST", body }));

  it.each([{ query: "Shalimar" }, { query: "", searchType: "perfume" }, { query: "x", searchType: "brand" }])(
    "answers 400 for %j",
    async (body) => {
      expect((await search(body)).status).toBe(400);
      expect(fakeAI.calls).toHaveLength(0);
    }
  );

  it("removes the reference perfume and duplicates, sorts by match and clamps fields", async () => {
    fakeAI.onJSON("similar-perfumes", {
      found: true,
      reference: { name: "Shalimar", brand: "Guerlain", releaseYear: 3000 },
      results: [
        { name: "Shalimar", brand: "guerlain", matchPercentage: 100 }, // the reference itself
        { name: "Habit Rouge", brand: "Guerlain", matchPercentage: 72, relationship: "flanker-ish" },
        { name: "Opium", brand: "YSL", matchPercentage: 88.6, relationship: "close-alternative", priceTier: "free" },
        { name: "Opium", brand: "YSL", matchPercentage: 10 }, // duplicate
        { name: "Bogus", brand: "X", matchPercentage: 150 }, // out of range → 0
        { brand: "No name" },
      ],
    });

    const res = await search({ query: "Shalimar", searchType: "perfume" });
    const data = (await json<Body<SimilarSearchResult>>(res)).data!;

    expect(data.found).toBe(true);
    expect(data.reference).toMatchObject({ name: "Shalimar", brand: "Guerlain" });
    expect(data.reference).not.toHaveProperty("releaseYear"); // year 3000 is rejected
    expect(data.results.map((r) => [r.name, r.matchPercentage, r.relationship, r.priceTier])).toEqual([
      ["Opium", 89, "close-alternative", undefined],
      ["Habit Rouge", 72, "same-family", undefined],
      ["Bogus", 0, "same-family", undefined],
    ]);
  });

  it("searches by notes (comma separated, max 12) with its own task", async () => {
    fakeAI.onJSON("notes-search", { results: [] });
    const notes = Array.from({ length: 15 }, (_, i) => `note${i}`).join(", ");

    const data = (await json<Body<SimilarSearchResult>>(await search({ query: notes, searchType: "notes" }))).data!;

    expect(data).toEqual({ found: false, reference: null, results: [] });
    expect(fakeAI.calls[0].prompt).toContain("- note11");
    expect(fakeAI.calls[0].prompt).not.toContain("note12");
  });

  it("reports not found when the model says so, even with results", async () => {
    fakeAI.onJSON("similar-perfumes", { found: false, results: [{ name: "Something", brand: "Someone" }] });
    const data = (await json<Body<SimilarSearchResult>>(await search({ query: "zzz", searchType: "perfume" }))).data!;
    expect(data.found).toBe(false);
  });

  it("hides unexpected internal errors", async () => {
    fakeAI.onJSON("similar-perfumes", () => {
      throw new TypeError("internal detail");
    });
    const res = await search({ query: "x", searchType: "perfume" });
    expect(res.status).toBe(500);
    expect(await json(res)).toEqual({ success: false, error: "Search failed. Please try again." });
  });
});

describe("GET /api/ingredients/search", () => {
  const find = async (q?: string) =>
    searchMaterials(await request(`/api/ingredients/search${q === undefined ? "" : `?q=${encodeURIComponent(q)}`}`));

  it.each([undefined, "", "   "])("answers 400 for q=%j", async (q) => {
    expect((await find(q)).status).toBe(400);
    expect(fakeAI.calls).toHaveLength(0);
  });

  it("returns cleaned, de-duplicated materials", async () => {
    fakeAI.onJSON("ingredient-search", {
      interpretation: "Fresh citrus materials",
      ingredients: [
        { name: "Bergamot", role: "top", type: "natural", typicalUsagePercent: 12 },
        { name: "bergamot", role: "top" }, // duplicate id
        { name: "Ambroxan", role: "base", type: "lab-made", typicalUsagePercent: 400 },
        { name: "Hedione", role: "heart" },
        { role: "top" }, // no name
        "not an object",
      ],
    });

    const res = await find("citrus");
    const data = (await json<Body<MaterialSearchResult>>(res)).data!;

    expect(data.query).toBe("citrus");
    expect(data.interpretation).toBe("Fresh citrus materials");
    expect(data.materials.map((m) => [m.id, m.role, m.type, m.volatility, m.typicalUsagePercent])).toEqual([
      ["bergamot", "top", "natural", "high", 12],
      ["ambroxan", "base", "natural", "low", undefined],
      ["hedione", "middle", "natural", "medium", undefined],
    ]);
  });

  it("passes on AI service errors", async () => {
    fakeAI.onJSON("ingredient-search", () => {
      throw new AIServiceError("AI is not configured.", 503);
    });
    const res = await find("rose");
    expect(res.status).toBe(503);
    expect(await json(res)).toEqual({ success: false, error: "AI is not configured." });
  });
});
