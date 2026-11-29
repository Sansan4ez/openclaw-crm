"use client";

import { useState, useEffect, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useDashboardFormats } from "@/i18n/dashboard-formats";
import { requireOk, uiErrorKey, type UiErrorKey } from "@/i18n/ui-request";
import { RecordDetail } from "@/components/records/record-detail";
import { RelatedRecords } from "@/components/records/related-records";
import { ActivityTimeline } from "@/components/records/activity-timeline";
import { RecordNotes } from "@/components/notes/record-notes";
import { RecordTasks } from "@/components/tasks/record-tasks";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import {
  ArrowLeft,
  Trash2,
  Users,
  Building2,
  Handshake,
  Box,
} from "lucide-react";
import { extractPersonalName } from "@/lib/display-name";

const metadataDate = { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" } as const;

type RecordActionError = UiErrorKey<"loadRecord" | "deleteRecord"> | "update";

interface ObjectData {
  id: string;
  slug: string;
  singularName: string;
  pluralName: string;
  icon: string;
  attributes: any[];
}

interface RecordData {
  id: string;
  objectId: string;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  values: Record<string, unknown>;
}

const iconMap: Record<string, React.ComponentType<{ className?: string }>> = {
  users: Users,
  "building-2": Building2,
  handshake: Handshake,
};

export default function RecordDetailPage() {
  const { slug, recordId } = useParams<{ slug: string; recordId: string }>();
  return <RecordCard key={`${slug}/${recordId}`} slug={slug} recordId={recordId} />;
}

function RecordCard({ slug, recordId }: { slug: string; recordId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const { date } = useDashboardFormats();
  const router = useRouter();
  const endpoint = `/api/v1/objects/${slug}/records/${recordId}`;

  const [object, setObject] = useState<ObjectData | null>(null);
  const [record, setRecord] = useState<RecordData | null>(null);
  const [related, setRelated] = useState<{ related: any[]; forward: any[] }>({
    related: [],
    forward: [],
  });
  const [activities, setActivities] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<RecordActionError | null>(null);
  const [relatedError, setRelatedError] = useState(false);
  const [relatedLoading, setRelatedLoading] = useState(true);
  const [activityError, setActivityError] = useState(false);
  const [activityLoading, setActivityLoading] = useState(true);
  const [tab, setTab] = useState("attributes");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      try {
        const [objRes, recRes] = await Promise.all([
          fetch(`/api/v1/objects/${slug}`, { signal }).then(requireOk),
          fetch(endpoint, { signal }).then(requireOk),
        ]);
        const [obj, rec] = await Promise.all([objRes.json(), recRes.json()]);
        if (!signal.aborted) {
          setObject(obj.data);
          setRecord(rec.data);
        }
      } catch (error) {
        if (!signal.aborted) setError(uiErrorKey(error, "loadRecord"));
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    };
    void load();
    fetch(`${endpoint}/related`, { signal }).then(requireOk).then((res) => res.json())
      .then(({ data }) => { if (!signal.aborted) setRelated(data); })
      .catch(() => { if (!signal.aborted) setRelatedError(true); })
      .finally(() => { if (!signal.aborted) setRelatedLoading(false); });
    return () => controller.abort();
  }, [slug, endpoint]);

  // Refresh the timeline when revisiting it after editing tasks or notes.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    if (tab !== "attributes" && tab !== "activity") return;
    setActivityError(false);
    setActivityLoading(true);
    fetch(`${endpoint}/activity`, { signal }).then(requireOk).then((res) => res.json())
      .then(({ data }) => { if (!signal.aborted) setActivities(data); })
      .catch(() => { if (!signal.aborted) setActivityError(true); })
      .finally(() => { if (!signal.aborted) setActivityLoading(false); });
    return () => controller.abort();
  }, [endpoint, tab]);

  const handleUpdate = useCallback(
    async (attrSlug: string, value: unknown) => {
      setError(null);
      try {
        await requireOk(await fetch(endpoint, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ values: { [attrSlug]: value } }),
        }));
        setRecord((prev) => prev ? { ...prev, values: { ...prev.values, [attrSlug]: value } } : prev);
      } catch (error) {
        setError(uiErrorKey(error, "update"));
      }
    },
    [endpoint]
  );

  const handleDelete = useCallback(async () => {
    if (!confirm(t("recordDetail.deleteConfirm"))) return;
    setDeleting(true);
    setError(null);
    try {
      await requireOk(await fetch(endpoint, { method: "DELETE" }));
      router.push(`/objects/${slug}`);
    } catch (error) {
      setError(uiErrorKey(error, "deleteRecord"));
    } finally {
      setDeleting(false);
    }
  }, [slug, endpoint, router, t]);

  if (loading && !record) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        {t("common.loading")}
      </div>
    );
  }

  if (!object || !record) {
    return (
      <div role="alert" className="flex h-full items-center justify-center text-muted-foreground">
        {!error || error === "notFound" || error === "update" ? t("recordDetail.notFound") : t(`work.errors.${error}`)}
      </div>
    );
  }

  const nameAttr = object.attributes.find((a: any) => a.slug === "name");
  const unnamed = t("records.unnamed");
  let displayName = unnamed;
  if (nameAttr) {
    const val = record.values.name;
    if (nameAttr.type === "personal_name" && val) {
      displayName = extractPersonalName(val) || unnamed;
    } else if (typeof val === "string" && val) {
      displayName = val;
    }
  }

  const ObjIcon = iconMap[object.icon] || Box;

  return (
    <div className="flex h-full">
      {/* Main content */}
      <div className="flex-1 overflow-auto">
        {/* Header */}
        <div className="border-b border-border px-6 py-4">
          <div className="flex items-center gap-3 mb-3">
            <Button asChild variant="ghost" size="icon" className="h-7 w-7">
              <Link href={`/objects/${slug}`} aria-label={t("recordDetail.back")}>
                <ArrowLeft className="h-4 w-4" />
              </Link>
            </Button>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <ObjIcon className="h-4 w-4" />
              <Link href={`/objects/${slug}`} className="hover:text-foreground">
                {object.pluralName}
              </Link>
              <span>/</span>
            </div>
          </div>
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-semibold">{displayName}</h1>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleDelete}
              disabled={deleting}
              className="text-muted-foreground hover:text-destructive"
            >
              <Trash2 className="mr-1 h-4 w-4" />
              {deleting ? t("recordDetail.deleting") : t("work.delete")}
            </Button>
          </div>
        </div>

        {/* Tabs */}
        <div className="px-6 py-4">
          {error && <p role="alert" className="mb-2 text-sm text-destructive">{error === "update" ? t("records.updateFailed") : t(`work.errors.${error}`)}</p>}
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="h-auto max-w-full flex-wrap">
              <TabsTrigger value="attributes">{t("recordDetail.attributes")}</TabsTrigger>
              <TabsTrigger value="notes">{t("nav.notes")}</TabsTrigger>
              <TabsTrigger value="tasks">{t("nav.tasks")}</TabsTrigger>
              <TabsTrigger value="activity">
                {t("recordDetail.activity")}
                {activities.length > 0 && (
                  <span className="ml-1.5 text-xs text-muted-foreground">
                    {format.number(activities.length)}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="related">
                {t("recordDetail.related")}
                {(related.related.length + related.forward.length) > 0 && (
                  <span className="ml-1.5 text-xs text-muted-foreground">
                    {format.number(related.related.length + related.forward.length)}
                  </span>
                )}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="attributes">
              <RecordDetail
                attributes={object.attributes}
                values={record.values}
                onUpdate={handleUpdate}
              />
            </TabsContent>

            <TabsContent value="notes">
              <RecordNotes objectSlug={slug} recordId={recordId} />
            </TabsContent>

            <TabsContent value="tasks">
              <RecordTasks objectSlug={slug} recordId={recordId} recordDisplayName={displayName} />
            </TabsContent>

            <TabsContent value="activity">
              {activityError ? <p role="alert">{t("recordDetail.loadActivity")}</p> :
                activityLoading ? <p role="status">{t("common.loading")}</p> : <ActivityTimeline activities={activities} />}
            </TabsContent>

            <TabsContent value="related">
              {relatedError ? <p role="alert">{t("recordDetail.loadRelated")}</p> :
                relatedLoading ? <p role="status">{t("common.loading")}</p> :
                  <RelatedRecords related={related.related} forward={related.forward} />}
            </TabsContent>
          </Tabs>
        </div>
      </div>

      {/* Right sidebar - metadata */}
      <div className="hidden w-64 shrink-0 border-l border-border lg:block">
        <div className="p-4 space-y-4">
          <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            {t("recordDetail.info")}
          </h3>
          <dl className="space-y-3">
            <MetaItem label={t("recordDetail.id")} value={record.id.slice(0, 8) + "…"} />
            <MetaItem label={t("recordDetail.object")} value={object.singularName} />
            <MetaItem label={t("recordDetail.created")} value={date(record.createdAt, metadataDate)} />
            <MetaItem label={t("recordDetail.updated")} value={date(record.updatedAt, metadataDate)} />
          </dl>
        </div>
      </div>
    </div>
  );
}

function MetaItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm">{value}</dd>
    </div>
  );
}
