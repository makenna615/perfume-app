import { beforeEach, describe, expect, it, vi } from "vitest";
import * as shelf from "@/app/api/shelf/route";
import * as shelfItem from "@/app/api/shelf/[id]/route";
import * as photo from "@/app/api/shelf/[id]/photo/route";
import * as render from "@/app/api/shelf/[id]/photo/render/route";
import * as candidates from "@/app/api/shelf/[id]/photo/candidates/route";
import * as builder from "@/app/api/builder/generate/route";
import * as perfumeSearch from "@/app/api/perfumes/search/route";
import * as materialSearch from "@/app/api/ingredients/search/route";
import * as intelligence from "@/app/api/perfume-intelligence/route";
import * as cabinet from "@/app/api/cabinet/route";
import * as cabinetBulk from "@/app/api/cabinet/bulk/route";
import * as cabinetItem from "@/app/api/cabinet/[id]/route";
import * as cabinetLinks from "@/app/api/cabinet/[id]/links/route";
import * as notebook from "@/app/api/notebook/route";
import * as notebookItem from "@/app/api/notebook/[id]/route";
import * as notebookVersions from "@/app/api/notebook/[id]/versions/route";
import * as notebookBatches from "@/app/api/notebook/versions/[id]/batches/route";
import * as notebookRevise from "@/app/api/notebook/versions/[id]/revise/route";
import * as notebookBatch from "@/app/api/notebook/batches/[id]/route";
import * as notebookNotes from "@/app/api/notebook/batches/[id]/notes/route";
import * as notebookNote from "@/app/api/notebook/notes/[id]/route";
import { authCookieName } from "@/lib/auth/session";
import { fakeAI } from "../support/fake-ai";
import { blobStore } from "../support/fake-blob";
import { getRow, rowCount, seedPerfume, setupTestDatabase } from "../support/test-db";
import { params, request } from "../support/requests";

vi.mock("@/lib/ai/factory", async () => {
  const { fakeAI } = await import("../support/fake-ai");
  return { getAIService: () => fakeAI };
});
vi.mock("@vercel/blob", async () => (await import("../support/fake-blob")).blobModule);

const t = setupTestDatabase();
beforeEach(() => {
  fakeAI.reset();
  blobStore.reset();
});

type Handler = (req: never, ctx: never) => Promise<Response>;
const VALID_FORMULA = { name: "Intruder", ingredients: [{ ingredientName: "Hedione", percentage: 100 }] };

/**
 * Every private API route: the shelf, its photos, the ingredient cabinet, and the AI features
 * (each call costs money).
 * Each must check the session itself (defence in depth — proxy.ts also blocks these), so a
 * proxy misconfiguration can't expose data or run up AI costs.
 */
const PROTECTED: Array<[string, string, Handler, unknown?]> = [
  ["GET", "/api/shelf", shelf.GET as Handler],
  ["POST", "/api/shelf", shelf.POST as Handler, { name: "Intruder" }],
  ["PATCH", "/api/shelf/{id}", shelfItem.PATCH as Handler, { rating: 1 }],
  ["DELETE", "/api/shelf/{id}", shelfItem.DELETE as Handler],
  ["GET", "/api/shelf/{id}/photo", photo.GET as Handler],
  ["PUT", "/api/shelf/{id}/photo", photo.PUT as Handler, { url: "https://brand.example/x.jpg" }],
  ["POST", "/api/shelf/{id}/photo", photo.POST as Handler],
  ["PATCH", "/api/shelf/{id}/photo", photo.PATCH as Handler, { display: "illustration" }],
  ["DELETE", "/api/shelf/{id}/photo", photo.DELETE as Handler],
  ["POST", "/api/shelf/{id}/photo/render", render.POST as Handler],
  ["GET", "/api/shelf/{id}/photo/candidates", candidates.GET as Handler],
  ["POST", "/api/builder/generate", builder.POST as Handler, { mode: "vibe", input: "rain" }],
  ["POST", "/api/perfumes/search", perfumeSearch.POST as Handler, { query: "Shalimar", searchType: "perfume" }],
  ["GET", "/api/ingredients/search?q=iris", materialSearch.GET as Handler],
  ["POST", "/api/perfume-intelligence", intelligence.POST as Handler, { perfumeName: "Shalimar" }],
  ["GET", "/api/cabinet", cabinet.GET as Handler],
  ["POST", "/api/cabinet", cabinet.POST as Handler, { name: "Intruder" }],
  ["POST", "/api/cabinet/bulk", cabinetBulk.POST as Handler, { materials: [{ name: "Intruder" }] }],
  ["PATCH", "/api/cabinet/{cid}", cabinetItem.PATCH as Handler, { amount: 0 }],
  ["DELETE", "/api/cabinet/{cid}", cabinetItem.DELETE as Handler],
  ["POST", "/api/cabinet/{cid}/links", cabinetLinks.POST as Handler, { name: "Intruder" }],
  ["DELETE", "/api/cabinet/{cid}/links", cabinetLinks.DELETE as Handler, { name: "Secret link" }],
  // Composing from the cabinet reads it, so this must be guarded too.
  ["POST", "/api/builder/generate", builder.POST as Handler, { mode: "ingredients", materialIds: ["{cid}", "{cid}"] }],
  // The lab notebook: private recipes and notes, cabinet stock changes, and AI revisions.
  ["GET", "/api/notebook", notebook.GET as Handler],
  ["POST", "/api/notebook", notebook.POST as Handler, { formula: VALID_FORMULA }],
  ["GET", "/api/notebook/{fid}", notebookItem.GET as Handler],
  ["PATCH", "/api/notebook/{fid}", notebookItem.PATCH as Handler, { name: "Intruder" }],
  ["DELETE", "/api/notebook/{fid}", notebookItem.DELETE as Handler],
  ["POST", "/api/notebook/{fid}/versions", notebookVersions.POST as Handler, { formula: VALID_FORMULA, source: "manual" }],
  ["POST", "/api/notebook/versions/{vid}/batches", notebookBatches.POST as Handler, { mixedOn: "2026-12-13", sizeMl: 50, concentrationPercent: 18, macerationDays: 28, deduct: true }],
  ["POST", "/api/notebook/versions/{vid}/revise", notebookRevise.POST as Handler, { request: "more woody" }],
  ["DELETE", "/api/notebook/batches/{bid}", notebookBatch.DELETE as Handler, { restoreStock: true }],
  ["POST", "/api/notebook/batches/{bid}/notes", notebookNotes.POST as Handler, { checkpoint: "extra", notes: "Intruder", notedOn: "2026-12-13" }],
  ["PATCH", "/api/notebook/notes/{nid}", notebookNote.PATCH as Handler, { notes: "Intruder" }],
  ["DELETE", "/api/notebook/notes/{nid}", notebookNote.DELETE as Handler],
];

const NOTEBOOK_TABLES = ["notebook_formulas", "notebook_versions", "notebook_batches", "notebook_batch_usage", "notebook_smell_notes"];

/** A formula with a version, a batch that used cabinet stock, and a smell note. */
async function seedNotebook(cid: string) {
  const q = async (sql: string, values: unknown[] = []) => (await t.db.query<{ id: string }>(sql, values)).rows[0].id;
  const fid = await q("INSERT INTO notebook_formulas (name) VALUES ('Secret formula') RETURNING id");
  const vid = await q(
    "INSERT INTO notebook_versions (formula_id, version_number, source, formula) VALUES ($1, 1, 'compose', $2) RETURNING id",
    [fid, JSON.stringify({ name: "Secret formula", ingredients: [{ ingredientId: "secret-stock", ingredientName: "Secret stock", percentage: 100 }], tips: [], warnings: [] })]
  );
  const bid = await q(
    "INSERT INTO notebook_batches (version_id, mixed_on, size_ml, concentration_percent, maceration_days) VALUES ($1, '2026-12-01', 10, 20, 28) RETURNING id",
    [vid]
  );
  await t.db.query("INSERT INTO notebook_batch_usage (batch_id, material_id, amount) VALUES ($1, $2, 1)", [bid, cid]);
  const nid = await q(
    "INSERT INTO notebook_smell_notes (batch_id, checkpoint, rating, notes, noted_on) VALUES ($1, 'fresh', 3, 'secret', '2026-12-01') RETURNING id",
    [bid]
  );
  return { "{fid}": fid, "{vid}": vid, "{bid}": bid, "{nid}": nid };
}

async function notebookState() {
  const state: Record<string, unknown[]> = {};
  for (const table of NOTEBOOK_TABLES) state[table] = (await t.db.query(`SELECT * FROM ${table}`)).rows;
  return state;
}

describe.each(PROTECTED)("%s %s", (method, path, handler, body) => {
  it.each([
    ["no cookie", undefined],
    ["a forged cookie", `${authCookieName}=eyJleHAiOjk5OTk5OTk5OTl9.not-a-real-signature`],
    ["an empty cookie", `${authCookieName}=`],
  ])("returns 401 with %s and changes nothing", async (_label, cookie) => {
    const id = await seedPerfume(t.db, { name: "Owned", rating: 5, privateNotes: "secret" });
    const before = await getRow(t.db, id);
    const { rows } = await t.db.query<{ id: string }>(
      "INSERT INTO cabinet_materials (name, amount, notes) VALUES ('Secret stock', 5, 'secret') RETURNING id"
    );
    const cid = rows[0].id;
    await t.db.query("INSERT INTO cabinet_links (name_key, name, material_id) VALUES ('link secret', 'Secret link', $1)", [cid]);
    const cabinetBefore = await t.db.query("SELECT m.*, (SELECT count(*) FROM cabinet_links) AS links FROM cabinet_materials m");
    const ids = { "{id}": id, "{cid}": cid, ...(await seedNotebook(cid)) };
    const notebookBefore = await notebookState();
    const fill = (text: string) => Object.entries(ids).reduce((out, [key, value]) => out.replaceAll(key, value), text);
    const placeholder = Object.keys(ids).find((key) => path.includes(key));

    const res = await handler(
      (await request(fill(path), {
        method,
        body: body === undefined ? undefined : JSON.parse(fill(JSON.stringify(body))),
        auth: false,
        cookie,
      })) as never,
      params({ id: placeholder ? ids[placeholder as keyof typeof ids] : id }) as never
    );

    expect(res.status).toBe(401);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ success: false, error: "Unauthorized" });
    expect(text).not.toContain("secret");
    expect(await rowCount(t.db)).toBe(1);
    expect(await getRow(t.db, id)).toEqual(before);
    expect((await t.db.query("SELECT m.*, (SELECT count(*) FROM cabinet_links) AS links FROM cabinet_materials m")).rows).toEqual(
      cabinetBefore.rows
    );
    expect(await notebookState()).toEqual(notebookBefore);
    expect(fakeAI.calls).toHaveLength(0);
    expect(blobStore.files.size).toBe(0);
  });
});
