"use client";

import { useState } from "react";
import type { CabinetMaterial, CabinetUnit, NoteRole } from "@/types";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { LAYER_LABEL } from "@/components/ui/Tag";
import { addMaterial, removeMaterial, unlinkMaterialName, updateMaterial } from "@/lib/hooks/useCabinet";
import { useSearchIngredients } from "@/lib/hooks/useSearchIngredients";
import { capitalize, fmt } from "@/lib/format";

const DILUTIONS = [100, 10, 1];
const SOLVENTS = ["Perfumer's alcohol", "DPG", "IPM", "TEC"];
const ROLES: NoteRole[] = ["top", "middle", "base"];

const fieldClass =
  "h-10 w-full rounded-sm border border-line bg-card px-3 text-sm text-ink outline-none transition-colors focus:border-ink";
const labelClass = "eyebrow mb-1.5 block";

/** A number field's text → the API value ("" clears it). */
const numberOrNull = (value: string) => (value.trim() === "" ? null : Number(value));
const asText = (value?: number) => (value === undefined ? "" : String(value));

interface MaterialFormProps {
  material?: CabinetMaterial;
  onDone: () => void;
}

/** Add or edit one cabinet material. */
export default function MaterialForm({ material, onDone }: MaterialFormProps) {
  const [name, setName] = useState(material?.name ?? "");
  const [dilution, setDilution] = useState(asText(material?.dilutionPercent ?? 100));
  const [solvent, setSolvent] = useState(material?.solvent ?? "");
  const [amount, setAmount] = useState(asText(material?.amount));
  const [unit, setUnit] = useState<CabinetUnit>(material?.unit ?? "g");
  const [role, setRole] = useState<NoteRole | "">(material?.role ?? "");
  const [family, setFamily] = useState(material?.family ?? "");
  const [safetyNote, setSafetyNote] = useState(material?.safetyNote ?? "");
  const [supplier, setSupplier] = useState(material?.supplier ?? "");
  const [pricePaid, setPricePaid] = useState(asText(material?.pricePaid));
  const [priceQuantity, setPriceQuantity] = useState(asText(material?.priceQuantity));
  const [notes, setNotes] = useState(material?.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const lookup = useSearchIngredients();
  const [lookedUp, setLookedUp] = useState<string | null>(null);
  const runLookup = async () => {
    setLookedUp(null);
    const found = await lookup.search(name.trim());
    const best = found?.materials[0];
    if (!best) return;
    setRole(best.role);
    if (best.family) setFamily(capitalize(best.family).slice(0, 60));
    if (best.safety) setSafetyNote(best.safety.slice(0, 300));
    setLookedUp(best.name);
  };

  const isNeat = Number(dilution) === 100;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const fields = {
      name: name.trim(),
      dilutionPercent: Number(dilution),
      solvent: isNeat ? "" : solvent,
      amount: numberOrNull(amount),
      unit,
      role: role || null,
      family,
      safetyNote,
      supplier,
      pricePaid: numberOrNull(pricePaid),
      priceQuantity: numberOrNull(priceQuantity),
      notes,
    };
    try {
      if (material) await updateMaterial(material.id, fields);
      else await addMaterial(fields);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save this material.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!material) return;
    setSaving(true);
    try {
      await removeMaterial(material.id);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't remove this material.");
      setSaving(false);
    }
  };

  const unlink = async (link: string) => {
    if (!material) return;
    try {
      await unlinkMaterialName(material.id, link);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't unlink that name.");
    }
  };

  return (
    <form onSubmit={save} className="space-y-6">
      <div>
        <label htmlFor="material-name" className={labelClass}>
          Material
        </label>
        <div className="flex gap-2">
          <input
            id="material-name"
            className={fieldClass}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={100}
            required
            placeholder="Ambroxan"
            autoComplete="off"
          />
          <Button
            type="button"
            variant="secondary"
            onClick={runLookup}
            disabled={!name.trim()}
            isLoading={lookup.loading}
          >
            Look up
          </Button>
        </div>
        <p className="mt-1.5 text-xs text-ink-faint">Look up fills in the role, family and safety note. You can edit them.</p>
        {lookedUp && <p className="mt-1.5 text-xs text-ink-soft">Filled in from “{lookedUp}”.</p>}
        {lookup.error && <p className="mt-1.5 text-xs text-alert">{lookup.error}</p>}
        {!lookup.loading && !lookup.error && lookup.result && lookup.result.materials.length === 0 && (
          <p className="mt-1.5 text-xs text-ink-soft">No match found. Fill in the details yourself.</p>
        )}
      </div>

      <fieldset>
        <legend className={labelClass}>Dilution</legend>
        <div className="flex flex-wrap items-center gap-1">
          {DILUTIONS.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={Number(dilution) === d}
              onClick={() => setDilution(String(d))}
              className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${
                Number(dilution) === d ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"
              }`}
            >
              {d === 100 ? "Neat" : `${d}%`}
            </button>
          ))}
          <label className="ml-1 flex items-center gap-1 text-sm text-ink-soft">
            <input
              type="number"
              min={0.01}
              max={100}
              step="any"
              value={dilution}
              onChange={(e) => setDilution(e.target.value)}
              className="tabular w-20 rounded-sm border border-line bg-card px-2 py-1 text-right"
              aria-label="Dilution percent"
              required
            />
            %
          </label>
        </div>
      </fieldset>

      {!isNeat && (
        <div>
          <label htmlFor="material-solvent" className={labelClass}>
            Diluted in
          </label>
          <input
            id="material-solvent"
            className={fieldClass}
            list="solvent-options"
            value={solvent}
            onChange={(e) => setSolvent(e.target.value)}
            maxLength={40}
            placeholder="DPG"
          />
          <datalist id="solvent-options">
            {SOLVENTS.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </div>
      )}

      <div className="grid grid-cols-[1fr_auto] gap-2">
        <div>
          <label htmlFor="material-amount" className={labelClass}>
            Amount on hand
          </label>
          <input
            id="material-amount"
            type="number"
            min={0}
            max={100000}
            step="any"
            className={`${fieldClass} tabular`}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="Not recorded"
          />
        </div>
        <fieldset>
          <legend className={labelClass}>Unit</legend>
          <div className="flex h-10 items-center gap-1">
            {(["g", "ml"] as const).map((u) => (
              <button
                key={u}
                type="button"
                aria-pressed={unit === u}
                onClick={() => setUnit(u)}
                className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${
                  unit === u ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"
                }`}
              >
                {u}
              </button>
            ))}
          </div>
        </fieldset>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="material-role" className={labelClass}>
            Role
          </label>
          <select id="material-role" className={fieldClass} value={role} onChange={(e) => setRole(e.target.value as NoteRole | "")}>
            <option value="">Not set</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {LAYER_LABEL[r]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="material-family" className={labelClass}>
            Family
          </label>
          <input
            id="material-family"
            className={fieldClass}
            value={family}
            onChange={(e) => setFamily(e.target.value)}
            maxLength={60}
            placeholder="Amber"
          />
        </div>
      </div>

      <div>
        <label htmlFor="material-safety" className={labelClass}>
          Safety note
        </label>
        <input
          id="material-safety"
          className={fieldClass}
          value={safetyNote}
          onChange={(e) => setSafetyNote(e.target.value)}
          maxLength={300}
          placeholder="IFRA limits, allergens…"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <label htmlFor="material-supplier" className={labelClass}>
            Supplier
          </label>
          <input
            id="material-supplier"
            className={fieldClass}
            value={supplier}
            onChange={(e) => setSupplier(e.target.value)}
            maxLength={80}
          />
        </div>
        <div>
          <label htmlFor="material-price" className={labelClass}>
            Price paid
          </label>
          <input
            id="material-price"
            type="number"
            min={0}
            max={100000}
            step="any"
            className={`${fieldClass} tabular`}
            value={pricePaid}
            onChange={(e) => setPricePaid(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="material-price-quantity" className={labelClass}>
            For ({unit})
          </label>
          <input
            id="material-price-quantity"
            type="number"
            min={0.01}
            max={100000}
            step="any"
            className={`${fieldClass} tabular`}
            value={priceQuantity}
            onChange={(e) => setPriceQuantity(e.target.value)}
          />
        </div>
      </div>

      <div>
        <label htmlFor="material-notes" className={labelClass}>
          Notes
        </label>
        <textarea
          id="material-notes"
          className="w-full rounded-sm border border-line bg-card px-3 py-2 text-sm text-ink outline-none transition-colors focus:border-ink"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          maxLength={2000}
        />
      </div>

      {material && material.links.length > 0 && (
        <div>
          <p className={labelClass}>Also counts as</p>
          <ul className="flex flex-wrap gap-2">
            {material.links.map((link) => (
              <li key={link} className="flex items-center gap-1 rounded-full border border-line px-3 py-1 text-sm">
                {link}
                <button
                  type="button"
                  onClick={() => unlink(link)}
                  className="cursor-pointer px-1 text-ink-faint hover:text-alert"
                  aria-label={`Unlink ${link}`}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs text-ink-faint">Names from formulas you marked as this material.</p>
        </div>
      )}

      {material?.pricePaid !== undefined && material.priceQuantity && (
        <p className="text-xs text-ink-faint">
          About {fmt(material.pricePaid / material.priceQuantity)} per {material.unit}.
        </p>
      )}

      {error && <Notice tone="error">{error}</Notice>}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
        <Button type="submit" isLoading={saving} disabled={!name.trim()}>
          {material ? "Save changes" : "Add to cabinet"}
        </Button>
        {material &&
          (confirmRemove ? (
            <span className="flex items-center gap-2 text-sm">
              Remove {material.name}?
              <Button type="button" size="sm" onClick={remove} isLoading={saving}>
                Remove
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => setConfirmRemove(false)}>
                Cancel
              </Button>
            </span>
          ) : (
            <button type="button" className="cursor-pointer text-sm text-alert hover:underline" onClick={() => setConfirmRemove(true)}>
              Remove from cabinet
            </button>
          ))}
      </div>
    </form>
  );
}
