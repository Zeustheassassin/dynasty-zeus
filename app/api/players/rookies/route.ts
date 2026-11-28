import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { SLEEPER_BASE_URL, ROOKIES_CDN_MAX_AGE_S, ROOKIES_CDN_STALE_S } from '../../../../lib/constants';
import { logger } from '../../../../lib/logger';
import { checkRateLimit } from '../../../../lib/rateLimit';
import { waitForSleeperSlot } from '../../../../lib/server/sleeperBudget';
import { sleeperRookiesFrom } from '../../../../lib/helpers/sleeperRookies';

const log = logger('api/players/rookies');

// Sleeper's rookies for the Sleeper link (Scouting → Sleeper Links, migration 110): last year's
// class onward, plus first-year players Sleeper gave no class (lib/helpers/sleeperRookies.ts).
// A few hundred rows out of Sleeper's ~15 MB player map, which is too big for the Data Cache, so
// the CDN header is the cache, as on /api/players: one Sleeper read an hour at most while anyone
// opens Scouting. `?fresh=1` (the tab's Re-check) skips it and is never cached.
export async function GET(request: NextRequest): Promise<NextResponse> {
  const rl = await checkRateLimit(request, 10, 60_000, 'players-rookies');
  if (!rl.allowed) return rl.response;
  const fresh = request.nextUrl.searchParams.get('fresh') === '1';
  try {
    await waitForSleeperSlot('interactive');
    const res = await fetch(`${SLEEPER_BASE_URL}/players/nfl`, { cache: 'no-store' });
    if (!res.ok) {
      log.error('players upstream returned non-OK', { status: res.status });
      return NextResponse.json({ error: 'Failed to fetch Sleeper players', rookies: [] }, { status: 502 });
    }
    const since = new Date().getUTCFullYear() - 1;
    const rookies = sleeperRookiesFrom(await res.json(), since);
    return NextResponse.json(
      { since, fetchedAt: new Date().toISOString(), rookies },
      {
        headers: {
          'Cache-Control': fresh
            ? 'no-store'
            : `public, s-maxage=${ROOKIES_CDN_MAX_AGE_S}, stale-while-revalidate=${ROOKIES_CDN_STALE_S}`,
        },
      },
    );
  } catch (err) {
    log.error('fetch failed', { error: String(err) });
    return NextResponse.json({ error: 'Failed to fetch Sleeper players', rookies: [] }, { status: 502 });
  }
}
