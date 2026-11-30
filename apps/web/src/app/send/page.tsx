import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Send",
};

export default function SendPage() {
  return (
    <section className="space-y-3" aria-labelledby="send-title">
      <h1 id="send-title" className="font-display text-title text-ink">
        Send
      </h1>
      <p className="text-body text-ink-muted">
        Preview the fee, confirm the total, then enter your PIN. Live send flow is Day 32.
      </p>
    </section>
  );
}
