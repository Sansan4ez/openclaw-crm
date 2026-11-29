"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { NoteEditor } from "./note-editor";
import {
  Copy,
  MoreVertical,
  Trash2,
  Building2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslations } from "next-intl";
import { requireOk, uiErrorKey, type UiErrorKey } from "@/i18n/ui-request";

interface NoteEditorPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recordId?: string;
  recordDisplayName?: string;
  objectSlug?: string;
  noteId?: string;
  onNoteCreated?: () => void;
  onNoteDeleted?: () => void;
}

const OBJECT_COLORS: Record<string, string> = {
  companies: "bg-blue-500",
  people: "bg-purple-500",
  deals: "bg-orange-500",
};

export function NoteEditorPanel({
  open,
  onOpenChange,
  recordId,
  recordDisplayName,
  objectSlug,
  noteId,
  onNoteCreated,
  onNoteDeleted,
}: NoteEditorPanelProps) {
  const t = useTranslations();
  const [error, setError] = useState<UiErrorKey<"loadNote" | "createNote" | "saveNote" | "deleteNote" | "copyLink"> | null>(null);
  const [opening, setOpening] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState<unknown>(null);
  const [liveNoteId, setLiveNoteId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [ready, setReady] = useState(false);

  const titleRef = useRef<HTMLInputElement>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Refs to always have latest values for the close handler
  const titleLatest = useRef("");
  const contentLatest = useRef<unknown>(null);
  const liveNoteIdRef = useRef<string | null>(null);
  const editVersion = useRef(0);
  const savedVersion = useRef(0);
  const saveQueue = useRef(Promise.resolve(true));

  // ── Open: load existing note OR create a new one immediately ───────
  useEffect(() => {
    if (!open) return;

    let active = true;
    setShowMenu(false);
    setReady(false);
    setOpening(true);
    setError(null);
    liveNoteIdRef.current = null;
    setLiveNoteId(null);
    editVersion.current = 0;
    savedVersion.current = 0;

    async function openNote() {
      try {
        const response = await requireOk(noteId
          ? await fetch(`/api/v1/notes/${noteId}`)
          : await fetch(`/api/v1/objects/${objectSlug}/records/${recordId}/notes`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ title: "", content: null }),
            }));
        const { data } = await response.json();
        if (!active) return;
        liveNoteIdRef.current = data.id;
        setLiveNoteId(data.id);
        titleLatest.current = data.title ?? "";
        contentLatest.current = data.content ?? null;
        setTitle(titleLatest.current);
        setContent(contentLatest.current);
        setReady(true);
        if (!noteId) {
          onNoteCreated?.();
          setTimeout(() => titleRef.current?.focus(), 100);
        }
      } catch (error) {
        if (active) setError(uiErrorKey(error, noteId ? "loadNote" : "createNote"));
      } finally {
        if (active) setOpening(false);
      }
    }
    if (noteId || (recordId && objectSlug)) openNote();
    else {
      setError("createNote");
      setOpening(false);
    }
    return () => { active = false; };
  }, [open, noteId, recordId, objectSlug, onNoteCreated]);

  // ── Close menu on click outside ────────────────────────────────────
  useEffect(() => {
    if (!showMenu) return;
    function handleClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowMenu(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [showMenu]);

  // ── Debounced save (PATCH only, note already exists) ───────────────
  const flushSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const save = saveQueue.current.then(async () => {
      const nId = liveNoteIdRef.current;
      const version = editVersion.current;
      if (!nId || version === savedVersion.current) return true;
      setSaving(true);
      setError(null);
      try {
        await requireOk(await fetch(`/api/v1/notes/${nId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: titleLatest.current, content: contentLatest.current }),
        }));
        savedVersion.current = version;
        return true;
      } catch (error) {
        setError(uiErrorKey(error, "saveNote"));
        return false;
      } finally {
        setSaving(false);
      }
    });
    saveQueue.current = save;
    return save;
  }, []);

  const scheduleSave = useCallback(() => {
    editVersion.current += 1;
    if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(flushSave, 800);
  }, [flushSave]);

  // ── Handlers ───────────────────────────────────────────────────────
  function handleTitleChange(newTitle: string) {
    setTitle(newTitle);
    titleLatest.current = newTitle;
    scheduleSave();
  }

  function handleContentChange(newContent: unknown) {
    setContent(newContent);
    contentLatest.current = newContent;
    scheduleSave();
  }

  async function handleClose() {
    if (opening || deleting) return;
    if (!(await flushSave()) || editVersion.current !== savedVersion.current) return;

    // If note is empty (no title and no content), delete it
    const nId = liveNoteIdRef.current;
    const hasTitle = titleLatest.current.trim().length > 0;
    const hasContent = contentLatest.current !== null &&
      JSON.stringify(contentLatest.current) !== '{"type":"doc","content":[{"type":"paragraph"}]}';

    if (nId && !hasTitle && !hasContent) {
      await handleDelete();
      return;
    }

    onOpenChange(false);
  }

  async function handleDelete() {
    const nId = liveNoteIdRef.current;
    if (!nId || deleting) return;
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setDeleting(true);
    setError(null);
    try {
      await saveQueue.current;
      await requireOk(await fetch(`/api/v1/notes/${nId}`, { method: "DELETE" }));
      onNoteDeleted?.();
      onOpenChange(false);
    } catch (error) {
      setError(uiErrorKey(error, "deleteNote"));
    } finally {
      setDeleting(false);
    }
  }

  const objectColor =
    OBJECT_COLORS[objectSlug || ""] || "bg-muted-foreground";

  return (
    <Dialog
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen) handleClose();
      }}
    >
      <DialogContent closeLabel={t("common.close")} className="w-[calc(100%-2rem)] sm:max-w-2xl p-0 gap-0 max-h-[85vh] flex flex-col">
        <DialogDescription className="sr-only">{t("notes.editDescription")}</DialogDescription>
        {/* Title bar */}
        <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
          <div
            className={cn(
              "h-4 w-4 rounded flex items-center justify-center shrink-0",
              objectColor
            )}
          >
            <Building2 className="h-2.5 w-2.5 text-white" />
          </div>
          <DialogTitle className="text-sm font-medium truncate flex-1 pr-8">
            {recordDisplayName || t("work.untitled")}
          </DialogTitle>
        </div>

        {/* Toolbar */}
        <div className="flex items-center justify-end gap-2 px-4 py-1.5 border-b border-border/50">
          {saving && (
            <span role="status" className="text-[10px] text-muted-foreground">
              {t("work.saving")}
            </span>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="text-xs gap-1.5 text-muted-foreground"
            disabled={!liveNoteId}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(`${window.location.origin}/objects/${objectSlug}/${recordId}`);
              } catch {
                setError("copyLink");
              }
            }}
          >
            <Copy className="h-3 w-3" />
            {t("notes.copyLink")}
          </Button>
          <div className="relative" ref={menuRef}>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              aria-label={t("notes.actions")}
              title={t("notes.actions")}
              aria-expanded={showMenu}
              disabled={!liveNoteId || deleting}
              onClick={() => setShowMenu(!showMenu)}
            >
              <MoreVertical className="h-3.5 w-3.5 text-muted-foreground" />
            </Button>
            {showMenu && (
              <div className="absolute right-0 top-full mt-1 z-50 w-max max-w-56 rounded-md border border-border bg-popover shadow-lg">
                <button
                  onClick={() => {
                    setShowMenu(false);
                    handleDelete();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-sm text-destructive hover:bg-muted/50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t("notes.delete")}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Note content */}
        <div className="flex-1 overflow-auto px-4 sm:px-12 py-6">
          {error && <p role="alert" className="mb-3 text-sm text-destructive">{t(`work.errors.${error}`)}</p>}
          {opening && <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>}
          {ready && (
            <>
              {/* Title */}
              <input
                ref={titleRef}
                value={title}
                onChange={(e) => handleTitleChange(e.target.value)}
                aria-label={t("notes.titlePlaceholder")}
                placeholder={t("notes.titlePlaceholder")}
                disabled={deleting}
                className="w-full bg-transparent text-2xl font-semibold text-foreground placeholder:text-muted-foreground/40 outline-none border-none mb-2"
              />

              {/* Record badge */}
              <div className="flex items-center gap-2 mb-6">
                <Badge
                  variant="secondary"
                  className="gap-1.5 text-xs font-normal"
                >
                  <div
                    className={cn(
                      "h-2.5 w-2.5 rounded-sm",
                      objectColor
                    )}
                  />
                  {recordDisplayName}
                </Badge>
              </div>

              {/* TipTap Editor */}
              <NoteEditor
                content={content}
                onChange={handleContentChange}
                editable={!deleting}
                className="border-none"
              />
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
