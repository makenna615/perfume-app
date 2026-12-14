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

    test("notebook list and a formula with a batch and notes", async ({ page }) => {
      await logIn(page, "/builder");
      const formula = {
        name: "Lantern Rain",
        olfactiveFamily: "Woody aromatic",
        tips: [],
        warnings: [],
        ingredients: [
          { ingredientName: "Hedione", percentage: 60, role: "middle", dilution: "100%" },
          { ingredientName: "Ambroxan", percentage: 40, role: "base", dilution: "10%" },
        ],
      };
      const created = await page.request.post("/api/notebook", { data: { formula } });
      expect(created.status()).toBe(201);
      const { data } = await created.json();
      const mixedOn = new Date(Date.now() - 8 * 86_400_000).toISOString().slice(0, 10);
      const logged = await page.request.post(`/api/notebook/versions/${data.versions[0].id}/batches`, {
        data: { mixedOn, sizeMl: 30, concentrationPercent: 18, macerationDays: 28 },
      });
      const batchId = (await logged.json()).data.versions[0].batches[0].id;
      await page.request.post(`/api/notebook/batches/${batchId}/notes`, { data: { checkpoint: "fresh", rating: 3, notes: "Sharp", notedOn: mixedOn } });

      await page.goto("/builder?tab=notebook");
      await expect(page.getByRole("link", { name: "Lantern Rain" })).toBeVisible();
      await expectNoViolations(page, "/builder?tab=notebook");
      await page.goto(`/builder/notebook/${data.id}`);
      await expect(page.getByRole("article", { name: /^Batch 1/ })).toContainText("Sharp");
      await expectNoViolations(page, "/builder/notebook/[id]");

      // On a phone the recipe table scrolls sideways; the page itself must not.
      await page.setViewportSize({ width: 375, height: 800 });
      await expectNoViolations(page, "/builder/notebook/[id] on a phone");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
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
