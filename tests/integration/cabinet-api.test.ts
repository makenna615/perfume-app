import { beforeEach, describe, expect, it, vi } from "vitest";
import * as cabinet from "@/app/api/cabinet/route";
import * as bulk from "@/app/api/cabinet/bulk/route";
import * as item from "@/app/api/cabinet/[id]/route";
import * as links from "@/app/api/cabinet/[id]/links/route";
import type { CabinetMaterial } from "@/types";
import { setupTestDatabase } from "../support/test-db";
import { json, params, request } from "../support/requests";

const t = setupTestDatabase();
const MISSING_ID = "00000000-0000-4000-8000-000000000000";
type Body<T> = { success: boolean; data?: T; error?: string };

async function add(body: Record<string, unknown>) {
  const res = await cabinet.POST(await request("/api/cabinet", { method: "POST", body }));
  return { res, body: await json<Body<CabinetMaterial>>(res) };
}

async function list() {
  return (await json<Body<CabinetMaterial[]>>(await cabinet.GET(await request("/api/cabinet")))).data!;
}

const patch = async (id: string, body: unknown) =>
  item.PATCH(await request(`/api/cabinet/${id}`, { method: "PATCH", body }), params({ id }));
const link = async (id: string, name: unknown, method: "POST" | "DELETE" = "POST") =>
  links[method](await request(`/api/cabinet/${id}/links`, { method, body: { name } }), params({ id }));

describe("POST /api/cabinet", () => {
  it("adds a material with every field, and lists it", async () => {
    const { res, body } = await add({
      name: "  Ambroxan ",
      dilutionPercent: 10,
      solvent: "DPG",
      amount: "4.5",
      unit: "ml",
      role: "base",
      family: "Amber",
      safetyNote: "None known",
      supplier: "Perfumer's Apprentice",
      pricePaid: 12,
      priceQuantity: 10,
      notes: "Mineral, salty",
    });

    expect(res.status).toBe(201);
    expect(body.data).toMatchObject({
      name: "Ambroxan",
      dilutionPercent: 10,
      solvent: "DPG",
      amount: 4.5,
      unit: "ml",
      role: "base",
      family: "Amber",
      safetyNote: "None known",
      supplier: "Perfumer's Apprentice",
      pricePaid: 12,
      priceQuantity: 10,
      notes: "Mineral, salty",
      links: [],
    });
    expect(await list()).toEqual([body.data]);
  });

  it("defaults to a neat material in grams with nothing else recorded", async () => {
    const { body } = await add({ name: "Hedione" });

    expect(body.data).toMatchObject({ dilutionPercent: 100, solvent: "", unit: "g", family: "", notes: "", links: [] });
    expect(body.data).not.toHaveProperty("amount");
    expect(body.data).not.toHaveProperty("role");
  });

  it("drops the solvent of a neat material", async () => {
    const { body } = await add({ name: "Hedione", dilutionPercent: 100, solvent: "DPG" });
    expect(body.data!.solvent).toBe("");
  });

  it("allows the same material at another dilution, but not twice at the same one", async () => {
    expect((await add({ name: "Ambroxan" })).res.status).toBe(201);
    expect((await add({ name: "Ambroxan", dilutionPercent: 10 })).res.status).toBe(201);

    const duplicate = await add({ name: "AMBROXAN", dilutionPercent: 10 });

    expect(duplicate.res.status).toBe(409);
    expect(duplicate.body.error).toBe("That material is already in your cabinet at this dilution.");
    expect(await list()).toHaveLength(2);
  });

  it.each([
    [{}, "A material name is required."],
    [{ name: "   " }, "A material name is required."],
    [{ name: "oil" }, "That name doesn't identify a material."],
    [{ name: "x", dilutionPercent: 0 }, "Dilution must be more than 0% and at most 100%."],
    [{ name: "x", dilutionPercent: 101 }, "Dilution must be more than 0% and at most 100%."],
    [{ name: "x", dilutionPercent: "ten" }, "Dilution must be more than 0% and at most 100%."],
    [{ name: "x", amount: -1 }, "Amount must be between 0 and 100000."],
    [{ name: "x", amount: 1e9 }, "Amount must be between 0 and 100000."],
    [{ name: "x", unit: "drops" }, "Unit must be g or ml."],
    [{ name: "x", role: "heart" }, "Role must be top, middle or base."],
    [{ name: "x", pricePaid: -5 }, "Price must be between 0 and 100000."],
    [{ name: "x", priceQuantity: 0 }, "The amount the price was for must be more than 0."],
    [{ name: "x", notes: 42 }, "Invalid text field."],
  ])("rejects %j", async (input, error) => {
    const { res, body } = await add(input);

    expect(res.status).toBe(400);
    expect(body.error).toBe(error);
    expect(await list()).toEqual([]);
  });

  it("rejects a body that isn't JSON", async () => {
    const res = await cabinet.POST(await request("/api/cabinet", { method: "POST", body: "{nope" }));
    expect(res.status).toBe(400);
  });

  it("trims long text to the field limits", async () => {
    const { body } = await add({ name: "x".repeat(150), notes: "n".repeat(3000), supplier: "s".repeat(100) });

    expect(body.data!.name).toHaveLength(100);
    expect(body.data!.notes).toHaveLength(2000);
    expect(body.data!.supplier).toHaveLength(80);
  });

  it("stores text exactly as typed (no HTML is interpreted on the server)", async () => {
    const { body } = await add({ name: "<img src=x onerror=alert(1)>", notes: "'; DROP TABLE cabinet_materials; --" });

    expect(body.data!.name).toBe("<img src=x onerror=alert(1)>");
    expect(await list()).toHaveLength(1);
  });
});

describe("POST /api/cabinet/bulk", () => {
  const paste = async (materials: unknown) =>
    bulk.POST(await request("/api/cabinet/bulk", { method: "POST", body: { materials } }));

  it("adds many at once and skips the ones already there", async () => {
    await add({ name: "Hedione" });

    const res = await paste([
      { name: "Hedione" },
      { name: "Iso E Super" },
      { name: "Ambroxan", dilutionPercent: 10, solvent: "DPG" },
      { name: "iso e super" }, // same as above, ignoring case
    ]);
    const body = await json<Body<{ created: CabinetMaterial[]; skipped: string[] }>>(res);

    expect(res.status).toBe(201);
    expect(body.data!.created.map((m) => [m.name, m.dilutionPercent, m.solvent])).toEqual(
      expect.arrayContaining([
        ["Iso E Super", 100, ""],
        ["Ambroxan", 10, "DPG"],
      ])
    );
    expect(body.data!.created).toHaveLength(2);
    expect(body.data!.skipped).toEqual(["Hedione"]);
    expect((await list()).map((m) => m.name)).toEqual(["Ambroxan", "Hedione", "Iso E Super"]);
  });

  it.each([
    [undefined, "Add at least one material."],
    [[], "Add at least one material."],
    ["Hedione", "Add at least one material."],
    [Array.from({ length: 101 }, (_, i) => ({ name: `M${i}` })), "Add at most 100 materials at a time."],
    [[{ name: "Hedione" }, { name: "" }], "A material name is required. (empty line)"],
    [[{ name: "Hedione", dilutionPercent: 0 }], "Dilution must be more than 0% and at most 100%. (Hedione)"],
  ])("rejects %j without adding anything", async (materials, error) => {
    const res = await paste(materials);

    expect(res.status).toBe(400);
    expect((await json<Body<null>>(res)).error).toBe(error);
    expect(await list()).toEqual([]);
  });
});

describe("PATCH /api/cabinet/[id]", () => {
  it("changes only the fields sent, and can clear optional ones", async () => {
    const { body } = await add({ name: "Ambroxan", dilutionPercent: 10, solvent: "DPG", amount: 5, role: "base", notes: "keep" });
    const id = body.data!.id;

    const res = await patch(id, { amount: 2.25, role: null, pricePaid: "" });
    const updated = (await json<Body<CabinetMaterial>>(res)).data!;

    expect(res.status).toBe(200);
    expect(updated).toMatchObject({ amount: 2.25, dilutionPercent: 10, solvent: "DPG", notes: "keep" });
    expect(updated).not.toHaveProperty("role");
    expect(updated).not.toHaveProperty("pricePaid");
    expect(Date.parse(updated.updatedAt)).toBeGreaterThanOrEqual(Date.parse(body.data!.updatedAt));
  });

  it("making a material neat clears its solvent", async () => {
    const { body } = await add({ name: "Ambroxan", dilutionPercent: 10, solvent: "DPG" });

    const updated = (await json<Body<CabinetMaterial>>(await patch(body.data!.id, { dilutionPercent: 100 }))).data!;

    expect(updated).toMatchObject({ dilutionPercent: 100, solvent: "" });
  });

  it("won't give a neat material a solvent, even when the edit sends only the solvent", async () => {
    const { body } = await add({ name: "Hedione" });

    const updated = (await json<Body<CabinetMaterial>>(await patch(body.data!.id, { solvent: "DPG" }))).data!;

    expect(updated).toMatchObject({ dilutionPercent: 100, solvent: "" });
  });

  it("keeps the solvent when a diluted material's edit sends only the solvent", async () => {
    const { body } = await add({ name: "Ambroxan", dilutionPercent: 10, solvent: "DPG" });

    const updated = (await json<Body<CabinetMaterial>>(await patch(body.data!.id, { solvent: "TEC" }))).data!;

    expect(updated).toMatchObject({ dilutionPercent: 10, solvent: "TEC" });
  });

  it("refuses a rename that would duplicate another material", async () => {
    await add({ name: "Hedione" });
    const { body } = await add({ name: "Iso E Super" });

    const res = await patch(body.data!.id, { name: "hedione" });

    expect(res.status).toBe(409);
    expect((await list()).map((m) => m.name)).toEqual(["Hedione", "Iso E Super"]);
  });

  it.each([
    [{}, 400],
    [{ id: "x", createdAt: "2000-01-01" }, 400], // not editable → nothing to update
    [{ unit: "drops" }, 400],
    [{ name: "" }, 400],
  ])("rejects %j", async (input, status) => {
    const { body } = await add({ name: "Hedione" });
    expect((await patch(body.data!.id, input)).status).toBe(status);
  });

  it.each([MISSING_ID, "not-a-uuid"])("is 404 for id %s", async (id) => {
    const res = await patch(id, { amount: 1 });
    expect(res.status).toBe(404);
  });
});

describe("DELETE /api/cabinet/[id]", () => {
  it("removes the material and its links", async () => {
    const { body } = await add({ name: "Bergamot oil FCF" });
    await link(body.data!.id, "Bergamot essential oil");

    const res = await item.DELETE(await request(`/api/cabinet/${body.data!.id}`, { method: "DELETE" }), params({ id: body.data!.id }));

    expect(res.status).toBe(200);
    expect(await list()).toEqual([]);
    expect((await t.db.query("SELECT * FROM cabinet_links")).rows).toEqual([]);
  });

  it.each([MISSING_ID, "not-a-uuid"])("is 404 for id %s", async (id) => {
    const res = await item.DELETE(await request(`/api/cabinet/${id}`, { method: "DELETE" }), params({ id }));
    expect(res.status).toBe(404);
  });
});

describe("links (I own this)", () => {
  it("links a formula's name to a material, and unlinks it", async () => {
    const { body } = await add({ name: "Vetiver" });
    const id = body.data!.id;

    const linked = await json<Body<CabinetMaterial>>(await link(id, "Vetiver oil (Haiti)"));
    expect(linked.data!.links).toEqual(["Vetiver oil (Haiti)"]);
    expect((await list())[0].links).toEqual(["Vetiver oil (Haiti)"]);

    const unlinked = await json<Body<CabinetMaterial>>(await link(id, "vetiver OIL (haiti)", "DELETE"));
    expect(unlinked.data!.links).toEqual([]);
  });

  it("moves a name that was linked to another material", async () => {
    const first = (await add({ name: "Hedione" })).body.data!;
    const second = (await add({ name: "Hedione HC" })).body.data!;
    await link(first.id, "Hedione high cis");

    await link(second.id, "Hedione High-Cis");

    const byName = Object.fromEntries((await list()).map((m) => [m.name, m.links]));
    expect(byName).toEqual({ Hedione: [], "Hedione HC": ["Hedione High-Cis"] });
  });

  it.each([MISSING_ID, "not-a-uuid"])("is 404 for material %s, and creates no link", async (id) => {
    expect((await link(id, "Hedione")).status).toBe(404);
    expect((await t.db.query("SELECT * FROM cabinet_links")).rows).toEqual([]);
  });

  it.each([undefined, "", "oil", 42])("rejects the name %j", async (name) => {
    const { body } = await add({ name: "Hedione" });
    expect((await link(body.data!.id, name)).status).toBe(400);
  });
});

describe("database problems", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("is 503 with a clear message when the database isn't configured", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const res = await cabinet.GET(await request("/api/cabinet"));
    expect(res.status).toBe(503);
  });

  it.each([
    ["POST /api/cabinet/bulk", async () => bulk.POST(await request("/api/cabinet/bulk", { method: "POST", body: "{nope" }) as never)],
    ["PATCH /api/cabinet/[id]", async (id: string) => item.PATCH(await request(`/api/cabinet/${id}`, { method: "PATCH", body: "{nope" }) as never, params({ id }))],
    ["POST /api/cabinet/[id]/links", async (id: string) => links.POST(await request(`/api/cabinet/${id}/links`, { method: "POST", body: "{nope" }) as never, params({ id }))],
  ])("%s rejects a body that isn't JSON", async (_route, call) => {
    const { body } = await add({ name: "Hedione" });
    const res = await call(body.data!.id);
    expect(res.status).toBe(400);
    expect(await list()).toEqual([body.data]);
  });

  it.each([
    ["add a list", "add these materials", async () => bulk.POST(await request("/api/cabinet/bulk", { method: "POST", body: { materials: [{ name: "Iso E Super" }] } }) as never)],
    ["update", "update this material", async (id: string) => item.PATCH(await request(`/api/cabinet/${id}`, { method: "PATCH", body: { amount: 1 } }) as never, params({ id }))],
    ["remove", "remove this material", async (id: string) => item.DELETE(await request(`/api/cabinet/${id}`, { method: "DELETE" }) as never, params({ id }))],
    ["link", "link this name", async (id: string) => links.POST(await request(`/api/cabinet/${id}/links`, { method: "POST", body: { name: "Hedi" } }) as never, params({ id }))],
    ["unlink", "unlink this name", async (id: string) => links.DELETE(await request(`/api/cabinet/${id}/links`, { method: "DELETE", body: { name: "Hedi" } }) as never, params({ id }))],
  ])("answers a safe 500 when the database fails to %s", async (_label, action, call) => {
    const { body } = await add({ name: "Hedione" });
    // Every statement on these tables fails, like a database outage.
    await t.db.exec(`CREATE FUNCTION fail_cabinet() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated outage in cabinet_materials'; END $$;
      CREATE TRIGGER fail_materials BEFORE INSERT OR UPDATE OR DELETE ON cabinet_materials FOR EACH STATEMENT EXECUTE FUNCTION fail_cabinet();
      CREATE TRIGGER fail_links BEFORE INSERT OR UPDATE OR DELETE ON cabinet_links FOR EACH STATEMENT EXECUTE FUNCTION fail_cabinet();`);
    try {
      const res = await call(body.data!.id);
      const payload = await json<Body<null>>(res);

      expect(res.status).toBe(500);
      expect(payload.error).toBe(`Couldn't ${action}. Please try again.`);
      expect(JSON.stringify(payload)).not.toMatch(/outage|cabinet_/);
    } finally {
      await t.db.exec("DROP TRIGGER fail_materials ON cabinet_materials; DROP TRIGGER fail_links ON cabinet_links; DROP FUNCTION fail_cabinet();");
    }
  });

  it("hides database error details from the client", async () => {
    await t.db.exec("ALTER TABLE cabinet_materials RENAME TO cabinet_materials_gone");
    try {
      const res = await cabinet.GET(await request("/api/cabinet"));
      const body = await json<Body<null>>(res);

      expect(res.status).toBe(500);
      expect(body.error).toBe("Couldn't load your cabinet. Please try again.");
      expect(JSON.stringify(body)).not.toMatch(/relation|cabinet_materials/);
      expect(console.error).toHaveBeenCalledWith("Cabinet load your cabinet failed:", expect.stringContaining("cabinet_materials"));
    } finally {
      await t.db.exec("ALTER TABLE cabinet_materials_gone RENAME TO cabinet_materials");
    }
  });
});
