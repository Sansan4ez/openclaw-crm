"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { differenceInCalendarDays } from "date-fns";
import { deadlineForPicker, useDashboardFormats } from "@/i18n/dashboard-formats";
import { requireOk, uiErrorKey, type UiErrorKey } from "@/i18n/ui-request";
import { useSession } from "@/lib/auth-client";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  Check,
  Circle,
  Calendar,
  StickyNote,
  CheckSquare,
  ArrowRight,
  Users,
  Building2,
  Handshake,
  Plus,
  Search,
  FileText,
  ListTodo,
  Bot,
  UserPlus,
  Sparkles,
  X,
} from "lucide-react";

interface Task {
  id: string;
  content: string;
  deadline: string | null;
  isCompleted: boolean;
  linkedRecords: { id: string; displayName: string; objectSlug: string }[];
}

interface Note {
  id: string;
  title: string;
  content?: string;
  recordId: string;
  recordDisplayName?: string;
  objectSlug?: string;
  updatedAt: string;
}

interface RecentRecord {
  recordId: string;
  displayName: string;
  objectSlug: string;
  objectName: string;
  objectIcon: string;
}

type Widget = "tasks" | "notes" | "records" | "people" | "companies" | "deals";
type WidgetError = UiErrorKey<"loadTasks" | "loadNotes" | "loadRecords" | "loadOverview">;
type Totals = { pagination?: { total?: number } };
type WidgetData = {
  tasks: Totals & { tasks: Task[] };
  notes: { notes: Note[] };
  records: RecentRecord[] | { records: RecentRecord[] };
} & Record<"people" | "companies" | "deals", Totals>;

function deadlineOffset(value: string | null, now: Date) {
  const date = deadlineForPicker(value);
  return date ? differenceInCalendarDays(date, now) : null;
}

const OBJECT_ICONS: Record<string, React.ReactNode> = {
  people: <Users className="h-4 w-4" />,
  companies: <Building2 className="h-4 w-4" />,
  deals: <Handshake className="h-4 w-4" />,
};

// Onboarding steps
const ONBOARDING_STEPS = [
  {
    id: "add-contact",
    icon: UserPlus,
    href: "/objects/people",
    color: "text-emerald-500",
  },
  {
    id: "track-deal",
    icon: Handshake,
    href: "/objects/deals",
    color: "text-amber-500",
  },
  {
    id: "try-ai",
    icon: Bot,
    href: "/chat",
    color: "text-violet-500",
  },
  {
    id: "invite-team",
    icon: Users,
    href: "/settings/members",
    color: "text-blue-500",
  },
];

export default function HomePage() {
  const t = useTranslations();
  const format = useDashboardFormats();
  const { data: session } = useSession();
  const router = useRouter();

  const [errors, setErrors] = useState<Partial<Record<Widget, WidgetError>>>({});
  const [taskError, setTaskError] = useState<UiErrorKey<"saveTask"> | null>(null);
  const [updatingTask, setUpdatingTask] = useState(false);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [recentRecords, setRecentRecords] = useState<RecentRecord[]>([]);
  const [stats, setStats] = useState({
    tasks: 0,
    people: 0,
    companies: 0,
    deals: 0,
  });
  const [loading, setLoading] = useState(true);
  const [dismissedSteps, setDismissedSteps] = useState<string[]>([]);
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);

  // Load dismissed onboarding steps from localStorage
  useEffect(() => {
    try {
      const dismissed = localStorage.getItem("openclaw-onboarding-dismissed");
      if (dismissed) setDismissedSteps(JSON.parse(dismissed));
      const fullyDismissed = localStorage.getItem("openclaw-onboarding-hidden");
      if (fullyDismissed === "true") setOnboardingDismissed(true);
    } catch {}
  }, []);

  useEffect(() => {
    let active = true;
    async function load<K extends Widget>(path: string, widget: K, fallback: WidgetError, apply: (data: WidgetData[K]) => void) {
      try {
        const response = await requireOk(await fetch(path));
        const { data } = await response.json();
        if (active) apply(data);
      } catch (error) {
        if (active) setErrors((previous) => ({ ...previous, [widget]: uiErrorKey(error, fallback) }));
      }
    }
    Promise.all([
      load("/api/v1/tasks?limit=10", "tasks", "loadTasks", (data) => {
        setTasks(data.tasks);
        setStats((s) => ({ ...s, tasks: data.pagination?.total ?? data.tasks.length }));
      }),
      load("/api/v1/notes?limit=5", "notes", "loadNotes", (data) => setNotes(data.notes)),
      load("/api/v1/records/browse?limit=5", "records", "loadRecords", (data) => setRecentRecords(Array.isArray(data) ? data : data?.records ?? [])),
      ...(["people", "companies", "deals"] as const).map((key) =>
        load(`/api/v1/objects/${key}/records?limit=1`, key, "loadOverview", (data) =>
          setStats((s) => ({ ...s, [key]: data.pagination?.total ?? 0 }))),
      ),
    ]).then(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function toggleTask(taskId: string, isCompleted: boolean) {
    setUpdatingTask(true);
    setTaskError(null);
    try {
      await requireOk(await fetch(`/api/v1/tasks/${taskId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isCompleted: !isCompleted }),
      }));
      setTasks((prev) => prev.map((task) => task.id === taskId ? { ...task, isCompleted: !isCompleted } : task));
    } catch (error) {
      setTaskError(uiErrorKey(error, "saveTask"));
    } finally {
      setUpdatingTask(false);
    }
  }

  function openCommandPalette() {
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true })
    );
  }

  function dismissStep(stepId: string) {
    const updated = [...dismissedSteps, stepId];
    setDismissedSteps(updated);
    try { localStorage.setItem("openclaw-onboarding-dismissed", JSON.stringify(updated)); } catch {}
  }

  function dismissOnboarding() {
    setOnboardingDismissed(true);
    try { localStorage.setItem("openclaw-onboarding-hidden", "true"); } catch {}
  }

  const firstName = session?.user?.name?.split(" ")[0] ?? "";
  const period = format.hour < 12 ? "morning" : format.hour < 18 ? "afternoon" : "evening";
  const todayDate = format.date(format.now, { dateStyle: "full" });
  const overviewError = errors.people ?? errors.companies ?? errors.deals;
  const isNewUser = !loading && !overviewError && stats.people + stats.companies + stats.deals === 0;
  const hasData = !loading && stats.people + stats.companies + stats.deals > 0;

  // Contextual nudge for greeting
  const overdueTasks = tasks.filter((task) => !task.isCompleted && (deadlineOffset(task.deadline, format.now) ?? 0) < 0);
  const todayTasks = tasks.filter((task) => !task.isCompleted && deadlineOffset(task.deadline, format.now) === 0);

  let nudge = "";
  if (hasData && !errors.tasks) {
    if (overdueTasks.length > 0) nudge = t("home.overdue", { count: overdueTasks.length });
    else if (todayTasks.length > 0) nudge = t("home.dueToday", { count: todayTasks.length });
    else if (stats.tasks > 0) nudge = t("home.openNudge", { count: stats.tasks });
    else nudge = t("home.allGood");
  }

  // Onboarding steps that haven't been dismissed
  const visibleSteps = ONBOARDING_STEPS.filter((s) => !dismissedSteps.includes(s.id));
  const showOnboarding = isNewUser && !onboardingDismissed && visibleSteps.length > 0;

  return (
    <div className="p-6 max-w-5xl space-y-8">
      {/* ── Greeting ─────────────────────────────────── */}
      <div>
        <h1 className="text-2xl font-semibold">
          {t("home.greeting", { period, named: firstName ? "yes" : "no", name: firstName })}
        </h1>
        {todayDate && (
          <p className="text-sm text-muted-foreground mt-1">
            {todayDate}
            {nudge && <span className="ml-2">·</span>}
            {nudge && <span className="ml-2">{nudge}</span>}
          </p>
        )}
      </div>

      {overviewError && <p role="alert" className="text-sm text-destructive">{t(`work.errors.${overviewError}`)}</p>}

      {/* ── Onboarding (new users only) ──────────────── */}
      {showOnboarding && (
        <Card className="border-primary/20 bg-primary/[0.02]">
          <div className="flex items-center justify-between px-5 py-3 border-b border-border">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-medium">{t("home.getStarted")}</h2>
            </div>
            <button
              aria-label={t("home.dismissOnboarding")}
              title={t("home.dismissOnboarding")}
              onClick={dismissOnboarding}
              className="text-muted-foreground hover:text-foreground transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid gap-1 p-2 sm:grid-cols-2">
            {visibleSteps.map((step) => (
              <div
                key={step.id}
                className="group relative flex items-start gap-3 rounded-lg p-3 hover:bg-muted/50 transition-colors"
              >
                <div className={cn("mt-0.5 shrink-0", step.color)}>
                  <step.icon className="h-5 w-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <Link href={step.href} className="text-sm font-medium hover:underline">
                    {t(`home.onboarding.${step.id}.title`)}
                  </Link>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {t(`home.onboarding.${step.id}.description`)}
                  </p>
                </div>
                <button
                  onClick={(e) => { e.stopPropagation(); dismissStep(step.id); }}
                  className="shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity text-muted-foreground hover:text-foreground mt-0.5"
                  aria-label={t("home.dismissStep", { title: t(`home.onboarding.${step.id}.title`) })}
                  title={t("home.dismissStep", { title: t(`home.onboarding.${step.id}.title`) })}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* ── Stats Cards ──────────────────────────────── */}
      {hasData && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Link href="/tasks">
            <Card className="hover:shadow-md transition-shadow cursor-pointer border-blue-200/50 bg-blue-50/30 dark:border-blue-900/50 dark:bg-blue-950/20">
              <CardContent className="p-4 flex items-center gap-3">
                <div className="rounded-lg bg-blue-100 dark:bg-blue-900/50 p-2">
                  <ListTodo className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{errors.tasks ? "—" : format.number(stats.tasks)}</p>
                  <p className="text-xs text-muted-foreground">
                    {t("home.taskCount", { count: stats.tasks })}
                  </p>
                </div>
              </CardContent>
            </Card>
          </Link>

          <Link href="/objects/people">
            <Card className="hover:shadow-md transition-shadow cursor-pointer border-emerald-200/50 bg-emerald-50/30 dark:border-emerald-900/50 dark:bg-emerald-950/20">
              <CardContent className="p-4 flex items-center gap-3">
                <div className="rounded-lg bg-emerald-100 dark:bg-emerald-900/50 p-2">
                  <Users className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{errors.people ? "—" : format.number(stats.people)}</p>
                  <p className="text-xs text-muted-foreground">
                    {t("home.peopleCount", { count: stats.people })}
                  </p>
                </div>
              </CardContent>
            </Card>
          </Link>

          <Link href="/objects/companies">
            <Card className="hover:shadow-md transition-shadow cursor-pointer border-violet-200/50 bg-violet-50/30 dark:border-violet-900/50 dark:bg-violet-950/20">
              <CardContent className="p-4 flex items-center gap-3">
                <div className="rounded-lg bg-violet-100 dark:bg-violet-900/50 p-2">
                  <Building2 className="h-5 w-5 text-violet-600 dark:text-violet-400" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{errors.companies ? "—" : format.number(stats.companies)}</p>
                  <p className="text-xs text-muted-foreground">
                    {t("home.companyCount", { count: stats.companies })}
                  </p>
                </div>
              </CardContent>
            </Card>
          </Link>

          <Link href="/objects/deals">
            <Card className="hover:shadow-md transition-shadow cursor-pointer border-amber-200/50 bg-amber-50/30 dark:border-amber-900/50 dark:bg-amber-950/20">
              <CardContent className="p-4 flex items-center gap-3">
                <div className="rounded-lg bg-amber-100 dark:bg-amber-900/50 p-2">
                  <Handshake className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{errors.deals ? "—" : format.number(stats.deals)}</p>
                  <p className="text-xs text-muted-foreground">
                    {t("home.dealCount", { count: stats.deals })}
                  </p>
                </div>
              </CardContent>
            </Card>
          </Link>
        </div>
      )}

      {/* ── Quick Actions ────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          onClick={() => router.push("/objects/people")}
          className="flex items-center gap-3 rounded-lg border border-border p-3 text-left hover:bg-muted/50 transition-colors"
        >
          <div className="rounded-lg bg-emerald-100 dark:bg-emerald-900/50 p-2 shrink-0">
            <UserPlus className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div>
            <p className="text-sm font-medium">{t("home.addContact")}</p>
            <p className="text-xs text-muted-foreground">{t("home.contactDescription")}</p>
          </div>
        </button>

        <button
          onClick={() => router.push("/objects/companies")}
          className="flex items-center gap-3 rounded-lg border border-border p-3 text-left hover:bg-muted/50 transition-colors"
        >
          <div className="rounded-lg bg-violet-100 dark:bg-violet-900/50 p-2 shrink-0">
            <Building2 className="h-4 w-4 text-violet-600 dark:text-violet-400" />
          </div>
          <div>
            <p className="text-sm font-medium">{t("home.addCompany")}</p>
            <p className="text-xs text-muted-foreground">{t("home.companyDescription")}</p>
          </div>
        </button>

        <button
          onClick={() => router.push("/objects/deals")}
          className="flex items-center gap-3 rounded-lg border border-border p-3 text-left hover:bg-muted/50 transition-colors"
        >
          <div className="rounded-lg bg-amber-100 dark:bg-amber-900/50 p-2 shrink-0">
            <Plus className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div>
            <p className="text-sm font-medium">{t("home.onboarding.track-deal.title")}</p>
            <p className="text-xs text-muted-foreground">{t("home.dealDescription")}</p>
          </div>
        </button>

        <button
          onClick={openCommandPalette}
          className="flex items-center gap-3 rounded-lg border border-border p-3 text-left hover:bg-muted/50 transition-colors"
        >
          <div className="rounded-lg bg-muted p-2 shrink-0">
            <Search className="h-4 w-4 text-muted-foreground" />
          </div>
          <div>
            <p className="text-sm font-medium">{t("home.search")}</p>
            <p className="text-xs text-muted-foreground">Ctrl+K</p>
          </div>
        </button>
      </div>

      {/* ── Tasks + Notes Widgets ────────────────────── */}
      <div className="grid gap-6 md:grid-cols-2">
        {/* Tasks widget */}
        <Card>
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <div className="flex items-center gap-2">
              <CheckSquare className="h-4 w-4 text-blue-500" />
              <h2 className="text-sm font-medium">{t("home.myTasks")}</h2>
            </div>
            <Link
              href="/tasks"
              className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
            >
              {t("work.viewAll")}
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>

          <div className="divide-y divide-border/50">
            {(errors.tasks || taskError) && <p role="alert" className="p-4 text-sm text-destructive">{t(`work.errors.${errors.tasks ?? taskError}`)}</p>}
            {loading && tasks.length === 0 && (
              <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
                <CheckSquare className="h-8 w-8 mb-2 opacity-30" />
                <p role="status" className="text-xs">{t("common.loading")}</p>
              </div>
            )}
            {!loading && !errors.tasks && tasks.length === 0 && (
              <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
                <CheckSquare className="h-8 w-8 mb-2 opacity-30" />
                <p className="text-xs">{t("tasks.empty")}</p>
                <p className="text-xs mt-1 text-center px-2">
                  {t.rich("home.createTaskHint", {
                    contact: (text) => <Link href="/objects/people" className="text-primary hover:underline">{text}</Link>,
                    deal: (text) => <Link href="/objects/deals" className="text-primary hover:underline">{text}</Link>,
                  })}
                </p>
              </div>
            )}
            {tasks.map((task) => {
              const isOverdue = !task.isCompleted && (deadlineOffset(task.deadline, format.now) ?? 0) < 0;

              return (
                <div
                  key={task.id}
                  className="flex items-start gap-2 px-4 py-2.5 hover:bg-muted/40 transition-colors"
                >
                  <button
                    aria-label={t(task.isCompleted ? "tasks.reopen" : "tasks.complete")}
                    disabled={updatingTask}
                    onClick={() => toggleTask(task.id, task.isCompleted)}
                    className="shrink-0 mt-0.5"
                  >
                    {task.isCompleted ? (
                      <Check className="h-4 w-4 text-primary" />
                    ) : (
                      <Circle className="h-4 w-4 text-muted-foreground hover:text-primary transition-colors" />
                    )}
                  </button>
                  <div className="flex-1 min-w-0">
                    <span
                      className={cn(
                        "text-sm block truncate",
                        task.isCompleted && "line-through text-muted-foreground"
                      )}
                    >
                      {task.content}
                    </span>
                    {task.linkedRecords?.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {task.linkedRecords.map((rec) => (
                          <Link
                            key={rec.id}
                            href={`/objects/${rec.objectSlug}/${rec.id}`}
                            className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground hover:text-foreground transition-colors"
                          >
                            {OBJECT_ICONS[rec.objectSlug] ?? <FileText className="h-3 w-3" />}
                            {rec.displayName}
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                  {task.deadline && (
                    <span
                      className={cn(
                        "text-xs flex items-center gap-1 shrink-0 mt-0.5",
                        isOverdue
                          ? "text-destructive"
                          : "text-muted-foreground"
                      )}
                    >
                      <Calendar className="h-3 w-3" />
                      {format.deadline(task.deadline)}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </Card>

        {/* Recent notes widget */}
        <Card>
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <div className="flex items-center gap-2">
              <StickyNote className="h-4 w-4 text-amber-500" />
              <h2 className="text-sm font-medium">{t("home.recentNotes")}</h2>
            </div>
            <Link
              href="/notes"
              className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
            >
              {t("work.viewAll")}
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>

          <div className="divide-y divide-border/50">
            {errors.notes && <p role="alert" className="p-4 text-sm text-destructive">{t(`work.errors.${errors.notes}`)}</p>}
            {loading && notes.length === 0 && (
              <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
                <StickyNote className="h-8 w-8 mb-2 opacity-30" />
                <p role="status" className="text-xs">{t("common.loading")}</p>
              </div>
            )}
            {!loading && !errors.notes && notes.length === 0 && (
              <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
                <StickyNote className="h-8 w-8 mb-2 opacity-30" />
                <p className="text-xs">{t("notes.empty")}</p>
                <p className="text-xs mt-1 text-center px-2">
                  {t.rich("home.createNoteHint", {
                    contact: (text) => <Link href="/objects/people" className="text-primary hover:underline">{text}</Link>,
                  })}
                </p>
              </div>
            )}
            {notes.map((note) => (
              <Link
                key={note.id}
                href={`/objects/${note.objectSlug}/${note.recordId}`}
                className="block px-4 py-3 hover:bg-muted/40 transition-colors"
              >
                <p className="text-sm font-medium truncate">
                  {note.title || t("work.untitled")}
                </p>
                {note.content && typeof note.content === "string" && (
                  <p className="text-xs text-muted-foreground mt-0.5 truncate max-w-xs">
                    {note.content.replace(/<[^>]*>/g, "").slice(0, 80)}
                  </p>
                )}
                <p className="mt-1 text-xs text-muted-foreground">
                  {note.recordDisplayName} · {format.relative(note.updatedAt)}
                </p>
              </Link>
            ))}
          </div>
        </Card>
      </div>

      {/* ── Recent Records ───────────────────────────── */}
      <div>
        <h2 className="text-sm font-medium text-muted-foreground mb-3">{t("home.recentRecords")}</h2>
        <Card>
          {loading && !recentRecords.length && <p role="status" className="p-4 text-sm text-muted-foreground">{t("common.loading")}</p>}
          {errors.records && <p role="alert" className="p-4 text-sm text-destructive">{t(`work.errors.${errors.records}`)}</p>}
          {!loading && !errors.records && recentRecords.length === 0 && <p className="p-4 text-sm text-muted-foreground">{t("records.emptyTable")}</p>}
          <div className="divide-y divide-border/50">
            {recentRecords.map((rec) => (
              <Link
                key={rec.recordId}
                href={`/objects/${rec.objectSlug}/${rec.recordId}`}
                className="flex items-center gap-3 px-4 py-3 hover:bg-muted/40 transition-colors"
              >
                <div className="shrink-0 text-muted-foreground">
                  {OBJECT_ICONS[rec.objectSlug] ?? <FileText className="h-4 w-4" />}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{rec.displayName}</p>
                  <p className="text-xs text-muted-foreground truncate">{rec.objectName}</p>
                </div>
                <ArrowRight className="h-3.5 w-3.5 text-muted-foreground/50" />
              </Link>
            ))}
          </div>
        </Card>
      </div>

      {/* ── AI Chat CTA ──────────────────────────────── */}
      {hasData && (
        <Link href="/chat" className="block">
          <Card className="group hover:shadow-md transition-all border-primary/10 hover:border-primary/30">
            <CardContent className="p-4 flex items-center gap-4">
              <div className="rounded-lg bg-primary/10 p-2.5 shrink-0">
                <Bot className="h-5 w-5 text-primary" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium">{t("home.askCrm")}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t("home.askExamples")}
                </p>
              </div>
              <ArrowRight className="h-4 w-4 text-muted-foreground/50 group-hover:text-primary transition-colors shrink-0" />
            </CardContent>
          </Card>
        </Link>
      )}
    </div>
  );
}
