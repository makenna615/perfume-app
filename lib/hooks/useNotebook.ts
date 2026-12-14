"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { ApiResponse, Formula, NotebookFormula, NotebookSummary } from "@/types";
import type { NewBatchInput, RevisionInput, SmellNoteInput } from "@/lib/notebook/model";
import { loadCabinet } from "@/lib/hooks/useCabinet";

// One shared copy of the notebook (the list, plus each formula opened), so Compose, the
// Notebook tab and a formula's page stay in sync without refetching.
interface State {
  summaries: NotebookSummary[];
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  formulas: Record<string, NotebookFormula>;
}

const EMPTY: State = { summaries: [], status: "idle", error: null, formulas: {} };
let state: State = EMPTY;
const listeners = new Set<() => void>();

function set(next: Partial<State>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

/** Test helper: forget everything loaded. */
export function resetNotebookStore() {
  state = EMPTY;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const payload = (await response.json().catch(() => ({}))) as ApiResponse<T>;
  if (!response.ok || !payload.success) {
    throw new Error(payload.error || "Something went wrong. Please try again.");
  }
  return payload.data as T;
}

/** The list entry for a formula, from its full record. */
export function toSummary(formula: NotebookFormula): NotebookSummary {
  const latest = formula.versions[0];
  return {
    id: formula.id,
    name: formula.name,
    family: latest?.formula.olfactiveFamily,
    latestVersion: latest?.versionNumber ?? 0,
    versionCount: formula.versions.length,
    batches: formula.versions
      .flatMap((v) => v.batches)
      .sort((a, b) => b.mixedOn.localeCompare(a.mixedOn))
      .map((b) => {
        const ratings = b.smellNotes.map((n) => n.rating ?? 0);
        const best = Math.max(0, ...ratings);
        return {
          mixedOn: b.mixedOn,
          macerationDays: b.macerationDays,
          checkpoints: [...new Set(b.smellNotes.map((n) => n.checkpoint).filter((c) => c !== "extra"))],
          bestRating: best || undefined,
        };
      }),
    updatedAt: formula.updatedAt,
  };
}

/** Stores a formula the server returned and updates its list entry (newest first). */
function store(formula: NotebookFormula): NotebookFormula {
  set({
    formulas: { ...state.formulas, [formula.id]: formula },
    summaries: [toSummary(formula), ...state.summaries.filter((s) => s.id !== formula.id)],
  });
  return formula;
}

export async function loadNotebook(force = false) {
  if (state.status === "loading" || (state.status === "ready" && !force)) return;
  set({ status: "loading", error: null });
  try {
    set({ summaries: await request<NotebookSummary[]>("/api/notebook"), status: "ready" });
  } catch (error) {
    set({ status: "error", error: error instanceof Error ? error.message : "Couldn't load your notebook." });
  }
}

export async function loadNotebookFormula(id: string): Promise<NotebookFormula> {
  return store(await request<NotebookFormula>(`/api/notebook/${encodeURIComponent(id)}`));
}

const post = (url: string, body: unknown) => request<NotebookFormula>(url, { method: "POST", body: JSON.stringify(body) });

export async function saveNewFormula(formula: Formula, source: "compose" | "import" = "compose") {
  return store(await post("/api/notebook", { formula, source }));
}

export async function saveVersion(formulaId: string, formula: Formula, source: "compose" | "manual" | "ai", changeNote = "") {
  return store(await post(`/api/notebook/${encodeURIComponent(formulaId)}/versions`, { formula, source, changeNote }));
}

export async function renameFormula(id: string, name: string) {
  return store(await request<NotebookFormula>(`/api/notebook/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ name }) }));
}

export async function deleteFormula(id: string) {
  await request<null>(`/api/notebook/${encodeURIComponent(id)}`, { method: "DELETE" });
  const formulas = { ...state.formulas };
  delete formulas[id];
  set({ formulas, summaries: state.summaries.filter((s) => s.id !== id) });
}

export async function logBatch(versionId: string, batch: NewBatchInput) {
  const formula = store(await post(`/api/notebook/versions/${encodeURIComponent(versionId)}/batches`, batch));
  if (batch.deduct) void loadCabinet(true); // the cabinet's amounts changed
  return formula;
}

export async function deleteBatch(batchId: string, restoreStock: boolean) {
  const formula = store(
    await request<NotebookFormula>(`/api/notebook/batches/${encodeURIComponent(batchId)}`, {
      method: "DELETE",
      body: JSON.stringify({ restoreStock }),
    })
  );
  if (restoreStock) void loadCabinet(true);
  return formula;
}

export async function saveSmellNote(batchId: string, note: SmellNoteInput) {
  return store(await post(`/api/notebook/batches/${encodeURIComponent(batchId)}/notes`, note));
}

export async function updateSmellNote(noteId: string, patch: Partial<Omit<SmellNoteInput, "checkpoint">>) {
  return store(
    await request<NotebookFormula>(`/api/notebook/notes/${encodeURIComponent(noteId)}`, { method: "PATCH", body: JSON.stringify(patch) })
  );
}

export async function deleteSmellNote(noteId: string) {
  return store(await request<NotebookFormula>(`/api/notebook/notes/${encodeURIComponent(noteId)}`, { method: "DELETE" }));
}

/** Asks the AI for the next version. Nothing is saved. */
export function proposeRevision(versionId: string, input: RevisionInput) {
  return request<Formula>(`/api/notebook/versions/${encodeURIComponent(versionId)}/revise`, { method: "POST", body: JSON.stringify(input) });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useNotebook() {
  const current = useSyncExternalStore(subscribe, () => state, () => EMPTY);
  useEffect(() => {
    void loadNotebook();
  }, []);
  return {
    summaries: current.summaries,
    loading: current.status === "idle" || current.status === "loading",
    ready: current.status === "ready",
    error: current.error,
    reload: () => loadNotebook(true),
  };
}

/** One formula with all its versions and batches; loads it if needed. */
export function useNotebookFormula(id: string) {
  const formula = useSyncExternalStore(subscribe, () => state.formulas[id], () => undefined);
  return formula;
}

// ---------------------------------------------------------------------------
// Formulas saved by the old, browser-only notebook (localStorage), to move into the database
// ---------------------------------------------------------------------------

const LEGACY_KEY = "mip:notebook:v1";
const LEGACY_EVENT = "mip:legacy-notebook-change";
const NO_FORMULAS: Formula[] = [];
let legacyRaw: string | null = null;
let legacyList: Formula[] = NO_FORMULAS;

function readLegacy(): Formula[] {
  try {
    const raw = window.localStorage.getItem(LEGACY_KEY);
    if (raw === legacyRaw) return legacyList;
    legacyRaw = raw;
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    legacyList = Array.isArray(parsed)
      ? parsed.filter((f): f is Formula => Boolean(f) && typeof f === "object" && typeof f.name === "string" && Array.isArray(f.ingredients))
      : NO_FORMULAS;
    return legacyList;
  } catch {
    legacyList = NO_FORMULAS; // don't keep serving an older list once the stored copy is unreadable
    return NO_FORMULAS;
  }
}

function subscribeLegacy(callback: () => void) {
  window.addEventListener(LEGACY_EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(LEGACY_EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}

function writeLegacy(formulas: Formula[]) {
  try {
    if (formulas.length) window.localStorage.setItem(LEGACY_KEY, JSON.stringify(formulas));
    else window.localStorage.removeItem(LEGACY_KEY);
  } catch {
    // storage unavailable — the formulas were still saved to the notebook
  }
}

/** Formulas still saved only in this browser. */
export function useLegacyFormulas(): Formula[] {
  return useSyncExternalStore(subscribeLegacy, readLegacy, () => NO_FORMULAS);
}

/**
 * Moves the browser-only formulas into the notebook, one by one. Each is removed from
 * the browser as soon as it's saved (so closing the page part-way can't duplicate it); any that
 * fail stay there, so nothing is lost.
 */
export async function moveLegacyFormulas(): Promise<{ moved: number; failed: Array<{ name: string; error: string }> }> {
  const formulas = readLegacy();
  let left = formulas;
  const failed: Array<{ name: string; error: string }> = [];
  let moved = 0;
  for (const formula of formulas) {
    try {
      await saveNewFormula(formula, "import");
      moved += 1;
      left = left.filter((f) => f !== formula);
      writeLegacy(left);
    } catch (error) {
      failed.push({ name: formula.name, error: error instanceof Error ? error.message : "Couldn't move it." });
    }
  }
  window.dispatchEvent(new Event(LEGACY_EVENT));
  return { moved, failed };
}
