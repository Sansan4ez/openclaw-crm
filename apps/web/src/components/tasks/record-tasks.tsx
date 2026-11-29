"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { useTranslations } from "next-intl";
import { deadlineForPicker, useDashboardFormats } from "@/i18n/dashboard-formats";
import { requireOk, uiErrorKey, type UiErrorKey } from "@/i18n/ui-request";
import { Button } from "@/components/ui/button";
import { Plus, Check, Circle, Calendar } from "lucide-react";
import { cn } from "@/lib/utils";
import { TaskDialog } from "./task-dialog";
import { differenceInCalendarDays } from "date-fns";

interface Task {
  id: string;
  content: string;
  deadline: string | null;
  isCompleted: boolean;
  completedAt: string | null;
  createdAt: string;
  linkedRecords: { id: string; displayName: string; objectSlug: string }[];
  assignees: { id: string; name: string; email: string }[];
}

interface RecordTasksProps {
  objectSlug: string;
  recordId: string;
  recordDisplayName?: string;
}

export function RecordTasks({
  objectSlug,
  recordId,
  recordDisplayName,
}: RecordTasksProps) {
  const t = useTranslations();
  const format = useDashboardFormats();
  const [loadError, setLoadError] = useState<UiErrorKey<"loadTasks"> | null>(null);
  const [actionError, setActionError] = useState<UiErrorKey<"saveTask"> | null>(null);
  const [pendingTask, setPendingTask] = useState<string | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [currentUserId, setCurrentUserId] = useState<string | undefined>();

  // Dialog state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<"create" | "edit">("create");
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const initialData = useMemo(() => editingTask ? {
    ...editingTask,
    deadline: deadlineForPicker(editingTask.deadline),
    assigneeIds: editingTask.assignees.map((a) => a.id),
    recordIds: editingTask.linkedRecords.map((r) => r.id),
  } : undefined, [editingTask]);

  const fetchTasks = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await requireOk(await fetch(`/api/v1/objects/${objectSlug}/records/${recordId}/tasks`));
      setTasks((await res.json()).data);
    } catch (error) {
      setLoadError(uiErrorKey(error, "loadTasks"));
    } finally {
      setLoading(false);
    }
  }, [objectSlug, recordId]);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks]);

  useEffect(() => {
    fetch("/api/auth/get-session")
      .then((r) => r.json())
      .then((data) => {
        if (data?.user) setCurrentUserId(data.user.id);
      })
      .catch(() => {});
  }, []);

  async function toggleComplete(taskId: string, isCompleted: boolean) {
    setActionError(null);
    setPendingTask(taskId);
    try {
      await requireOk(await fetch(`/api/v1/tasks/${taskId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isCompleted: !isCompleted }),
      }));
      setTasks((prev) => prev.map((task) => task.id === taskId ? { ...task, isCompleted: !isCompleted } : task));
    } catch (error) {
      setActionError(uiErrorKey(error, "saveTask"));
    } finally {
      setPendingTask(null);
    }
  }

  function openCreateDialog() {
    setDialogMode("create");
    setEditingTask(null);
    setDialogOpen(true);
  }

  function openEditDialog(task: Task) {
    setDialogMode("edit");
    setEditingTask(task);
    setDialogOpen(true);
  }

  async function handleSave(data: {
    content: string;
    deadline: string | null;
    recordIds: string[];
    assigneeIds: string[];
  }) {
    if (dialogMode === "create") {
      const res = await fetch("/api/v1/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      await requireOk(res);
    } else if (editingTask) {
      const res = await fetch(`/api/v1/tasks/${editingTask.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      await requireOk(res);
    }
    fetchTasks();
  }

  async function handleDelete() {
    if (!editingTask) return;
    await requireOk(await fetch(`/api/v1/tasks/${editingTask.id}`, { method: "DELETE" }));
    fetchTasks();
  }

  const openTasks = tasks.filter((t) => !t.isCompleted);
  const completedTasks = tasks.filter((t) => t.isCompleted);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">{t("nav.tasks")}</h3>
        <Button
          variant="ghost"
          size="sm"
          onClick={openCreateDialog}
          className="text-xs"
        >
          <Plus className="mr-1 h-3.5 w-3.5" />
          {t("tasks.new")}
        </Button>
      </div>

      {loadError && <p role="alert" className="text-sm text-destructive">{t(`work.errors.${loadError}`)}</p>}
      {actionError && <p role="alert" className="text-sm text-destructive">{t(`work.errors.${actionError}`)}</p>}
      {loading && tasks.length === 0 && (
        <p className="text-xs text-muted-foreground py-4 text-center">
          {t("common.loading")}
        </p>
      )}

      {!loading && !loadError && tasks.length === 0 && (
        <p className="text-xs text-muted-foreground py-4 text-center">
          {t("tasks.empty")}
        </p>
      )}

      <div className="space-y-1">
        {openTasks.map((task) => {
          const day = deadlineForPicker(task.deadline);
          const days = day ? differenceInCalendarDays(day, format.now) : 0;
          const label = !day ? null : days === 0 ? t("tasks.dueToday") : days === 1 ? t("tasks.dueTomorrow")
            : days < 0 ? t("tasks.overdueDays", { count: -days }) : t("tasks.dueOn", { date: format.deadline(task.deadline) });
          return (
            <div
              key={task.id}
              className="group flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted/30"
            >
              <button aria-label={t("tasks.complete")} disabled={pendingTask !== null} onClick={() => toggleComplete(task.id, task.isCompleted)} className="shrink-0">
                <Circle className="h-4 w-4 text-muted-foreground hover:text-primary transition-colors" />
              </button>
              <button aria-label={t("tasks.editLabel", { name: task.content })} onClick={() => openEditDialog(task)} className="text-left text-sm flex-1 truncate hover:underline">{task.content}</button>
              {label && (
                <span
                  className={cn(
                    "text-xs flex items-center gap-1 shrink-0",
                    days < 0 ? "text-destructive" : days <= 1 ? "text-orange-400" : "text-muted-foreground"
                  )}
                >
                  <Calendar className="h-3 w-3" />
                  {label}
                </span>
              )}
            </div>
          );
        })}
      </div>

      {completedTasks.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground pt-2">
            {t("tasks.completedCount", { count: completedTasks.length })}
          </p>
          {completedTasks.map((task) => (
            <div
              key={task.id}
              className="group flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted/30"
            >
              <button aria-label={t("tasks.reopen")} disabled={pendingTask !== null} onClick={() => toggleComplete(task.id, task.isCompleted)} className="shrink-0">
                <div className="h-4 w-4 rounded-full bg-primary flex items-center justify-center">
                  <Check className="h-2.5 w-2.5 text-primary-foreground" />
                </div>
              </button>
              <button aria-label={t("tasks.editLabel", { name: task.content })} onClick={() => openEditDialog(task)} className="text-left text-sm flex-1 truncate line-through text-muted-foreground">
                {task.content}
              </button>
            </div>
          ))}
        </div>
      )}

      <TaskDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        mode={dialogMode}
        currentUserId={currentUserId}
        defaultRecordId={recordId}
        defaultRecordName={recordDisplayName}
        defaultRecordSlug={objectSlug}
        initialData={initialData}
        onSave={handleSave}
        onDelete={dialogMode === "edit" ? handleDelete : undefined}
      />
    </div>
  );
}
