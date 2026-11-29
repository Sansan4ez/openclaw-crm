import { test, expect, type Page } from "@playwright/test";

const session = {
  user: { id: "user-1", name: "Alex", email: "alex@example.com", emailVerified: true },
  session: { id: "session-1", userId: "user-1", expiresAt: "2037-01-01T00:00:00Z", token: "localization-fixture" },
};
const workspaces = [
  { id: "workspace-1", name: "Acme Studio", slug: "acme", role: "admin" },
  { id: "workspace-2", name: "Other workspace", slug: "other", role: "member" },
];
const dealObject = {
  id: "obj-deals", slug: "deals", singularName: "Custom Deal", pluralName: "Custom Pipeline",
  attributes: [
    { id: "field-1", slug: "name", title: "Opportunity name", type: "text", isRequired: true },
    { id: "field-2", slug: "value", title: "Contract value", type: "currency" },
    { id: "field-3", slug: "stage", title: "Current stage", type: "status", statuses: [{ id: "stage-1", title: "Custom Stage", color: "#444444", isActive: true }] },
    { id: "field-4", slug: "closing", title: "Closing Day", type: "date" },
  ],
};
const usdDeal = { id: "deal-1", values: { name: "First contract", stage: "stage-1", value: { amount: 1234.5, currencyCode: "USD" }, closing: "2026-07-14" } };
const eurDeal = { id: "deal-2", values: { name: "Second contract", stage: "stage-1", value: { amount: 900, currencyCode: "EUR" }, closing: null } };

test("CRM locale is negotiated in SSR while public routes and API contracts stay unchanged", async ({ request }) => {
  test.setTimeout(90_000);
  for (const [language, cookie, expected] of [
    ["ru-RU, en;q=0.8", "", "ru"],
    ["de-DE", "", "en"],
    ["ru", "crm_locale=en", "en"],
    ["ru", "crm_locale=unknown", "ru"],
  ]) {
    const response = await request.get("/login", { headers: { "Accept-Language": language, Cookie: cookie } });
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain(`<html lang="${expected}">`);
    expect(response.headers()["cache-control"]).toContain("no-store");
  }

  for (const path of ["/", "/blog", "/compare", "/docs"]) {
    const response = await request.get(path, { headers: { "Accept-Language": "ru", Cookie: "crm_locale=ru" } });
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('property="og:locale" content="en_US"');
  }
  for (const [path, type] of [["/robots.txt", "text/plain"], ["/sitemap.xml", "application/xml"], ["/opengraph-image", "image/png"], ["/twitter-image", "image/png"], ["/openapi.json", "application/json"]]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(200);
    expect(response.headers()["content-type"]).toContain(type);
  }
  const api = await request.get("/api/v1/workspace", { headers: { Cookie: "crm_locale=ru" }, maxRedirects: 0 });
  expect(api.status()).toBe(401);
  expect((await api.json()).error.code).toBe("UNAUTHORIZED");
  const protectedRoute = await request.get("/objects/deals", { maxRedirects: 0 });
  expect(protectedRoute.status()).toBe(307);
  const redirect = new URL(protectedRoute.headers().location, protectedRoute.url());
  expect(redirect.pathname).toBe("/login");
  expect(redirect.searchParams.get("redirect")).toBe("/objects/deals");
});

function mockWorkspaceAndRecords(page: Page) {
  let records = [usdDeal, eurDeal];
  let failLoad = false;
  let signedIn = false;
  const created: object[] = [];
  return {
    setRecords(next: typeof records) { records = next; },
    failNextLoad() { failLoad = true; },
    created,
    async install() {
      // Browser API fixtures only; navigation, middleware, SSR and the locale action are real.
      await page.route("**/api/**", async (route) => {
        const { pathname } = new URL(route.request().url());
        const method = route.request().method();
        if (pathname === "/api/auth/sign-in/email") {
          signedIn = true;
          return route.fulfill({ json: { user: session.user, token: session.session.token }, headers: { "Set-Cookie": "better-auth.session_token=localization-fixture; Path=/; HttpOnly" } });
        }
        if (pathname === "/api/auth/get-session") return route.fulfill({ json: signedIn ? session : null });
        if (pathname === "/api/auth/sign-out") {
          signedIn = false;
          return route.fulfill({ json: { success: true }, headers: { "Set-Cookie": "better-auth.session_token=; Path=/; Max-Age=0" } });
        }
        if (pathname === "/api/v1/workspaces") return route.fulfill({ json: { data: workspaces } });
        if (pathname === "/api/v1/workspaces/switch") {
          const { workspaceId } = route.request().postDataJSON();
          return route.fulfill({ json: { data: { workspaceId } }, headers: { "Set-Cookie": `active-workspace-id=${workspaceId}; Path=/` } });
        }
        if (pathname === "/api/v1/objects/deals") return route.fulfill({ json: { data: dealObject } });
        if (pathname === "/api/v1/objects/deals/records" && method === "POST") {
          const body = route.request().postDataJSON();
          if (body.values.name === "Invalid") return route.fulfill({ status: 400, json: { error: { code: "BAD_REQUEST", message: "raw server detail" } } });
          created.push(body);
          return route.fulfill({ status: 201, json: { data: {} } });
        }
        if (pathname === "/api/v1/objects/deals/records" || pathname === "/api/v1/objects/deals/records/query") {
          if (failLoad) {
            failLoad = false;
            return route.fulfill({ status: 500, json: { error: { code: "INTERNAL_ERROR", message: "raw server detail" } } });
          }
          return route.fulfill({ json: { data: { records, pagination: { total: records.length } } } });
        }
        if (pathname === "/api/v1/tasks") return route.fulfill({ json: { data: { tasks: [] } } });
        if (pathname === "/api/v1/notes") return route.fulfill({ json: { data: { notes: [] } } });
        if (pathname === "/api/v1/notifications") return route.fulfill({ json: { data: { unreadCount: 0 } } });
        return route.fulfill({ json: { data: [] } });
      });
    },
  };
}

test.describe("localized CRM workflow", () => {
  test.describe.configure({ timeout: 60_000 });
  test.use({ locale: "en-US", timezoneId: "America/Los_Angeles" });

  test("keeps language through login and workspace selection; translates commands and record controls", async ({ page, context }) => {
    const hydrationErrors: string[] = [];
    page.on("pageerror", (error) => hydrationErrors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" && /hydrat/i.test(message.text())) hydrationErrors.push(message.text());
    });
    const api = mockWorkspaceAndRecords(page);
    await api.install();
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/login?redirect=%2Fobjects%2Fdeals");
    await page.getByLabel("Interface language").selectOption("ru");
    await expect(page.locator("html")).toHaveAttribute("lang", "ru");
    await expect(page).toHaveURL(/\/login\?redirect=%2Fobjects%2Fdeals$/);
    await expect(page.getByRole("heading", { name: "Вход в CRM" })).toBeVisible();
    expect((await context.cookies()).find(({ name }) => name === "crm_locale")).toMatchObject({ value: "ru", path: "/", httpOnly: true, sameSite: "Lax" });
    await page.getByLabel("Электронная почта", { exact: true }).fill("alex@example.com");
    await page.getByLabel("Пароль", { exact: true }).fill("test-password");
    await page.getByRole("button", { name: "Войти", exact: true }).click();
    await expect(page).toHaveURL(/\/select-workspace$/);
    await expect(page.getByText("Выберите рабочее пространство", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /Acme Studio/ }).click();
    await expect(page).toHaveURL(/\/home$/, { timeout: 20_000 });
    await page.getByRole("button", { name: "Поиск…", exact: true }).click();
    await page.getByPlaceholder("Поиск записей, списков и команд…").fill("СДЕЛКИ");
    await page.getByRole("option", { name: "Сделки", exact: true }).click();
    await expect(page).toHaveURL(/\/objects\/deals$/, { timeout: 20_000 });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "ru");
    await expect(page.getByRole("heading", { name: "Custom Pipeline" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Opportunity name" })).toBeVisible();
    await expect(page.getByText("2 записи", { exact: true })).toBeVisible();
    await expect(page.getByText("14.07.2026", { exact: true })).toBeVisible();
    const usdRu = new Intl.NumberFormat("ru", { style: "currency", currency: "USD" }).format(1234.5);
    await expect(page.getByText(usdRu, { exact: true })).toBeVisible();
    expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(375);
    const filter = page.getByRole("button", { name: "Фильтр", exact: true });
    await filter.click();
    const filterHeading = page.getByRole("heading", { name: "Фильтры" });
    await expect(filterHeading).toBeVisible();
    expect((await filterHeading.boundingBox())!.x).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Escape");
    await expect(filter).toHaveAttribute("aria-expanded", "false");

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole("button", { name: "Доска", exact: true }).click();
    await expect(page.locator('[data-column-id="stage-1"]').getByText("Custom Stage")).toBeVisible();
    await expect(page.getByText("Second contract", { exact: true })).toBeVisible();
    await expect(page.getByTestId("column-total")).toHaveCount(0);
    api.setRecords([eurDeal]);
    await page.getByRole("button", { name: "Обновить записи" }).click();
    await expect(page.getByTestId("column-total")).toHaveText(new Intl.NumberFormat("ru", { style: "currency", currency: "EUR" }).format(900));

    await page.getByRole("button", { name: "Таблица", exact: true }).click();
    await page.getByRole("button", { name: "Фильтр", exact: true }).click();
    await expect(page.getByRole("button", { name: "Добавить фильтр" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Сортировка", exact: true }).click();
    await expect(page.getByRole("button", { name: "Добавить сортировку" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Новая запись", exact: true }).first().click();
    const dialog = page.getByRole("dialog", { name: "Новая запись" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("group", { name: /Opportunity name/ }).getByRole("textbox").fill("Invalid");
    await dialog.getByRole("button", { name: "Создать", exact: true }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Проверьте поля и попробуйте ещё раз.");
    await dialog.getByRole("group", { name: /Opportunity name/ }).getByRole("textbox").fill("New deal");
    await dialog.getByRole("button", { name: "Создать", exact: true }).click();
    await expect(dialog).not.toBeVisible();
    expect(api.created).toEqual([{ values: { name: "New deal" } }]);

    api.failNextLoad();
    await page.getByRole("button", { name: "Обновить записи" }).click();
    await expect(page.getByText("Не удалось загрузить записи.", { exact: true })).toHaveAttribute("role", "alert");
    api.setRecords([]);
    await page.getByRole("button", { name: "Повторить" }).click();
    await expect(page.getByText("Нет записей для отображения.")).toBeVisible();
    api.setRecords([usdDeal]);
    await page.getByRole("button", { name: "Обновить записи" }).click();
    await expect(page.getByText(usdRu, { exact: true })).toBeVisible();

    await page.getByLabel("Язык интерфейса").selectOption("en");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page).toHaveURL(/\/objects\/deals$/);
    await expect(page.getByText("$1,234.50", { exact: true })).toBeVisible();
    await expect(page.getByText("7/14/2026", { exact: true })).toBeVisible();
    expect((await context.cookies()).find(({ name }) => name === "active-workspace-id")?.value).toBe("workspace-1");
    await page.getByLabel("Interface language").selectOption("ru");
    await page.getByRole("button", { name: "Выйти" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "ru");
    expect(hydrationErrors).toEqual([]);
  });
});

test("login errors use localized messages rather than provider details", async ({ page }) => {
  let code = "INVALID_EMAIL_OR_PASSWORD";
  await page.route("**/api/auth/get-session", (route) => route.fulfill({ json: null }));
  await page.route("**/api/auth/sign-in/email", (route) => route.fulfill({ status: code === "INVALID_EMAIL_OR_PASSWORD" ? 401 : 500, json: { code, message: "raw provider detail" } }));
  await page.goto("/login?error=keycloak");
  await page.getByLabel("Interface language").selectOption("ru");
  const alert = page.locator("form [role=alert]");
  await expect(alert).toContainText("Не удалось войти через Keycloak.");
  await page.getByLabel("Электронная почта", { exact: true }).fill("alex@example.com");
  await page.getByLabel("Пароль", { exact: true }).fill("test-password");
  const submit = page.getByRole("button", { name: "Войти", exact: true });
  await submit.click();
  await expect(alert).toHaveText("Неверная почта или пароль.");
  code = "UNKNOWN_PROVIDER_ERROR";
  await submit.click();
  await expect(alert).toHaveText("Не удалось войти. Попробуйте ещё раз.");
});
