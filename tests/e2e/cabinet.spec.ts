import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

async function expectNoViolations(page: Page, label: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const summary = violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`);
  expect(summary, `${label}\n${summary.join("\n")}`).toEqual([]);
}

const rowTexts = (page: Page) => page.getByRole("table", { name: "Your ingredient cabinet" }).getByRole("row");

test.describe("the ingredient cabinet", () => {
  test("stock the cabinet, compose from it, and see what to buy", async ({ signedIn: page }) => {
    // 1. Paste a list into an empty cabinet.
    await page.goto("/cabinet");
    await expect(page.getByText("Your cabinet is empty")).toBeVisible();
    await page.getByRole("button", { name: "Paste a list" }).click();
    const paste = page.getByRole("dialog", { name: "Paste a list" });
    await paste.getByLabel("Materials, one per line").fill("Bergamot FCF\nHedione\nIso E Super\nAmbroxan 10% in DPG\nVetiver");
    await paste.getByRole("button", { name: "Add to cabinet" }).click();
    await expect(paste.getByText("Added 5 materials.")).toBeVisible();
    await paste.getByRole("button", { name: "Done" }).click();
    await expect(rowTexts(page)).toHaveCount(6); // header + 5

    // 2. Record how much Ambroxan is left.
    await page.getByRole("button", { name: "Edit Ambroxan, 10% in DPG" }).click();
    const edit = page.getByRole("dialog", { name: "Ambroxan" });
    await edit.getByLabel("Amount on hand").fill("0.2");
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(edit).toBeHidden();
    await expect(page.getByRole("row", { name: /Ambroxan/ })).toContainText("0.2 g");
    await expectNoViolations(page, "/cabinet with materials");

    // 3. Compose from the cabinet (the mock AI returns "Lantern Rain").
    await page.getByRole("link", { name: "Compose from my cabinet →" }).click();
    await expect(page).toHaveURL(/\/builder\?mode=ingredients/);
    await expect(page.getByText("5 of 5 selected")).toBeVisible();
    // Allow 3 to buy, and check that's what the server is asked for.
    const more = page.getByRole("button", { name: "Allow one more to buy" });
    for (let i = 0; i < 3; i++) await more.click();
    await expect(page.getByRole("status").filter({ hasText: "to buy" })).toHaveText("Up to 3 to buy");
    await expectNoViolations(page, "/builder composing from the cabinet");
    const sent = page.waitForRequest((r) => r.url().endsWith("/api/builder/generate") && r.method() === "POST");
    await page.getByRole("button", { name: "Compose formula" }).click();
    expect((await sent).postDataJSON()).toMatchObject({ mode: "ingredients", allowPurchases: 3 });
    await expect(page.getByRole("heading", { name: "Lantern Rain" })).toBeVisible();

    // 4. What you own, what's short, and what to buy. 50 ml at 18% needs 0.36 ml of Ambroxan at 10%.
    await expect(page.getByText(/^You own/)).toHaveText("You own 4 of 9 materials · 1 running short for this batch");
    const table = page.getByRole("table").first();
    await expect(table.getByRole("row", { name: /Ambroxan/ })).toContainText("In cabinet · short");
    await expect(table.getByRole("row", { name: /Fir balsam absolute/ })).toContainText("Need to buy");
    const shopping = page.getByRole("region", { name: "Shopping list" });
    await expect(shopping).toContainText("Vetiver oil (Haiti)");
    await expect(shopping).toContainText("Fir balsam absolute");
    await table.getByRole("row", { name: /Ambroxan/ }).click();
    await expect(page.getByText("Use 0.36 g of your Ambroxan (10% in DPG). You only have 0.2 g.")).toBeVisible();
    await expectNoViolations(page, "/builder with a cabinet formula");

    // 5. "I own this": the plain "Vetiver" in the cabinet is the formula's Haitian vetiver.
    await table.getByRole("row", { name: /Vetiver oil \(Haiti\)/ }).click();
    await page.getByLabel("I own this as").selectOption({ label: "Vetiver" });
    await page.getByRole("button", { name: "Link", exact: true }).click();
    await expect(page.getByText(/^You own/)).toHaveText("You own 5 of 9 materials · 1 running short for this batch");
    await expect(shopping).not.toContainText("Vetiver oil (Haiti)");

    // 6. The link is saved.
    await page.goto("/cabinet");
    await page.getByRole("button", { name: "Edit Vetiver, Neat" }).click();
    await expect(page.getByRole("dialog", { name: "Vetiver" }).getByText("Vetiver oil (Haiti)")).toBeVisible();
  });

  test("Compose falls back to typing a list when the cabinet is empty", async ({ signedIn: page }) => {
    await page.goto("/builder?mode=ingredients");
    await expect(page.getByLabel("Materials you own")).toBeVisible();
    await expect(page.getByRole("link", { name: "cabinet", exact: true })).toBeVisible();
  });

  test("a visitor can't see or change the cabinet", async ({ signedIn: page, browser }) => {
    const created = await page.request.post("/api/cabinet", { data: { name: "Secret Accord", notes: "PRIVATE-CABINET" } });
    expect(created.status()).toBe(201);
    const visitor = await browser.newContext();

    const pageRes = await visitor.request.get("/cabinet", { maxRedirects: 0 });
    expect(pageRes.status()).toBe(307);
    expect(pageRes.headers().location).toContain("/login");
    for (const [method, url] of [
      ["get", "/api/cabinet"],
      ["post", "/api/cabinet"],
      ["post", "/api/cabinet/bulk"],
    ] as const) {
      const res = await visitor.request[method](url, { data: { name: "x", materials: [{ name: "x" }] } });
      expect(res.status()).toBe(401);
      expect(await res.text()).not.toContain("PRIVATE-CABINET");
    }
    expect(await (await visitor.request.get("/collection")).text()).not.toContain("Secret Accord");
    await visitor.close();

    const list = await (await page.request.get("/api/cabinet")).json();
    expect(list.data.map((m: { name: string }) => m.name)).toEqual(["Secret Accord"]);
  });
});
