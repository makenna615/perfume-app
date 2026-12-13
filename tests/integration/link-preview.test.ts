import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import type { PublicShelfPerfume } from "@/types";
import Image, { alt, contentType, size } from "@/app/collection/opengraph-image";
import { PREVIEW_MAX_BOTTLES, loadCollectionPreview, loadRenderDataUri, pickPreviewBottles } from "@/lib/shelf/preview";
import { blobStore } from "../support/fake-blob";
import { seedPerfume, storedPhoto, setupTestDatabase } from "../support/test-db";

vi.mock("@vercel/blob", async () => (await import("../support/fake-blob")).blobModule);
// connection() needs a live Next.js request; outside one it only marks the route dynamic.
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<object>()), connection: async () => {} }));

const t = setupTestDatabase();

beforeEach(() => {
  blobStore.reset();
});

/** A real WebP, like the renders the app stores. */
const webp = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 120, g: 60, b: 30 } } }).webp().toBuffer();

/** A public perfume whose owner chose to show its AI render, with both files in the store. */
async function seedWithRender(seed: Parameters<typeof seedPerfume>[1] = {}, display = "render", render?: Buffer) {
  const id = await seedPerfume(t.db, seed);
  const photo = storedPhoto(id, { render: true, display });
  await t.db.query("UPDATE shelf_perfumes SET photo = $1::jsonb WHERE id = $2", [JSON.stringify(photo), id]);
  await blobStore.put(photo.pathname, Buffer.from("ORIGINAL PRODUCT PHOTO"), { access: "private" });
  await blobStore.put(photo.render!.pathname, render ?? (await webp(400, 600)), { access: "private" });
  return id;
}

/** Random pixels don't compress, so this is a real, decodable image just over the 8 MB limit. */
async function noisyPngOver8MB() {
  const side = 1700;
  const png = await sharp(randomBytes(side * side * 3), { raw: { width: side, height: side, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
  expect(png.length).toBeGreaterThan(8 * 1024 * 1024);
  await expect(sharp(png).metadata()).resolves.toMatchObject({ format: "png" });
  return png;
}

const pngSize = async (dataUri: string) => {
  expect(dataUri).toMatch(/^data:image\/png;base64,/);
  const meta = await sharp(Buffer.from(dataUri.split(",")[1], "base64")).metadata();
  return { format: meta.format, width: meta.width, height: meta.height };
};

describe("pickPreviewBottles", () => {
  const item = (name: string, { favorite = false, render = false } = {}) =>
    ({ id: name, name, favorite, ...(render ? { photo: { display: "render", renderSrc: "/x" } } : {}) }) as PublicShelfPerfume;

  it("puts favourites first, then renders, otherwise keeping the page's order", () => {
    const items = [item("A"), item("B", { render: true }), item("C", { favorite: true }), item("D", { favorite: true, render: true }), item("E")];

    expect(pickPreviewBottles(items).map((i) => i.name)).toEqual(["D", "C", "B", "A", "E"]);
  });

  it(`shows at most ${PREVIEW_MAX_BOTTLES} bottles, and never mutates the input`, () => {
    const items = Array.from({ length: 10 }, (_, i) => item(`P${i}`, { favorite: i === 9 }));
    const before = items.map((i) => i.name);

    const picked = pickPreviewBottles(items);

    expect(picked.map((i) => i.name)).toEqual(["P9", "P0", "P1", "P2", "P3", "P4"]);
    expect(items.map((i) => i.name)).toEqual(before);
  });

  it("respects a smaller limit", () => {
    expect(pickPreviewBottles([item("A"), item("B"), item("C")], 2).map((i) => i.name)).toEqual(["A", "B"]);
  });

  it("handles an empty collection", () => {
    expect(pickPreviewBottles([])).toEqual([]);
  });
});

describe("loadCollectionPreview", () => {
  it("is empty for an empty shelf", async () => {
    expect(await loadCollectionPreview()).toEqual({ count: 0, bottles: [] });
  });

  it("never includes wishlist items or private fields", async () => {
    await seedPerfume(t.db, { name: "Shalimar", brand: "Guerlain", favorite: true, sizeMl: 90, rating: 5, privateNotes: "PRIVATE-NOTE" });
    await seedPerfume(t.db, { name: "Secret Wish", status: "wishlist", favorite: true, privateNotes: "PRIVATE-WISH" });

    const preview = await loadCollectionPreview();

    expect(preview.count).toBe(1);
    expect(preview.bottles.map((b) => b.name)).toEqual(["Shalimar"]);
    expect(Object.keys(preview.bottles[0]).sort()).toEqual(["bottle", "brand", "name", "renderSrc", "status"]);
    expect(JSON.stringify(preview)).not.toMatch(/PRIVATE|Secret Wish/);
  });

  it("counts every public perfume but draws at most six", async () => {
    for (let i = 0; i < 8; i++) await seedPerfume(t.db, { name: `Perfume ${i}` });

    const preview = await loadCollectionPreview();

    expect(preview.count).toBe(8);
    expect(preview.bottles).toHaveLength(PREVIEW_MAX_BOTTLES);
  });

  it.each([
    ["a portrait render", 800, 1200, 267, 400],
    ["a very wide render", 4000, 200, 300, 15],
    ["a small render (never enlarged)", 100, 150, 100, 150],
  ])("embeds %s as a PNG within 300 × 400 (the card can't read WebP)", async (_label, width, height, outWidth, outHeight) => {
    await seedWithRender({ name: "Rendered" }, "render", await webp(width, height));

    const [bottle] = (await loadCollectionPreview()).bottles;

    expect(await pngSize(bottle.renderSrc!)).toEqual({ format: "png", width: outWidth, height: outHeight });
  });

  it.each([
    ["shows its product photo", {}, "photo"],
    ["shows its illustration", {}, "illustration"],
  ])("draws the bottle, and never reads the original, when the owner %s", async (_label, seed, display) => {
    const read = vi.spyOn(blobStore, "get");
    await seedWithRender(seed, display);

    const [bottle] = (await loadCollectionPreview()).bottles;

    expect(bottle.renderSrc).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("never loads the render of a wishlist item", async () => {
    const read = vi.spyOn(blobStore, "get");
    await seedWithRender({ status: "wishlist" });

    expect(await loadCollectionPreview()).toEqual({ count: 0, bottles: [] });
    expect(read).not.toHaveBeenCalled();
  });

  describe("loadRenderDataUri re-checks visibility itself", () => {
    // The list query and this lookup are separate, so the owner may change a bottle in between.
    it.each([
      ["was moved to the wishlist", { status: "wishlist" as const }, "render"],
      ["was switched to its product photo", {}, "photo"],
    ])("returns null, reading nothing from the store, when the bottle %s", async (_label, seed, display) => {
      const read = vi.spyOn(blobStore, "get");
      const id = await seedWithRender(seed, display);

      expect(await loadRenderDataUri(id)).toBeNull();
      expect(read).not.toHaveBeenCalled();
    });

    it("returns null for an id that doesn't exist", async () => {
      expect(await loadRenderDataUri("00000000-0000-4000-8000-000000000000")).toBeNull();
    });
  });

  describe("falls back to the drawn bottle when the render can't be used", () => {
    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => {});
    });

    it("the file is missing from the store", async () => {
      const id = await seedWithRender();
      blobStore.files.delete(`shelf/${id}-render.webp`);

      const [bottle] = (await loadCollectionPreview()).bottles;

      expect(bottle.renderSrc).toBeNull();
      expect(bottle.bottle.shape).toBeTruthy();
    });

    it.each([
      ["is not an image", Buffer.from("<svg onload=alert(1)>")],
      ["is empty", Buffer.alloc(0)],
      ["is a valid image, but larger than 8 MB", null],
    ])("the stored file %s", async (_label, bytes) => {
      await seedWithRender({}, "render", bytes ?? (await noisyPngOver8MB()));

      const [bottle] = (await loadCollectionPreview()).bottles;

      expect(bottle.renderSrc).toBeNull();
    });

    it("the store errors", async () => {
      await seedWithRender();
      vi.spyOn(blobStore, "get").mockRejectedValue(new Error("Simulated storage outage"));

      const [bottle] = (await loadCollectionPreview()).bottles;

      expect(bottle.renderSrc).toBeNull();
      expect(console.error).toHaveBeenCalledWith("Preview render failed to load:", "Simulated storage outage");
    });

    it("the store throws something that isn't an Error", async () => {
      await seedWithRender();
      vi.spyOn(blobStore, "get").mockRejectedValue("socket hang up");

      const [bottle] = (await loadCollectionPreview()).bottles;

      expect(bottle.renderSrc).toBeNull();
      expect(console.error).toHaveBeenCalledWith("Preview render failed to load:", "socket hang up");
    });

    it("the store never answers (gives up after 4 seconds)", async () => {
      await seedWithRender();
      vi.spyOn(blobStore, "get").mockReturnValue(new Promise(() => {}));
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const pending = loadCollectionPreview();
        await vi.advanceTimersByTimeAsync(3_999);
        let settled = false;
        void pending.then(() => (settled = true));
        await Promise.resolve();
        expect(settled).toBe(false);

        await vi.advanceTimersByTimeAsync(1);
        const [bottle] = (await pending).bottles;

        expect(bottle.renderSrc).toBeNull();
        expect(console.error).toHaveBeenCalledWith("Preview render failed to load:", "timed out");
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("returns an empty preview (and logs) when the database is unavailable", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("DATABASE_URL", "");

    expect(await loadCollectionPreview()).toEqual({ count: 0, bottles: [] });
    expect(log).toHaveBeenCalledWith("Collection preview failed to load:", expect.any(String));
  });
});

describe("GET /collection/opengraph-image", () => {
  const SHAPES = ["rectangle", "square", "round", "cylinder", "oval", "faceted", "flask", "tall"];
  const CAPS = ["cube", "cylinder", "dome", "tall", "sphere", "faceted", "flat"];
  const STATUSES = ["full", "decant", "sample", "finished"] as const;

  async function render() {
    const res = await Image();
    const bytes = Buffer.from(await res.arrayBuffer());
    const meta = await sharp(bytes).metadata();
    return { res, meta };
  }

  it("declares a 1200 × 630 PNG with alt text (the size LinkedIn and others expect)", () => {
    expect(size).toEqual({ width: 1200, height: 630 });
    expect(contentType).toBe("image/png");
    expect(alt).toMatch(/perfume/i);
  });

  it("draws every bottle shape, cap and status, plus a render, as a 1200 × 630 PNG", async () => {
    // More bottles than fit on one card, so this runs in batches of six.
    const seeds = SHAPES.flatMap((shape, i) =>
      STATUSES.map((status, j) => ({
        name: `${shape} ${status}`,
        status,
        favorite: true,
        bottle: {
          shape,
          glassFinish: ["clear", "frosted", "tinted", "opaque"][(i + j) % 4],
          glassColor: "#ddeeff",
          liquidColor: "#c08040",
          cap: { shape: CAPS[(i + j) % CAPS.length], color: "#202020", finish: ["metallic", "matte", "glossy"][j % 3] },
          labelColor: j % 2 ? "#ffffff" : undefined,
          accuracy: "known",
        },
      }))
    );
    for (let batch = 0; batch < seeds.length; batch += PREVIEW_MAX_BOTTLES) {
      await t.db.exec("TRUNCATE shelf_perfumes");
      for (const seed of seeds.slice(batch, batch + PREVIEW_MAX_BOTTLES)) await seedPerfume(t.db, seed);
      if (batch === 0) await seedWithRender({ name: "Rendered", favorite: true });

      const { res, meta } = await render();

      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/png");
      expect(res.headers.get("cache-control")).toBe("public, max-age=3600, s-maxage=3600");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect({ format: meta.format, width: meta.width, height: meta.height }).toEqual({ format: "png", width: 1200, height: 630 });
    }
  });

  it("makes no web requests (no font downloads), even for accented and long names", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (input: URL | string) => {
      fetched.push(String(input));
      return new Response("blocked by test", { status: 400 });
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await seedPerfume(t.db, { name: "Terre d'Hermès", brand: "Hermès" });
    await seedPerfume(t.db, { name: "Eau de Cologne Impériale, Édition Très Spéciale Numérotée", brand: "Guerlain" });
    await seedWithRender({ name: "Rendered" });

    const { res } = await render();

    expect(res.status).toBe(200);
    expect(fetched).toEqual([]);
  });

  it("still renders a card for an empty shelf", async () => {
    const { res, meta } = await render();
    expect(res.status).toBe(200);
    expect([meta.width, meta.height]).toEqual([1200, 630]);
  });

  it("still renders a card when the database is unavailable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("DATABASE_URL", "");

    const { res, meta } = await render();

    expect(res.status).toBe(200);
    expect([meta.width, meta.height]).toEqual([1200, 630]);
  });
});
