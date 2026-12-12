import { test as base, expect, type APIRequestContext, type Page } from "@playwright/test";
import { E2E_PASSWORD, E2E_PORTS } from "./env";

export { expect };

export interface NewPerfume {
  name: string;
  brand?: string;
  status?: "full" | "decant" | "sample" | "wishlist" | "finished";
  sizeMl?: number;
  rating?: number;
  favorite?: boolean;
  privateNotes?: string;
  details?: Record<string, unknown>;
}

/** Empties the shelf in the test database (an endpoint only the local test server has). */
export async function resetDatabase(request: APIRequestContext) {
  const res = await request.post(`http://127.0.0.1:${E2E_PORTS.db}/__reset`, { data: {} });
  expect(res.ok()).toBe(true);
}

/** Signs in through the real login form. */
export async function logIn(page: Page, next = "/shelf") {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Enter" }).click();
  await expect(page).toHaveURL((url) => url.pathname === next && !url.search);
}

/** Adds perfumes through the app's own API, using the browser's signed-in session. */
export async function seed(page: Page, perfumes: NewPerfume[]) {
  for (const perfume of perfumes) {
    const res = await page.request.post("/api/shelf", { data: perfume });
    expect(res.status(), await res.text()).toBe(201);
  }
}

export const test = base.extend<{ signedIn: Page }>({
  page: async ({ page, request }, provide) => {
    await resetDatabase(request);
    await provide(page);
  },
  signedIn: async ({ page }, provide) => {
    await logIn(page);
    await provide(page);
  },
});

export const SHALIMAR: NewPerfume = {
  name: "Shalimar",
  brand: "Guerlain",
  status: "full",
  sizeMl: 50,
  rating: 5,
  favorite: true,
  privateNotes: "PRIVATE-NOTE-gift from grandma",
  details: { fragranceFamily: "Amber Vanilla", notes: { top: ["bergamot"], middle: ["iris"], base: ["vanilla"] } },
};

export const WISHLIST: NewPerfume = {
  name: "Secret Wish",
  brand: "Hidden House",
  status: "wishlist",
  privateNotes: "PRIVATE-NOTE-birthday hint",
};
