import { describe, expect, it } from "vitest";
import {
  defaultBottle,
  detailsFromLookup,
  familyColor,
  parseRating,
  sanitizeBottle,
  sanitizeDetails,
  shelfKey,
} from "@/lib/shelf/model";
import type { PerfumeIntelligenceDetails } from "@/types";

describe("sanitizeBottle", () => {
  it("keeps a valid AI bottle description, normalising colours", () => {
    const bottle = sanitizeBottle({
      shape: "Round",
      glassFinish: "frosted",
      glassColor: "#AABBCC",
      liquidColor: "#112233",
      cap: { shape: "sphere", color: "#000000", finish: "metallic" },
      labelColor: "#FFFFFF",
      accuracy: "known",
    });

    expect(bottle).toEqual({
      shape: "round",
      glassFinish: "frosted",
      glassColor: "#aabbcc",
      liquidColor: "#112233",
      cap: { shape: "sphere", color: "#000000", finish: "metallic" },
      labelColor: "#ffffff",
      accuracy: "known",
    });
  });

  it("replaces anything invalid with safe defaults (no CSS injection through colours)", () => {
    const bottle = sanitizeBottle(
      {
        shape: "rocket",
        glassColor: "red; background:url(https://evil.example)",
        liquidColor: "#12345",
        cap: { shape: 5, color: "url(x)", finish: "chrome" },
        labelColor: "javascript:alert(1)",
        accuracy: "certain",
      },
      "Citrus"
    );
    const fallback = defaultBottle("Citrus");

    expect(bottle).toEqual({ ...fallback, accuracy: "approximate" });
    expect(bottle).not.toHaveProperty("labelColor");
  });

  it("returns the family default for missing or malformed input", () => {
    expect(sanitizeBottle(null, "Woody")).toEqual(defaultBottle("Woody"));
    expect(sanitizeBottle("bottle")).toEqual(defaultBottle());
  });
});

describe("familyColor", () => {
  it.each([
    ["Gourmand", "#c08552"],
    ["Amber Floral", "#c98b3a"],
    ["Citrus Aromatic", "#f0d36a"],
    ["Aquatic", "#bfe0ea"],
    ["Floral", "#efc3cc"],
    [undefined, "#e8d3a8"],
    ["Something new", "#e8d3a8"],
  ])("%s → %s", (family, color) => {
    expect(familyColor(family)).toBe(color);
  });
});

describe("sanitizeDetails", () => {
  it("caps lists and text, lower-cases accords and drops unknown fields", () => {
    const details = sanitizeDetails({
      releaseYear: "2010",
      perfumers: ["A", "B", "C", "D", "E"],
      fragranceFamily: "Chypre Fruity",
      accords: [{ name: "Fruity", strength: "dominant" }, { name: "Woody", strength: "huge" }, { strength: "x" }],
      notes: { top: Array.from({ length: 15 }, (_, i) => `t${i}`), middle: ["rose"], base: "musk" },
      description: "d".repeat(900),
      source: "fragrantica",
      sources: [{ url: "javascript:alert(1)" }, { url: "https://ok.example" }],
      injected: "<script>",
    });

    expect(details.releaseYear).toBe(2010);
    expect(details.perfumers).toEqual(["A", "B", "C", "D"]);
    expect(details.accords).toEqual([
      { name: "fruity", strength: "dominant" },
      { name: "woody", strength: "subtle" },
    ]);
    expect(details.notes.top).toHaveLength(10);
    expect(details.notes.base).toEqual([]);
    expect(details.description).toHaveLength(800);
    expect(details.sources).toEqual([{ url: "https://ok.example/" }]);
    expect(details).not.toHaveProperty("injected");
  });

  it("accepts only known sources and defaults to a pyramid structure", () => {
    expect(sanitizeDetails({ source: "hacker" }).source).toBeUndefined();
    expect(sanitizeDetails({}).notesStructure).toBe("pyramid");
    expect(sanitizeDetails({ notesStructure: "linear" }).notesStructure).toBe("linear");
  });
});

describe("detailsFromLookup", () => {
  it("keeps the breakdown and drops lookup-only fields (prices, links, community data)", () => {
    const lookup = {
      name: "X",
      brand: "Y",
      releaseYear: 2001,
      perfumers: ["P"],
      fragranceFamily: "Woody",
      accords: [{ name: "woody", strength: "dominant" }],
      notesStructure: "pyramid",
      notes: { top: ["a"], middle: ["b"], base: ["c"] },
      description: "desc",
      source: "ai",
      sources: [],
      availability: [{ store: "S", region: "R", url: "https://s.example" }],
      community: { rating: 4.2, reviewsCount: 100 },
      priceTier: "luxury",
    } as unknown as PerfumeIntelligenceDetails;

    expect(detailsFromLookup(lookup)).toEqual({
      releaseYear: 2001,
      perfumers: ["P"],
      fragranceFamily: "Woody",
      accords: [{ name: "woody", strength: "dominant" }],
      notesStructure: "pyramid",
      notes: { top: ["a"], middle: ["b"], base: ["c"] },
      description: "desc",
      source: "ai",
      sources: [],
    });
  });
});

describe("shelfKey", () => {
  it("matches the same perfume regardless of accents, case and punctuation", () => {
    expect(shelfKey("Terre d'Hermès", "HERMÈS")).toBe(shelfKey("terre d hermes", "Hermes"));
    expect(shelfKey("A", "B")).not.toBe(shelfKey("A", "C"));
  });
});

describe("parseRating", () => {
  it.each([
    [3, 3],
    ["4", 4],
    [4.6, 5],
    [null, null],
    [0, undefined],
    [6, undefined],
    ["great", undefined],
  ])("%s → %s", (input, expected) => {
    expect(parseRating(input)).toBe(expected);
  });
});
