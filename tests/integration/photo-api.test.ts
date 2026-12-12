import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { DELETE, GET, PATCH, POST, PUT } from "@/app/api/shelf/[id]/photo/route";
import { POST as RENDER } from "@/app/api/shelf/[id]/photo/render/route";
import { GET as CANDIDATES } from "@/app/api/shelf/[id]/photo/candidates/route";
import { GET as PUBLIC_RENDER } from "@/app/collection/render/[id]/route";
import { AIServiceError } from "@/lib/ai/types";
import type { ShelfPerfume } from "@/types";
import { fakeAI } from "../support/fake-ai";
import { blobStore } from "../support/fake-blob";
import { getPhoto, seedPerfume, storedPhoto, setupTestDatabase } from "../support/test-db";
import { json, params, request } from "../support/requests";

const dns = vi.hoisted(() => ({ table: new Map<string, string[]>() }));
vi.mock("node:dns/promises", () => ({
  lookup: async (host: string) => (dns.table.get(host) ?? ["93.184.216.34"]).map((address) => ({ address, family: 4 })),
}));
vi.mock("@/lib/ai/factory", async () => {
  const { fakeAI } = await import("../support/fake-ai");
  return { getAIService: () => fakeAI };
});
vi.mock("@vercel/blob", async () => (await import("../support/fake-blob")).blobModule);

const t = setupTestDatabase();
const MISSING_ID = "00000000-0000-4000-8000-000000000000";
type Body<T> = { success: boolean; data?: T; error?: string };

/** A real image of the given size, so the actual sharp pipeline runs. */
const image = (width: number, height: number, format: "png" | "jpeg" = "png") =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 60 } } })
    .composite([{ input: { create: { width: Math.floor(width / 2), height: Math.floor(height / 2), channels: 3, background: "#203040" } }, gravity: "center" }])
    [format]()
    .toBuffer();

/** Routes fetch() by exact URL; anything unexpected fails the test. */
function stubWeb(routes: Record<string, () => Response | Promise<Response>>) {
  const fetched: string[] = [];
  vi.stubGlobal("fetch", async (input: URL | string) => {
    const url = String(input);
    fetched.push(url);
    const route = routes[url];
    if (!route) return new Response("not found", { status: 404 });
    return route();
  });
  return fetched;
}

const imageResponse = async (w: number, h: number) =>
  new Response(new Uint8Array(await image(w, h)), { headers: { "content-type": "image/png" } });

/** A perfume with a photo record (files are not put in storage unless a test does so). */
async function withPhoto(options: { render?: boolean } = {}) {
  const id = await seedPerfume(t.db, { name: "Shalimar", brand: "Guerlain" });
  const record = storedPhoto(id, options);
  await t.db.query("UPDATE shelf_perfumes SET photo = $1::jsonb WHERE id = $2", [JSON.stringify(record), id]);
  return id;
}

async function putFile(pathname: string, data: Buffer) {
  await blobStore.put(pathname, data, { access: "private", contentType: "image/webp" });
}

/** Makes the next photo write fail inside the real database. */
async function breakPhotoWrites() {
  await t.db.exec(`
    CREATE OR REPLACE FUNCTION fail_photo_write() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'simulated database outage'; END $$ LANGUAGE plpgsql;
    CREATE TRIGGER fail_photo_write BEFORE UPDATE ON shelf_perfumes FOR EACH ROW EXECUTE FUNCTION fail_photo_write();`);
}

beforeEach(async () => {
  dns.table.clear();
  blobStore.reset();
  fakeAI.reset();
  await t.db.exec("DROP TRIGGER IF EXISTS fail_photo_write ON shelf_perfumes");
});

describe("GET /api/shelf/[id]/photo", () => {
  it("streams the private photo as WebP with nosniff and a private cache", async () => {
    const id = await withPhoto();
    await putFile(`shelf/${id}-photo.webp`, Buffer.from("photo-bytes"));

    const res = await GET(await request(`/api/shelf/${id}/photo`), params({ id }));

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toMatch(/^private,/);
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("photo-bytes");
  });

  it("serves the render with ?kind=render", async () => {
    const id = await withPhoto({ render: true });
    await putFile(`shelf/${id}-photo.webp`, Buffer.from("photo-bytes"));
    await putFile(`shelf/${id}-render.webp`, Buffer.from("render-bytes"));

    const res = await GET(await request(`/api/shelf/${id}/photo?kind=render`), params({ id }));

    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("render-bytes");
  });

  it.each([
    ["no photo record", async () => seedPerfume(t.db)],
    ["no render yet", async () => withPhoto()],
    ["the file is missing from storage", async () => withPhoto({ render: true })],
  ])("answers 404 when there's %s", async (_label, make) => {
    const id = await make();
    const res = await GET(await request(`/api/shelf/${id}/photo?kind=render`), params({ id }));
    expect(res.status).toBe(404);
  });

  it("answers 404 for an id that isn't a UUID, without touching storage", async () => {
    const get = vi.spyOn(blobStore, "get");
    const res = await GET(await request(`/api/shelf/x/photo`), params({ id: "../../etc/passwd" }));
    expect(res.status).toBe(404);
    expect(get).not.toHaveBeenCalled();
  });
});

describe("POST /api/shelf/[id]/photo (upload)", () => {
  const upload = async (id: string, file: Blob | string, headers: Record<string, string> = {}) => {
    const form = new FormData();
    form.set("file", file);
    return POST(await request(`/api/shelf/${id}/photo`, { method: "POST", body: form, headers }), params({ id }));
  };

  it("re-encodes the upload, stores it privately and returns the item with an app URL", async () => {
    const id = await seedPerfume(t.db);
    const jpeg = await image(1200, 1600, "jpeg");

    const res = await upload(id, new File([new Uint8Array(jpeg)], "bottle.jpg", { type: "image/jpeg" }));
    const body = await json<Body<ShelfPerfume>>(res);

    expect(res.status).toBe(200);
    expect(body.data!.photo).toMatchObject({ display: "photo" });
    expect(body.data!.photo!.src).toMatch(new RegExp(`^/api/shelf/${id}/photo\\?v=`));
    expect(JSON.stringify(body)).not.toContain("blob"); // storage paths never reach the browser

    const [path, file] = [...blobStore.files.entries()][0];
    expect(path).toMatch(new RegExp(`^shelf/${id}-photo-r\\d+\\.webp$`));
    expect(file.access).toBe("private");
    const meta = await sharp(file.data).metadata();
    expect(meta.format).toBe("webp");
    expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(720);
    expect(await getPhoto(t.db, id)).toMatchObject({ origin: "upload", pathname: path });
  });

  it("deletes the previous photo and render when replaced", async () => {
    const id = await withPhoto({ render: true });

    await upload(id, new File([new Uint8Array(await image(300, 500))], "b.png", { type: "image/png" }));

    expect(blobStore.deleted.sort()).toEqual([`shelf/${id}-photo.webp`, `shelf/${id}-render.webp`]);
  });

  it("rejects a file that isn't really an image with 422 and stores nothing", async () => {
    const id = await seedPerfume(t.db);

    const res = await upload(id, new File(["<script>alert(1)</script>"], "evil.png", { type: "image/png" }));

    expect(res.status).toBe(422);
    expect(await json(res)).toEqual({ success: false, error: "That file isn't a supported image." });
    expect(blobStore.files.size).toBe(0);
    expect(await getPhoto(t.db, id)).toBeNull();
  });

  it("rejects an oversized body from its content-length before reading it", async () => {
    const id = await seedPerfume(t.db);
    const res = await upload(id, new File(["x"], "a.png"), { "content-length": String(6 * 1024 * 1024) });
    expect(res.status).toBe(413);
  });

  it("rejects a file over 5 MB", async () => {
    const id = await seedPerfume(t.db);
    const res = await upload(id, new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.png"));
    expect(res.status).toBe(413);
    expect(blobStore.files.size).toBe(0);
  });

  it.each([
    ["a missing file field", undefined],
    ["a text field instead of a file", "just text"],
    ["an empty file", new File([], "empty.png")],
  ])("answers 400 for %s", async (_label, file) => {
    const id = await seedPerfume(t.db);
    const form = new FormData();
    if (file !== undefined) form.set("file", file);
    const res = await POST(await request(`/api/shelf/${id}/photo`, { method: "POST", body: form }), params({ id }));
    expect(res.status).toBe(400);
  });

  it("answers 404 for a perfume that doesn't exist and stores nothing", async () => {
    const res = await upload(MISSING_ID, new File([new Uint8Array(await image(100, 100))], "a.png"));
    expect(res.status).toBe(404);
    expect(blobStore.files.size).toBe(0);
  });

  it("answers 503 when photo storage is down", async () => {
    const id = await seedPerfume(t.db);
    blobStore.failPuts = true;

    const res = await upload(id, new File([new Uint8Array(await image(100, 100))], "a.png"));

    expect(res.status).toBe(503);
    expect(await json(res)).toEqual({ success: false, error: "Photo storage isn't available right now." });
  });

  it("removes the new file again if saving the record fails (no orphaned uploads)", async () => {
    const id = await seedPerfume(t.db);
    await breakPhotoWrites();

    const res = await upload(id, new File([new Uint8Array(await image(100, 100))], "a.png"));
    const text = await res.text();

    expect(res.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ success: false, error: "Couldn't upload this photo. Please try again." });
    expect(text).not.toContain("simulated database outage");
    expect(blobStore.files.size).toBe(0);
    expect(blobStore.deleted).toHaveLength(1);
  });
});

describe("PUT /api/shelf/[id]/photo", () => {
  it("{ url } downloads a chosen image and records the https source page", async () => {
    const id = await seedPerfume(t.db);
    stubWeb({ "https://guerlain.example/img/shalimar.png": () => imageResponse(400, 700) });

    const res = await PUT(
      await request(`/api/shelf/${id}/photo`, {
        method: "PUT",
        body: { url: "https://guerlain.example/img/shalimar.png", pageUrl: "https://guerlain.example/shalimar" },
      }),
      params({ id })
    );

    expect(res.status).toBe(200);
    expect(await getPhoto(t.db, id)).toMatchObject({ origin: "brand", sourceUrl: "https://guerlain.example/shalimar" });
  });

  it("{ url } answers a handled 500 and removes the download if saving the record fails", async () => {
    const id = await seedPerfume(t.db);
    stubWeb({ "https://guerlain.example/a.png": () => imageResponse(100, 200) });
    await breakPhotoWrites();

    const res = await PUT(await request(`/api/shelf/${id}/photo`, { method: "PUT", body: { url: "https://guerlain.example/a.png" } }), params({ id }));

    expect(res.status).toBe(500);
    expect(await json(res)).toEqual({ success: false, error: "Couldn't save this photo. Please try again." });
    expect(blobStore.files.size).toBe(0);
  });

  it("{ url } drops a non-https pageUrl instead of storing it", async () => {
    const id = await seedPerfume(t.db);
    stubWeb({ "https://guerlain.example/a.png": () => imageResponse(100, 200) });

    await PUT(
      await request(`/api/shelf/${id}/photo`, { method: "PUT", body: { url: "https://guerlain.example/a.png", pageUrl: "javascript:alert(1)" } }),
      params({ id })
    );

    expect((await getPhoto(t.db, id))!.sourceUrl).toBeUndefined();
  });

  it.each([
    ["http://guerlain.example/a.png", "Only https addresses are allowed."],
    ["https://169.254.169.254/latest/meta-data/", "That address points to a private network."],
    ["https://localhost/a.png", "That address points to a private network."],
  ])("{ url } refuses %s (SSRF) with 422 and never fetches it", async (url, error) => {
    const id = await seedPerfume(t.db);
    dns.table.set("localhost", ["127.0.0.1"]);
    const fetched = stubWeb({});

    const res = await PUT(await request(`/api/shelf/${id}/photo`, { method: "PUT", body: { url } }), params({ id }));

    expect(res.status).toBe(422);
    expect(await json(res)).toEqual({ success: false, error });
    expect(fetched).toEqual([]);
  });

  it("{ url } refuses a redirect into the private network", async () => {
    const id = await seedPerfume(t.db);
    dns.table.set("internal.example", ["10.0.0.7"]);
    const fetched = stubWeb({
      "https://guerlain.example/a.png": () => new Response(null, { status: 302, headers: { location: "https://internal.example/admin" } }),
    });

    const res = await PUT(await request(`/api/shelf/${id}/photo`, { method: "PUT", body: { url: "https://guerlain.example/a.png" } }), params({ id }));

    expect(res.status).toBe(422);
    expect(fetched).toEqual(["https://guerlain.example/a.png"]);
  });

  it("{ url } rejects an address that serves something other than an image", async () => {
    const id = await seedPerfume(t.db);
    stubWeb({ "https://guerlain.example/a.png": () => new Response("<html>", { headers: { "content-type": "text/html" } }) });

    const res = await PUT(await request(`/api/shelf/${id}/photo`, { method: "PUT", body: { url: "https://guerlain.example/a.png" } }), params({ id }));

    expect(res.status).toBe(422);
    expect(await json(res)).toEqual({ success: false, error: "That address isn't an image." });
  });

  it("{ auto: true } prefers a bottle-shaped image from the brand's own product page", async () => {
    const page = "https://www.guerlain.example/products/shalimar";
    const id = await seedPerfume(t.db, {
      name: "Shalimar",
      brand: "Guerlain",
      details: { sources: [{ title: "Guerlain", url: page }] },
    });
    stubWeb({
      [`${page}.json`]: () =>
        Response.json({ product: { images: [{ src: "//cdn.guerlain.example/banner.png" }, { src: "https://cdn.guerlain.example/bottle.png" }] } }),
      [page]: () => new Response("<html></html>", { headers: { "content-type": "text/html" } }),
      "https://cdn.guerlain.example/banner.png": () => imageResponse(1600, 500),
      "https://cdn.guerlain.example/bottle.png": () => imageResponse(500, 800),
    });

    const res = await PUT(await request(`/api/shelf/${id}/photo`, { method: "PUT", body: { auto: true } }), params({ id }));

    expect(res.status).toBe(200);
    expect(fakeAI.webCalls).toHaveLength(0); // brand page already known: no web search
    const stored = (await getPhoto(t.db, id))!;
    expect(stored).toMatchObject({ origin: "brand", sourceUrl: page });
    expect(stored.height).toBeGreaterThan(stored.width);
    expect(blobStore.files.size).toBe(1);
  });

  it("{ auto: true } answers 404 when nothing usable is found", async () => {
    const id = await seedPerfume(t.db, { name: "Obscure", brand: "Nobody" });
    fakeAI.onWeb("product-page", { data: { url: "" }, sources: [] });
    stubWeb({});

    const res = await PUT(await request(`/api/shelf/${id}/photo`, { method: "PUT", body: { auto: true } }), params({ id }));

    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({ success: false, error: "No product photo found for this perfume." });
    expect(blobStore.files.size).toBe(0);
  });

  it.each([{}, { url: 42 }, { url: "https://a.example/" + "x".repeat(2000) }, { auto: "yes" }])(
    "answers 400 for %j",
    async (body) => {
      const id = await seedPerfume(t.db);
      const res = await PUT(await request(`/api/shelf/${id}/photo`, { method: "PUT", body }), params({ id }));
      expect(res.status).toBe(400);
    }
  );
});

describe("PATCH /api/shelf/[id]/photo (display)", () => {
  it("switches to the render when one exists", async () => {
    const id = await withPhoto({ render: true });

    const res = await PATCH(await request(`/api/shelf/${id}/photo`, { method: "PATCH", body: { display: "render" } }), params({ id }));

    expect(res.status).toBe(200);
    expect((await json<Body<ShelfPerfume>>(res)).data!.photo!.display).toBe("render");
    expect((await getPhoto(t.db, id))!.render!.pathname).toBe(`shelf/${id}-render.webp`); // render kept
  });

  it("answers 409 for 'render' when there's no render yet", async () => {
    const id = await withPhoto();
    const res = await PATCH(await request(`/api/shelf/${id}/photo`, { method: "PATCH", body: { display: "render" } }), params({ id }));
    expect(res.status).toBe(409);
    expect((await getPhoto(t.db, id))!.display).toBe("photo");
  });

  it.each([{ display: "public" }, { display: null }, {}])("answers 400 for %j", async (body) => {
    const id = await withPhoto();
    const res = await PATCH(await request(`/api/shelf/${id}/photo`, { method: "PATCH", body }), params({ id }));
    expect(res.status).toBe(400);
  });

  it("answers 404 when the perfume has no photo", async () => {
    const id = await seedPerfume(t.db);
    const res = await PATCH(await request(`/api/shelf/${id}/photo`, { method: "PATCH", body: { display: "photo" } }), params({ id }));
    expect(res.status).toBe(404);
  });
});

describe("DELETE /api/shelf/[id]/photo", () => {
  it("clears the record and deletes both files", async () => {
    const id = await withPhoto({ render: true });

    const res = await DELETE(await request(`/api/shelf/${id}/photo`, { method: "DELETE" }), params({ id }));

    expect(res.status).toBe(200);
    expect((await json<Body<ShelfPerfume>>(res)).data!.photo).toBeUndefined();
    expect(await getPhoto(t.db, id)).toBeNull();
    expect(blobStore.deleted.sort()).toEqual([`shelf/${id}-photo.webp`, `shelf/${id}-render.webp`]);
  });

  it("answers 404 for a perfume that doesn't exist", async () => {
    const res = await DELETE(await request(`/api/shelf/${MISSING_ID}/photo`, { method: "DELETE" }), params({ id: MISSING_ID }));
    expect(res.status).toBe(404);
  });
});

describe("POST /api/shelf/[id]/photo/render", () => {
  const renderPng = () => image(600, 900);

  it("renders from the stored photo, stores the render and shows it", async () => {
    const id = await withPhoto();
    const original = await image(300, 450);
    await putFile(`shelf/${id}-photo.webp`, await sharp(original).webp().toBuffer());
    fakeAI.onRender(renderPng);

    const res = await RENDER(await request(`/api/shelf/${id}/photo/render`, { method: "POST" }), params({ id }));
    const body = await json<Body<ShelfPerfume>>(res);

    expect(res.status).toBe(200);
    expect(body.data!.photo).toMatchObject({ display: "render" });
    expect(body.data!.photo!.renderSrc).toMatch(new RegExp(`^/api/shelf/${id}/photo\\?kind=render&v=`));
    expect(fakeAI.renderCalls).toHaveLength(1);
    expect((await sharp(fakeAI.renderCalls[0].reference).metadata()).format).toBe("png"); // the real photo was sent
    expect(fakeAI.renderCalls[0].prompt).toContain("Shalimar");
    const row = (await getPhoto(t.db, id))!;
    expect(row.pathname).toBe(`shelf/${id}-photo.webp`); // original photo kept
    expect(row.render!.pathname).toMatch(new RegExp(`^shelf/${id}-render-r\\d+\\.webp$`));
  });

  it("deletes the render it replaces, but never the original photo", async () => {
    const id = await withPhoto({ render: true });
    await putFile(`shelf/${id}-photo.webp`, await image(200, 300));
    fakeAI.onRender(renderPng);

    await RENDER(await request(`/api/shelf/${id}/photo/render`, { method: "POST" }), params({ id }));

    expect(blobStore.deleted).toEqual([`shelf/${id}-render.webp`]);
  });

  it("answers 409 without calling the AI when there's no photo", async () => {
    const id = await seedPerfume(t.db);
    const res = await RENDER(await request(`/api/shelf/${id}/photo/render`, { method: "POST" }), params({ id }));
    expect(res.status).toBe(409);
    expect(fakeAI.renderCalls).toHaveLength(0);
  });

  it("answers 422 when the original file is missing from storage", async () => {
    const id = await withPhoto();
    const res = await RENDER(await request(`/api/shelf/${id}/photo/render`, { method: "POST" }), params({ id }));
    expect(res.status).toBe(422);
    expect(await json(res)).toEqual({ success: false, error: "The original photo is missing." });
  });

  it("passes on the AI service's status and message, and keeps the old photo record", async () => {
    const id = await withPhoto();
    await putFile(`shelf/${id}-photo.webp`, await image(200, 300));
    fakeAI.onRender(async () => {
      throw new AIServiceError("Image generation is busy. Try again shortly.", 429);
    });

    const res = await RENDER(await request(`/api/shelf/${id}/photo/render`, { method: "POST" }), params({ id }));

    expect(res.status).toBe(429);
    expect(await json(res)).toEqual({ success: false, error: "Image generation is busy. Try again shortly." });
    expect((await getPhoto(t.db, id))!.render).toBeUndefined();
  });

  it("deletes the new render if saving the record fails", async () => {
    const id = await withPhoto();
    await putFile(`shelf/${id}-photo.webp`, await image(200, 300));
    fakeAI.onRender(renderPng);
    await breakPhotoWrites();

    const res = await RENDER(await request(`/api/shelf/${id}/photo/render`, { method: "POST" }), params({ id }));

    expect(res.status).toBe(500);
    expect([...blobStore.files.keys()]).toEqual([`shelf/${id}-photo.webp`]);
  });
});

describe("GET /api/shelf/[id]/photo/candidates", () => {
  it("lists images from the brand page, de-duplicated and https only", async () => {
    const page = "https://www.guerlain.example/products/shalimar";
    const id = await seedPerfume(t.db, { name: "Shalimar", brand: "Guerlain", details: { sources: [{ title: "Guerlain", url: page }] } });
    stubWeb({
      [`${page}.json`]: () =>
        Response.json({ product: { images: [{ src: "https://cdn.guerlain.example/1.png" }, { src: "http://cdn.guerlain.example/insecure.png" }] } }),
      [page]: () =>
        new Response(
          `<meta property="og:image" content="https://cdn.guerlain.example/1.png"><meta name="twitter:image" content="/2.png">`,
          { headers: { "content-type": "text/html" } }
        ),
    });

    const res = await CANDIDATES(await request(`/api/shelf/${id}/photo/candidates`), params({ id }));

    expect(res.status).toBe(200);
    expect((await json<Body<unknown>>(res)).data).toEqual({
      pageUrl: page,
      images: ["https://cdn.guerlain.example/1.png", "https://www.guerlain.example/2.png"],
    });
  });

  it("never uses fragrance databases or marketplaces as photo sources", async () => {
    const id = await seedPerfume(t.db, {
      name: "Shalimar",
      brand: "Guerlain",
      details: { sources: [{ title: "Fragrantica", url: "https://www.fragrantica.com/perfume/Guerlain/Shalimar-1.html" }] },
    });
    fakeAI.onWeb("product-page", {
      data: { url: "https://www.amazon.com/dp/guerlain-shalimar" },
      sources: [{ title: "eBay", url: "https://www.ebay.com/itm/guerlain-shalimar" }],
    });
    const fetched = stubWeb({});

    const res = await CANDIDATES(await request(`/api/shelf/${id}/photo/candidates`), params({ id }));

    expect((await json<Body<unknown>>(res)).data).toEqual({ pageUrl: null, images: [] });
    expect(fetched).toEqual([]);
  });

  it("answers 404 for an unknown perfume", async () => {
    const res = await CANDIDATES(await request(`/api/shelf/${MISSING_ID}/photo/candidates`), params({ id: MISSING_ID }));
    expect(res.status).toBe(404);
  });
});

describe("GET /collection/render/[id] (public)", () => {
  async function publicItem(seed: Parameters<typeof seedPerfume>[1], display: string) {
    const id = await seedPerfume(t.db, seed);
    await t.db.query("UPDATE shelf_perfumes SET photo = $1::jsonb WHERE id = $2", [
      JSON.stringify(storedPhoto(id, { render: true, display })),
      id,
    ]);
    await putFile(`shelf/${id}-photo.webp`, Buffer.from("ORIGINAL"));
    await putFile(`shelf/${id}-render.webp`, Buffer.from("RENDER"));
    return id;
  }

  it("serves the render without a session, publicly cacheable for an hour", async () => {
    const id = await publicItem({}, "render");

    const res = await PUBLIC_RENDER(await request(`/collection/render/${id}`, { auth: false }), params({ id }));

    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("RENDER");
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it.each([
    ["a wishlist item", { status: "wishlist" as const }, "render"],
    ["a bottle set to show its photo", {}, "photo"],
    ["a bottle set to show its illustration", {}, "illustration"],
  ])("is 404 for %s, and never serves the original photo", async (_label, seed, display) => {
    const id = await publicItem(seed, display);

    const res = await PUBLIC_RENDER(await request(`/collection/render/${id}`, { auth: false }), params({ id }));

    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it.each([MISSING_ID, "not-a-uuid", "../photo"])("is 404 for id %s", async (id) => {
    const res = await PUBLIC_RENDER(await request(`/collection/render/x`, { auth: false }), params({ id }));
    expect(res.status).toBe(404);
  });

  it("is 404 (not 500) when the database fails", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const res = await PUBLIC_RENDER(await request(`/collection/render/${MISSING_ID}`, { auth: false }), params({ id: MISSING_ID }));
    expect(res.status).toBe(404);
  });
});
