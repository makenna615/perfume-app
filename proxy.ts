import { NextRequest, NextResponse } from "next/server";
import { authCookieName, verifySessionToken } from "@/lib/auth/session";

// Exact-match public pages. /collection is the read-only public shelf (no APIs, no AI); its
// opengraph-image is the link-preview card, built only from what that page already shows.
const PUBLIC_PATHS = new Set(["/login", "/collection", "/collection/opengraph-image"]);
// Public bottle renders: exactly /collection/render/<uuid> (the route re-checks visibility).
const PUBLIC_RENDER = /^\/collection\/render\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Only Next's own build assets and the app icons (exact paths) skip the login check.
// (A broad "any path ending in .js/.css/.txt…" rule is easy to abuse to skip auth.)
const PUBLIC_ICONS = new Set(["/favicon.ico", "/icon.svg", "/apple-icon.png"]);

function isStaticAsset(pathname: string): boolean {
  return pathname.startsWith("/_next/") || PUBLIC_ICONS.has(pathname);
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (PUBLIC_PATHS.has(pathname) || PUBLIC_RENDER.test(pathname) || isStaticAsset(pathname)) {
    return NextResponse.next();
  }

  // Allow auth endpoints to establish/clear session.
  if (pathname === "/api/auth/login" || pathname === "/api/auth/logout") {
    return NextResponse.next();
  }

  if (!process.env.APP_PASSWORD) {
    if (pathname.startsWith("/api")) {
      return NextResponse.json(
        { success: false, error: "APP_PASSWORD is not configured on the server." },
        { status: 500 }
      );
    }
    return NextResponse.redirect(new URL("/login?error=config", request.url));
  }

  const token = request.cookies.get(authCookieName)?.value;
  const isValidSession = await verifySessionToken(token);
  if (isValidSession) {
    return NextResponse.next();
  }

  if (pathname.startsWith("/api")) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  const nextParam = encodeURIComponent(`${pathname}${search}`);
  return NextResponse.redirect(new URL(`/login?next=${nextParam}`, request.url));
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
