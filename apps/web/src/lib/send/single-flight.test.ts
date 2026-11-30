import { describe, expect, it } from "vitest";

import { createSingleFlight } from "./single-flight";

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("single flight", () => {
  it("runs the transfer once when Send is tapped twice", async () => {
    const flight = createSingleFlight();
    let calls = 0;

    const send = () =>
      flight.run(async () => {
        calls += 1;
        await delay(20);
        return "TF-7K2M-9QXA";
      });

    const [first, second] = await Promise.all([send(), send()]);
    expect(calls).toBe(1);
    expect(first).toBe("TF-7K2M-9QXA");
    expect(second).toBe(first);
    expect(flight.inFlight).toBe(false);
  });

  it("allows a later attempt after the first settles", async () => {
    const flight = createSingleFlight();
    let calls = 0;
    const once = () =>
      flight.run(async () => {
        calls += 1;
        return calls;
      });

    await once();
    await once();
    expect(calls).toBe(2);
  });
});
