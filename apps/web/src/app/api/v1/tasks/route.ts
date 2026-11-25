import { NextRequest, NextResponse } from "next/server";
import { taskCreateInput } from "@/lib/task-input";
import { getAuthContext, unauthorized, badRequest, notFound, success } from "@/lib/api-utils";
import { listTasks, createTask } from "@/services/tasks";

/** GET /api/v1/tasks — All tasks for current user in active workspace */
export async function GET(req: NextRequest) {
  try {
    const ctx = await getAuthContext(req);
    if (!ctx) return unauthorized();

    const { searchParams } = new URL(req.url);
    const showCompleted = searchParams.get("showCompleted") === "true";
    const limit = Math.min(Number(searchParams.get("limit") || 50), 200);
    const offset = Number(searchParams.get("offset") || 0);

    if (!Number.isInteger(limit) || limit < 1 || !Number.isInteger(offset) || offset < 0) return badRequest("Invalid pagination");
    const result = await listTasks(ctx, { showCompleted, limit, offset });

    return success({
      tasks: result.tasks,
      pagination: { limit, offset, total: result.total },
    });
  } catch (err) {
    console.error("GET /api/v1/tasks error:", err);
    return NextResponse.json(
      { error: { code: "INTERNAL_ERROR", message: "Failed to list tasks" } },
      { status: 500 }
    );
  }
}

/** POST /api/v1/tasks — Create task */
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req);
  if (!ctx) return unauthorized();

  const body = taskCreateInput.safeParse(await req.json().catch(() => null));
  if (!body.success) return badRequest("Invalid task data");
  try {
    const task = await createTask(ctx, body.data);
    return task ? success(task, 201) : notFound("Linked resource not found");
  } catch (err) {
    console.error("Failed to create task:", err);
    return NextResponse.json(
      { error: { code: "INTERNAL_ERROR", message: "Failed to create task" } },
      { status: 500 }
    );
  }
}
