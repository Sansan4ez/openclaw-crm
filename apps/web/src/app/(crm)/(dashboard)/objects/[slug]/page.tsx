"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useObjectRecords } from "@/hooks/use-object-records";
import { RecordTable } from "@/components/records/record-table";
import { RecordKanban } from "@/components/records/record-kanban";
import { RecordCreateModal } from "@/components/records/record-create-modal";
import { FilterBuilder } from "@/components/filters/filter-builder";
import { FilterBar } from "@/components/filters/filter-bar";
import { SortBuilder } from "@/components/filters/sort-builder";
import { Popover } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { CSVImportModal } from "@/components/records/csv-import-modal";
import { generateCSV, downloadCSV } from "@/lib/csv-utils";
import {
  Plus,
  RefreshCw,
  Table2,
  Kanban,
  Filter,
  ArrowUpDown,
  Download,
  Upload,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useFormatter, useTranslations } from "next-intl";

export default function ObjectPage() {
  const { slug } = useParams<{ slug: string }>();
  return <ObjectRecords key={slug} slug={slug} />;
}

function ObjectRecords({ slug }: { slug: string }) {
  const t = useTranslations("records");
  const common = useTranslations("common");
  const format = useFormatter();
  const router = useRouter();

  const {
    object,
    records,
    total,
    loading,
    objectStatus,
    recordsFailed,
    updateFailed,
    fetchObject,
    fetchData,
    updateRecord,
    createRecord,
    setRecords,
    filter,
    setFilter,
    sorts,
    setSorts,
    hasFilter,
    hasSort,
    removeFilterCondition,
    clearFilters,
    clearSorts,
  } = useObjectRecords(slug);

  const [view, setView] = useState<"table" | "board">("table");
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);

  // Auto-detect if board view is available (has a status attribute)
  const statusAttr = object?.attributes.find((a) => a.type === "status");
  const hasBoardView = !!statusAttr;

  if (!object) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-muted-foreground">
        <p role={objectStatus === "loading" ? "status" : "alert"}>
          {objectStatus === "loading" ? common("loading") : t(objectStatus === "notFound" ? "objectNotFound" : "objectFailed")}
        </p>
        {objectStatus === "failed" && <Button variant="outline" onClick={() => void fetchObject()}>{common("retry")}</Button>}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="relative flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold">{object.pluralName}</h1>
          <span className="text-sm text-muted-foreground">
            {!loading && !recordsFailed && t("count", { count: total })}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Filter button */}
          <Popover
            open={filterOpen}
            onOpenChange={setFilterOpen}
            positionRelativeToTrigger={false}
            align="end"
            className="right-4 max-w-[calc(100%-2rem)]"
            trigger={
              <Button
                variant="ghost"
                size="sm"
                aria-expanded={filterOpen}
                className={cn(
                  "text-xs gap-1",
                  hasFilter && "text-primary"
                )}
              >
                <Filter className="h-3.5 w-3.5" />
                {t("filter")}
                {hasFilter && (
                  <span className="ml-0.5 rounded-full bg-primary/20 px-1.5 text-[10px] text-primary">
                    {format.number(filter.conditions.length)}
                  </span>
                )}
              </Button>
            }
          >
            <FilterBuilder
              attributes={object.attributes as any}
              filter={filter}
              onChange={setFilter}
              onClose={() => setFilterOpen(false)}
            />
          </Popover>

          {/* Sort button */}
          <Popover
            open={sortOpen}
            onOpenChange={setSortOpen}
            positionRelativeToTrigger={false}
            align="end"
            className="right-4 max-w-[calc(100%-2rem)]"
            trigger={
              <Button
                variant="ghost"
                size="sm"
                aria-expanded={sortOpen}
                className={cn(
                  "text-xs gap-1",
                  hasSort && "text-primary"
                )}
              >
                <ArrowUpDown className="h-3.5 w-3.5" />
                {t("sort")}
                {hasSort && (
                  <span className="ml-0.5 rounded-full bg-primary/20 px-1.5 text-[10px] text-primary">
                    {format.number(sorts.length)}
                  </span>
                )}
              </Button>
            }
          >
            <SortBuilder
              attributes={object.attributes as any}
              sorts={sorts}
              onChange={setSorts}
              onClose={() => setSortOpen(false)}
            />
          </Popover>

          {/* View toggle */}
          {hasBoardView && (
            <div className="flex items-center rounded-md border border-border">
              <button
                onClick={() => setView("table")}
                aria-pressed={view === "table"}
                className={cn(
                  "flex items-center gap-1 px-2.5 py-1 text-xs transition-colors rounded-l-md",
                  view === "table"
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Table2 className="h-3.5 w-3.5" />
                {t("table")}
              </button>
              <button
                onClick={() => setView("board")}
                aria-pressed={view === "board"}
                className={cn(
                  "flex items-center gap-1 px-2.5 py-1 text-xs transition-colors rounded-r-md",
                  view === "board"
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Kanban className="h-3.5 w-3.5" />
                {t("board")}
              </button>
            </div>
          )}

          {/* Import / Export */}
          <Button
            variant="ghost"
            size="sm"
            className="text-xs gap-1"
            onClick={() => {
              const csv = generateCSV(records, object.attributes as any);
              downloadCSV(csv, `${object.pluralName.toLowerCase()}.csv`);
            }}
          >
            <Download className="h-3.5 w-3.5" />
            {t("export")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-xs gap-1"
            onClick={() => setImportOpen(true)}
          >
            <Upload className="h-3.5 w-3.5" />
            {t("import")}
          </Button>

          <Button variant="ghost" size="icon" aria-label={t("refresh")} onClick={fetchData} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="mr-1 h-4 w-4" />
            {t("newRecord")}
          </Button>
        </div>
      </div>

      {/* Active filter bar */}
      {hasFilter && (
        <div className="border-b border-border/50 px-4 py-1.5">
          <FilterBar
            filter={filter}
            attributes={object.attributes as any}
            onRemoveCondition={removeFilterCondition}
            onClearAll={clearFilters}
          />
        </div>
      )}

      {/* Active sort indicator */}
      {hasSort && (
        <div className="border-b border-border/50 px-4 py-1.5 flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{t("sortedBy")}</span>
          {sorts.map((sort, i) => {
            const attr = object.attributes.find((a) => a.slug === sort.attribute);
            return (
              <span key={i} className="text-xs">
                {i > 0 && <span className="text-muted-foreground mr-1">,</span>}
                <span className="font-medium">{attr?.title ?? sort.attribute}</span>
                <span className="text-muted-foreground ml-1">
                  {sort.direction === "asc" ? "\u2191" : "\u2193"}
                </span>
              </span>
            );
          })}
          <button
            onClick={clearSorts}
            className="text-xs text-muted-foreground hover:text-foreground ml-2"
          >
            {common("clear")}
          </button>
        </div>
      )}

      {updateFailed && <p role="alert" className="px-4 py-2 text-sm text-destructive">{t("updateFailed")}</p>}
      {/* Content */}
      <div className="flex-1 overflow-hidden">
        {loading ? (
          <p role="status" className="p-4 text-sm text-muted-foreground">{common("loading")}</p>
        ) : recordsFailed ? (
          <div className="space-y-2 p-4">
            <p role="alert" className="text-sm text-destructive">{t("loadFailed")}</p>
            <Button variant="outline" onClick={fetchData}>{common("retry")}</Button>
          </div>
        ) : view === "table" ? (
          <RecordTable
            attributes={object.attributes as any}
            records={records}
            onUpdateRecord={updateRecord}
            onCreateRecord={() => setCreateOpen(true)}
            objectSlug={slug}
          />
        ) : (
          <RecordKanban
            attributes={object.attributes as any}
            records={records}
            statusAttributeSlug={statusAttr!.slug}
            onMoveRecord={(recordId, newStatusId) =>
              updateRecord(recordId, statusAttr!.slug, newStatusId)
            }
            onReorder={(orderedIds) => {
              // Optimistic local reorder: sort records in orderedIds
              // into the specified order while keeping all others stable
              const orderMap = new Map(orderedIds.map((id, i) => [id, i]));
              setRecords((prev) =>
                [...prev].sort((a, b) => {
                  const aIdx = orderMap.get(a.id);
                  const bIdx = orderMap.get(b.id);
                  if (aIdx !== undefined && bIdx !== undefined) return aIdx - bIdx;
                  return 0;
                })
              );
              // Persist to server
              fetch(`/api/v1/objects/${slug}/records/reorder`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ recordIds: orderedIds }),
              });
            }}
            onClickRecord={(recordId) =>
              router.push(`/objects/${slug}/${recordId}`)
            }
          />
        )}
      </div>

      {/* Create modal */}
      <RecordCreateModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSubmit={createRecord}
        attributes={object.attributes as any}
        objectName={object.singularName}
      />

      {/* Import modal */}
      <CSVImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        objectSlug={slug}
        objectName={object.singularName}
        attributes={object.attributes as any}
        onImportComplete={fetchData}
      />
    </div>
  );
}
