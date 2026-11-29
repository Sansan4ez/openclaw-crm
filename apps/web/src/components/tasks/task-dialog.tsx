"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { enUS, ru } from "date-fns/locale";
import { format as formatCalendarDate } from "date-fns";
import { deadlineForApi } from "@/i18n/dashboard-formats";
import { parseCalendarDate } from "@/i18n/record-formats";
import { requireOk, uiErrorKey, type UiErrorKey } from "@/i18n/ui-request";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Calendar } from "@/components/ui/calendar";
import {
  Calendar as CalendarIcon,
  User,
  Link2,
  X,
  Search,
  Check,
  Building2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  isToday,
  isTomorrow,
  addDays,
  startOfWeek,
  addWeeks,
} from "date-fns";

// ─── Types ───────────────────────────────────────────────────────────

interface TaskFormData {
  id?: string;
  content: string;
  deadline: Date | null;
  assigneeIds: string[];
  recordIds: string[];
  linkedRecords?: { id: string; displayName: string; objectSlug: string }[];
  assignees?: { id: string; name: string; email: string }[];
}

interface Member {
  id: string;
  userId: string;
  name: string;
  email: string;
}

interface SearchResult {
  id: string;
  displayName: string;
  subtitle: string;
  objectSlug: string;
  objectName: string;
}

interface TaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "create" | "edit";
  initialData?: TaskFormData;
  currentUserId?: string;
  /** Pre-link to a specific record when creating from a record page */
  defaultRecordId?: string;
  defaultRecordName?: string;
  defaultRecordSlug?: string;
  onSave: (data: {
    content: string;
    deadline: string | null;
    recordIds: string[];
    assigneeIds: string[];
  }) => Promise<void>;
  onDelete?: () => Promise<void>;
}

// ─── Component ───────────────────────────────────────────────────────

export function TaskDialog({
  open,
  onOpenChange,
  mode,
  initialData,
  currentUserId,
  defaultRecordId,
  defaultRecordName,
  defaultRecordSlug,
  onSave,
  onDelete,
}: TaskDialogProps) {
  const t = useTranslations();
  const format = useFormatter();
  const locale = useLocale();
  const calendarLocale = locale === "ru" ? ru : enUS;
  const [error, setError] = useState<UiErrorKey<"createTask" | "saveTask" | "deleteTask"> | null>(null);
  const [memberError, setMemberError] = useState<UiErrorKey<"loadMembers"> | null>(null);
  const [searchError, setSearchError] = useState<UiErrorKey<"loadRecords"> | null>(null);
  const [membersLoading, setMembersLoading] = useState(false);
  const [content, setContent] = useState("");
  const [deadline, setDeadline] = useState<Date | null>(null);
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [linkedRecords, setLinkedRecords] = useState<
    { id: string; displayName: string; objectSlug: string }[]
  >([]);
  const [createMore, setCreateMore] = useState(false);
  const [saving, setSaving] = useState(false);

  // Pickers open state
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [assigneePickerOpen, setAssigneePickerOpen] = useState(false);
  const [recordPickerOpen, setRecordPickerOpen] = useState(false);

  // Data for pickers
  const [members, setMembers] = useState<Member[]>([]);
  const [memberSearch, setMemberSearch] = useState("");
  const [recordSearch, setRecordSearch] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);

  const contentRef = useRef<HTMLInputElement>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const datePickerRef = useRef<HTMLDivElement>(null);
  const assigneePickerRef = useRef<HTMLDivElement>(null);
  const recordPickerRef = useRef<HTMLDivElement>(null);

  // Close pickers on click outside
  useEffect(() => {
    function handleMouseDown(e: MouseEvent) {
      const target = e.target as Node;
      if (datePickerOpen && datePickerRef.current && !datePickerRef.current.contains(target)) {
        setDatePickerOpen(false);
      }
      if (assigneePickerOpen && assigneePickerRef.current && !assigneePickerRef.current.contains(target)) {
        setAssigneePickerOpen(false);
      }
      if (recordPickerOpen && recordPickerRef.current && !recordPickerRef.current.contains(target)) {
        setRecordPickerOpen(false);
      }
    }
    document.addEventListener("mousedown", handleMouseDown);
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, [datePickerOpen, assigneePickerOpen, recordPickerOpen]);

  // Initialize form data
  useEffect(() => {
    if (open) {
      if (mode === "edit" && initialData) {
        setContent(initialData.content);
        setDeadline(initialData.deadline);
        setAssigneeIds(initialData.assigneeIds);
        setLinkedRecords(initialData.linkedRecords || []);
      } else {
        setContent("");
        setDeadline(null);
        setAssigneeIds(currentUserId ? [currentUserId] : []);
        setLinkedRecords(
          defaultRecordId && defaultRecordName
            ? [
                {
                  id: defaultRecordId,
                  displayName: defaultRecordName,
                  objectSlug: defaultRecordSlug || "",
                },
              ]
            : []
        );
      }
      setError(null);
      setDatePickerOpen(false);
      setAssigneePickerOpen(false);
      setRecordPickerOpen(false);
      setMemberSearch("");
      setRecordSearch("");
      setSearchResults([]);
      // Focus title input after dialog opens
      setTimeout(() => contentRef.current?.focus(), 100);
    }
  }, [
    open,
    mode,
    initialData,
    currentUserId,
    defaultRecordId,
    defaultRecordName,
    defaultRecordSlug,
  ]);

  // Fetch workspace members
  useEffect(() => {
    if (open && members.length === 0) {
      setMemberError(null);
      setMembersLoading(true);
      fetch("/api/v1/workspace-members")
        .then(requireOk)
        .then((r) => r.json())
        .then((data) => {
          if (data.data) {
            setMembers(
              data.data.map((m: { userId: string; userName?: string; userEmail?: string }) => ({
                id: m.userId,
                userId: m.userId,
                name: m.userName || "",
                email: m.userEmail || "",
              }))
            );
          }
        })
        .catch((error) => setMemberError(uiErrorKey(error, "loadMembers")))
        .finally(() => setMembersLoading(false));
    }
  }, [open, members.length]);

  // Load browse results (no query)
  const loadBrowseResults = useCallback(async () => {
    setSearchLoading(true);
    setSearchError(null);
    try {
      const res = await requireOk(await fetch("/api/v1/records/browse?limit=30"));
      if (res.ok) {
        const data = await res.json();
        setSearchResults(
          (data.data || []).map(
            (r: { recordId: string; displayName: string; subtitle?: string; objectSlug: string; objectName: string }) => ({
              id: r.recordId,
              displayName: r.displayName,
              subtitle: r.subtitle || "",
              objectSlug: r.objectSlug,
              objectName: r.objectName,
            })
          )
        );
      }
    } catch (error) {
      setSearchResults([]);
      setSearchError(uiErrorKey(error, "loadRecords"));
    } finally {
      setSearchLoading(false);
    }
  }, []);

  // Search records with debounce
  const searchRecords = useCallback((query: string) => {
    if (searchTimerRef.current !== null) clearTimeout(searchTimerRef.current);
    if (!query.trim()) {
      loadBrowseResults();
      return;
    }
    setSearchLoading(true);
    setSearchError(null);
    searchTimerRef.current = setTimeout(async () => {
      try {
        const res = await requireOk(await fetch(`/api/v1/search?q=${encodeURIComponent(query)}&limit=10`));
        if (res.ok) {
          const data = await res.json();
          setSearchResults(
            (data.data || [])
              .filter((r: { type: string }) => r.type === "record")
              .map(
                (r: {
                  id: string;
                  title: string;
                  subtitle: string;
                  objectSlug: string;
                  objectName: string;
                }) => ({
                  id: r.id,
                  displayName: r.title,
                  subtitle: r.subtitle || "",
                  objectSlug: r.objectSlug || "",
                  objectName: r.objectName || "",
                })
              )
          );
        }
      } catch (error) {
        setSearchResults([]);
        setSearchError(uiErrorKey(error, "loadRecords"));
      } finally {
        setSearchLoading(false);
      }
    }, 300);
  }, [loadBrowseResults]);

  async function handleSave() {
    if (!content.trim() || saving) return;
    setError(null);
    setSaving(true);
    try {
      await onSave({
        content: content.trim(),
        deadline: deadlineForApi(deadline),
        recordIds: linkedRecords.map((r) => r.id),
        assigneeIds,
      });
      if (createMore && mode === "create") {
        setContent("");
        setDeadline(null);
        setLinkedRecords(
          defaultRecordId && defaultRecordName
            ? [
                {
                  id: defaultRecordId,
                  displayName: defaultRecordName,
                  objectSlug: defaultRecordSlug || "",
                },
              ]
            : []
        );
        setTimeout(() => contentRef.current?.focus(), 50);
      } else {
        onOpenChange(false);
      }
    } catch (error) {
      setError(uiErrorKey(error, mode === "create" ? "createTask" : "saveTask"));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!onDelete || saving) return;
    setError(null);
    setSaving(true);
    try {
      await onDelete();
      onOpenChange(false);
    } catch (error) {
      setError(uiErrorKey(error, "deleteTask"));
    } finally {
      setSaving(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      handleSave();
    }
  }

  // Date quick options
  function setQuickDate(option: "today" | "tomorrow" | "next_week" | "none") {
    const now = new Date();
    switch (option) {
      case "today":
        setDeadline(now);
        break;
      case "tomorrow":
        setDeadline(addDays(now, 1));
        break;
      case "next_week":
        setDeadline(startOfWeek(addWeeks(now, 1), { weekStartsOn: 1 }));
        break;
      case "none":
        setDeadline(null);
        break;
    }
    setDatePickerOpen(false);
  }

  function getDeadlineLabel(): string {
    if (!deadline) return t("work.noDate");
    if (isToday(deadline)) return t("work.today");
    if (isTomorrow(deadline)) return t("work.tomorrow");
    return format.dateTime(parseCalendarDate(deadlineForApi(deadline))!, { month: "short", day: "numeric", timeZone: "UTC" });
  }

  function addRecord(record: SearchResult) {
    if (!linkedRecords.find((r) => r.id === record.id)) {
      setLinkedRecords((prev) => [
        ...prev,
        {
          id: record.id,
          displayName: record.displayName,
          objectSlug: record.objectSlug,
        },
      ]);
    }
    setRecordSearch("");
    setSearchResults([]);
  }

  function removeRecord(recordId: string) {
    setLinkedRecords((prev) => prev.filter((r) => r.id !== recordId));
  }

  function toggleAssignee(userId: string) {
    setAssigneeIds((prev) =>
      prev.includes(userId)
        ? prev.filter((id) => id !== userId)
        : [...prev, userId]
    );
  }

  const filteredMembers = members.filter(
    (m) =>
      !memberSearch ||
      m.name.toLowerCase().includes(memberSearch.toLowerCase()) ||
      m.email.toLowerCase().includes(memberSearch.toLowerCase())
  );

  const assignedMembers = members.filter((m) => assigneeIds.includes(m.userId));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        closeLabel={t("common.close")}
        className="w-[calc(100%-2rem)] sm:max-w-md"
        onKeyDown={handleKeyDown}
      >
        <DialogHeader>
          <DialogTitle>
            {t(mode === "create" ? "tasks.createTitle" : "tasks.editTitle")}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t(mode === "create" ? "tasks.createDescription" : "tasks.editDescription")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Task content */}
          <Input
            ref={contentRef}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            aria-label={t("tasks.content")}
            placeholder={t("tasks.content")}
            className="text-sm"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                handleSave();
              }
            }}
          />

          {/* Action buttons row */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Date picker */}
            <div className="relative" ref={datePickerRef}>
              <Button
                variant="outline"
                size="sm"
                className={cn(
                  "text-xs gap-1.5",
                  deadline && "text-foreground",
                  !deadline && "text-muted-foreground"
                )}
                onClick={() => {
                  setDatePickerOpen(!datePickerOpen);
                  setAssigneePickerOpen(false);
                  setRecordPickerOpen(false);
                }}
              >
                <CalendarIcon className="h-3.5 w-3.5" />
                {getDeadlineLabel()}
              </Button>
              {datePickerOpen && (
                <div className="absolute top-full left-0 z-50 mt-1 rounded-lg border border-border bg-popover shadow-lg">
                  <Calendar
                    mode="single"
                    locale={calendarLocale}
                    weekStartsOn={1}
                    labels={{
                      labelNext: () => t("tasks.calendar.next"),
                      labelPrevious: () => t("tasks.calendar.previous"),
                      labelNav: () => t("tasks.calendar.nav"),
                      labelWeekday: (day) => formatCalendarDate(day, "EEEE", { locale: calendarLocale }),
                      labelGrid: (month) => formatCalendarDate(month, "LLLL yyyy", { locale: calendarLocale }),
                      labelDayButton: (day, modifiers) => {
                        let date = format.dateTime(parseCalendarDate(deadlineForApi(day))!, { dateStyle: "full", timeZone: "UTC" });
                        if (modifiers.today) date = t("tasks.calendar.today", { date });
                        return modifiers.selected ? t("tasks.calendar.selected", { date }) : date;
                      },
                    }}
                    selected={deadline || undefined}
                    onSelect={(date) => {
                      setDeadline(date || null);
                      setDatePickerOpen(false);
                    }}
                    defaultMonth={deadline || new Date()}
                  />
                  <div className="border-t border-border px-3 pb-3 pt-2 flex flex-wrap gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-xs h-7"
                      onClick={() => setQuickDate("today")}
                    >
                      {t("work.today")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-xs h-7"
                      onClick={() => setQuickDate("tomorrow")}
                    >
                      {t("work.tomorrow")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-xs h-7"
                      onClick={() => setQuickDate("next_week")}
                    >
                      {t("work.nextWeek")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-xs h-7"
                      onClick={() => setQuickDate("none")}
                    >
                      {t("work.noDate")}
                    </Button>
                  </div>
                </div>
              )}
            </div>

            {/* Assignee picker */}
            <div className="relative" ref={assigneePickerRef}>
              <Button
                variant="outline"
                size="sm"
                className={cn(
                  "text-xs gap-1.5",
                  assigneeIds.length > 0 && "text-foreground",
                  assigneeIds.length === 0 && "text-muted-foreground"
                )}
                onClick={() => {
                  setAssigneePickerOpen(!assigneePickerOpen);
                  setDatePickerOpen(false);
                  setRecordPickerOpen(false);
                }}
              >
                <User className="h-3.5 w-3.5" />
                {assignedMembers.length > 0
                  ? assignedMembers.length === 1 &&
                    assignedMembers[0].userId === currentUserId
                    ? t("tasks.assignedToYou")
                    : t("tasks.assigneeCount", { count: assignedMembers.length })
                  : t("tasks.assign")}
              </Button>
              {assigneePickerOpen && (
                <div className="absolute top-full left-0 z-50 mt-1 w-56 rounded-lg border border-border bg-popover shadow-lg">
                  <div className="p-2">
                    <div className="relative">
                      <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        value={memberSearch}
                        onChange={(e) => setMemberSearch(e.target.value)}
                        aria-label={t("tasks.findUser")}
                        placeholder={t("tasks.findUser")}
                        className="h-8 pl-8 text-xs"
                        autoFocus
                      />
                    </div>
                  </div>
                  <div className="max-h-40 overflow-auto px-1 pb-2">
                    {memberError ? <p role="alert" className="p-2 text-xs text-destructive">{t(`work.errors.${memberError}`)}</p>
                      : membersLoading ? <p role="status" className="p-2 text-xs">{t("common.loading")}</p>
                      : filteredMembers.length === 0 && <p className="p-2 text-xs text-muted-foreground">{t("tasks.noUsers")}</p>}
                    {filteredMembers.map((m) => (
                      <button
                        key={m.userId}
                        aria-pressed={assigneeIds.includes(m.userId)}
                        onClick={() => toggleAssignee(m.userId)}
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50"
                      >
                        <div className="h-5 w-5 rounded-full bg-primary/20 flex items-center justify-center text-[10px] font-medium text-primary shrink-0">
                          {(m.name || m.email).charAt(0).toUpperCase()}
                        </div>
                        <span className="flex-1 truncate text-left text-xs">
                          {m.userId === currentUserId ? t("tasks.you", { name: m.name || m.email }) : m.name || m.email}
                        </span>
                        {assigneeIds.includes(m.userId) && (
                          <Check className="h-3.5 w-3.5 text-primary shrink-0" />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Record linking */}
            <div className="relative" ref={recordPickerRef}>
              <Button
                variant="outline"
                size="sm"
                className={cn(
                  "text-xs gap-1.5",
                  linkedRecords.length > 0 && "text-foreground",
                  linkedRecords.length === 0 && "text-muted-foreground"
                )}
                onClick={() => {
                  const opening = !recordPickerOpen;
                  setRecordPickerOpen(opening);
                  setDatePickerOpen(false);
                  setAssigneePickerOpen(false);
                  if (opening) {
                    setRecordSearch("");
                    loadBrowseResults();
                  }
                }}
              >
                <Link2 className="h-3.5 w-3.5" />
                {linkedRecords.length > 0
                  ? t("tasks.linkedCount", { count: linkedRecords.length })
                  : t("tasks.addRecord")}
              </Button>
              {recordPickerOpen && (
                <div className="absolute top-full right-0 z-50 mt-1 w-56 rounded-lg border border-border bg-popover shadow-lg">
                  {/* Show linked records with remove button */}
                  {linkedRecords.length > 0 && (
                    <div className="border-b border-border p-2 flex flex-wrap gap-1.5">
                      {linkedRecords.map((r) => {
                        const chipColor =
                          r.objectSlug === "companies"
                            ? "bg-blue-500"
                            : r.objectSlug === "people"
                              ? "bg-purple-500"
                              : r.objectSlug === "deals"
                                ? "bg-orange-500"
                                : "bg-muted-foreground";
                        return (
                          <div
                            key={r.id}
                            className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs bg-muted/30"
                          >
                            <div
                              className={cn(
                                "h-3 w-3 rounded flex items-center justify-center shrink-0",
                                chipColor
                              )}
                            >
                              <Building2 className="h-2 w-2 text-white" />
                            </div>
                            <span className="truncate max-w-[120px]">
                              {r.displayName}
                            </span>
                            <button
                              aria-label={t("tasks.removeRecord", { name: r.displayName })}
                              title={t("tasks.removeRecord", { name: r.displayName })}
                              onClick={() => removeRecord(r.id)}
                              className="shrink-0 text-muted-foreground hover:text-destructive"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="p-2">
                    <div className="relative">
                      <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        value={recordSearch}
                        onChange={(e) => {
                          setRecordSearch(e.target.value);
                          searchRecords(e.target.value);
                        }}
                        aria-label={t("records.searchRecords")}
                        placeholder={t("records.searchRecords")}
                        className="h-8 pl-8 text-xs"
                        autoFocus
                      />
                    </div>
                  </div>
                  <div className="max-h-48 overflow-auto px-1 pb-2">
                    {searchError ? <p role="alert" className="p-2 text-xs text-destructive">{t(`work.errors.${searchError}`)}</p>
                      : searchLoading ? <p role="status" className="p-2 text-xs text-muted-foreground">{t("palette.searching")}</p>
                      : searchResults.every((r) => linkedRecords.some((linked) => linked.id === r.id)) && <p className="p-2 text-xs text-muted-foreground">{t("records.notFound")}</p>}
                    {searchResults
                      .filter(
                        (r) => !linkedRecords.find((lr) => lr.id === r.id)
                      )
                      .map((r) => {
                        const color =
                          r.objectSlug === "companies"
                            ? "bg-blue-500"
                            : r.objectSlug === "people"
                              ? "bg-purple-500"
                              : r.objectSlug === "deals"
                                ? "bg-orange-500"
                                : "bg-muted-foreground";
                        return (
                          <button
                            key={r.id}
                            onClick={() => addRecord(r)}
                            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50"
                          >
                            <div
                              className={cn(
                                "h-4 w-4 rounded flex items-center justify-center shrink-0",
                                color
                              )}
                            >
                              <Building2 className="h-2.5 w-2.5 text-white" />
                            </div>
                            <span className="font-medium truncate text-left text-xs">
                              {r.displayName}
                            </span>
                            {r.subtitle && r.subtitle !== r.objectName && (
                              <span className="text-[11px] text-muted-foreground shrink-0">
                                {r.subtitle}
                              </span>
                            )}
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {error && <p role="alert" className="text-sm text-destructive">{t(`work.errors.${error}`)}</p>}
        <DialogFooter className="flex-row flex-wrap items-center gap-2 sm:justify-between">
          <div className="flex items-center gap-2">
            {mode === "create" && (
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={createMore}
                  onChange={(e) => setCreateMore(e.target.checked)}
                  className="rounded border-border"
                />
                {t("tasks.createMore")}
              </label>
            )}
            {mode === "edit" && onDelete && (
              <Button
                variant="ghost"
                size="sm"
                className="text-xs text-destructive hover:text-destructive"
                disabled={saving}
                onClick={handleDelete}
              >
                {t("work.delete")}
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              size="sm"
              onClick={handleSave}
              disabled={!content.trim() || saving}
            >
              {t(saving ? "work.saving" : "work.save")}
              <span aria-hidden="true" className="ml-1.5 hidden text-[10px] text-primary-foreground/60 sm:inline">
                Ctrl+Enter
              </span>
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
