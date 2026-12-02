import { describe, expect, it } from "vitest";

import { notificationHref } from "@/lib/notifications/href";

describe("notificationHref", () => {
  it("opens the receipt when the event carries a reference", () => {
    expect(notificationHref({ reference: "TF000030" })).toBe("/activity/TF000030");
    expect(notificationHref({ reference: "TF-AB12-CD34" })).toBe("/activity/TF-AB12-CD34");
  });

  it("opens the request when there is a request id and no receipt", () => {
    const id = "00000000-0000-4000-8000-0000000000c1";
    expect(notificationHref({ request_id: id })).toBe(`/requests/${id}`);
  });

  it("prefers the receipt when both are present", () => {
    expect(
      notificationHref({
        reference: "TF000030",
        request_id: "00000000-0000-4000-8000-0000000000c1",
      }),
    ).toBe("/activity/TF000030");
  });

  it("stays on the list when the payload has nowhere to go", () => {
    expect(notificationHref({})).toBeNull();
    expect(notificationHref({ reference: "  " })).toBeNull();
    expect(notificationHref({ request_id: "not-an-id" })).toBeNull();
    expect(notificationHref(null)).toBeNull();
  });
});
