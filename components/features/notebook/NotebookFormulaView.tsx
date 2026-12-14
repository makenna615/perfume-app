"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { Formula, NotebookBatch, SmellCheckpoint, SmellNote, VersionSource } from "@/types";
import Button from "@/components/ui/Button";
import Loader from "@/components/ui/Loader";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import FormulaSheet from "@/components/features/builder/FormulaSheet";
import { MenuButton, Progress, Stars } from "@/components/features/notebook/parts";
import {
  CompareDialog,
  DeleteBatchDialog,
  DeleteFormulaDialog,
  LogBatchDialog,
  RenameDialog,
  ReviseDialog,
  SmellNoteDialog,
  VersionEditorDialog,
} from "@/components/features/notebook/dialogs";
import { loadNotebookFormula, useNotebookFormula } from "@/lib/hooks/useNotebook";
import { useCabinet } from "@/lib/hooks/useCabinet";
import { CHECKPOINTS, addDays, daysBetween, dueText, formatDate, localToday, maceration } from "@/lib/notebook/schedule";

const SOURCE_LABEL: Record<VersionSource, string> = {
  compose: "From Compose",
  manual: "By hand",
  ai: "AI revision",
  import: "Moved from this browser",
};

type Dialog =
  | { kind: "edit"; start: Formula; source: "manual" | "ai"; note: string }
  | { kind: "revise" }
  | { kind: "compare" }
  | { kind: "batch" }
  | { kind: "deleteBatch"; batch: NotebookBatch; label: string }
  | { kind: "note"; batchId: string; batchLabel: string; checkpoint: SmellCheckpoint; existing?: SmellNote }
  | { kind: "rename" }
  | { kind: "delete" }
  | null;

export default function NotebookFormulaView({ id }: { id: string }) {
  const router = useRouter();
  const formula = useNotebookFormula(id);
  const cabinet = useCabinet();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => setDialog(null);

  useEffect(() => {
    loadNotebookFormula(id).catch((error: unknown) => setLoadError(error instanceof Error ? error.message : "Couldn't load this formula."));
  }, [id]);

  // Show the newest version, including right after a new one is saved.
  const newestId = formula?.versions[0]?.id ?? null;
  const [seenNewest, setSeenNewest] = useState(newestId);
  if (newestId !== seenNewest) {
    setSeenNewest(newestId);
    setSelectedId(newestId);
  }

  if (!formula) {
    return loadError ? (
      <div className="space-y-6">
        <BackLink />
        <Notice tone="error" title={loadError === "Formula not found." ? "This formula isn’t in your notebook" : "Couldn’t load this formula"}>
          {loadError === "Formula not found." ? "It may have been deleted." : loadError}
        </Notice>
      </div>
    ) : (
      <Loader label="Opening your formula…" />
    );
  }

  const versions = formula.versions;
  const selected = versions.find((v) => v.id === selectedId) ?? versions[0];
  // Versions keep the name they were saved with; after a rename, show and save the current one.
  const version = { ...selected, formula: { ...selected.formula, name: formula.name } };
  const nextNumber = versions[0].versionNumber + 1;
  const batchCount = versions.reduce((n, v) => n + v.batches.length, 0);

  return (
    <div>
      <BackLink />

      <header className="mb-10 flex flex-wrap items-end justify-between gap-6 border-b border-line pb-8">
        <div>
          <p className="eyebrow mb-2">
            {[version.formula.olfactiveFamily, `${versions.length} version${versions.length === 1 ? "" : "s"}`, `${batchCount} batch${batchCount === 1 ? "" : "es"}`]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <h1 className="text-5xl sm:text-6xl">{formula.name}</h1>
          <div className="mt-3 flex gap-4 text-sm">
            <button type="button" className="link cursor-pointer" onClick={() => setDialog({ kind: "rename" })}>
              Rename
            </button>
            <button type="button" className="cursor-pointer text-alert hover:underline" onClick={() => setDialog({ kind: "delete" })}>
              Delete formula
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {versions.length > 1 && (
            <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "compare" })}>
              Compare versions
            </Button>
          )}
          <MenuButton
            label="New version"
            variant="primary"
            items={[
              { label: "Edit by hand", hint: `Starts from version ${version.versionNumber}`, onSelect: () => setDialog({ kind: "edit", start: version.formula, source: "manual", note: "" }) },
              { label: "Ask the AI", hint: "Describe a change; review it before saving", onSelect: () => setDialog({ kind: "revise" }) },
            ]}
          />
        </div>
      </header>

      <div className="grid gap-12 lg:grid-cols-[18rem_1fr]">
        <section aria-labelledby="versions-heading">
          <h2 id="versions-heading" className="eyebrow mb-1">
            Versions
          </h2>
          <p className="mb-4 text-xs text-ink-soft">Each version is a recipe. Choose one to see its batches.</p>
          <ol className="space-y-1 border-l border-line pl-4">
            {versions.map((v) => {
              const current = v.id === version.id;
              return (
                <li key={v.id} className="relative">
                  <span aria-hidden className={`absolute -left-[1.3rem] top-4 h-2.5 w-2.5 rounded-full border-2 border-paper ${current ? "bg-resin" : "bg-line-strong"}`} />
                  <button
                    type="button"
                    aria-pressed={current}
                    onClick={() => setSelectedId(v.id)}
                    className={`block w-full cursor-pointer rounded-sm px-3 py-2.5 text-left ${current ? "bg-card ring-1 ring-line" : "hover:bg-paper-deep"}`}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="font-display text-xl">Version {v.versionNumber}</span>
                      <span className="text-xs text-ink-soft">{formatDate(localToday(new Date(v.createdAt)), true)}</span>
                    </span>
                    <span className="block text-xs text-ink-soft">
                      {SOURCE_LABEL[v.source]} · {v.batches.length} batch{v.batches.length === 1 ? "" : "es"}
                    </span>
                    {v.changeNote && <span className="mt-1 block text-sm text-ink-soft">{v.changeNote}</span>}
                  </button>
                </li>
              );
            })}
          </ol>
        </section>

        <section aria-labelledby="batches-heading">
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-3">
            <h2 id="batches-heading" className="eyebrow">
              Batches of version {version.versionNumber}
            </h2>
            <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: "batch" })}>
              Log a batch
            </Button>
          </div>
          <p className="mb-4 text-xs text-ink-soft">A batch is one time you mixed it. Smell it fresh, after one week and after four.</p>
          {version.batches.length === 0 ? (
            <p className="rounded-sm border border-dashed border-line-strong p-6 text-sm text-ink-soft">
              No batches of version {version.versionNumber} yet. When you mix it, log the batch to track maceration and how it smells over time.
            </p>
          ) : (
            <ol className="space-y-4">
              {version.batches.map((batch, i) => (
                <BatchCard
                  key={batch.id}
                  batch={batch}
                  number={version.batches.length - i}
                  versionNumber={version.versionNumber}
                  onNote={(checkpoint, batchLabel, existing) => setDialog({ kind: "note", batchId: batch.id, batchLabel, checkpoint, existing })}
                  onDelete={(label) => setDialog({ kind: "deleteBatch", batch, label })}
                />
              ))}
            </ol>
          )}
        </section>
      </div>

      <div className="mt-16">
        <FormulaSheet
          key={version.id}
          formula={version.formula}
          cabinet={cabinet.ready ? cabinet.materials : undefined}
          heading={{ eyebrow: `Version ${version.versionNumber} · ${SOURCE_LABEL[version.source]}`, title: "The recipe" }}
        />
      </div>

      {dialog?.kind === "edit" && (
        <VersionEditorDialog
          isOpen
          onClose={close}
          formulaId={formula.id}
          base={version.formula}
          baseLabel={`version ${version.versionNumber}`}
          nextNumber={nextNumber}
          start={dialog.start}
          source={dialog.source}
          initialNote={dialog.note}
          onSaved={close}
        />
      )}
      {dialog?.kind === "revise" && (
        <ReviseDialog
          isOpen
          onClose={close}
          formulaId={formula.id}
          version={version}
          nextNumber={nextNumber}
          cabinet={cabinet.materials}
          onSaved={close}
          onEdit={(proposal, note) => setDialog({ kind: "edit", start: proposal, source: "ai", note })}
        />
      )}
      {dialog?.kind === "compare" && <CompareDialog isOpen onClose={close} versions={versions} />}
      {dialog?.kind === "batch" && <LogBatchDialog isOpen onClose={close} version={version} cabinet={cabinet.materials} />}
      {dialog?.kind === "deleteBatch" && <DeleteBatchDialog isOpen onClose={close} batch={dialog.batch} label={dialog.label} />}
      {dialog?.kind === "note" && (
        <SmellNoteDialog isOpen onClose={close} batchId={dialog.batchId} batchLabel={dialog.batchLabel} checkpoint={dialog.checkpoint} existing={dialog.existing} />
      )}
      {dialog?.kind === "rename" && <RenameDialog isOpen onClose={close} id={formula.id} name={formula.name} />}
      {dialog?.kind === "delete" && (
        <DeleteFormulaDialog isOpen onClose={close} id={formula.id} name={formula.name} batchCount={batchCount} onDeleted={() => router.push("/builder?tab=notebook")} />
      )}
    </div>
  );
}

function BackLink() {
  return (
    <Link href="/builder?tab=notebook" className="link mb-8 inline-block text-sm">
      ← Notebook
    </Link>
  );
}

function BatchCard({
  batch,
  number,
  versionNumber,
  onNote,
  onDelete,
}: {
  batch: NotebookBatch;
  number: number;
  versionNumber: number;
  onNote: (checkpoint: SmellCheckpoint, batchLabel: string, existing?: SmellNote) => void;
  onDelete: (label: string) => void;
}) {
  const today = localToday();
  const label = `Batch ${number}`;
  const fullLabel = `${label} of version ${versionNumber}, mixed ${formatDate(batch.mixedOn)}`;
  const m = maceration(batch, today);
  const extras = batch.smellNotes.filter((n) => n.checkpoint === "extra");

  return (
    <li className="rounded-sm border border-line bg-card p-5">
      <article aria-label={fullLabel}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3>
            <span className="font-display text-2xl">{label}</span>{" "}
            <span className="text-sm text-ink-soft">
              · mixed <time dateTime={batch.mixedOn}>{formatDate(batch.mixedOn)}</time> · {batch.sizeMl} ml at {batch.concentrationPercent}%
            </span>
          </h3>
          {m.done && <Tag tone="top">Ready since {formatDate(m.readyOn, true)}</Tag>}
        </div>
        {!m.done && (
          <div className="mt-3">
            <Progress value={m.day} max={m.total} label={`Macerating · day ${m.day} of ${m.total} · ready ${formatDate(m.readyOn, true)}`} />
          </div>
        )}

        <dl className="mt-4 divide-y divide-line/70 text-sm">
          {CHECKPOINTS.map((c) => {
            const note = batch.smellNotes.find((n) => n.checkpoint === c.key);
            const dueOn = addDays(batch.mixedOn, c.day);
            const daysUntil = daysBetween(today, dueOn);
            return (
              <div key={c.key} className="grid grid-cols-[5.5rem_1fr] items-start gap-3 py-2.5">
                <dt className="pt-0.5 text-ink-soft">{c.label}</dt>
                <dd>
                  {note ? (
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      {note.rating && <Stars value={note.rating} />}
                      {note.notes && <span className="text-ink-soft">{note.notes}</span>}
                      <button type="button" className="link cursor-pointer text-xs" onClick={() => onNote(c.key, fullLabel, note)} aria-label={`Edit ${c.label} note for ${label}`}>
                        Edit
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-3">
                      {daysUntil <= 0 ? (
                        <Tag tone="resin">● {dueText(daysUntil).replace(/^./, (s) => s.toUpperCase())}</Tag>
                      ) : (
                        <span className="text-ink-soft">
                          Due <time dateTime={dueOn}>{formatDate(dueOn, true)}</time>
                        </span>
                      )}
                      <button type="button" className="link cursor-pointer" onClick={() => onNote(c.key, fullLabel)} aria-label={`Add notes: ${c.label}, ${label}`}>
                        Add notes
                      </button>
                    </div>
                  )}
                </dd>
              </div>
            );
          })}
          {extras.map((n) => (
            <div key={n.id} className="grid grid-cols-[5.5rem_1fr] items-start gap-3 py-2.5">
              <dt className="pt-0.5 text-ink-soft">
                <time dateTime={n.notedOn}>{formatDate(n.notedOn, true)}</time>
              </dt>
              <dd className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                {n.rating && <Stars value={n.rating} />}
                {n.notes && <span className="text-ink-soft">{n.notes}</span>}
                <button type="button" className="link cursor-pointer text-xs" onClick={() => onNote("extra", fullLabel, n)} aria-label={`Edit note from ${formatDate(n.notedOn)} for ${label}`}>
                  Edit
                </button>
              </dd>
            </div>
          ))}
        </dl>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
          <button type="button" className="link cursor-pointer" onClick={() => onNote("extra", fullLabel)} aria-label={`Add another note for ${label}`}>
            + Add another note
          </button>
          <button type="button" className="cursor-pointer text-alert hover:underline" onClick={() => onDelete(label)} aria-label={`Delete ${label}`}>
            Delete batch
          </button>
        </div>
        {batch.usage.length > 0 && (
          <p className="mt-3 text-xs text-ink-soft">Used from your cabinet: {batch.usage.map((u) => `${u.name} ${u.amount} ${u.unit}`).join(", ")}</p>
        )}
      </article>
    </li>
  );
}
