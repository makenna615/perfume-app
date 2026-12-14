"use client";

import Link from "next/link";
import { useState } from "react";
import type { Formula } from "@/types";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Modal from "@/components/ui/Modal";
import { DialogActions, MenuButton } from "@/components/features/notebook/parts";
import { saveNewFormula, saveVersion, useNotebook } from "@/lib/hooks/useNotebook";

interface Saved {
  formulaId: string;
  name: string;
  versionNumber: number;
}

/** Compose's save button: as a new notebook formula, or as the next version of one. */
export default function SaveToNotebook({ formula }: { formula: Formula }) {
  const notebook = useNotebook();
  const [saved, setSaved] = useState<Saved | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);

  const saveNew = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const entry = await saveNewFormula(formula);
      setSaved({ formulaId: entry.id, name: entry.name, versionNumber: 1 });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save it.");
    } finally {
      setSaving(false);
    }
  };

  if (saved) {
    return (
      <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="text-ink-soft">
          Saved as {saved.name} · version {saved.versionNumber}
        </span>
        <Link href={`/builder/notebook/${saved.formulaId}`} className="link font-medium">
          Open in notebook →
        </Link>
      </p>
    );
  }

  const hasFormulas = notebook.summaries.length > 0;
  return (
    <div className="flex flex-col items-end gap-1">
      {hasFormulas ? (
        <MenuButton
          label={saving ? "Saving…" : "Save to notebook"}
          variant="primary"
          items={[
            { label: "As a new formula", hint: "Starts a new notebook entry (version 1)", onSelect: saveNew },
            { label: "As a new version of…", hint: "Adds it to a formula you’re refining", onSelect: () => setChoosing(true) },
          ]}
        />
      ) : (
        <Button size="sm" onClick={saveNew} isLoading={saving}>
          Save to notebook
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-alert">
          {error}
        </p>
      )}
      <ChooseFormulaDialog
        isOpen={choosing}
        onClose={() => setChoosing(false)}
        formula={formula}
        onSaved={(entry) => {
          setChoosing(false);
          setSaved(entry);
        }}
      />
    </div>
  );
}

function ChooseFormulaDialog({
  isOpen,
  onClose,
  formula,
  onSaved,
}: {
  isOpen: boolean;
  onClose: () => void;
  formula: Formula;
  onSaved: (saved: Saved) => void;
}) {
  const { summaries } = useNotebook();
  const [target, setTarget] = useState<string>("");
  const [note, setNote] = useState("New take from Compose");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!target) {
      setError("Choose the formula this is a new version of.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const entry = await saveVersion(target, formula, "compose", note);
      onSaved({ formulaId: entry.id, name: entry.name, versionNumber: entry.versions[0].versionNumber });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save it.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Save as a new version" subtitle={`“${formula.name}” becomes the next version of the formula you choose.`}>
      <form onSubmit={save} className="space-y-6">
        <fieldset>
          <legend className="eyebrow mb-2">Formula</legend>
          <ul className="divide-y divide-line rounded-sm border border-line">
            {summaries.map((s) => (
              <li key={s.id}>
                <label className="flex cursor-pointer items-baseline justify-between gap-3 px-4 py-3 hover:bg-paper-deep has-[:checked]:bg-resin-wash/50">
                  <span className="flex items-baseline gap-3">
                    <input
                      type="radio"
                      name="target-formula"
                      value={s.id}
                      checked={target === s.id}
                      onChange={() => setTarget(s.id)}
                      className="accent-[var(--color-resin)]"
                    />
                    <span className="font-display text-xl">{s.name}</span>
                  </span>
                  <span className="text-xs text-ink-soft">becomes version {s.latestVersion + 1}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        <Input label="What changed" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        <DialogActions error={error} onCancel={onClose}>
          <Button type="submit" isLoading={saving}>
            Save version
          </Button>
        </DialogActions>
      </form>
    </Modal>
  );
}
