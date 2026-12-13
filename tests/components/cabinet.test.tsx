import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import FormulaSheet from "@/components/features/builder/FormulaSheet";
import CabinetView from "@/components/features/cabinet/CabinetView";
import CabinetPicker from "@/components/features/builder/CabinetPicker";
import { resetCabinetStore } from "@/lib/hooks/useCabinet";
import type { CabinetMaterial, Formula } from "@/types";

function material(id: string, name: string, fields: Partial<CabinetMaterial> = {}): CabinetMaterial {
  return {
    id,
    name,
    dilutionPercent: 100,
    solvent: "",
    unit: "g",
    family: "",
    safetyNote: "",
    supplier: "",
    notes: "",
    links: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...fields,
  };
}

const FORMULA: Formula = {
  name: "Rain on Cedar",
  tips: [],
  warnings: [],
  ingredients: [
    { ingredientId: "bergamot", ingredientName: "Bergamot oil FCF", percentage: 20, role: "top", dilution: "100%" },
    { ingredientId: "pepper", ingredientName: "Pink pepper CO2", percentage: 10, role: "top", dilution: "100%" },
    { ingredientId: "ambroxan", ingredientName: "Ambroxan", percentage: 20, role: "base", dilution: "10%" },
    { ingredientId: "fir", ingredientName: "Fir balsam absolute", percentage: 50, role: "base", dilution: "10%" },
  ],
};

const CABINET = [
  material("11111111-1111-4111-8111-111111111111", "Bergamot FCF", { amount: 30 }),
  material("22222222-2222-4222-8222-222222222222", "Ambroxan", { dilutionPercent: 10, solvent: "DPG", amount: 1, unit: "ml" }),
  material("33333333-3333-4333-8333-333333333333", "Fir needle oil"),
];

/** Answers fetch() by method and path; records the calls. Anything unexpected fails the test. */
function stubApi(routes: Record<string, (body: unknown) => unknown>) {
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path: input, body });
    const handler = routes[`${method} ${input}`];
    if (!handler) throw new Error(`Unexpected request: ${method} ${input}`);
    return new Response(JSON.stringify({ success: true, data: handler(body) }), { status: 200 });
  });
  return calls;
}

/** The server omits cleared (null) fields from a material. */
const withoutNulls = (body: unknown) => Object.fromEntries(Object.entries(body as object).filter(([, v]) => v !== null));

const rowOf = (name: string) => within(screen.getAllByRole("table")[0]).getByText(name, { selector: "span" }).closest("tr")!;

beforeEach(() => {
  resetCabinetStore();
});

describe("FormulaSheet with a cabinet", () => {
  it("shows what you own, what to buy, and what's short for the batch", () => {
    render(<FormulaSheet formula={FORMULA} cabinet={CABINET} saved={false} onSave={() => {}} />);

    expect(screen.getByText(/You own/).textContent).toBe("You own 2 of 4 materials · 1 running short for this batch");
    expect(within(rowOf("Bergamot oil FCF")).getByText("✓ In cabinet")).toBeInTheDocument();
    expect(within(rowOf("Pink pepper CO2")).getByText("○ Need to buy")).toBeInTheDocument();
    // 50 ml at 18% = 9 ml concentrate; Ambroxan 20% = 1.8 ml at 10%, and only 1 ml is on hand.
    expect(within(rowOf("Ambroxan")).getByText("✓ In cabinet · short")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Cabinet" })).toBeInTheDocument();
  });

  it("explains how much of your own bottle to use, converting dilutions", async () => {
    render(<FormulaSheet formula={FORMULA} cabinet={CABINET} saved={false} onSave={() => {}} />);

    await userEvent.click(rowOf("Ambroxan"));
    expect(screen.getByText("Use 1.8 ml of your Ambroxan (10% in DPG). You only have 1 ml.")).toBeInTheDocument();

    await userEvent.click(rowOf("Bergamot oil FCF"));
    expect(screen.getByText("Use 1.8 g of your Bergamot FCF (neat). You have 30 g.")).toBeInTheDocument();
  });

  it("lists what to buy for this batch, and updates with the batch size", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<FormulaSheet formula={FORMULA} cabinet={CABINET} saved={false} onSave={() => {}} />);

    const list = screen.getByRole("region", { name: "Shopping list" });
    expect(within(list).getByText("for this 50 ml batch at 18%")).toBeInTheDocument();
    expect(within(list).getByText("at least 0.9 g")).toBeInTheDocument(); // pink pepper: 9 ml × 10%
    expect(within(list).getByText("at least 0.45 g neat, to make 4.5 ml at 10%")).toBeInTheDocument(); // fir

    await userEvent.click(screen.getByRole("button", { name: "100 ml" }));
    expect(within(list).getByText("at least 1.8 g")).toBeInTheDocument();

    await userEvent.click(within(list).getByRole("button", { name: "Copy shopping list" }));
    expect(writeText).toHaveBeenCalledWith(
      "Shopping list: Rain on Cedar (100 ml at 18%)\n- Pink pepper CO2: at least 1.8 g\n- Fir balsam absolute: at least 0.9 g neat (9 ml at 10%)"
    );
  });

  it("'I own this' links a formula name to a cabinet material", async () => {
    const fir = CABINET[2];
    const calls = stubApi({
      [`POST /api/cabinet/${fir.id}/links`]: () => ({ ...fir, links: ["Fir balsam absolute"] }),
    });
    render(<FormulaSheet formula={FORMULA} cabinet={CABINET} saved={false} onSave={() => {}} />);

    await userEvent.click(rowOf("Fir balsam absolute"));
    const link = screen.getByRole("button", { name: "Link" });
    expect(link).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText("I own this as"), fir.id);
    await userEvent.click(link);

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ method: "POST", path: `/api/cabinet/${fir.id}/links`, body: { name: "Fir balsam absolute" } });
  });

  it.each([
    ["no cabinet", undefined],
    ["an empty cabinet", []],
  ])("shows no cabinet column or shopping list with %s", (_label, cabinet) => {
    render(<FormulaSheet formula={FORMULA} cabinet={cabinet} saved={false} onSave={() => {}} />);

    expect(screen.queryByRole("columnheader", { name: "Cabinet" })).not.toBeInTheDocument();
    expect(screen.queryByText(/You own/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Shopping list" })).not.toBeInTheDocument();
  });
});

describe("CabinetView", () => {
  it("lists materials with dilution, amount and role, and filters them", async () => {
    stubApi({
      "GET /api/cabinet": () => [
        material("a", "Ambroxan", { dilutionPercent: 10, solvent: "DPG", amount: 4.5, role: "base", family: "Amber" }),
        material("b", "Bergamot FCF", { role: "top", supplier: "Supplier X" }),
        material("c", "Hedione", { amount: 30, unit: "ml" }),
      ],
    });
    render(<CabinetView />);

    const table = await screen.findByRole("table", { name: "Your ingredient cabinet" });
    const rows = within(table).getAllByRole("row").slice(1).map((r) => r.textContent);
    expect(rows).toEqual(["AmbroxanAmber10% in DPG4.5 gBase", "Bergamot FCFSupplier XNeat—Top", "HedioneNeat30 ml—"]);
    expect(screen.getByText("materials", { exact: false }).textContent).toBe("3 materials");

    await userEvent.click(screen.getByRole("button", { name: "Base" }));
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "No role" }));
    expect(within(table).getByText("Hedione")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "All" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Search your cabinet" }), "supplier x");
    expect(within(table).getAllByRole("row").slice(1).map((r) => r.textContent)).toEqual(["Bergamot FCFSupplier XNeat—Top"]);
  });

  it("shows an empty state with ways to add materials", async () => {
    stubApi({ "GET /api/cabinet": () => [] });
    render(<CabinetView />);

    expect(await screen.findByText("Your cabinet is empty")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add a material" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Paste a list" })).toBeInTheDocument();
  });

  it("pastes a list, sending the parsed names and dilutions", async () => {
    const calls = stubApi({
      "GET /api/cabinet": () => [material("h", "Hedione")],
      "POST /api/cabinet/bulk": () => ({ created: [material("a", "Ambroxan", { dilutionPercent: 10, solvent: "DPG" })], skipped: ["Hedione"] }),
    });
    render(<CabinetView />);
    await screen.findByRole("table");

    await userEvent.click(screen.getByRole("button", { name: "Paste a list" }));
    await userEvent.type(screen.getByLabelText("Materials, one per line"), "Hedione{enter}Ambroxan 10% in DPG");
    expect(screen.getByText("2 materials to add, including dilutions.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add to cabinet" }));

    expect(await screen.findByText("Added 1 material. Already in your cabinet: Hedione.")).toBeInTheDocument();
    expect(calls.at(-1)).toEqual({
      method: "POST",
      path: "/api/cabinet/bulk",
      body: {
        materials: [
          { name: "Hedione", dilutionPercent: 100, solvent: "" },
          { name: "Ambroxan", dilutionPercent: 10, solvent: "DPG" },
        ],
      },
    });
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(within(screen.getByRole("table")).getByText("Ambroxan")).toBeInTheDocument();
  });

  it("adds a material, using Look up to fill in role, family and safety", async () => {
    const calls = stubApi({
      "GET /api/cabinet": () => [],
      "GET /api/ingredients/search?q=Iso%20E%20Super": () => ({
        query: "Iso E Super",
        materials: [{ name: "Iso E Super", role: "base", family: "woody", safety: "IFRA: restricted in some categories." }],
      }),
      "POST /api/cabinet": (body) => material("new", "Iso E Super", body as Partial<CabinetMaterial>),
    });
    render(<CabinetView />);
    await userEvent.click(await screen.findByRole("button", { name: "Add a material" }));

    await userEvent.type(screen.getByLabelText("Material"), "Iso E Super");
    await userEvent.click(screen.getByRole("button", { name: "Look up" }));
    expect(await screen.findByText("Filled in from “Iso E Super”.")).toBeInTheDocument();
    expect(screen.getByLabelText("Role")).toHaveValue("base");
    expect(screen.getByLabelText("Family")).toHaveValue("Woody");

    await userEvent.click(screen.getByRole("button", { name: "10%" }));
    await userEvent.type(screen.getByLabelText("Diluted in"), "DPG");
    await userEvent.type(screen.getByLabelText("Amount on hand"), "12.5");
    await userEvent.click(screen.getByRole("button", { name: "Add to cabinet" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.at(-1)).toEqual({
      method: "POST",
      path: "/api/cabinet",
      body: {
        name: "Iso E Super",
        dilutionPercent: 10,
        solvent: "DPG",
        amount: 12.5,
        unit: "g",
        role: "base",
        family: "Woody",
        safetyNote: "IFRA: restricted in some categories.",
        supplier: "",
        pricePaid: null,
        priceQuantity: null,
        notes: "",
      },
    });
  });

  it("edits a material, unlinks a name, and removes it after confirming", async () => {
    const vetiver = material("v", "Vetiver", { links: ["Vetiver oil (Haiti)"], amount: 10 });
    const calls = stubApi({
      "GET /api/cabinet": () => [vetiver],
      "DELETE /api/cabinet/v/links": () => ({ ...vetiver, links: [] }),
      // Like the server: a cleared field is left out of the response.
      "PATCH /api/cabinet/v": (body) => ({ ...vetiver, links: [], ...withoutNulls(body) }),
      "DELETE /api/cabinet/v": () => null,
    });
    render(<CabinetView />);
    await userEvent.click(await screen.findByRole("button", { name: "Edit Vetiver, Neat" }));
    const dialog = screen.getByRole("dialog", { name: "Vetiver" });

    await userEvent.click(within(dialog).getByRole("button", { name: "Unlink Vetiver oil (Haiti)" }));
    await waitFor(() => expect(within(dialog).queryByText("Also counts as")).not.toBeInTheDocument());

    const amount = within(dialog).getByLabelText("Amount on hand");
    await userEvent.clear(amount);
    await userEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "PATCH")!.body).toMatchObject({ amount: null, name: "Vetiver" });

    await userEvent.click(screen.getByRole("button", { name: "Edit Vetiver, Neat" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove from cabinet" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Your cabinet is empty")).toBeInTheDocument();
  });

  it("shows the server's error and keeps the form open", async () => {
    stubApi({ "GET /api/cabinet": () => [] });
    render(<CabinetView />);
    await userEvent.click(await screen.findByRole("button", { name: "Add a material" }));
    vi.stubGlobal("fetch", async () =>
      new Response(JSON.stringify({ success: false, error: "That material is already in your cabinet at this dilution." }), { status: 409 })
    );

    await userEvent.type(screen.getByLabelText("Material"), "Hedione");
    await userEvent.click(screen.getByRole("button", { name: "Add to cabinet" }));

    expect(await screen.findByText("That material is already in your cabinet at this dilution.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("CabinetPicker", () => {
  function Picker({ onAllow }: { onAllow: (n: number) => void }) {
    const [allow, setAllow] = useState(0);
    return (
      <CabinetPicker
        materials={CABINET}
        selected={new Set(CABINET.map((m) => m.id))}
        onChange={() => {}}
        allowPurchases={allow}
        onAllowPurchasesChange={(n) => {
          setAllow(n);
          onAllow(n);
        }}
      />
    );
  }

  it("steps the purchase allowance from 0 to 5, and no further either way", async () => {
    const user = userEvent.setup();
    const onAllow = vi.fn();
    render(<Picker onAllow={onAllow} />);
    const fewer = screen.getByRole("button", { name: "Allow one fewer to buy" });
    const more = screen.getByRole("button", { name: "Allow one more to buy" });
    const value = screen.getByRole("status");

    expect(value).toHaveTextContent("Only what I own");
    expect(fewer).toBeDisabled();

    await user.click(more);
    expect(value).toHaveTextContent("Up to 1 to buy");
    expect(fewer).toBeEnabled();

    for (let i = 0; i < 6; i++) await user.click(more); // extra clicks are ignored at the top
    expect(value).toHaveTextContent("Up to 5 to buy");
    expect(more).toBeDisabled();
    expect(onAllow).toHaveBeenLastCalledWith(5);
    expect(Math.max(...onAllow.mock.calls.map(([n]) => n))).toBe(5);

    await user.click(fewer);
    expect(value).toHaveTextContent("Up to 4 to buy");
  });

  it("works from the keyboard", async () => {
    const user = userEvent.setup();
    render(<Picker onAllow={() => {}} />);

    screen.getByRole("button", { name: "Allow one more to buy" }).focus();
    await user.keyboard("{Enter}{Enter} ");

    expect(screen.getByRole("status")).toHaveTextContent("Up to 3 to buy");
  });
});
