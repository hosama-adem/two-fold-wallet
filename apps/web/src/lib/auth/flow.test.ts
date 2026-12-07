import { afterEach, describe, expect, it } from "vitest";

import { clearSignupSecrets, readSignupPassword, stashSignupPassword } from "./flow";

describe("signup password", () => {
  afterEach(() => {
    clearSignupSecrets();
  });

  it("keeps the password in memory and clears it after PIN setup", () => {
    stashSignupPassword("correct horse battery");
    expect(readSignupPassword()).toBe("correct horse battery");
    clearSignupSecrets();
    expect(readSignupPassword()).toBe("");
  });
});
