import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Activity",
};

export default function ActivityPage() {
  return (
    <section className="space-y-3" aria-labelledby="activity-title">
      <h1 id="activity-title" className="font-display text-title text-ink">
        Activity
      </h1>
      <p className="text-body text-ink-muted">
        Transfers, top-ups, and cash-outs will land here. History API wiring comes later this week.
      </p>
    </section>
  );
}
