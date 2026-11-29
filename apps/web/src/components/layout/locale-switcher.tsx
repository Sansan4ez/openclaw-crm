"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { setLocale } from "@/i18n/actions";

export function LocaleSwitcher() {
  const locale = useLocale();
  const t = useTranslations("language");
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);

  function changeLocale(value: string) {
    setFailed(false);
    startTransition(async () => {
      try {
        setFailed(!(await setLocale(value)));
      } catch {
        setFailed(true);
      }
    });
  }

  return (
    <div className="relative shrink-0">
      <select
        aria-label={t("label")}
        value={locale}
        disabled={pending}
        onChange={(event) => changeLocale(event.target.value)}
        className="h-8 rounded-md border border-border bg-background px-1.5 text-xs text-foreground"
      >
        <option value="en" lang="en">English</option>
        <option value="ru" lang="ru">Русский</option>
      </select>
      {failed && (
        <p role="alert" className="absolute right-0 z-10 mt-1 w-48 rounded border border-border bg-background p-2 text-xs text-destructive shadow">
          {t("failed")}
        </p>
      )}
    </div>
  );
}
