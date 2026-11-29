export const locales = ["en", "ru"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "en";
export const localeCookie = "crm_locale";

export function isLocale(value: unknown): value is Locale {
  return locales.some((locale) => locale === value);
}

export function resolveLocale(cookie: string | undefined, acceptLanguage: string | null): Locale {
  if (isLocale(cookie)) return cookie;

  const preferences = (acceptLanguage ?? "").split(",").flatMap((entry) => {
    const [tag, weight, ...extra] = entry.trim().split(";");
    const locale = tag.toLowerCase().split("-")[0];
    if (!isLocale(locale) || !/^[a-z]{2}(?:-[a-z\d]{1,8})*$/i.test(tag) || extra.length) return [];
    const match = weight?.trim().match(/^q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/i);
    if (weight !== undefined && !match) return [];
    const quality = match ? Number(match[1]) : 1;
    return quality > 0 ? [{ locale, quality }] : [];
  });
  return preferences.sort((a, b) => b.quality - a.quality)[0]?.locale ?? defaultLocale;
}
