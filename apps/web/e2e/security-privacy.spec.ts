import { expect, test } from "@playwright/test";

const analyticsHost = /(?:googletagmanager\.com|google-analytics\.com|plausible\.io|amplitude\.com)/;
const app = process.env.SECURITY_TEST_APP_URL;
const configured = process.env.SECURITY_TEST_MARKETING_APP_URL;

test("default landing and login make no analytics or OpenRouter requests", async ({ page }) => {
  test.skip(!app, "Requires the isolated test app");
  const outbound: string[] = [];
  page.on("request", (request) => {
    if (analyticsHost.test(request.url()) || new URL(request.url()).hostname === "openrouter.ai") outbound.push(request.url());
  });
  await page.goto(`${app}/`, { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "Accept", exact: true })).toHaveCount(0);
  await page.goto(`${app}/login`, { waitUntil: "networkidle" });
  expect(outbound).toEqual([]);
});

test("configured landing analytics respects consent and stays off login", async ({ page }) => {
  test.skip(!configured, "Requires an isolated app with MARKETING_GA4_ID configured");
  const outbound: string[] = [];
  await page.route(`**/*`, async (route) => {
    const url = route.request().url();
    if (analyticsHost.test(url)) {
      outbound.push(url);
      await route.fulfill({ contentType: "text/javascript", body: "" });
    } else await route.continue();
  });
  await page.goto(`${configured}/`, { waitUntil: "networkidle" });
  expect(outbound).toEqual([]);
  await page.getByRole("button", { name: "Decline", exact: true }).click();
  await page.reload({ waitUntil: "networkidle" });
  expect(outbound).toEqual([]);
  await page.evaluate(() => localStorage.removeItem("marketing-analytics-consent-v1"));
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Accept", exact: true }).click();
  await expect.poll(() => outbound.length).toBe(1);
  await expect(page.locator('iframe[title="Optional marketing analytics"]')).toHaveAttribute("sandbox", "allow-scripts");
  await page.goto(`${configured}/login`, { waitUntil: "networkidle" });
  expect(outbound).toHaveLength(1);
});
