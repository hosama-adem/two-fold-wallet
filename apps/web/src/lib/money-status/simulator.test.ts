import { describe, expect, it } from "vitest";

import { simulatorFate } from "./simulator";

describe("simulatorFate", () => {
  it("reads the cents the provider simulator cares about", () => {
    expect(simulatorFate(1013)).toBe("decline");
    expect(simulatorFate(1077)).toBe("delay");
    expect(simulatorFate(1099)).toBe("silent");
    expect(simulatorFate(5000)).toBe("clear");
    expect(simulatorFate(0)).toBe("clear");
  });
});
