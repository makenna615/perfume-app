import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

async function expectNoViolations(page: Page, label: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const summary = violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(", ")}`);
  expect(summary, `${label}\n${summary.join("\n")}`).toEqual([]);
}

async function stock(page: Page, material: Record<string, unknown>) {
  const res = await page.request.post("/api/cabinet", { data: material });
  expect(res.status(), await res.text()).toBe(201);
}

const cabinetRow = (page: Page, name: RegExp) => page.getByRole("table", { name: "Your ingredient cabinet" }).getByRole("row", { name });

test.describe("the formula lab notebook", () => {
  // Entrance animations fade in from transparent; scan the settled page, not a frame mid-fade.
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
  });

  test("save from Compose, log a batch, note how it smells, and make new versions", async ({ signedIn: page }) => {
    await stock(page, { name: "Hedione", amount: 30, unit: "g" });
    await stock(page, { name: "Ambroxan", dilutionPercent: 10, solvent: "DPG", amount: 5, unit: "g" });

    // 1. Compose (the mock AI returns "Lantern Rain") and save it.
    await page.goto("/builder");
    await page.getByLabel("The memory or mood").fill("A walk through a wet pine forest at dusk");
    await page.getByRole("button", { name: "Compose formula" }).click();
    await expect(page.getByRole("heading", { name: "Lantern Rain" })).toBeVisible();
    await page.getByRole("button", { name: "Save to notebook" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved as" })).toHaveText(/Saved as Lantern Rain · version 1/);
    await expect(page.getByRole("link", { name: /Notebook 1/ })).toBeVisible(); // the tab's count

    // 2. The notebook tab lists it; open it.
    await page.getByRole("link", { name: /Notebook 1/ }).click();
    await expect(page).toHaveURL(/\/builder\?tab=notebook$/);
    const card = page.getByRole("listitem").filter({ hasText: "Lantern Rain" });
    await expect(card).toContainText("Version 1 · no batches");
    await expectNoViolations(page, "/builder?tab=notebook");
    await card.getByRole("link", { name: "Lantern Rain" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Lantern Rain" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "The recipe" })).toBeVisible();
    await expectNoViolations(page, "a notebook formula");

    // 3. Log a batch: 50 ml at 18% is 9 ml of concentrate. Hedione 22% = 1.98 g; Ambroxan 4% at 10% = 0.36 g of the 10% bottle.
    await page.getByRole("button", { name: "Log a batch" }).click();
    const log = page.getByRole("dialog", { name: "Log a batch" });
    await expect(log.getByRole("row", { name: /Hedione/ })).toContainText("uses 1.98 g");
    await expect(log.getByRole("row", { name: /Hedione/ })).toContainText("28.02 g left");
    await expect(log.getByRole("row", { name: /Ambroxan/ })).toContainText("uses 0.36 g");
    await expect(log.getByLabel(/Subtract what this batch uses/)).toBeChecked();
    await expectNoViolations(page, "log a batch dialog");
    await log.getByRole("button", { name: "Log batch" }).click();
    await expect(log).toBeHidden();
    const batch = page.getByRole("article", { name: /^Batch 1 of version 1/ });
    await expect(batch).toContainText("Macerating · day 0 of 28");
    await expect(batch).toContainText("Hedione 1.98 g");

    // 4. The fresh smell.
    await batch.getByRole("button", { name: "Add notes: Fresh, Batch 1" }).click();
    const note = page.getByRole("dialog", { name: "Fresh smell" });
    // Click the star itself (the radio's visible label), as a person would.
    const fourStars = note.getByRole("radio", { name: "4 of 5 stars" });
    await note.locator("label").filter({ has: page.getByRole("radio", { name: "4 of 5 stars" }) }).click();
    await expect(fourStars).toBeChecked();
    await note.getByLabel("Notes").fill("Bright and peppery");
    await expectNoViolations(page, "smell note dialog");
    await note.getByRole("button", { name: "Save note" }).click();
    await expect(note).toBeHidden();
    await expect(batch).toContainText("4 of 5 stars");
    await expect(batch).toContainText("Bright and peppery");
    await expect(batch.getByRole("button", { name: "Edit Fresh note for Batch 1" })).toBeVisible();

    // 5. Version 2 by hand: less Hedione, more Galaxolide.
    const newVersion = page.getByRole("button", { name: "New version" });
    await newVersion.click();
    await page.getByRole("button", { name: /Edit by hand/ }).click();
    const editor = page.getByRole("dialog", { name: "Version 2" });
    await editor.getByLabel("Percent of Hedione").fill("20");
    await expect(editor.getByText(/^Total/)).toHaveText("Total 98% · 2% to add");
    await editor.getByLabel("Percent of Galaxolide 50").fill("14");
    await expect(editor.getByText(/^Total/)).toHaveText("Total 100% ✓");
    await editor.getByLabel("What changed (optional)").fill("Less Hedione");
    await expectNoViolations(page, "version editor dialog");
    await editor.getByRole("button", { name: "Save as version 2" }).click();
    await expect(editor).toBeHidden();
    await expect(newVersion).toBeFocused(); // focus comes back to where it started
    await expect(page.getByRole("button", { name: /Version 2/, pressed: true })).toContainText("Less Hedione");
    await expect(page.getByText("No batches of version 2 yet.", { exact: false })).toBeVisible();

    // 6. Compare.
    await page.getByRole("button", { name: "Compare versions" }).click();
    const compare = page.getByRole("dialog", { name: "Compare versions" });
    await expect(compare.getByRole("row", { name: /Hedione/ })).toContainText("22%20%▼ down 2");
    await expect(compare.getByRole("row", { name: /Galaxolide/ })).toContainText("12%14%▲ up 2");
    await expectNoViolations(page, "compare dialog");
    await page.keyboard.press("Escape");

    // 7. Ask the AI (from version 2). Nothing is saved until "Save as version 3".
    const sent = page.waitForRequest((r) => r.url().includes("/revise") && r.method() === "POST");
    await newVersion.click();
    await page.getByRole("button", { name: /Ask the AI/ }).click();
    const revise = page.getByRole("dialog", { name: "Ask the AI for version 3" });
    await expect(revise.getByLabel(/Use my smell notes/)).toBeDisabled(); // version 2 has no notes yet
    await revise.getByRole("button", { name: "Propose version 3" }).click();
    await expect(revise.getByRole("alert")).toHaveText("Describe what should change.");
    await revise.getByLabel("What should change?").fill("Back to the brighter heart");
    await revise.getByLabel(/Only what’s in my cabinet/).check();
    await page.getByRole("button", { name: "Allow one more to buy" }).click();
    await revise.getByRole("button", { name: "Propose version 3" }).click();
    expect((await sent).postDataJSON()).toEqual({ request: "Back to the brighter heart", useNotes: false, cabinetOnly: true, allowPurchases: 1 });
    await expect(revise.getByRole("row", { name: /Hedione/ })).toContainText("20%22%▲ up 2");
    await expect(revise.getByText(/Uses 7 materials that aren't in your cabinet/)).toBeVisible();
    await expectNoViolations(page, "AI proposal");
    await expect(page.getByRole("button", { name: /^Version \d/ })).toHaveCount(2);
    await revise.getByRole("button", { name: "Save as version 3" }).click();
    await expect(revise).toBeHidden();
    await expect(page.getByRole("button", { name: /Version 3/, pressed: true })).toContainText("AI: Back to the brighter heart");

    // 8. Delete the batch and put its stock back.
    await page.getByRole("button", { name: /Version 1/ }).click();
    await page.getByRole("button", { name: "Delete Batch 1" }).click();
    const remove = page.getByRole("dialog", { name: "Delete batch 1?" });
    await expect(remove.getByLabel(/Put the stock it used back/)).toBeChecked();
    await expect(page.request.get("/api/cabinet").then((r) => r.json())).resolves.toMatchObject({
      data: expect.arrayContaining([expect.objectContaining({ name: "Hedione", amount: 28.02 })]),
    });
    await remove.getByRole("button", { name: "Delete batch" }).click();
    await expect(remove).toBeHidden();
    await expect(page.getByText("No batches of version 1 yet.", { exact: false })).toBeVisible();
    await page.goto("/cabinet");
    await expect(cabinetRow(page, /Hedione/)).toContainText("30 g");
    await expect(cabinetRow(page, /Ambroxan/)).toContainText("5 g");

    // 9. Delete the formula.
    await page.goto("/builder?tab=notebook");
    await page.getByRole("link", { name: "Lantern Rain" }).click();
    await page.getByRole("button", { name: "Delete formula" }).click();
    await page.getByRole("dialog", { name: "Delete Lantern Rain?" }).getByRole("button", { name: "Delete formula" }).click();
    await expect(page).toHaveURL(/\/builder\?tab=notebook$/);
    await expect(page.getByText("Your notebook is empty")).toBeVisible();
  });

  test("an unknown formula says so instead of breaking", async ({ signedIn: page }) => {
    await page.goto("/builder/notebook/00000000-0000-4000-8000-000000000000");
    await expect(page.getByText("This formula isn’t in your notebook")).toBeVisible();
    await expect(page.getByRole("link", { name: "← Notebook" })).toBeVisible();
  });

  test("a visitor can't open the notebook or its data", async ({ page }) => {
    await page.goto("/builder/notebook/00000000-0000-4000-8000-000000000000");
    await expect(page).toHaveURL(/\/login/);
    const res = await page.request.get("/api/notebook");
    expect(res.status()).toBe(401);
  });
});
