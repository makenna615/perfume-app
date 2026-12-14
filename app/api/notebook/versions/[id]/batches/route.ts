import { NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/require-session";
import { createBatch, getVersion } from "@/lib/notebook/repository";
import { listCabinet } from "@/lib/cabinet/repository";
import { parseNewBatch } from "@/lib/notebook/model";
import { batchUsage, deductions } from "@/lib/notebook/usage";
import { badRequest, formulaResponse, notFound, notebookError } from "@/lib/notebook/errors";
import { isUuid } from "@/lib/shelf/server";

type Context = { params: Promise<{ id: string }> };

/**
 * Logs a batch of a version. With `deduct`, the server works out what the batch uses from the
 * cabinet itself (never trusting amounts from the browser) and subtracts it in the same step.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id } = await params;
  if (!isUuid(id)) return notFound("Version");
  try {
    const parsed = parseNewBatch(await request.json().catch(() => null));
    if (!parsed.ok) return badRequest(parsed.error);
    const version = await getVersion(id);
    if (!version) return notFound("Version");
    const batch = parsed.value;
    const deduct = batch.deduct
      ? deductions(batchUsage(version.formula.ingredients, await listCabinet(), batch.sizeMl, batch.concentrationPercent))
      : [];
    if (!(await createBatch(id, batch, deduct))) return notFound("Version");
    return await formulaResponse(version.formulaId, 201);
  } catch (error) {
    return notebookError(error, "log this batch");
  }
}
