import { NextRequest, NextResponse } from "next/server";
import type { ApiResponse, CabinetMaterial } from "@/types";
import { requireSession } from "@/lib/auth/require-session";
import { createCabinetMaterial, listCabinet } from "@/lib/cabinet/repository";
import { parseNewMaterial } from "@/lib/cabinet/model";
import { badRequest, cabinetError } from "@/lib/cabinet/errors";

export async function GET(request: NextRequest) {
  const denied = await requireSession(request);
  if (denied) return denied;
  try {
    return NextResponse.json({ success: true, data: await listCabinet() } as ApiResponse<CabinetMaterial[]>);
  } catch (error) {
    return cabinetError(error, "load your cabinet");
  }
}

export async function POST(request: NextRequest) {
  const denied = await requireSession(request);
  if (denied) return denied;
  try {
    const parsed = parseNewMaterial(await request.json().catch(() => null));
    if (!parsed.ok) return badRequest(parsed.error);
    const created = await createCabinetMaterial(parsed.value);
    return NextResponse.json({ success: true, data: created } as ApiResponse<CabinetMaterial>, { status: 201 });
  } catch (error) {
    return cabinetError(error, "add this material");
  }
}
