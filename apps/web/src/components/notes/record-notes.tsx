"use client";

import { useState, useEffect, useCallback } from "react";
import { NoteEditor } from "./note-editor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Plus, Trash2, ChevronDown, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { useDashboardFormats } from "@/i18n/dashboard-formats";
import { requireOk, uiErrorKey, type UiErrorKey } from "@/i18n/ui-request";

interface Note {
  id: string;
  title: string;
  content: unknown;
  createdAt: string;
  updatedAt: string;
}

interface RecordNotesProps {
  objectSlug: string;
  recordId: string;
}

export function RecordNotes({ objectSlug, recordId }: RecordNotesProps) {
  const t = useTranslations();
  const { date } = useDashboardFormats();
  const [loadError, setLoadError] = useState<UiErrorKey<"loadNotes"> | null>(null);
  const [actionError, setActionError] = useState<UiErrorKey<"createNote" | "saveNote" | "deleteNote"> | null>(null);
  const [saving, setSaving] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // New note form
  const [newTitle, setNewTitle] = useState("");
  const [newContent, setNewContent] = useState<unknown>(null);

  const fetchNotes = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await requireOk(await fetch(`/api/v1/objects/${objectSlug}/records/${recordId}/notes`));
      setNotes((await res.json()).data);
    } catch (error) {
      setLoadError(uiErrorKey(error, "loadNotes"));
    } finally {
      setLoading(false);
    }
  }, [objectSlug, recordId]);

  useEffect(() => {
    fetchNotes();
  }, [fetchNotes]);

  async function handleCreate() {
    if (saving || (!newTitle.trim() && !newContent)) return;
    setSaving(true);
    setActionError(null);
    try {
      await requireOk(await fetch(`/api/v1/objects/${objectSlug}/records/${recordId}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: newTitle, content: newContent }),
      }));
      setNewTitle("");
      setNewContent(null);
      setCreating(false);
      void fetchNotes();
    } catch (error) {
      setActionError(uiErrorKey(error, "createNote"));
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdate(noteId: string, updates: { title?: string; content?: unknown }) {
    setActionError(null);
    try {
      await requireOk(await fetch(`/api/v1/notes/${noteId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      }));
      setNotes((prev) => prev.map((n) => (n.id === noteId ? { ...n, ...updates } : n)));
    } catch (error) {
      setActionError(uiErrorKey(error, "saveNote"));
    }
  }

  async function handleDelete(noteId: string) {
    if (!confirm(t("notes.deleteConfirm"))) return;
    setActionError(null);
    try {
      await requireOk(await fetch(`/api/v1/notes/${noteId}`, { method: "DELETE" }));
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
    } catch (error) {
      setActionError(uiErrorKey(error, "deleteNote"));
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">{t("nav.notes")}</h3>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setCreating(!creating)}
          disabled={saving}
          className="text-xs"
        >
          <Plus className="mr-1 h-3.5 w-3.5" />
          {t("notes.new")}
        </Button>
      </div>

      {loadError && <p role="alert" className="text-sm text-destructive">{t(`work.errors.${loadError}`)}</p>}
      {actionError && <p role="alert" className="text-sm text-destructive">{t(`work.errors.${actionError}`)}</p>}

      {/* Create form */}
      {creating && (
        <div className="space-y-2 rounded-lg border border-border p-3">
          <Input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder={t("notes.titlePlaceholder")}
            aria-label={t("notes.titlePlaceholder")}
            className="h-8 text-sm"
          />
          <NoteEditor
            content={newContent}
            onChange={setNewContent}
          />
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setCreating(false)}
              disabled={saving}
            >
              {t("common.cancel")}
            </Button>
            <Button size="sm" onClick={handleCreate} disabled={saving || (!newTitle.trim() && !newContent)}>
              {t(saving ? "work.saving" : "work.save")}
            </Button>
          </div>
        </div>
      )}

      {/* Notes list */}
      {loading && notes.length === 0 && (
        <p className="text-xs text-muted-foreground py-4 text-center">
          {t("common.loading")}
        </p>
      )}

      {!loading && !loadError && notes.length === 0 && !creating && (
        <p className="text-xs text-muted-foreground py-4 text-center">
          {t("notes.empty")}
        </p>
      )}

      <div className="space-y-2">
        {notes.map((note) => {
          const isExpanded = expandedId === note.id;
          return (
            <div
              key={note.id}
              className="rounded-lg border border-border/60 bg-card/30"
            >
              {/* Header */}
              <div className="flex items-center gap-2 px-3 py-2 hover:bg-muted/20">
                <button type="button" aria-expanded={isExpanded} onClick={() => setExpandedId(isExpanded ? null : note.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                  {isExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  )}
                  <span className="text-sm font-medium truncate">{note.title || t("notes.titlePlaceholder")}</span>
                </button>
                <time dateTime={note.updatedAt} className="text-xs text-muted-foreground">{date(note.updatedAt)}</time>
                <button type="button" aria-label={t("notes.delete")} onClick={() => handleDelete(note.id)} className="text-muted-foreground hover:text-destructive">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Expanded content */}
              {isExpanded && (
                <div className="px-3 pb-3">
                  <NoteEditor
                    content={note.content}
                    onChange={(content) =>
                      handleUpdate(note.id, { content })
                    }
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
