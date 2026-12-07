import { describe, expect, it } from "vitest";

import { staffCookieName } from "./env";

describe("staffCookieName", () => {
  it("uses the __Host- prefix only in production", () => {
    expect(staffCookieName("production")).toBe("__Host-twofold_staff");
    expect(staffCookieName("development")).toBe("twofold_staff");
  });
});
