"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import type { FilterGroup, SortConfig } from "@openclaw-crm/shared";

interface AttributeDef {
  id: string;
  slug: string;
  title: string;
  type: string;
  isRequired: boolean;
  isMultiselect: boolean;
  options?: { id: string; title: string; color: string }[];
  statuses?: { id: string; title: string; color: string; isActive: boolean }[];
}

interface ObjectData {
  id: string;
  slug: string;
  singularName: string;
  pluralName: string;
  icon: string;
  attributes: AttributeDef[];
}

interface RecordRow {
  id: string;
  values: Record<string, unknown>;
}

const EMPTY_FILTER: FilterGroup = { operator: "and", conditions: [] };

export function useObjectRecords(slug: string) {
  const [object, setObject] = useState<ObjectData | null>(null);
  const [records, setRecords] = useState<RecordRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [objectStatus, setObjectStatus] = useState<"loading" | "ready" | "notFound" | "failed">("loading");
  const [recordsFailed, setRecordsFailed] = useState(false);
  const [updateFailed, setUpdateFailed] = useState(false);
  const recordsRequest = useRef(0);

  // Filter & sort state
  const [filter, setFilter] = useState<FilterGroup>(EMPTY_FILTER);
  const [sorts, setSorts] = useState<SortConfig[]>([]);

  // Track whether filter/sort have active values
  const hasFilter = filter.conditions.length > 0;
  const hasSort = sorts.length > 0;

  const fetchObject = useCallback(async (signal?: AbortSignal) => {
    setObjectStatus("loading");
    setObject(null);
    try {
      const res = await fetch(`/api/v1/objects/${slug}`, { signal });
      const data = res.ok ? await res.json() : null;
      if (signal?.aborted) return;
      setObject(data?.data ?? null);
      setObjectStatus(data?.data ? "ready" : res.status === 404 ? "notFound" : "failed");
    } catch {
      if (!signal?.aborted) setObjectStatus("failed");
    }
  }, [slug]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchObject(controller.signal);
    return () => controller.abort();
  }, [fetchObject]);

  // Fetch records when slug, filter, or sorts change
  const fetchRecords = useCallback(async () => {
    const requestId = ++recordsRequest.current;
    setLoading(true);
    setRecordsFailed(false);
    try {
      let response: Response;
      if (hasFilter || hasSort) {
        response = await fetch(`/api/v1/objects/${slug}/records/query`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            limit: 200,
            ...(hasFilter ? { filter } : {}),
            ...(hasSort ? { sorts } : {}),
          }),
        });
      } else {
        response = await fetch(`/api/v1/objects/${slug}/records?limit=200`);
      }
      if (!response.ok) throw new Error("Record query failed");
      const { data } = await response.json();
      if (requestId === recordsRequest.current) {
        setRecords(data.records);
        setTotal(data.pagination.total);
      }
    } catch {
      if (requestId === recordsRequest.current) setRecordsFailed(true);
    } finally {
      if (requestId === recordsRequest.current) setLoading(false);
    }
  }, [slug, filter, sorts, hasFilter, hasSort]);

  useEffect(() => {
    void fetchRecords();
    return () => { ++recordsRequest.current; };
  }, [fetchRecords]);

  const updateRecord = useCallback(
    async (recordId: string, attrSlug: string, value: unknown) => {
      setRecords((prev) =>
        prev.map((r) =>
          r.id === recordId
            ? { ...r, values: { ...r.values, [attrSlug]: value } }
            : r
        )
      );

      setUpdateFailed(false);
      try {
        const res = await fetch(`/api/v1/objects/${slug}/records/${recordId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ values: { [attrSlug]: value } }),
        });
        if (!res.ok) throw new Error("Record update failed");
      } catch {
        setUpdateFailed(true);
        void fetchRecords();
      }
    },
    [slug, fetchRecords]
  );

  const createRecord = useCallback(
    async (values: Record<string, unknown>) => {
      const res = await fetch(`/api/v1/objects/${slug}/records`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ values }),
      });

      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        return payload?.error?.code === "BAD_REQUEST" ? "invalid" as const : "failed" as const;
      }
      void fetchRecords();
      return "created" as const;
    },
    [slug, fetchRecords]
  );

  // Filter helpers
  const removeFilterCondition = useCallback(
    (index: number) => {
      setFilter((prev) => ({
        ...prev,
        conditions: prev.conditions.filter((_, i) => i !== index),
      }));
    },
    []
  );

  const clearFilters = useCallback(() => {
    setFilter(EMPTY_FILTER);
  }, []);

  const clearSorts = useCallback(() => {
    setSorts([]);
  }, []);

  return {
    object,
    records,
    total,
    loading,
    objectStatus,
    recordsFailed,
    updateFailed,
    fetchObject,
    fetchData: fetchRecords,
    updateRecord,
    createRecord,
    setRecords,
    // Filter/sort
    filter,
    setFilter,
    sorts,
    setSorts,
    hasFilter,
    hasSort,
    removeFilterCondition,
    clearFilters,
    clearSorts,
  };
}
