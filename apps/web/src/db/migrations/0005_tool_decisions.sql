CREATE TABLE "tool_decisions" (
  "message_id" text NOT NULL,
  "tool_call_id" text NOT NULL,
  "name" text NOT NULL,
  "args" jsonb NOT NULL,
  "approved" boolean,
  "result" jsonb,
  CONSTRAINT "tool_decisions_message_id_tool_call_id_pk" PRIMARY KEY ("message_id", "tool_call_id"),
  CONSTRAINT "tool_decisions_message_id_messages_id_fk"
    FOREIGN KEY ("message_id") REFERENCES "messages"("id") ON DELETE CASCADE
);
--> statement-breakpoint
UPDATE "messages"
SET "metadata" = jsonb_set("metadata", '{pendingToolCalls}', (
  SELECT jsonb_agg(CASE WHEN item->>'status' = 'pending' THEN jsonb_set(item, '{status}', '"expired"') ELSE item END ORDER BY ord)
  FROM jsonb_array_elements("metadata"->'pendingToolCalls') WITH ORDINALITY AS calls(item, ord)
))
WHERE "metadata" @> '{"pendingToolCalls":[{"status":"pending"}]}';
