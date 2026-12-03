import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rateLimit";
import { apiError, SLEEPER_ID_RE } from "@/lib/apiHelpers";
import { logger } from "@/lib/logger";
import { fetchSleeperJson, SleeperUpstreamError } from "@/lib/server/sleeperProxy";
import { resolveLeagueChains, type LeagueLinkFetcher } from "@/lib/server/leagueChain";
import { previousLeagueIdOf } from "@/lib/leagueChain";
import {
  SLEEPER_BASE_URL,
  SLEEPER_LEAGUE_INFO_REVALIDATE_S,
  LEAGUE_CHAIN_LEAGUES_PER_REQUEST,
  LEAGUE_CHAIN_FILL_BUDGET_MS,
  LEAGUE_CHAIN_RPM_PER_IP,
} from "@/lib/constants";

// ============================================================
// POST /api/league-chain { leagueIds } — each league's chain (site revamp R4).
// ============================================================
// For each league: its lasting chain id and every season of the chain the app
// knows (lib/server/leagueChain.ts). A league met for the first time is walked
// back through previous_league_id to its first season and saved (migration
// 125); after that the answer is one table read. A renewed league is one new
// row pointing at a chain already saved.
//
// The browser sends only league ids. What a league renewed from is read from
// Sleeper here, never taken from the request.
//
// Leagues whose walk couldn't finish this time (Sleeper failed or said slow
// down, or the request ran out of time) come back in `unresolved` with nothing
// saved for them; the browser asks again on a later visit.
// ============================================================

export const maxDuration = 60;

const log = logger("api/league-chain");

interface SleeperLeagueInfo { season?: string; previous_league_id?: string | null }

export async function POST(req: NextRequest): Promise<NextResponse> {
  const rl = await checkRateLimit(req, LEAGUE_CHAIN_RPM_PER_IP, 60_000, "league-chain");
  if (!rl.allowed) return rl.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError("Bad JSON in request body", 400, "INVALID_JSON");
  }
  const raw = (body as { leagueIds?: unknown } | null)?.leagueIds;
  if (
    !Array.isArray(raw) || raw.length === 0 || raw.length > LEAGUE_CHAIN_LEAGUES_PER_REQUEST ||
    !raw.every((id) => typeof id === "string" && SLEEPER_ID_RE.test(id))
  ) {
    return apiError(`leagueIds must be 1 to ${LEAGUE_CHAIN_LEAGUES_PER_REQUEST} Sleeper league ids`, 400, "INVALID_LEAGUE_IDS");
  }

  const deadline = Date.now() + LEAGUE_CHAIN_FILL_BUDGET_MS;
  let slowDown = false;
  const stopped = () => slowDown || Date.now() > deadline;

  const fetchLink: LeagueLinkFetcher = async (leagueId) => {
    try {
      const info = await fetchSleeperJson<SleeperLeagueInfo | null>(`${SLEEPER_BASE_URL}/league/${leagueId}`, { revalidate: SLEEPER_LEAGUE_INFO_REVALIDATE_S });
      if (!info || typeof info.season !== "string" || !/^\d{4}$/.test(info.season)) return null;
      return { season: info.season, previousLeagueId: previousLeagueIdOf(info.previous_league_id) };
    } catch (err) {
      // Sleeper answers 404 (body "null") for a league it doesn't know.
      if (err instanceof SleeperUpstreamError && err.status === 404) return null;
      if (err instanceof SleeperUpstreamError && err.status === 429) slowDown = true;
      else log.warn("Sleeper league read failed", { leagueId, err: err instanceof SleeperUpstreamError ? `status ${err.status}` : String(err) });
      return undefined;
    }
  };

  return NextResponse.json(await resolveLeagueChains(Array.from(new Set(raw as string[])), fetchLink, stopped));
}
