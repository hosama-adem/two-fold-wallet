import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures";

async function enterPin(page: Page, pin: string): Promise<void> {
  const pad = page.getByRole("group", { name: /PIN$/ });
  for (const digit of pin) {
    await pad.getByRole("button", { name: digit, exact: true }).click();
  }
}

test("a notice marks read and opens its receipt", async ({ authedPage: page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Notifications, 1 unread" }).click();
  await expect(page.getByRole("heading", { name: "Notifications", exact: true })).toBeVisible();
  await expect(page.getByText("New", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: /Money received/ }).click();
  await expect(page.getByRole("heading", { name: "Receipt", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Notifications", exact: true })).toBeVisible();
});

test("a wrong PIN stays on the page, then the new PIN is saved", async ({ authedPage: page }) => {
  await page.goto("/profile/pin");
  await expect(page.getByRole("heading", { name: "Change your PIN", exact: true })).toBeVisible();

  await enterPin(page, "0000");
  await expect(page.getByText("Choose a new PIN.")).toBeVisible();
  await enterPin(page, "2468");
  await expect(page.getByText("Enter the new PIN again.")).toBeVisible();
  await enterPin(page, "2468");
  await expect(page.getByText("4 tries left")).toBeVisible();

  await expect(page.getByText("Enter your current PIN.")).toBeVisible();
  await enterPin(page, "1357");
  await expect(page.getByText("Choose a new PIN.")).toBeVisible();
  await enterPin(page, "2468");
  await expect(page.getByText("Enter the new PIN again.")).toBeVisible();
  await enterPin(page, "2468");
  await expect(page.getByRole("heading", { name: "PIN changed", exact: true })).toBeVisible();
});

test("profile hides amounts and signs out another device", async ({ authedPage: page }) => {
  await page.goto("/profile");
  await expect(page.getByText("Selam Bekele")).toBeVisible();
  await expect(page.getByText("+251911000035")).toBeVisible();
  await expect(page.getByText("Verified", { exact: true })).toBeVisible();
  await expect(page.getByText("This device")).toBeVisible();
  await expect(page.getByText("Firefox", { exact: true })).toBeVisible();

  const hide = page.getByRole("switch", { name: "Hide amounts" });
  await hide.click();
  await expect(hide).toHaveAttribute("aria-checked", "true");
  await page.goto("/");
  await expect(page.getByText("ETB ••••").first()).toBeVisible();

  await page.goto("/profile");
  await page.getByRole("button", { name: "Sign out that device" }).click();
  await expect(page.getByText("Firefox will have to sign in again.")).toBeVisible();
  await page.getByRole("button", { name: "Yes, sign it out" }).click();
  await expect(page.getByText("Firefox", { exact: true })).toHaveCount(0);
  await expect(page.getByText("This device")).toBeVisible();

  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Twofold", exact: true })).toBeVisible();
});
