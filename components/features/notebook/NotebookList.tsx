"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { NotebookSummary } from "@/types";
import Button from "@/components/ui/Button";
import Loader from "@/components/ui/Loader";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import { Progress } from "@/components/features/notebook/parts";
import { moveLegacyFormulas, useLegacyFormulas, useNotebook } from "@/lib/hooks/useNotebook";
import { STATUS_ORDER, formulaStatus, localToday, type FormulaStatus } from "@/lib/notebook/schedule";

type Filter = "all" | FormulaStatus["kind"];

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: "all", label: "All" },
  { value: "due", label: "Smell due" },
  { value: "macerating", label: "Macerating" },
  { value: "resting", label: "Mixed" },
  { value: "none", label: "No batches" },
];

function StatusLine({ status }: { status: FormulaStatus }) {
  if (status.kind === "due") return <Tag tone="resin">● {status.text}</Tag>;
  if (status.kind === "macerating") return <Progress value={status.day} max={status.total} label={status.text} />;
  return <span className="text-sm text-ink-soft">{status.text}</span>;
}

function MoveFromBrowser({ count }: { count: number }) {
  const [moving, setMoving] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const move = async () => {
    setMoving(true);
    const { moved, failed } = await moveLegacyFormulas();
    setMoving(false);
    setResult(
      failed.length === 0
        ? null
        : `Moved ${moved}. ${failed.length} couldn’t be moved and stay in this browser: ${failed.map((f) => `${f.name} (${f.error})`).join("; ")}`
    );
  };
  return (
    <Notice title={`${count} formula${count === 1 ? " is" : "s are"} saved only in this browser`}>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <span>Move {count === 1 ? "it" : "them"} to your notebook to keep versions and batches, on every device.</span>
        <Button size="sm" onClick={move} isLoading={moving}>
          Move to notebook
        </Button>
      </div>
      {result && (
        <p role="alert" className="mt-2 text-alert">
          {result}
        </p>
      )}
    </Notice>
  );
}

export default function NotebookList() {
  const notebook = useNotebook();
  const legacy = useLegacyFormulas();
  const [filter, setFilter] = useState<Filter>("all");
  const today = localToday();

  const entries = useMemo(
    () =>
      notebook.summaries
        .map((summary) => ({ summary, status: formulaStatus(summary.batches, today) }))
        .sort((a, b) => STATUS_ORDER[a.status.kind] - STATUS_ORDER[b.status.kind] || b.summary.updatedAt.localeCompare(a.summary.updatedAt)),
    [notebook.summaries, today]
  );
  const counts = (value: Filter) => (value === "all" ? entries.length : entries.filter((e) => e.status.kind === value).length);
  const shown = filter === "all" ? entries : entries.filter((e) => e.status.kind === filter);

  return (
    <section aria-labelledby="notebook-heading" className="mt-10 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="notebook-heading" className="text-4xl">
            Your notebook
          </h2>
          <p className="mt-2 max-w-2xl text-ink-soft">
            Each formula keeps its <strong className="font-medium text-ink">versions</strong> (the recipes) and its{" "}
            <strong className="font-medium text-ink">batches</strong> (each time you mixed one), with how they smelled over time.
          </p>
        </div>
      </div>

      {legacy.length > 0 && <MoveFromBrowser count={legacy.length} />}

      {notebook.error ? (
        <Notice tone="error" title="Couldn’t load your notebook">
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <span>{notebook.error}</span>
            <Button size="sm" variant="secondary" onClick={notebook.reload}>
              Try again
            </Button>
          </div>
        </Notice>
      ) : notebook.loading ? (
        <Loader label="Opening your notebook…" />
      ) : entries.length === 0 ? (
        <div className="rounded-sm border border-dashed border-line-strong p-10 text-center">
          <p className="font-display text-3xl">Your notebook is empty</p>
          <p className="mx-auto mt-3 max-w-md text-ink-soft">
            Compose a formula and choose <strong className="font-medium text-ink">Save to notebook</strong>. Then log each batch you mix and note how it smells
            fresh, after one week and after four.
          </p>
          <Link href="/builder" scroll={false} className="link mt-5 inline-block">
            Compose a formula →
          </Link>
        </div>
      ) : (
        <>
          <div role="group" aria-label="Show" className="flex flex-wrap gap-1 text-sm">
            {FILTERS.map((f) => {
              const count = counts(f.value);
              if (f.value !== "all" && count === 0) return null;
              return (
                <button
                  key={f.value}
                  type="button"
                  aria-pressed={filter === f.value}
                  onClick={() => setFilter(f.value)}
                  className={`cursor-pointer rounded-full border px-3 py-1 ${filter === f.value ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"}`}
                >
                  {f.label} <span className="tabular-nums">{count}</span>
                </button>
              );
            })}
          </div>

          <ul className="grid overflow-hidden rounded-sm border-l border-t border-line sm:grid-cols-2 lg:grid-cols-3">
            {shown.map(({ summary, status }) => (
              <Card key={summary.id} summary={summary} status={status} />
            ))}
          </ul>
          <p className="text-sm text-ink-soft">Sorted by what needs you next.</p>
        </>
      )}
    </section>
  );
}

function Card({ summary, status }: { summary: NotebookSummary; status: FormulaStatus }) {
  const batches = summary.batches.length;
  return (
    <li className="group relative border-b border-r border-line bg-card p-5">
      <p className="eyebrow mb-1">{summary.family ?? "Formula"}</p>
      <h3 className="font-display text-2xl leading-tight group-hover:text-resin">
        {/* The whole card is clickable through this link's ::after. */}
        <Link href={`/builder/notebook/${summary.id}`} className="after:absolute after:inset-0 focus-visible:outline-none after:focus-visible:outline after:focus-visible:outline-2">
          {summary.name}
        </Link>
      </h3>
      <p className="mt-1 text-xs text-ink-soft">
        Version {summary.latestVersion} · {batches === 0 ? "no batches" : `${batches} batch${batches === 1 ? "" : "es"}`}
      </p>
      <div className="mt-4">
        <StatusLine status={status} />
      </div>
    </li>
  );
}
