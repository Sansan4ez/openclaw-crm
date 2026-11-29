"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { requireOk, uiErrorKey, type UiErrorKey } from "@/i18n/ui-request";
import { useList } from "@/hooks/use-list";
import { ListEntryTable } from "@/components/lists/list-entry-table";
import { AddEntryModal } from "@/components/lists/add-entry-modal";
import { Button } from "@/components/ui/button";
import { Plus, RefreshCw, Trash2, ArrowLeft } from "lucide-react";

export default function ListPage() {
  const { listId } = useParams<{ listId: string }>();
  return <ListView key={listId} listId={listId} />;
}

function ListView({ listId }: { listId: string }) {
  const t = useTranslations();
  const router = useRouter();

  const {
    list,
    entries,
    total,
    loading,
    loadError,
    fetchData,
    addEntry,
    removeEntry,
    updateEntryValues,
  } = useList(listId);

  const [addOpen, setAddOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<UiErrorKey<"deleteList" | "removeEntry" | "saveEntry"> | null>(null);

  async function handleDelete() {
    if (!list || !confirm(t("lists.deleteConfirm", { name: list.name }))) return;
    setDeleting(true);
    setActionError(null);
    try {
      await requireOk(await fetch(`/api/v1/lists/${listId}`, { method: "DELETE" }));
      router.push("/home");
    } catch (error) {
      setActionError(uiErrorKey(error, "deleteList"));
    } finally {
      setDeleting(false);
    }
  }

  async function handleRemove(entryId: string) {
    setActionError(null);
    try {
      await removeEntry(entryId);
    } catch (error) {
      setActionError(uiErrorKey(error, "removeEntry"));
    }
  }

  async function handleUpdate(entryId: string, values: Record<string, unknown>) {
    setActionError(null);
    try {
      await updateEntryValues(entryId, values);
    } catch (error) {
      setActionError(uiErrorKey(error, "saveEntry"));
    }
  }

  if (loading && !list) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        {t("common.loading")}
      </div>
    );
  }

  if (!list) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-muted-foreground">
        <p role="alert">{!loadError || loadError === "notFound" ? t("lists.notFound") : t(`work.errors.${loadError}`)}</p>
        {loadError && loadError !== "notFound" && <Button variant="outline" onClick={fetchData}>{t("common.retry")}</Button>}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
        <div className="flex items-center gap-3">
          <button
            aria-label={t("lists.back")}
            onClick={() => router.back()}
            className="text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <h1 className="text-lg font-semibold">{list.name}</h1>
            <p className="text-xs text-muted-foreground">
              {t("lists.summary", { name: list.objectPluralName, count: total })}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("lists.refresh")}
            onClick={fetchData}
            disabled={loading}
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
            />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("lists.delete")}
            onClick={handleDelete}
            disabled={deleting}
          >
            <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
          </Button>
          <Button size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="mr-1 h-4 w-4" />
            {t("lists.add")}
          </Button>
        </div>
      </div>

      {loadError && <p role="alert" className="px-4 py-2 text-sm text-destructive">{t(`work.errors.${loadError}`)}</p>}
      {actionError && <p role="alert" className="px-4 py-2 text-sm text-destructive">{t(`work.errors.${actionError}`)}</p>}

      {/* Entry table */}
      <div className="flex-1 overflow-hidden">
        <ListEntryTable
          entries={entries}
          listAttributes={list.attributes}
          onUpdateEntryValues={handleUpdate}
          onRemoveEntry={handleRemove}
        />
      </div>

      {/* Add entry modal */}
      <AddEntryModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onAdd={addEntry}
        listId={listId}
        objectName={list.objectName}
      />
    </div>
  );
}
