"use client";

import { useEffect, useId, useRef, useState } from "react";
import Button from "@/components/ui/Button";

/** A read-only rating, e.g. ★★★☆☆ (read as "3 of 5 stars"). */
export function Stars({ value }: { value: number }) {
  return (
    <span className="whitespace-nowrap tracking-widest">
      <span aria-hidden className="text-resin">
        {"★".repeat(value)}
      </span>
      <span aria-hidden className="text-line-strong">
        {"★".repeat(5 - value)}
      </span>
      <span className="sr-only">{value} of 5 stars</span>
    </span>
  );
}

/**
 * Choose a rating: real radio buttons (arrow keys move between them), shown as stars.
 * "No rating" is the first choice, so a note can be words only.
 */
export function StarInput({ value, onChange, legend = "Rating" }: { value: number | null; onChange: (value: number | null) => void; legend?: string }) {
  const name = useId();
  const options: Array<{ value: number | null; label: string }> = [
    { value: null, label: "No rating" },
    ...[1, 2, 3, 4, 5].map((n) => ({ value: n, label: `${n} of 5 stars` })),
  ];
  return (
    <fieldset>
      <legend className="eyebrow mb-2">{legend}</legend>
      <div className="flex items-center gap-1">
        {options.map((option) => {
          const checked = value === option.value;
          const filled = option.value !== null && value !== null && option.value <= value;
          return (
            <label
              key={option.label}
              className={`flex h-10 cursor-pointer items-center justify-center rounded-full has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 ${
                option.value === null ? `mr-2 border px-3 text-sm ${checked ? "border-ink bg-ink text-paper" : "border-line text-ink-soft hover:border-ink"}` : "w-9 text-2xl"
              }`}
            >
              <input type="radio" name={name} className="sr-only" checked={checked} onChange={() => onChange(option.value)} />
              {option.value === null ? (
                "None"
              ) : (
                <span aria-hidden className={filled ? "text-resin" : "text-line-strong hover:text-ink-faint"}>
                  ★
                </span>
              )}
              <span className="sr-only">{option.label}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** A thin progress bar with its text beside it (the text is what screen readers hear). */
export function Progress({ value, max, label }: { value: number; max: number; label: string }) {
  const percent = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 100;
  return (
    <div className="flex items-center gap-3">
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Math.min(value, max)}
        aria-valuetext={label}
        aria-label="Maceration"
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-paper-deep"
      >
        <div className="h-full rounded-full bg-resin" style={{ width: `${percent}%` }} />
      </div>
      <span className="shrink-0 text-xs tabular-nums text-ink-soft">{label}</span>
    </div>
  );
}

export interface MenuItem {
  label: string;
  hint?: string;
  onSelect: () => void;
}

/**
 * A button that opens a short list of actions. Escape or clicking elsewhere closes it and
 * returns focus to the button; the first action is focused when it opens.
 */
export function MenuButton({ label, items, variant = "secondary", size = "sm" }: { label: string; items: MenuItem[]; variant?: "primary" | "secondary"; size?: "sm" | "md" }) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    wrapper.current?.querySelector<HTMLButtonElement>("[data-menu-item]")?.focus();
    const onPointer = (event: PointerEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrapper} className="relative">
      <Button ref={button} size={size} variant={variant} aria-expanded={open} aria-controls={menuId} onClick={() => setOpen(!open)}>
        {label} <span aria-hidden>▾</span>
      </Button>
      {open && (
        <ul id={menuId} className="absolute right-0 z-30 mt-2 w-72 overflow-hidden rounded-sm border border-line bg-card shadow-lg">
          {items.map((item) => (
            <li key={item.label}>
              <button
                type="button"
                data-menu-item
                className="block w-full cursor-pointer px-4 py-3 text-left text-sm hover:bg-paper-deep focus-visible:bg-paper-deep"
                onClick={() => {
                  setOpen(false);
                  // Back on the button before the action runs, so a dialog it opens returns focus here.
                  button.current?.focus();
                  item.onSelect();
                }}
              >
                <span className="font-medium">{item.label}</span>
                {item.hint && <span className="mt-0.5 block text-xs text-ink-soft">{item.hint}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A form's closing row: an error (announced), then Cancel and the main action. */
export function DialogActions({ error, onCancel, children }: { error?: string | null; onCancel: () => void; children: React.ReactNode }) {
  return (
    <div className="space-y-3 border-t border-line pt-4">
      <p role="alert" className="text-sm text-alert empty:hidden">
        {error}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        {children}
      </div>
    </div>
  );
}

export const selectClass =
  "h-10 w-full rounded-sm border border-line bg-card px-3 text-sm text-ink outline-none transition-colors focus:border-ink";
