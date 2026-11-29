"use client";

import { useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import {
  Plus,
  StickyNote,
  Star,
  ArrowUpDown,
  Building2,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ChooseRecordDialog } from "@/components/records/choose-record-dialog";
import { NoteEditorPanel } from "@/components/notes/note-editor-panel";
import { isToday, isYesterday, isThisWeek } from "date-fns";
import { useTranslations } from "next-intl";
import { useDashboardFormats } from "@/i18n/dashboard-formats";
import { requireOk, uiErrorKey, type UiErrorKey } from "@/i18n/ui-request";

// ─── Types ───────────────────────────────────────────────────────────

interface Note {
  id: string;
  recordId: string;
  title: string;
  content: unknown;
  createdAt: string;
  updatedAt: string;
  recordDisplayName?: string;
  objectSlug?: string;
  objectName?: string;
}

// ─── Helpers ─────────────────────────────────────────────────────────

type DateGroup = "today" | "yesterday" | "this_week" | "older";

function getDateGroup(dateStr: string): DateGroup {
  const d = new Date(dateStr);
  if (isToday(d)) return "today";
  if (isYesterday(d)) return "yesterday";
  if (isThisWeek(d, { weekStartsOn: 1 })) return "this_week";
  return "older";
}

const GROUP_LABELS: Record<DateGroup, string> = {
  today: "notes.createdToday",
  yesterday: "work.yesterday",
  this_week: "work.thisWeek",
  older: "notes.older",
};

const GROUP_ORDER: DateGroup[] = ["today", "yesterday", "this_week", "older"];

const OBJECT_COLORS: Record<string, string> = {
  companies: "bg-blue-500",
  people: "bg-purple-500",
  deals: "bg-orange-500",
};

function getContentPreview(content: unknown): string | null {
  if (!content) return null;
  try {
    const doc = content as { content?: Array<{ content?: Array<{ text?: string }> }> };
    if (doc.content) {
      for (const block of doc.content) {
        if (block.content) {
          for (const inline of block.content) {
            if (inline.text && inline.text.trim()) {
              return inline.text.trim().slice(0, 100);
            }
          }
        }
      }
    }
  } catch {
    // ignore
  }
  return null;
}

// ─── Main Component ─────────────────────────────────────────────────

export default function NotesPage() {
  const t = useTranslations();
  const format = useDashboardFormats();
  const [error, setError] = useState<UiErrorKey<"loadNotes"> | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  // Choose record dialog
  const [chooseRecordOpen, setChooseRecordOpen] = useState(false);

  // Note editor panel
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorNoteId, setEditorNoteId] = useState<string | undefined>();
  const [editorRecordId, setEditorRecordId] = useState<string | undefined>();
  const [editorRecordName, setEditorRecordName] = useState<string | undefined>();
  const [editorObjectSlug, setEditorObjectSlug] = useState<string | undefined>();

  // Collapsed groups
  const [collapsedGroups, setCollapsedGroups] = useState<Set<DateGroup>>(
    new Set()
  );

  const fetchNotes = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await requireOk(await fetch("/api/v1/notes?limit=100"));
      const data = await res.json();
      setNotes(data.data.notes);
      setTotal(data.data.pagination.total);
    } catch (error) {
      setError(uiErrorKey(error, "loadNotes"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchNotes();
  }, [fetchNotes]);

  function handleNewNote() {
    setChooseRecordOpen(true);
  }

  function handleRecordSelected(record: {
    recordId: string;
    displayName: string;
    objectSlug: string;
  }) {
    setEditorNoteId(undefined);
    setEditorRecordId(record.recordId);
    setEditorRecordName(record.displayName);
    setEditorObjectSlug(record.objectSlug);
    setEditorOpen(true);
  }

  function handleNoteClick(note: Note) {
    setEditorNoteId(note.id);
    setEditorRecordId(note.recordId);
    setEditorRecordName(note.recordDisplayName);
    setEditorObjectSlug(note.objectSlug);
    setEditorOpen(true);
  }

  function toggleGroup(key: DateGroup) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  // Group notes by date
  const groups = new Map<DateGroup, Note[]>();
  for (const note of notes) {
    const key = getDateGroup(note.createdAt);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(note);
  }

  const visibleGroups = GROUP_ORDER.filter((key) => groups.has(key));

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold">{t("nav.notes")}</h1>
          <span className="text-sm text-muted-foreground">{format.number(total)}</span>
        </div>
        <div className="flex items-center gap-2">
          {/* Sort pill */}
          <div className="flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs text-muted-foreground">
            <ArrowUpDown className="h-3 w-3" />
            <span>{t("notes.creationDate")}</span>
          </div>

          <Button size="sm" onClick={handleNewNote}>
            <Plus className="mr-1 h-4 w-4" />
            {t("notes.new")}
          </Button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto">
        {/* Favorites section */}
        <div className="px-4 pt-4 pb-2">
          <h2 className="text-xs font-medium text-muted-foreground mb-3">
            {t("notes.favorites")}
          </h2>
          <div className="rounded-lg border-2 border-dashed border-border/50 py-8 text-center">
            <Star className="h-6 w-6 text-muted-foreground/20 mx-auto mb-2" />
            <p className="text-sm text-muted-foreground">{t("notes.favorites")}</p>
            <p className="text-xs text-muted-foreground/60 mt-1">
              {t("notes.favoritesHint")}
            </p>
          </div>
        </div>

        {/* Loading / Empty states */}
        {error && <div className="px-4 py-2 text-destructive">
          <p role="alert">{t(`work.errors.${error}`)}</p>
          <Button variant="ghost" size="sm" onClick={fetchNotes}>{t("common.retry")}</Button>
        </div>}
        {loading && notes.length === 0 && (
          <p role="status" className="text-muted-foreground text-center py-12">{t("common.loading")}</p>
        )}

        {!loading && !error && notes.length === 0 && (
          <div className="text-center py-12">
            <StickyNote className="h-10 w-10 text-muted-foreground/30 mx-auto mb-3" />
            <p className="text-muted-foreground">{t("notes.empty")}</p>
            <p className="text-sm text-muted-foreground/60 mt-1">
              {t("notes.emptyHint")}
            </p>
          </div>
        )}

        {/* Date-grouped notes */}
        {visibleGroups.map((groupKey) => {
          const groupNotes = groups.get(groupKey)!;
          const isCollapsed = collapsedGroups.has(groupKey);

          return (
            <div key={groupKey} className="px-4 pt-4">
              {/* Group header */}
              <button
                aria-expanded={!isCollapsed}
                onClick={() => toggleGroup(groupKey)}
                className="flex items-center gap-2 mb-3 text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                {isCollapsed ? (
                  <ChevronRight className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
                {t(GROUP_LABELS[groupKey])}
                <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px]">
                  {format.number(groupNotes.length)}
                </span>
              </button>

              {/* Note cards */}
              {!isCollapsed && (
                <div className="space-y-2">
                  {groupNotes.map((note) => (
                    <NoteCard
                      key={note.id}
                      note={note}
                      date={isToday(new Date(note.createdAt)) ? t("work.today") : isYesterday(new Date(note.createdAt)) ? t("work.yesterday") : format.date(note.createdAt)}
                      onClick={() => handleNoteClick(note)}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Choose Record Dialog */}
      <ChooseRecordDialog
        open={chooseRecordOpen}
        onOpenChange={setChooseRecordOpen}
        onSelect={handleRecordSelected}
      />

      {/* Note Editor Panel */}
      <NoteEditorPanel
        open={editorOpen}
        onOpenChange={(open) => {
          setEditorOpen(open);
          if (!open) fetchNotes(); // Refresh list when closing
        }}
        noteId={editorNoteId}
        recordId={editorRecordId}
        recordDisplayName={editorRecordName}
        objectSlug={editorObjectSlug}
        onNoteCreated={fetchNotes}
        onNoteDeleted={fetchNotes}
      />
    </div>
  );
}

// ─── Note Card ───────────────────────────────────────────────────────

function NoteCard({
  note,
  date,
  onClick,
}: {
  note: Note;
  date: string;
  onClick: () => void;
}) {
  const t = useTranslations();
  const objectColor =
    OBJECT_COLORS[note.objectSlug || ""] || "bg-muted-foreground";
  const preview = getContentPreview(note.content);

  return (
    <button type="button" onClick={onClick} className="block w-full text-left rounded-lg border border-border/60 bg-card/30 px-4 py-3 hover:bg-muted/20 transition-colors">
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0 flex-1">
          {/* Record badge */}
          <span className="flex items-center gap-1.5 mb-1.5">
            <span
              className={cn(
                "h-3.5 w-3.5 rounded flex items-center justify-center shrink-0",
                objectColor
              )}
            >
              <Building2 className="h-2 w-2 text-white" />
            </span>
            <span className="text-xs font-medium text-muted-foreground truncate">
              {note.recordDisplayName || t("notes.unknownRecord")}
            </span>
          </span>

          {/* Title */}
          <span className="block text-sm font-medium truncate">{note.title || t("work.untitled")}</span>
          <span className="block text-xs text-muted-foreground/60 mt-0.5 truncate">{preview ?? t("notes.noContent")}</span>
        </span>
        <time dateTime={note.createdAt} className="text-xs text-muted-foreground shrink-0 mt-5">{date}</time>
      </span>
    </button>
  );
}
