export function AuthCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-6" aria-labelledby="auth-title">
      <div className="space-y-2">
        <p className="font-display text-2xl font-bold tracking-tight text-highland">Twofold</p>
        <h1 id="auth-title" className="font-display text-title text-ink">
          {title}
        </h1>
        {description ? <p className="text-body text-ink-muted">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}
