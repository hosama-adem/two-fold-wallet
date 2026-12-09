import type { Metadata, Viewport } from "next";
import { Figtree, Fraunces, IBM_Plex_Mono, Noto_Sans_Ethiopic } from "next/font/google";
import { headers } from "next/headers";

import { DemoBanner } from "@/components/demo/banner";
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

const notoEthiopic = Noto_Sans_Ethiopic({
  subsets: ["ethiopic"],
  variable: "--font-noto-ethiopic",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "Twofold",
    template: "%s · Twofold",
  },
  description: "Every birr, recorded twice.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F2F5F3" },
    { media: "(prefers-color-scheme: dark)", color: "#07140F" },
  ],
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Reading headers opts every page into dynamic rendering so the CSP nonce
  // on this document matches the nonce middleware just generated.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html
      lang="en"
      {...(nonce !== undefined ? { nonce } : {})}
      suppressHydrationWarning
      className={`${figtree.variable} ${fraunces.variable} ${plexMono.variable} ${notoEthiopic.variable}`}
    >
      <body>
        <DemoBanner />
        <Providers {...(nonce !== undefined ? { nonce } : {})}>{children}</Providers>
      </body>
    </html>
  );
}
