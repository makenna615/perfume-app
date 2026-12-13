import { cloneElement } from "react";
import { ImageResponse } from "next/og";
import { connection } from "next/server";
import { loadCollectionPreview } from "@/lib/shelf/preview";
import { SITE_URL } from "@/lib/site";
import { bottleSvg } from "@/components/features/shelf/BottleIllustration";

// The link-preview card for /collection (LinkedIn, Slack, iMessage, résumé sites…).
// Public like the page itself; it reads only what the page already shows.

export const alt = "A shelf of perfume bottles from the collection, with a count of the perfumes in it";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const PAPER = "#f4efe7";
const PAPER_DEEP = "#ebe3d6";
const INK = "#1e1a16";
const INK_FAINT = "#6f665d";
const RESIN = "#985627";
const BOTTLE_HEIGHT = 200;

export default async function Image() {
  await connection(); // render per request, so the card matches the current collection
  const { count, bottles } = await loadCollectionPreview();

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: PAPER, color: INK, padding: "56px 72px 0" }}>
        <div style={{ display: "flex", alignItems: "center", fontSize: 22, letterSpacing: 6, color: RESIN, textTransform: "uppercase" }}>
          {/* A drawn diamond: a ✦ glyph isn't in the built-in font and would be fetched from the web. */}
          <div style={{ display: "flex", width: 12, height: 12, background: RESIN, transform: "rotate(45deg)", marginRight: 16 }} />
          The collection
        </div>
        <div style={{ display: "flex", fontSize: 76, marginTop: 14, letterSpacing: -1 }}>
          A shelf of&nbsp;<span style={{ color: RESIN }}>memories</span>
        </div>
        <div style={{ display: "flex", fontSize: 30, color: INK_FAINT, marginTop: 10 }}>
          {count > 0 ? `${count} ${count === 1 ? "perfume" : "perfumes"}, bottle by bottle` : "A perfume collection, bottle by bottle"}
        </div>

        <div style={{ display: "flex", flexGrow: 1, alignItems: "flex-end", justifyContent: "center", gap: 28 }}>
          {bottles.map((bottle, index) => (
            <div key={index} style={{ display: "flex", flexDirection: "column", alignItems: "center", width: 150 }}>
              {bottle.renderSrc ? (
                // eslint-disable-next-line @next/next/no-img-element -- ImageResponse needs a plain <img>
                <img src={bottle.renderSrc} alt="" width={150} height={BOTTLE_HEIGHT} style={{ width: 150, height: BOTTLE_HEIGHT, objectFit: "contain" }} />
              ) : (
                // The same drawing as the page (60 × 100 canvas), sized for the card.
                cloneElement(bottleSvg({ bottle: bottle.bottle, status: bottle.status, className: "", uid: `b${index}` }), {
                  width: BOTTLE_HEIGHT * 0.6,
                  height: BOTTLE_HEIGHT,
                })
              )}
              <div style={{ display: "flex", fontSize: 17, color: INK_FAINT, marginTop: 10, maxWidth: 150, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>
                {bottle.name}
              </div>
            </div>
          ))}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", height: 64, marginTop: 18, marginLeft: -72, marginRight: -72, padding: "0 72px", background: PAPER_DEEP, fontSize: 22, color: INK_FAINT }}>
          <span>Memories Into Perfumes</span>
          <span>{new URL("/collection", SITE_URL).host}/collection</span>
        </div>
      </div>
    ),
    {
      ...size,
      headers: {
        // Crawlers fetch this repeatedly; an hour of caching (like the public renders) saves work
        // while keeping the card close to the current collection.
        "Cache-Control": "public, max-age=3600, s-maxage=3600",
        "X-Content-Type-Options": "nosniff",
      },
    }
  );
}
