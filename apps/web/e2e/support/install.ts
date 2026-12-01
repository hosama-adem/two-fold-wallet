import type { Page } from "@playwright/test";

import { SeededLedger, type HandleResult } from "./ledger";
import { REFRESH_COOKIE, REFRESH_VALUE } from "./seed";

/** Fulfill every browser /v1 call from the seeded ledger. The Go API stays asleep. */
export async function installLedger(page: Page, ledger: SeededLedger): Promise<void> {
  await page.route("**/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/v1\//, "");
    const raw = request.postData();
    let body: unknown = null;
    if (raw) {
      try {
        body = JSON.parse(raw) as unknown;
      } catch {
        body = null;
      }
    }

    const result = ledger.handle({
      method: request.method(),
      path,
      search: url.searchParams,
      headers: request.headers(),
      body,
    });

    if (path === "auth/login" && result.status === 200) {
      await page.context().addCookies([
        {
          name: REFRESH_COOKIE,
          value: REFRESH_VALUE,
          url: url.origin,
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);
    }

    await fulfill(route, result);
  });
}

async function fulfill(
  route: { fulfill: (options: Record<string, unknown>) => Promise<void> },
  result: HandleResult,
): Promise<void> {
  await route.fulfill({
    status: result.status,
    contentType: result.contentType,
    body: result.body,
    ...(result.headers ? { headers: result.headers } : {}),
  });
}
