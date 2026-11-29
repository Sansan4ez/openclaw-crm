"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { useBrowserTimeZone } from "@/i18n/record-formats";
import type { UiErrorKey } from "@/i18n/ui-request";

export type SettingsError = UiErrorKey<
  | "loadWorkspace" | "saveWorkspace"
  | "loadMembers" | "addMember" | "changeRole" | "removeMember"
  | "loadObjects" | "loadAttributes" | "addAttribute" | "deleteAttribute"
  | "loadKeys" | "createKey" | "revokeKey" | "copy"
  | "loadAI" | "saveAI" | "testAI" | "testNotConfigured" | "invalidAI"
>;

export function SettingsErrorAlert({ error, onDismiss }: { error: SettingsError | null; onDismiss?: () => void }) {
  const t = useTranslations("settings");
  const errors = useTranslations("work.errors");
  if (!error) return null;
  const message = error === "invalid" || error === "unauthorized" || error === "forbidden" || error === "notFound"
    ? errors(error)
    : t(`errors.${error}`);
  return (
    <div role="alert" className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
      {message}
      {onDismiss && <button type="button" onClick={onDismiss} className="ml-2 underline hover:no-underline">{t("dismiss")}</button>}
    </div>
  );
}

export function SettingsLoading() {
  const t = useTranslations("common");
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
      <Loader2 aria-hidden="true" className="h-5 w-5 animate-spin" />
      {t("loading")}
    </div>
  );
}

export function useSettingsDate() {
  const format = useFormatter();
  const timeZone = useBrowserTimeZone();
  return (value: string, long = false) => {
    const date = new Date(value);
    if (!Number.isFinite(date.valueOf())) return "—";
    return format.dateTime(date, {
      year: "numeric", month: long ? "long" : "numeric", day: "numeric", timeZone,
    });
  };
}
