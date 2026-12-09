import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import {
  SLEEPER_BASE_URL, PLAYERS_REVALIDATE_S, NFL_STATE_REVALIDATE_S, PLAYERS_CDN_MAX_AGE_S, PLAYERS_CDN_STALE_S,
} from '../../../lib/constants';
import { logger } from '../../../lib/logger';
import { checkRateLimit } from '../../../lib/rateLimit';
import { waitForSleeperSlot } from '../../../lib/server/sleeperBudget';
import { withFantasyPositions } from '../../../lib/helpers/playerPosition';

const log = logger('api/players');

// Proxies the Sleeper player map + NFL state with server-side caching.
// Slims the player map server-side so clients download ~500 KB instead of ~5 MB raw.
// NFL state cached 1 hour.
// Sleeper's raw player map (~5 MB) exceeds Next's 2 MB Data Cache item limit, so the
// fetch-level revalidate does not actually cache it — the CDN Cache-Control header below
// (5 min fresh + 1 min stale-while-revalidate) is what stops every request re-downloading and
// re-slimming it, while keeping Sleeper's injury designations at most ~6 min old. `?fresh=1`
// (the injury report's and Roster Overview's Refresh) bypasses both layers and is never cached.
export async function GET(request: NextRequest): Promise<NextResponse> {
  const rl = await checkRateLimit(request, 10, 60_000, 'players');
  if (!rl.allowed) return rl.response;
  const fresh = request.nextUrl.searchParams.get('fresh') === '1';
  try {
    // The raw map never fits the Data Cache, so every pass that gets here (past the CDN) really
    // calls Sleeper for it — one slot in the global Sleeper budget. `fresh` skips the NFL-state
    // cache too, so that's a second; otherwise the state usually comes from the Data Cache, and the
    // odd hourly miss isn't counted.
    await waitForSleeperSlot('interactive');
    if (fresh) await waitForSleeperSlot('interactive');
    const [playersRes, stateRes] = await Promise.all([
      fetch(`${SLEEPER_BASE_URL}/players/nfl`, fresh ? { cache: 'no-store' } : { next: { revalidate: PLAYERS_REVALIDATE_S } }),
      fetch(`${SLEEPER_BASE_URL}/state/nfl`,   fresh ? { cache: 'no-store' } : { next: { revalidate: NFL_STATE_REVALIDATE_S } }),
    ]);

    if (!playersRes.ok) {
      log.error('players upstream returned non-OK', { status: playersRes.status });
      return NextResponse.json(
        { error: 'Failed to fetch player data', players: {}, nflState: null },
        { status: 502 }
      );
    }
    if (!stateRes.ok) {
      log.warn('nfl-state upstream returned non-OK', { status: stateRes.status });
      // Degrade gracefully — return players without nflState rather than failing entirely
    }

    const rawPlayers = await playersRes.json() as Record<string, Record<string, unknown>>;
    const nflState   = stateRes.ok ? await stateRes.json() : null;

    interface SlimPlayer {
      player_id: string; full_name: string; position: string; team: string | null;
      age: number | null; birth_date: string | null; years_exp: number | null; search_rank: number | null;
      fantasy_positions: string[]; active: boolean; status: string;
      /** Sleeper's primary position when `position` was moved to a fantasy one (playerPosition.ts). */
      sleeper_position?: string;
      injury_status: string | null;
      injury_body_part: string | null;
      injury_notes: string | null;
      /** His place in his NFL team's room at his position, one list for the room (the WRs at left,
       *  right and slot are numbered together, so 1 to 3 all start: lib/helpers/depthChart.ts).
       *  Unique per team and position; absent for a player Sleeper hasn't placed on the chart. */
      depth_chart_order?: number;
    }
    // Only keep the fields the app actually uses — strips ~90% of the payload.
    // injury_status is needed by Gameday badges, alerts, and the Roster
    // Overview's IR-eligible flag — without it those views silently miss
    // every injury. birth_date lets age-sensitive charts (e.g. the roster
    // age-curve scatter) compute a continuous age instead of Sleeper's
    // whole-year `age`, which can make two players a couple of days apart
    // in age look a full year apart on either side of a birthday.
    // injury_body_part / injury_notes carry the "why": Sleeper tags a healthy
    // scratch as Out with body part "Coach's Decision", which the Injury Report
    // badges separately, and they feed its plain-English injury summary.
    const players: Record<string, SlimPlayer> = {};
    for (const id of Object.keys(rawPlayers)) {
      const p = rawPlayers[id];
      if (!p || typeof p !== 'object') continue;
      players[id] = {
        player_id:         p.player_id        as string,
        full_name:         p.full_name         as string,
        position:          p.position          as string,
        team:              (p.team ?? null)     as string | null,
        age:               (p.age ?? null)      as number | null,
        birth_date:        (p.birth_date ?? null) as string | null,
        years_exp:         (p.years_exp ?? null) as number | null,
        search_rank:       (p.search_rank ?? null) as number | null,
        fantasy_positions: (p.fantasy_positions ?? []) as string[],
        active:            (p.active ?? false)  as boolean,
        status:            (p.status ?? '')     as string,
        injury_status:     (p.injury_status ?? null) as string | null,
        injury_body_part:  (p.injury_body_part ?? null) as string | null,
        injury_notes:      (p.injury_notes ?? null) as string | null,
        ...(typeof p.depth_chart_order === 'number' ? { depth_chart_order: p.depth_chart_order } : {}),
      };
    }

    // A two-way player listed at a defensive position reads as his fantasy one (Travis Hunter: DB → WR).
    return NextResponse.json(
      { players: withFantasyPositions(players), nflState },
      {
        headers: {
          'Cache-Control': fresh
            ? 'no-store'
            : `public, s-maxage=${PLAYERS_CDN_MAX_AGE_S}, stale-while-revalidate=${PLAYERS_CDN_STALE_S}`,
        },
      }
    );
  } catch (err) {
    log.error('fetch failed', { error: String(err) });
    return NextResponse.json(
      { error: 'Failed to fetch player data', players: {}, nflState: null },
      { status: 502 }
    );
  }
}
