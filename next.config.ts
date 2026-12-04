import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

const nextConfig: NextConfig = {
  // Compress responses
  compress: true,

  // Strict mode surfaces double-invocation bugs early in dev
  reactStrictMode: true,

  // The app renders every image with a plain <img> (nothing imports next/image),
  // so the /_next/image optimizer has no legitimate caller. `unoptimized` makes
  // `next start` 404 that endpoint, and with no remotePatterns Vercel rejects
  // every remote URL (400 INVALID_IMAGE_OPTIMIZE_REQUEST); note Vercel still
  // serves same-origin /public files through it. The optimizer has had RCE/DoS
  // advisories, hence not leaving remote hosts allowlisted. If next/image is
  // ever adopted, replace this with a remotePatterns allowlist AND keep the
  // hosts in the CSP img-src below.
  images: {
    unoptimized: true,
  },

  // parquet-wasm's Node build loads parquet_wasm_bg.wasm from its own folder
  // (readFileSync of `${__dirname}/...`), which breaks once bundled. Left
  // external, it's required from node_modules at runtime and file tracing
  // ships the .wasm with the route (the NFL contracts cron, lib/server/nflContracts.ts).
  serverExternalPackages: ["parquet-wasm"],

  // Security & caching headers applied to all routes
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Prevent browsers from using features the app doesn't need
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          // Force HTTPS for 1 year (only sent over HTTPS; no-op in local dev)
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          // Content Security Policy — tightens what resources the browser will load.
          // Sleeper, ESPN and NFL CDNs are allowlisted for images.
          // Supabase project is allowlisted for fetch (connect-src).
          // 'unsafe-inline' for styles is required by Tailwind CSS v4 (inlined critical styles).
          // 'unsafe-eval' is added in dev only: React dev mode uses eval() for stack traces.
          // Production never needs it — React drops eval() in prod builds.
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: https://sleepercdn.com https://a.espncdn.com https://static.www.nfl.com",
              "font-src 'self'",
              "connect-src 'self' https://api.sleeper.app https://www.fantasycalc.com https://api.fantasycalc.com https://*.supabase.co",
              "frame-ancestors 'none'",
            ].join("; "),
          },
        ],
      },
      // The service worker (site revamp R14b, public/sw.js): always the newest copy, never a cached one.
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        ],
      },
      // Cache static Sleeper player/ADP data for 5 minutes at the CDN edge
      {
        source: "/api/projections/:path*",
        headers: [
          { key: "Cache-Control", value: "s-maxage=300, stale-while-revalidate=60" },
        ],
      },
    ];
  },
};

export default nextConfig;
