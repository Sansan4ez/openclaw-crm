"use client";

import { useState, useEffect, useCallback } from "react";
import { requireOk, uiErrorKey, type UiErrorKey } from "@/i18n/ui-request";

interface ListAttribute {
  id: string;
  slug: string;
  title: string;
  type: string;
  config: unknown;
  sortOrder: number;
}

interface ListData {
  id: string;
  objectId: string;
  name: string;
  slug: string;
  isPrivate: boolean;
  objectSlug: string;
  objectName: string;
  objectPluralName: string;
  attributes: ListAttribute[];
  entryCount: number;
}

interface ListEntry {
  id: string;
  recordId: string;
  recordDisplayName: string;
  recordObjectSlug: string;
  createdAt: string;
  listValues: Record<string, unknown>;
}

export function useList(listId: string) {
  const [list, setList] = useState<ListData | null>(null);
  const [entries, setEntries] = useState<ListEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<UiErrorKey<"loadList"> | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [listRes, entriesRes] = await Promise.all([
        fetch(`/api/v1/lists/${listId}`).then(requireOk),
        fetch(`/api/v1/lists/${listId}/entries?limit=200`).then(requireOk),
      ]);
      const [listData, entryData] = await Promise.all([listRes.json(), entriesRes.json()]);
      setList(listData.data);
      setEntries(entryData.data.entries);
      setTotal(entryData.data.pagination.total);
    } catch (error) {
      setLoadError(uiErrorKey(error, "loadList"));
    } finally {
      setLoading(false);
    }
  }, [listId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const addEntry = useCallback(
    async (recordId: string) => {
      await requireOk(await fetch(`/api/v1/lists/${listId}/entries`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recordId }),
      }));
      await fetchData();
    },
    [listId, fetchData]
  );

  const removeEntry = useCallback(
    async (entryId: string) => {
      await requireOk(await fetch(`/api/v1/lists/${listId}/entries/${entryId}`, { method: "DELETE" }));
      setEntries((prev) => prev.filter((e) => e.id !== entryId));
      setTotal((prev) => prev - 1);
    },
    [listId]
  );

  const updateEntryValues = useCallback(
    async (entryId: string, values: Record<string, unknown>) => {
      await requireOk(await fetch(`/api/v1/lists/${listId}/entries/${entryId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ values }),
      }));
      setEntries((prev) =>
        prev.map((e) =>
          e.id === entryId
            ? { ...e, listValues: { ...e.listValues, ...values } }
            : e
        )
      );

    },
    [listId]
  );

  return {
    list,
    entries,
    total,
    loading,
    loadError,
    fetchData,
    addEntry,
    removeEntry,
    updateEntryValues,
  };
}
