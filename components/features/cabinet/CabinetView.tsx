"use client";

import { useCallback, useMemo, useState } from "react";
import type { CabinetMaterial, NoteRole } from "@/types";
import Button, { ButtonLink } from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import Loader from "@/components/ui/Loader";
import Notice from "@/components/ui/Notice";
import EmptyState from "@/components/ui/EmptyState";
import { LAYER_DOT, LAYER_LABEL } from "@/components/ui/Tag";
import MaterialForm from "@/components/features/cabinet/MaterialForm";
import PasteMaterials from "@/components/features/cabinet/PasteMaterials";
import { useCabinet } from "@/lib/hooks/useCabinet";
import { fmt } from "@/lib/format";
import { dilutionLabel } from "@/lib/cabinet/match";

type RoleFilter = "all" | NoteRole | "unset";
const FILTERS: { value: RoleFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "top", label: LAYER_LABEL.top },
  { value: "middle", label: LAYER_LABEL.middle },
  { value: "base", label: LAYER_LABEL.base },
  { value: "unset", label: "No role" },
];

function matches(material: CabinetMaterial, query: string, role: RoleFilter) {
  if (role === "unset" ? material.role : role !== "all" && material.role !== role) return false;
  if (!query) return true;
  const haystack = [material.name, material.family, material.supplier, material.notes, ...material.links].join(" ").toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => haystack.includes(word));
}

export default function CabinetView() {
  const { materials, loading, error, reload } = useCabinet();
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<RoleFilter>("all");
  const [panel, setPanel] = useState<"add" | "paste" | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  // Always read the latest copy from the store so edits (like unlinking) show immediately.
  const editing = materials.find((m) => m.id === editingId) ?? null;

  const closePanel = useCallback(() => setPanel(null), []);
  const closeEdit = useCallback(() => setEditingId(null), []);
  const visible = useMemo(() => materials.filter((m) => matches(m, query.trim(), role)), [materials, query, role]);

  if (loading && materials.length === 0) return <Loader label="Opening your cabinet…" />;

  return (
    <>
      {error && (
        <div className="mt-8">
          <Notice tone="error" title="Couldn't load your cabinet">
            {error}{" "}
            <button className="link cursor-pointer" onClick={() => void reload()}>
              Try again
            </button>
          </Notice>
        </div>
      )}

      {!error && materials.length === 0 ? (
        <div className="mt-10">
          <EmptyState
            title="Your cabinet is empty"
            description="Add the raw materials you own, with their dilution and how much you have. Compose can then build formulas from them."
          >
            <div className="flex flex-wrap justify-center gap-2">
              <Button onClick={() => setPanel("add")}>Add a material</Button>
              <Button variant="secondary" onClick={() => setPanel("paste")}>
                Paste a list
              </Button>
            </div>
          </EmptyState>
        </div>
      ) : (
        materials.length > 0 && (
          <>
            <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
              <p className="text-ink-soft">
                <span className="tabular text-ink">{materials.length}</span> material{materials.length === 1 ? "" : "s"}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => setPanel("add")}>
                  Add material
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setPanel("paste")}>
                  Paste a list
                </Button>
                {materials.length >= 2 && (
                  <ButtonLink href="/builder?mode=ingredients" size="sm" variant="secondary">
                    Compose from my cabinet →
                  </ButtonLink>
                )}
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-y border-line py-4">
              <div role="group" aria-label="Filter by role" className="flex flex-wrap gap-1">
                {FILTERS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    aria-pressed={role === f.value}
                    onClick={() => setRole(f.value)}
                    className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${
                      role === f.value ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name, family or supplier…"
                aria-label="Search your cabinet"
                className="h-10 w-full rounded-full border border-line bg-card px-4 text-sm outline-none focus:border-ink sm:w-72"
              />
            </div>

            {visible.length === 0 ? (
              <p className="mt-8 text-ink-soft">No materials match.</p>
            ) : (
              <div className="mt-6 overflow-x-auto rounded-sm border border-line bg-card">
                <table className="w-full min-w-[36rem] text-sm">
                  <caption className="sr-only">Your ingredient cabinet</caption>
                  <thead>
                    <tr className="border-b border-line text-left">
                      <th scope="col" className="eyebrow px-4 py-3 font-semibold">Material</th>
                      <th scope="col" className="eyebrow px-4 py-3 font-semibold">Dilution</th>
                      <th scope="col" className="eyebrow px-4 py-3 text-right font-semibold">On hand</th>
                      <th scope="col" className="eyebrow px-4 py-3 font-semibold">Role</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((m) => (
                      <tr key={m.id} className="border-b border-line/70 last:border-0 hover:bg-paper/70">
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => setEditingId(m.id)}
                            className="cursor-pointer text-left"
                            aria-label={`Edit ${m.name}, ${dilutionLabel(m)}`}
                          >
                            <span className="font-medium text-ink hover:text-resin">{m.name}</span>
                            {(m.family || m.supplier) && (
                              <span className="block text-xs text-ink-faint">
                                {[m.family, m.supplier].filter(Boolean).join(" · ")}
                              </span>
                            )}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-ink-soft">{dilutionLabel(m)}</td>
                        <td className="tabular px-4 py-3 text-right">
                          {m.amount === undefined ? <span className="text-ink-faint">—</span> : `${fmt(m.amount)} ${m.unit}`}
                        </td>
                        <td className="px-4 py-3">
                          {m.role ? (
                            <span className="flex items-center gap-2 text-ink-soft">
                              <span className={`h-2 w-2 rounded-full ${LAYER_DOT[m.role]}`} aria-hidden />
                              {LAYER_LABEL[m.role]}
                            </span>
                          ) : (
                            <span className="text-ink-faint">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )
      )}

      <Modal isOpen={panel === "add"} onClose={closePanel} title="Add a material" subtitle="To your ingredient cabinet">
        <MaterialForm onDone={closePanel} />
      </Modal>
      <Modal isOpen={panel === "paste"} onClose={closePanel} title="Paste a list" subtitle="Add many materials at once">
        <PasteMaterials onDone={closePanel} />
      </Modal>
      <Modal isOpen={editing !== null} onClose={closeEdit} title={editing?.name ?? ""} subtitle={editing ? dilutionLabel(editing) : undefined}>
        {editing && <MaterialForm key={editing.id} material={editing} onDone={closeEdit} />}
      </Modal>
    </>
  );
}
