import type { MetadataRoute } from "next";

// The home-screen app (site revamp R14b). iOS sends push alerts only to a site added to the home screen as an app
// with this manifest (display: standalone); one added before the manifest existed has to be added again.
// The icons are the user's Dynasty Zeus picture (2026-12-13). An iPhone takes its icon from /apple-touch-icon.png
// (app/layout.tsx) when the app is added, and keeps it: a new picture shows only after the app is removed and added again.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "DynastyZeus",
    short_name: "DynastyZeus",
    description: "Dynasty fantasy football command center.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0A0D13",
    theme_color: "#0A0D13",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      // Android crops a maskable icon to its own shape and keeps only the middle 80%: the same picture, set inside it.
      { src: "/icon-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
