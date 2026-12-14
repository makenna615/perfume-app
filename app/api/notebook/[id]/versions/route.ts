import { NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/require-session";
import { addVersion } from "@/lib/notebook/repository";
import { parseNewVersion } from "@/lib/notebook/model";
import { badRequest, formulaResponse, notFound, notebookError } from "@/lib/notebook/errors";
import { isUuid } from "@/lib/shelf/server";

type Context = { params: Promise<{ id: string }> };

/** Saves the next version: from Compose, edited by hand, or an AI proposal you accepted. */
export async function POST(request: NextRequest, { params }: Context) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id } = await params;
  if (!isUuid(id)) return notFound("Formula");
  try {
    const parsed = parseNewVersion(await request.json().catch(() => null));
    if (!parsed.ok) return badRequest(parsed.error);
    if (!(await addVersion(id, parsed.value))) return notFound("Formula");
    return await formulaResponse(id, 201);
  } catch (error) {
    return notebookError(error, "save this version");
  }
}
