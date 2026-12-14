import { NextRequest, NextResponse } from "next/server";
import type { ApiResponse, NotebookSummary } from "@/types";
import { requireSession } from "@/lib/auth/require-session";
import { createNotebookFormula, listNotebook } from "@/lib/notebook/repository";
import { parseNewFormula } from "@/lib/notebook/model";
import { badRequest, formulaResponse, notebookError } from "@/lib/notebook/errors";

export async function GET(request: NextRequest) {
  const denied = await requireSession(request);
  if (denied) return denied;
  try {
    return NextResponse.json({ success: true, data: await listNotebook() } as ApiResponse<NotebookSummary[]>);
  } catch (error) {
    return notebookError(error, "load your notebook");
  }
}

/** Saves a formula (from Compose, or moved from this browser) as a new notebook entry. */
export async function POST(request: NextRequest) {
  const denied = await requireSession(request);
  if (denied) return denied;
  try {
    const parsed = parseNewFormula(await request.json().catch(() => null));
    if (!parsed.ok) return badRequest(parsed.error);
    return await formulaResponse(await createNotebookFormula(parsed.value), 201);
  } catch (error) {
    return notebookError(error, "save this formula");
  }
}
