import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import {
  SLEEPER_BASE_URL, PLAYERS_REVALIDATE_S, NFL_STATE_REVALIDATE_S, PLAYERS_CDN_MAX_AGE_S, PLAYERS_CDN_STALE_S,
} from '../../../lib/constants';
import { logger } from '../../../lib/logger';
import { checkRateLimit } from '../../../lib/rateLimit';
import { waitForSleeperSlot } from '../../../lib/server/sleeperBudget';
import { slimSleeperPlayers } from '../../../lib/server/sleeperPlayers';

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

    // Only the fields the app uses, a two-way player at his fantasy position (lib/server/sleeperPlayers.ts).
    return NextResponse.json(
      { players: slimSleeperPlayers(rawPlayers), nflState },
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
