"use client";

import Link from "next/link";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import type { BuilderMode, OptimizationMode } from "@/types";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Textarea from "@/components/ui/Textarea";
import Segmented from "@/components/ui/Segmented";
import Loader from "@/components/ui/Loader";
import Notice from "@/components/ui/Notice";
import FormulaSheet from "@/components/features/builder/FormulaSheet";
import CabinetPicker from "@/components/features/builder/CabinetPicker";
import { useGenerateFormula } from "@/lib/hooks/useGenerateFormula";
import SaveToNotebook from "@/components/features/notebook/SaveToNotebook";
import NotebookList from "@/components/features/notebook/NotebookList";
import { useNotebook } from "@/lib/hooks/useNotebook";
import { useCabinet } from "@/lib/hooks/useCabinet";

const MODES: { value: BuilderMode; label: string; hint: string }[] = [
  { value: "vibe", label: "From a memory", hint: "Describe a place, moment or mood" },
  { value: "ingredients", label: "From my cabinet", hint: "Use the materials you own" },
  { value: "inspired", label: "Inspired by", hint: "An original take on a perfume" },
];

const OPTIMIZATIONS: { value: OptimizationMode; label: string; hint: string }[] = [
  { value: "balanced", label: "Balanced", hint: "A clear three-act evolution" },
  { value: "longevity", label: "Longevity", hint: "Base-heavy, lasts on skin" },
  { value: "projection", label: "Projection", hint: "Diffusive, fills a room" },
];

const EXAMPLES: Record<BuilderMode, string[]> = {
  vibe: [
    "My grandmother's linen cupboard — lavender, starch and old wood",
    "A rainy pine forest at dusk",
    "Fresh espresso and a cashmere sweater on a winter morning",
  ],
  ingredients: [
    "Bergamot oil FCF, Hedione, Iso E Super, Ambroxan, vanillin, cedarwood oil",
    "Lavender oil, tonka bean absolute, coumarin, patchouli oil, Galaxolide",
  ],
  inspired: ["Le Labo Santal 33", "Guerlain Shalimar", "Maison Margiela Replica Lazy Sunday Morning"],
};

const LOADING_COPY: Record<BuilderMode, string> = {
  vibe: "Translating the memory into materials…",
  ingredients: "Balancing what’s in your cabinet…",
  inspired: "Studying the reference and taking a new direction…",
};

function isMode(value: string | null): value is BuilderMode {
  return value === "vibe" || value === "ingredients" || value === "inspired";
}

function ComposeTab() {
  const params = useSearchParams();
  const initialMode = params.get("mode");
  const [mode, setMode] = useState<BuilderMode>(isMode(initialMode) ? initialMode : "vibe");
  const [input, setInput] = useState(params.get("q") ?? "");
  const [optimization, setOptimization] = useState<OptimizationMode>("balanced");
  const { generate, formula, loading, error } = useGenerateFormula();
  const cabinet = useCabinet();
  // Which cabinet materials to compose from (null = all of them, including ones added later).
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [allowPurchases, setAllowPurchases] = useState(0);
  const selected = picked ?? new Set(cabinet.materials.map((m) => m.id));
  // From my cabinet: pick from the cabinet when it has materials, otherwise type a list.
  const usePicker = mode === "ingredients" && cabinet.materials.length > 0;
  const canSubmit = usePicker ? selected.size >= 2 : Boolean(input.trim());

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    if (usePicker) {
      await generate(mode, "", optimization, { materialIds: [...selected], allowPurchases });
    } else {
      await generate(mode, input, optimization);
    }
  };

  return (
    <>
      <form onSubmit={submit} className="mt-10 grid gap-10 lg:grid-cols-[1fr_20rem] lg:gap-14">
        <div className="space-y-8">
          <Segmented
            label="Starting point"
            options={MODES}
            value={mode}
            onChange={(value) => {
              setMode(value);
              setInput("");
            }}
          />

          {usePicker ? (
            <CabinetPicker
              materials={cabinet.materials}
              selected={selected}
              onChange={setPicked}
              allowPurchases={allowPurchases}
              onAllowPurchasesChange={setAllowPurchases}
            />
          ) : mode === "inspired" ? (
            <Input
              label="Perfume to take inspiration from"
              placeholder="Le Labo Santal 33"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={400}
            />
          ) : (
            <Textarea
              label={mode === "vibe" ? "The memory or mood" : "Materials you own"}
              placeholder={
                mode === "vibe"
                  ? "Salt on warm skin after a day at the beach…"
                  : "Bergamot oil, Hedione, Iso E Super, vanillin…"
              }
              helperText={
                mode === "vibe"
                  ? "Specific sensory details — places, textures, seasons, times of day — give the best results."
                  : (
                      <>
                        Separate with commas. Real material names (e.g. “Galaxolide”) work better than notes (“white musk”).
                        {cabinet.ready && (
                          <>
                            {" "}Or add them to your{" "}
                            <Link href="/cabinet" className="link">
                              cabinet
                            </Link>{" "}
                            to pick from them every time.
                          </>
                        )}
                      </>
                    )
              }
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={400}
              rows={4}
            />
          )}

          {!usePicker && (
          <div className="flex flex-wrap gap-2 text-sm">
            {EXAMPLES[mode].map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => setInput(example)}
                className="cursor-pointer rounded-full border border-line px-3 py-1 text-left text-ink-soft transition-colors hover:border-ink hover:text-ink"
              >
                {example}
              </button>
            ))}
          </div>
          )}
        </div>

        <div className="space-y-6 lg:border-l lg:border-line lg:pl-10">
          <fieldset>
            <legend className="eyebrow mb-3">Optimise for</legend>
            <div className="space-y-2">
              {OPTIMIZATIONS.map((option) => (
                <label
                  key={option.value}
                  className={`flex cursor-pointer gap-3 rounded-sm border p-3 transition-colors ${
                    optimization === option.value ? "border-ink bg-card" : "border-line hover:border-line-strong"
                  }`}
                >
                  <input
                    type="radio"
                    name="optimization"
                    value={option.value}
                    checked={optimization === option.value}
                    onChange={() => setOptimization(option.value)}
                    className="mt-1 accent-[var(--color-resin)]"
                  />
                  <span>
                    <span className="block text-sm font-medium">{option.label}</span>
                    <span className="block text-xs text-ink-faint">{option.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <Button type="submit" size="lg" className="w-full" disabled={!canSubmit} isLoading={loading}>
            {loading ? "Composing…" : "Compose formula"}
          </Button>
          <p className="text-xs leading-relaxed text-ink-faint">
            Formulas use real, purchasable materials at realistic levels with IFRA notes. Always test on a smelling strip
            first and check current IFRA limits before applying to skin.
          </p>
        </div>
      </form>

      <section id="formula" className="mt-16 scroll-mt-24">
        {loading && <Loader label={LOADING_COPY[mode]} detail="Good formulas take a moment — usually 15–30 seconds." />}
        {!loading && error && <Notice tone="error">{error}</Notice>}
        {!loading && formula && (
          <FormulaSheet
            key={formula.createdAt ?? formula.id}
            formula={formula}
            cabinet={cabinet.ready ? cabinet.materials : undefined}
            actions={<SaveToNotebook formula={formula} />}
          />
        )}
      </section>

    </>
  );
}

/**
 * Compose has two tabs: composing a formula, and the notebook of formulas you're refining.
 * The tabs are links (?tab=notebook), so the back button and bookmarks work. Compose stays
 * mounted while the notebook is shown, so a formula you just composed isn't lost.
 */
export default function BuilderView() {
  const params = useSearchParams();
  const onNotebook = params.get("tab") === "notebook";
  const { summaries, ready } = useNotebook();
  const tabs = [
    { href: "/builder", label: "Compose", current: !onNotebook, count: null },
    { href: "/builder?tab=notebook", label: "Notebook", current: onNotebook, count: ready ? summaries.length : null },
  ];
  return (
    <>
      <nav aria-label="Compose or notebook" className="mt-10 flex gap-8 border-b border-line print:hidden">
        {tabs.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            scroll={false}
            aria-current={tab.current ? "page" : undefined}
            className={`-mb-px flex items-center gap-2 border-b-2 pb-3 text-sm font-medium transition-colors ${
              tab.current ? "border-ink text-ink" : "border-transparent text-ink-soft hover:text-ink"
            }`}
          >
            {tab.label}
            {tab.count !== null && (
              <span className="rounded-full bg-paper-deep px-2 text-xs tabular-nums text-ink-soft">
                {tab.count}
                <span className="sr-only"> formulas</span>
              </span>
            )}
          </Link>
        ))}
      </nav>
      <div hidden={onNotebook}>
        <ComposeTab />
      </div>
      {onNotebook && <NotebookList />}
    </>
  );
}
