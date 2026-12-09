import { describe, expect, it } from "vitest";

import { refreshCookieName } from "./env";

describe("refreshCookieName", () => {
  it("uses the __Host- prefix only when the cookie can be Secure", () => {
    expect(refreshCookieName("production")).toBe("__Host-twofold_refresh");
    expect(refreshCookieName("development")).toBe("twofold_refresh");
    expect(refreshCookieName("test")).toBe("twofold_refresh");
  });
});
