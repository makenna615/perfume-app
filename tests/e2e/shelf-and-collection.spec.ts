import { SHALIMAR, WISHLIST, expect, seed, test } from "./fixtures";

test.describe("the private shelf", () => {
  test("add a perfume manually; it appears on the shelf and in the public collection", async ({ signedIn: page, browser }) => {
    await expect(page.getByText("Your shelf is empty")).toBeVisible();
    await page.getByRole("button", { name: "Add your first perfumes" }).click();
    const dialog = page.getByRole("dialog", { name: "Add perfumes" });
    await dialog.getByRole("button", { name: "Add it manually" }).click();

    await dialog.getByLabel("Perfume name").fill("Terre d'Hermès");
    await dialog.getByRole("textbox", { name: "Brand", exact: true }).fill("Hermès");
    await dialog.getByLabel("Scent family").fill("Woody Spicy");
    await dialog.getByLabel("Top notes").fill("orange, grapefruit");
    await dialog.getByLabel("Heart notes").fill("pepper, pelargonium");
    await dialog.getByLabel("Base notes").fill("vetiver, cedar");
    await dialog.getByLabel("Bottle size in ml").fill("100");
    await dialog.getByRole("button", { name: "Add to shelf" }).click();

    await expect(dialog.getByText("Added Terre d'Hermès to your shelf.")).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("button", { name: "Terre d'Hermès by Hermès" })).toBeVisible();

    // A logged-out visitor sees it on the public page.
    const visitor = await browser.newPage();
    await visitor.goto("/collection");
    await expect(visitor.getByRole("button", { name: /^Terre d'Hermès by Hermès/ })).toBeVisible();
    await visitor.close();
  });

  test("rejects adding the same perfume twice", async ({ signedIn: page }) => {
    await seed(page, [SHALIMAR]);
    await page.reload();
    await page.getByRole("button", { name: "Add perfumes" }).click();
    const dialog = page.getByRole("dialog", { name: "Add perfumes" });
    await dialog.getByRole("button", { name: "Add it manually" }).click();

    await dialog.getByLabel("Perfume name").fill("shalimar");
    await dialog.getByRole("textbox", { name: "Brand", exact: true }).fill("GUERLAIN");
    await dialog.getByRole("button", { name: "Add to shelf" }).click();

    await expect(dialog.getByText("This perfume is already on your shelf.")).toBeVisible();
  });

  test("edit rating, favorite and private notes; changes persist after reload", async ({ signedIn: page }) => {
    await seed(page, [{ ...SHALIMAR, rating: 3, favorite: false, privateNotes: "" }]);
    await page.reload();

    await page.getByRole("button", { name: "Shalimar by Guerlain" }).click();
    const sheet = page.getByRole("dialog", { name: "Shalimar" });
    await sheet.getByRole("radio", { name: "5 stars" }).click();
    await sheet.getByRole("checkbox", { name: "Favorite" }).check();
    await sheet.getByPlaceholder("Where you bought it").fill("Wear on rainy days");
    await sheet.getByRole("button", { name: "Save changes" }).click();
    await expect(sheet.getByRole("button", { name: "Save changes" })).toBeDisabled();

    await page.reload();
    await page.getByRole("button", { name: "Shalimar by Guerlain" }).click();
    await expect(sheet.getByRole("radio", { name: "5 stars" })).toHaveAttribute("aria-checked", "true");
    await expect(sheet.getByRole("checkbox", { name: "Favorite" })).toBeChecked();
    await expect(sheet.getByPlaceholder("Where you bought it")).toHaveValue("Wear on rainy days");
  });

  test("moving a perfume to the wishlist hides it from the public collection", async ({ signedIn: page, browser }) => {
    await seed(page, [SHALIMAR]);
    await page.reload();

    await page.getByRole("button", { name: "Shalimar by Guerlain" }).click();
    const sheet = page.getByRole("dialog", { name: "Shalimar" });
    await sheet.getByLabel("Status").selectOption({ label: "Wishlist" });
    await sheet.getByRole("button", { name: "Save changes" }).click();
    await expect(sheet.getByRole("button", { name: "Save changes" })).toBeDisabled();

    const visitor = await browser.newPage();
    await visitor.goto("/collection");
    await expect(visitor.getByText("Nothing on the shelf yet")).toBeVisible();
    await expect(visitor.getByText("Shalimar")).toHaveCount(0);
    await visitor.close();
  });

  test("remove a perfume after confirming", async ({ signedIn: page }) => {
    await seed(page, [SHALIMAR]);
    await page.reload();

    await page.getByRole("button", { name: "Shalimar by Guerlain" }).click();
    const sheet = page.getByRole("dialog", { name: "Shalimar" });
    await sheet.getByRole("button", { name: /^Remove/ }).click();
    await sheet.getByRole("button", { name: "Remove", exact: true }).click();

    await expect(page.getByText("Your shelf is empty")).toBeVisible();
    await page.reload();
    await expect(page.getByText("Your shelf is empty")).toBeVisible();
  });
});

test.describe("the public collection", () => {
  test("shows owned bottles in a grid, with no private data anywhere in the page", async ({ signedIn: page, browser }) => {
    await seed(page, [SHALIMAR, WISHLIST]);

    const visitor = await browser.newPage(); // fresh context: not signed in
    const response = await visitor.goto("/collection");
    const html = (await response!.text()) + (await visitor.content());

    await expect(visitor.getByRole("radio", { name: "Grid" })).toHaveAttribute("aria-checked", "true");
    await expect(visitor.getByRole("button", { name: /^Shalimar by Guerlain/ })).toBeVisible();
    expect(html).not.toContain("PRIVATE-NOTE");
    expect(html).not.toContain("Secret Wish");
    expect(html).not.toContain("Hidden House");
    expect(html).not.toMatch(/"sizeMl"|privateNotes|"wishlist"/);
    expect(html).not.toMatch(/shelf\/[0-9a-f-]{36}-photo/); // no storage paths
    await visitor.close();
  });

  test("visitors can open a perfume, but get no links into the private app", async ({ signedIn: page, browser }) => {
    await seed(page, [SHALIMAR]);

    const visitor = await browser.newPage();
    await visitor.goto("/collection");
    await expect(visitor.getByRole("navigation", { name: "Main" })).toHaveCount(0);
    for (const href of ["/shelf", "/builder", "/discover", "/ingredients"]) {
      await expect(visitor.locator(`a[href^="${href}"]:visible`)).toHaveCount(0);
    }

    await visitor.getByRole("button", { name: /Shalimar/ }).first().click();
    const sheet = visitor.getByRole("dialog", { name: "Shalimar" });
    await expect(sheet.getByText("vanilla", { exact: false }).first()).toBeVisible();
    await expect(sheet.getByText(/Private notes|Save changes|Remove/)).toHaveCount(0);
    await visitor.close();
  });

  test("shared links get a preview card: full Open Graph tags and a public 1200×630 image", async ({ signedIn: page, browser }) => {
    await seed(page, [SHALIMAR, WISHLIST]);
    const visitor = await browser.newContext(); // what a link-preview crawler sees: no session

    const html = await (await visitor.request.get("/collection")).text();
    const meta = (key: string) =>
      html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`))?.[1]?.replaceAll("&amp;", "&");

    expect(meta("og:title")).toBe("The Collection · Memories Into Perfumes");
    expect(meta("og:description")).toMatch(/bottle by bottle/);
    expect(meta("og:url")).toBe("https://memories-into-perfumes.vercel.app/collection");
    expect(meta("og:type")).toBe("website");
    expect(meta("og:image:width")).toBe("1200");
    expect(meta("og:image:height")).toBe("630");
    expect(meta("og:image:alt")).toMatch(/perfume/i);
    expect(meta("twitter:card")).toBe("summary_large_image");
    // Crawlers need an absolute URL on the public site.
    const image = new URL(meta("og:image")!);
    expect(image.origin).toBe("https://memories-into-perfumes.vercel.app");
    expect(image.pathname).toBe("/collection/opengraph-image");
    expect(meta("twitter:image")).toBe(meta("og:image"));

    // The same path on this server is public and is a real PNG of the declared size.
    const res = await visitor.request.get(image.pathname + image.search);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toBe("image/png");
    expect(res.headers()["cache-control"]).toBe("public, max-age=3600, s-maxage=3600"); // Next must not override it
    const png = await res.body();
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    await visitor.close();
  });

  test("a visitor can't use the shelf API", async ({ signedIn: page, browser }) => {
    await seed(page, [SHALIMAR]);
    const visitor = await browser.newContext();

    const res = await visitor.request.get("/api/shelf");

    expect(res.status()).toBe(401);
    expect(await res.text()).not.toContain("Shalimar");
    await visitor.close();
  });
});
