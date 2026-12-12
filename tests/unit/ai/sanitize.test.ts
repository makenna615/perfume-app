import { describe, expect, it } from "vitest";
import { noteRole, num, obj, oneOf, sanitizeSources, slug, str, strArr, year } from "@/lib/ai/sanitize";

describe("AI output readers", () => {
  it("obj accepts only plain objects", () => {
    expect(obj({ a: 1 })).toEqual({ a: 1 });
    for (const bad of [null, undefined, [], "x", 3, true]) expect(obj(bad)).toBeNull();
  });

  it("str trims, caps length and rejects empty or non-strings", () => {
    expect(str("  rose  ")).toBe("rose");
    expect(str("abcdef", 3)).toBe("abc");
    for (const bad of ["", "   ", 5, null, {}, ["a"]]) expect(str(bad)).toBeUndefined();
  });

  it("strArr cleans, de-duplicates (case-insensitively) and caps lists", () => {
    expect(strArr([" Rose ", "rose", "", 7, "Oud", null, "ROSE"])).toEqual(["Rose", "Oud"]);
    expect(strArr(["a", "b", "c"], 2)).toEqual(["a", "b"]);
    expect(strArr(["abcdef"], 5, 3)).toEqual(["abc"]);
    expect(strArr("not a list")).toEqual([]);
  });

  it("num parses numbers and numeric strings within bounds", () => {
    expect(num(5)).toBe(5);
    expect(num("12.5", 0, 100)).toBe(12.5);
    expect(num(101, 0, 100)).toBeUndefined();
    expect(num(-1, 0)).toBeUndefined();
    for (const bad of [NaN, Infinity, "abc", null, undefined, {}]) expect(num(bad)).toBeUndefined();
  });

  it("oneOf matches allowed values case-insensitively and returns the canonical spelling", () => {
    expect(oneOf(" Dupe ", ["dupe", "flanker"] as const)).toBe("dupe");
    expect(oneOf("unknown", ["dupe"] as const)).toBeUndefined();
    expect(oneOf(1, ["1"] as const)).toBeUndefined();
  });

  it("year accepts plausible perfume release years only", () => {
    expect(year(1921)).toBe(1921);
    expect(year("2015")).toBe(2015);
    expect(year(1879)).toBeUndefined();
    expect(year(new Date().getFullYear() + 2)).toBeUndefined();
  });

  it("slug makes stable ids, stripping accents and punctuation", () => {
    expect(slug("Terre d'Hermès")).toBe("terre-d-hermes");
    expect(slug("  Baccarat Rouge 540!  ")).toBe("baccarat-rouge-540");
  });

  it("noteRole maps the model's wording onto top / middle / base", () => {
    expect(noteRole("Top note")).toBe("top");
    expect(noteRole("heart")).toBe("middle");
    expect(noteRole("middle")).toBe("middle");
    expect(noteRole("base")).toBe("base");
    expect(noteRole("drydown")).toBeUndefined();
    expect(noteRole(3)).toBeUndefined();
  });
});

describe("sanitizeSources (links shown to the user)", () => {
  it("keeps http(s) links only — never javascript:, data: or other schemes", () => {
    const result = sanitizeSources([
      { url: "javascript:alert(1)", title: "xss" },
      { url: "data:text/html,<script>alert(1)</script>" },
      { url: "file:///etc/passwd" },
      { url: "ftp://example.com/x" },
      { url: "not a url" },
      { url: "https://fragrantica.com/perfume/x", title: "  Fragrantica  " },
      { url: "http://brand.example/p" },
    ]);

    expect(result).toEqual([
      { url: "https://fragrantica.com/perfume/x", title: "Fragrantica" },
      { url: "http://brand.example/p" },
    ]);
  });

  it("removes duplicates, caps at five and trims long titles", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ url: `https://s${i}.example/`, title: "t".repeat(200) }));
    const result = sanitizeSources([{ url: "https://s0.example/" }, ...many]);

    expect(result).toHaveLength(5);
    expect(new Set(result.map((r) => r.url)).size).toBe(5);
    expect(result[1].title).toHaveLength(120);
  });

  it("ignores anything that isn't a list of objects", () => {
    expect(sanitizeSources("https://x.example")).toEqual([]);
    expect(sanitizeSources([null, "https://x.example", 3])).toEqual([]);
  });
});
