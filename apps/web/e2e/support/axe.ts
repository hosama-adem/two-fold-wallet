import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** Serious and critical only — the bar this suite is allowed to ship on. */
export async function expectAccessible(page: Page): Promise<void> {
  // Contrast is measured on settled pixels. A section caught mid fade-in
  // reports its blended colour, not the design token.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))),
  );

  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();

  const serious = results.violations.filter(
    (violation) => violation.impact === "serious" || violation.impact === "critical",
  );

  const summary = serious.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    help: violation.help,
    nodes: violation.nodes.slice(0, 4).map((node) => ({
      target: node.target.join(" "),
      summary: node.failureSummary,
    })),
  }));

  expect(summary, JSON.stringify(summary, null, 2)).toEqual([]);
}
