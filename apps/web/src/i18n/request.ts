import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { withEnglishFallback } from "./catalog";
import { localeCookie, resolveLocale } from "./locale";
import en from "./messages/en.json";
import ru from "./messages/ru.json";

export default getRequestConfig(async () => {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const locale = resolveLocale(cookieStore.get(localeCookie)?.value, requestHeaders.get("accept-language"));
  const messages = locale === "en" ? en : withEnglishFallback(en, ru, (key) => {
    console.warn("crm_locale_missing_message", { locale, key });
  });
  return { locale, messages, timeZone: "UTC", now: new Date() };
});
