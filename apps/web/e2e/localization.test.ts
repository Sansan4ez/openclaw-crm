import assert from "node:assert/strict";
import test from "node:test";
import { createTranslator } from "next-intl";
import en from "../src/i18n/messages/en.json";
import ru from "../src/i18n/messages/ru.json";
import { resolveLocale } from "../src/i18n/locale";
import { withEnglishFallback } from "../src/i18n/catalog";
import { parseCalendarDate, readMoney, sumSingleCurrency } from "../src/i18n/record-formats";
import { validateCatalogs } from "../src/i18n/validate-catalogs";
import { deadlineForApi, deadlineForPicker } from "../src/i18n/dashboard-formats";
import { requireOk, uiErrorKey } from "../src/i18n/ui-request";

test("preference uses a supported cookie, weighted language ranges, then English", () => {
  assert.equal(resolveLocale("en", "ru-RU"), "en");
  assert.equal(resolveLocale("invalid", "en;q=0.4, ru-RU;q=0.9"), "ru");
  assert.equal(resolveLocale(undefined, "RU-ru, en;q=0.8"), "ru");
  assert.equal(resolveLocale(undefined, "ru;q=0, en;q=0.4"), "en");
  assert.equal(resolveLocale(undefined, "ru;q=bad, ru-x-invalid--tag, de, *"), "en");
  assert.equal(resolveLocale(undefined, null), "en");
});

test("English fallback logs the missing key, preserving existing translations", () => {
  const missing: string[] = [];
  const source = { a: { b: "English", c: "Count" } };
  assert.deepEqual(withEnglishFallback(source, { a: { c: "Счётчик", d: "extra" } }, (key) => missing.push(key)), {
    a: { b: "English", c: "Счётчик" },
  });
  assert.deepEqual(missing, ["a.b"]);
});

test("catalog keys and ICU contracts agree, including Russian plural forms", () => {
  assert.deepEqual(validateCatalogs(en, ru, "ru"), []);
  const t = createTranslator({ locale: "ru", messages: ru, namespace: "records" });
  assert.deepEqual([1, 2, 5, 21].map((count) => t("count", { count })), ["1 запись", "2 записи", "5 записей", "21 запись"]);
});

test("catalog validation reports missing, extra, malformed and incompatible messages", () => {
  const errors = validateCatalogs({ missing: "Hello", bad: "Hello", diff: "Hi {name}", rich: "<link>Go</link>" }, {
    extra: "Extra", bad: "{x, plural, one {Missing other}}", diff: "Привет, {user}", rich: "<a>Перейти</a>",
  }, "ru").join("\n");
  assert.match(errors, /ru:missing: missing/);
  assert.match(errors, /ru:extra: extra/);
  assert.match(errors, /ru:bad: invalid ICU/);
  assert.match(errors, /ru:diff: ICU arguments differ/);
  assert.match(errors, /ru:rich: ICU arguments differ/);
});

test("currency totals never combine currency codes and retain zero and legacy USD", () => {
  const usd = { amount: 1, currencyCode: "USD" };
  const eur = { amount: 2, currencyCode: "EUR" };
  assert.equal(sumSingleCurrency([usd, eur]), null);
  assert.deepEqual(sumSingleCurrency([eur, null, { amount: -2, currencyCode: "eur" }]), { amount: 0, currencyCode: "EUR" });
  assert.deepEqual(sumSingleCurrency([usd, { amount: 2 }]), { amount: 3, currencyCode: "USD" });
  assert.equal(sumSingleCurrency([null]), null);
  assert.equal(readMoney({ amount: 2, currencyCode: "invalid" }), null);
});

test("calendar dates retain the stored day and reject invalid dates", () => {
  assert.equal(parseCalendarDate("2026-06-02")?.toISOString(), "2026-06-02T00:00:00.000Z");
  assert.equal(parseCalendarDate("2026-06-02T23:00:00-08:00")?.toISOString(), "2026-06-02T00:00:00.000Z");
  assert.equal(parseCalendarDate("2026-02-30"), null);
});

test("task deadlines round-trip in zones east and west of UTC", () => {
  const originalTz = process.env.TZ;
  try {
    for (const zone of ["America/Los_Angeles", "Asia/Tokyo", "Pacific/Kiritimati"]) {
      process.env.TZ = zone;
      assert.equal(deadlineForApi(new Date(2026, 6, 14)), "2026-07-14", zone);
      const pickerDay = deadlineForPicker("2026-07-14T00:00:00.000Z");
      assert.equal(pickerDay?.getDate(), 14, zone);
      assert.equal(deadlineForApi(pickerDay), "2026-07-14", zone);
    }
    assert.equal(deadlineForApi(deadlineForPicker(null)), null);
  } finally {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  }
});

test("mutation errors use only allow-listed API codes or the action fallback", async () => {
  for (const [code, key] of [["BAD_REQUEST", "invalid"], ["NOT_FOUND", "notFound"], ["UNKNOWN", "saveTask"]]) {
    await assert.rejects(requireOk(Response.json({ error: { code, message: "raw internal detail" } }, { status: 400 })), (error: Error) => {
      assert.equal(uiErrorKey(error, "saveTask"), key);
      assert.doesNotMatch(error.message, /raw internal detail/);
      return true;
    });
  }
});
