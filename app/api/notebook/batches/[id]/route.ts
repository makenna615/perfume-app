import { NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/require-session";
import { deleteBatch } from "@/lib/notebook/repository";
import { parseDeleteBatch } from "@/lib/notebook/model";
import { badRequest, formulaResponse, notFound, notebookError } from "@/lib/notebook/errors";
import { isUuid } from "@/lib/shelf/server";

type Context = { params: Promise<{ id: string }> };

/** Deletes a batch. Body (optional): { restoreStock: true } puts the cabinet stock it used back. */
export async function DELETE(request: NextRequest, { params }: Context) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id } = await params;
  if (!isUuid(id)) return notFound("Batch");
  try {
    const text = await request.text().catch(() => "");
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        return badRequest("Invalid request.");
      }
    }
    const parsed = parseDeleteBatch(body);
    if (!parsed.ok) return badRequest(parsed.error);
    const formulaId = await deleteBatch(id, parsed.value.restoreStock);
    return formulaId ? await formulaResponse(formulaId) : notFound("Batch");
  } catch (error) {
    return notebookError(error, "delete this batch");
  }
}
