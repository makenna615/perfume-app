import { NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/require-session";
import { saveSmellNote } from "@/lib/notebook/repository";
import { parseSmellNote } from "@/lib/notebook/model";
import { badRequest, formulaResponse, notFound, notebookError } from "@/lib/notebook/errors";
import { isUuid } from "@/lib/shelf/server";

type Context = { params: Promise<{ id: string }> };

/** Adds how a batch smelled. Saving a fixed checkpoint again replaces that checkpoint's note. */
export async function POST(request: NextRequest, { params }: Context) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id } = await params;
  if (!isUuid(id)) return notFound("Batch");
  try {
    const parsed = parseSmellNote(await request.json().catch(() => null));
    if (!parsed.ok) return badRequest(parsed.error);
    const formulaId = await saveSmellNote(id, parsed.value);
    return formulaId ? await formulaResponse(formulaId, 201) : notFound("Batch");
  } catch (error) {
    return notebookError(error, "save this note");
  }
}
