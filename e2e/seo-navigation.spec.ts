import { expect, test } from "@playwright/test";

test("short SEO pages keep navigation in the viewport without a blank document tail", async ({ page }) => {
  await page.goto("/ai-detector", { waitUntil: "networkidle" });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  expect(await page.evaluate(() => scrollY)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1)).toBe(true);
  const sidebar = await page.locator(".seo-sidebar").boundingBox();
  expect(sidebar?.y).toBe(0);
  expect(sidebar?.height).toBe(900);
  await expect(page.getByRole("button", { name: "Collapse sidebar", exact: true })).toBeVisible();
});

test("SEO content scrolls independently and opens a new tool at the top", async ({ page }) => {
  await page.goto("/dashboard", { waitUntil: "networkidle" });
  const content = page.locator(".seo-content");
  await content.evaluate(el => { el.scrollTop = el.scrollHeight; });
  expect(await content.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect((await page.locator(".seo-topbar").boundingBox())?.y).toBe(0);
  expect((await page.locator(".seo-sidebar").boundingBox())?.y).toBe(0);
  await page.locator('.seo-sidebar a[href="/projects"]').click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect.poll(() => content.evaluate(el => el.scrollTop)).toBe(0);
});

test("module arrows scroll only the tab row and the active tab stays visible on mobile", async ({ page }) => {
  await page.goto("/optimizer", { waitUntil: "networkidle" });
  const tabs = page.getByRole("navigation", { name: "Pre-publish optimizer modules" });
  await expect(page.getByRole("button", { name: "Scroll optimizer modules right" })).toBeEnabled();
  await page.getByRole("button", { name: "Scroll optimizer modules right" }).click();
  await expect.poll(() => tabs.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.goto("/optimizer/content-planning", { waitUntil: "networkidle" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => tabs.evaluate(el => {
    const active = el.querySelector('[aria-current="page"]')!.getBoundingClientRect();
    const bounds = el.getBoundingClientRect();
    return active.left >= bounds.left - 1 && active.right <= bounds.right + 1;
  })).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
