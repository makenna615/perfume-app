"use client";

import { useMemo, useState } from "react";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { addMaterials } from "@/lib/hooks/useCabinet";
import { parsePastedMaterials } from "@/lib/cabinet/match";

const MAX = 100;

/** Add many materials at once: one per line, with an optional dilution ("Ambroxan 10% in DPG"). */
export default function PasteMaterials({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ created: number; skipped: string[] } | null>(null);
  const parsed = useMemo(() => parsePastedMaterials(text, MAX + 1), [text]);
  const tooMany = parsed.length > MAX;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const { created, skipped } = await addMaterials(parsed);
      setResult({ created: created.length, skipped });
      setText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add these materials.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-5">
      <div>
        <label htmlFor="paste-materials" className="eyebrow mb-1.5 block">
          Materials, one per line
        </label>
        <textarea
          id="paste-materials"
          className="w-full rounded-sm border border-line bg-card px-3 py-2 font-mono text-sm text-ink outline-none transition-colors focus:border-ink"
          rows={10}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setResult(null);
          }}
          placeholder={"Bergamot oil FCF\nHedione\nIso E Super\nAmbroxan 10% in DPG"}
        />
        <p className="mt-1.5 text-xs text-ink-faint">
          Add a dilution after a name, like “10%” or “1% in DPG”. Amounts and other details can be added afterwards.
        </p>
      </div>

      {parsed.length > 0 && !tooMany && (
        <p className="text-sm text-ink-soft">
          {parsed.length} material{parsed.length === 1 ? "" : "s"} to add
          {parsed.some((p) => p.dilutionPercent < 100) && ", including dilutions"}.
        </p>
      )}
      {tooMany && <Notice tone="warning">Add at most {MAX} materials at a time.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {result && (
        <Notice>
          Added {result.created} material{result.created === 1 ? "" : "s"}.
          {result.skipped.length > 0 && ` Already in your cabinet: ${result.skipped.join(", ")}.`}
        </Notice>
      )}

      <div className="flex gap-2 border-t border-line pt-5">
        <Button type="submit" isLoading={saving} disabled={parsed.length === 0 || tooMany}>
          Add to cabinet
        </Button>
        <Button type="button" variant="secondary" onClick={onDone}>
          Done
        </Button>
      </div>
    </form>
  );
}
