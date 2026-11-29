import { NextRequest, NextResponse } from "next/server";
import { authenticateBearer, forbidden, unauthorized } from "@/lib/api-utils";
import { allowsScope, routePolicy } from "@/lib/api-policy";

const publicPaths = ["/login", "/register", "/api/auth", "/docs", "/blog", "/compare"];
const workspaceSetupPaths = ["/select-workspace", "/api/v1/workspaces"];

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (pathname.startsWith("/api/v1/")) {
    const authorization = req.headers.get("authorization");
    if (authorization === null) return NextResponse.next();
    const context = await authenticateBearer(authorization);
    if (!context) return unauthorized();
    if (!allowsScope(context, routePolicy(pathname, req.method))) return forbidden();
    return NextResponse.next();
  }

  // Allow public paths and static assets
  if (
    publicPaths.some((p) => pathname.startsWith(p)) ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    pathname === "/"
  ) {
    return NextResponse.next();
  }

  // Allow public API spec endpoints and SEO files without auth
  if (pathname === "/openapi.json" || pathname === "/llms.txt" || pathname === "/llms-api.txt" || pathname === "/llms-full.txt" || pathname === "/robots.txt" || pathname === "/sitemap.xml" || pathname === "/opengraph-image" || pathname === "/twitter-image") {
    return NextResponse.next();
  }

  // Check for Better Auth session cookie
  const sessionCookie =
    req.cookies.get("better-auth.session_token") ||
    req.cookies.get("__Secure-better-auth.session_token");

  if (!sessionCookie) {
    const loginUrl = new URL("/login", req.url);
    loginUrl.searchParams.set("redirect", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Allow workspace setup paths (need auth but no active workspace)
  if (workspaceSetupPaths.some((p) => pathname.startsWith(p))) {
    return NextResponse.next();
  }

  // Check for active workspace cookie
  const activeWorkspace = req.cookies.get("active-workspace-id");
  if (!activeWorkspace) {
    // Redirect to workspace selection
    return NextResponse.redirect(new URL("/select-workspace", req.url));
  }

  return NextResponse.next();
}

export const config = {
  runtime: "nodejs",
  matcher: [
    "/api/v1/:path*",
    // Match all other paths except static files
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
