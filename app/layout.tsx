import type { Metadata, Viewport } from "next";
import { Bodoni_Moda, IBM_Plex_Mono, Inter } from "next/font/google";
import "./globals.css";

const bodoni = Bodoni_Moda({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  style: ["normal", "italic"],
  variable: "--font-bodoni",
  display: "swap",
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono-plex",
  display: "swap",
});

const title = "CineJaal — The interconnected universe of Hindi cinema";
const description =
  "An explorable knowledge graph of Hindi cinema: 569 films, 1,900 artists, "
  + "214 production houses and 35 franchises from 1970 to 2026, drawn from IMDb, Wikidata and Wikipedia.";

export const metadata: Metadata = {
  title,
  description,
  applicationName: "CineJaal",
  authors: [{ name: "CineJaal" }],
  keywords: [
    "Hindi cinema", "Bollywood", "knowledge graph", "data visualisation",
    "film history", "network graph", "playback singers", "film franchises",
  ],
  openGraph: { title, description, type: "website", siteName: "CineJaal" },
  twitter: { card: "summary_large_image", title, description },
  icons: {
    icon: [{ url: "/favicon.svg", type: "image/svg+xml" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#17100b",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${bodoni.variable} ${inter.variable} ${plexMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
