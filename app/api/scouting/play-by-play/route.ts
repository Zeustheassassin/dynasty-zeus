// GET /api/scouting/play-by-play?event=<ESPN game id>  (Authorization: Bearer <access token>)
//
// One game's carries and catches, in game order, for the RB charting board's pre-marks (the user, 2026-12-23;
// lib/scouting/playByPlay.ts). Two reads of ESPN's open feed: the game summary (the box score names the ball
// carriers) and the play list (every play, with who ran or caught it). No key, and not an API ESPN promises to
// keep: a failed read answers 502 and the board simply charts without pre-marks. Nothing is stored; the board
// keeps the answer while it is open. Signed-in callers only, so the route can't be used as an open proxy.
//
// &for=qb answers the quarterbacks' throws, sacks and runs instead, for the QB board (the user, 2026-12-30;
// lib/scouting/qbPlayByPlay.ts). A throw's target is marked WR / RB / TE from ESPN's listing for the receiver,
// which the play list doesn't carry: one more read for each receiver the game names (20 to 30), all at once.
// One that fails leaves that receiver named without a position.

import { NextRequest, NextResponse } from "next/server";
import { apiError } from "../../../../lib/apiHelpers";
import { logger } from "../../../../lib/logger";
import { checkRateLimit } from "../../../../lib/rateLimit";
import { buildPlayByPlay, obj, str, type PlayByPlay } from "../../../../lib/scouting/playByPlay";
import { buildQbPlayByPlay, qbReceiverRefs, type FeedAthlete, type QbPlayByPlay } from "../../../../lib/scouting/qbPlayByPlay";
import { requireUser } from "../../../../lib/server/requireUser";

const log = logger("api/scouting/play-by-play");

const EVENT_RE = /^\d{6,12}$/;
const SUMMARY_URL = "https://site.api.espn.com/apis/site/v2/sports/football/college-football/summary";
const PLAYS_URL = (id: string) =>
  `https://sports.core.api.espn.com/v2/sports/football/leagues/college-football/events/${id}/competitions/${id}/plays`;
// A game has 150–220 plays; ESPN answers up to this many in one page.
const PAGE = 400;
const MAX_PAGES = 3;
const ATHLETE_URL = (season: string, id: string) =>
  `https://sports.core.api.espn.com/v2/sports/football/leagues/college-football/seasons/${season}/athletes/${id}`;
// Both teams' receivers in one game; more than this isn't a game.
const MAX_RECEIVERS = 60;

async function espn(url: string, timeoutMs = 20_000): Promise<unknown> {
  const res = await fetch(url, { headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`ESPN answered ${res.status}`);
  return res.json();
}

async function playList(id: string): Promise<{ items: unknown[] }> {
  const items: unknown[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const body = (await espn(`${PLAYS_URL(id)}?limit=${PAGE}&page=${page}`)) as { items?: unknown[]; pageCount?: number } | null;
    items.push(...(Array.isArray(body?.items) ? body.items : []));
    if (!body?.pageCount || page >= body.pageCount) break;
  }
  return { items };
}

/** ESPN's name and position for each receiver the play list names, by athlete id. */
async function receiverListings(plays: { items: unknown[] }): Promise<Record<string, FeedAthlete>> {
  const refs = qbReceiverRefs(plays).filter((r) => /^\d{1,12}$/.test(r.id) && /^\d{4}$/.test(r.season)).slice(0, MAX_RECEIVERS);
  const answers = await Promise.allSettled(refs.map((r) => espn(ATHLETE_URL(r.season, r.id), 8_000)));
  const out: Record<string, FeedAthlete> = {};
  answers.forEach((a, i) => {
    if (a.status !== "fulfilled") return;
    const body = obj(a.value), name = str(body.displayName) || str(body.fullName);
    if (name) out[refs[i].id] = { name, position: str(obj(body.position).abbreviation) };
  });
  return out;
}

export async function GET(req: NextRequest) {
  const rl = await checkRateLimit(req, 30, 60_000, "scouting-play-by-play");
  if (!rl.allowed) return rl.response;

  const auth = await requireUser(req);
  if ("response" in auth) return auth.response;

  const event = req.nextUrl.searchParams.get("event") ?? "";
  if (!EVENT_RE.test(event)) return apiError("event must be an ESPN game id", 400, "INVALID_EVENT");

  try {
    const [summary, plays] = await Promise.all([espn(`${SUMMARY_URL}?event=${event}`), playList(event)]);
    if (req.nextUrl.searchParams.get("for") === "qb") {
      return NextResponse.json<QbPlayByPlay>(buildQbPlayByPlay(event, summary, plays, await receiverListings(plays)));
    }
    return NextResponse.json<PlayByPlay>(buildPlayByPlay(event, summary, plays));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.warn("play-by-play read failed", { event, err: msg });
    return apiError(`Couldn't read the play-by-play: ${msg}`, 502, "PBP_FAILED");
  }
}
