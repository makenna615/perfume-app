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
const ID_PLACEHOLDER = "{id}";
const CABINET_ID_PLACEHOLDER = "{cid}";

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
];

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
    const withIds = (value: unknown) => JSON.parse(JSON.stringify(value ?? null).replaceAll(CABINET_ID_PLACEHOLDER, cid));

    const res = await handler(
      (await request(path.replace(ID_PLACEHOLDER, id).replace(CABINET_ID_PLACEHOLDER, cid), {
        method,
        body: body === undefined ? undefined : withIds(body),
        auth: false,
        cookie,
      })) as never,
      params({ id: path.includes(CABINET_ID_PLACEHOLDER) ? cid : id }) as never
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
    expect(fakeAI.calls).toHaveLength(0);
    expect(blobStore.files.size).toBe(0);
  });
});
