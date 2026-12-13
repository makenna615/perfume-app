import { NextRequest, NextResponse } from "next/server";
import type { ApiResponse, CabinetMaterial } from "@/types";
import { requireSession } from "@/lib/auth/require-session";
import { linkName, unlinkName } from "@/lib/cabinet/repository";
import { parseLinkName } from "@/lib/cabinet/model";
import { badRequest, cabinetError, materialNotFound } from "@/lib/cabinet/errors";
import { isUuid } from "@/lib/shelf/server";

type Context = { params: Promise<{ id: string }> };

/**
 * "I own this": links a name used in formulas (e.g. "Bergamot essential oil") to this cabinet
 * material, so it counts as owned from then on. DELETE removes the link.
 */
async function handle(request: NextRequest, { params }: Context, action: "link" | "unlink") {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id } = await params;
  if (!isUuid(id)) return materialNotFound();
  try {
    const parsed = parseLinkName(await request.json().catch(() => null));
    if (!parsed.ok) return badRequest(parsed.error);
    const material =
      action === "link" ? await linkName(id, parsed.value.name, parsed.value.key) : await unlinkName(id, parsed.value.key);
    return material
      ? NextResponse.json({ success: true, data: material } as ApiResponse<CabinetMaterial>)
      : materialNotFound();
  } catch (error) {
    return cabinetError(error, action === "link" ? "link this name" : "unlink this name");
  }
}

export const POST = (request: NextRequest, context: Context) => handle(request, context, "link");
export const DELETE = (request: NextRequest, context: Context) => handle(request, context, "unlink");
