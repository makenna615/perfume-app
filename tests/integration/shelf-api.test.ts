import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/shelf/route";
import { DELETE, PATCH } from "@/app/api/shelf/[id]/route";
import type { ShelfPerfume } from "@/types";
import { fakeAI } from "../support/fake-ai";
import { blobStore } from "../support/fake-blob";
import { getRow, rowCount, seedPerfume, storedPhoto, setupTestDatabase } from "../support/test-db";
import { json, params, request } from "../support/requests";

vi.mock("@/lib/ai/factory", async () => {
  const { fakeAI } = await import("../support/fake-ai");
  return { getAIService: () => fakeAI };
});
vi.mock("@vercel/blob", async () => (await import("../support/fake-blob")).blobModule);

const t = setupTestDatabase();
const MISSING_ID = "00000000-0000-4000-8000-000000000000";

type Body<T> = { success: boolean; data?: T; error?: string };

beforeEach(() => {
  fakeAI.reset();
  blobStore.reset();
  fakeAI.onJSON("bottle", { shape: "tall", liquidColor: "#c98b3a", known: true });
});

describe("GET /api/shelf", () => {
  it("returns the whole private shelf to the owner, including notes, sizes and wishlist", async () => {
    await seedPerfume(t.db, { name: "Shalimar", brand: "Guerlain", privateNotes: "Gift from mum", sizeMl: 50 });
    await seedPerfume(t.db, { name: "Wish", brand: "Zoologist", status: "wishlist" });

    const res = await GET(await request("/api/shelf"));
    const body = await json<Body<ShelfPerfume[]>>(res);

    expect(res.status).toBe(200);
    expect(body.data!.map((p) => p.name)).toEqual(["Shalimar", "Wish"]);
    expect(body.data![0]).toMatchObject({ privateNotes: "Gift from mum", sizeMl: 50 });
  });

  it("answers 503 when the database isn't configured", async () => {
    vi.stubEnv("DATABASE_URL", "");

    const res = await GET(await request("/api/shelf"));

    expect(res.status).toBe(503);
    expect(await json(res)).toEqual({ success: false, error: "The shelf database is not configured." });
  });

  it("hides database error details from the client", async () => {
    await t.db.exec("ALTER TABLE shelf_perfumes RENAME TO shelf_perfumes_gone");
    try {
      const res = await GET(await request("/api/shelf"));
      const text = await res.text();

      expect(res.status).toBe(500);
      expect(JSON.parse(text)).toEqual({ success: false, error: "Couldn't load your shelf. Please try again." });
      expect(text).not.toMatch(/relation|does not exist|shelf_perfumes/);
      expect(console.error).toHaveBeenCalled(); // logged on the server instead
    } finally {
      await t.db.exec("ALTER TABLE shelf_perfumes_gone RENAME TO shelf_perfumes");
    }
  });
});

describe("POST /api/shelf", () => {
  it("adds a perfume with an AI-described bottle and returns 201", async () => {
    const res = await POST(
      await request("/api/shelf", {
        method: "POST",
        body: {
          name: "Baccarat Rouge 540",
          brand: "Maison Francis Kurkdjian",
          concentration: "Eau de Parfum",
          status: "decant",
          sizeMl: 10,
          rating: 4,
          favorite: true,
          privateNotes: "Swap with Sam",
          details: { fragranceFamily: "Amber Floral", notes: { top: ["saffron"], middle: ["jasmine"], base: ["cedar"] } },
        },
      })
    );
    const body = await json<Body<ShelfPerfume>>(res);

    expect(res.status).toBe(201);
    expect(body.data).toMatchObject({
      name: "Baccarat Rouge 540",
      status: "decant",
      sizeMl: 10,
      rating: 4,
      favorite: true,
      privateNotes: "Swap with Sam",
      bottle: { shape: "tall", liquidColor: "#c98b3a", accuracy: "known" },
    });
    expect(body.data!.details.notes.top).toEqual(["saffron"]);
    expect(await getRow(t.db, body.data!.id)).toMatchObject({ name: "Baccarat Rouge 540", private_notes: "Swap with Sam" });
    expect(fakeAI.callsFor("bottle")[0].prompt).toContain("Baccarat Rouge 540");
  });

  it("still adds the perfume when the AI is down (generic bottle)", async () => {
    fakeAI.onJSON("bottle", () => {
      throw new Error("AI outage");
    });

    const res = await POST(await request("/api/shelf", { method: "POST", body: { name: "Shalimar" } }));

    expect(res.status).toBe(201);
    expect((await json<Body<ShelfPerfume>>(res)).data!.bottle.accuracy).toBe("generic");
  });

  it.each([
    [{}, "A perfume name is required."],
    [{ name: "x", rating: 11 }, "Rating must be between 1 and 5."],
    [{ name: "x", status: "borrowed" }, "Invalid status."],
  ])("rejects %j with 400 and saves nothing", async (body, error) => {
    const res = await POST(await request("/api/shelf", { method: "POST", body }));

    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({ success: false, error });
    expect(await rowCount(t.db)).toBe(0);
    expect(fakeAI.calls).toHaveLength(0);
  });

  it("rejects a body that isn't JSON", async () => {
    const res = await POST(await request("/api/shelf", { method: "POST", body: "{not json" }));
    expect(res.status).toBe(400);
  });

  it("answers 409 for a perfume that's already on the shelf", async () => {
    await seedPerfume(t.db, { name: "Shalimar", brand: "Guerlain" });

    const res = await POST(await request("/api/shelf", { method: "POST", body: { name: "shalimar", brand: "GUERLAIN" } }));

    expect(res.status).toBe(409);
    expect(await json(res)).toEqual({ success: false, error: "This perfume is already on your shelf." });
    expect(await rowCount(t.db)).toBe(1);
  });
});

describe("PATCH /api/shelf/[id]", () => {
  it("updates only the fields sent", async () => {
    const id = await seedPerfume(t.db, { name: "Shalimar", rating: 3, privateNotes: "keep me", sizeMl: 50 });

    const res = await PATCH(await request(`/api/shelf/${id}`, { method: "PATCH", body: { rating: 5, favorite: true } }), params({ id }));
    const body = await json<Body<ShelfPerfume>>(res);

    expect(res.status).toBe(200);
    expect(body.data).toMatchObject({ rating: 5, favorite: true, privateNotes: "keep me", sizeMl: 50, name: "Shalimar" });
  });

  it("can't be used to rename a perfume or change its id", async () => {
    const id = await seedPerfume(t.db, { name: "Shalimar" });

    const res = await PATCH(
      await request(`/api/shelf/${id}`, { method: "PATCH", body: { name: "Hacked", id: MISSING_ID, rating: 2 } }),
      params({ id })
    );

    expect(res.status).toBe(200);
    expect(await getRow(t.db, id)).toMatchObject({ id, name: "Shalimar", rating: 2 });
  });

  it("answers 400 for invalid changes", async () => {
    const id = await seedPerfume(t.db);
    const res = await PATCH(await request(`/api/shelf/${id}`, { method: "PATCH", body: { rating: 0 } }), params({ id }));

    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({ success: false, error: "Rating must be between 1 and 5." });
  });

  it.each([MISSING_ID, "not-a-uuid", "1' OR '1'='1"])("answers 404 for id %s", async (id) => {
    const res = await PATCH(await request(`/api/shelf/x`, { method: "PATCH", body: { rating: 3 } }), params({ id }));
    expect(res.status).toBe(404);
  });
});

describe("DELETE /api/shelf/[id]", () => {
  it("removes the perfume and deletes its photo and render files", async () => {
    const id = await seedPerfume(t.db);
    const photo = storedPhoto(id, { render: true });
    await t.db.query("UPDATE shelf_perfumes SET photo = $1::jsonb WHERE id = $2", [JSON.stringify(photo), id]);

    const res = await DELETE(await request(`/api/shelf/${id}`, { method: "DELETE" }), params({ id }));

    expect(res.status).toBe(200);
    expect(await rowCount(t.db)).toBe(0);
    expect(blobStore.deleted.sort()).toEqual([`shelf/${id}-photo.webp`, `shelf/${id}-render.webp`]);
  });

  it("still deletes the perfume if removing its files fails", async () => {
    const id = await seedPerfume(t.db);
    await t.db.query("UPDATE shelf_perfumes SET photo = $1::jsonb WHERE id = $2", [JSON.stringify(storedPhoto(id)), id]);
    vi.spyOn(blobStore, "del").mockRejectedValue(new Error("storage down"));

    const res = await DELETE(await request(`/api/shelf/${id}`, { method: "DELETE" }), params({ id }));

    expect(res.status).toBe(200);
    expect(await rowCount(t.db)).toBe(0);
  });

  it("answers 404 when there's nothing to delete", async () => {
    const res = await DELETE(await request(`/api/shelf/${MISSING_ID}`, { method: "DELETE" }), params({ id: MISSING_ID }));
    expect(res.status).toBe(404);
  });
});
