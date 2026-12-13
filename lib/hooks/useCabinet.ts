"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { ApiResponse, CabinetMaterial } from "@/types";
import { materialKey, type PastedMaterial } from "@/lib/cabinet/match";
import type { CabinetMaterialInput } from "@/lib/cabinet/model";

// One shared, in-memory copy of the cabinet, so the Cabinet page, Compose and every formula's
// "In cabinet" badges stay in sync without refetching.
interface State {
  materials: CabinetMaterial[];
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
}

let state: State = { materials: [], status: "idle", error: null };
const listeners = new Set<() => void>();
const SERVER_STATE: State = { materials: [], status: "idle", error: null };

function set(next: Partial<State>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

/** Test helper: forget the loaded cabinet. */
export function resetCabinetStore() {
  state = { materials: [], status: "idle", error: null };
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

function sorted(materials: CabinetMaterial[]) {
  return [...materials].sort(
    (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || b.dilutionPercent - a.dilutionPercent
  );
}

function upsert(material: CabinetMaterial) {
  set({ materials: sorted([...state.materials.filter((m) => m.id !== material.id), material]) });
  return material;
}

export async function loadCabinet(force = false) {
  if (state.status === "loading" || (state.status === "ready" && !force)) return;
  set({ status: "loading", error: null });
  try {
    set({ materials: sorted(await request<CabinetMaterial[]>("/api/cabinet")), status: "ready" });
  } catch (error) {
    set({ status: "error", error: error instanceof Error ? error.message : "Couldn't load your cabinet." });
  }
}

/** Fields to send; null clears an optional one. */
export type CabinetFields = Partial<CabinetMaterialInput>;

export async function addMaterial(fields: CabinetFields): Promise<CabinetMaterial> {
  return upsert(await request<CabinetMaterial>("/api/cabinet", { method: "POST", body: JSON.stringify(fields) }));
}

export async function addMaterials(materials: PastedMaterial[]): Promise<{ created: CabinetMaterial[]; skipped: string[] }> {
  const result = await request<{ created: CabinetMaterial[]; skipped: string[] }>("/api/cabinet/bulk", {
    method: "POST",
    body: JSON.stringify({ materials }),
  });
  set({ materials: sorted([...state.materials, ...result.created]) });
  return result;
}

export async function updateMaterial(id: string, fields: CabinetFields): Promise<CabinetMaterial> {
  return upsert(
    await request<CabinetMaterial>(`/api/cabinet/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(fields) })
  );
}

export async function removeMaterial(id: string): Promise<void> {
  await request<null>(`/api/cabinet/${encodeURIComponent(id)}`, { method: "DELETE" });
  set({ materials: state.materials.filter((m) => m.id !== id) });
}

/** "I own this": a formula's name for a material now counts as this cabinet material. */
export async function linkMaterialName(id: string, name: string): Promise<CabinetMaterial> {
  const updated = await request<CabinetMaterial>(`/api/cabinet/${encodeURIComponent(id)}/links`, {
    method: "POST",
    body: JSON.stringify({ name }),
  });
  // A name links to one material: drop it from any other in the local copy too.
  const key = materialKey(name);
  set({
    materials: sorted(
      state.materials.map((m) =>
        m.id === id ? updated : { ...m, links: m.links.filter((l) => materialKey(l) !== key) }
      )
    ),
  });
  return updated;
}

export async function unlinkMaterialName(id: string, name: string): Promise<CabinetMaterial> {
  return upsert(
    await request<CabinetMaterial>(`/api/cabinet/${encodeURIComponent(id)}/links`, {
      method: "DELETE",
      body: JSON.stringify({ name }),
    })
  );
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useCabinet() {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => SERVER_STATE);

  useEffect(() => {
    void loadCabinet();
  }, []);

  return {
    materials: snapshot.materials,
    loading: snapshot.status === "loading" || snapshot.status === "idle",
    ready: snapshot.status === "ready",
    error: snapshot.error,
    reload: () => loadCabinet(true),
  };
}
