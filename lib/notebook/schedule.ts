// Pure date logic for the lab notebook, shared by the browser and the server.
// Dates are plain calendar days ("YYYY-MM-DD"), so no time zone can shift a due date.

import type { NotebookBatchSummary, SmellCheckpoint } from "@/types";

export const CHECKPOINTS: ReadonlyArray<{ key: Exclude<SmellCheckpoint, "extra">; label: string; day: number }> = [
  { key: "fresh", label: "Fresh", day: 0 },
  { key: "week1", label: "1 week", day: 7 },
  { key: "week4", label: "4 weeks", day: 28 },
];

export const CHECKPOINT_LABEL: Record<SmellCheckpoint, string> = {
  fresh: "Fresh",
  week1: "1 week",
  week4: "4 weeks",
  extra: "Note",
};

/** Used when a formula gives no maceration advice we can read. */
export const DEFAULT_MACERATION_DAYS = 28;

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar date in YYYY-MM-DD form (rejects 2026-02-30). */
export function isDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = DATE.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

const toUtc = (date: string) => Date.parse(`${date}T00:00:00Z`);

export function addDays(date: string, days: number): string {
  return new Date(toUtc(date) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to) - toUtc(from)) / 86_400_000);
}

/** Today in the viewer's own calendar. */
export function localToday(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** "Dec 13, 2026" (or "Dec 13" when `short`). */
export function formatDate(date: string, short = false): string {
  return new Date(toUtc(date)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: short ? undefined : "numeric",
    timeZone: "UTC",
  });
}

const UNIT_DAYS: Record<string, number> = { hour: 1 / 24, day: 1, week: 7, month: 30 };

/**
 * Reads a maceration time from the formula's advice, e.g. "Rest 4 weeks" → 28,
 * "2–3 weeks" → 21 (the longer end), "48 hours" → 2. Advice often has more than one step
 * ("rest 48 hours, then macerate 3–4 weeks, then chill a day"): the time in the step that
 * mentions maceration wins, then the next time after it, otherwise the longest. Falls back to
 * 4 weeks.
 */
export function macerationDaysFrom(text?: string): number {
  const steps = (text?.toLowerCase() ?? "").split(/[,;.](?=\s|$)|\bthen\b/);
  const all = steps.flatMap(durationsIn);
  if (all.length === 0) return DEFAULT_MACERATION_DAYS;
  const step = steps.findIndex((s) => s.includes("macerat"));
  const own = step >= 0 ? durationsIn(steps[step]) : [];
  const chosen =
    own.find((d) => d.at > steps[step].indexOf("macerat")) ??
    own.at(-1) ??
    (step >= 0 ? steps.slice(step + 1).flatMap(durationsIn)[0] : undefined) ??
    all.reduce((a, b) => (b.days > a.days ? b : a));
  return Math.min(365, Math.max(0, chosen.days));
}

/** Every time span in a piece of text ("3–4 weeks" → 28 days), with where it starts. */
function durationsIn(text: string): Array<{ at: number; days: number }> {
  return [...text.matchAll(/(\d+(?:\.\d+)?)(?:\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?))?\s*(hour|day|week|month)s?\b/g)].map((m) => ({
    at: m.index,
    days: Math.ceil(Number(m[2] ?? m[1]) * UNIT_DAYS[m[3]]),
  }));
}

export interface NextCheckpoint {
  key: Exclude<SmellCheckpoint, "extra">;
  label: string;
  dueOn: string;
  /** Negative when overdue, 0 when due today. */
  daysUntil: number;
}

/** The first fixed checkpoint that has no note yet, or null when all are done. */
export function nextCheckpoint(batch: Pick<NotebookBatchSummary, "mixedOn" | "checkpoints">, today: string): NextCheckpoint | null {
  const done = new Set(batch.checkpoints);
  const next = CHECKPOINTS.find((c) => !done.has(c.key));
  if (!next) return null;
  const dueOn = addDays(batch.mixedOn, next.day);
  return { key: next.key, label: next.label, dueOn, daysUntil: daysBetween(today, dueOn) };
}

export interface Maceration {
  /** Day of maceration today (0 on the day it's mixed), capped at the total. */
  day: number;
  total: number;
  done: boolean;
  readyOn: string;
}

export function maceration(batch: Pick<NotebookBatchSummary, "mixedOn" | "macerationDays">, today: string): Maceration {
  const day = Math.max(0, daysBetween(batch.mixedOn, today));
  return {
    day: Math.min(day, batch.macerationDays),
    total: batch.macerationDays,
    done: day >= batch.macerationDays,
    readyOn: addDays(batch.mixedOn, batch.macerationDays),
  };
}

/** "due today", "due tomorrow", "due in 5 days", "overdue by 2 days". */
export function dueText(daysUntil: number): string {
  if (daysUntil === 0) return "due today";
  if (daysUntil === 1) return "due tomorrow";
  if (daysUntil > 1) return `due in ${daysUntil} days`;
  return `overdue by ${-daysUntil} day${daysUntil === -1 ? "" : "s"}`;
}

export type FormulaStatus =
  | { kind: "due"; text: string }
  | { kind: "macerating"; text: string; day: number; total: number }
  | { kind: "resting"; text: string }
  | { kind: "none"; text: string };

/** Order the notebook list by: smell due, macerating, everything else, no batches. */
export const STATUS_ORDER: Record<FormulaStatus["kind"], number> = { due: 0, macerating: 1, resting: 2, none: 3 };

/** What a formula needs from you next, from its batches. */
export function formulaStatus(batches: NotebookBatchSummary[], today: string): FormulaStatus {
  if (batches.length === 0) return { kind: "none", text: "No batches yet" };

  const due = batches
    .map((b) => nextCheckpoint(b, today))
    .filter((c): c is NextCheckpoint => c !== null && c.daysUntil <= 0)
    .sort((a, b) => a.daysUntil - b.daysUntil)[0];
  if (due) return { kind: "due", text: `${due.label} smell ${dueText(due.daysUntil)}` };

  const macerating = batches
    .map((b) => maceration(b, today))
    .filter((m) => !m.done)
    .sort((a, b) => b.day / b.total - a.day / a.total)[0];
  if (macerating) {
    return { kind: "macerating", text: `Macerating · day ${macerating.day} of ${macerating.total}`, day: macerating.day, total: macerating.total };
  }

  const best = Math.max(0, ...batches.map((b) => b.bestRating ?? 0));
  const upcoming = batches
    .map((b) => nextCheckpoint(b, today))
    .filter((c): c is NextCheckpoint => c !== null)
    .sort((a, b) => a.daysUntil - b.daysUntil)[0];
  if (upcoming) return { kind: "resting", text: `${upcoming.label} smell ${dueText(upcoming.daysUntil)}` };
  return { kind: "resting", text: best ? `All notes in · best ${best} of 5` : "All notes in" };
}
