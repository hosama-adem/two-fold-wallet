import { expect, test } from "./fixtures";
import { expectAccessible } from "./support/axe";
import { reachSendPin } from "./support/journey";
import { SEEDED_RECEIPT_REF } from "./support/seed";

const guestRoutes = [
  { path: "/welcome", ready: "Twofold" },
  { path: "/login", ready: "Welcome back" },
  { path: "/register", ready: "Create your account" },
  { path: "/verify", ready: "Enter the code" },
] as const;

const authedRoutes = [
  { path: "/", ready: "Available balance" },
  { path: "/send", ready: "Who are you paying?" },
  { path: "/request", ready: "Who should pay you?" },
  { path: "/requests", ready: "Requests" },
  { path: "/top-up", ready: "Choose a provider" },
  { path: "/cash-out", ready: "Where should it go?" },
  { path: "/activity", ready: "Activity" },
  { path: "/profile", ready: "Profile" },
  { path: "/profile/pin", ready: "Change your PIN" },
  { path: "/notifications", ready: "Notifications" },
  { path: "/pin", ready: "Set a transaction PIN" },
  { path: `/activity/${SEEDED_RECEIPT_REF}`, ready: "Receipt" },
] as const;

test.describe("guest screens", () => {
  for (const route of guestRoutes) {
    test(`${route.path} has no serious axe violations`, async ({ page }) => {
      await page.goto(route.path);
      await expect(page.getByRole("heading", { name: route.ready })).toBeVisible();
      await expectAccessible(page);
    });
  }
});

test.describe("signed-in screens", () => {
  for (const route of authedRoutes) {
    test(`${route.path} has no serious axe violations`, async ({ authedPage: page }) => {
      await page.goto(route.path);
      await expect(page.getByRole("heading", { name: route.ready, exact: true })).toBeVisible();
      await expectAccessible(page);
    });
  }

  test("the PIN sheet has no serious axe violations", async ({ authedPage: page }) => {
    await reachSendPin(page);
    await expectAccessible(page);
  });
});
