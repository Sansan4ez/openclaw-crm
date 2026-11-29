"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { requireOk, uiErrorKey, type UiErrorKey } from "@/i18n/ui-request";

interface AvailableRecord {
  id: string;
  displayName: string;
}

interface AddEntryModalProps {
  open: boolean;
  onClose: () => void;
  onAdd: (recordId: string) => Promise<void>;
  listId: string;
  objectName: string;
}

export function AddEntryModal({ open, onClose, onAdd, listId, objectName }: AddEntryModalProps) {
  const t = useTranslations();
  const [search, setSearch] = useState("");
  const [records, setRecords] = useState<AvailableRecord[]>([]);
  const added = useRef(new Set<string>());
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [loadError, setLoadError] = useState<UiErrorKey<"loadRecords"> | null>(null);
  const [addError, setAddError] = useState<UiErrorKey<"addEntry"> | null>(null);

  useEffect(() => {
    if (!open) {
      added.current.clear();
      setSearch("");
      setRecords([]);
      setLoading(true);
      setAddError(null);
      setLoadError(null);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setLoadError(null);
    setRecords([]);
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    fetch(`/api/v1/lists/${listId}/available-records?${params}`, { signal })
      .then(requireOk)
      .then((res) => res.json())
      .then(({ data }: { data: AvailableRecord[] }) => {
        if (!signal.aborted) setRecords(data.filter((record) => !added.current.has(record.id)));
      })
      .catch((error) => { if (!signal.aborted) setLoadError(uiErrorKey(error, "loadRecords")); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, listId, search]);

  async function handleAdd(recordId: string) {
    setAdding(true);
    setAddError(null);
    try {
      await onAdd(recordId);
      added.current.add(recordId);
      setRecords((prev) => prev.filter((record) => record.id !== recordId));
    } catch (error) {
      setAddError(uiErrorKey(error, "addEntry"));
    } finally {
      setAdding(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen && !adding) onClose(); }}>
      <DialogContent className="max-w-md" closeLabel={t("common.close")}>
        <DialogHeader>
          <DialogTitle>{t("lists.addTitle")}</DialogTitle>
          <DialogDescription>{t("lists.addDescription", { name: objectName })}</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("records.searchRecords")} aria-label={t("records.searchRecords")} className="pl-9" />
        </div>
        {loadError && <p role="alert" className="text-sm text-destructive">{t(`work.errors.${loadError}`)}</p>}
        {addError && <p role="alert" className="text-sm text-destructive">{t(`work.errors.${addError}`)}</p>}
        <div className="max-h-60 overflow-y-auto space-y-1">
          {loading && <p role="status" className="text-xs text-muted-foreground py-4 text-center">{t("common.loading")}</p>}
          {!loading && !loadError && records.length === 0 && (
            <p className="text-xs text-muted-foreground py-4 text-center">{t("lists.noAvailable")}</p>
          )}
          {records.map((record) => (
            <button key={record.id} type="button" disabled={adding} onClick={() => handleAdd(record.id)} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-muted text-left disabled:opacity-50">
              <Plus className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="truncate">{record.displayName}</span>
            </button>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" size="sm" disabled={adding} onClick={onClose}>{t("lists.done")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
