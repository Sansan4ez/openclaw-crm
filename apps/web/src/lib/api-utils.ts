import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/db";
import { workspaceMembers, apiKeys } from "@/db/schema";
import { eq, and, isNull, gt, or } from "drizzle-orm";
import { createHash } from "crypto";
import { allowsScope, routePolicy, storedScopes, type GrantedScope } from "./api-policy";

export type AuthContext = {
  userId: string;
  workspaceId: string;
  workspaceRole: "admin" | "member";
} & ({ authMethod: "cookie" } | { authMethod: "api_key"; keyId: string; scopes: GrantedScope[] });

function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/**
 * Get authenticated user and their workspace context.
 * Checks Bearer token first, then falls back to cookie auth.
 * Active workspace is determined by the `active-workspace-id` cookie.
 */
export async function getAuthContext(req: NextRequest): Promise<AuthContext | null> {
  // 1. Check for Bearer token auth
  const authHeader = req.headers.get("authorization");
  if (authHeader !== null) {
    const ctx = await authenticateBearer(authHeader);
    if (!ctx || !allowsScope(ctx, routePolicy(req.nextUrl.pathname, req.method))) return null;
    void db.update(apiKeys).set({ lastUsedAt: new Date() })
      .where(and(eq(apiKeys.id, ctx.keyId), isNull(apiKeys.revokedAt))).execute().catch(() => {});
    return ctx;
  }

  // 2. Fall back to cookie-based auth
  const session = await auth.api.getSession({
    headers: req.headers,
  });

  if (!session?.user?.id) {
    return null;
  }

  const userId = session.user.id;

  // 3. Determine active workspace from cookie
  const activeWorkspaceId = req.cookies.get("active-workspace-id")?.value;

  if (activeWorkspaceId) {
    // Verify user is a member of this workspace
    const membership = await db
      .select({
        workspaceId: workspaceMembers.workspaceId,
        role: workspaceMembers.role,
      })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.userId, userId),
          eq(workspaceMembers.workspaceId, activeWorkspaceId)
        )
      )
      .limit(1);

    if (membership.length > 0) {
      return {
        userId,
        workspaceId: membership[0].workspaceId,
        workspaceRole: membership[0].role,
        authMethod: "cookie",
      };
    }
    // An explicit workspace is never silently replaced with another tenant.
    return null;
  }

  // 4. Fall back to user's first workspace membership
  const memberships = await db
    .select({
      workspaceId: workspaceMembers.workspaceId,
      role: workspaceMembers.role,
    })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.userId, userId))
    .limit(1);

  if (memberships.length > 0) {
    return {
      userId,
      workspaceId: memberships[0].workspaceId,
      workspaceRole: memberships[0].role,
      authMethod: "cookie",
    };
  }

  // 5. No workspace membership — return null (user needs to create/join a workspace)
  return null;
}

export async function authenticateBearer(header: string): Promise<Extract<AuthContext, { authMethod: "api_key" }> | null> {
  const match = /^Bearer (oc_sk_[a-f0-9]{48})$/i.exec(header);
  if (!match) return null;
  const [key] = await db.select({
    keyId: apiKeys.id,
    userId: apiKeys.userId,
    workspaceId: apiKeys.workspaceId,
    workspaceRole: workspaceMembers.role,
    scopes: apiKeys.scopes,
  }).from(apiKeys).innerJoin(workspaceMembers, and(
    eq(workspaceMembers.userId, apiKeys.userId),
    eq(workspaceMembers.workspaceId, apiKeys.workspaceId),
  )).where(and(eq(apiKeys.keyHash, hashApiKey(match[1])), isNull(apiKeys.revokedAt),
    or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, new Date())),
  )).limit(1);
  if (!key) return null;
  // A valid credential with a prohibited legacy/invalid grant has no scopes.
  return { ...key, authMethod: "api_key", scopes: storedScopes(key.scopes) ?? [] };
}

/** Return a 401 JSON response */
export function unauthorized() {
  return NextResponse.json(
    { error: { code: "UNAUTHORIZED", message: "Authentication required" } },
    { status: 401 }
  );
}

/** Return a 404 JSON response */
export function notFound(message = "Not found") {
  return NextResponse.json(
    { error: { code: "NOT_FOUND", message } },
    { status: 404 }
  );
}

/** Return a 403 JSON response */
export function forbidden(message = "Insufficient permissions") {
  return NextResponse.json(
    { error: { code: "FORBIDDEN", message } },
    { status: 403 }
  );
}

/** Check if user is admin, return 403 response if not */
export function requireAdmin(ctx: AuthContext): NextResponse | null {
  if (ctx.workspaceRole !== "admin") {
    return forbidden("Admin access required");
  }
  return null;
}

/** Return a 400 JSON response */
export function badRequest(message: string) {
  return NextResponse.json(
    { error: { code: "BAD_REQUEST", message } },
    { status: 400 }
  );
}

/** Return a success JSON response */
export function success<T>(data: T, status = 200) {
  return NextResponse.json({ data }, { status });
}
