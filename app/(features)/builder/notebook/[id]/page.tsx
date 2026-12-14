import type { Metadata } from "next";
import NotebookFormulaView from "@/components/features/notebook/NotebookFormulaView";

export const metadata: Metadata = { title: "Notebook" };

export default async function NotebookFormulaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <div className="mx-auto max-w-6xl px-5 py-14 sm:px-8 md:py-20">
      <NotebookFormulaView id={id} />
    </div>
  );
}
