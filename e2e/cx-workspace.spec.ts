import { expect, test } from "@playwright/test";
import { DEFAULT_COLOR_THEME, hexRgb } from "../src/lib/cx/ui/color-theme";

test.describe("CX workspace redesign", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeEach(async ({ page }) => {
    await page.goto("/cx/inbox", { waitUntil: "networkidle" });
    if (await page.getByRole("button", { name: "Create project", exact: true }).count()) {
      await page.getByRole("button", { name: "Create project", exact: true }).first().click();
      await page.locator("#p-domain").fill("example.com");
      await page.locator("#p-name").fill("CX UI checks");
      await page.getByRole("dialog", { name: "Create a project" }).getByRole("button", { name: "Create project", exact: true }).click();
      await expect(page.getByRole("heading", { name: /^Conversations/ })).toBeVisible();
    }
    if (await page.locator('[data-shell="cx"]').getAttribute("data-focus") === "on") {
      await Promise.all([
        page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/cx/inbox")),
        page.keyboard.press("Control+Backslash"),
      ]);
    }
  });

  test("statistics start collapsed and the workspace defaults to left alignment", async ({ page }) => {
    const stats = page.locator("details.cx-inbox-stats");
    await expect(stats).not.toHaveAttribute("open");
    await expect(stats.getByText("Median first response", { exact: true })).toBeHidden();
    await stats.locator("summary").click();
    await expect(stats.getByText("Median first response", { exact: true })).toBeVisible();
    await stats.locator("summary").press("Enter");
    await expect(stats).not.toHaveAttribute("open");
    await expect(page.locator(".cx-conversation-layout")).toBeVisible();
    await page.getByRole("button", { name: "Filter panel", exact: true }).click();
    const filter = page.getByRole("dialog", { name: "Filter", exact: true });
    await filter.getByRole("button", { name: /Layout/ }).click();
    await expect(filter.getByRole("menuitemradio", { name: /^Left aligned/ })).toHaveAttribute("aria-checked", "true");
    await page.reload({ waitUntil: "networkidle" });
    await expect(stats).not.toHaveAttribute("open");
  });

  test("the CX notification bell stays in CX and replaces the global alerts link", async ({ page }) => {
    await expect(page.locator('.cx-header a[href="/alerts"]')).toHaveCount(0);
    await page.getByRole("link", { name: /^Notifications/ }).click();
    await expect(page).toHaveURL(/\/cx\/notifications/);
    await expect(page.getByRole("heading", { name: "Notifications", exact: true })).toBeVisible();
    await expect(page.locator('[data-shell="cx"]')).toBeVisible();
    await expect(page.getByRole("button", { name: "New alert rule", exact: true })).toHaveCount(0);
    await page.getByRole("combobox", { name: "Severity", exact: true }).selectOption("critical");
    await expect(page).toHaveURL(/severity=critical/);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test("command search supports previous names and carries the selected brand", async ({ page }) => {
    const brand = await page.locator('select[aria-label="Brand"]').first().inputValue();
    await page.goto(`/cx/inbox?brand=${brand}`, { waitUntil: "networkidle" });
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", { name: "Find your way" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("combobox").fill("tickets");
    await expect(dialog.getByRole("button", { name: /All conversations/ })).toBeVisible();
    await dialog.getByRole("combobox").fill("Omni-Channel Setup");
    await dialog.getByRole("combobox").press("Enter");
    await expect(page).toHaveURL(new RegExp(`/cx/settings/channels\\?brand=${brand}`));
    await expect(page.getByRole("heading", { name: /Omni-Channel Setup/ })).toBeVisible();
  });

  test("shortcut guide and existing focus shortcut work together", async ({ page }) => {
    await page.keyboard.press("?");
    await expect(page.getByRole("dialog", { name: "A faster way around" })).toBeVisible();
    await page.keyboard.press("Escape");
    const shell = page.locator('[data-shell="cx"]');
    const initial = await shell.getAttribute("data-focus");
    try {
      await Promise.all([
        page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/cx/inbox")),
        page.keyboard.press("Control+Backslash"),
      ]);
      await expect(shell).toHaveAttribute("data-focus", initial === "on" ? "off" : "on");
      await Promise.all([
        page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/cx/inbox")),
        page.keyboard.press("Control+Backslash"),
      ]);
      await expect(shell).toHaveAttribute("data-focus", initial!);
    } finally {
      if (await shell.getAttribute("data-focus") !== initial) await page.keyboard.press("Control+Backslash");
    }
  });

  test("conversation creation, filters and both layouts remain accessible", async ({ page }) => {
    await page.getByRole("button", { name: "New ticket", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    const filter = page.getByRole("complementary", { name: "Filter", exact: true });
    if (!await filter.isVisible()) await page.getByRole("button", { name: "Filter panel", exact: true }).click();
    await filter.getByRole("button", { name: /More Filters/ }).click();
    await expect(filter.getByRole("combobox", { name: "Sentiment", exact: true })).toBeVisible();
    await filter.getByRole("button", { name: /Layout/ }).click();
    await expect(filter.getByRole("menuitemradio", { name: "Conversation cards", exact: true })).toBeVisible();
    await expect(filter.getByRole("menuitemradio", { name: "Conversation workspace", exact: true })).toBeVisible();
    await expect(filter.getByRole("menuitemradio", { name: /Left-Right aligned/ })).toBeVisible();
    await expect(filter.getByRole("menuitemradio", { name: /Left aligned/ })).toBeVisible();
  });

  test("clear all filters resets the conversation cards to the default scope", async ({ page }) => {
    await page.goto("/cx/inbox?from=2026-01-01&to=2026-01-31&group=missing&profile=missing&scope=p.missing&lang=hi&attach=1&sort=oldest&q=unmatched&view=all", { waitUntil: "networkidle" });
    const filter = page.getByRole("complementary", { name: "Filter", exact: true });
    if (!await filter.isVisible()) await page.getByRole("button", { name: "Filter panel", exact: true }).click();
    await filter.getByRole("button", { name: /Layout/ }).click();
    await filter.getByRole("menuitemradio", { name: "Conversation cards", exact: true }).click();
    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Clear all filters", exact: true }).click();
    await expect(page).toHaveURL(/\/cx\/inbox(?:\?brand=[^&]+)?$/);
    await expect(page.getByRole("button", { name: "Clear all filters", exact: true })).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Search tickets", exact: true })).toHaveValue("");
    if (!await filter.isVisible()) await page.getByRole("button", { name: "Filter panel", exact: true }).click();
    await filter.getByRole("button", { name: /Layout/ }).click();
    await filter.getByRole("menuitemradio", { name: /^Left aligned/ }).click();
  });

  test("mobile navigation and search fit a 390px viewport", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("button", { name: "New ticket", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Open navigation", exact: true }).click();
    const nav = page.getByRole("dialog", { name: "Navigation", exact: true });
    await expect(nav).toBeVisible();
    await expect(nav.getByRole("link", { name: "All conversations", exact: true })).toBeVisible();
    await nav.getByRole("button", { name: "Close navigation", exact: true }).click();
    await page.getByRole("button", { name: "Search CX workspace", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Find your way" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("waiting queue keeps its controls and filters in both layouts", async ({ page }) => {
    await page.getByRole("link", { name: "Waiting queue", exact: true }).first().click();
    await expect(page.getByRole("heading", { name: "Queued tickets", exact: true })).toBeVisible();
    const tickets = page.getByRole("region", { name: "Tickets", exact: true });
    await expect(tickets.getByRole("button", { name: "Pick next" })).toBeVisible();
    const filterButton = page.getByRole("button", { name: "Filter panel", exact: true });
    const dialog = page.getByRole("dialog", { name: "Filter", exact: true });
    await filterButton.click();
    await dialog.getByRole("button", { name: "Layout", exact: true }).click();
    await dialog.getByRole("menuitemradio", { name: "Conversation cards", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(tickets.getByRole("button", { name: "Pick next" })).toBeVisible();
    const desktopFilter = page.getByRole("complementary", { name: "Filter", exact: true });
    await expect(desktopFilter.getByRole("combobox", { name: "Sort" })).toHaveValue("oldest");
    await expect(desktopFilter.getByRole("button", { name: "All time", exact: true })).toBeVisible();
    const filterBody = desktopFilter.locator(".scroll-thin").first();
    await expect.poll(() => filterBody.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.getBoundingClientRect().bottom - el.lastElementChild!.getBoundingClientRect().bottom;
    })).toBeLessThanOrEqual(14);

    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await filterButton.click();
    await expect(dialog.getByRole("combobox", { name: "Sort" })).toHaveValue("oldest");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(filterButton).toBeFocused();

    await filterButton.click();
    await dialog.getByRole("button", { name: "Layout", exact: true }).click();
    await dialog.getByRole("menuitemradio", { name: /^Left aligned/ }).click();
    await page.keyboard.press("Escape");
    await expect(page.locator(".cx-conversation-layout")).toBeVisible();
  });

  test("card classification stays open through search and saves to the ticket", async ({ page }) => {
    const customer = `Classification check ${Date.now()}`;
    await page.getByRole("button", { name: "New ticket", exact: true }).click();
    const create = page.getByRole("dialog", { name: "New ticket" });
    await create.getByLabel("Customer name").fill(customer);
    await create.getByLabel("Subject").fill("Classification check");
    await create.getByLabel("What the customer said").fill("How can I check my application status?");
    await create.getByRole("button", { name: "Create ticket" }).click();
    await expect(create).toBeHidden();
    await page.goto("/cx/inbox?from=all");

    const filter = page.getByRole("complementary", { name: "Filter", exact: true });
    if (!await filter.isVisible()) await page.getByRole("button", { name: "Filter panel", exact: true }).click();
    await filter.getByRole("button", { name: "Layout", exact: true }).click();
    await filter.getByRole("menuitemradio", { name: "Conversation cards", exact: true }).click();
    if (await page.getByRole("dialog", { name: "Filter", exact: true }).isVisible()) await page.keyboard.press("Escape");
    const card = page.getByRole("article", { name: `Ticket from ${customer}`, exact: true });
    const trigger = card.locator('button[aria-label="Classify"]');
    const picker = page.getByRole("dialog", { name: "Classify ticket" });
    const search = picker.getByRole("textbox", { name: "Search classifications" });
    await card.hover();
    await trigger.click();
    await expect(search).toBeFocused();
    const starter = picker.getByRole("button", { name: "Add the university starter set" });
    const options = picker.getByRole("list", { name: "Classifications" });
    await expect(starter.or(options)).toBeVisible();
    if (await starter.isVisible()) await starter.click();
    const firstOption = options.getByRole("button").first();
    const label = await firstOption.innerText();
    await search.fill(label);
    await picker.getByRole("button", { name: label, exact: true }).hover();
    await expect(picker).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(search).toHaveValue("");
    await search.fill(label);
    await picker.getByRole("button", { name: label, exact: true }).click();
    await expect(picker).toBeHidden();
    await expect(trigger).toHaveAttribute("title", `Classified: ${label}`);
    await page.reload();
    await card.hover();
    await trigger.click();
    await expect(picker.getByText(`Current classification: ${label}`, { exact: true })).toBeVisible();
    await picker.getByRole("button", { name: "Clear classification" }).click();
    await expect(picker).toBeHidden();
    await expect(trigger).toHaveAttribute("title", "Classify");
    await filter.getByRole("button", { name: "Layout", exact: true }).click();
    await filter.getByRole("menuitemradio", { name: /^Left aligned/ }).click();
  });

  test("CX headings stay compact and theme preferences are independent", async ({ page }) => {
    await page.evaluate(() => localStorage.setItem("synapse.theme", "dark"));
    await page.reload({ waitUntil: "networkidle" });
    const shell = page.locator('[data-shell="cx"]');
    await expect(shell).toHaveAttribute("data-theme", "light");
    for (const route of ["/cx/inbox", "/cx/listening", "/cx/publishing", "/cx/reports/ticketing"]) {
      await page.goto(route, { waitUntil: "networkidle" });
      const header = page.locator('[data-ui="page-header"]').first();
      await expect(header.locator("h1")).toBeVisible();
      for (const secondary of await header.locator('nav[aria-label="Breadcrumb"], [data-ui="page-subject"], [data-ui="page-description"], [data-ui="page-meta"] > span').all()) {
        await expect(secondary).toBeHidden();
      }
      await expect(header.locator('select[aria-label="Brand"]')).toBeHidden();
      expect((await header.boundingBox())!.height).toBeLessThan(60);
    }
    await page.getByRole("button", { name: "Display options", exact: true }).click();
    await page.getByRole("radio", { name: "Dark", exact: true }).click();
    await expect(shell).toHaveAttribute("data-theme", "dark");
    const theme = await shell.evaluate((el) => {
      const style = getComputedStyle(el);
      return { background: style.getPropertyValue("--bg").trim(), accent: style.getPropertyValue("--user-accent").trim() };
    });
    expect(theme.background).toBe(`color-mix(in srgb, ${theme.accent} 6%, #17181c)`);
    await page.reload({ waitUntil: "networkidle" });
    await expect(shell).toHaveAttribute("data-theme", "dark");
    await page.getByRole("button", { name: "Display options", exact: true }).click();
    await page.getByRole("radio", { name: "Light", exact: true }).click();
    expect(await page.evaluate(() => localStorage.getItem("synapse.theme"))).toBe("dark");
    await page.goto("/domain-overview", { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  test("search uses one focus border and account colors preview, cancel, and persist across workspaces", async ({ page }) => {
    const shell = page.locator(".platform-shell");
    await expect(page.locator(".cx-header").getByRole("button", { name: /focus mode/i })).toHaveCount(0);
    await page.keyboard.press("Control+k");
    const search = page.getByRole("dialog", { name: "Find your way" });
    const input = search.getByRole("combobox");
    await expect(input).toBeFocused();
    expect(await input.evaluate(el => getComputedStyle(el).outlineStyle)).toBe("none");
    expect(await search.locator(".cx-command-search").evaluate(el => getComputedStyle(el).borderColor)).toBe(`rgb(${hexRgb(DEFAULT_COLOR_THEME).join(", ")})`);
    await page.keyboard.press("Escape");
    const openPicker = async () => {
      await page.getByRole("button", { name: "Display options", exact: true }).click();
      await page.getByRole("menuitem", { name: "Color theme", exact: true }).click();
      return page.getByRole("dialog", { name: "Color theme", exact: true });
    };
    let picker = await openPicker();
    await picker.getByRole("textbox", { name: "HEX color" }).fill("#0891b2");
    expect(await shell.evaluate(el => getComputedStyle(el).getPropertyValue("--user-accent").trim())).toBe("#0891b2");
    await picker.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(await shell.evaluate(el => getComputedStyle(el).getPropertyValue("--user-accent").trim())).toBe(DEFAULT_COLOR_THEME);
    try {
      picker = await openPicker();
      await picker.getByRole("textbox", { name: "HEX color" }).fill("#0891b2");
      await picker.getByRole("button", { name: "Apply color", exact: true }).click();
      await expect(picker).toBeHidden();
      await page.reload({ waitUntil: "networkidle" });
      expect(await shell.evaluate(el => getComputedStyle(el).getPropertyValue("--brand").trim())).toBe("#0891b2");
      const selected = page.locator('nav a[aria-current="page"]').first();
      expect(await selected.evaluate(el => getComputedStyle(el).boxShadow)).toContain("rgb(8, 145, 178)");
      expect(await selected.evaluate(el => getComputedStyle(el).backdropFilter)).toContain("blur");
      await page.goto("/domain-overview", { waitUntil: "networkidle" });
      expect(await shell.evaluate(el => getComputedStyle(el).getPropertyValue("--brand").trim())).toBe("#0891b2");
    } finally {
      picker = await openPicker();
      await picker.getByRole("button", { name: "Reset to purple", exact: true }).click();
      await picker.getByRole("button", { name: "Apply color", exact: true }).click();
      await expect(picker).toBeHidden();
    }
  });

  test("CX and SEO use the same account palette and typography in distinct shells", async ({ page }) => {
    const cx = await page.locator('[data-shell="cx"]').evaluate((el) => ({ brand: getComputedStyle(el).getPropertyValue("--brand").trim(), font: getComputedStyle(el).fontFamily }));
    expect(cx.brand).toBe(DEFAULT_COLOR_THEME);
    expect(cx.font).toContain("Manrope CX");
    await page.goto("/domain-overview", { waitUntil: "networkidle" });
    await expect(page.locator('[data-shell="cx"]')).toHaveCount(0);
    const seo = await page.locator("main").evaluate((el) => ({ brand: getComputedStyle(el).getPropertyValue("--brand").trim(), font: getComputedStyle(el).fontFamily }));
    expect(seo.brand).toBe(DEFAULT_COLOR_THEME);
    expect(seo.font).toBe(cx.font);
  });
});
