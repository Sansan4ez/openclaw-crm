import { format } from "date-fns";
import { useEffect, useState } from "react";
import { useFormatter, useNow, type DateTimeFormatOptions } from "next-intl";
import { parseCalendarDate, useBrowserTimeZone } from "./record-formats";

const shortDate = { month: "short", day: "numeric" } as const;

/** A date-only API value is a calendar day, not an instant in the browser zone. */
export function deadlineForPicker(value: string | null): Date | null {
  const day = parseCalendarDate(value);
  if (!day) return null;
  const local = new Date(0);
  local.setFullYear(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
  local.setHours(12, 0, 0, 0);
  return local;
}

export function deadlineForApi(value: Date | null): string | null {
  return value ? format(value, "yyyy-MM-dd") : null;
}

export function useDashboardFormats() {
  const f = useFormatter();
  const serverNow = useNow();
  const [browserNow, setBrowserNow] = useState<Date>();
  useEffect(() => {
    setBrowserNow(new Date());
    const timer = setInterval(() => setBrowserNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const now = browserNow ?? serverNow;
  const timeZone = useBrowserTimeZone();
  const date = (value: string | Date, options: DateTimeFormatOptions = shortDate) => {
    const instant = new Date(value);
    return Number.isFinite(instant.valueOf()) ? f.dateTime(instant, { ...options, timeZone }) : "—";
  };
  return {
    now,
    number: f.number,
    date,
    hour: Number(f.dateTime(now, { hour: "numeric", hourCycle: "h23", timeZone })),
    deadline: (value: string | null, options: DateTimeFormatOptions = shortDate) => {
      const day = parseCalendarDate(value);
      return day ? f.dateTime(day, { ...options, timeZone: "UTC" }) : "—";
    },
    relative: (value: string) => {
      const instant = new Date(value);
      return Number.isFinite(instant.valueOf()) ? f.relativeTime(instant, now) : "—";
    },
  };
}
