import { describe, expect, it } from "vitest";
import {
  DuplicateShelfPerfumeError,
  createShelfPerfume,
  deleteShelfPerfume,
  getPublicRenderPath,
  getShelfPerfume,
  getStoredPhoto,
  listPublicShelf,
  listShelf,
  setShelfPhoto,
  updateShelfPerfume,
  type NewShelfPerfume,
} from "@/lib/shelf/repository";
import { defaultBottle, sanitizeDetails } from "@/lib/shelf/model";
import type { StoredPhoto } from "@/lib/shelf/photos";
import { getRow, rowCount, seedPerfume, storedPhoto, setupTestDatabase } from "../support/test-db";

const t = setupTestDatabase();

function newPerfume(overrides: Partial<NewShelfPerfume> = {}): NewShelfPerfume {
  return {
    name: "Terre d'Hermès",
    brand: "Hermès",
    concentration: "Eau de Toilette",
    status: "full",
    sizeMl: 100,
    rating: 5,
    favorite: true,
    privateNotes: "Bought in Paris",
    details: sanitizeDetails({ fragranceFamily: "Woody Spicy", notes: { top: ["orange"], middle: ["pepper"], base: ["vetiver"] } }),
    bottle: defaultBottle("Woody Spicy"),
    ...overrides,
  };
}

/** Every field the public page is allowed to receive — nothing else may appear. */
const PUBLIC_KEYS = ["bottle", "brand", "concentration", "details", "favorite", "id", "name", "photo", "rating", "status"];

describe("createShelfPerfume", () => {
  it("stores every field and returns the saved perfume", async () => {
    const created = await createShelfPerfume(newPerfume());

    expect(created).toMatchObject({
      name: "Terre d'Hermès",
      brand: "Hermès",
      concentration: "Eau de Toilette",
      status: "full",
      sizeMl: 100,
      rating: 5,
      favorite: true,
      privateNotes: "Bought in Paris",
    });
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Date(created.createdAt).toISOString()).toBe(created.createdAt);
    expect(created.details.notes.base).toEqual(["vetiver"]);
    expect(created.photo).toBeUndefined();
    expect(await getShelfPerfume(created.id)).toEqual(created);
  });

  it("rejects the same perfume twice, ignoring letter case", async () => {
    await createShelfPerfume(newPerfume());

    await expect(
      createShelfPerfume(newPerfume({ name: "TERRE D'HERMÈS", brand: "hermès", concentration: "eau de toilette" }))
    ).rejects.toBeInstanceOf(DuplicateShelfPerfumeError);
    expect(await rowCount(t.db)).toBe(1);
  });

  it("allows the same perfume in a different concentration", async () => {
    await createShelfPerfume(newPerfume());
    await createShelfPerfume(newPerfume({ concentration: "Parfum" }));

    expect(await rowCount(t.db)).toBe(2);
  });

  it("stores hostile text literally (queries are parameterized)", async () => {
    const name = "x'); DROP TABLE shelf_perfumes; --";
    const created = await createShelfPerfume(newPerfume({ name }));

    expect((await getShelfPerfume(created.id))?.name).toBe(name);
    expect(await rowCount(t.db)).toBe(1);
  });

  it("is protected by database constraints even if validation were bypassed", async () => {
    await expect(createShelfPerfume(newPerfume({ rating: 9 }))).rejects.toThrow();
    await expect(createShelfPerfume(newPerfume({ status: "stolen" as never }))).rejects.toThrow();
    await expect(createShelfPerfume(newPerfume({ name: "" }))).rejects.toThrow();
    await expect(createShelfPerfume(newPerfume({ privateNotes: "x".repeat(2001) }))).rejects.toThrow();
    expect(await rowCount(t.db)).toBe(0);
  });
});

describe("listShelf", () => {
  it("returns every perfume, including wishlist, sorted by brand then name (case-insensitive)", async () => {
    await seedPerfume(t.db, { name: "Zeta", brand: "beta" });
    await seedPerfume(t.db, { name: "Alpha", brand: "Beta", concentration: "x" });
    await seedPerfume(t.db, { name: "Wish", brand: "alpha", status: "wishlist" });

    const names = (await listShelf()).map((p) => `${p.brand}/${p.name}`);

    expect(names).toEqual(["alpha/Wish", "Beta/Alpha", "beta/Zeta"]);
  });
});

describe("listPublicShelf (privacy)", () => {
  it("never returns wishlist items", async () => {
    await seedPerfume(t.db, { name: "Owned", status: "full" });
    await seedPerfume(t.db, { name: "Decant", status: "decant" });
    await seedPerfume(t.db, { name: "Sample", status: "sample" });
    await seedPerfume(t.db, { name: "Finished", status: "finished" });
    await seedPerfume(t.db, { name: "Secret wish", status: "wishlist" });

    const names = (await listPublicShelf()).map((p) => p.name).sort();

    expect(names).toEqual(["Decant", "Finished", "Owned", "Sample"]);
  });

  it("returns only allow-listed fields — no notes, sizes, dates or photo locations", async () => {
    const id = await seedPerfume(t.db, { privateNotes: "PRIVATE-NOTE-MARKER", sizeMl: 77.5, rating: 4 });
    await t.db.query("UPDATE shelf_perfumes SET photo = $1::jsonb WHERE id = $2", [JSON.stringify(storedPhoto(id, { render: true, display: "render" })), id]);

    const [item] = await listPublicShelf();
    const serialized = JSON.stringify(item);

    expect(Object.keys(item).sort()).toEqual(PUBLIC_KEYS);
    expect(serialized).not.toContain("PRIVATE-NOTE-MARKER");
    expect(serialized).not.toContain("77.5");
    expect(serialized).not.toContain("shelf/"); // storage paths
    expect(serialized).not.toContain("brand.example"); // photo source page
    expect(serialized).not.toContain("/api/shelf"); // private photo route
    expect(item.photo).toEqual({ display: "render", renderSrc: `/collection/render/${id}?v=2026-01-02T00%3A00%3A00.000Z` });
  });

  it("offers a render only when the owner chose to show it", async () => {
    const shown = await seedPerfume(t.db, { name: "A" });
    const photoOnly = await seedPerfume(t.db, { name: "B" });
    const illustration = await seedPerfume(t.db, { name: "C" });
    const noRender = await seedPerfume(t.db, { name: "D" });
    const set = (id: string, photo: object) =>
      t.db.query("UPDATE shelf_perfumes SET photo = $1::jsonb WHERE id = $2", [JSON.stringify(photo), id]);
    await set(shown, storedPhoto(shown, { render: true, display: "render" }));
    await set(photoOnly, storedPhoto(photoOnly, { render: true, display: "photo" }));
    await set(illustration, storedPhoto(illustration, { render: true, display: "illustration" }));
    await set(noRender, storedPhoto(noRender, { render: false, display: "render" }));

    const byName = Object.fromEntries((await listPublicShelf()).map((p) => [p.name, p.photo]));

    expect(byName.A?.renderSrc).toContain(`/collection/render/${shown}`);
    expect(byName.B).toBeUndefined();
    expect(byName.C).toBeUndefined();
    expect(byName.D).toBeUndefined();
  });
});

describe("getPublicRenderPath", () => {
  it("returns the render's storage path only for public bottles set to Render", async () => {
    const ok = await seedPerfume(t.db, { name: "ok" });
    const wish = await seedPerfume(t.db, { name: "wish", status: "wishlist" });
    const photo = await seedPerfume(t.db, { name: "photo" });
    const set = (id: string, p: object) =>
      t.db.query("UPDATE shelf_perfumes SET photo = $1::jsonb WHERE id = $2", [JSON.stringify(p), id]);
    await set(ok, storedPhoto(ok, { render: true, display: "render" }));
    await set(wish, storedPhoto(wish, { render: true, display: "render" }));
    await set(photo, storedPhoto(photo, { render: true, display: "photo" }));

    expect(await getPublicRenderPath(ok)).toBe(`shelf/${ok}-render.webp`);
    expect(await getPublicRenderPath(wish)).toBeNull();
    expect(await getPublicRenderPath(photo)).toBeNull();
    expect(await getPublicRenderPath("00000000-0000-4000-8000-000000000000")).toBeNull();
  });
});

describe("updateShelfPerfume", () => {
  it("changes only the fields given, clears fields set to null, and bumps updatedAt", async () => {
    const created = await createShelfPerfume(newPerfume());
    await t.db.query("UPDATE shelf_perfumes SET updated_at = now() - interval '1 day' WHERE id = $1", [created.id]);

    const updated = await updateShelfPerfume(created.id, { rating: null, status: "decant" });

    expect(updated).toMatchObject({
      status: "decant",
      rating: undefined,
      sizeMl: 100,
      favorite: true,
      privateNotes: "Bought in Paris",
      name: created.name,
    });
    expect(new Date(updated!.updatedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("can set and clear the bottle size", async () => {
    const created = await createShelfPerfume(newPerfume({ sizeMl: null }));

    expect((await updateShelfPerfume(created.id, { sizeMl: 7.5 }))?.sizeMl).toBe(7.5);
    expect((await updateShelfPerfume(created.id, { sizeMl: null }))?.sizeMl).toBeUndefined();
  });

  it("returns null for a perfume that doesn't exist", async () => {
    expect(await updateShelfPerfume("00000000-0000-4000-8000-000000000000", { favorite: true })).toBeNull();
  });
});

describe("photos", () => {
  it("serves photos through app routes, never storage paths", async () => {
    const id = await seedPerfume(t.db, { photo: null });
    const photo = storedPhoto(id, { render: true, display: "render" }) as StoredPhoto;

    const result = await setShelfPhoto(id, photo);

    expect(result?.previous).toBeNull();
    expect(result?.item.photo).toEqual({
      src: `/api/shelf/${id}/photo?v=2026-01-01T00%3A00%3A00.000Z`,
      renderSrc: `/api/shelf/${id}/photo?kind=render&v=2026-01-02T00%3A00%3A00.000Z`,
      display: "render",
      origin: "brand",
      sourceUrl: "https://brand.example/products/test",
      width: 400,
      height: 600,
    });
    expect(await getStoredPhoto(id)).toEqual(photo);
  });

  it("falls back to showing the photo when 'render' is chosen but no render exists", async () => {
    const id = await seedPerfume(t.db);
    const result = await setShelfPhoto(id, storedPhoto(id, { render: false, display: "render" }) as StoredPhoto);

    expect(result?.item.photo?.display).toBe("photo");
    expect(result?.item.photo?.renderSrc).toBeUndefined();
  });

  it("returns the previous record so replaced files can be deleted", async () => {
    const id = await seedPerfume(t.db);
    const first = storedPhoto(id) as StoredPhoto;
    await setShelfPhoto(id, first);

    const cleared = await setShelfPhoto(id, null);

    expect(cleared?.previous).toEqual(first);
    expect(cleared?.item.photo).toBeUndefined();
    expect((await getRow(t.db, id))?.photo).toBeNull();
  });

  it("returns null when the perfume doesn't exist", async () => {
    expect(await setShelfPhoto("00000000-0000-4000-8000-000000000000", null)).toBeNull();
  });
});

describe("deleteShelfPerfume", () => {
  it("deletes the row and returns its photo record for file cleanup", async () => {
    const id = await seedPerfume(t.db);
    const photo = storedPhoto(id, { render: true });
    await t.db.query("UPDATE shelf_perfumes SET photo = $1::jsonb WHERE id = $2", [JSON.stringify(photo), id]);

    expect(await deleteShelfPerfume(id)).toEqual({ photo });
    expect(await rowCount(t.db)).toBe(0);
  });

  it("returns false when there was nothing to delete", async () => {
    expect(await deleteShelfPerfume("00000000-0000-4000-8000-000000000000")).toBe(false);
  });
});
