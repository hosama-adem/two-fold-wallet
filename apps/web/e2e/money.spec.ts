import { expect, test } from "./fixtures";
import { enterSeedPin, pressKeypad } from "./support/journey";

test("a .77 top-up waits on the provider, then records", async ({ authedPage: page }) => {
  await page.getByRole("link", { name: "Top up", exact: true }).click();
  await page.getByRole("button", { name: /^Telebirr/ }).click();
  await page.getByRole("button", { name: "Enter amount" }).click();

  await pressKeypad(page, "Top-up amount keypad", "1077");
  await expect(page.getByText(/delays, then succeeds/i)).toBeVisible();
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: "Continue to checkout" }).click();
  await expect(page.getByRole("heading", { name: "Finish on the provider" })).toBeVisible();

  await page.getByRole("button", { name: "Return to Twofold" }).click();
  await expect(page.getByRole("heading", { name: "Waiting on the provider" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Top-up recorded" })).toBeVisible();
  await expect(page.getByRole("link", { name: "View receipt" })).toBeVisible();
});

test("cashes out to a saved destination", async ({ authedPage: page }) => {
  await page.getByRole("link", { name: "Cash out", exact: true }).click();
  await page.getByRole("button", { name: /My Telebirr/ }).click();
  await page.getByRole("button", { name: "Enter amount" }).click();
  await page.getByRole("button", { name: "50 birr" }).click();
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: "Enter PIN" }).click();
  await enterSeedPin(page);

  await expect(page.getByRole("heading", { name: "Cashed out" })).toBeVisible();
  await expect(page.getByRole("link", { name: "View receipt" })).toBeVisible();
});

test("a .13 cash-out is declined and the hold is refunded", async ({ authedPage: page }) => {
  await page.getByRole("link", { name: "Cash out", exact: true }).click();
  await page.getByRole("button", { name: /My Telebirr/ }).click();
  await page.getByRole("button", { name: "Enter amount" }).click();
  await pressKeypad(page, "Cash-out amount keypad", "113");
  await expect(page.getByText(/decline and refund/i)).toBeVisible();
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: "Enter PIN" }).click();
  await enterSeedPin(page);

  await expect(page.getByRole("heading", { name: "Cash-out failed — refunded" })).toBeVisible();
  await expect(page.getByRole("status").getByText(/hold is released/i)).toBeVisible();
});
