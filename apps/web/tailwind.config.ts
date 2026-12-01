import type { Config } from "tailwindcss";
import animate from "tailwindcss-animate";

const config: Config = {
  darkMode: ["class"],
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      maxWidth: {
        shell: "480px",
      },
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
        "ledger-debit": "var(--ledger-debit)",
        "ledger-credit": "var(--ledger-credit)",
        background: "var(--background)",
        foreground: "var(--foreground)",
        border: "var(--border)",
        ring: "var(--ring)",
        primary: {
          DEFAULT: "var(--primary)",
          foreground: "var(--primary-foreground)",
        },
        muted: {
          DEFAULT: "var(--muted)",
          foreground: "var(--muted-foreground)",
        },
        accent: {
          DEFAULT: "var(--accent)",
          foreground: "var(--accent-foreground)",
        },
        destructive: {
          DEFAULT: "var(--destructive)",
          foreground: "var(--destructive-foreground)",
        },
      },
      fontFamily: {
        display: ["var(--font-fraunces)", "Georgia", "serif"],
        sans: ["var(--font-figtree)", "system-ui", "sans-serif"],
        mono: ["var(--font-plex-mono)", "ui-monospace", "monospace"],
        ethiopic: ["var(--font-noto-ethiopic)", "var(--font-figtree)", "system-ui", "sans-serif"],
      },
      fontSize: {
        display: ["2.25rem", { lineHeight: "2.625rem", fontWeight: "700" }],
        title: ["1.5rem", { lineHeight: "1.875rem", fontWeight: "600" }],
        headline: ["1.125rem", { lineHeight: "1.5rem", fontWeight: "600" }],
        body: ["1rem", { lineHeight: "1.5rem" }],
        caption: ["0.8125rem", { lineHeight: "1.125rem" }],
        "amount-lg": ["2rem", { lineHeight: "2.25rem", fontWeight: "500" }],
        amount: ["1rem", { lineHeight: "1.25rem", fontWeight: "500" }],
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      keyframes: {
        "fade-up": {
          from: { opacity: "0", transform: "translateY(8px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "lock-pulse": {
          "0%": { transform: "scale(1)" },
          "45%": { transform: "scale(1.02)" },
          "100%": { transform: "scale(1)" },
        },
        "stamp-in": {
          from: { opacity: "0", transform: "rotate(-8deg) scale(1.12)" },
          to: { opacity: "1", transform: "rotate(-2deg) scale(1)" },
        },
      },
      animation: {
        "fade-up": "fade-up 200ms ease-out both",
        "lock-pulse": "lock-pulse 220ms ease-out both",
        "stamp-in": "stamp-in 180ms ease-out both",
      },
    },
  },
  plugins: [animate],
};

export default config;
