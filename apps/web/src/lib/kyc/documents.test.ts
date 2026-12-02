import { describe, expect, it } from "vitest";

import { documentKeyFor } from "./documents";

describe("document keys", () => {
  it("keeps a safe file name", () => {
    expect(documentKeyFor({ name: "Fayda card.png", type: "image/png", size: 1200 })).toBe(
      "local/Fayda-card.png",
    );
  });

  it("refuses the wrong type or an oversized file", () => {
    expect(documentKeyFor({ name: "notes.txt", type: "text/plain", size: 20 })).toBeNull();
    expect(documentKeyFor({ name: "scan.pdf", type: "application/pdf", size: 6 * 1024 * 1024 })).toBeNull();
  });
});
