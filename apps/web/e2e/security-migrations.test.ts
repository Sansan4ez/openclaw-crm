import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const databaseUrl = process.env.SECURITY_TEST_DATABASE_URL;

test("legacy upgrade rejects unclassified tasks and expires pending calls", { skip: !databaseUrl }, async () => {
  const dbName = `security_migration_${randomUUID().replaceAll("-", "")}`;
  const server = postgres(databaseUrl!, { max: 1 });
  const legacy = await mkdtemp(join(tmpdir(), "crm-legacy-migrations-"));
  const folder = join(process.cwd(), "src/db/migrations");
  let client: ReturnType<typeof postgres> | undefined;
  let created = false;
  try {
    await server`create database ${server(dbName)}`;
    created = true;
    const url = new URL(databaseUrl!);
    url.pathname = `/${dbName}`;
    client = postgres(url.toString());
    const db = drizzle(client);
    const journal = JSON.parse(await readFile(join(folder, "meta/_journal.json"), "utf8"));
    const { mkdir, copyFile } = await import("node:fs/promises");
    await mkdir(join(legacy, "meta"));
    journal.entries = journal.entries.slice(0, 4);
    await writeFile(join(legacy, "meta/_journal.json"), JSON.stringify(journal));
    for (const { tag } of journal.entries) await copyFile(join(folder, `${tag}.sql`), join(legacy, `${tag}.sql`));
    await migrate(db, { migrationsFolder: legacy });
    await client`insert into workspaces (id, name, slug) values ('w', 'Example', 'example')`;
    await client`insert into users (id, name, email) values ('u', 'Example', 'migration@example.test')`;
    await client`insert into tasks (id, content, created_by) values ('t', 'Legacy', 'u')`;
    await client`insert into conversations (id, workspace_id, user_id) values ('c', 'w', 'u')`;
    await client`insert into messages (id, conversation_id, role, metadata) values ('m', 'c', 'assistant', ${JSON.stringify({ pendingToolCalls: [{ id: "call", status: "pending" }, { id: "done", status: "approved" }] })}::jsonb)`;
    await assert.rejects(migrate(db, { migrationsFolder: folder }), (error: unknown) => (error as { code?: string }).code === "23502");
    assert.deepEqual([...await client`select id from tasks`], [{ id: "t" }]);
    // Simulate an operator's verified backfill before retrying the migration.
    await client`alter table tasks add column workspace_id text`;
    await client`update tasks set workspace_id = 'w' where id = 't'`;
    await migrate(db, { migrationsFolder: folder });
    assert.deepEqual([...await client`select workspace_id from tasks where id = 't'`], [{ workspace_id: "w" }]);
    const [message] = await client`select metadata from messages where id = 'm'`;
    assert.deepEqual(message.metadata.pendingToolCalls, [{ id: "call", status: "expired" }, { id: "done", status: "approved" }]);
    assert.equal((await client`select * from tool_decisions`).length, 0);
  } finally {
    await client?.end();
    try {
      if (created) await server`drop database ${server(dbName)}`;
    } finally {
      await server.end();
      await rm(legacy, { recursive: true, force: true });
    }
  }
});
