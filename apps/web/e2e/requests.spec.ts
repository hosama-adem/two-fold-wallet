import { expect, test } from "./fixtures";
import { enterSeedPin } from "./support/journey";
import { RECIPIENT } from "./support/seed";

test("asks Abebe, then pays the waiting request once", async ({ authedPage: page }) => {
  await expect(page.getByRole("link", { name: "1 request waiting" })).toBeVisible();

  await page.getByRole("link", { name: "Request", exact: true }).click();
  await page.getByLabel("Phone or @handle").fill(`@${RECIPIENT.handle}`);
  await page.getByRole("button", { name: "Find" }).click();
  await expect(page.getByRole("heading", { name: RECIPIENT.displayName })).toBeVisible();
  await page.getByRole("button", { name: "Enter amount" }).click();
  await page.getByRole("button", { name: "50 birr" }).click();
  await page.getByRole("button", { name: "Add a note" }).click();
  await page.getByRole("textbox", { name: "Note" }).fill("Lunch");
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: "Send request" }).click();

  await expect(page.getByRole("heading", { name: "Request sent" })).toBeVisible();
  await expect(page.getByText("Nothing has moved.")).toBeVisible();

  await page.getByRole("link", { name: "See requests you sent" }).click();
  await expect(page.getByRole("heading", { name: "Requests" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Abebe Tadesse/ })).toBeVisible();

  await page.getByRole("link", { name: /Abebe Tadesse/ }).click();
  await expect(page.getByRole("button", { name: "Cancel request" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel request" }).click();
  await expect(page.getByText("Nothing moves. They can no longer pay it.")).toBeVisible();
  await page.getByRole("button", { name: "Keep it" }).click();
  await expect(page.getByText("Pending")).toBeVisible();

  await page.goto("/");
  await page.getByRole("link", { name: "1 request waiting" }).click();
  await page.getByRole("link", { name: /Abebe Tadesse/ }).click();
  await expect(page.getByText("Coffee")).toBeVisible();
  await page.getByRole("button", { name: "Pay" }).click();
  await enterSeedPin(page);

  await expect(page.getByRole("heading", { name: "Request paid" })).toBeVisible();
  await expect(page.getByText("A second tap will not charge again.")).toBeVisible();
  await page.getByRole("link", { name: "View receipt" }).click();
  await expect(page.getByRole("heading", { name: "Receipt" })).toBeVisible();
  await expect(page.getByText("ETB 20.00")).toBeVisible();

  await page.goto("/");
  await expect(
    page.getByRole("region", { name: "Available balance" }).getByText("ETB 2,479.00"),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "1 request waiting" })).toHaveCount(0);
});
