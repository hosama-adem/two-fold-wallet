import { test as base, expect } from "@playwright/test";
import type { Page } from "@playwright/test";

import { installLedger } from "./support/install";
import { SeededLedger } from "./support/ledger";
import { loginAsSeed } from "./support/session";

type Fixtures = {
  authedPage: Page;
};

export const test = base.extend<Fixtures>({
  page: async ({ page }, use) => {
    await installLedger(page, new SeededLedger());
    await use(page);
  },
  authedPage: async ({ page }, use) => {
    await loginAsSeed(page);
    await use(page);
  },
});

export { expect };
