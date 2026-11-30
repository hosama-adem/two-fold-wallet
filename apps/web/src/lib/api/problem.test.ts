import { describe, expect, it } from "vitest";

import { mapProblemToFields } from "@/lib/api/problem";

describe("mapProblemToFields", () => {
  it("maps phone validation detail onto the phone field", () => {
    expect(
      mapProblemToFields({
        detail: "phone must be a valid E.164 number",
        code: "validation_failed",
      }),
    ).toEqual({
      fields: { phone: "phone must be a valid E.164 number" },
    });
  });

  it("falls back to a form-level message when no field matches", () => {
    expect(
      mapProblemToFields({
        detail: "Too many attempts. Try again later.",
        code: "rate_limited",
      }),
    ).toEqual({
      form: "Too many attempts. Try again later.",
    });
  });
});
