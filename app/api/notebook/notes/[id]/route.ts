import { NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/require-session";
import { deleteSmellNote, updateSmellNote } from "@/lib/notebook/repository";
import { parseSmellNotePatch } from "@/lib/notebook/model";
import { badRequest, formulaResponse, notFound, notebookError } from "@/lib/notebook/errors";
import { isUuid } from "@/lib/shelf/server";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Context) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id } = await params;
  if (!isUuid(id)) return notFound("Note");
  try {
    const parsed = parseSmellNotePatch(await request.json().catch(() => null));
    if (!parsed.ok) return badRequest(parsed.error);
    const formulaId = await updateSmellNote(id, parsed.value);
    return formulaId ? await formulaResponse(formulaId) : notFound("Note");
  } catch (error) {
    return notebookError(error, "update this note");
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id } = await params;
  if (!isUuid(id)) return notFound("Note");
  try {
    const formulaId = await deleteSmellNote(id);
    return formulaId ? await formulaResponse(formulaId) : notFound("Note");
  } catch (error) {
    return notebookError(error, "delete this note");
  }
}
