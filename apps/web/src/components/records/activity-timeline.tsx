"use client";

import { useTranslations } from "next-intl";
import { useDashboardFormats } from "@/i18n/dashboard-formats";
import { StickyNote, CheckSquare, UserPlus, Clock } from "lucide-react";

interface ActivityItem {
  id: string;
  type: string;
  noteTitle?: string;
  hasNoteContent?: boolean;
  isCompleted?: boolean;
  deadline?: string | null;
  title: string;
  description?: string;
  createdAt: string;
  createdBy?: string;
}

interface ActivityTimelineProps {
  activities: ActivityItem[];
}

export function ActivityTimeline({ activities }: ActivityTimelineProps) {
  const t = useTranslations();
  const format = useDashboardFormats();
  if (activities.length === 0) {
    return (
      <div className="px-3 py-4 text-sm text-muted-foreground">
        {t("recordDetail.emptyActivity")}
      </div>
    );
  }

  return (
    <div className="relative space-y-0">
      {/* Vertical line */}
      <div className="absolute left-[19px] top-3 bottom-3 w-px bg-border" />

      {activities.map((activity) => {
        let { title, description } = activity;
        if (activity.type === "created") {
          title = t("recordDetail.recordCreated");
        } else if (activity.type === "note" && typeof activity.noteTitle === "string" && typeof activity.hasNoteContent === "boolean") {
          title = activity.noteTitle || t("notes.titlePlaceholder");
          description = activity.hasNoteContent ? t("recordDetail.noteAdded") : undefined;
        } else if (activity.type === "task" && typeof activity.isCompleted === "boolean" && activity.deadline !== undefined) {
          description = activity.isCompleted ? t("tasks.completed") : activity.deadline ? t("tasks.dueOn", { date: format.deadline(activity.deadline) }) : undefined;
        }
        return (
          <div key={activity.id} className="relative flex gap-3 px-3 py-2">
            <div className="relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border bg-background">
              <ActivityIcon type={activity.type} />
            </div>
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="text-sm">{title}</p>
              {description && (
                <p className="mt-0.5 text-xs text-muted-foreground line-clamp-2">
                  {description}
                </p>
              )}
              <time dateTime={activity.createdAt} className="mt-0.5 text-xs text-muted-foreground">
                {format.relative(activity.createdAt)}
              </time>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ActivityIcon({ type }: { type: ActivityItem["type"] }) {
  switch (type) {
    case "created":
      return <UserPlus className="h-3 w-3 text-green-500" />;
    case "note":
      return <StickyNote className="h-3 w-3 text-blue-500" />;
    case "task":
      return <CheckSquare className="h-3 w-3 text-purple-500" />;
    default:
      return <Clock className="h-3 w-3 text-muted-foreground" />;
  }
}
