import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";
import * as schema from "@/db/schema";
import { buildFilterSQL, buildSortExpressions } from "@/lib/query-builder";

const objectId = "fixture-object";
const targetObjectId = "fixture-target-object";
const workspaceId = "fixture-workspace";
const id = "00000000-0000-4000-8000-000000000001";
const target = "00000000-0000-4000-8000-000000000002";
const unavailable = "00000000-0000-4000-8000-000000000003";
const date = "2026-01-01 00:00:00";

// Script only the database results. Exercise real service code and Drizzle SQL,
// with no connection, URL, server, or schema changes outside this process.
function fixtureStore() {
  type Step = { sql: RegExp; rows?: unknown[][]; params?: unknown[]; fails?: Error; inTransaction?: boolean };
  const steps: Step[] = [];
  const events: string[] = [];
  function client(depth: number) {
    async function transact<T>(run: (sql: ReturnType<typeof client>) => Promise<T>): Promise<T> {
      events.push(depth ? "savepoint" : "begin");
      try {
        const value = await run(client(depth + 1));
        events.push(depth ? "release" : "commit");
        return value;
      } catch (err) {
        events.push(depth ? "rollback to savepoint" : "rollback");
        throw err;
      }
    }
    return {
      options: { parsers: {}, serializers: {} },
      begin: transact,
      savepoint: transact,
      unsafe(query: string, params: unknown[]) {
        const step = steps.shift();
        assert.ok(step, `Unexpected query: ${query}`);
        assert.match(query, step.sql);
        if (step.params) assert.deepEqual(params, step.params);
        assert.equal(depth > 0, step.inTransaction ?? true);
        if (step.fails) throw step.fails;
        return Object.assign(Promise.resolve([]), { values: async () => step.rows ?? [] });
      },
    };
  }
  const db = drizzle(client(0) as unknown as Sql, { schema });
  return {
    db, steps,
    check(...expected: string[]) {
      assert.equal(steps.length, 0);
      assert.deepEqual(events.splice(0), expected);
    },
  };
}

const attrRow = (slug: string, type: string, multiselect = false) =>
  [slug, objectId, slug, slug, type, {}, false, false, false, multiselect, 0, date];
const attrs = [attrRow("name", "text"), attrRow("link", "record_reference"), attrRow("links", "record_reference", true)];
const valueRow = (attributeId: string, ref: string | null, sortOrder: number) =>
  ["fixture-value", id, attributeId, null, null, null, null, null, null, ref, null, sortOrder, date, null];
const readAttrs = (inTransaction = true) => ({ sql: /from "attributes" where "attributes"\."object_id"/, rows: attrs, inTransaction });
const source = { sql: /from "objects" where "objects"\."id" = \$1 for share$/, rows: [[workspaceId]], params: [objectId] };
const targets = (ids: string[]) => ({
  sql: /from "records" inner join "objects" .*"records"\."id" in .*"objects"\."workspace_id" = .* for share$/,
  rows: ids.filter((id) => id === target).map((id) => [id]), params: [...ids, workspaceId],
});

test("shared record service enforces the reference invariant", async (t) => {
  const f = fixtureStore();
  t.mock.module(createRequire(import.meta.url).resolve("../src/db"), { namedExports: { db: f.db } });
  const { assertRecord, createRecord, getRecord, getForwardReferences, getRelatedRecords, updateRecord, InvalidRecordReferenceError } = await import("@/services/records");

  await t.test("create and update reject an unavailable reference before any mutation", async () => {
    f.steps.push(readAttrs(), source, targets([target, unavailable]));
    await assert.rejects(createRecord(objectId, { name: "Fixture", links: [target, unavailable] }, null), InvalidRecordReferenceError);
    f.check("begin", "rollback");

    f.steps.push({ sql: /from "records" where .*"records"\."object_id"/, rows: [[id]] }, readAttrs(), source, targets([unavailable]));
    await assert.rejects(updateRecord(objectId, id, { name: "Renamed", link: unavailable }, null), InvalidRecordReferenceError);
    f.check("begin", "rollback");

    f.steps.push(readAttrs());
    await assert.rejects(createRecord(objectId, { links: [target, null] }, null), InvalidRecordReferenceError);
    f.check("begin", "rollback");
  });

  await t.test("assert validates the effective values in the lookup transaction", async () => {
    f.steps.push(readAttrs(), {
      sql: /from "record_values" inner join "records" .*"records"\."object_id"/,
      params: [objectId, "name", "Fixture", 1],
    }, readAttrs(), source, targets([unavailable]));
    await assert.rejects(assertRecord(objectId, "name", "Fixture", { link: unavailable }, null), InvalidRecordReferenceError);
    f.check("begin", "rollback");
  });

  const hydrate = (values: unknown[][], inTransaction = true) => [
    readAttrs(inTransaction),
    { sql: /from "records" where .*"records"\."object_id"/, rows: [[id, objectId, date, null, date, 0]], inTransaction },
    { sql: /from "record_values" where "record_values"\."record_id"/, rows: values, inTransaction },
    { sql: /from "objects" where "objects"\."id"/, rows: [[workspaceId]], inTransaction },
    { sql: /from "records" inner join "objects" .*"objects"\."workspace_id"/, rows: [[target, targetObjectId, "targets", "Target"]], inTransaction },
    { sql: /from "attributes" where "attributes"\."object_id" in/, rows: [["target-name", targetObjectId, "name", "text"]], inTransaction },
    { sql: /from "record_values" where .*"record_values"\."attribute_id" in/, rows: [[target, "target-name", "Local fixture", null]], inTransaction },
  ];
  const resolved = { id: target, displayName: "Local fixture", objectSlug: "targets" };

  await t.test("same-workspace references are written and hydrated via a supplied transaction", async () => {
    f.steps.push(readAttrs(), source, targets([target]), { sql: /^insert into "records"/ },
      { sql: /^insert into "record_values"/ }, ...hydrate([valueRow("link", target, 0)]));
    const record = await f.db.transaction((tx) => createRecord(objectId, { link: target }, null, tx));
    assert.deepEqual(record?.values, { link: resolved });
    f.check("begin", "savepoint", "release", "commit");
  });

  await t.test("a persistence failure rolls back both create and replacement writes", async () => {
    const failure = new Error("fixture persistence failure");
    f.steps.push(readAttrs(), source, targets([target]), { sql: /^insert into "records"/ },
      { sql: /^insert into "record_values"/, fails: failure });
    const sameFailure = (err: unknown) => err === failure;
    await assert.rejects(createRecord(objectId, { link: target }, null), sameFailure);
    f.check("begin", "rollback");

    f.steps.push({ sql: /from "records" where .*"records"\."object_id"/, rows: [[id]] },
      readAttrs(), source, targets([target]), { sql: /^update "records" .* returning "id"/, rows: [[id]] },
      { sql: /^delete from "record_values"/, params: [id, "link"] },
      { sql: /^insert into "record_values"/, fails: failure });
    await assert.rejects(updateRecord(objectId, id, { link: target }, null), sameFailure);
    f.check("begin", "rollback");
  });

  await t.test("ordinary reads omit unavailable references and retain valid multiselect items", async () => {
    f.steps.push(...hydrate([
      valueRow("link", unavailable, 0), valueRow("links", unavailable, 0),
      valueRow("links", target, 1), valueRow("links", null, 2),
    ], false));
    const record = await getRecord(objectId, id);
    assert.deepEqual(record?.values, { links: [resolved] });
    f.check();
  });

  await t.test("related reads never fall back to a placeholder for an unresolved target", async () => {
    const scope = /from "record_values" where .*"record_values"\."record_id" .*"objects"\."workspace_id"/;
    const lookup = { sql: /from "records" inner join "objects" .*"objects"\."workspace_id"/, inTransaction: false };
    // The display-name query may see a target disappear after the initial scoped lookup.
    f.steps.push({ sql: scope, rows: [["link", target]], inTransaction: false }, lookup,
      { sql: /from "attributes" where "attributes"\."id" in/, inTransaction: false });
    assert.deepEqual(await getForwardReferences(id, workspaceId), []);
    f.check();

    f.steps.push({ sql: scope, rows: [[target, "link"]], inTransaction: false },
      { sql: /from "records" where "records"\."id" in/, rows: [[target, targetObjectId, date]], inTransaction: false }, lookup);
    assert.deepEqual(await getRelatedRecords(id, workspaceId), []);
    f.check();
  });
});

test("reference filters and sorts require target visibility", () => {
  const attrs = new Map([["link", { id: "link", slug: "link", type: "record_reference" as const }]]);
  const dialect = new PgDialect();
  const visibility = /target\.id = rv\.referenced_record_id\s+AND target_object\.workspace_id = \(SELECT workspace_id FROM objects WHERE id = records\.object_id\)/;
  for (const operator of ["is_empty", "is_not_empty", "equals"] as const) {
    const where = buildFilterSQL({ operator: "and", conditions: [{ attribute: "link", operator, value: target }] }, attrs);
    assert.ok(where);
    const { sql } = dialect.sqlToQuery(where);
    assert.match(sql, visibility);
    if (operator === "is_empty") assert.match(sql, /^NOT EXISTS/);
  }
  const [order] = buildSortExpressions([{ attribute: "link", direction: "asc" }], attrs);
  assert.match(dialect.sqlToQuery(order).sql, visibility);
});
