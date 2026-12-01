import { expect, test } from "./fixtures";
import { loginAsSeed } from "./support/session";

test("seeded customer signs in and sees the opening balance", async ({ page }) => {
  await loginAsSeed(page);
  await expect(
    page.getByRole("region", { name: "Available balance" }).getByText("ETB 2,500.00"),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Quick actions" })).toBeVisible();
});
