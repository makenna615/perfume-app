import { E2E_PASSWORD } from "./env";
import { expect, logIn, test } from "./fixtures";

test.describe("signing in", () => {
  test("private pages redirect to the login page and come back after signing in", async ({ page }) => {
    await page.goto("/builder");
    await expect(page).toHaveURL(/\/login\?next=%2Fbuilder$/);

    await page.getByLabel("Password").fill(E2E_PASSWORD);
    await page.getByRole("button", { name: "Enter" }).click();

    await expect(page).toHaveURL(/\/builder$/);
    await expect(page.getByRole("navigation", { name: "Main" }).first()).toBeVisible();
  });

  test("a wrong password shows an error and grants nothing", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Password").fill("not-the-password");
    await page.getByRole("button", { name: "Enter" }).click();

    await expect(page.getByText("Invalid password")).toBeVisible();
    expect((await page.context().cookies()).map((c) => c.name)).not.toContain("auth_session");
    await page.goto("/shelf");
    await expect(page).toHaveURL(/\/login/);
  });

  test("never redirects off-site after login (open redirect)", async ({ page }) => {
    await page.goto("/login?next=//evil.example/steal");
    await page.getByLabel("Password").fill(E2E_PASSWORD);
    await page.getByRole("button", { name: "Enter" }).click();

    await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:\d+\/$/);
  });

  test("the session cookie is httpOnly and not readable by page scripts", async ({ page }) => {
    await logIn(page, "/discover");

    const cookie = (await page.context().cookies()).find((c) => c.name === "auth_session");
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });
    expect(await page.evaluate(() => document.cookie)).toBe("");
  });

  test("logging out ends the session", async ({ page }) => {
    await logIn(page, "/discover");

    await page.getByRole("button", { name: /log out|sign out/i }).first().click();

    await expect(page).toHaveURL(/\/login/);
    await page.goto("/shelf");
    await expect(page).toHaveURL(/\/login\?next=%2Fshelf/);
  });

  test("APIs answer 401 JSON without a session", async ({ request }) => {
    for (const [method, path] of [
      ["GET", "/api/shelf"],
      ["POST", "/api/builder/generate"],
      ["POST", "/api/perfumes/search"],
      ["GET", "/api/ingredients/search?q=rose"],
      ["POST", "/api/perfume-intelligence"],
    ] as const) {
      const res = await request.fetch(path, { method, data: method === "POST" ? {} : undefined });
      expect(res.status(), `${method} ${path}`).toBe(401);
      expect(await res.json()).toMatchObject({ success: false });
    }
  });

  test("every response carries the security headers", async ({ request }) => {
    for (const path of ["/login", "/collection", "/api/shelf"]) {
      const headers = (await request.get(path, { maxRedirects: 0 })).headers();
      expect(headers["x-frame-options"], path).toBe("DENY");
      expect(headers["content-security-policy"], path).toContain("frame-ancestors 'none'");
      expect(headers["x-content-type-options"], path).toBe("nosniff");
      expect(headers["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
      expect(headers["x-powered-by"], path).toBeUndefined();
    }
  });
});
