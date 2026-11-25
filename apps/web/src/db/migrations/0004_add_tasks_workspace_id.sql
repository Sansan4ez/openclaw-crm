ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "workspace_id" text;
--> statement-breakpoint
-- Existing deployments may already have applied this schema outside Drizzle.
-- Never assign unclassified legacy tasks to an arbitrary tenant.
ALTER TABLE "tasks" ALTER COLUMN "workspace_id" SET NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "tasks" ADD CONSTRAINT "tasks_workspace_id_workspaces_id_fk"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tasks_workspace_id" ON "tasks" ("workspace_id");
