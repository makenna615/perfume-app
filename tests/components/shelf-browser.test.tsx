import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ShelfBrowser from "@/components/features/shelf/ShelfBrowser";
import type { DisplayItem } from "@/components/features/shelf/ShelfViews";
import { defaultBottle } from "@/lib/shelf/model";

function perfume(over: Partial<DisplayItem> & { name: string; brand: string }): DisplayItem {
  return {
    id: over.name.toLowerCase().replace(/\W+/g, "-"),
    concentration: "Eau de Parfum",
    status: "full",
    favorite: false,
    bottle: defaultBottle(over.details?.fragranceFamily),
    ...over,
    details: {
      perfumers: [],
      accords: [],
      notesStructure: "pyramid",
      notes: { top: [], middle: [], base: [] },
      ...over.details,
    },
  };
}

const ITEMS = [
  perfume({ name: "Shalimar", brand: "Guerlain", rating: 4, details: { fragranceFamily: "Amber Vanilla", perfumers: [], accords: [], notesStructure: "pyramid", notes: { top: ["bergamot"], middle: ["iris"], base: ["vanilla"] } } }),
  perfume({ name: "Aventus", brand: "Creed", rating: 5, status: "decant", favorite: true, details: { fragranceFamily: "Chypre Fruity", perfumers: [], accords: [{ name: "smoky", strength: "dominant" }], notesStructure: "pyramid", notes: { top: ["pineapple"], middle: ["birch"], base: ["musk"] } } }),
  perfume({ name: "Bal d'Afrique", brand: "Byredo", rating: 3, status: "sample", details: { fragranceFamily: "Woody Floral", perfumers: [], accords: [], notesStructure: "pyramid", notes: { top: ["neroli"], middle: ["violet"], base: ["vetiver"] } } }),
  perfume({ name: "Another 13", brand: "Le Labo", status: "wishlist" }),
];

const gridNames = () =>
  within(screen.getByRole("list"))
    .getAllByRole("button")
    .map((b) => b.textContent);

describe("ShelfBrowser", () => {
  it("starts in the requested view (the public page uses the grid)", () => {
    render(<ShelfBrowser items={ITEMS} onSelect={() => {}} statuses={["full", "decant"]} defaultView="grid" />);

    expect(screen.getByRole("radio", { name: "Grid" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("combobox", { name: /sort by/i })).toBeInTheDocument();
  });

  it("defaults to the shelf view, grouped by scent family", () => {
    render(<ShelfBrowser items={ITEMS} onSelect={() => {}} statuses={["full"]} />);

    expect(screen.getByRole("radio", { name: "Shelf" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("region", { name: "Amber" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Chypre" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Shalimar by Guerlain" })).toBeInTheDocument();
  });

  it("sorts the grid by brand, name or rating", async () => {
    render(<ShelfBrowser items={ITEMS} onSelect={() => {}} statuses={["full"]} defaultView="grid" />);
    const sort = screen.getByRole("combobox", { name: /sort by/i });

    expect(gridNames()).toHaveLength(4);
    expect(gridNames()[0]).toContain("Bal d'Afrique"); // Byredo
    await userEvent.selectOptions(sort, "name");
    expect(gridNames()[0]).toContain("Another 13");
    await userEvent.selectOptions(sort, "rating");
    expect(gridNames()[0]).toContain("Aventus");
    expect(gridNames()[3]).toContain("Another 13"); // unrated last
  });

  it("searches names, brands, notes and accords", async () => {
    render(<ShelfBrowser items={ITEMS} onSelect={() => {}} statuses={["full"]} defaultView="grid" />);
    const search = screen.getByRole("searchbox", { name: "Search the shelf" });

    // Each term appears in exactly one place: a top, heart or base note.
    for (const [term, expected] of [["PINEAPPLE", "Aventus"], ["violet", "Bal d'Afrique"], ["vetiver", "Bal d'Afrique"], ["Guerlain", "Shalimar"]]) {
      await userEvent.clear(search);
      await userEvent.type(search, term);
      expect(gridNames(), term).toHaveLength(1);
      expect(gridNames()[0]).toContain(expected);
    }

    await userEvent.clear(search);
    await userEvent.type(search, "smoky");
    expect(gridNames()[0]).toContain("Aventus");

    await userEvent.clear(search);
    await userEvent.type(search, "no such thing");
    expect(screen.getByText("Nothing matches that search.")).toBeInTheDocument();
  });

  it("filters by status, offering only statuses that have items", async () => {
    render(<ShelfBrowser items={ITEMS} onSelect={() => {}} statuses={["full", "decant", "sample", "finished"]} defaultView="grid" />);
    const filters = screen.getByRole("radiogroup", { name: "Filter by status" });

    expect(within(filters).getAllByRole("radio").map((r) => r.textContent)).toEqual(["All 4", "Full bottle 1", "Decant 1", "Sample 1"]);
    await userEvent.click(within(filters).getByRole("radio", { name: /Decant/ }));

    expect(gridNames()).toHaveLength(1);
    expect(gridNames()[0]).toContain("Aventus");
  });

  it("hides the status filter when only one status is offered", () => {
    render(<ShelfBrowser items={ITEMS} onSelect={() => {}} statuses={["full"]} />);
    expect(screen.queryByRole("radiogroup", { name: "Filter by status" })).not.toBeInTheDocument();
  });

  it("calls onSelect with the chosen perfume", async () => {
    const onSelect = vi.fn();
    render(<ShelfBrowser items={ITEMS} onSelect={onSelect} statuses={["full"]} />);

    await userEvent.click(screen.getByRole("button", { name: "Aventus by Creed" }));

    expect(onSelect).toHaveBeenCalledWith(ITEMS[1]);
  });
});
