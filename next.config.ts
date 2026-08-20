import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  headers: async () => [
    {
      // The dataset only changes when the site is rebuilt, so cache it hard at
      // the edge in production — and never in development, where regenerating
      // the layout has to show up on the next reload.
      source: "/data/:file*",
      headers: [
        {
          key: "Cache-Control",
          value: isDev
            ? "no-store"
            : "public, max-age=0, s-maxage=86400, stale-while-revalidate=604800",
        },
      ],
    },
  ],
};

export default nextConfig;
