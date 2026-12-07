// ============================================================
// /player/{token} — public, shareable page for one prospect
// ============================================================
// No login. The token (migration 135) names one user's page for one prospect
// (a WR, QB, RB or TE, each with its own charts) as of the owner's last
// Scouting visit (lib/scouting/sharedPlayer.ts). Read on the server through
// get_shared_prospect, then handed to the client view. `?view=tree` opens on
// the second page (the grids behind the charts).
// ============================================================

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import PublicPlayerView from "@/components/PublicPlayerView";
import { loadSharedPlayer } from "@/lib/server/sharedPlayer";
import { PLAYER_TOKEN_RE, type SharedPlayerReport } from "@/lib/scouting/sharedPlayer";

// Always the latest saved report: the owner's Scouting hub rewrites it as he charts.
export const dynamic = "force-dynamic";

interface PlayerPageProps {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

const FALLBACK_TITLE = "Player page · DynastyZeus";

/** The link preview's line: what was charted, and what the page shows of it. */
function describe(r: SharedPlayerReport): string {
  const games = `${r.games} ${r.games === 1 ? "game" : "games"}`;
  switch (r.pos) {
    case "QB": return `${r.throws} charted throws over ${games}: how often he was on target by depth and side of the field, to each route, and against man, zone and pressure.`;
    case "RB": return `${r.carries} charted carries over ${games}: his success rate on each run concept, by formation and box, and in the red zone, on third down and in short yardage.`;
    case "TE": return `${r.routes} charted routes over ${games}: how often he was open on each route and against each coverage, and how often he won his block.`;
    default: return `${r.routes} charted routes over ${games}: how often he was open on each route, and against man, zone, press and double coverage.`;
  }
}

export async function generateMetadata({ params }: PlayerPageProps): Promise<Metadata> {
  // Shared links are for the people they're sent to, not for search engines.
  const base: Metadata = { title: FALLBACK_TITLE, robots: { index: false, follow: false } };
  const { token } = await params;
  if (!PLAYER_TOKEN_RE.test(token)) return base;
  const result = await loadSharedPlayer(token);
  if (result.status !== "ready") return base;
  const r = result.player.report;
  const who = [r.pos, r.school].filter(Boolean).join(", ");
  const title = `${r.name}${who ? ` (${who})` : ""} · DynastyZeus`;
  const description = describe(r);
  return { ...base, title, description, openGraph: { title, description, siteName: "DynastyZeus" } };
}

export default async function PlayerPage({ params, searchParams }: PlayerPageProps) {
  const { token } = await params;
  if (!PLAYER_TOKEN_RE.test(token)) notFound();
  const [result, query] = await Promise.all([loadSharedPlayer(token), searchParams]);
  return <PublicPlayerView token={token} result={result} initialView={query.view === "tree" ? "tree" : "charts"} />;
}
