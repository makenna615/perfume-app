import { NextRequest, NextResponse } from "next/server";
import type { ApiResponse, CabinetMaterial } from "@/types";
import { requireSession } from "@/lib/auth/require-session";
import { createCabinetMaterials } from "@/lib/cabinet/repository";
import { parseBulk } from "@/lib/cabinet/model";
import { badRequest, cabinetError } from "@/lib/cabinet/errors";

type BulkResult = { created: CabinetMaterial[]; skipped: string[] };

/** Adds a pasted list of names (with optional dilutions). Ones already in the cabinet are skipped. */
export async function POST(request: NextRequest) {
  const denied = await requireSession(request);
  if (denied) return denied;
  try {
    const parsed = parseBulk(await request.json().catch(() => null));
    if (!parsed.ok) return badRequest(parsed.error);
    const result = await createCabinetMaterials(parsed.value);
    return NextResponse.json({ success: true, data: result } as ApiResponse<BulkResult>, { status: 201 });
  } catch (error) {
    return cabinetError(error, "add these materials");
  }
}
