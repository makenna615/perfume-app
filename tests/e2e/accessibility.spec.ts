import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { SHALIMAR, expect, logIn, seed, test } from "./fixtures";

/** Fails on any WCAG 2.1 A/AA violation, listing each rule and the elements involved. */
async function expectNoViolations(page: Page, label: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const summary = violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`);
  expect(summary, `${label}\n${summary.join("\n")}`).toEqual([]);
}

for (const theme of ["light", "dark"] as const) {
  test.describe(`accessibility (${theme} theme)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    });

    test("login page", async ({ page }) => {
      await page.goto("/login");
      await expect(page.getByLabel("Password")).toBeVisible();
      await expectNoViolations(page, "/login");
    });

    test("public collection", async ({ page, browser }) => {
      await logIn(page);
      await seed(page, [SHALIMAR]);
      const visitorContext = await browser.newContext({ colorScheme: theme, reducedMotion: "reduce" });
      const visitor = await visitorContext.newPage();
      await visitor.goto("/collection");
      await expect(visitor.getByRole("button", { name: /^Shalimar by Guerlain/ })).toBeVisible();
      await expectNoViolations(visitor, "/collection");
      await visitorContext.close();
    });

    for (const path of ["/", "/discover", "/builder", "/ingredients", "/cabinet", "/shelf"]) {
      test(`signed-in page ${path}`, async ({ page }) => {
        await logIn(page, path);
        await page.waitForLoadState("networkidle");
        await expectNoViolations(page, path);
      });
    }
  });
}
