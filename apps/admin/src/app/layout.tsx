import type { Metadata, Viewport } from "next";
import { Figtree, Fraunces, IBM_Plex_Mono } from "next/font/google";
import { headers } from "next/headers";

import { DemoBanner } from "@/components/demo-banner";
import { Providers } from "@/components/providers";

import "./globals.css";

const figtree = Figtree({
  subsets: ["latin"],
  variable: "--font-figtree",
  display: "swap",
});

const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--font-fraunces",
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["500"],
  variable: "--font-plex-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Twofold Console",
    template: "%s · Twofold Console",
  },
  description: "Staff console for Twofold.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#07211A",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html
      lang="en"
      {...(nonce !== undefined ? { nonce } : {})}
      className={`${figtree.variable} ${fraunces.variable} ${plexMono.variable}`}
    >
      <body>
        <DemoBanner />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
