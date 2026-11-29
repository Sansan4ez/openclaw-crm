"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { useTranslations, useFormatter } from "next-intl";
import { differenceInCalendarDays, isThisWeek } from "date-fns";
import { Plus, Check, Circle, Calendar, Eye, EyeOff, ArrowUpDown, ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { deadlineForPicker } from "@/i18n/dashboard-formats";
import { parseCalendarDate } from "@/i18n/record-formats";
import { requireOk, uiErrorKey, type UiErrorKey } from "@/i18n/ui-request";
import { TaskDialog } from "./task-dialog";

interface Task {
  id: string;
  content: string;
  deadline: string | null;
  isCompleted: boolean;
  linkedRecords: { id: string; displayName: string; objectSlug: string }[];
  assignees: { id: string; name: string; email: string }[];
}

const groupLabels = {
  overdue: "tasks.overdue", today: "work.today", thisWeek: "work.thisWeek",
  nextWeek: "work.nextWeek", later: "tasks.later", noDate: "work.noDate", completed: "tasks.completed",
} as const;
type Group = keyof typeof groupLabels;

function getGroup(task: Task, now: Date): Group {
  if (task.isCompleted) return "completed";
  const date = deadlineForPicker(task.deadline);
  if (!date) return "noDate";
  const days = differenceInCalendarDays(date, now);
  if (days < 0) return "overdue";
  if (days === 0) return "today";
  if (isThisWeek(date, { weekStartsOn: 1 })) return "thisWeek";
  return days <= 14 ? "nextWeek" : "later";
}

const grid = "grid-cols-[minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_120px_150px_120px]";

export function TaskList() {
  const t = useTranslations();
  const format = useFormatter();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [showCompleted, setShowCompleted] = useState(false);
  const [error, setError] = useState<UiErrorKey<"loadTasks" | "saveTask"> | null>(null);
  const [updating, setUpdating] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string>();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [collapsed, setCollapsed] = useState<Set<Group>>(new Set());
  const initialData = useMemo(() => editingTask ? {
    ...editingTask,
    deadline: deadlineForPicker(editingTask.deadline),
    assigneeIds: editingTask.assignees.map((a) => a.id),
    recordIds: editingTask.linkedRecords.map((r) => r.id),
  } : undefined, [editingTask]);

  const fetchTasks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await requireOk(await fetch(`/api/v1/tasks?showCompleted=${showCompleted}&limit=200`));
      const { data } = await response.json();
      setTasks(data.tasks);
      setTotal(data.pagination.total);
    } catch (error) {
      setError(uiErrorKey(error, "loadTasks"));
    } finally {
      setLoading(false);
    }
  }, [showCompleted]);

  useEffect(() => { fetchTasks(); }, [fetchTasks]);
  useEffect(() => {
    fetch("/api/auth/get-session").then((r) => r.json()).then((data) => {
      if (data?.user) setCurrentUserId(data.user.id);
    }).catch(() => {});
  }, []);

  async function toggleComplete(task: Task) {
    setUpdating(true);
    setError(null);
    try {
      await requireOk(await fetch(`/api/v1/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isCompleted: !task.isCompleted }),
      }));
      setTasks((previous) => previous.map((item) => item.id === task.id ? { ...item, isCompleted: !task.isCompleted } : item));
    } catch (error) {
      setError(uiErrorKey(error, "saveTask"));
    } finally {
      setUpdating(false);
    }
  }

  function openDialog(task: Task | null) {
    setEditingTask(task);
    setDialogOpen(true);
  }

  function toggleGroup(group: Group) {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  }

  const groups = new Map<Group, Task[]>();
  const now = new Date();
  for (const task of tasks) {
    const group = getGroup(task, now);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(task);
  }
  const newTaskButton = (variant: "default" | "outline") => (
    <Button size="sm" variant={variant} onClick={() => openDialog(null)}>
      <Plus className="mr-1 h-4 w-4" />{t("tasks.new")}
    </Button>
  );

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold">{t("nav.tasks")}</h1>
          <span className="text-sm text-muted-foreground">{t("tasks.count", { count: total })}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs text-muted-foreground">
            <ArrowUpDown className="h-3 w-3" /><span>{t("tasks.dueDate")}</span>
          </div>
          <Button variant="ghost" size="sm" aria-pressed={showCompleted} onClick={() => setShowCompleted(!showCompleted)} className="text-xs gap-1">
            {showCompleted ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {t(showCompleted ? "tasks.hideCompleted" : "tasks.showCompleted")}
          </Button>
          {newTaskButton("default")}
        </div>
      </div>
      <div className={cn("hidden sm:grid gap-2 border-b border-border px-4 py-1.5 text-xs font-medium text-muted-foreground", grid)}>
        <span>{t("tasks.task")}</span><span>{t("tasks.dueDate")}</span><span>{t("tasks.record")}</span><span>{t("tasks.assignedTo")}</span>
      </div>
      {error && (
        <div className="mx-4 mt-2 rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-sm text-destructive">
          <p role="alert">{t(`work.errors.${error}`)}</p>
          <Button variant="ghost" size="sm" onClick={fetchTasks}>{t("common.retry")}</Button>
        </div>
      )}
      <div className="flex-1 overflow-auto">
        {loading && !tasks.length && <p role="status" className="text-muted-foreground text-center py-12">{t("common.loading")}</p>}
        {!loading && !error && !tasks.length && (
          <div className="text-center py-12 space-y-2">
            <p className="text-muted-foreground">{t("tasks.empty")}</p>
            <p className="text-sm text-muted-foreground">{t("tasks.emptyHint")}</p>
            {newTaskButton("outline")}
          </div>
        )}
        {(Object.keys(groupLabels) as Group[]).map((group) => {
          const groupTasks = groups.get(group);
          if (!groupTasks) return null;
          const isCollapsed = collapsed.has(group);
          return (
            <div key={group}>
              <button aria-expanded={!isCollapsed} onClick={() => toggleGroup(group)} className="flex w-full items-center gap-2 border-b border-border/50 bg-muted/20 px-4 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted/30">
                {isCollapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                <span className={cn(group === "overdue" && "text-destructive")}>{t(groupLabels[group])}</span>
                <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px]">{format.number(groupTasks.length)}</span>
              </button>
              {!isCollapsed && groupTasks.map((task) => (
                <TaskRow key={task.id} task={task} now={now} updating={updating} onToggle={() => toggleComplete(task)} onEdit={() => openDialog(task)} />
              ))}
            </div>
          );
        })}
      </div>
      <TaskDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        mode={editingTask ? "edit" : "create"}
        initialData={initialData}
        currentUserId={currentUserId}
        onSave={async (data) => {
          await requireOk(await fetch(editingTask ? `/api/v1/tasks/${editingTask.id}` : "/api/v1/tasks", {
            method: editingTask ? "PATCH" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
          }));
          fetchTasks();
        }}
        onDelete={editingTask ? async () => {
          await requireOk(await fetch(`/api/v1/tasks/${editingTask.id}`, { method: "DELETE" }));
          fetchTasks();
        } : undefined}
      />
    </div>
  );
}

function TaskRow({ task, now, updating, onToggle, onEdit }: {
  task: Task; now: Date; updating: boolean; onToggle: () => void; onEdit: () => void;
}) {
  const t = useTranslations("tasks");
  const format = useFormatter();
  const deadline = parseCalendarDate(task.deadline);
  const pickerDay = deadlineForPicker(task.deadline);
  const days = pickerDay ? differenceInCalendarDays(pickerDay, now) : 0;
  const label = !deadline ? null : days === -1 ? t("dueYesterday")
    : days < 0 ? t("overdueDays", { count: -days })
    : days === 0 ? t("dueToday")
    : days === 1 ? t("dueTomorrow")
    : t("dueOn", { date: format.dateTime(deadline, { month: "short", day: "numeric", timeZone: "UTC" }) });
  return (
    <div className={cn("grid gap-2 items-center border-b border-border/30 px-4 py-2 hover:bg-muted/20", grid)}>
      <div className="flex items-center gap-2.5 min-w-0">
        <button aria-label={t(task.isCompleted ? "reopen" : "complete")} disabled={updating} onClick={onToggle} className="shrink-0">
          {task.isCompleted ? <Check className="h-4 w-4 text-primary" /> : <Circle className="h-4 w-4 text-muted-foreground hover:text-primary" />}
        </button>
        <button aria-label={t("editLabel", { name: task.content })} onClick={onEdit} className={cn("min-w-0 text-left text-sm truncate hover:underline", task.isCompleted && "line-through text-muted-foreground")}>
          {task.content}
        </button>
      </div>
      <div>{label && (
        <span className={cn("text-xs flex items-center gap-1", task.isCompleted ? "text-muted-foreground" : days < 0 ? "text-destructive" : days <= 7 ? "text-orange-400" : "text-muted-foreground")}>
          <Calendar className="h-3 w-3 shrink-0" />{label}
        </span>
      )}</div>
      <div className="flex min-w-0 items-center gap-1">
        {task.linkedRecords.slice(0, 2).map((record) => (
          <Link key={record.id} href={`/objects/${record.objectSlug}/${record.id}`} className="text-xs text-primary hover:underline truncate">{record.displayName}</Link>
        ))}
        {task.linkedRecords.length > 2 && <span className="text-xs text-muted-foreground">{t("moreCount", { count: task.linkedRecords.length - 2 })}</span>}
      </div>
      <div className="flex items-center gap-1">
        {task.assignees.slice(0, 3).map((assignee) => (
          <span key={assignee.id} title={assignee.name || assignee.email} className="h-5 w-5 rounded-full bg-primary/20 flex items-center justify-center text-[10px] font-medium text-primary border border-background shrink-0">
            {(assignee.name || assignee.email).charAt(0).toUpperCase()}
          </span>
        ))}
        {task.assignees.length > 3 && <span className="text-xs text-muted-foreground">{t("moreCount", { count: task.assignees.length - 3 })}</span>}
      </div>
    </div>
  );
}
