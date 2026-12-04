import type { Metadata, Viewport } from "next";
import { Barlow_Condensed, Geist_Mono, Inter } from "next/font/google";
import "./globals.css";
import ErrorBoundary from "../components/ErrorBoundary";
import { ConfirmProvider } from "../lib/ConfirmContext";
import { RefreshSpotProvider } from "../lib/RefreshSpotContext";
import TitleNotes from "../components/shell/TitleNotes";

// The look from the site revamp's R0 mock-ups: Inter for reading, Barlow Condensed for page
// titles and the numbers that matter (font-display). Both are self-hosted by next/font.
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const barlowCondensed = Barlow_Condensed({
  variable: "--font-barlow-condensed",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// viewportFit "cover" makes iOS report its safe-area insets (home indicator,
// rounded corners, landscape notch) through env(safe-area-inset-*), which the
// mobile bottom nav and <main> pad by. Without it those insets read 0.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0A0D13",
};

export const metadata: Metadata = {
  title: "DynastyZeus",
  description: "Dynasty fantasy football command center — league management, trade analysis, draft scouting, and projections.",
  // The iPhone home-screen app (site revamp R14b): opens without Safari's bars and can take push alerts. The
  // manifest is app/manifest.ts. An opaque status bar ("black"): the page starts below the clock, since nothing
  // pads for the top safe-area inset ("black-translucent" would put the top bar under it).
  appleWebApp: { capable: true, title: "DynastyZeus", statusBarStyle: "black" },
  icons: { apple: "/apple-touch-icon.png" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${barlowCondensed.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <ErrorBoundary label="App">
          {/* In-app confirms and notices, and the one refresh spot, for every page (site revamp R2) */}
          <ConfirmProvider>
            <RefreshSpotProvider>{children}</RefreshSpotProvider>
          </ConfirmProvider>
          {/* Hover notes open on a tap and in the app's style (site revamp R2) */}
          <TitleNotes />
        </ErrorBoundary>
      </body>
    </html>
  );
}
