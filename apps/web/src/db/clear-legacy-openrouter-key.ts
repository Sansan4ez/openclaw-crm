import { db } from "@/db";
import { clearLegacyAIKey } from "@/services/ai-settings";

async function main() {
  const [workspaceId, confirm] = process.argv.slice(2);
  if (!workspaceId || confirm !== "--confirm-rotated") {
    console.error("Usage: clear-legacy-openrouter-key.ts WORKSPACE_ID --confirm-rotated");
    process.exitCode = 1;
    return;
  }
  const removed = await clearLegacyAIKey(workspaceId);
  console.log(removed ? "Legacy key removed." : "No change: rotated key not provisioned or no legacy key found.");
}

main().catch(() => {
  console.error("Legacy key cleanup failed; check database connectivity and permissions.");
  process.exitCode = 1;
}).finally(() => db.$client.end());
