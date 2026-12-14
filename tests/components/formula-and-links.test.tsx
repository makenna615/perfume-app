import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import FormulaSheet from "@/components/features/builder/FormulaSheet";
import SourceLinks from "@/components/features/SourceLinks";
import type { Formula } from "@/types";

const FORMULA: Formula = {
  name: "Rain on Cedar",
  mode: "vibe",
  input: "rain on cedar",
  inspiration: "rain on cedar",
  optimizationMode: "balanced",
  createdAt: "2026-01-01T00:00:00.000Z",
  tips: [],
  warnings: [],
  suggestedAdditions: [],
  keyDifferences: [],
  ingredients: [
    { ingredientId: "bergamot", ingredientName: "Bergamot", percentage: 20, role: "top", dilution: "100%", substitutes: [] },
    { ingredientId: "hedione", ingredientName: "Hedione", percentage: 30, role: "middle", dilution: "100%", substitutes: [] },
    { ingredientId: "cedarwood", ingredientName: "Cedarwood", percentage: 50, role: "base", dilution: "10%", substitutes: [] },
  ],
};

const amountOf = (material: string) => {
  const row = screen.getByText(material).closest("tr")!;
  return within(row).getAllByRole("cell")[2].textContent;
};

describe("FormulaSheet batch calculator", () => {
  it("scales each material to the bottle size and strength (default 50 ml at 18%)", () => {
    render(<FormulaSheet formula={FORMULA} />);

    // 50 ml × 18% = 9 ml of concentrate.
    expect(amountOf("Bergamot")).toBe("1.8 ml");
    expect(amountOf("Hedione")).toBe("2.7 ml");
    expect(amountOf("Cedarwood")).toBe("4.5 ml");
  });

  it("recalculates when the bottle size or strength changes", async () => {
    render(<FormulaSheet formula={FORMULA} />);

    await userEvent.click(screen.getByRole("button", { name: "100 ml" }));
    await userEvent.click(screen.getByRole("button", { name: "Extrait" })); // 25%

    expect(screen.getByRole("button", { name: "Extrait" })).toHaveAttribute("aria-pressed", "true");
    expect(amountOf("Cedarwood")).toBe("12.5 ml"); // 100 × 25% × 50%
  });

  it("keeps typed values within safe limits", async () => {
    render(<FormulaSheet formula={FORMULA} />);
    const strength = screen.getByRole("spinbutton", { name: "Concentration percent" });

    await userEvent.clear(strength);
    await userEvent.type(strength, "95");

    expect(strength).toHaveValue(40);
  });

  it("uses the model's recommended strength when it is sensible", () => {
    render(<FormulaSheet formula={{ ...FORMULA, recommendedConcentration: { type: "EDT", percent: 10 } }} />);
    expect(screen.getByRole("spinbutton", { name: "Concentration percent" })).toHaveValue(10);
  });

  it("shows diluted materials", () => {
    render(<FormulaSheet formula={FORMULA} />);
    expect(within(screen.getByText("Cedarwood").closest("tr")!).getByText("at 10%")).toBeInTheDocument();
  });
});

describe("FormulaSheet material details", () => {
  it("shows hand-entered percentages exactly, so a trace amount isn't 0%", () => {
    const [first, second] = FORMULA.ingredients;
    render(<FormulaSheet formula={{ ...FORMULA, ingredients: [{ ...first, percentage: 99.96 }, { ...second, percentage: 0.04 }] }} />);
    expect(screen.getByText("99.96%")).toBeInTheDocument();
    expect(screen.getByText("0.04%")).toBeInTheDocument();
  });

  it("open and close from the keyboard, and with a click anywhere on the row", async () => {
    const user = userEvent.setup();
    const first = { ...FORMULA.ingredients[0], reason: "Why it is here." };
    render(<FormulaSheet formula={{ ...FORMULA, ingredients: [first, ...FORMULA.ingredients.slice(1)] }} />);
    const name = screen.getByRole("button", { name: first.ingredientName });
    expect(name).toHaveAttribute("aria-expanded", "false");
    name.focus();
    await user.keyboard("{Enter}");
    expect(name).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Why it is here.")).toBeInTheDocument();
    await user.keyboard(" ");
    expect(screen.queryByText("Why it is here.")).not.toBeInTheDocument();
    await user.click(within(name.closest("tr")!).getAllByRole("cell")[1]);
    expect(name).toHaveAttribute("aria-expanded", "true");
  });
});

describe("SourceLinks", () => {
  it("renders only http(s) links, one per site, opened safely in a new tab", () => {
    render(
      <SourceLinks
        sources={[
          { url: "https://www.fragrantica.com/perfume/a", title: "A" },
          { url: "https://www.fragrantica.com/perfume/b", title: "B" },
          { url: "javascript:alert(1)", title: "evil" },
          { url: "javascript://evil.example/%0Aalert(1)", title: "evil with a host" },
          { url: "data:text/html,<script>alert(1)</script>", title: "evil" },
          { url: "not a url" },
          { url: "https://parfumo.com/x" },
        ]}
      />
    );

    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["fragrantica.com", "parfumo.com"]);
    for (const link of links) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link.getAttribute("rel")).toEqual(expect.stringContaining("noopener"));
      expect(link.getAttribute("rel")).toEqual(expect.stringContaining("noreferrer"));
    }
  });
});
