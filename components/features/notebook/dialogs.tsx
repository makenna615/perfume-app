"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { CabinetMaterial, Formula, FormulaIngredient, NoteRole, NotebookBatch, NotebookVersion, SmellCheckpoint, SmellNote } from "@/types";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Textarea from "@/components/ui/Textarea";
import Modal from "@/components/ui/Modal";
import Notice from "@/components/ui/Notice";
import Loader from "@/components/ui/Loader";
import { LAYER_DOT, LAYER_LABEL } from "@/components/ui/Tag";
import PurchaseStepper from "@/components/features/builder/PurchaseStepper";
import { DialogActions, StarInput, Stars, selectClass } from "@/components/features/notebook/parts";
import {
  deleteBatch,
  deleteFormula,
  deleteSmellNote,
  logBatch,
  proposeRevision,
  renameFormula,
  saveSmellNote,
  saveVersion,
  updateSmellNote,
} from "@/lib/hooks/useNotebook";
import { CHECKPOINT_LABEL, localToday, macerationDaysFrom } from "@/lib/notebook/schedule";
import { NOTEBOOK_LIMITS, TOTAL_TOLERANCE, formulaTotal } from "@/lib/notebook/model";
import { batchUsage, bottleLabel } from "@/lib/notebook/usage";
import { slug } from "@/lib/ai/sanitize";

const fmt = (n: number, digits = 2) => Number(n.toFixed(digits)).toString();

// ---------------------------------------------------------------------------
// Comparing two recipes
// ---------------------------------------------------------------------------

function Change({ from, to }: { from?: number; to?: number }) {
  if (from === to) return <span className="text-ink-soft">—<span className="sr-only">no change</span></span>;
  if (from === undefined) return <span className="text-moss">added</span>;
  if (to === undefined) return <span className="text-alert">removed</span>;
  const d = Math.round((to - from) * 100) / 100;
  return (
    <span className={d > 0 ? "text-moss" : "text-alert"}>
      <span aria-hidden>{d > 0 ? "▲" : "▼"} </span>
      <span className="sr-only">{d > 0 ? "up" : "down"} </span>
      {fmt(Math.abs(d))}
    </span>
  );
}

/** Before/after percentages of every material in either recipe; changed rows are tinted. */
export function DiffTable({ before, after, beforeLabel, afterLabel, caption }: { before: FormulaIngredient[]; after: FormulaIngredient[]; beforeLabel: string; afterLabel: string; caption: string }) {
  const rows = useMemo(() => {
    const key = (i: FormulaIngredient) => slug(i.ingredientName);
    const a = new Map(before.map((i) => [key(i), i]));
    const b = new Map(after.map((i) => [key(i), i]));
    return [...new Set([...a.keys(), ...b.keys()])].map((k) => ({ key: k, name: (b.get(k) ?? a.get(k))!.ingredientName, from: a.get(k)?.percentage, to: b.get(k)?.percentage }));
  }, [before, after]);
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="border-b border-line text-left text-xs text-ink-soft">
          <th scope="col" className="py-2 font-medium">Material</th>
          <th scope="col" className="py-2 text-right font-medium">{beforeLabel}</th>
          <th scope="col" className="py-2 text-right font-medium">{afterLabel}</th>
          <th scope="col" className="py-2 pl-3 text-right font-medium">Change</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className={`border-b border-line/60 ${r.from !== r.to ? "bg-resin-wash/40" : ""}`}>
            <th scope="row" className="py-2 text-left font-normal">{r.name}</th>
            <td className="py-2 text-right tabular-nums">{r.from === undefined ? "—" : `${fmt(r.from)}%`}</td>
            <td className="py-2 text-right tabular-nums">{r.to === undefined ? "—" : `${fmt(r.to)}%`}</td>
            <td className="py-2 pl-3 text-right text-xs tabular-nums">
              <Change from={r.from} to={r.to} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function CompareDialog({ isOpen, onClose, versions }: { isOpen: boolean; onClose: () => void; versions: NotebookVersion[] }) {
  const newest = versions[0];
  const [fromId, setFromId] = useState(versions[1]?.id ?? newest.id);
  const [toId, setToId] = useState(newest.id);
  const from = versions.find((v) => v.id === fromId) ?? versions[versions.length - 1];
  const to = versions.find((v) => v.id === toId) ?? newest;
  const best = (v: NotebookVersion) => Math.max(0, ...v.batches.flatMap((b) => b.smellNotes.map((n) => n.rating ?? 0)));
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Compare versions">
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-4">
          {[
            { label: "From", value: from.id, set: setFromId },
            { label: "To", value: to.id, set: setToId },
          ].map((field) => (
            <label key={field.label} className="block">
              <span className="eyebrow mb-1.5 block">{field.label}</span>
              <select className={selectClass} value={field.value} onChange={(e) => field.set(e.target.value)}>
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    Version {v.versionNumber}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <DiffTable
          before={from.formula.ingredients}
          after={to.formula.ingredients}
          beforeLabel={`v${from.versionNumber}`}
          afterLabel={`v${to.versionNumber}`}
          caption={`Version ${from.versionNumber} compared with version ${to.versionNumber}`}
        />
        <dl className="grid grid-cols-2 gap-4 text-sm">
          {[from, to].map((v, i) => (
            <div key={`${v.id}-${i}`}>
              <dt className="eyebrow mb-1">Version {v.versionNumber}</dt>
              <dd className="text-ink-soft">
                {v.batches.length} batch{v.batches.length === 1 ? "" : "es"}
                {best(v) > 0 && (
                  <>
                    {" · best "}
                    <Stars value={best(v)} />
                  </>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// New version by hand (also used to adjust an AI proposal before saving)
// ---------------------------------------------------------------------------

interface EditRow {
  key: string;
  name: string;
  role: NoteRole;
  dilution: string;
  percentage: string;
  base?: FormulaIngredient;
}

const toRows = (ingredients: FormulaIngredient[]): EditRow[] =>
  ingredients.map((i, n) => ({ key: `${n}-${i.ingredientId}`, name: i.ingredientName, role: i.role ?? "middle", dilution: i.dilution ?? "100%", percentage: String(i.percentage), base: i }));

export function VersionEditorDialog({
  isOpen,
  onClose,
  formulaId,
  base,
  baseLabel,
  nextNumber,
  start,
  source,
  initialNote = "",
  onSaved,
}: {
  isOpen: boolean;
  onClose: () => void;
  formulaId: string;
  /** The version the new one is based on (for the "before" column). */
  base: Formula;
  baseLabel: string;
  nextNumber: number;
  /** The recipe to start editing from (the base, or an AI proposal). */
  start: Formula;
  source: "manual" | "ai";
  initialNote?: string;
  onSaved: () => void;
}) {
  const [rows, setRows] = useState<EditRow[]>(() => toRows(start.ingredients));
  const [note, setNote] = useState(initialNote);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastName = useRef<HTMLInputElement>(null);
  const focusNew = useRef(false);
  const totalId = useId();

  // After "+ Add material", move focus to the new row's name field.
  useEffect(() => {
    if (focusNew.current) {
      lastName.current?.focus();
      focusNew.current = false;
    }
  }, [rows.length]);

  const numbers = rows.map((r) => Number(r.percentage));
  const total = formulaTotal(numbers.map((percentage) => ({ percentage: Number.isFinite(percentage) ? percentage : 0 })));
  const balanced = Math.abs(total - 100) <= TOTAL_TOLERANCE;
  const before = new Map(base.ingredients.map((i) => [slug(i.ingredientName), i.percentage]));

  const update = (key: string, patch: Partial<EditRow>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  /** Scales every percentage so they add up to exactly 100. */
  const scale = () => {
    if (total <= 0) return;
    const scaled = rows.map((r) => Math.round(((Number(r.percentage) || 0) / total) * 10000) / 100);
    const drift = Math.round((100 - scaled.reduce((s, n) => s + n, 0)) * 100) / 100;
    const largest = scaled.indexOf(Math.max(...scaled));
    scaled[largest] = Math.round((scaled[largest] + drift) * 100) / 100;
    setRows(rows.map((r, i) => ({ ...r, percentage: String(scaled[i]) })));
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const named = rows.filter((r) => r.name.trim());
    if (named.length === 0) return setError("Add at least one material.");
    if (rows.some((r) => !r.name.trim() && r.percentage.trim() !== "")) return setError("Every material needs a name. Name it, or remove the row.");
    if (named.some((r) => !(Number(r.percentage) > 0))) return setError("Every material needs a percentage above 0.");
    if (!balanced) return setError(`Percentages must add up to 100% (they add up to ${fmt(total)}%). Adjust them, or use “Scale to 100%”.`);
    setSaving(true);
    setError(null);
    try {
      const ingredients: FormulaIngredient[] = named.map((r) => ({
        ...(r.base && slug(r.base.ingredientName) === slug(r.name) ? r.base : {}),
        ingredientId: slug(r.name),
        ingredientName: r.name.trim(),
        role: r.role,
        dilution: r.dilution,
        percentage: Number(r.percentage),
      }));
      await saveVersion(formulaId, { ...start, ingredients }, source, note);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save this version.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Version ${nextNumber}`} subtitle={`Starting from ${baseLabel}. Change amounts, add or remove materials, then save.`}>
      <form onSubmit={save} className="space-y-6">
        <table className="w-full text-sm">
          <caption className="sr-only">Materials of version {nextNumber}</caption>
          <thead>
            <tr className="border-b border-line text-left text-xs text-ink-soft">
              <th scope="col" className="py-2 font-medium">Material</th>
              <th scope="col" className="w-14 py-2 text-right font-medium">Before</th>
              <th scope="col" className="w-24 py-2 text-right font-medium">%</th>
              <th scope="col" className="w-8 py-2"><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const was = before.get(slug(r.name));
              const label = r.name.trim() || `material ${i + 1}`;
              return (
                <tr key={r.key} className="border-b border-line/60 align-top">
                  <td className="py-2 pr-2">
                    <div className="flex items-center gap-2">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${LAYER_DOT[r.role]}`} aria-hidden />
                      <input
                        ref={i === rows.length - 1 ? lastName : undefined}
                        aria-label={`Name of ${label}`}
                        value={r.name}
                        maxLength={NOTEBOOK_LIMITS.ingredientName}
                        onChange={(e) => update(r.key, { name: e.target.value })}
                        placeholder="Material name"
                        className="h-8 w-full min-w-0 rounded-sm border border-transparent bg-transparent px-1 hover:border-line focus:border-ink focus:bg-card focus:outline-none"
                      />
                    </div>
                    <div className="mt-1 flex gap-2 pl-4">
                      <select aria-label={`Layer of ${label}`} value={r.role} onChange={(e) => update(r.key, { role: e.target.value as NoteRole })} className="h-7 rounded-sm border border-line bg-card px-1 text-xs">
                        {(["top", "middle", "base"] as const).map((role) => (
                          <option key={role} value={role}>{LAYER_LABEL[role]}</option>
                        ))}
                      </select>
                      <select aria-label={`Dilution of ${label}`} value={r.dilution} onChange={(e) => update(r.key, { dilution: e.target.value })} className="h-7 rounded-sm border border-line bg-card px-1 text-xs">
                        <option value="100%">Neat</option>
                        <option value="10%">at 10%</option>
                        <option value="1%">at 1%</option>
                      </select>
                    </div>
                  </td>
                  <td className="py-2 pt-3.5 text-right tabular-nums text-ink-soft">{was === undefined ? "new" : `${fmt(was)}`}</td>
                  <td className="py-2 text-right">
                    <input
                      aria-label={`Percent of ${label}`}
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      max="100"
                      value={r.percentage}
                      onChange={(e) => update(r.key, { percentage: e.target.value })}
                      className="h-8 w-20 rounded-sm border border-line bg-card px-2 text-right tabular-nums focus:border-ink focus:outline-none"
                    />
                  </td>
                  <td className="py-2 text-right">
                    <button
                      type="button"
                      aria-label={`Remove ${label}`}
                      className="h-8 w-8 cursor-pointer rounded-full text-lg text-ink-soft hover:bg-paper-deep hover:text-alert"
                      onClick={() => setRows(rows.filter((x) => x.key !== r.key))}
                    >
                      ×
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            className="link cursor-pointer text-sm"
            onClick={() => {
              setRows([...rows, { key: `new-${Date.now()}`, name: "", role: "middle", dilution: "100%", percentage: "" }]);
              focusNew.current = true;
            }}
          >
            + Add material
          </button>
          <div className="flex items-center gap-3">
            {!balanced && total > 0 && (
              <Button type="button" size="sm" variant="secondary" onClick={scale}>
                Scale to 100%
              </Button>
            )}
            <p id={totalId} aria-live="polite" className={`text-sm font-medium tabular-nums ${balanced ? "text-moss" : "text-alert"}`}>
              Total {fmt(total)}%
              {balanced ? " ✓" : ` · ${fmt(Math.abs(100 - total))}% ${total < 100 ? "to add" : "too much"}`}
            </p>
          </div>
        </div>

        <Input label="What changed (optional)" placeholder="e.g. More vetiver for a drier base" value={note} maxLength={NOTEBOOK_LIMITS.changeNote} onChange={(e) => setNote(e.target.value)} />

        <DialogActions error={error} onCancel={onClose}>
          <Button type="submit" isLoading={saving} aria-describedby={totalId}>
            Save as version {nextNumber}
          </Button>
        </DialogActions>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Ask the AI for the next version
// ---------------------------------------------------------------------------

export function ReviseDialog({
  isOpen,
  onClose,
  formulaId,
  version,
  nextNumber,
  cabinet,
  onSaved,
  onEdit,
}: {
  isOpen: boolean;
  onClose: () => void;
  formulaId: string;
  version: NotebookVersion;
  nextNumber: number;
  cabinet: CabinetMaterial[];
  onSaved: () => void;
  /** Open the proposal in the by-hand editor instead of saving it as is. */
  onEdit: (proposal: Formula, note: string) => void;
}) {
  const noteCount = version.batches.reduce((n, b) => n + b.smellNotes.length, 0);
  const [request, setRequest] = useState("");
  const [useNotes, setUseNotes] = useState(noteCount > 0);
  const [cabinetOnly, setCabinetOnly] = useState(false);
  const [allowPurchases, setAllowPurchases] = useState(0);
  const [working, setWorking] = useState(false);
  const [proposal, setProposal] = useState<Formula | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const propose = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!request.trim()) return setError("Describe what should change.");
    setWorking(true);
    setError(null);
    try {
      const result = await proposeRevision(version.id, { request, useNotes: useNotes && noteCount > 0, cabinetOnly, allowPurchases });
      setProposal(result);
      setNote(`AI: ${request.trim()}`.slice(0, NOTEBOOK_LIMITS.changeNote));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't revise it. Please try again.");
    } finally {
      setWorking(false);
    }
  };

  const save = async () => {
    if (!proposal) return;
    setWorking(true);
    setError(null);
    try {
      await saveVersion(formulaId, proposal, "ai", note);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save this version.");
    } finally {
      setWorking(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Ask the AI for version ${nextNumber}`} subtitle={`Revising version ${version.versionNumber}. Nothing is saved until you choose to.`}>
      {working && !proposal ? (
        <Loader label="Revising the formula…" detail="This usually takes 10–30 seconds." />
      ) : !proposal ? (
        <form onSubmit={propose} className="space-y-6">
          <Textarea
            label="What should change?"
            rows={3}
            maxLength={NOTEBOOK_LIMITS.revisionRequest}
            placeholder="e.g. Less sweet, more woody. The fir was too loud at one week."
            value={request}
            onChange={(e) => setRequest(e.target.value)}
          />
          <label className={`flex items-start gap-2 text-sm ${noteCount ? "cursor-pointer" : "text-ink-soft"}`}>
            <input type="checkbox" className="mt-1 accent-[var(--color-resin)]" checked={useNotes && noteCount > 0} disabled={noteCount === 0} onChange={(e) => setUseNotes(e.target.checked)} />
            <span>
              <span className="font-medium">Use my smell notes</span>
              <span className="block text-ink-soft">
                {noteCount ? `${noteCount} note${noteCount === 1 ? "" : "s"} from batches of version ${version.versionNumber}` : `No smell notes for version ${version.versionNumber} yet`}
              </span>
            </span>
          </label>
          <label className={`flex items-start gap-2 text-sm ${cabinet.length ? "cursor-pointer" : "text-ink-soft"}`}>
            <input type="checkbox" className="mt-1 accent-[var(--color-resin)]" checked={cabinetOnly} disabled={cabinet.length === 0} onChange={(e) => setCabinetOnly(e.target.checked)} />
            <span>
              <span className="font-medium">Only what’s in my cabinet</span>
              <span className="block text-ink-soft">{cabinet.length ? `${cabinet.length} materials` : "Your cabinet is empty"}</span>
            </span>
          </label>
          {cabinetOnly && (
            <fieldset className="pl-6">
              <legend className="eyebrow mb-2">Materials you don’t own</legend>
              <PurchaseStepper value={allowPurchases} onChange={setAllowPurchases} />
            </fieldset>
          )}
          <DialogActions error={error} onCancel={onClose}>
            <Button type="submit">Propose version {nextNumber}</Button>
          </DialogActions>
        </form>
      ) : (
        <div className="space-y-6">
          <DiffTable
            before={version.formula.ingredients}
            after={proposal.ingredients}
            beforeLabel={`v${version.versionNumber}`}
            afterLabel={`v${nextNumber}`}
            caption={`Proposed version ${nextNumber} compared with version ${version.versionNumber}`}
          />
          {(proposal.keyDifferences ?? []).length > 0 && (
            <section aria-labelledby="why-heading" className="rounded-sm bg-paper-deep/60 p-4 text-sm text-ink-soft">
              <h3 id="why-heading" className="eyebrow mb-2">Why</h3>
              <ul className="list-disc space-y-1 pl-5">
                {proposal.keyDifferences!.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            </section>
          )}
          {proposal.warnings.length > 0 && (
            <Notice tone="warning" title="Before you mix">
              <ul className="list-disc space-y-1 pl-4">
                {proposal.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </Notice>
          )}
          <Input label="What changed" value={note} maxLength={NOTEBOOK_LIMITS.changeNote} onChange={(e) => setNote(e.target.value)} />
          <div className="space-y-3 border-t border-line pt-4">
            <p role="alert" className="text-sm text-alert empty:hidden">{error}</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setProposal(null)}>
                Discard
              </Button>
              <Button type="button" variant="secondary" onClick={() => onEdit(proposal, note)}>
                Edit before saving
              </Button>
              <Button type="button" onClick={save} isLoading={working}>
                Save as version {nextNumber}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Batches
// ---------------------------------------------------------------------------

const STRENGTHS = [
  { label: "EDT", percent: 12 },
  { label: "EDP", percent: 18 },
  { label: "Extrait", percent: 25 },
];

export function LogBatchDialog({ isOpen, onClose, version, cabinet }: { isOpen: boolean; onClose: () => void; version: NotebookVersion; cabinet: CabinetMaterial[] }) {
  const formula = version.formula;
  const suggestedDays = macerationDaysFrom(formula.maceration);
  const [mixedOn, setMixedOn] = useState(localToday());
  const [size, setSize] = useState("50");
  const [strength, setStrength] = useState(String(formula.recommendedConcentration?.percent ?? 18));
  const [days, setDays] = useState(String(suggestedDays));
  const lines = useMemo(
    () => batchUsage(formula.ingredients, cabinet, Number(size) || 0, Number(strength) || 0),
    [formula.ingredients, cabinet, size, strength]
  );
  const owned = lines.filter((l) => l.material);
  const deductible = owned.filter((l) => l.material!.amount !== undefined);
  // Ticked by default when there's stock to subtract (even if the cabinet loads after the dialog opens).
  const [deductChoice, setDeduct] = useState<boolean | null>(null);
  const deduct = deductChoice ?? deductible.length > 0;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const notOwned = lines.filter((l) => !l.material).map((l) => l.ingredientName);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await logBatch(version.id, {
        mixedOn,
        sizeMl: Number(size),
        concentrationPercent: Number(strength),
        macerationDays: Number(days),
        deduct: deduct && deductible.length > 0,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't log this batch.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Log a batch" subtitle={`${formula.name} · version ${version.versionNumber}`}>
      <form onSubmit={save} className="space-y-6">
        <div className="grid gap-5 sm:grid-cols-2">
          <Input label="Mixed on" type="date" required value={mixedOn} max="2100-12-31" onChange={(e) => setMixedOn(e.target.value)} />
          <Input label="Size (ml)" type="number" required min="0.01" max={NOTEBOOK_LIMITS.batchSizeMl} step="0.01" inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} />
          <div>
            <Input label="Strength (%)" type="number" required min="0.01" max="100" step="0.01" inputMode="decimal" value={strength} onChange={(e) => setStrength(e.target.value)} />
            <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Common strengths">
              {STRENGTHS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  aria-pressed={Number(strength) === s.percent}
                  onClick={() => setStrength(String(s.percent))}
                  className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-xs ${Number(strength) === s.percent ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"}`}
                >
                  {s.label} {s.percent}%
                </button>
              ))}
            </div>
          </div>
          <Input
            label="Macerate for (days)"
            type="number"
            required
            min="0"
            max={NOTEBOOK_LIMITS.macerationDays}
            step="1"
            inputMode="numeric"
            value={days}
            onChange={(e) => setDays(e.target.value)}
            helperText={formula.maceration ? `The formula suggests: ${formula.maceration}` : "Four weeks is a common starting point."}
          />
        </div>

        <fieldset className="space-y-3">
          <legend className="eyebrow mb-1">Cabinet</legend>
          {owned.length === 0 ? (
            <p className="text-sm text-ink-soft">None of these materials are in your cabinet, so nothing will be subtracted.</p>
          ) : (
            <>
              <label className={`flex items-start gap-2 text-sm ${deductible.length ? "cursor-pointer" : "text-ink-soft"}`}>
                <input type="checkbox" className="mt-1 accent-[var(--color-resin)]" checked={deduct && deductible.length > 0} disabled={deductible.length === 0} onChange={(e) => setDeduct(e.target.checked)} />
                <span>
                  <span className="font-medium">Subtract what this batch uses from my cabinet</span>
                  <span className="block text-ink-soft">
                    {deductible.length ? "If you delete the batch later, you can put it back." : "Record amounts in your cabinet to keep track of stock."}
                  </span>
                </span>
              </label>
              <table className="w-full text-sm">
                <caption className="sr-only">What this batch uses from your cabinet</caption>
                <tbody>
                  {owned.map((l) => (
                    <tr key={l.ingredientName} className="border-b border-line/60">
                      <th scope="row" className="py-2 text-left font-normal">{bottleLabel(l.material!)}</th>
                      <td className="py-2 text-right tabular-nums">
                        uses {fmt(l.uses!)} {l.material!.unit}
                      </td>
                      <td className={`py-2 pl-3 text-right text-xs ${l.short ? "text-alert" : "text-ink-soft"}`}>
                        {l.left === undefined ? "amount not recorded" : l.short ? `only ${fmt(l.material!.amount!)} ${l.material!.unit} on hand` : `${fmt(l.left)} ${l.material!.unit} left`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {notOwned.length > 0 && <p className="text-sm text-ink-soft">Not in your cabinet: {notOwned.join(", ")}.</p>}
        </fieldset>

        <DialogActions error={error} onCancel={onClose}>
          <Button type="submit" isLoading={saving}>
            Log batch
          </Button>
        </DialogActions>
      </form>
    </Modal>
  );
}

export function DeleteBatchDialog({ isOpen, onClose, batch, label }: { isOpen: boolean; onClose: () => void; batch: NotebookBatch; label: string }) {
  const [restore, setRestore] = useState(batch.usage.length > 0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    setSaving(true);
    setError(null);
    try {
      await deleteBatch(batch.id, restore && batch.usage.length > 0);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't delete this batch.");
      setSaving(false);
    }
  };
  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Delete ${label.toLowerCase()}?`} subtitle="Its smell notes are deleted too. This can’t be undone.">
      <div className="space-y-6">
        {batch.usage.length > 0 && (
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1 accent-[var(--color-resin)]" checked={restore} onChange={(e) => setRestore(e.target.checked)} />
            <span>
              <span className="font-medium">Put the stock it used back in my cabinet</span>
              <span className="block text-ink-soft">{batch.usage.map((u) => `${u.name} ${fmt(u.amount)} ${u.unit}`).join(" · ")}</span>
            </span>
          </label>
        )}
        <DialogActions error={error} onCancel={onClose}>
          <Button type="button" onClick={remove} isLoading={saving} variant="danger">
            Delete batch
          </Button>
        </DialogActions>
      </div>
    </Modal>
  );
}

export function SmellNoteDialog({
  isOpen,
  onClose,
  batchId,
  batchLabel,
  checkpoint,
  existing,
}: {
  isOpen: boolean;
  onClose: () => void;
  batchId: string;
  batchLabel: string;
  checkpoint: SmellCheckpoint;
  existing?: SmellNote;
}) {
  const [rating, setRating] = useState<number | null>(existing?.rating ?? null);
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const [notedOn, setNotedOn] = useState(existing?.notedOn ?? localToday());
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = checkpoint === "extra" ? (existing ? "Edit note" : "Add a note") : `${CHECKPOINT_LABEL[checkpoint]} smell`;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (rating === null && !notes.trim()) return setError("Add a rating or a few words.");
    setSaving(true);
    setError(null);
    try {
      if (existing) await updateSmellNote(existing.id, { rating, notes, notedOn });
      else await saveSmellNote(batchId, { checkpoint, rating, notes, notedOn });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save this note.");
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!existing) return;
    setSaving(true);
    try {
      await deleteSmellNote(existing.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't delete this note.");
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} subtitle={batchLabel}>
      <form onSubmit={save} className="space-y-6">
        <StarInput value={rating} onChange={setRating} legend="How is it?" />
        <Textarea label="Notes" rows={5} maxLength={NOTEBOOK_LIMITS.smellNotes} placeholder="Opening, heart, drydown, how long it lasts…" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <Input label="Smelled on" type="date" required value={notedOn} max="2100-12-31" onChange={(e) => setNotedOn(e.target.value)} />
        <DialogActions error={error} onCancel={onClose}>
          <Button type="submit" isLoading={saving}>
            Save note
          </Button>
        </DialogActions>
        {existing &&
          (confirmDelete ? (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span>Delete this note?</span>
              <Button type="button" size="sm" variant="secondary" onClick={() => setConfirmDelete(false)}>
                Keep it
              </Button>
              <Button type="button" size="sm" onClick={remove} variant="danger">
                Delete note
              </Button>
            </div>
          ) : (
            <button type="button" className="cursor-pointer text-sm text-alert hover:underline" onClick={() => setConfirmDelete(true)}>
              Delete this note
            </button>
          ))}
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// The formula itself
// ---------------------------------------------------------------------------

export function RenameDialog({ isOpen, onClose, id, name }: { isOpen: boolean; onClose: () => void; id: string; name: string }) {
  const [value, setValue] = useState(name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await renameFormula(id, value);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't rename it.");
      setSaving(false);
    }
  };
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Rename formula">
      <form onSubmit={save} className="space-y-6">
        <Input label="Name" required maxLength={NOTEBOOK_LIMITS.name} value={value} onChange={(e) => setValue(e.target.value)} />
        <DialogActions error={error} onCancel={onClose}>
          <Button type="submit" isLoading={saving}>
            Save name
          </Button>
        </DialogActions>
      </form>
    </Modal>
  );
}

export function DeleteFormulaDialog({ isOpen, onClose, id, name, batchCount, onDeleted }: { isOpen: boolean; onClose: () => void; id: string; name: string; batchCount: number; onDeleted: () => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    setSaving(true);
    setError(null);
    try {
      await deleteFormula(id);
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't delete it.");
      setSaving(false);
    }
  };
  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Delete ${name}?`} subtitle="Every version, batch and smell note is deleted. This can’t be undone.">
      <div className="space-y-6">
        {batchCount > 0 && <p className="text-sm text-ink-soft">Cabinet stock its batches used stays subtracted. To put it back, delete those batches first.</p>}
        <DialogActions error={error} onCancel={onClose}>
          <Button type="button" onClick={remove} isLoading={saving} variant="danger">
            Delete formula
          </Button>
        </DialogActions>
      </div>
    </Modal>
  );
}
