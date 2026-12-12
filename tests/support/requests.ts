import { NextRequest } from "next/server";
import { authCookieName, createSessionToken } from "@/lib/auth/session";

const ORIGIN = "http://localhost:3000";

interface RequestOptions {
  method?: string;
  body?: unknown;
  /** Sign the request in with a valid session (default true). */
  auth?: boolean;
  cookie?: string;
  headers?: Record<string, string>;
}

/** Builds a NextRequest the way the framework hands it to a route handler. */
export async function request(path: string, { method = "GET", body, auth = true, cookie, headers = {} }: RequestOptions = {}) {
  const allHeaders = new Headers(headers);
  const cookies = [cookie, auth ? `${authCookieName}=${await createSessionToken()}` : undefined].filter(Boolean);
  if (cookies.length) allHeaders.set("cookie", cookies.join("; "));
  let payload: BodyInit | undefined;
  if (body instanceof FormData || typeof body === "string") payload = body;
  else if (body !== undefined) {
    payload = JSON.stringify(body);
    allHeaders.set("content-type", "application/json");
  }
  return new NextRequest(new URL(path, ORIGIN), { method, body: payload, headers: allHeaders });
}

/** The second argument Next passes to dynamic route handlers. */
export const params = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) });

export async function json<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T;
}
