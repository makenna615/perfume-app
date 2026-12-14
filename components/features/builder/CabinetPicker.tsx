"use client";

import Link from "next/link";
import type { CabinetMaterial } from "@/types";
import { LAYER_DOT } from "@/components/ui/Tag";
import { dilutionLabel } from "@/lib/cabinet/match";
import PurchaseStepper from "@/components/features/builder/PurchaseStepper";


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
        <PurchaseStepper value={allowPurchases} onChange={onAllowPurchasesChange} />
      </fieldset>
    </div>
  );
}
