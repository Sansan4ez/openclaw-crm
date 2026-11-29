import { useEffect, useState } from "react";
import { useFormatter } from "next-intl";

export type Money = { amount: number; currencyCode: string };

export function readMoney(value: unknown): Money | null {
  if (typeof value !== "object" || value === null) return null;
  const { amount, currencyCode } = value as Partial<Money>;
  if (typeof amount !== "number" || !Number.isFinite(amount)) return null;
  const code = currencyCode || "USD";
  return typeof code === "string" && /^[a-z]{3}$/i.test(code)
    ? { amount, currencyCode: code.toUpperCase() }
    : null;
}

export function sumSingleCurrency(values: unknown[]): Money | null {
  let currencyCode: string | undefined;
  let amount = 0;
  for (const value of values) {
    if (value == null) continue;
    const money = readMoney(value);
    if (!money || (currencyCode && money.currencyCode !== currencyCode)) return null;
    currencyCode = money.currencyCode;
    amount += money.amount;
  }
  return currencyCode && Number.isFinite(amount) ? { currencyCode, amount } : null;
}

const dateOptions = { year: "numeric", month: "numeric", day: "numeric" } as const;

export function parseCalendarDate(value: unknown): Date | null {
  const day = typeof value === "string" ? value.match(/^(\d{4}-\d{2}-\d{2})(?:$|T)/)?.[1] : undefined;
  if (!day) return null;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().startsWith(day) ? date : null;
}

export function useRecordFormats() {
  const format = useFormatter();
  return {
    number: format.number,
    money: ({ amount, currencyCode }: Money) => format.number(amount, { style: "currency", currency: currencyCode }),
    date: (value: unknown) => {
      const date = parseCalendarDate(value);
      return date ? format.dateTime(date, { ...dateOptions, timeZone: "UTC" }) : "—";
    },
  };
}

export function useBrowserTimeZone() {
  // Keep SSR and the first client render in UTC, then use the browser setting.
  const [timeZone, setTimeZone] = useState("UTC");
  useEffect(() => { setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"); }, []);
  return timeZone;
}

export function formatTimestamp(format: ReturnType<typeof useFormatter>, value: unknown, timeZone: string) {
  const date = new Date(String(value));
  return Number.isFinite(date.valueOf())
    ? format.dateTime(date, { ...dateOptions, hour: "numeric", minute: "2-digit", second: "2-digit", timeZone })
    : "—";
}
