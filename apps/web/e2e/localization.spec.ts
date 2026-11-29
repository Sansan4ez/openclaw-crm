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
    await expect(page.getByRole("heading", { name: /^(Доброе утро|Добрый день|Добрый вечер), Alex$/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Мои задачи" })).toBeVisible();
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

test.use({ timezoneId: "Asia/Tokyo" });

for (const locale of ["en", "ru"] as const) {
  test(`RFC-0003 phase 1: tasks, notes and notifications (${locale})`, async ({ page, context, baseURL }) => {
    test.setTimeout(90_000);
    const label = (en: string, ru: string) => locale === "en" ? en : ru;
    const hydrationErrors: string[] = [];
    page.on("pageerror", (error) => hydrationErrors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" && /hydrat/i.test(message.text())) hydrationErrors.push(message.text());
    });
    await context.addCookies([
      { name: "crm_locale", value: locale, url: baseURL! },
      { name: "better-auth.session_token", value: "localization-fixture", url: baseURL! },
      { name: "active-workspace-id", value: "workspace-1", url: baseURL! },
    ]);
    await page.setViewportSize({ width: 375, height: 812 });

    const record = { recordId: "record-1", displayName: "АО Север & Co", objectName: "Custom contacts", objectSlug: "people" };
    const now = new Date().toISOString();
    const legacy = { id: "legacy", type: "legacy_event", title: "Original event <example>", body: "Сохранённый текст & details", url: null, isRead: false, createdAt: new Date(Date.now() - 300_000).toISOString() };
    const second = { ...legacy, id: "second", title: "Second original event", body: null };
    const notifications = [legacy, second];
    const taskWrites: { content: string; deadline: string | null; recordIds: string[]; assigneeIds: string[] }[] = [];
    const note = { id: "note-1", ...record, recordDisplayName: record.displayName, title: "", content: null as unknown, createdAt: now, updatedAt: now };
    let noteExists = false;
    let taskExists = false;
    let rejectTask = true;
    let rejectMark = true;
    let failHomeNotes = true;
    const byTotal = <T,>(items: T[]) => ({ pagination: { total: items.length } });

    await page.route("**/api/**", (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      const method = route.request().method();
      const data = (value: unknown) => route.fulfill({ json: { data: value } });
      const failure = (code: string, status: number) => route.fulfill({ status, json: { error: { code, message: "raw internal detail" } } });
      if (path === "/api/auth/get-session") return route.fulfill({ json: session });
      if (path === "/api/v1/workspaces") return data(workspaces);
      if (path === "/api/v1/records/browse") return data([record]);
      if (path === "/api/v1/workspace-members") return data([{ userId: session.user.id, userName: session.user.name }]);
      if (path === "/api/v1/objects/people/records") return data({ records: [record], ...byTotal([record]) });
      if (path === "/api/v1/tasks" && method === "GET") {
        const tasks = taskExists ? [{ ...taskWrites.at(-1), deadline: `${taskWrites.at(-1)!.deadline}T00:00:00.000Z`, id: "task-1", isCompleted: false, linkedRecords: [], assignees: [] }] : [];
        return data({ tasks, ...byTotal(tasks) });
      }
      if (path === "/api/v1/tasks" || path === "/api/v1/tasks/task-1") {
        if (method === "DELETE") {
          taskExists = false;
          return data({ deleted: true });
        }
        if (rejectTask) {
          rejectTask = false;
          return failure("BAD_REQUEST", 400);
        }
        taskWrites.push(route.request().postDataJSON());
        taskExists = true;
        return data({ id: "task-1" });
      }
      if (path === "/api/v1/notes") {
        if (url.searchParams.get("limit") === "5" && failHomeNotes) {
          failHomeNotes = false;
          return failure("UNKNOWN", 500);
        }
        const notes = noteExists ? [note] : [];
        return data({ notes, ...byTotal(notes) });
      }
      if (path === "/api/v1/objects/people/records/record-1/notes") {
        noteExists = true;
        return data(note);
      }
      if (path === "/api/v1/notes/note-1") {
        if (method === "PATCH") Object.assign(note, route.request().postDataJSON());
        if (method === "DELETE") noteExists = false;
        return data(note);
      }
      if (path === "/api/v1/notifications") return data({ notifications, unreadCount: notifications.filter((n) => !n.isRead).length });
      if (path === "/api/v1/notifications/legacy") {
        if (rejectMark) {
          rejectMark = false;
          return failure("UNKNOWN", 500);
        }
        legacy.isRead = true;
        return data(legacy);
      }
      if (path === "/api/v1/notifications/mark-all-read") {
        notifications.forEach((n) => { n.isRead = true; });
        return data({});
      }
      return data([]);
    });

    await page.goto("/home");
    await expect(page.getByRole("heading", { name: locale === "en" ? /^Good (morning|afternoon|evening), Alex$/ : /^(Доброе утро|Добрый день|Добрый вечер), Alex$/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: label("My Tasks", "Мои задачи") })).toBeVisible();
    await expect(page.locator('p[role="alert"]')).toHaveText(label("Could not load notes.", "Не удалось загрузить заметки."));
    await expect(page.getByText(record.displayName, { exact: true })).toBeVisible();
    await expect(page.getByText(record.objectName, { exact: true })).toBeVisible();
    expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(375);

    await page.goto("/tasks");
    await expect(page.getByText(label("No tasks yet", "Задач пока нет"))).toBeVisible();
    await page.getByRole("button", { name: label("New task", "Новая задача"), exact: true }).first().press("Enter");
    const dialog = page.getByRole("dialog");
    const taskContent = dialog.getByRole("textbox", { name: label("What needs to be done?", "Что нужно сделать?") });
    await taskContent.fill("Связаться с Alice & Co");
    await dialog.getByRole("button", { name: label("No date", "Без даты"), exact: true }).click();
    await expect(dialog.getByRole("button", { name: label("Next month", "Следующий месяц") })).toBeVisible();
    await dialog.getByRole("button", { name: label("Tomorrow", "Завтра"), exact: true }).click();
    const save = dialog.getByRole("button", { name: label("Save", "Сохранить"), exact: true });
    await save.click();
    await expect(dialog.getByRole("alert")).toHaveText(label("Check the fields and try again.", "Проверьте поля и попробуйте ещё раз."));
    await expect(dialog.getByText("raw internal detail")).toHaveCount(0);
    await save.click();
    await expect(dialog).not.toBeVisible();
    const tomorrow = await page.evaluate(() => {
      const day = new Date();
      day.setDate(day.getDate() + 1);
      return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
    });
    expect(taskWrites[0]).toMatchObject({ content: "Связаться с Alice & Co", deadline: tomorrow });
    const editTask = page.getByRole("button", { name: label("Edit task: Связаться с Alice & Co", "Редактировать задачу: Связаться с Alice & Co") });
    await editTask.press("Enter");
    await expect(dialog.getByRole("button", { name: label("Tomorrow", "Завтра"), exact: true })).toBeVisible();
    await taskContent.fill("Связаться с Alice & Co завтра");
    await save.click();
    await expect(dialog).not.toBeVisible();
    expect(taskWrites[1]).toMatchObject({ content: "Связаться с Alice & Co завтра", deadline: tomorrow });
    await page.getByRole("button", { name: label("Edit task: Связаться с Alice & Co завтра", "Редактировать задачу: Связаться с Alice & Co завтра") }).press("Enter");
    await dialog.getByRole("button", { name: label("Delete", "Удалить"), exact: true }).click();
    await expect(page.getByText(label("No tasks yet", "Задач пока нет"))).toBeVisible();

    await page.goto("/notes");
    await expect(page.getByText(label("No notes yet", "Заметок пока нет"))).toBeVisible();
    await page.getByRole("button", { name: label("New note", "Новая заметка") }).click();
    await dialog.getByRole("button", { name: /АО Север & Co/ }).press("Enter");
    const title = dialog.getByRole("textbox", { name: label("Untitled note", "Заметка без названия") });
    await title.fill("Сводка / Alex");
    await dialog.getByRole("textbox", { name: label("Note text", "Текст заметки") }).fill("Текст & details");
    await expect(dialog.getByRole("button", { name: label("Bold", "Полужирный") })).toBeVisible();
    await dialog.getByRole("button", { name: label("Close", "Закрыть"), exact: true }).click();
    await expect(dialog).not.toBeVisible();
    expect(note.content).toMatchObject({ content: [{ content: [{ text: "Текст & details" }] }] });
    await page.getByRole("button", { name: /Сводка \/ Alex/ }).press("Enter");
    await expect(title).toHaveValue("Сводка / Alex");
    await expect(dialog.getByRole("textbox", { name: label("Note text", "Текст заметки") })).toHaveText("Текст & details");
    await title.fill("Сводка / Alex v2");
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    expect(note.title).toBe("Сводка / Alex v2");
    await page.getByRole("button", { name: /Сводка \/ Alex v2/ }).press("Enter");
    await dialog.getByRole("button", { name: label("Note actions", "Действия с заметкой") }).click();
    await dialog.getByRole("button", { name: label("Delete note", "Удалить заметку") }).click();
    await expect(page.getByText(label("No notes yet", "Заметок пока нет"))).toBeVisible();

    await page.goto("/notifications");
    await expect(page.getByText(legacy.title, { exact: true })).toBeVisible();
    await expect(page.getByText(legacy.body!, { exact: true })).toBeVisible();
    await expect(page.locator("time").first()).toHaveText(label("5 minutes ago", "5 минут назад"));
    const mark = page.getByRole("button", { name: label("Mark as read", "Отметить прочитанным"), exact: true }).first();
    await mark.click();
    await expect(page.locator('p[role="alert"]')).toHaveText(label("Could not mark the notification as read. Try again.", "Не удалось отметить уведомление прочитанным. Попробуйте ещё раз."));
    expect(legacy.isRead).toBe(false);
    await page.getByLabel(label("Interface language", "Язык интерфейса")).selectOption(locale === "en" ? "ru" : "en");
    await expect(page.locator("html")).toHaveAttribute("lang", locale === "en" ? "ru" : "en");
    await expect(page.locator("time").first()).toHaveText(label("5 минут назад", "5 minutes ago"));
    await expect(page.getByText(legacy.title, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: label("Отметить прочитанным", "Mark as read"), exact: true }).first().press("Enter");
    await expect(page.getByRole("button", { name: label("Отметить прочитанным", "Mark as read"), exact: true })).toHaveCount(1);
    expect(legacy.isRead).toBe(true);
    await page.getByRole("button", { name: label("Отметить все прочитанными", "Mark all read"), exact: true }).click();
    await expect(page.getByRole("button", { name: label("Отметить прочитанным", "Mark as read"), exact: true })).toHaveCount(0);
    notifications.length = 0;
    await page.reload();
    await expect(page.getByText(label("Нет уведомлений", "No notifications"), { exact: true })).toBeVisible();
    expect(hydrationErrors).toEqual([]);
  });
}

for (const locale of ["en", "ru"] as const) {
  test(`RFC-0003 phase 2: search → record → task, note and list (${locale})`, async ({ page, context, baseURL }) => {
    test.setTimeout(90_000);
    const text = (en: string, ru: string) => locale === "en" ? en : ru;
    const afterSwitch = (en: string, ru: string) => text(ru, en);
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await context.addCookies([
      { name: "crm_locale", value: locale, url: baseURL! },
      { name: "better-auth.session_token", value: "localization-fixture", url: baseURL! },
      { name: "active-workspace-id", value: "workspace-1", url: baseURL! },
    ]);
    await page.setViewportSize({ width: 375, height: 812 });

    const name = "АО Север & Co";
    const listName = "АО Север — список";
    const taskText = "Связаться с Alice & Co";
    const noteTitle = "Сводка / Alex";
    const noteText = "Текст & details";
    const recordId = "deal-1";
    const recordUrl = `/objects/deals/${recordId}`;
    const recordApi = `/api/v1/objects/deals/records/${recordId}`;
    const listUrl = "/lists/list-1";
    const listApi = `/api/v1${listUrl}`;
    const createdAt = "2026-07-14T20:00:00.000Z";
    const record = { ...usdDeal, createdAt, updatedAt: createdAt, values: { ...usdDeal.values, name } };
    const list = { id: "list-1", name: listName, objectName: dealObject.singularName, objectPluralName: dealObject.pluralName, attributes: [{ id: "list-field-1", slug: "source", title: "Custom source", type: "text" }] };
    const searchQueries: string[] = [];
    const availableQueries: string[] = [];
    const taskWrites: { content: string; deadline: string; recordIds: string[] }[] = [];
    const noteWrites: { title: string; content: unknown }[] = [];
    const entryWrites: { recordId: string }[] = [];
    let rejectEntry = true;
    let hasEntry = false;
    const legacyActivity = { id: "legacy", type: "legacy_event", title: "Сохранённое событие & Co", description: "Original details", createdAt };

    await page.route("**/api/**", (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      const method = route.request().method();
      const data = (value: unknown) => route.fulfill({ json: { data: value } });
      const failure = () => route.fulfill({ status: 500, json: { error: { code: "INTERNAL_ERROR", message: "raw internal detail" } } });
      const task = taskWrites.at(-1);
      const note = noteWrites.at(-1);
      if (path === "/api/auth/get-session") return route.fulfill({ json: session });
      if (path === "/api/v1/workspaces") return data(workspaces);
      if (path === "/api/v1/lists") return data([list]);
      if (path === "/api/v1/objects/deals") return data(dealObject);
      if (path === "/api/v1/search") {
        const query = url.searchParams.get("q") ?? "";
        searchQueries.push(query);
        if (query === "Ошибка") return failure();
        return data([
          ...(name.includes(query) ? [{ type: "record", id: recordId, title: name, subtitle: dealObject.singularName, objectName: dealObject.singularName, objectSlug: "deals", url: recordUrl }] : []),
          ...(listName.includes(query) ? [{ type: "list", id: list.id, title: listName, subtitle: `${dealObject.singularName} list`, objectName: dealObject.singularName, url: listUrl }] : []),
        ]);
      }
      if (path === recordApi) return data(record);
      if (path === `${recordApi}/related`) return data({ related: [], forward: [] });
      if (path === `${recordApi}/activity`) return data([
        { id: "created", type: "created", title: "Record created", createdAt },
        legacyActivity,
        ...(note ? [{ id: "note-1", type: "note", title: note.title, noteTitle: note.title, hasNoteContent: true, createdAt }] : []),
        ...(task ? [{ id: "task-1", type: "task", title: task.content, isCompleted: false, deadline: `${task.deadline}T00:00:00Z`, createdAt }] : []),
      ]);
      if (path === `${recordApi}/tasks`) return data(task?.recordIds.includes(recordId) ? [{ ...task, id: "task-1", deadline: `${task.deadline}T00:00:00Z`, isCompleted: false, linkedRecords: [{ id: recordId, displayName: name, objectSlug: "deals" }], assignees: [] }] : []);
      if (path === "/api/v1/tasks" && method === "POST") {
        taskWrites.push(route.request().postDataJSON());
        return data({ id: "task-1" });
      }
      if (path === `${recordApi}/notes`) {
        if (method === "POST") noteWrites.push(route.request().postDataJSON());
        return data(method === "POST" ? { id: "note-1" } : note ? [{ ...note, id: "note-1", createdAt, updatedAt: createdAt }] : []);
      }
      if (path === listApi) return data(list);
      if (path === `${listApi}/available-records`) {
        const query = url.searchParams.get("search") ?? "";
        availableQueries.push(query);
        return data(!hasEntry && name.includes(query) ? [{ id: recordId, displayName: name }] : []);
      }
      if (path === `${listApi}/entries`) {
        if (method === "POST") {
          if (rejectEntry) {
            rejectEntry = false;
            return failure();
          }
          entryWrites.push(route.request().postDataJSON());
          hasEntry = true;
          return data({ id: "entry-1" });
        }
        return data({ entries: hasEntry ? [{ id: "entry-1", recordId, recordDisplayName: name, recordObjectSlug: "deals", createdAt, listValues: { source: "Сохранённое значение" } }] : [], pagination: { total: Number(hasEntry) } });
      }
      if (path === `${listApi}/entries/entry-1` && method === "DELETE") {
        hasEntry = false;
        return data({ deleted: true });
      }
      return data([]);
    });

    await page.goto("/search");
    const searchBox = page.getByRole("textbox", { name: text("Search records and lists…", "Поиск записей и списков…") });
    await expect(page.getByRole("heading", { name: text("Search", "Поиск"), exact: true })).toBeVisible();
    await searchBox.fill("Нет совпадений");
    await searchBox.press("Enter");
    await expect(page.getByText(text("No results found", "Ничего не найдено"), { exact: true })).toBeVisible();
    await searchBox.fill("Ошибка");
    await searchBox.press("Enter");
    await expect(page.locator('p[role="alert"]')).toHaveText(text("Could not search. Try again.", "Не удалось выполнить поиск. Попробуйте ещё раз."));
    await expect(page.getByText("raw internal detail")).toHaveCount(0);
    await searchBox.fill(name);
    await searchBox.press("Enter");
    await expect(page.getByRole("link", { name: `${name} ${dealObject.singularName}` })).toHaveAttribute("href", recordUrl);
    const searchUrl = page.url();
    expect(new URL(searchUrl).searchParams.get("q")).toBe(name);
    await page.getByRole("link", { name: `${name} ${dealObject.singularName}` }).press("Enter");
    await expect(page.getByRole("heading", { name })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Opportunity name", { exact: true })).toBeVisible();
    expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(375);
    await page.getByRole("tab", { name: text("Related", "Связи") }).press("Enter");
    await expect(page.getByText(text("No related records.", "Связанных записей нет."))).toBeVisible();

    await page.getByRole("tab", { name: text("Tasks", "Задачи") }).press("Enter");
    await expect(page.getByText(text("No tasks yet", "Задач пока нет"))).toBeVisible();
    await page.getByRole("button", { name: text("New task", "Новая задача") }).press("Enter");
    const taskDialog = page.getByRole("dialog");
    const linkedCount = taskDialog.getByRole("button", { name: text("1 linked record", "1 связанная запись"), exact: true });
    await linkedCount.click();
    await expect(taskDialog.getByRole("button", { name: text(`Unlink “${name}”`, `Отвязать «${name}»`) })).toBeVisible();
    await taskDialog.getByRole("textbox", { name: text("What needs to be done?", "Что нужно сделать?") }).fill(taskText);
    await taskDialog.getByRole("button", { name: text("No date", "Без даты"), exact: true }).click();
    await taskDialog.getByRole("button", { name: text("Tomorrow", "Завтра"), exact: true }).click();
    const tomorrow = await page.evaluate(() => {
      const day = new Date();
      day.setDate(day.getDate() + 1);
      return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
    });
    await taskDialog.getByRole("button", { name: text("Save", "Сохранить"), exact: true }).click();
    await expect(taskDialog).not.toBeVisible();
    await expect(page.getByText(taskText, { exact: true })).toBeVisible();
    expect(taskWrites).toEqual([expect.objectContaining({ content: taskText, deadline: tomorrow, recordIds: [recordId] })]);

    await page.getByRole("tab", { name: text("Notes", "Заметки") }).press("Enter");
    await expect(page.getByText(text("No notes yet", "Заметок пока нет"))).toBeVisible();
    await page.getByRole("button", { name: text("New note", "Новая заметка") }).press("Enter");
    await page.getByRole("textbox", { name: text("Untitled note", "Заметка без названия") }).fill(noteTitle);
    await page.getByRole("textbox", { name: text("Note text", "Текст заметки") }).fill(noteText);
    await page.getByRole("button", { name: text("Save", "Сохранить"), exact: true }).press("Enter");
    await expect(page.getByRole("button", { name: noteTitle })).toBeVisible();
    expect(noteWrites).toEqual([{ title: noteTitle, content: expect.objectContaining({ content: [{ type: "paragraph", content: [{ type: "text", text: noteText }] }] }) }]);

    await page.getByRole("tab", { name: new RegExp(`^${text("Activity", "Активность")}`) }).press("Enter");
    await expect(page.getByText(text("Record created", "Запись создана"), { exact: true })).toBeVisible();
    await expect(page.getByText(legacyActivity.title, { exact: true })).toBeVisible();
    await expect(page.getByText(text("Note added", "Заметка добавлена"), { exact: true })).toBeVisible();

    await page.goto("/search?q=" + encodeURIComponent("АО Север"));
    const listLink = page.getByRole("link", { name: `${listName} ${text("List", "Список")} · ${dealObject.singularName}` }).last();
    await expect(listLink).toHaveAttribute("href", listUrl);
    await listLink.press("Enter");
    await expect(page.getByRole("heading", { name: listName })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(text("No entries yet. Add records to this list.", "Список пуст. Добавьте в него записи."))).toBeVisible();
    await page.getByRole("button", { name: text("Add record", "Добавить запись"), exact: true }).press("Enter");
    const addDialog = page.getByRole("dialog", { name: text("Add records to list", "Добавление записей в список") });
    await addDialog.getByRole("textbox").fill(name);
    await expect.poll(() => availableQueries.at(-1)).toBe(name);
    const add = addDialog.getByRole("button", { name, exact: true });
    await add.press("Enter");
    await expect(addDialog.getByRole("alert")).toHaveText(text("Could not add the record. Try again.", "Не удалось добавить запись. Попробуйте ещё раз."));
    await add.press("Enter");
    await expect(addDialog.getByText(text("No records available to add", "Нет записей для добавления"))).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(addDialog).not.toBeVisible();
    await expect(page.getByRole("cell", { name, exact: true })).toBeVisible();
    expect(entryWrites).toEqual([{ recordId }]);

    await page.goto(searchUrl);
    await expect(searchBox).toHaveValue(name);
    const targetLocale = locale === "en" ? "ru" : "en";
    await page.getByLabel(text("Interface language", "Язык интерфейса")).selectOption(targetLocale);
    await expect(page.locator("html")).toHaveAttribute("lang", targetLocale);
    await expect(page).toHaveURL(searchUrl);
    await expect(page.getByRole("textbox", { name: afterSwitch("Search records and lists…", "Поиск записей и списков…") })).toHaveValue(name);
    expect(searchQueries).toContain(name);
    await page.getByRole("link", { name: `${name} ${dealObject.singularName}` }).press("Enter");
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await page.getByRole("tab", { name: afterSwitch("Tasks", "Задачи") }).press("Enter");
    await expect(page.getByText(afterSwitch("Due tomorrow", "Срок завтра"), { exact: true })).toBeVisible();
    await page.getByRole("button", { name: afterSwitch(`Edit task: ${taskText}`, `Редактировать задачу: ${taskText}`) }).press("Enter");
    await expect(taskDialog.getByRole("button", { name: afterSwitch("Tomorrow", "Завтра"), exact: true })).toBeVisible();
    await taskDialog.getByRole("button", { name: afterSwitch("1 linked record", "1 связанная запись"), exact: true }).click();
    await expect(taskDialog.getByRole("button", { name: afterSwitch(`Unlink “${name}”`, `Отвязать «${name}»`) })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: afterSwitch("Notes", "Заметки") }).press("Enter");
    await page.getByRole("button", { name: noteTitle }).press("Enter");
    await expect(page.getByRole("textbox", { name: afterSwitch("Note text", "Текст заметки") })).toHaveText(noteText);
    await page.goto(listUrl);
    await expect(page.getByRole("heading", { name: listName })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: afterSwitch("Added", "Добавлена") })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Custom source" })).toBeVisible();
    await expect(page.getByRole("cell", { name, exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Сохранённое значение" })).toBeVisible();
    await expect(page.getByRole("link", { name: afterSwitch("Open record", "Открыть запись") })).toHaveAttribute("href", recordUrl);
    expect([taskWrites.length, noteWrites.length, entryWrites.length]).toEqual([1, 1, 1]);
    const remove = page.getByRole("button", { name: afterSwitch("Remove from list", "Убрать из списка") });
    const confirmation = page.waitForEvent("dialog").then(async (dialog) => {
      const message = dialog.message();
      await dialog.accept();
      return message;
    });
    await remove.press("Enter");
    expect(await confirmation).toBe(afterSwitch(`Remove “${name}” from this list? The record itself will not be deleted.`, `Убрать «${name}» из списка? Сама запись не будет удалена.`));
    await expect(page.getByRole("cell", { name, exact: true })).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
}

for (const locale of ["en", "ru"] as const) {
  test(`RFC-0003 phase 3: settings (${locale})`, async ({ page, context, baseURL }) => {
    test.setTimeout(90_000);
    const text = (en: string, ru: string) => locale === "en" ? en : ru;
    await context.addCookies([
      { name: "crm_locale", value: locale, url: baseURL! },
      { name: "better-auth.session_token", value: "localization-fixture", url: baseURL! },
      { name: "active-workspace-id", value: "workspace-1", url: baseURL! },
    ]);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width: 375, height: 812 });

    const createdAt = "2026-07-14T20:00:00.000Z"; // July 15 in Asia/Tokyo
    const keyName = "Ключ & Co";
    const secret = "fixture-key-visible-once";
    const key = { id: "key-1", name: keyName, keyPrefix: "fixture-prefix", createdAt, lastUsedAt: null, expiresAt: null };
    const model = "openai/gpt-4o";
    const leaked = "RAW_PROVIDER_DETAIL_DO_NOT_RENDER";
    const objects = [{ id: "obj-1", slug: "custom", pluralName: "Заказы & Co", isSystem: true }];
    let workspaceName = "АО Север & Co";
    let keys: typeof key[] = [];
    let role = "member";
    let mayAdminister = true;
    let rejectAI = true;
    const writes: { path: string; body: unknown }[] = [];

    await page.route("**/api/**", async (route) => {
      const { pathname: path } = new URL(route.request().url());
      const method = route.request().method();
      const data = (value: unknown) => route.fulfill({ json: { data: value } });
      const failure = (status: number, code: string) => route.fulfill({ status, json: { error: { code, message: leaked } } });
      const workspace = () => ({ id: "workspace-1", name: workspaceName, slug: "acme", createdAt });
      if (path === "/api/auth/get-session") return route.fulfill({ json: session });
      if (path === "/api/v1/workspaces") return data([{ ...workspaces[0], role: mayAdminister ? "admin" : "member" }]);
      if (method !== "GET") {
        const body = route.request().postDataJSON();
        writes.push({ path, body });
        if (!mayAdminister) return failure(403, "FORBIDDEN");
        if (path === "/api/v1/workspace") {
          workspaceName = body.name;
          return data(workspace());
        }
        if (path === "/api/v1/workspace-members/member-1") {
          role = body.role;
          return data({ role });
        }
        if (path === "/api/v1/api-keys") {
          keys = [key];
          return data({ key: secret });
        }
        if (path === "/api/v1/api-keys/key-1") {
          keys = [];
          return data({ deleted: true });
        }
        if (path === "/api/v1/ai-settings") {
          if (rejectAI) return failure(400, "BAD_REQUEST");
          return data({ ...body, hasApiKey: true });
        }
        if (path === "/api/v1/ai-settings/test") return data({ success: false, error: leaked });
      }
      if (path === "/api/v1/workspace") return data(workspace());
      if (path === "/api/v1/workspace-members") return data([{ id: "member-1", role, createdAt, userName: "Ирина & Co", userEmail: "irina@example.com" }]);
      if (path === "/api/v1/objects") return data(objects);
      if (path === "/api/v1/objects/custom/attributes") return data([{ id: "field-1", title: "Сумма & Co", slug: "amount", type: "currency", isSystem: true }]);
      if (path === "/api/v1/api-keys") return mayAdminister ? data({ api_keys: keys }) : failure(403, "FORBIDDEN");
      if (path === "/api/v1/ai-settings") return data({ model: "anthropic/claude-sonnet-4", enabled: true, hasApiKey: true });
      return data([]);
    });

    await page.goto("/settings");
    const scope = page.getByRole("main");
    const nav = scope.getByRole("navigation", { name: text("Settings", "Настройки") });
    const go = (name: string) => nav.getByRole("link", { name, exact: true }).click();
    const workspaceInput = scope.getByLabel(text("Workspace name", "Название пространства"));
    await expect(workspaceInput).toHaveValue(workspaceName);
    await expect(scope.getByText(/July 15, 2026|15 июля 2026/)).toBeVisible();
    await workspaceInput.fill("АО Запад & Co");
    await scope.getByRole("button", { name: text("Save", "Сохранить"), exact: true }).click();
    await expect(scope.getByRole("status")).toHaveText(text("Saved", "Сохранено"));

    await go(text("Members", "Участники"));
    const memberRole = scope.getByLabel(text("Role for Ирина & Co", "Роль пользователя Ирина & Co"));
    await expect(memberRole.locator("option:checked")).toHaveText(text("Member", "Участник"));
    await memberRole.selectOption("admin");
    await expect(memberRole.locator("option:checked")).toHaveText(text("Administrator", "Администратор"));

    await go(text("Objects", "Объекты"));
    const objectToggle = scope.getByRole("button", { name: /Заказы & Co/ });
    await expect(objectToggle).toBeVisible();
    await objectToggle.focus();
    await page.keyboard.press("Enter");
    await expect(objectToggle).toHaveAttribute("aria-expanded", "true");
    await expect(scope.getByText("Сумма & Co", { exact: true })).toBeVisible();
    await expect(scope.getByRole("cell", { name: text("Currency", "Валюта"), exact: true })).toBeVisible();

    await go(text("API keys", "Ключи API"));
    await expect(scope.getByText(text("No API keys yet. Create one to get started.", "Ключей API пока нет. Создайте первый ключ."))).toBeVisible();
    const createKey = text("Create API key", "Создать ключ API");
    await scope.getByRole("button", { name: createKey }).click();
    const create = page.getByRole("dialog", { name: createKey });
    await create.getByLabel(text("Name", "Название"), { exact: true }).fill(keyName);
    await create.getByRole("checkbox", { name: text("Read CRM data", "Чтение данных CRM") }).check();
    await create.getByRole("button", { name: text("Create", "Создать"), exact: true }).click();
    const reveal = page.getByRole("dialog", { name: text("API key created", "Ключ API создан") });
    await expect(reveal.getByText(secret)).toBeVisible();
    await expect(reveal.getByText("Authorization: Bearer <key>")).toBeVisible();
    await reveal.getByRole("button", { name: text("Done", "Готово") }).click();
    await expect(page.getByText(secret, { exact: true })).toHaveCount(0);
    const revoke = text("Revoke API key", "Отозвать ключ API");
    await scope.getByRole("button", { name: `${revoke} ${text("“", "«")}${keyName}${text("”", "»")}` }).click();
    const confirmation = page.getByRole("dialog", { name: revoke });
    await expect(confirmation.getByText(locale === "en" ? /cannot be undone/ : /нельзя отменить/)).toBeVisible();
    await confirmation.getByRole("button", { name: text("Close", "Закрыть"), exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(confirmation).toBeHidden();
    await expect(scope.getByText(keyName, { exact: true })).toBeVisible();

    await go(text("AI agent", "ИИ-агент"));
    await expect(scope.getByText(/OpenRouter/)).toBeVisible();
    const modelInput = scope.getByLabel(text("Model", "Модель"));
    await modelInput.selectOption(model);
    const save = scope.getByRole("button", { name: text("Save", "Сохранить"), exact: true });
    await save.click();
    await expect(scope.getByRole("alert")).toContainText(text("Select a valid model", "Выберите допустимую модель"));
    rejectAI = false;
    await save.click();
    await scope.getByRole("button", { name: text("Test connection", "Проверить подключение") }).click();
    await expect(scope.getByRole("alert")).toContainText(text("Could not connect to the AI provider", "Не удалось подключиться к поставщику ИИ"));
    await expect(page.getByText(leaked, { exact: false })).toHaveCount(0);

    await go("OpenClaw");
    const copyFiles = async (language: "en" | "ru") => {
      const headings = language === "en"
        ? ["Skill file", "OpenClaw configuration", "Install"]
        : ["Файл навыка", "Конфигурация OpenClaw", "Установка"];
      const label = language === "en" ? /^(Copy|Copied)$/ : /^(Копировать|Скопировано)$/;
      const files: string[] = [];
      for (const heading of headings) {
        const section = scope.locator("section").filter({ has: page.getByRole("heading", { name: heading, exact: true }) });
        await section.getByRole("button", { name: label }).click();
        files.push(await page.evaluate(() => navigator.clipboard.readText()));
      }
      return files;
    };
    await expect(scope.getByRole("heading", { name: text("OpenClaw integration", "Интеграция с OpenClaw") })).toBeVisible();
    const files = await copyFiles(locale);
    expect(files).toHaveLength(3);
    expect(files[0]).toContain("# OpenClaw CRM CRM Skill");
    expect(JSON.parse(files[1]).skills.openclaw.env).toEqual({ OPENCLAW_API_URL: baseURL, OPENCLAW_API_KEY: "fixture-prefix..." });
    expect(files[2]).toBe("mkdir -p ~/.openclaw/skills/openclaw && cp SKILL.md ~/.openclaw/skills/openclaw/SKILL.md");
    expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(375);
    await page.getByLabel(text("Interface language", "Язык интерфейса")).selectOption(text("ru", "en"));
    await expect(page.locator("html")).toHaveAttribute("lang", text("ru", "en"));
    await expect(scope.getByRole("heading", { name: text("Интеграция с OpenClaw", "OpenClaw integration") })).toBeVisible();
    expect(await copyFiles(locale === "en" ? "ru" : "en")).toEqual(files);
    expect(writes).toContainEqual({ path: "/api/v1/workspace", body: { name: "АО Запад & Co" } });
    expect(writes).toContainEqual({ path: "/api/v1/workspace-members/member-1", body: { role: "admin" } });
    expect(writes).toContainEqual({ path: "/api/v1/api-keys", body: { name: keyName, scopes: ["crm:read"] } });
    expect(writes.filter(({ path }) => path === "/api/v1/ai-settings").map(({ body }) => body)).toEqual([{ model, enabled: true }, { model, enabled: true }]);
    expect(writes.some(({ path }) => path === "/api/v1/api-keys/key-1")).toBe(false);

    mayAdminister = false;
    await page.goto("/settings/api-keys");
    await expect(scope.getByRole("alert")).toHaveText(text("У вас нет прав на это действие.", "You do not have permission to do this."));
    await expect(scope.getByText(keyName, { exact: true })).toHaveCount(0);
    await expect(scope.getByRole("button", { name: /Revoke|Отозвать/ })).toHaveCount(0);
    await scope.getByRole("button", { name: text("Создать ключ API", "Create API key"), exact: true }).click();
    const denied = page.getByRole("dialog");
    await denied.getByLabel(text("Название", "Name"), { exact: true }).fill("denied-key");
    await denied.getByRole("checkbox", { name: text("Чтение данных CRM", "Read CRM data") }).check();
    await denied.getByRole("button", { name: text("Создать", "Create"), exact: true }).click();
    await expect(denied.getByRole("alert")).toHaveText(text("У вас нет прав на это действие.", "You do not have permission to do this."));
    await expect(page.getByText(secret, { exact: true })).toHaveCount(0);
  });
}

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

for (const locale of ["en", "ru"] as const) {
  test(`RFC-0003 phase 4: chat (${locale})`, async ({ page, context, baseURL }) => {
    test.setTimeout(90_000);
    await context.addCookies([
      { name: "crm_locale", value: locale, url: baseURL! },
      { name: "better-auth.session_token", value: "localization-fixture", url: baseURL! },
      { name: "active-workspace-id", value: "workspace-1", url: baseURL! },
    ]);
    await page.setViewportSize({ width: 375, height: 812 });
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    const createdAt = "2026-07-14T20:00:00.000Z";
    const conversation = { id: "conv-1", title: "История & Co", updatedAt: createdAt };
    const pending = { messageId: "assistant-2", toolCallId: "call-2", name: "create_task", arguments: { content: "Позвонить Alice & Co", deadline: "2026-08-01" } };
    const prompt = "Проверь CRM & report back";
    const reply = "Original model response / Ответ";
    const rawError = "RAW_PROVIDER_CHAT_ERROR";
    const history = [
      { id: "user-1", role: "user", content: "Original question / Вопрос", createdAt },
      { id: "assistant-1", role: "assistant", content: "Saved answer / Ответ", createdAt, metadata: {
        pendingToolCalls: [{ id: "obsolete", name: "legacy_action", arguments: '{"value":"Как сохранено"}', status: "expired" }],
      } },
      { id: "tool-1", role: "tool", toolName: "list_records", content: '[{"name":"Alpha"},{"name":"Бета"}]', createdAt },
    ];
    let messages: object[] = history;
    let pendingToolCalls: object[] = [];
    let showConversation = false;
    let historyReads = 0;
    const sends: unknown[] = [];
    const decisions: unknown[] = [];
    let releaseCompletion!: () => void;
    let releaseHistory!: () => void;
    let releaseDecision!: () => void;
    const completionGate = new Promise<void>((resolve) => { releaseCompletion = resolve; });
    const historyGate = new Promise<void>((resolve) => { releaseHistory = resolve; });
    const decisionGate = new Promise<void>((resolve) => { releaseDecision = resolve; });

    await page.route("**/api/**", async (route) => {
      const { pathname: path } = new URL(route.request().url());
      const data = (value: unknown) => route.fulfill({ json: { data: value } });
      if (path === "/api/auth/get-session") return route.fulfill({ json: session });
      if (path === "/api/v1/workspaces") return data(workspaces);
      if (path === "/api/v1/workspace") return data(workspaces[0]);
      if (path === "/api/v1/chat/conversations") {
        if (route.request().method() === "POST") {
          showConversation = true;
          return data(conversation);
        }
        return data(showConversation ? [conversation] : []);
      }
      if (path === `/api/v1/chat/conversations/${conversation.id}`) {
        historyReads++;
        if (historyReads === 2) await historyGate;
        return data({ ...conversation, messages, pendingToolCalls });
      }
      if (path === "/api/v1/chat/completions") {
        sends.push(route.request().postDataJSON());
        if (sends.length > 1) return route.fulfill({ status: 502, json: { error: { code: "PROVIDER_ERROR", message: rawError } } });
        await completionGate;
        messages = [...history, { id: "user-2", role: "user", content: prompt, createdAt }, { id: pending.messageId, role: "assistant", content: reply, createdAt }];
        pendingToolCalls = [pending];
        return route.fulfill({ contentType: "text/event-stream", body: [
          `data: ${JSON.stringify({ type: "tool_executing", name: "list_records" })}\n\n`,
          `data: ${JSON.stringify({ type: "token", content: reply })}\n\n`,
          "data: [DONE]\n\n",
        ].join("") });
      }
      if (path === "/api/v1/chat/tool-confirm") {
        decisions.push(route.request().postDataJSON());
        await decisionGate;
        pendingToolCalls = [];
        return data({ result: {} });
      }
      return data([]);
    });

    let currentLocale: "en" | "ru" = locale;
    const text = (en: string, ru: string) => currentLocale === "en" ? en : ru;
    const switchLanguage = async () => {
      const control = page.getByRole("combobox", { name: text("Interface language", "Язык интерфейса") });
      currentLocale = currentLocale === "en" ? "ru" : "en";
      await control.selectOption(currentLocale);
      await expect(page.locator("html")).toHaveAttribute("lang", currentLocale);
      await expect(page).toHaveURL(/\/chat$/);
    };
    const composer = () => page.getByRole("textbox", { name: text("Message", "Сообщение") });
    const button = (en: string, ru: string) => page.getByRole("button", { name: text(en, ru), exact: true });
    const assertHistory = async () => {
      await expect(page.getByText("Saved answer / Ответ", { exact: true })).toBeVisible();
      await expect(page.getByText("Original question / Вопрос", { exact: true })).toBeVisible();
      await expect(page.getByText("legacy_action", { exact: true })).toBeVisible();
      await expect(page.getByText(text("Expired", "Срок истёк"), { exact: true })).toBeVisible();
      await expect(page.getByText(text("2 results returned", "Получено 2 результата"), { exact: true })).toBeVisible();
    };
    try {
      const initialList = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/chat/conversations" && response.request().method() === "GET");
      await page.goto("/chat");
      await initialList;
      await expect(page.getByText(text("No conversations yet", "Диалогов пока нет"))).toBeVisible();
      await expect(page.getByText(text("How can I help you?", "Чем могу помочь?"))).toBeVisible();
      await button("New chat", "Новый чат").press("Enter");
      // Reopen the saved conversation through the actual sidebar.
      await expect(page.getByRole("button", { name: conversation.title, exact: true })).toBeVisible();
      await page.goto("/chat");
      await page.getByRole("button", { name: conversation.title, exact: true }).press("Enter");
      await assertHistory();
      await expect(button("Approve", "Подтвердить")).toHaveCount(0);
      await expect(button("Reject", "Отклонить")).toHaveCount(0);

      await composer().fill(prompt);
      await composer().press("Enter");
      await expect.poll(() => sends.length).toBe(1);
      await expect(page.getByText(text("Waiting for a response…", "Ожидание ответа…"))).toBeVisible();
      await switchLanguage();
      await assertHistory();
      await expect(page.getByText(text("Waiting for a response…", "Ожидание ответа…"))).toBeVisible();
      await expect(composer()).toBeDisabled();
      expect(historyReads).toBe(1);
      expect(sends).toEqual([{ conversationId: conversation.id, message: prompt }]);

      releaseCompletion();
      await expect(page.getByText(reply, { exact: true })).toBeVisible();
      await expect(page.getByText(text("Running List records…", "Выполняется действие: Список записей…"))).toBeVisible();
      await switchLanguage();
      await expect(page.getByText(reply, { exact: true })).toBeVisible();
      await expect(page.getByText(text("Running List records…", "Выполняется действие: Список записей…"))).toBeVisible();
      releaseHistory();

      const args = page.getByText(JSON.stringify(pending.arguments, null, 2), { exact: true });
      await expect(args).toBeVisible();
      await expect(page.getByText(text("Create task", "Создать задачу"), { exact: true })).toBeVisible();
      await expect(button("Approve", "Подтвердить")).toBeEnabled();
      await switchLanguage();
      await assertHistory();
      await expect(args).toBeVisible();
      await expect(page.getByText(text("Create task", "Создать задачу"), { exact: true })).toBeVisible();
      await expect(button("Approve", "Подтвердить")).toHaveCount(1);
      await expect(button("Reject", "Отклонить")).toHaveCount(1);
      expect(decisions).toEqual([]);
      const approved = locale === "en";
      await (approved ? button("Approve", "Подтвердить") : button("Reject", "Отклонить")).press("Enter");
      await expect.poll(() => decisions.length).toBe(1);
      await switchLanguage();
      await expect(args).toBeVisible();
      await expect(button("Approve", "Подтвердить")).toBeDisabled();
      await expect(button("Reject", "Отклонить")).toBeDisabled();
      releaseDecision();
      await expect(composer()).toBeEnabled();
      await assertHistory();
      await expect(button("Approve", "Подтвердить")).toHaveCount(0);
      await expect(button("Reject", "Отклонить")).toHaveCount(0);
      expect(decisions).toEqual([{ conversationId: conversation.id, messageId: pending.messageId, toolCallId: pending.toolCallId, approved }]);
      expect(sends).toHaveLength(1);

      await composer().fill("Another question");
      await button("Send message", "Отправить сообщение").press("Enter");
      await expect(page.getByRole("alert").filter({ hasText: text("Could not get a response. Try again.", "Не удалось получить ответ. Попробуйте ещё раз.") })).toBeVisible();
      await switchLanguage();
      await expect(page.getByRole("alert").filter({ hasText: text("Could not get a response. Try again.", "Не удалось получить ответ. Попробуйте ещё раз.") })).toBeVisible();
      await expect(page.getByText(rawError)).toHaveCount(0);
      expect(sends).toHaveLength(2);
      expect(decisions).toHaveLength(1);
      expect(pageErrors).toEqual([]);
    } finally {
      releaseCompletion();
      releaseHistory();
      releaseDecision();
    }
  });
}
