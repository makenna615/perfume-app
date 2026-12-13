"use client";

import Link from "next/link";
import type { CabinetMaterial } from "@/types";
import { LAYER_DOT } from "@/components/ui/Tag";
import { MAX_PURCHASES, dilutionLabel, purchaseLabel } from "@/lib/cabinet/match";

const STEP_BUTTON =
  "h-9 w-9 cursor-pointer rounded-full text-lg leading-none text-ink hover:bg-paper disabled:cursor-not-allowed disabled:text-ink-faint disabled:hover:bg-transparent";

interface CabinetPickerProps {
  materials: CabinetMaterial[];
  selected: Set<string>;
  onChange: (selected: Set<string>) => void;
  allowPurchases: number;
  onAllowPurchasesChange: (value: number) => void;
}

/** Compose "From my cabinet": choose which owned materials the formula may use. */
export default function CabinetPicker({ materials, selected, onChange, allowPurchases, onAllowPurchasesChange }: CabinetPickerProps) {
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next);
  };

  return (
    <div className="space-y-5">
      <fieldset>
        <legend className="mb-3 flex w-full flex-wrap items-baseline justify-between gap-2">
          <span className="eyebrow">Materials to use</span>
          <span className="flex items-center gap-3 text-sm text-ink-soft">
            <span className="tabular">
              {selected.size} of {materials.length} selected
            </span>
            <button type="button" className="link cursor-pointer" onClick={() => onChange(new Set(materials.map((m) => m.id)))}>
              All
            </button>
            <button type="button" className="link cursor-pointer" onClick={() => onChange(new Set())}>
              None
            </button>
          </span>
        </legend>
        <ul className="grid max-h-80 gap-1 overflow-y-auto rounded-sm border border-line bg-card p-2 sm:grid-cols-2">
          {materials.map((m) => (
            <li key={m.id}>
              <label className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-paper">
                <input
                  type="checkbox"
                  checked={selected.has(m.id)}
                  onChange={() => toggle(m.id)}
                  className="accent-[var(--color-resin)]"
                />
                {m.role && <span className={`h-2 w-2 shrink-0 rounded-full ${LAYER_DOT[m.role]}`} aria-hidden />}
                <span className="truncate">
                  {m.name}
                  {m.dilutionPercent < 100 && <span className="text-ink-faint"> · {dilutionLabel(m)}</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-ink-faint">
          Edit or add materials in your{" "}
          <Link href="/cabinet" className="link">
            cabinet
          </Link>
          .
        </p>
      </fieldset>

      <fieldset>
        <legend className="eyebrow mb-2">Materials you don’t own</legend>
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center rounded-full border border-line">
            <button
              type="button"
              className={STEP_BUTTON}
              aria-label="Allow one fewer to buy"
              disabled={allowPurchases <= 0}
              onClick={() => onAllowPurchasesChange(Math.max(0, allowPurchases - 1))}
            >
              −
            </button>
            <output aria-live="polite" className="min-w-32 px-2 text-center text-sm tabular-nums">
              {purchaseLabel(allowPurchases)}
            </output>
            <button
              type="button"
              className={STEP_BUTTON}
              aria-label="Allow one more to buy"
              disabled={allowPurchases >= MAX_PURCHASES}
              onClick={() => onAllowPurchasesChange(Math.min(MAX_PURCHASES, allowPurchases + 1))}
            >
              +
            </button>
          </div>
          <span className="text-xs text-ink-faint">
            {allowPurchases > 0 ? "Only where each clearly improves the formula." : `Allow up to ${MAX_PURCHASES} you’d buy.`}
          </span>
        </div>
      </fieldset>
    </div>
  );
}
