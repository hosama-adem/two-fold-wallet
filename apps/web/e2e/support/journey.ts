import { expect, type Page } from "@playwright/test";

import { RECIPIENT, SEEDED_USER } from "./seed";

export async function reachSendPin(page: Page): Promise<void> {
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Send" }).click();
  await page.getByLabel("Phone or @handle").fill(RECIPIENT.phone);
  await page.getByRole("button", { name: "Find" }).click();
  await expect(page.getByRole("heading", { name: RECIPIENT.displayName })).toBeVisible();
  await page.getByRole("button", { name: "Enter amount" }).click();
  await page.getByRole("button", { name: "50 birr" }).click();
  await page.getByRole("button", { name: "Review fee" }).click();
  await page.getByRole("button", { name: "Enter PIN" }).click();
  await expect(page.getByRole("dialog", { name: "Enter your PIN" })).toBeVisible();
}

export async function enterPin(page: Page, pin: string): Promise<void> {
  const dialog = page.getByRole("dialog", { name: "Enter your PIN" });
  await expect(dialog).toBeVisible();
  for (const digit of pin) {
    await dialog.getByRole("button", { name: digit, exact: true }).click();
  }
}

export async function enterSeedPin(page: Page): Promise<void> {
  await enterPin(page, SEEDED_USER.pin);
}

export async function pressKeypad(page: Page, label: string, digits: string): Promise<void> {
  const pad = page.getByRole("group", { name: label });
  for (const digit of digits) {
    await pad.getByRole("button", { name: digit, exact: true }).click();
  }
}
