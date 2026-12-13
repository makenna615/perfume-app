import { NextRequest, NextResponse } from "next/server";
import type { ApiResponse, CabinetMaterial } from "@/types";
import { requireSession } from "@/lib/auth/require-session";
import { deleteCabinetMaterial, updateCabinetMaterial } from "@/lib/cabinet/repository";
import { parseMaterialPatch } from "@/lib/cabinet/model";
import { badRequest, cabinetError, materialNotFound } from "@/lib/cabinet/errors";
import { isUuid } from "@/lib/shelf/server";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Context) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id } = await params;
  if (!isUuid(id)) return materialNotFound();
  try {
    const parsed = parseMaterialPatch(await request.json().catch(() => null));
    if (!parsed.ok) return badRequest(parsed.error);
    const updated = await updateCabinetMaterial(id, parsed.value);
    return updated
      ? NextResponse.json({ success: true, data: updated } as ApiResponse<CabinetMaterial>)
      : materialNotFound();
  } catch (error) {
    return cabinetError(error, "update this material");
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id } = await params;
  if (!isUuid(id)) return materialNotFound();
  try {
    return (await deleteCabinetMaterial(id))
      ? NextResponse.json({ success: true } as ApiResponse<null>)
      : materialNotFound();
  } catch (error) {
    return cabinetError(error, "remove this material");
  }
}
