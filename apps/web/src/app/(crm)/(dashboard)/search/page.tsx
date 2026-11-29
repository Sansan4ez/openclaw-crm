"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Search, Users, Building2, Handshake, List, FileText, Loader2 } from "lucide-react";
import { requireOk, uiErrorKey, type UiErrorKey } from "@/i18n/ui-request";
import type { SearchResult } from "@/services/search";

const objectIcons: Record<string, React.ComponentType<{ className?: string }>> = {
  people: Users,
  companies: Building2,
  deals: Handshake,
};

function SearchResultLink({ result }: { result: SearchResult }) {
  const t = useTranslations("search");
  const Icon = result.type === "list" ? List : (result.objectSlug && objectIcons[result.objectSlug]) || FileText;
  const subtitle = result.type === "record" ? result.subtitle
    : result.objectName ? t("objectListType", { name: result.objectName }) : t("listType");
  return (
    <Link href={result.url} className="flex items-center gap-3 rounded-lg border border-transparent px-3 py-2.5 hover:bg-accent transition-colors">
      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
      <div className="flex-1 overflow-hidden">
        <p className="text-sm font-medium truncate">{result.title}</p>
        <p className="text-xs text-muted-foreground truncate">{subtitle}</p>
      </div>
    </Link>
  );
}

function SearchContent() {
  const t = useTranslations();
  const submittedQuery = useSearchParams().get("q") ?? "";
  const [query, setQuery] = useState(submittedQuery);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(Boolean(submittedQuery.trim()));
  const [error, setError] = useState<UiErrorKey<"failed"> | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => setQuery(submittedQuery), [submittedQuery]);
  useEffect(() => {
    setResults([]);
    setError(null);
    setLoading(Boolean(submittedQuery.trim()));
    if (!submittedQuery.trim()) return;

    const controller = new AbortController();
    const { signal } = controller;
    fetch(`/api/v1/search?q=${encodeURIComponent(submittedQuery)}&limit=50`, { signal })
      .then(requireOk)
      .then((res) => res.json())
      .then(({ data }) => { if (!signal.aborted) setResults(data ?? []); })
      .catch((error) => { if (!signal.aborted) setError(uiErrorKey(error, "failed")); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [submittedQuery, attempt]);

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (query === submittedQuery) {
      setAttempt((value) => value + 1);
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set("q", query);
    window.history.replaceState(null, "", url);
  }

  const lists: SearchResult[] = [];
  const recordsByObject = new Map<string | undefined, SearchResult[]>();
  for (const result of results) {
    if (result.type === "list") {
      lists.push(result);
    } else {
      const group = recordsByObject.get(result.objectName) ?? [];
      group.push(result);
      recordsByObject.set(result.objectName, group);
    }
  }

  return (
    <>
      <form onSubmit={handleSubmit} className="mb-8" role="search">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("search.input")}
            aria-label={t("search.input")}
            autoFocus
            className="w-full rounded-lg border border-input bg-background px-10 py-2.5 text-sm outline-none ring-offset-background placeholder:text-muted-foreground focus:ring-2 focus:ring-ring focus:ring-offset-2"
          />
          {loading && (
            <span role="status" className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span className="sr-only">{t("palette.searching")}</span>
            </span>
          )}
        </div>
      </form>
      {error && (
        <div className="py-8 text-center">
          <p role="alert" className="text-sm text-destructive">{error === "failed" ? t("search.failed") : t(`work.errors.${error}`)}</p>
          <button type="button" className="mt-2 text-sm underline" onClick={() => setAttempt((value) => value + 1)}>{t("common.retry")}</button>
        </div>
      )}
      {submittedQuery.trim() && !loading && !error && results.length === 0 && (
        <div className="text-center py-12 text-muted-foreground" role="status">
          <Search className="h-12 w-12 mx-auto mb-3 opacity-30" />
          <p className="text-lg">{t("search.empty")}</p>
          <p className="text-sm mt-1">{t("search.emptyHint")}</p>
        </div>
      )}
      {[...recordsByObject].map(([name, records]) => (
        <section key={name ?? ""} className="mb-6">
          <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground mb-2 px-1">
            {t("search.group", { name: name ?? t("search.other"), count: records.length })}
          </h2>
          <div className="space-y-1">{records.map((result) => <SearchResultLink key={result.id} result={result} />)}</div>
        </section>
      ))}
      {lists.length > 0 && (
        <section className="mb-6">
          <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground mb-2 px-1">
            {t("search.lists", { count: lists.length })}
          </h2>
          <div className="space-y-1">{lists.map((result) => <SearchResultLink key={result.id} result={result} />)}</div>
        </section>
      )}
    </>
  );
}

export default function SearchPage() {
  const t = useTranslations();
  return (
    <div className="p-6 max-w-4xl mx-auto">
      <h1 className="text-2xl font-semibold mb-6">{t("search.title")}</h1>
      <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
        <SearchContent />
      </Suspense>
    </div>
  );
}
