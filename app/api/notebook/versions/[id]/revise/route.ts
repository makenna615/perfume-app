import { NextRequest, NextResponse } from "next/server";
import type { ApiResponse, Formula } from "@/types";
import { requireSession } from "@/lib/auth/require-session";
import { getAIService } from "@/lib/ai/factory";
import { getFormulaRevisionPrompt } from "@/lib/ai/prompts";
import { sanitizeFormula } from "@/lib/ai/formula";
import { AIServiceError } from "@/lib/ai/types";
import { listCabinet } from "@/lib/cabinet/repository";
import { describeForPrompt, unownedNames } from "@/lib/cabinet/match";
import { getVersion, versionSmellNotes } from "@/lib/notebook/repository";
import { parseRevision } from "@/lib/notebook/model";
import { CHECKPOINT_LABEL } from "@/lib/notebook/schedule";
import { badRequest, notFound, notebookError } from "@/lib/notebook/errors";
import { isUuid } from "@/lib/shelf/server";

type Context = { params: Promise<{ id: string }> };

/**
 * Proposes the next version of a formula. Nothing is saved: the owner reviews the proposal and
 * saves it (POST /api/notebook/[id]/versions), so a bad suggestion costs nothing.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id } = await params;
  if (!isUuid(id)) return notFound("Version");

  let input;
  let version;
  let cabinet = null;
  let notes: string[] = [];
  try {
    const parsed = parseRevision(await request.json().catch(() => null));
    if (!parsed.ok) return badRequest(parsed.error);
    input = parsed.value;
    version = await getVersion(id);
    if (!version) return notFound("Version");
    if (input.useNotes) {
      notes = (await versionSmellNotes(id)).map(
        (n) => `${CHECKPOINT_LABEL[n.checkpoint]}${n.rating ? ` (${n.rating} of 5)` : ""}: ${n.notes || "no words"}`
      );
    }
    if (input.cabinetOnly) {
      cabinet = await listCabinet();
      if (cabinet.length === 0) return badRequest("Your cabinet is empty. Add materials, or turn off “Only what’s in my cabinet”.");
    }
  } catch (error) {
    return notebookError(error, "prepare this revision");
  }

  try {
    const current = version.formula;
    const raw = await getAIService().generateJSON({
      task: "formula",
      ...getFormulaRevisionPrompt({
        current,
        request: input.request,
        smellNotes: notes,
        cabinet: cabinet ? cabinet.map(describeForPrompt) : null,
        allowPurchases: input.allowPurchases,
      }),
    });
    const proposal: Formula = {
      ...sanitizeFormula(raw, current.mode ?? "vibe", current.input ?? "", current.optimizationMode ?? "balanced"),
      // A revision keeps the formula's identity: its name and what it was made from.
      name: current.name,
      input: current.input,
      inspiration: current.inspiration,
      reference: current.reference,
    };
    if (proposal.ingredients.length === 0) {
      return NextResponse.json(
        { success: false, error: "The AI returned an empty formula. Please try again." } as ApiResponse<null>,
        { status: 502 }
      );
    }
    if (cabinet) {
      const missing = unownedNames(proposal.ingredients, cabinet);
      if (missing.length > input.allowPurchases) {
        proposal.warnings = [
          `Uses ${missing.length} material${missing.length === 1 ? "" : "s"} that aren't in your cabinet: ${missing.join(", ")}.`,
          ...proposal.warnings,
        ].slice(0, 6);
      }
    }
    return NextResponse.json({ success: true, data: proposal } as ApiResponse<Formula>);
  } catch (error) {
    console.error("Formula revision error:", error instanceof Error ? error.message : error);
    const status = error instanceof AIServiceError ? error.status : 500;
    return NextResponse.json(
      { success: false, error: error instanceof AIServiceError ? error.message : "Couldn't revise this formula. Please try again." } as ApiResponse<null>,
      { status }
    );
  }
}
