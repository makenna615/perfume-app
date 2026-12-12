import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateBottle, isUuid, parseNewPerfume, parsePatch } from "@/lib/shelf/server";
import { defaultBottle } from "@/lib/shelf/model";
import { fakeAI } from "../../support/fake-ai";

vi.mock("@/lib/ai/factory", async () => {
  const { fakeAI } = await import("../../support/fake-ai");
  return { getAIService: () => fakeAI };
});

beforeEach(() => fakeAI.reset());

describe("parseNewPerfume (POST /api/shelf body)", () => {
  it("accepts a minimal body and fills safe defaults", () => {
    expect(parseNewPerfume({ name: "  Shalimar  " })).toEqual({
      ok: true,
      value: {
        name: "Shalimar",
        brand: "",
        concentration: "",
        status: "full",
        sizeMl: null,
        rating: null,
        favorite: false,
        privateNotes: "",
        details: expect.objectContaining({ notes: { top: [], middle: [], base: [] } }),
      },
    });
  });

  it("caps text lengths to what the database allows", () => {
    const result = parseNewPerfume({ name: "n".repeat(500), brand: "b".repeat(500), privateNotes: "p".repeat(5000) });

    expect(result.ok && result.value.name).toHaveLength(120);
    expect(result.ok && result.value.brand).toHaveLength(120);
    expect(result.ok && result.value.privateNotes).toHaveLength(2000);
  });

  it("only treats the literal value true as a favourite", () => {
    const result = parseNewPerfume({ name: "x", favorite: "true" });
    expect(result.ok && result.value.favorite).toBe(false);
  });

  it.each([
    [null, "Invalid request body."],
    ["a string", "Invalid request body."],
    [[], "Invalid request body."],
    [{}, "A perfume name is required."],
    [{ name: "   " }, "A perfume name is required."],
    [{ name: "x", status: "stolen" }, "Invalid status."],
    [{ name: "x", sizeMl: 0 }, "Bottle size must be between 0.1 and 5000 ml."],
    [{ name: "x", sizeMl: 9000 }, "Bottle size must be between 0.1 and 5000 ml."],
    [{ name: "x", sizeMl: "big" }, "Bottle size must be between 0.1 and 5000 ml."],
    [{ name: "x", rating: 0 }, "Rating must be between 1 and 5."],
    [{ name: "x", rating: "ten" }, "Rating must be between 1 and 5."],
  ])("rejects %j", (body, error) => {
    expect(parseNewPerfume(body)).toEqual({ ok: false, error });
  });

  it("rounds sizes to one decimal and ignores fields it doesn't know (e.g. id, photo)", () => {
    const result = parseNewPerfume({ name: "x", sizeMl: "7.46", id: "attacker-id", photo: { pathname: "x" } });

    expect(result.ok && result.value.sizeMl).toBe(7.5);
    expect(result.ok && result.value).not.toHaveProperty("id");
    expect(result.ok && result.value).not.toHaveProperty("photo");
  });
});

describe("parsePatch (PATCH /api/shelf/[id] body)", () => {
  it("accepts only the editable fields", () => {
    expect(parsePatch({ status: "decant", rating: 4, favorite: true, privateNotes: " hi ", sizeMl: 10, name: "renamed" })).toEqual({
      ok: true,
      value: { status: "decant", rating: 4, favorite: true, privateNotes: "hi", sizeMl: 10 },
    });
  });

  it("uses null to clear rating and size", () => {
    expect(parsePatch({ rating: null, sizeMl: null })).toEqual({ ok: true, value: { rating: null, sizeMl: null } });
    expect(parsePatch({ sizeMl: "" })).toEqual({ ok: true, value: { sizeMl: null } });
  });

  it("sanitises a bottle edit", () => {
    const result = parsePatch({ bottle: { shape: "round", glassColor: "not-a-colour" } }, "Citrus");
    expect(result.ok && result.value.bottle).toMatchObject({ shape: "round", glassColor: defaultBottle().glassColor });
  });

  it.each([
    [null, "Invalid request body."],
    [{}, "Nothing to update."],
    [{ name: "only unknown fields" }, "Nothing to update."],
    [{ status: "x" }, "Invalid status."],
    [{ rating: 6 }, "Rating must be between 1 and 5."],
    [{ sizeMl: -1 }, "Bottle size must be between 0.1 and 5000 ml."],
    [{ favorite: "yes" }, "Invalid favorite value."],
    [{ privateNotes: 42 }, "Invalid notes."],
  ])("rejects %j", (body, error) => {
    expect(parsePatch(body)).toEqual({ ok: false, error });
  });
});

describe("isUuid", () => {
  it.each([
    ["1f03c519-ae78-4c72-a907-438b60145f85", true],
    ["1F03C519-AE78-4C72-A907-438B60145F85", true],
    ["1f03c519ae784c72a907438b60145f85", false],
    ["../../etc/passwd", false],
    ["1f03c519-ae78-4c72-a907-438b60145f85' OR '1'='1", false],
    ["", false],
  ])("%s → %s", (value, expected) => {
    expect(isUuid(value)).toBe(expected);
  });
});

describe("generateBottle", () => {
  it("uses the AI's description of the real bottle", async () => {
    fakeAI.onJSON("bottle", { shape: "round", liquidColor: "#ff0000", known: true });

    const bottle = await generateBottle("Shalimar", "Guerlain", "EDP", "Amber");

    expect(bottle).toMatchObject({ shape: "round", liquidColor: "#ff0000", accuracy: "known" });
    expect(fakeAI.callsFor("bottle")[0].prompt).toContain("Shalimar");
  });

  it("marks unconfirmed bottles as approximate", async () => {
    fakeAI.onJSON("bottle", { shape: "round" });
    expect((await generateBottle("x", "y", "", undefined)).accuracy).toBe("approximate");
  });

  it("never fails: an AI error or empty answer gives the generic bottle for the family", async () => {
    fakeAI.onJSON("bottle", () => {
      throw new Error("model down");
    });
    expect(await generateBottle("x", "y", "", "Citrus")).toEqual(defaultBottle("Citrus"));

    fakeAI.onJSON("bottle", {});
    expect(await generateBottle("x", "y", "", "Woody")).toEqual(defaultBottle("Woody"));
  });
});
