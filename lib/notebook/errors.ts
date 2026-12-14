import "server-only";
import { NextResponse } from "next/server";
import type { ApiResponse } from "@/types";
import { DatabaseNotConfiguredError } from "@/lib/db/client";
import { EmptySmellNoteError, VersionConflictError, getNotebookFormula } from "@/lib/notebook/repository";

const json = (error: string, status: number) => NextResponse.json({ success: false, error } as ApiResponse<null>, { status });

export const badRequest = (error: string) => json(error, 400);
export const notFound = (what: "Formula" | "Version" | "Batch" | "Note") => json(`${what} not found.`, 404);

/** Maps notebook errors to safe responses. Database errors are logged, never sent to the client. */
export function notebookError(error: unknown, action: string) {
  if (error instanceof DatabaseNotConfiguredError) return json(error.message, 503);
  if (error instanceof VersionConflictError) return json(error.message, 409);
  if (error instanceof EmptySmellNoteError) return json(error.message, 400);
  console.error(`Notebook ${action} failed:`, error instanceof Error ? error.message : error);
  return json(`Couldn't ${action}. Please try again.`, 500);
}

/** Responds with the formula's current state (what every notebook change returns). */
export async function formulaResponse(id: string, status = 200) {
  const formula = await getNotebookFormula(id);
  return formula ? NextResponse.json({ success: true, data: formula } as ApiResponse<unknown>, { status }) : notFound("Formula");
}
