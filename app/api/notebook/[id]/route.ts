import { NextRequest, NextResponse } from "next/server";
import type { ApiResponse } from "@/types";
import { requireSession } from "@/lib/auth/require-session";
import { deleteNotebookFormula, renameNotebookFormula } from "@/lib/notebook/repository";
import { parseRename } from "@/lib/notebook/model";
import { badRequest, formulaResponse, notFound, notebookError } from "@/lib/notebook/errors";
import { isUuid } from "@/lib/shelf/server";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Context) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id } = await params;
  if (!isUuid(id)) return notFound("Formula");
  try {
    return await formulaResponse(id);
  } catch (error) {
    return notebookError(error, "load this formula");
  }
}

export async function PATCH(request: NextRequest, { params }: Context) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id } = await params;
  if (!isUuid(id)) return notFound("Formula");
  try {
    const parsed = parseRename(await request.json().catch(() => null));
    if (!parsed.ok) return badRequest(parsed.error);
    if (!(await renameNotebookFormula(id, parsed.value.name))) return notFound("Formula");
    return await formulaResponse(id);
  } catch (error) {
    return notebookError(error, "rename this formula");
  }
}

/** Deletes the formula with all its versions, batches and notes. Cabinet stock isn't put back. */
export async function DELETE(request: NextRequest, { params }: Context) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id } = await params;
  if (!isUuid(id)) return notFound("Formula");
  try {
    return (await deleteNotebookFormula(id))
      ? NextResponse.json({ success: true } as ApiResponse<null>)
      : notFound("Formula");
  } catch (error) {
    return notebookError(error, "delete this formula");
  }
}
