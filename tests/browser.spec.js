import { test, expect } from "@playwright/test";

test("home page loads", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/Skylight/);
  await expect(page.locator("#placeName")).toBeVisible();
});

test("exact button opens local spots", async ({ page }) => {
  await page.goto("/");
  await page.click("#exactBtn");
  await expect(page.locator("#insights")).toBeVisible();
});
EOF