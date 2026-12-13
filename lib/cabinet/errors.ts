import "server-only";
import { NextResponse } from "next/server";
import type { ApiResponse } from "@/types";
import { DatabaseNotConfiguredError } from "@/lib/db/client";
import { DuplicateCabinetMaterialError } from "@/lib/cabinet/repository";

const json = (error: string, status: number) => NextResponse.json({ success: false, error } as ApiResponse<null>, { status });

export const badRequest = (error: string) => json(error, 400);
export const materialNotFound = () => json("Material not found.", 404);

/** Maps cabinet errors to safe responses. Database errors are logged, never sent to the client. */
export function cabinetError(error: unknown, action: string) {
  if (error instanceof DatabaseNotConfiguredError) return json(error.message, 503);
  if (error instanceof DuplicateCabinetMaterialError) return json(error.message, 409);
  console.error(`Cabinet ${action} failed:`, error instanceof Error ? error.message : error);
  return json(`Couldn't ${action}. Please try again.`, 500);
}
