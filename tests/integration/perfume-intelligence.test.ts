import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/perfume-intelligence/route";
import { AIServiceError } from "@/lib/ai/types";
import type { PerfumeIntelligenceResponse } from "@/types";
import { fakeAI } from "../support/fake-ai";
import { json, request } from "../support/requests";

vi.mock("@/lib/ai/factory", async () => {
  const { fakeAI } = await import("../support/fake-ai");
  return { getAIService: () => fakeAI };
});

type Body = { success: boolean; data?: PerfumeIntelligenceResponse; error?: string };

// ---------------------------------------------------------------------------
// Fixtures: trimmed copies of the markup the route parses
// ---------------------------------------------------------------------------

const searchPage = (...links: string[]) =>
  `<html><body>${links.map((l) => `<a href="/perfume/${l}">result</a>`).join("")}<a href="/news/123">news</a></body></html>`;

const SHALIMAR_URL = "https://www.fragrantica.com/perfume/Guerlain/Shalimar-1.html";
const SHALIMAR_PAGE = `<html><head>
<meta name="description" content="Shalimar by Guerlain is a Amber Vanilla fragrance for women. Shalimar was launched in 1925.">
<script type="application/ld+json">{"aggregateRating":{"ratingValue":"4.12","ratingCount":"12,345"}}</script>
</head><body>
<div>Main accords</div>
<h4>Top Notes</h4><a href="/notes/bergamot">Bergamot</a><a href="/notes/lemon">Lemon</a>
<h4>Middle Notes</h4><a href="/notes/iris">Iris</a><a href="/notes/jasmine">Jasmine</a>
<h4>Base Notes</h4><a href="/notes/vanilla">Vanilla</a><a href="/notes/opoponax">Opoponax</a>
<p>Perfumer Jacques Guerlain. Shalimar was launched in 1925.</p>
</body></html>`;

/** Routes fetch() by URL. Unknown URLs fail like an unreachable site (the route treats that as "no data"). */
function stubWeb(routes: Record<string, string>) {
  const fetched: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    fetched.push({ url, init });
    if (!(url in routes)) throw new TypeError("fetch failed");
    return new Response(routes[url], { headers: { "content-type": "text/html" } });
  });
  return fetched;
}

const fragranticaSearch = (title: string, html: string) => ({
  [`https://www.fragrantica.com/search/?query=${encodeURIComponent(title)}`]: html,
  [`https://www.fragrantica.com/search/?q=${encodeURIComponent(title)}`]: html,
});

/** A well-formed model answer about a perfume. */
const modelAnswer = (perfume: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  found: true,
  confidence: "high",
  perfume: {
    concentration: "Eau de Parfum",
    releaseYear: 1925,
    description: "An oriental classic.",
    fragranceFamily: "Amber Vanilla",
    notes: { top: ["bergamot"], middle: ["iris"], base: ["vanilla"] },
    performance: { longevity: "long-lasting", sillage: "strong" },
    seasons: ["Autumn", "Winter", "Monsoon"],
    ...perfume,
  },
  ...extra,
});

const lookup = async (perfumeName: unknown) =>
  POST(await request("/api/perfume-intelligence", { method: "POST", body: { perfumeName } }));
const dataOf = async (res: Response) => (await json<Body>(res)).data!;

beforeEach(() => fakeAI.reset());

describe("POST /api/perfume-intelligence", () => {
  it.each([undefined, "", "   ", 42])("answers 400 for perfumeName=%j", async (name) => {
    const res = await lookup(name);
    expect(res.status).toBe(400);
    expect(fakeAI.calls).toHaveLength(0);
  });

  it("merges the published Fragrantica pyramid with the model's descriptive fields", async () => {
    stubWeb({ ...fragranticaSearch("Shalimar", searchPage("Guerlain/Shalimar-1.html")), [SHALIMAR_URL]: SHALIMAR_PAGE });
    fakeAI
      .onJSON("perfume-details", modelAnswer({ name: "Shalimar", brand: "Guerlain", notes: { top: ["wrong note"], middle: [], base: [] } }))
      .onJSON("page-extraction", {
        top: ["Bergamot", "Lemon"],
        middle: ["Iris", "Jasmine"],
        base: ["Vanilla", "Opoponax"],
        accords: ["Vanilla", "Amber", "Powdery"],
        perfumers: ["Jacques Guerlain"],
        releaseYear: 1925,
      });

    const res = await lookup("Shalimar");
    const data = await dataOf(res);

    expect(res.status).toBe(200);
    expect(data).toMatchObject({ found: true, confidence: "high", ambiguous: false });
    expect(data.perfume).toMatchObject({
      name: "Shalimar",
      brand: "Guerlain",
      source: "fragrantica",
      sourceUrl: SHALIMAR_URL,
      notes: { top: ["Bergamot", "Lemon"], middle: ["Iris", "Jasmine"], base: ["Vanilla", "Opoponax"] },
      accords: [
        { name: "vanilla", strength: "dominant" },
        { name: "amber", strength: "prominent" },
        { name: "powdery", strength: "prominent" },
      ],
      perfumers: ["Jacques Guerlain"],
      releaseYear: 1925,
      gender: "female",
      community: { rating: 4.12, reviewsCount: 12345 },
      description: "An oriental classic.", // from the model
      seasons: ["autumn", "winter"], // unknown seasons dropped
    });
    expect(fakeAI.callsFor("perfume-details")[0].prompt).toContain("Shalimar by Guerlain");
    expect(fakeAI.callsFor("page-extraction")[0].prompt).not.toMatch(/<script/i); // scripts stripped before the model sees the page
  });

  it("falls back to reading note labels when page extraction fails", async () => {
    stubWeb({ ...fragranticaSearch("Shalimar", searchPage("Guerlain/Shalimar-1.html")), [SHALIMAR_URL]: SHALIMAR_PAGE });
    fakeAI.onJSON("perfume-details", { found: false }).onJSON("page-extraction", () => {
      throw new Error("model down");
    });

    const data = await dataOf(await lookup("Shalimar"));

    expect(data.perfume!.notes).toEqual({ top: ["Bergamot", "Lemon"], middle: ["Iris", "Jasmine"], base: ["Vanilla", "Opoponax"] });
    expect(data.perfume!.releaseYear).toBe(1925); // from "launched in 1925"
  });

  it("asks the user to choose when several perfumes share the exact name and no brand was given", async () => {
    const fetched = stubWeb(fragranticaSearch("Red", searchPage("Giorgio-Beverly-Hills/Red-123.html", "Sora-Dora/Red-456.html", "Giorgio-Beverly-Hills/Red-Door-9.html")));

    const data = await dataOf(await lookup("Red"));

    expect(data).toEqual({
      found: false,
      confidence: "low",
      ambiguous: true,
      perfume: null,
      alternatives: [],
      suggestions: [
        { name: "Red", brand: "Giorgio Beverly Hills", reason: "Listed on Fragrantica with this exact name." },
        { name: "Red", brand: "Sora Dora", reason: "Listed on Fragrantica with this exact name." },
      ],
    });
    expect(fakeAI.calls).toHaveLength(0);
    expect(fetched.every((f) => f.init?.cache === "no-store" && f.init.signal instanceof AbortSignal)).toBe(true);
  });

  it("uses the brand after 'by' to pick between perfumes with the same name", async () => {
    const page = "https://www.fragrantica.com/perfume/Sora-Dora/Red-456.html";
    stubWeb({
      ...fragranticaSearch("Red", searchPage("Giorgio-Beverly-Hills/Red-123.html", "Sora-Dora/Red-456.html")),
      [page]: SHALIMAR_PAGE,
    });
    fakeAI.onJSON("perfume-details", { found: false }).onJSON("page-extraction", { top: ["Cherry"], middle: ["Rose"], base: ["Musk"] });

    const data = await dataOf(await lookup("Red by Sora Dora"));

    expect(data.perfume).toMatchObject({ name: "Red", brand: "Sora Dora", sourceUrl: page });
  });

  it("uses the model alone when Fragrantica is unreachable, trusting the year only at high confidence", async () => {
    stubWeb({});
    fakeAI.onJSON("perfume-details", modelAnswer({ name: "Shalimar", brand: "Guerlain" }, { confidence: "medium" }));

    const data = await dataOf(await lookup("Shalimar"));

    expect(data).toMatchObject({ found: true, confidence: "medium" });
    expect(data.perfume).toMatchObject({ name: "Shalimar", source: "ai", notesStructure: "pyramid" });
    expect(data.perfume).not.toHaveProperty("releaseYear");
    expect(data.perfume).not.toHaveProperty("community"); // ratings never come from the model
    expect(data.perfume!.availability.map((a) => a.store)).toEqual(["Fragrantica", "Sephora", "Google Shopping"]);
    expect(data.perfume!.availability[0].url).toBe("https://www.fragrantica.com/search/?query=Guerlain%20Shalimar");
  });

  it.each([
    ["low confidence", { confidence: "low" }],
    ["found=false", { found: false }],
    ["no notes", { perfume: { name: "Shalimar", brand: "Guerlain", notes: { top: [], middle: [], base: [] } } }],
  ])("never presents a %s answer as found (web search also empty)", async (_label, override) => {
    stubWeb({});
    fakeAI
      .onJSON("perfume-details", { ...modelAnswer({ name: "Shalimar", brand: "Guerlain" }), ...override })
      .onWeb("web-perfume", { data: { found: false }, sources: [] });

    const data = await dataOf(await lookup("Shalimar"));

    expect(data).toMatchObject({ found: false, perfume: null });
    expect(fakeAI.webCalls).toHaveLength(1);
  });

  it("searches the web for indie perfumes the model doesn't know, keeping only safe source links", async () => {
    stubWeb({});
    fakeAI.onJSON("perfume-details", { found: false }).onWeb("web-perfume", {
      data: modelAnswer({ name: "Lilac Wine", brand: "Tiny Indie Studio" }),
      sources: [
        { url: "https://tinyindie.example/lilac-wine", title: "Lilac Wine" },
        { url: "javascript:alert(document.cookie)", title: "evil" },
        { url: "data:text/html,<script>", title: "evil" },
      ],
    });

    const data = await dataOf(await lookup("Lilac Wine by Tiny Indie"));

    expect(data.perfume).toMatchObject({ name: "Lilac Wine", brand: "Tiny Indie Studio", source: "web" });
    expect(data.perfume!.sources).toEqual([{ url: "https://tinyindie.example/lilac-wine", title: "Lilac Wine" }]);
  });

  it("treats an answer about a different brand as not found ('Red by Sora Dora' ≠ Giorgio Beverly Hills)", async () => {
    stubWeb({});
    const giorgio = modelAnswer({ name: "Red", brand: "Giorgio Beverly Hills" });
    fakeAI.onJSON("perfume-details", giorgio).onWeb("web-perfume", { data: giorgio, sources: [] });

    const data = await dataOf(await lookup("Red by Sora Dora"));

    expect(data).toMatchObject({ found: false, perfume: null });
  });

  it.each([
    ["MFK", "Maison Francis Kurkdjian"],
    ["YSL", "Yves Saint Laurent"],
    ["Gillie", "Gillies"],
    ["guerlain", "Guerlain Paris"],
  ])("accepts the brand '%s' as a match for '%s'", async (hint, brand) => {
    stubWeb({});
    fakeAI.onJSON("perfume-details", modelAnswer({ name: "Something", brand }));

    const data = await dataOf(await lookup(`Something by ${hint}`));

    expect(data.found).toBe(true);
    expect(fakeAI.webCalls).toHaveLength(0);
  });

  it("still answers 200 (not found) when the web search itself fails", async () => {
    stubWeb({});
    fakeAI.onJSON("perfume-details", { found: false }).onWeb("web-perfume", () => {
      throw new AIServiceError("web search unavailable", 503);
    });

    const res = await lookup("Unknown Thing");

    expect(res.status).toBe(200);
    expect((await dataOf(res)).found).toBe(false);
  });

  it("drops placeholder brands from suggestions and the found perfume from its own alternatives", async () => {
    stubWeb({});
    fakeAI.onJSON(
      "perfume-details",
      modelAnswer(
        { name: "Shalimar", brand: "Guerlain" },
        {
          sameNameAlternatives: [
            { name: "Shalimar", brand: "guerlain" },
            { name: "Shalimar", brand: "Unknown" },
            { name: "Shalimar", brand: "Avon", reason: "Same name, different house." },
          ],
        }
      )
    );

    const data = await dataOf(await lookup("Shalimar"));

    expect(data.alternatives).toEqual([{ name: "Shalimar", brand: "Avon", reason: "Same name, different house." }]);
  });

  it("passes on the AI service's status and message", async () => {
    stubWeb({});
    fakeAI.onJSON("perfume-details", () => {
      throw new AIServiceError("AI is not configured.", 503);
    });
    const res = await lookup("Shalimar");
    expect(res.status).toBe(503);
    expect(await json(res)).toEqual({ success: false, error: "AI is not configured." });
  });

  it("hides unexpected internal errors", async () => {
    stubWeb({});
    fakeAI.onJSON("perfume-details", () => {
      throw new Error("connection string postgres://secret");
    });
    const res = await lookup("Shalimar");
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(text).not.toContain("secret");
  });
});
