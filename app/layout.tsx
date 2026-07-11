import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { headers } from "next/headers";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host =
    requestHeaders.get("x-forwarded-host") || requestHeaders.get("host");
  const protocol =
    requestHeaders.get("x-forwarded-proto") ||
    (host?.includes("localhost") ? "http" : "https");
  const origin = host
    ? protocol + "://" + host
    : "https://cinejaal.openai.site";
  const socialImage = new URL("/og.png", origin).toString();
  return {
    metadataBase: new URL(origin),
    title: {
      default: "CineJaal — Hindi cinema, interconnected",
      template: "%s · CineJaal",
    },
    description:
      "A living digital exhibition of Hindi cinema across films, artists, studios, music, and franchises from 1970 to today.",
    applicationName: "CineJaal",
    keywords: [
      "Hindi cinema",
      "Bollywood",
      "knowledge graph",
      "film archive",
      "Indian cinema",
    ],
    icons: {
      icon: "/favicon.svg",
      shortcut: "/favicon.svg",
    },
    openGraph: {
      title: "CineJaal — Hindi cinema, interconnected",
      description: "The interconnected universe of Hindi cinema.",
      type: "website",
      siteName: "CineJaal",
      images: [
        {
          url: socialImage,
          width: 1672,
          height: 941,
          alt: "CineJaal — the interconnected universe of Hindi cinema",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: "CineJaal — Hindi cinema, interconnected",
      description: "The interconnected universe of Hindi cinema.",
      images: [socialImage],
    },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
