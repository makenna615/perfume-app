"use client";

import { MAX_PURCHASES, purchaseLabel } from "@/lib/cabinet/match";

const STEP_BUTTON =
  "h-9 w-9 cursor-pointer rounded-full text-lg leading-none text-ink hover:bg-paper disabled:cursor-not-allowed disabled:text-ink-faint disabled:hover:bg-transparent";

/** How many materials you don't own a formula may add: 0 ("Only what I own") to MAX_PURCHASES. */
export default function PurchaseStepper({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="inline-flex items-center rounded-full border border-line">
        <button
          type="button"
          className={STEP_BUTTON}
          aria-label="Allow one fewer to buy"
          disabled={value <= 0}
          onClick={() => onChange(Math.max(0, value - 1))}
        >
          −
        </button>
        <output aria-live="polite" className="min-w-32 px-2 text-center text-sm tabular-nums">
          {purchaseLabel(value)}
        </output>
        <button
          type="button"
          className={STEP_BUTTON}
          aria-label="Allow one more to buy"
          disabled={value >= MAX_PURCHASES}
          onClick={() => onChange(Math.min(MAX_PURCHASES, value + 1))}
        >
          +
        </button>
      </div>
      <span className="text-xs text-ink-faint">
        {value > 0 ? "Only where each clearly improves the formula." : `Allow up to ${MAX_PURCHASES} you’d buy.`}
      </span>
    </div>
  );
}
