import { expect, type Locator, type Page } from "@playwright/test";

import { SEEDED_USER } from "./seed";

/**
 * The phone box starts as "+251". Playwright's fill can append onto that
 * prefix under React, so set the DOM value and tell the form about it.
 */
async function replaceField(locator: Locator, value: string): Promise<void> {
  await locator.evaluate((el, next) => {
    const input = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, next);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
  await expect(locator).toHaveValue(value);
}

/** Sign in through the real form. The access token stays in memory; the cookie survives reloads. */
export async function loginAsSeed(page: Page): Promise<void> {
  await page.goto("/login");
  await replaceField(page.getByLabel("Phone"), SEEDED_USER.phone);
  await replaceField(page.getByLabel("Password"), SEEDED_USER.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Available balance" })).toBeVisible();
}
