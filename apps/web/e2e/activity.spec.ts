import { readFile } from "node:fs/promises";

import { expect, test } from "./fixtures";
import { PAGE_TWO_NAME, RECIPIENT } from "./support/seed";

test.use({ viewport: { width: 420, height: 700 } });

test("filters transfers out of the mixed ledger", async ({ authedPage: page }) => {
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Activity" }).click();
  await expect(page.getByRole("heading", { name: "Activity" })).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(RECIPIENT.displayName) }).first()).toBeVisible();
  await expect(page.getByText("Top up", { exact: true }).first()).toBeVisible();

  await page.getByLabel("Kind").selectOption({ label: "Transfers" });
  await expect(page.getByText("Top up", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: new RegExp(RECIPIENT.displayName) }).first()).toBeVisible();
});

test("infinite scroll reaches the oldest row", async ({ authedPage: page }) => {
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Activity" }).click();
  await expect(page.getByRole("link", { name: new RegExp(RECIPIENT.displayName) }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(PAGE_TWO_NAME) })).toHaveCount(0);

  const sentinel = page.locator("[data-e2e='activity-more']");
  await sentinel.scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 800);
  await expect(page.getByRole("link", { name: new RegExp(PAGE_TWO_NAME) })).toBeVisible();
});

test("opens a receipt and downloads the CSV statement", async ({ authedPage: page }) => {
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Activity" }).click();
  await page.getByRole("link", { name: new RegExp(RECIPIENT.displayName) }).first().click();

  await expect(page.getByRole("heading", { name: "Receipt" })).toBeVisible();
  await expect(page.getByText(RECIPIENT.displayName)).toBeVisible();
  await expect(page.getByRole("button", { name: /TF\d+/ })).toBeVisible();

  await page.getByRole("link", { name: "Activity" }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const download = await downloadPromise;

  expect(download.suggestedFilename()).toBe("twofold-statement.csv");
  const file = await download.path();
  expect(file).toBeTruthy();
  const csv = await readFile(file ?? "", "utf8");
  expect(csv.startsWith("reference,kind,status,direction,amount_minor,currency,counterparty")).toBe(
    true,
  );
  expect(csv).toContain(RECIPIENT.displayName);
  expect(csv).toContain(PAGE_TWO_NAME);
});
