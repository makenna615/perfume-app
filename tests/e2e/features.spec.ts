import { expect, test } from "./fixtures";

// The AI runs in mock mode (AI_PROVIDER=mock), so answers are fixed and no network is used.

test.describe("AI features (mock provider)", () => {
  test("Discover: search perfumes by notes", async ({ signedIn: page }) => {
    await page.goto("/discover");
    await page.getByRole("radio", { name: /Search by notes/ }).click();
    await page.getByLabel("Notes, separated by commas").fill("pineapple, birch");
    await page.getByRole("button", { name: "Search", exact: true }).click();

    await expect(page.getByText("Club de Nuit Intense Man")).toBeVisible();
    await expect(page).toHaveURL(/mode=notes&q=pineapple%2C%20birch/);
  });

  test("Compose: a formula whose percentages total 100%, with a working batch calculator", async ({ signedIn: page }) => {
    await page.goto("/builder");
    await page.getByLabel("The memory or mood").fill("A walk through a wet pine forest at dusk");
    await page.getByRole("button", { name: "Compose formula" }).click();

    await expect(page.getByRole("heading", { name: "Lantern Rain" })).toBeVisible();
    const percentages = await page.locator("tbody tr td:nth-child(2)").allTextContents();
    const total = percentages.map((p) => Number.parseFloat(p)).reduce((a, b) => a + b, 0);
    expect(percentages.length).toBeGreaterThan(3);
    expect(Math.round(total * 10)).toBe(1000);

    // 100 ml Extrait (25%) → Hedione at 22% of 25 ml = 5.5 ml
    await page.getByRole("button", { name: "100 ml" }).click();
    await page.getByRole("button", { name: "Extrait" }).click();
    const hedione = page.locator("tbody tr", { hasText: "Hedione" }).first();
    await expect(hedione.locator("td").nth(2)).toHaveText("5.5 ml");
  });

  test("Materials: search and open a material profile", async ({ signedIn: page }) => {
    await page.goto("/ingredients");
    await page.getByLabel("A material, note or family").fill("iso e super");
    await page.getByRole("button", { name: "Search", exact: true }).click();

    await expect(page.getByText("Iso E Super").first()).toBeVisible();
  });
});

test.describe("dark mode", () => {
  test("the switch persists across reloads and applies before first paint", async ({ signedIn: page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/discover");
    const toggle = page.getByRole("switch", { name: "Dark mode" }).first();
    await expect(toggle).toHaveAttribute("aria-checked", "false");

    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    // Record the theme as soon as <body> exists, before any app script runs: no light flash.
    await page.addInitScript(() => {
      new MutationObserver((_, observer) => {
        if (document.body) {
          (window as unknown as { firstTheme: string | null }).firstTheme = document.documentElement.getAttribute("data-theme");
          observer.disconnect();
        }
      }).observe(document, { childList: true, subtree: true });
    });
    await page.reload();

    expect(await page.evaluate(() => (window as unknown as { firstTheme: string | null }).firstTheme)).toBe("dark");
    await expect(page.getByRole("switch", { name: "Dark mode" }).first()).toHaveAttribute("aria-checked", "true");
  });

  test("follows the system setting when nothing was chosen", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/login");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });
});
