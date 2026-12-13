import type { Metadata } from "next";
import PageHeader from "@/components/ui/PageHeader";
import CabinetView from "@/components/features/cabinet/CabinetView";

export const metadata: Metadata = { title: "Cabinet" };

export default function CabinetPage() {
  return (
    <div className="mx-auto max-w-6xl px-5 py-14 sm:px-8 md:py-20">
      <PageHeader
        numeral="IV"
        eyebrow="Cabinet"
        title={
          <>
            Your <em className="text-resin">raw materials</em>
          </>
        }
        intro="Everything on your bench, with its dilution and how much is left. Compose formulas from what you own, and every formula shows what you’d need to buy."
      />
      <CabinetView />
    </div>
  );
}
