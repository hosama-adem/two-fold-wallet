import { expect, test } from "./fixtures";
import { enterPin, enterSeedPin, reachSendPin } from "./support/journey";
import { RECIPIENT } from "./support/seed";

test("sends to Abebe and opens the receipt", async ({ authedPage: page }) => {
  await reachSendPin(page);
  await enterSeedPin(page);

  await expect(page.getByRole("heading", { name: "Sent" })).toBeVisible();
  await expect(page.getByText("ETB 50.00")).toBeVisible();

  await page.getByRole("link", { name: "View receipt" }).click();
  await expect(page.getByRole("heading", { name: "Receipt" })).toBeVisible();
  await expect(page.getByText(RECIPIENT.displayName)).toBeVisible();
  await expect(page.getByRole("button", { name: /TF-[A-Z0-9]+-[A-Z0-9]+/ })).toBeVisible();
});

test("a wrong PIN stays on the sheet, and the next PIN sends", async ({ authedPage: page }) => {
  await reachSendPin(page);
  await enterPin(page, "0000");

  const dialog = page.getByRole("dialog", { name: "Enter your PIN" });
  await expect(dialog.getByRole("alert")).toContainText("PIN doesn't match");
  await dialog.getByRole("button", { name: "Try PIN again" }).click();
  await enterSeedPin(page);

  await expect(page.getByRole("heading", { name: "Sent" })).toBeVisible();
});

test("keyboard focus cannot leave the PIN sheet", async ({ authedPage: page }) => {
  await reachSendPin(page);
  const dialog = page.getByRole("dialog", { name: "Enter your PIN" });

  for (let i = 0; i < 14; i += 1) {
    await page.keyboard.press("Tab");
    const inside = await dialog.evaluate((node) => node.contains(document.activeElement));
    expect(inside).toBe(true);
  }

  await page.keyboard.press("Shift+Tab");
  const stillInside = await dialog.evaluate((node) => node.contains(document.activeElement));
  expect(stillInside).toBe(true);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Check the total" })).toBeVisible();
});
