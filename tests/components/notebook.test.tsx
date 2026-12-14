import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import NotebookList from "@/components/features/notebook/NotebookList";
import SaveToNotebook from "@/components/features/notebook/SaveToNotebook";
import NotebookFormulaView from "@/components/features/notebook/NotebookFormulaView";
import { LogBatchDialog, VersionEditorDialog } from "@/components/features/notebook/dialogs";
import { StarInput } from "@/components/features/notebook/parts";
import Modal from "@/components/ui/Modal";
import { moveLegacyFormulas, resetNotebookStore, useLegacyFormulas, useNotebook } from "@/lib/hooks/useNotebook";
import { resetCabinetStore } from "@/lib/hooks/useCabinet";
import { addDays, localToday } from "@/lib/notebook/schedule";
import type { CabinetMaterial, Formula, NotebookFormula, NotebookSummary } from "@/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const LEGACY_KEY = "mip:notebook:v1";

const FORMULA: Formula = {
  name: "Lantern Rain",
  olfactiveFamily: "Woody aromatic",
  tips: [],
  warnings: [],
  ingredients: [
    { ingredientId: "hedione", ingredientName: "Hedione", percentage: 60, role: "middle", dilution: "100%" },
    { ingredientId: "ambroxan", ingredientName: "Ambroxan", percentage: 40, role: "base", dilution: "10%" },
  ],
};

function entry(id: string, name: string, versionNumbers = [1]): NotebookFormula {
  return {
    id,
    name,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    versions: versionNumbers.map((n) => ({
      id: `${id}-v${n}`,
      versionNumber: n,
      source: "compose",
      changeNote: "",
      formula: { ...FORMULA, name },
      createdAt: "2026-12-01T00:00:00.000Z",
      batches: [],
    })),
  };
}

function summary(id: string, name: string, fields: Partial<NotebookSummary> = {}): NotebookSummary {
  return { id, name, family: "Woody", latestVersion: 1, versionCount: 1, batches: [], updatedAt: "2026-12-01T00:00:00.000Z", ...fields };
}

type Handler = (body: unknown) => unknown;
/** Answers fetch() by method and path; a handler returning a Response is sent as is. Anything unexpected fails. */
function stubApi(routes: Record<string, Handler>) {
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path: input, body });
    const handler = routes[`${method} ${input}`];
    if (!handler) throw new Error(`Unexpected request: ${method} ${input}`);
    const result = handler(body);
    if (result instanceof Response) return result;
    return new Response(JSON.stringify({ success: true, data: result }), { status: 200 });
  });
  return calls;
}
const failure = (error: string, status = 400) => new Response(JSON.stringify({ success: false, error }), { status });

beforeEach(() => {
  resetNotebookStore();
  resetCabinetStore();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("formulas saved only in this browser", () => {
  it.each([
    ["not JSON", "{oops"],
    ["not a list", '{"name":"x"}'],
    ["a list of junk", '[null, 42, "x", {"name": 3}]'],
  ])("ignores corrupted saved data (%s) instead of crashing", (_label, raw) => {
    localStorage.setItem(LEGACY_KEY, raw);
    const { result } = renderHook(() => useLegacyFormulas());
    expect(result.current).toEqual([]);
  });

  it("stops offering formulas once the stored copy becomes unreadable", () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify([FORMULA]));
    const { result } = renderHook(() => useLegacyFormulas());
    expect(result.current).toHaveLength(1);

    act(() => {
      localStorage.setItem(LEGACY_KEY, "{oops");
      window.dispatchEvent(new StorageEvent("storage", { key: LEGACY_KEY }));
    });
    expect(result.current).toEqual([]);
    // and reading again doesn't bring the old list back
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: LEGACY_KEY })));
    expect(result.current).toEqual([]);
  });

  it("moves them into the notebook and keeps any that fail in the browser", async () => {
    const second = { ...FORMULA, name: "Broken" };
    localStorage.setItem(LEGACY_KEY, JSON.stringify([FORMULA, second]));
    const calls = stubApi({
      "POST /api/notebook": (body) =>
        (body as { formula: Formula }).formula.name === "Broken" ? failure("Percentages must add up to 100% (they add up to 50%).") : entry("f-1", "Lantern Rain"),
    });

    const result = await moveLegacyFormulas();

    expect(result).toEqual({ moved: 1, failed: [{ name: "Broken", error: "Percentages must add up to 100% (they add up to 50%)." }] });
    expect(calls.map((c) => (c.body as { source: string }).source)).toEqual(["import", "import"]);
    expect(JSON.parse(localStorage.getItem(LEGACY_KEY)!).map((f: Formula) => f.name)).toEqual(["Broken"]);
  });

  it("removes each formula as it moves, so stopping part-way can't duplicate it", async () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify([FORMULA, { ...FORMULA, name: "Second" }]));
    const left: string[][] = [];
    stubApi({
      "POST /api/notebook": () => {
        left.push(JSON.parse(localStorage.getItem(LEGACY_KEY) ?? "[]").map((f: Formula) => f.name));
        return entry(`f-${left.length}`, "Moved");
      },
    });
    await moveLegacyFormulas();
    expect(left).toEqual([["Lantern Rain", "Second"], ["Second"]]);
  });

  it("clears the browser copy once every formula has moved", async () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify([FORMULA]));
    stubApi({ "POST /api/notebook": () => entry("f-1", "Lantern Rain") });
    await moveLegacyFormulas();
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it("still reports the move when storage can't be written", async () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify([FORMULA]));
    stubApi({ "POST /api/notebook": () => entry("f-1", "Lantern Rain") });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    await expect(moveLegacyFormulas()).resolves.toEqual({ moved: 1, failed: [] });
  });
});

describe("the shared notebook store", () => {
  it("loads once and keeps every component in sync", async () => {
    const calls = stubApi({ "GET /api/notebook": () => [summary("f-1", "Lantern Rain")], "POST /api/notebook": () => entry("f-2", "Second") });
    const a = renderHook(() => useNotebook());
    const b = renderHook(() => useNotebook());
    await waitFor(() => expect(a.result.current.ready).toBe(true));

    const { saveNewFormula } = await import("@/lib/hooks/useNotebook");
    await act(() => saveNewFormula(FORMULA));

    expect(b.result.current.summaries.map((s) => s.name)).toEqual(["Second", "Lantern Rain"]);
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(1);
  });
});

describe("NotebookList", () => {
  const today = localToday();

  it("explains what to do when the notebook is empty", async () => {
    stubApi({ "GET /api/notebook": () => [] });
    render(<NotebookList />);
    expect(await screen.findByText("Your notebook is empty")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Compose a formula →" })).toHaveAttribute("href", "/builder");
  });

  it("shows what needs you first, and filters by status", async () => {
    stubApi({
      "GET /api/notebook": () => [
        summary("f-none", "Untried", { updatedAt: "2026-12-09T00:00:00.000Z" }),
        summary("f-mac", "Steeping", { batches: [{ mixedOn: addDays(today, -3), macerationDays: 28, checkpoints: ["fresh"] }] }),
        summary("f-due", "Smell me", { batches: [{ mixedOn: addDays(today, -7), macerationDays: 28, checkpoints: ["fresh"] }] }),
      ],
    });
    const user = userEvent.setup();
    render(<NotebookList />);

    const cards = await screen.findAllByRole("listitem");
    expect(cards.map((c) => within(c).getByRole("link").textContent)).toEqual(["Smell me", "Steeping", "Untried"]);
    expect(within(cards[0]).getByText(/1 week smell due today/)).toBeInTheDocument();
    expect(within(cards[1]).getByRole("progressbar", { name: "Maceration" })).toHaveAttribute("aria-valuenow", "3");
    expect(within(cards[0]).getByRole("link")).toHaveAttribute("href", "/builder/notebook/f-due");

    const filters = screen.getByRole("group", { name: "Show" });
    expect(within(filters).queryByRole("button", { name: /Mixed/ })).not.toBeInTheDocument(); // empty filters are hidden
    const due = within(filters).getByRole("button", { name: "Smell due 1" });
    await user.click(due);
    expect(due).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("shows the error and lets you try again", async () => {
    let fail = true;
    stubApi({ "GET /api/notebook": () => (fail ? failure("Database unavailable.", 503) : [summary("f-1", "Lantern Rain")]) });
    const user = userEvent.setup();
    render(<NotebookList />);

    expect(await screen.findByText("Database unavailable.")).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Lantern Rain" })).toBeInTheDocument();
  });

  it("offers to move formulas saved in this browser, and says which couldn't move", async () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify([FORMULA, { ...FORMULA, name: "Broken" }]));
    stubApi({
      "GET /api/notebook": () => [],
      "POST /api/notebook": (body) => ((body as { formula: Formula }).formula.name === "Broken" ? failure("Add at least one material.") : entry("f-1", "Lantern Rain")),
    });
    const user = userEvent.setup();
    render(<NotebookList />);

    expect(await screen.findByText("2 formulas are saved only in this browser")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Move to notebook" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Moved 1. 1 couldn’t be moved and stay in this browser: Broken (Add at least one material.)");
    expect(screen.getByText("1 formula is saved only in this browser")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Lantern Rain" })).toBeInTheDocument();
  });
});

describe("SaveToNotebook", () => {
  it("saves straight away when the notebook is empty, then links to it", async () => {
    const calls = stubApi({ "GET /api/notebook": () => [], "POST /api/notebook": () => entry("f-1", "Lantern Rain") });
    const user = userEvent.setup();
    render(<SaveToNotebook formula={FORMULA} />);

    await user.click(await screen.findByRole("button", { name: "Save to notebook" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Saved as Lantern Rain · version 1");
    expect(screen.getByRole("link", { name: "Open in notebook →" })).toHaveAttribute("href", "/builder/notebook/f-1");
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ formula: FORMULA, source: "compose" });
  });

  it("shows why a save failed", async () => {
    stubApi({ "GET /api/notebook": () => [], "POST /api/notebook": () => failure("Couldn't save this formula. Please try again.", 500) });
    const user = userEvent.setup();
    render(<SaveToNotebook formula={FORMULA} />);
    await user.click(await screen.findByRole("button", { name: "Save to notebook" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save this formula. Please try again.");
  });

  it("saves as the next version of a chosen formula", async () => {
    const calls = stubApi({
      "GET /api/notebook": () => [summary("f-1", "Lantern Rain", { latestVersion: 2 }), summary("f-2", "Other")],
      "POST /api/notebook/f-1/versions": () => entry("f-1", "Lantern Rain", [3, 2, 1]),
    });
    const user = userEvent.setup();
    render(<SaveToNotebook formula={FORMULA} />);

    const menu = await screen.findByRole("button", { name: /Save to notebook/, expanded: false });
    await user.click(menu);
    expect(menu).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /As a new formula/ })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: /As a new version of…/ }));

    const dialog = screen.getByRole("dialog", { name: "Save as a new version" });
    await user.click(within(dialog).getByRole("button", { name: "Save version" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Choose the formula this is a new version of.");

    await user.click(within(dialog).getByRole("radio", { name: /Lantern Rain/ }));
    expect(within(dialog).getByText("becomes version 3")).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText("What changed"));
    await user.type(within(dialog).getByLabelText("What changed"), "Drier");
    await user.click(within(dialog).getByRole("button", { name: "Save version" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Saved as Lantern Rain · version 3");
    expect(calls.at(-1)!.body).toEqual({ formula: FORMULA, source: "compose", changeNote: "Drier" });
  });

  it("doesn't save twice when chosen again while saving", async () => {
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => (finish = resolve));
    const calls = stubApi({ "GET /api/notebook": () => [summary("f-1", "Other")], "POST /api/notebook": () => entry("f-2", "Lantern Rain") });
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const response = await answer(input, init);
      if (init?.method === "POST") await waiting;
      return response;
    });
    const user = userEvent.setup();
    render(<SaveToNotebook formula={FORMULA} />);
    await user.click(await screen.findByRole("button", { name: /Save to notebook/, expanded: false }));
    await user.click(screen.getByRole("button", { name: /As a new formula/ }));
    await user.click(screen.getByRole("button", { name: /Saving…/ }));
    await user.click(screen.getByRole("button", { name: /As a new formula/ }));
    await act(async () => finish());
    expect(await screen.findByRole("status")).toHaveTextContent("Saved as Lantern Rain");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("closes the menu with Escape and returns focus to its button", async () => {
    stubApi({ "GET /api/notebook": () => [summary("f-1", "Lantern Rain")] });
    const user = userEvent.setup();
    render(<SaveToNotebook formula={FORMULA} />);

    const menu = await screen.findByRole("button", { name: /Save to notebook/, expanded: false });
    await user.click(menu);
    await user.keyboard("{Escape}");
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(menu).toHaveFocus();
  });

  it("returns focus to the menu button when the version dialog closes", async () => {
    stubApi({ "GET /api/notebook": () => [summary("f-1", "Lantern Rain")] });
    const user = userEvent.setup();
    render(<SaveToNotebook formula={FORMULA} />);

    const menu = await screen.findByRole("button", { name: /Save to notebook/, expanded: false });
    await user.click(menu);
    await user.click(screen.getByRole("button", { name: /As a new version of…/ }));
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(menu).toHaveFocus();
  });
});

describe("LogBatchDialog", () => {
  it("ticks the cabinet box even when the cabinet loads after it opens, and keeps your choice", async () => {
    const hedione = { id: "m-1", name: "Hedione", dilutionPercent: 100, solvent: "", unit: "g", amount: 30, links: [] } as unknown as CabinetMaterial;
    const version = entry("f-1", "Lantern Rain").versions[0];
    const { rerender } = render(<LogBatchDialog isOpen onClose={() => {}} version={version} cabinet={[]} />);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    rerender(<LogBatchDialog isOpen onClose={() => {}} version={version} cabinet={[hedione]} />);
    expect(screen.getByRole("checkbox")).toBeChecked();
    await userEvent.setup().click(screen.getByRole("checkbox"));
    rerender(<LogBatchDialog isOpen onClose={() => {}} version={version} cabinet={[{ ...hedione, amount: 20 }]} />);
    expect(screen.getByRole("checkbox")).not.toBeChecked();
  });
});

describe("NotebookFormulaView", () => {
  it("uses the formula's current name everywhere after a rename", async () => {
    const renamed = { ...entry("f-1", "Old name"), name: "New name" };
    const calls = stubApi({ "GET /api/notebook/f-1": () => renamed, "GET /api/cabinet": () => [], "POST /api/notebook/f-1/versions": () => renamed });
    const user = userEvent.setup();
    render(<NotebookFormulaView id="f-1" />);
    await user.click(await screen.findByRole("button", { name: "Log a batch" }));
    expect(screen.getByRole("dialog", { name: "Log a batch" })).toHaveTextContent("New name · version 1");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /New version/ }));
    await user.click(screen.getByRole("button", { name: /Edit by hand/ }));
    await user.click(screen.getByRole("button", { name: "Save as version 2" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect((calls.find((c) => c.method === "POST")!.body as { formula: Formula }).formula.name).toBe("New name");
  });

  it("dates a version by your own calendar, not UTC", async () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    try {
      const evening = entry("f-1", "Lantern Rain");
      evening.versions[0].createdAt = "2026-12-14T04:00:00.000Z"; // 8 pm on Dec 13 in Los Angeles
      stubApi({ "GET /api/notebook/f-1": () => evening, "GET /api/cabinet": () => [] });
      render(<NotebookFormulaView id="f-1" />);
      expect(await screen.findByRole("button", { name: /Version 1/ })).toHaveTextContent("Dec 13");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("VersionEditorDialog", () => {
  function renderEditor(onSaved = vi.fn()) {
    const calls = stubApi({ "POST /api/notebook/f-1/versions": () => entry("f-1", "Lantern Rain", [2, 1]) });
    render(
      <VersionEditorDialog isOpen onClose={() => {}} formulaId="f-1" base={FORMULA} baseLabel="version 1" nextNumber={2} start={FORMULA} source="manual" onSaved={onSaved} />
    );
    return { calls, onSaved, dialog: screen.getByRole("dialog", { name: "Version 2" }) };
  }

  it("keeps a live total and scales it to exactly 100%", async () => {
    const user = userEvent.setup();
    const { dialog } = renderEditor();
    expect(within(dialog).getByText(/^Total 100%/)).toHaveTextContent("Total 100% ✓");

    await user.clear(within(dialog).getByLabelText("Percent of Hedione"));
    await user.type(within(dialog).getByLabelText("Percent of Hedione"), "80");
    expect(within(dialog).getByText(/^Total/)).toHaveTextContent("Total 120% · 20% too much");

    await user.click(within(dialog).getByRole("button", { name: "Scale to 100%" }));
    expect(within(dialog).getByLabelText("Percent of Hedione")).toHaveValue(66.67);
    expect(within(dialog).getByLabelText("Percent of Ambroxan")).toHaveValue(33.33);
    expect(within(dialog).getByText(/^Total/)).toHaveTextContent("Total 100% ✓");
    expect(within(dialog).queryByRole("button", { name: "Scale to 100%" })).not.toBeInTheDocument();
  });

  it("won't save an unbalanced recipe, and says how to fix it", async () => {
    const user = userEvent.setup();
    const { dialog, calls } = renderEditor();
    await user.click(within(dialog).getByRole("button", { name: "Remove Ambroxan" }));
    await user.click(within(dialog).getByRole("button", { name: "Save as version 2" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Percentages must add up to 100% (they add up to 60%). Adjust them, or use “Scale to 100%”.");
    expect(calls).toHaveLength(0);
  });

  it("focuses a new row, and won't drop one that has an amount but no name", async () => {
    const user = userEvent.setup();
    const { dialog, calls } = renderEditor();

    await user.click(within(dialog).getByRole("button", { name: "+ Add material" }));
    expect(within(dialog).getByLabelText("Name of material 3")).toHaveFocus();
    await user.type(within(dialog).getByLabelText("Percent of material 3"), "10");
    await user.clear(within(dialog).getByLabelText("Percent of Hedione"));
    await user.type(within(dialog).getByLabelText("Percent of Hedione"), "50");
    await user.click(within(dialog).getByRole("button", { name: "Save as version 2" }));

    expect(within(dialog).getByRole("alert")).toHaveTextContent("Every material needs a name. Name it, or remove the row.");
    expect(calls).toHaveLength(0);
  });

  it("saves the edited recipe with what changed", async () => {
    const user = userEvent.setup();
    const { dialog, calls, onSaved } = renderEditor();

    await user.click(within(dialog).getByRole("button", { name: "+ Add material" }));
    await user.type(within(dialog).getByLabelText("Name of material 3"), "Vetiver");
    await user.selectOptions(within(dialog).getByLabelText("Layer of Vetiver"), "base");
    await user.type(within(dialog).getByLabelText("Percent of Vetiver"), "10");
    await user.clear(within(dialog).getByLabelText("Percent of Hedione"));
    await user.type(within(dialog).getByLabelText("Percent of Hedione"), "50");
    expect(within(dialog).getAllByRole("row").at(-1)).toHaveTextContent("new");
    await user.type(within(dialog).getByLabelText("What changed (optional)"), "Drier base");
    await user.click(within(dialog).getByRole("button", { name: "Save as version 2" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const body = calls[0].body as { formula: Formula; source: string; changeNote: string };
    expect(body.source).toBe("manual");
    expect(body.changeNote).toBe("Drier base");
    expect(body.formula.ingredients.map((i) => [i.ingredientName, i.role, i.percentage])).toEqual([
      ["Hedione", "middle", 50],
      ["Ambroxan", "base", 40],
      ["Vetiver", "base", 10],
    ]);
  });
});

describe("StarInput", () => {
  function Harness() {
    const [value, setValue] = useState<number | null>(null);
    return (
      <>
        <StarInput value={value} onChange={setValue} legend="How it smells" />
        <output>{value ?? "none"}</output>
      </>
    );
  }

  it("is a labelled group of radio buttons, starting at no rating", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const group = screen.getByRole("group", { name: "How it smells" });
    expect(within(group).getAllByRole("radio")).toHaveLength(6);
    expect(within(group).getByRole("radio", { name: /No rating/ })).toBeChecked();

    await user.click(within(group).getByRole("radio", { name: "4 of 5 stars" }));
    expect(screen.getByRole("status")).toHaveTextContent("4");

    await user.keyboard("{ArrowLeft}");
    expect(within(group).getByRole("radio", { name: "3 of 5 stars" })).toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent("3");

    await user.click(within(group).getByRole("radio", { name: /No rating/ }));
    expect(screen.getByRole("status")).toHaveTextContent("none");
  });
});

describe("Modal", () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        <Modal isOpen={open} onClose={() => setOpen(false)} title="Example">
          <input aria-label="First field" />
          <button>Last action</button>
        </Modal>
      </>
    );
  }

  it("keeps Tab inside the dialog and returns focus to the opener", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open" });
    await user.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Example" });
    expect(dialog).toHaveFocus();

    await user.tab();
    expect(within(dialog).getByRole("button", { name: "Close" })).toHaveFocus();
    await user.tab();
    await user.tab();
    expect(within(dialog).getByRole("button", { name: "Last action" })).toHaveFocus();
    await user.tab();
    expect(within(dialog).getByRole("button", { name: "Close" })).toHaveFocus(); // wrapped around
    await user.tab({ shift: true });
    expect(within(dialog).getByRole("button", { name: "Last action" })).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});
