"use server";

import { cookies, headers } from "next/headers";
import { isLocale, localeCookie } from "./locale";

export async function setLocale(locale: string): Promise<boolean> {
  if (!isLocale(locale)) return false;
  const requestHeaders = await headers();
  const protocol = requestHeaders.get("x-forwarded-proto")?.split(",")[0].trim();
  const appUrl = process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL;
  const secure = protocol === "https" || appUrl?.trim().startsWith("https://") === true;
  (await cookies()).set(localeCookie, locale, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 365 * 24 * 60 * 60,
  });
  return true;
}
