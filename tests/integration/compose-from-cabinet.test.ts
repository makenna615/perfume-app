import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as buildFormula } from "@/app/api/builder/generate/route";
import type { Formula } from "@/types";
import { fakeAI } from "../support/fake-ai";
import { setupTestDatabase } from "../support/test-db";
import { json, request } from "../support/requests";

vi.mock("@/lib/ai/factory", async () => {
  const { fakeAI } = await import("../support/fake-ai");
  return { getAIService: () => fakeAI };
});

const t = setupTestDatabase();
beforeEach(() => fakeAI.reset());

type Body<T> = { success: boolean; data?: T; error?: string };
const build = async (body: unknown) => buildFormula(await request("/api/builder/generate", { method: "POST", body }));
const MISSING_ID = "00000000-0000-4000-8000-000000000000";

/** Inserts with plain SQL (independent of the code under test). Returns the id. */
async function stock(name: string, dilution = 100, solvent = "", links: string[] = []) {
  const { rows } = await t.db.query<{ id: string }>(
    "INSERT INTO cabinet_materials (name, dilution_percent, solvent) VALUES ($1, $2, $3) RETURNING id",
    [name, dilution, solvent]
  );
  for (const link of links) {
    await t.db.query("INSERT INTO cabinet_links (name_key, name, material_id) VALUES ($1, $2, $3)", [
      link.toLowerCase(),
      link,
      rows[0].id,
    ]);
  }
  return rows[0].id;
}

const formulaUsing = (...names: string[]) => ({
  formulaName: "Test",
  ingredients: names.map((name) => ({ name, percentage: 10, role: "middle" })),
});

describe("composing from the cabinet", () => {
  it("sends exactly the picked materials, with their dilutions, and nothing else", async () => {
    const hedione = await stock("Hedione");
    const ambroxan = await stock("Ambroxan", 10, "DPG");
    const cashmeran = await stock("Cashmeran", 1);
    await stock("Not picked");
    fakeAI.onJSON("formula", formulaUsing("Hedione", "Ambroxan"));

    const res = await build({ mode: "ingredients", input: "", materialIds: [hedione, ambroxan, cashmeran] });
    const formula = (await json<Body<Formula>>(res)).data!;

    expect(res.status).toBe(200);
    const prompt = fakeAI.calls[0].prompt;
    expect(prompt).toContain("- Hedione\n");
    expect(prompt).toContain("- Ambroxan (at 10% in DPG)");
    expect(prompt).toContain("- Cashmeran (at 1%)");
    expect(prompt).not.toContain("Not picked");
    expect(prompt).toContain("Do not add materials the user did not list");
    expect(formula.input).toBe("Ambroxan, Cashmeran, Hedione");
    expect(formula.warnings).toEqual([]);
  });

  it("lets the model add up to two materials when allowed", async () => {
    const ids = [await stock("Hedione"), await stock("Iso E Super")];
    fakeAI.onJSON("formula", formulaUsing("Hedione", "Iso E Super", "Pink pepper CO2", "Ambrette seed"));

    const res = await build({ mode: "ingredients", materialIds: ids, allowPurchases: 2 });
    const formula = (await json<Body<Formula>>(res)).data!;

    expect(fakeAI.calls[0].prompt).toContain("You may add at most 2 materials they do not own");
    expect(formula.warnings).toEqual([]); // two extras were allowed
  });

  it("warns when the model uses more materials you don't own than allowed", async () => {
    const ids = [await stock("Hedione"), await stock("Iso E Super")];
    fakeAI.onJSON("formula", {
      ...formulaUsing("Hedione", "Iso E Super", "Pink pepper CO2"),
      warnings: ["Model's own warning"],
    });

    const formula = (await json<Body<Formula>>(await build({ mode: "ingredients", materialIds: ids }))).data!;

    expect(formula.warnings).toEqual([
      "Uses 1 material you didn't pick from your cabinet: Pink pepper CO2.",
      "Model's own warning",
    ]);
  });

  it("counts names you linked, and name variants, as owned", async () => {
    const ids = [await stock("Vetiver", 100, "", ["Vetiver oil (Haiti)"]), await stock("Bergamot FCF")];
    fakeAI.onJSON("formula", formulaUsing("Vetiver oil (Haiti)", "Bergamot oil FCF"));

    const formula = (await json<Body<Formula>>(await build({ mode: "ingredients", materialIds: ids }))).data!;

    expect(formula.warnings).toEqual([]);
  });

  it.each([
    [1, "1 material they do not own"],
    [3, "3 materials they do not own"],
    [5, "5 materials they do not own"],
  ])("lets you choose to allow %i to buy", async (allowPurchases, promptText) => {
    const ids = [await stock("Hedione"), await stock("Iso E Super")];
    const extras = ["A", "B", "C", "D", "E"].slice(0, allowPurchases);
    fakeAI.onJSON("formula", formulaUsing("Hedione", ...extras));

    const formula = (await json<Body<Formula>>(await build({ mode: "ingredients", materialIds: ids, allowPurchases }))).data!;

    expect(fakeAI.calls[0].prompt).toContain(`You may add at most ${promptText}`);
    expect(formula.warnings).toEqual([]); // exactly the allowed number of extras
  });

  it.each([
    ["a third extra", 2, ["Hedione", "A", "B", "C"], "Uses 3 materials you didn't pick from your cabinet: A, B, C."],
    ["a sixth extra", 5, ["Hedione", "A", "B", "C", "D", "E", "F"], "Uses 6 materials you didn't pick from your cabinet: A, B, C, D, E, F."],
    ["more than five falls back to none", 6, ["Hedione", "A"], "Uses 1 material you didn't pick from your cabinet: A."],
    ["a fraction falls back to none", 2.5, ["Hedione", "A"], "Uses 1 material you didn't pick from your cabinet: A."],
    ["a negative number falls back to none", -1, ["Hedione", "A"], "Uses 1 material you didn't pick from your cabinet: A."],
    ["a string falls back to none", "3", ["Hedione", "A"], "Uses 1 material you didn't pick from your cabinet: A."],
  ])("enforces the allowance: %s", async (_label, allowPurchases, names, warning) => {
    const ids = [await stock("Hedione"), await stock("Iso E Super")];
    fakeAI.onJSON("formula", formulaUsing(...names));

    const formula = (await json<Body<Formula>>(await build({ mode: "ingredients", materialIds: ids, allowPurchases }))).data!;

    expect(formula.warnings[0]).toBe(warning);
  });

  it.each([
    ["not a list", "abc", "Pick up to 60 materials from your cabinet."],
    ["not ids", ["Hedione", "Iso E Super"], "Pick up to 60 materials from your cabinet."],
    ["too many", Array.from({ length: 61 }, () => MISSING_ID), "Pick up to 60 materials from your cabinet."],
    ["fewer than two", "ONE", "Pick at least two materials from your cabinet."],
    ["ids that don't exist", [MISSING_ID, "00000000-0000-4000-8000-000000000001"], "Pick at least two materials from your cabinet."],
    ["the same id twice", "TWICE", "Pick at least two materials from your cabinet."],
  ])("answers 400 for %s, without calling the AI", async (_label, materialIds, error) => {
    const id = await stock("Hedione");
    const ids = materialIds === "ONE" ? [id] : materialIds === "TWICE" ? [id, id] : materialIds;

    const res = await build({ mode: "ingredients", materialIds: ids });

    expect(res.status).toBe(400);
    expect((await json<Body<null>>(res)).error).toBe(error);
    expect(fakeAI.calls).toHaveLength(0);
  });

  it("ignores cabinet picks in the other modes", async () => {
    fakeAI.onJSON("formula", formulaUsing("Hedione"));

    const res = await build({ mode: "vibe", input: "rain", materialIds: "not even a list" });

    expect(res.status).toBe(200);
    expect(fakeAI.calls[0].prompt).toContain("rain");
  });

  it("still accepts a typed list (no cabinet) as before", async () => {
    fakeAI.onJSON("formula", formulaUsing("Hedione", "Pink pepper CO2"));

    const formula = (await json<Body<Formula>>(await build({ mode: "ingredients", input: "Hedione, Iso E Super" }))).data!;

    expect(fakeAI.calls[0].prompt).toContain("- Hedione\n- Iso E Super");
    expect(formula.warnings).toEqual([]); // the cabinet rule only applies to cabinet picks
  });
});
