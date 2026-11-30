import Link from "next/link";

import { ThemeToggle } from "@/components/theme-toggle";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative mx-auto flex min-h-dvh w-full max-w-shell flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:text-ink"
      >
        Skip to content
      </a>
      <header className="flex h-14 items-center justify-between px-4">
        <Link href="/" className="font-display text-xl font-bold tracking-tight text-highland">
          Twofold
        </Link>
        <ThemeToggle />
      </header>
      <main id="main-content" className="flex-1 px-4 pb-10 pt-4">
        {children}
      </main>
    </div>
  );
}
