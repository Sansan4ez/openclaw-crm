import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { NextRequest } from "next/server";
import { allowsScope, declaredRoutePolicy } from "@/lib/api-policy";
import type { AuthContext } from "@/lib/api-utils";

const resolve = createRequire(import.meta.url).resolve;

test("record query authorizes upsert before dispatching a write", async (t) => {
  const workspace = { workspaceId: "fixture-workspace", userId: "fixture-user", workspaceRole: "member" } as const;
  const reader: AuthContext = { ...workspace, authMethod: "api_key", keyId: "fixture-key", scopes: ["crm:read"] };
  const writer: AuthContext = { ...reader, scopes: ["crm:read", "crm:write"] };
  const cookie: AuthContext = { ...workspace, authMethod: "cookie" };
  const noGrants: AuthContext = { ...reader, scopes: [] };
  const queryPolicy = declaredRoutePolicy("/objects/:slug/records/query", "POST");
  let context: AuthContext = reader;
  const listRecords = t.mock.fn(async () => ({ records: [], total: 0 }));
  class InvalidRecordReferenceError extends Error {}
  let rejectReference = false;
  const assertRecord = t.mock.fn(async () => {
    if (rejectReference) throw new InvalidRecordReferenceError("Invalid record reference");
    return { id: "fixture-record" };
  });

  t.mock.module(resolve("../src/lib/api-utils"), {
    namedExports: {
      getAuthContext: async () => (allowsScope(context, queryPolicy) ? context : null),
      unauthorized: () => new Response(null, { status: 401 }),
      notFound: () => new Response(null, { status: 404 }),
      forbidden: () => new Response(null, { status: 403 }),
      badRequest: () => new Response(null, { status: 400 }),
      success: (data: unknown, status = 200) => Response.json({ data }, { status }),
    },
  });
  t.mock.module(resolve("../src/services/objects"), {
    namedExports: { getObjectBySlug: async () => ({ id: "fixture-object" }) },
  });
  t.mock.module(resolve("../src/services/records"), {
    namedExports: { assertRecord, listRecords, InvalidRecordReferenceError },
  });

  const { POST } = await import("../src/app/api/v1/objects/[slug]/records/query/route");
  const invoke = (body: unknown) => POST(
    { json: async () => body } as NextRequest,
    { params: Promise.resolve({ slug: "fixture" }) },
  );
  const upsert = { mode: "assert", matchAttribute: "name", matchValue: "Fixture", values: { name: "Fixture" } };

  assert.equal((await invoke({})).status, 200);
  assert.equal(listRecords.mock.callCount(), 1);
  assert.equal((await invoke(upsert)).status, 403);
  assert.equal(assertRecord.mock.callCount(), 0);
  assert.equal(listRecords.mock.callCount(), 1);

  context = noGrants;
  assert.equal((await invoke(upsert)).status, 401);
  assert.equal(assertRecord.mock.callCount(), 0);

  context = writer;
  assert.equal((await invoke(upsert)).status, 200);
  assert.equal(assertRecord.mock.callCount(), 1);

  context = cookie;
  assert.equal((await invoke(upsert)).status, 200);
  assert.equal(assertRecord.mock.callCount(), 2);
  assert.equal(listRecords.mock.callCount(), 1);

  rejectReference = true;
  assert.equal((await invoke(upsert)).status, 400);
});
