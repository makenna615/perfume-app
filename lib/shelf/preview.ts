import "server-only";
import sharp from "sharp";
import type { BottleSpec, PublicShelfPerfume } from "@/types";
import { getPublicRenderPath, listPublicShelf } from "@/lib/shelf/repository";
import { readStoredPhoto } from "@/lib/shelf/photos";

/**
 * Data for the /collection link-preview card (Open Graph image). It reads only what the public
 * page already shows: the allow-listed public query and renders the owner chose to make public.
 * Nothing here throws: a failed render falls back to the drawn bottle; a failed query to a card
 * with no bottles.
 */

export const PREVIEW_MAX_BOTTLES = 6;
const RENDER_MAX_BYTES = 8 * 1024 * 1024; // our renders are re-encoded WebP, far below this
const RENDER_TIMEOUT_MS = 4_000; // a slow store must not stall the crawler's request
// 2× the 150 × 200 box each bottle gets on the card (bounding both sides, so an odd-shaped
// render can't make the card huge).
const RENDER_BOX = { width: 300, height: 400 };

export interface PreviewBottle {
  name: string;
  brand: string;
  status: PublicShelfPerfume["status"];
  bottle: BottleSpec; // drawn when there is no render
  renderSrc: string | null; // a PNG data: URI, so the image fetches nothing itself
}

export interface CollectionPreview {
  count: number; // every public perfume, not just the ones drawn
  bottles: PreviewBottle[];
}

/** Favourites first, then bottles with a studio render, keeping the page's alphabetical order. */
export function pickPreviewBottles(items: PublicShelfPerfume[], max = PREVIEW_MAX_BOTTLES): PublicShelfPerfume[] {
  const rank = (item: PublicShelfPerfume) => (item.favorite ? 0 : 2) + (item.photo ? 0 : 1);
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index)
    .slice(0, max)
    .map(({ item }) => item);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timed out")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** The public render of a bottle as a PNG data URI (the image renderer can't read WebP), or null. */
export async function loadRenderDataUri(id: string): Promise<string | null> {
  try {
    return await withTimeout(
      (async () => {
        // Re-checks visibility (not wishlist, owner chose "Render"), like the public render route.
        const pathname = await getPublicRenderPath(id);
        if (!pathname) return null;
        const blob = await readStoredPhoto(pathname);
        if (!blob || blob.statusCode !== 200) return null;
        const bytes = Buffer.from(await new Response(blob.stream).arrayBuffer());
        if (bytes.length === 0 || bytes.length > RENDER_MAX_BYTES) return null;
        const png = await sharp(bytes, { limitInputPixels: 40_000_000, failOn: "error" })
          .resize({ ...RENDER_BOX, fit: "inside", withoutEnlargement: true })
          .png()
          .toBuffer();
        return `data:image/png;base64,${png.toString("base64")}`;
      })(),
      RENDER_TIMEOUT_MS
    );
  } catch (error) {
    console.error("Preview render failed to load:", error instanceof Error ? error.message : error);
    return null;
  }
}

export async function loadCollectionPreview(): Promise<CollectionPreview> {
  let items: PublicShelfPerfume[];
  try {
    items = await listPublicShelf();
  } catch (error) {
    console.error("Collection preview failed to load:", error instanceof Error ? error.message : error);
    return { count: 0, bottles: [] };
  }

  const bottles = await Promise.all(
    pickPreviewBottles(items).map(async (item) => ({
      name: item.name,
      brand: item.brand,
      status: item.status,
      bottle: item.bottle,
      renderSrc: item.photo ? await loadRenderDataUri(item.id) : null,
    }))
  );
  return { count: items.length, bottles };
}
