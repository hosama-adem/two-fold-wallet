import { describe, expect, it } from "vitest";

import { deviceLabel } from "@/lib/profile/device";

describe("deviceLabel", () => {
  it("names the common agents", () => {
    expect(deviceLabel("Mozilla/5.0 Chrome/120")).toBe("Chrome");
    expect(deviceLabel("Mozilla/5.0 Firefox/121")).toBe("Firefox");
    expect(deviceLabel("Mozilla/5.0 iPhone")).toBe("iPhone");
    expect(deviceLabel("Mozilla/5.0 Android")).toBe("Android");
  });

  it("keeps an unknown agent readable", () => {
    expect(deviceLabel("")).toBe("Another device");
    expect(deviceLabel(null)).toBe("Another device");
    expect(deviceLabel("Twofold CLI")).toBe("Twofold CLI");
  });
});
