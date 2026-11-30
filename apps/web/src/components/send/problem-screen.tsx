import { Button } from "@/components/ui/button";
import type { ProblemView } from "@/lib/send/problems";

type ProblemScreenProps = {
  view: ProblemView;
  onAction: () => void;
  onStartOver?: () => void;
};

export function ProblemScreen({ view, onAction, onStartOver }: ProblemScreenProps) {
  return (
    <section className="animate-fade-up space-y-4" role="alert" aria-labelledby="send-problem-title">
      <p className="text-caption font-semibold uppercase tracking-[0.14em] text-danger">Not sent</p>
      <h1 id="send-problem-title" tabIndex={-1} className="font-display text-title text-ink outline-none">
        {view.title}
      </h1>
      <p className="text-body text-ink-muted">{view.body}</p>
      <Button type="button" className="w-full" size="lg" onClick={onAction}>
        {view.actionLabel}
      </Button>
      {onStartOver ? (
        <Button type="button" variant="outline" className="w-full" onClick={onStartOver}>
          Start over
        </Button>
      ) : null}
    </section>
  );
}
