import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "var(--ink)",
        "ink-muted": "var(--ink-muted)",
        paper: "var(--paper)",
        surface: "var(--surface)",
        line: "var(--line)",
        highland: "var(--highland)",
        "highland-deep": "var(--highland-deep)",
        copper: "var(--copper)",
        "copper-ink": "var(--copper-ink)",
        success: "var(--success)",
        warning: "var(--warning)",
        danger: "var(--danger)",
        rail: "var(--rail)",
        "rail-ink": "var(--rail-ink)",
        "rail-muted": "var(--rail-muted)",
        "rail-line": "var(--rail-line)",
        ring: "var(--ring)",
      },
      fontFamily: {
        display: ["var(--font-fraunces)", "Georgia", "serif"],
        sans: ["var(--font-figtree)", "system-ui", "sans-serif"],
        mono: ["var(--font-plex-mono)", "ui-monospace", "monospace"],
      },
      fontSize: {
        display: ["2rem", { lineHeight: "2.375rem", fontWeight: "700" }],
        title: ["1.5rem", { lineHeight: "1.875rem", fontWeight: "600" }],
        headline: ["1.125rem", { lineHeight: "1.5rem", fontWeight: "600" }],
        body: ["1rem", { lineHeight: "1.5rem" }],
        caption: ["0.8125rem", { lineHeight: "1.125rem" }],
      },
      borderRadius: {
        lg: "0.75rem",
        md: "0.625rem",
        sm: "0.5rem",
      },
    },
  },
  plugins: [],
};

export default config;
