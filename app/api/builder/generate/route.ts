import { NextRequest, NextResponse } from "next/server";
import { ApiResponse, BuilderMode, Formula, OptimizationMode } from "@/types";
import { requireSession } from "@/lib/auth/require-session";
import { getAIService } from "@/lib/ai/factory";
import {
  getFormulaFromIngredientsPrompt,
  getFormulaFromVibePrompt,
  getInspiredByFormulaPrompt,
} from "@/lib/ai/prompts";
import { AIServiceError } from "@/lib/ai/types";
import { getCabinetMaterials } from "@/lib/cabinet/repository";
import { describeForPrompt, parseAllowPurchases, unownedNames } from "@/lib/cabinet/match";
import { isUuid } from "@/lib/shelf/server";
import type { CabinetMaterial } from "@/types";
import { MAX_INPUT_LENGTH, oneOf } from "@/lib/ai/sanitize";
import { sanitizeFormula } from "@/lib/ai/formula";

const MODES: readonly BuilderMode[] = ["vibe", "ingredients", "inspired"];
const OPTIMIZATIONS: readonly OptimizationMode[] = ["balanced", "longevity", "projection"];
// Composing from the cabinet: how many materials may be picked (how many the model may add is
// parseAllowPurchases, shared with the picker).
const MAX_CABINET_PICKS = 60;



export async function POST(request: NextRequest) {
  const denied = await requireSession(request); // defense in depth: proxy.ts also checks
  if (denied) return denied;

  try {
    const body = (await request.json()) as {
      mode?: unknown;
      input?: unknown;
      optimizationMode?: unknown;
      materialIds?: unknown;
      allowPurchases?: unknown;
    };
    const mode = oneOf(body.mode, MODES);
    let input = typeof body.input === "string" ? body.input.trim().slice(0, MAX_INPUT_LENGTH) : "";
    const optimizationMode = oneOf(body.optimizationMode, OPTIMIZATIONS) ?? "balanced";

    // Composing from the cabinet: the server reads the picked materials itself, so the prompt
    // uses exactly what the owner has (name and dilution), with no length limit on the list.
    let cabinet: CabinetMaterial[] | null = null;
    let allowPurchases = 0;
    if (mode === "ingredients" && body.materialIds !== undefined) {
      const ids = body.materialIds;
      if (!Array.isArray(ids) || ids.length > MAX_CABINET_PICKS || !ids.every((id) => typeof id === "string" && isUuid(id))) {
        return NextResponse.json(
          { success: false, error: `Pick up to ${MAX_CABINET_PICKS} materials from your cabinet.` } as ApiResponse<null>,
          { status: 400 }
        );
      }
      allowPurchases = parseAllowPurchases(body.allowPurchases);
      cabinet = await getCabinetMaterials([...new Set(ids as string[])]);
      if (cabinet.length < 2) {
        return NextResponse.json(
          { success: false, error: "Pick at least two materials from your cabinet." } as ApiResponse<null>,
          { status: 400 }
        );
      }
      input = cabinet.map((m) => m.name).join(", ").slice(0, MAX_INPUT_LENGTH);
    }

    if (!mode || !input) {
      return NextResponse.json(
        { success: false, error: "Mode and input are required" } as ApiResponse<null>,
        { status: 400 }
      );
    }

    let promptPair;
    if (mode === "vibe") {
      promptPair = getFormulaFromVibePrompt(input, optimizationMode);
    } else if (cabinet) {
      promptPair = getFormulaFromIngredientsPrompt(cabinet.map(describeForPrompt), optimizationMode, allowPurchases);
    } else if (mode === "ingredients") {
      const ingredients = input
        .split(/[,\n]/)
        .map((ingredient) => ingredient.trim())
        .filter(Boolean)
        .slice(0, 20);
      if (ingredients.length < 2) {
        return NextResponse.json(
          { success: false, error: "List at least two materials, separated by commas." } as ApiResponse<null>,
          { status: 400 }
        );
      }
      promptPair = getFormulaFromIngredientsPrompt(ingredients, optimizationMode);
    } else {
      promptPair = getInspiredByFormulaPrompt(input, optimizationMode);
    }

    const raw = await getAIService().generateJSON({ task: "formula", ...promptPair });
    const formula = sanitizeFormula(raw, mode, input, optimizationMode);
    if (cabinet) {
      // Trust, but verify: say so when the model used more materials you don't own than allowed.
      const missing = unownedNames(formula.ingredients, cabinet);
      if (missing.length > allowPurchases) {
        formula.warnings = [
          `Uses ${missing.length} material${missing.length === 1 ? "" : "s"} you didn't pick from your cabinet: ${missing.join(", ")}.`,
          ...formula.warnings,
        ].slice(0, 6);
      }
    }

    if (formula.ingredients.length === 0) {
      return NextResponse.json(
        { success: false, error: "The AI returned an empty formula. Please try again." } as ApiResponse<null>,
        { status: 502 }
      );
    }

    return NextResponse.json({ success: true, data: formula } as ApiResponse<Formula>);
  } catch (error) {
    console.error("Formula generation error:", error);
    const status = error instanceof AIServiceError ? error.status : 500;
    return NextResponse.json(
      {
        success: false,
        error: error instanceof AIServiceError ? error.message : "Failed to generate formula",
      } as ApiResponse<null>,
      { status }
    );
  }
}
