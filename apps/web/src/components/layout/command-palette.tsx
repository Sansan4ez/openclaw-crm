"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Command } from "cmdk";
import { useLocale, useTranslations } from "next-intl";
import {
  Search,
  Users,
  Building2,
  Handshake,
  List,
  Home,
  CheckSquare,
  StickyNote,
  Settings,
  FileText,
  ArrowRight,
} from "lucide-react";
import { requireOk, uiErrorKey, type UiErrorKey } from "@/i18n/ui-request";
import type { SearchResult } from "@/services/search";

const OBJECT_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  people: Users,
  companies: Building2,
  deals: Handshake,
};

const PAGE_ITEMS = [
  { id: "home", icon: Home, url: "/home" },
  { id: "tasks", icon: CheckSquare, url: "/tasks" },
  { id: "notes", icon: StickyNote, url: "/notes" },
  { id: "people", icon: Users, url: "/objects/people" },
  { id: "companies", icon: Building2, url: "/objects/companies" },
  { id: "deals", icon: Handshake, url: "/objects/deals" },
  { id: "settings", icon: Settings, url: "/settings" },
] as const;

export function CommandPalette() {
  const t = useTranslations("palette");
  const nav = useTranslations("nav");
  const search = useTranslations("search");
  const errors = useTranslations("work.errors");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<UiErrorKey<"failed"> | null>(null);
  const router = useRouter();

  // Toggle with Ctrl+K / Cmd+K
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Search API call with debounce
  useEffect(() => {
    setResults([]);
    setError(null);
    if (!open || !query.trim()) {
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await requireOk(await fetch(`/api/v1/search?q=${encodeURIComponent(query)}&limit=10`, { signal: controller.signal }));
        const data = await res.json();
        if (!controller.signal.aborted) setResults(data.data ?? []);
      } catch (error) {
        if (!controller.signal.aborted) setError(uiErrorKey(error, "failed"));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  function navigate(url: string) {
    setOpen(false);
    setQuery("");
    setResults([]);
    router.push(url);
  }

  // Reset state when closing
  function handleOpenChange(value: boolean) {
    setOpen(value);
    if (!value) {
      setQuery("");
      setResults([]);
    }
  }

  function getResultIcon(result: SearchResult) {
    if (result.type === "list") return List;
    if (result.objectSlug && OBJECT_ICONS[result.objectSlug]) {
      return OBJECT_ICONS[result.objectSlug];
    }
    return FileText;
  }

  return (
    <Command.Dialog
      open={open}
      onOpenChange={handleOpenChange}
      label={t("label")}
      filter={(value, search, keywords) => {
        if (!value.startsWith("page:")) return 1; // Search API already filters its results.
        const term = search.trim().toLocaleLowerCase(locale);
        return keywords?.some((label) => label.toLocaleLowerCase(locale).includes(term)) ? 1 : 0;
      }}
      className="fixed inset-0 z-50"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/60"
        onClick={() => handleOpenChange(false)}
      />

      {/* Dialog */}
      <div className="fixed left-1/2 top-[20%] z-50 w-full max-w-xl -translate-x-1/2 rounded-xl border border-border bg-background shadow-2xl">
        {/* Search input */}
        <div className="flex items-center gap-2 border-b border-border px-4">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <Command.Input
            value={query}
            onValueChange={setQuery}
            aria-label={t("input")}
            placeholder={t("input")}
            className="flex h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          {loading && (
            <div className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent" />
          )}
        </div>

        {/* Results */}
        {error && <p role="alert" className="px-4 pt-2 text-sm text-destructive">{error === "failed" ? search("failed") : errors(error)}</p>}
        <Command.List className="max-h-80 overflow-y-auto p-2">
          {!error && <Command.Empty className="px-4 py-8 text-center text-sm text-muted-foreground">
            {query.trim()
              ? loading
                ? t("searching")
                : t("empty")
              : t("hint")}
          </Command.Empty>}

          {/* Search results */}
          {results.length > 0 && (
            <Command.Group heading={t("results")} className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground">
              {results.map((result) => {
                const Icon = getResultIcon(result);
                return (
                  <Command.Item
                    key={`${result.type}-${result.id}`}
                    value={`${result.type}:${result.id}`}
                    onSelect={() => navigate(result.url)}
                    className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm aria-selected:bg-accent"
                  >
                    <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <div className="flex flex-1 flex-col overflow-hidden">
                      <span className="truncate font-medium">{result.title}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        {result.type === "record" ? result.subtitle : result.objectName ? search("objectListType", { name: result.objectName }) : search("listType")}
                      </span>
                    </div>
                    <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground opacity-0 group-aria-selected:opacity-100" />
                  </Command.Item>
                );
              })}
            </Command.Group>
          )}

          {/* Quick navigation pages */}
          <Command.Group heading={t("pages")} className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground">
            {PAGE_ITEMS.map((item) => (
              <Command.Item
                key={item.id}
                value={`page:${item.id}`}
                keywords={[nav(item.id)]}
                onSelect={() => navigate(item.url)}
                className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm aria-selected:bg-accent"
              >
                <item.icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span>{nav(item.id)}</span>
              </Command.Item>
            ))}
          </Command.Group>

          {/* Show "View all results" link when there are search results */}
          {query.trim() && results.length > 0 && (
            <Command.Group className="border-t border-border mt-1 pt-1">
              <Command.Item
                value="view-all-results"
                onSelect={() => navigate(`/search?q=${encodeURIComponent(query)}`)}
                className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm aria-selected:bg-accent"
              >
                <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span>
                  {t("viewAll", { query })}
                </span>
              </Command.Item>
            </Command.Group>
          )}
        </Command.List>
      </div>
    </Command.Dialog>
  );
}
