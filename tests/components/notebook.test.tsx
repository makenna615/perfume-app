import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useNotebook } from "@/lib/hooks/useNotebook";
import type { Formula } from "@/types";

const KEY = "mip:notebook:v1";

const formula = (name: string, id?: string): Formula => ({
  ...(id ? { id } : {}),
  name,
  mode: "vibe",
  input: name,
  ingredients: [],
  tips: [],
  warnings: [],
  suggestedAdditions: [],
  keyDifferences: [],
  createdAt: "2026-01-01T00:00:00.000Z",
});

describe("useNotebook (saved formulas)", () => {
  it("saves, lists newest first, and persists to localStorage", () => {
    const { result } = renderHook(() => useNotebook());

    let first!: Formula;
    act(() => void (first = result.current.save(formula("Rain"))));
    act(() => void result.current.save(formula("Smoke")));

    expect(result.current.formulas.map((f) => f.name)).toEqual(["Smoke", "Rain"]);
    expect(result.current.isSaved(first.id)).toBe(true);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toHaveLength(2);
  });

  it("re-saving the same formula replaces it instead of duplicating", () => {
    const { result } = renderHook(() => useNotebook());

    act(() => void result.current.save(formula("Rain", "f-1")));
    act(() => void result.current.save({ ...formula("Rain v2", "f-1") }));

    expect(result.current.formulas.map((f) => f.name)).toEqual(["Rain v2"]);
  });

  it("keeps at most 50 formulas", () => {
    const { result } = renderHook(() => useNotebook());
    act(() => {
      for (let i = 0; i < 55; i += 1) result.current.save(formula(`F${i}`, `f-${i}`));
    });
    expect(result.current.formulas).toHaveLength(50);
    expect(result.current.formulas[0].name).toBe("F54");
  });

  it("removes a formula", () => {
    const { result } = renderHook(() => useNotebook());
    act(() => void result.current.save(formula("Rain", "f-1")));
    act(() => result.current.remove("f-1"));
    expect(result.current.formulas).toEqual([]);
    expect(result.current.isSaved("f-1")).toBe(false);
  });

  it("stays in sync across components (and browser tabs)", () => {
    const a = renderHook(() => useNotebook());
    const b = renderHook(() => useNotebook());

    act(() => void a.result.current.save(formula("Shared", "f-9")));
    expect(b.result.current.isSaved("f-9")).toBe(true);

    act(() => {
      localStorage.setItem(KEY, "[]"); // another tab cleared it
      window.dispatchEvent(new StorageEvent("storage", { key: KEY }));
    });
    expect(b.result.current.formulas).toEqual([]);
  });

  it.each([["not JSON", "{oops"], ["not a list", '{"name":"x"}'], ["a list of junk", '[null, 42, "x"]']])(
    "survives corrupted saved data (%s) instead of crashing the page",
    (_label, raw) => {
      localStorage.setItem(KEY, raw);
      const { result } = renderHook(() => useNotebook());

      expect(result.current.formulas).toEqual([]);
      expect(result.current.isSaved("anything")).toBe(false);
      act(() => void result.current.save(formula("Fresh start", "f-new")));
      expect(result.current.formulas.map((f) => f.name)).toEqual(["Fresh start"]);
    }
  );

  it("keeps working when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "QuotaExceededError");
    });
    const { result } = renderHook(() => useNotebook());

    expect(() => act(() => void result.current.save(formula("Rain")))).not.toThrow();
  });
});
